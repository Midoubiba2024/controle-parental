#!/usr/bin/env node
/* =============================================================================
   LOT 38 — Parcours de la console : l'accord de l'enfant pour le détail de ses appels.
                                        npm run e2e:tous -- appels-accord
   Famille fictive DURAND, enfants Léa (6 ans) et Hugo (12 ans).
     1. Serveur sans la fonction : la page Appels reste comme avant, sans erreur.
     2. Page vide : elle dit pourquoi, avec le bouton pour demander. Demander, « reçue par
        le téléphone », accepté sans l'autorisation d'Android, puis partagé ; les appels arrivent.
     3. Arrêter : confirmation, « Ne rien changer » ne change rien, l'historique reste.
        La liste : 4 derniers chiffres, type, durée, date et heure ; jamais le code seul.
     4. Refus, retrait : date, délai avant une nouvelle demande, bouton désactivé.
     5. Annuler sa demande ; demande refusée par le serveur : raison et état relu.
     6. Application qui ne sait pas lire la demande : rien n'est promis.
     7. Textes à confirmer d'abord ; accord périmé (âge).
     8. Un enfant à la fois : la demande d'Hugo n'apparaît jamais chez Léa.
     9. Registre des accords : « Refus » et « Retrait » ne se confondent pas.
    10. Petits écrans, texte à 200 %, droite à gauche, thème sombre.
   Réseau : fixtures (e2e/fixtures.mjs) et serveur simulé de l'accord (mêmes règles que
   0097 pour ce qui est essayé ici) ; rien ne sort. Aucun numéro n'est composé.
   ============================================================================= */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { TABLES, RPC, USER } from "./fixtures.mjs";
import { fuseauDeMidi } from "./lib/fuseau.mjs";

/** Un seul fuseau pour tout le parcours. */
const FUSEAU = fuseauDeMidi();

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE_URL = "https://demo-cocon.supabase.co";
const STORAGE_KEY = "sb-demo-cocon-auth-token";
const FAM = TABLES.families[0].id;
const LEA = TABLES.children[0].id;
const HUGO = "c0a1b2c3-0000-4000-8000-0000000000a2";
const J = 24 * 3600_000;
const iso = (dansMs = 0) => new Date(Date.now() + dansMs).toISOString();

const outDir = mkdtempSync(join(tmpdir(), "cocon-appels-"));
const shots = process.env.E2E_CAPTURES || outDir;
mkdirSync(shots, { recursive: true });
process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
console.log("→ build (dossier temporaire)…");
await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: "warn", build: { outDir }, preview: { port: 4186, strictPort: false, open: false } });
const base = server.resolvedUrls.local[0];
const executablePath = process.env.PW_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const browser = await chromium.launch({ executablePath, args: ["--lang=fr-FR"] });

let passed = 0;
const ok = (msg) => { passed++; console.log(`  ✓ ${msg}`); };

function session() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aud: "authenticated", exp, email: USER.email, aal: "aal1", amr: [{ method: "password", timestamp: exp - 60 }] })}.c2lnbmF0dXJl`;
  return { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "refresh-factice", user: USER };
}

/* --- Serveur simulé de l'accord ------------------------------------------------- */
const telephone = (over = {}) => ({ device_id: "telephone-1", supported: true, sharing: "off", since: null, can_read: null, decision: null, decided_at: null, ...over });
const partage = (over = {}) => telephone({ sharing: "on", since: iso(-J), can_read: true, decision: "accepted", decided_at: iso(-J), ...over });
const accord = (over = {}) => ({ basis: "child_assent", terms_ok: true, terms_version: "2026-12-26", phones: [telephone()], request: null, next_request_at: null, server_time: iso(), ...over });
/** `journal` : les appels que la page peut lire (comm_events). */
const serveur = (over = {}) => ({ appels: [], accords: { [LEA]: accord(), [HUGO]: accord() }, consents: TABLES.consents, journal: TABLES.comm_events, ...over });

/** Deux numéros qui finissent pareil, un numéro court, en 08 ou par Internet, et un numéro masqué. */
const CORRESPONDANTS = [["a91f3c", "0001"], ["c40e88", "0001"], ["7be20d", "0002"], ["5d1c77", null], [null, null]]
  .map(([debut, fin], i) => ({ ...TABLES.comm_events[0], id: `appel-${i}`, counterparty_hash: debut && debut.padEnd(64, "0"), counterparty_last4: fin, occurred_at: iso(-(i + 1) * 3600_000) }));

class Refus extends Error {}
const refuser = (code) => { throw new Refus(code); };

/** Règles de calls_consent_* (0097) et de child_attest (0048), pour ce qui est essayé ici. */
const FONCTIONS = {
  calls_consent_view: (a) => a,
  calls_consent_request: (a) => {
    if (!a.terms_ok) refuser("calls_terms_required");
    if (a.request?.status === "pending") refuser("calls_request_pending");
    if (a.next_request_at) refuser("calls_request_too_soon");
    a.request = { id: `demande-${Math.random()}`, status: "pending", requested_at: iso(), received_at: null, answered_at: null };
    return a;
  },
  calls_consent_stop: (a) => {
    if (a.request?.status === "pending") Object.assign(a.request, { status: "cancelled", answered_at: iso() });
    for (const p of a.phones) if (p.sharing === "on") Object.assign(p, { sharing: "off", since: null, decision: "stopped", decided_at: iso() });
    return a;
  },
  child_attest: (a) => { a.terms_ok = true; return { attested: true }; },
};

async function simulerReseau(context, etat) {
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === new URL(base).origin) return route.continue();
    if (url.origin !== SUPABASE_URL) return route.abort();
    const json = (body, status = 200) => route.fulfill({
      status, contentType: "application/json", body: JSON.stringify(body),
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" },
    });
    if (req.method() === "OPTIONS") return json({});
    const path = url.pathname;
    if (path.startsWith("/auth/v1/user")) return json(USER);
    if (path.startsWith("/auth/v1/token")) return json(session());
    if (path.startsWith("/rest/v1/rpc/")) {
      const fn = path.split("/").pop();
      if (!FONCTIONS[fn]) return json(RPC[fn] ? RPC[fn]() : null);
      const args = JSON.parse(req.postData() || "{}");
      if (etat.absente) return json({ code: "PGRST202", message: `Could not find the function public.${fn}` }, 404);
      if (etat.panne) return json({ code: "XX000", message: "erreur simulée" }, 500);
      etat.appels.push({ fn, enfant: args.p_child_id });
      // « avant » : pendant que l'envoi est en route ; « apres » : pendant que la réponse revient.
      await etat.avant?.(fn, etat);
      let reponse, statut = 200;
      try { reponse = structuredClone(FONCTIONS[fn](etat.accords[args.p_child_id])); } catch (e) {
        if (!(e instanceof Refus)) throw e;
        [reponse, statut] = [{ code: "P0001", message: e.message }, 400];
      }
      await etat.apres?.(fn);
      return json(reponse, statut);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.slice("/rest/v1/".length);
      if (req.method() !== "GET" && req.method() !== "HEAD") return json([], 201);
      let rows = TABLES[table] ?? [];
      if (table === "children") rows = [{ ...rows[0], supervision_ended_at: etat.fin ?? null }, { ...rows[0], id: HUGO, display_name: "Hugo", birth_date: `${new Date().getFullYear() - 12}-01-10`, age_profile: "preteen" }];
      if (table === "call_sharing") {
        await etat.avantPartages?.();
        if (etat.pannePartages) return json({ message: "Erreur simulée" }, 403);
        rows = etat.partages ?? [];
      }
      if (table === "consents") rows = etat.consents;
      if (table === "comm_events") rows = etat.journal;
      if (table === "sos_events") rows = [];
      for (const [k, v] of url.searchParams) {
        if (v.startsWith("eq.") && !["select", "order", "limit"].includes(k)) rows = rows.filter((r) => r[k] === undefined || String(r[k]) === v.slice(3));
      }
      const range = `${rows.length ? `0-${rows.length - 1}` : "*"}/${rows.length}`;
      if (req.method() === "HEAD") return route.fulfill({ status: 200, headers: { "content-range": range, "access-control-allow-origin": "*", "access-control-expose-headers": "Content-Range" }, body: "" });
      if ((req.headers()["accept"] || "").includes("vnd.pgrst.object")) return rows[0] ? json(rows[0]) : json({ code: "PGRST116", message: "0 rows" }, 406);
      return json(rows);
    }
    return json({});
  });
  await context.routeWebSocket(/\/realtime\/v1\//, () => {});
}

async function ouvrir(etat, { vue = "calls", viewport = { width: 1280, height: 800 }, options = {}, horloge = false } = {}) {
  const context = await browser.newContext({ locale: "fr-FR", timezoneId: FUSEAU, reducedMotion: "reduce", viewport, ...options });
  await simulerReseau(context, etat);
  await context.addInitScript(([k, s, v]) => { localStorage.setItem(k, s); localStorage.setItem("cp.view", v); }, [STORAGE_KEY, JSON.stringify(session()), vue]);
  const page = await context.newPage();
  if (horloge) await page.clock.install();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base);
  await page.waitForSelector("main h1");
  const carte = page.getByTestId("calls-consent");
  return {
    page, carte, statut: carte.getByTestId("calls-consent-status"), pastille: carte.getByTestId("calls-consent-badge"),
    bouton: (nom) => carte.getByRole("button", { name: nom, exact: true }),
    /** Cellules de la liste portant ce nom (ce qu'un lecteur d'écran dit). */
    correspondant: (nom) => page.getByRole("cell", { name: nom, exact: true }),
    /** Retour au premier plan : la console relit tout. */
    relire: () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))),
    fermer: async () => { assert.deepEqual(errors, []); await context.close(); },
  };
}
const envoyes = (etat, fn) => etat.appels.filter((a) => a.fn === fn);
const aLeFocus = (cible) => cible.evaluate((el) => el === document.activeElement);
/** Dans la liste des appels : rien ne sort de la carte, et aucun renseignement n'en recouvre un autre. */
const defautsDeListe = (liste) => liste.evaluate((carte) => {
  const cadre = carte.getBoundingClientRect();
  // Ce qui se voit seulement : le texte réservé aux lecteurs d'écran garde sa largeur, mais il est caché.
  const vus = (x) => [...x.childNodes].filter((n) => !n.matches?.(".visually-hidden"));
  const boites = (x) => vus(x).flatMap((n) => {
    const plage = document.createRange();
    plage.selectNode(n);
    return [...plage.getClientRects()];
  }).filter((b) => b.width > 1 && b.height > 1);
  const texte = (x) => vus(x).map((n) => n.textContent).join("").replace(/\s+/g, " ").trim() || "case à cocher";
  const defauts = [];
  for (const x of carte.querySelectorAll("h2, tbody td")) {
    if (boites(x).some((b) => b.right > cadre.right + 1 || b.left < cadre.left - 1)) defauts.push(`hors de la carte : « ${texte(x)} »`);
  }
  for (const ligne of carte.querySelectorAll("tbody tr")) {
    const cellules = [...ligne.cells].map((c) => ({ c, b: boites(c) }));
    cellules.forEach((x, i) => cellules.slice(i + 1).forEach((y) => {
      const touche = x.b.some((a) => y.b.some((b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1));
      if (touche) defauts.push(`« ${texte(x.c)} » et « ${texte(y.c)} » se recouvrent`);
    }));
  }
  return defauts;
});
const PAS_ENCORE = "Léa n’a pas encore accepté de partager ses appels : aucun n’arrive ici.";

try {
  for (const [cas, phone, version, visible] of [
    ["ancien accord", partage(), "2026-12-26", true],
    ["nouvel accord", partage(), "2026-12-29", false],
    ["refus", telephone({ decision: "refused", decided_at: iso() }), "2026-12-26", false],
    ["sans accord", telephone(), null, false],
    ["version inconnue", partage(), null, false],
  ]) {
    const etat = serveur({ partages: [
      { child_id: LEA, device_id: phone.device_id, active: phone.sharing === "on", decision: phone.decision, text_version: version },
      { child_id: LEA, device_id: "ancien-telephone", active: true, decision: "accepted", text_version: "2026-12-26" },
    ] });
    etat.accords[LEA].phones = [phone];
    const c = await ouvrir(etat);
    await c.statut.waitFor();
    await c.page.waitForLoadState("networkidle");
    const note = c.page.getByTestId("calls-full-number");
    assert.equal(await note.isVisible(), visible, cas);
    if (visible) {
      assert.equal((await note.locator("strong").innerText()).replace(/\s+/g, " "), "Numéro complet : en attente du nouvel accord de Léa.");
      assert.match(await note.innerText(), /nouveaux appels.*anciens garderont leurs 4 derniers chiffres/s);
    }
    await c.fermer();
    ok(`numéro complet — ${cas}`);
  }
  {
    const phone = partage();
    const ligne = { child_id: LEA, device_id: phone.device_id, active: true, decision: "accepted", text_version: "2026-12-26" };
    const etat = serveur({ partages: [ligne] });
    etat.accords[LEA].phones = [phone];
    const c = await ouvrir(etat);
    const note = c.page.getByTestId("calls-full-number");
    await note.waitFor();
    let liberer;
    const attente = new Promise((resolve) => { liberer = resolve; });
    etat.avantPartages = () => attente;
    etat.pannePartages = true;
    const version = (r) => new URL(r.url()).pathname === "/rest/v1/call_sharing";
    const requete = c.page.waitForRequest(version);
    const reponse = c.page.waitForResponse(version);
    await c.relire();
    await requete;
    try {
      assert.ok(await note.isVisible(), "La note reste visible pendant la relecture.");
    } finally { liberer(); }
    assert.equal((await reponse).status(), 403);
    await c.page.waitForLoadState("networkidle");
    assert.ok(await note.isVisible(), "Une panne ne change pas la dernière version connue.");
    etat.pannePartages = false;
    ligne.text_version = "2026-12-29";
    await c.relire();
    await note.waitFor({ state: "hidden" });
    ligne.text_version = "2026-12-26";
    await c.relire();
    await note.waitFor();
    etat.accords[LEA].phones = [telephone({ decision: "refused", decided_at: iso() })];
    await c.relire();
    await note.waitFor({ state: "hidden" });
    await c.fermer();
    ok("numéro complet — note stable pendant une relecture lente ou en échec, retrait au nouvel accord ou au refus");
  }
  // --- 1. Serveur plus ancien que la console, ou en panne ----------------------------
  {
    const etat = serveur({ absente: true });
    const c = await ouvrir(etat);
    await c.page.getByText("Journal des appels").waitFor();
    await c.page.waitForLoadState("networkidle");
    assert.equal(await c.carte.count(), 0);
    assert.equal(await c.page.locator(".msg.error").count(), 0);
    etat.journal = [];
    await c.relire();
    await c.page.getByText("Aucun appel partagé").waitFor();
    assert.equal(await c.page.getByText("Journal des appels").count(), 0);
    ok("serveur sans la fonction : pas de carte, pas d'erreur, la liste et sa page vide restent comme avant");
    await c.fermer();

    const p = await ouvrir(serveur({ panne: true, journal: [] }));
    await p.carte.locator(".msg.error").waitFor();
    assert.equal(await p.carte.locator("button").count(), 0);
    await p.page.getByText("Aucun appel partagé").waitFor();
    ok("panne du serveur : la carte le dit, sans bouton trompeur");
    await p.fermer();
  }

  // --- 2. Demander, attendre, accepter ------------------------------------------------
  {
    const etat = serveur({ journal: [] });
    const c = await ouvrir(etat, { horloge: true });
    await c.statut.getByText(PAS_ENCORE).waitFor();
    assert.equal(await c.pastille.innerText(), "Coupé");
    assert.match(await c.carte.innerText(), /Votre demande s’affichera sur son téléphone : Léa pourra l’accepter ou la refuser\./);
    const demander = await c.bouton("Demander l’accord de Léa").boundingBox();
    assert.ok(demander && demander.y + demander.height <= 800, "le bouton se voit sans défiler");
    const vides = ["Aucun appel partagé", "Aucun appel pour l’instant", "Journal des appels"];
    for (const texte of vides) assert.equal(await c.page.getByText(texte).count(), 0, `« ${texte} » : la page vide ne dit qu'une chose`);
    ok("page vide : elle dit pourquoi, et le bouton pour demander est juste là");
    assert.match(await c.statut.innerText(), /activer ce partage sans demande, dans la page « Appareil »/);
    // Lot A8 : l'explication complète est repliée tout en bas, et s'ouvre au clic.
    const details = c.page.getByTestId("calls-notice-details");
    assert.equal(await details.evaluate((d) => d.open), false, "explication repliée par défaut");
    await details.locator("summary").click();
    assert.ok(await c.page.getByText(/secours \(112, 15, 17, 18…\).*119, 3018, 3114.*jamais transmis, compté ni montré/).isVisible());
    ok("rien n'est partagé au départ ; l'explication repliée dit que les appels aux secours et d'aide ne sont jamais montrés");
    assert.equal(envoyes(etat, "calls_consent_request").length, 0);

    await c.bouton("Demander l’accord de Léa").click();
    await c.statut.getByText("Léa n’a pas encore répondu à votre demande.").waitFor();
    assert.match(await c.statut.innerText(), /Demande envoyée à \d{2}:\d{2}\. Son téléphone ne l’a pas encore reçue\./);
    assert.equal(await c.pastille.innerText(), "En attente");
    assert.deepEqual(envoyes(etat, "calls_consent_request"), [{ fn: "calls_consent_request", enfant: LEA }]);
    assert.equal(await c.bouton("Demander l’accord de Léa").count(), 0, "une seule demande à la fois");
    assert.ok(await aLeFocus(c.statut), "le clavier reprend au nouvel état");
    ok("demande envoyée une seule fois, avec son heure ; pas encore reçue ; le bouton laisse la place à « Annuler la demande »");

    etat.accords[LEA].request.received_at = iso();
    await c.page.clock.fastForward(16_000);
    await c.statut.getByText(/Reçue par son téléphone à \d{2}:\d{2}\./).waitFor();
    ok("« reçue par son téléphone » apparaît tout seul, sans recharger la page");

    Object.assign(etat.accords[LEA].request, { status: "accepted", answered_at: iso() });
    etat.accords[LEA].phones[0] = partage({ since: iso(), decided_at: iso(), can_read: false });
    await c.page.clock.fastForward(16_000);
    await c.statut.getByText(/Léa a accepté à \d{2}:\d{2}, mais il manque l’autorisation d’Android/).waitFor();
    assert.equal(await c.pastille.innerText(), "En attente");
    for (const texte of vides) assert.equal(await c.page.getByText(texte).count(), 0, texte);
    ok("accepté sans l'autorisation d'Android : la console dit que rien n'arrive, et pourquoi");

    etat.accords[LEA].phones[0].can_read = true;
    await c.page.clock.fastForward(16_000);
    await c.statut.getByText(/^Léa a accepté à \d{2}:\d{2}\.$/).waitFor();
    assert.equal(await c.pastille.innerText(), "Partagé");
    assert.equal(await c.bouton("Demander l’accord de Léa").count(), 0);
    const lectures = etat.appels.length;
    await c.page.clock.fastForward(60_000);
    await c.page.waitForTimeout(200);
    assert.equal(etat.appels.length, lectures, "plus rien à attendre : plus de relecture répétée");
    ok("partagé : date de l'accord, et la console cesse d'interroger le serveur");
    await c.page.getByText("Aucun appel pour l’instant").waitFor();
    assert.ok(await c.page.getByText(/^Les prochains appels de Léa s’ajouteront ici quand son téléphone les enverra\./).isVisible());
    etat.journal = TABLES.comm_events;
    await c.relire();
    await c.correspondant("Numéro finissant par 00 01").first().waitFor();
    for (const texte of vides.slice(0, 2)) assert.equal(await c.page.getByText(texte).count(), 0, texte);
    ok("partagé, encore aucun appel : la page dit d'attendre ; puis les appels s'affichent");

    // --- 3. Arrêter ---------------------------------------------------------------------
    const arreter = c.bouton("Arrêter le partage");
    await arreter.click();
    const question = c.carte.getByText("Arrêter le partage des appels de Léa ?");
    await question.waitFor();
    assert.match(await c.carte.locator(".confirm-box").innerText(), /numéros complets enregistrés sont supprimés immédiatement.*c’est Léa qui décide/s);
    await c.bouton("Ne rien changer").click();
    assert.equal(await question.count(), 0);
    assert.ok(await aLeFocus(arreter), "le focus revient au bouton");
    assert.equal(envoyes(etat, "calls_consent_stop").length, 0);
    ok("« Ne rien changer » : aucun envoi au serveur");
    await arreter.click();
    await c.bouton("Oui, arrêter").click();
    await c.statut.getByText(/Un parent a arrêté le partage à \d{2}:\d{2}\. Plus rien n’est recueilli\./).waitFor();
    assert.equal(await c.pastille.innerText(), "Coupé");
    assert.ok(await c.bouton("Demander l’accord de Léa").isEnabled());
    await c.page.getByTestId("period-more-btn").click();
    await c.page.getByTestId("period-more-menu").locator('[data-period="all"]').click();
    assert.equal(await c.correspondant("Numéro finissant par 00 01").count(), 3);
    ok("arrêté par un parent : plus rien n'est recueilli, les appels déjà partagés restent affichés");
    await c.fermer();
  }

  // --- La liste : ce que l'on voit d'un correspondant ---------------------------------------
  {
    const c = await ouvrir(serveur());
    await c.page.getByTestId("period-more-btn").click();
    await c.page.getByTestId("period-more-menu").locator('[data-period="all"]').click();
    const vues = () => c.page.locator("table.tbl tbody tr").evaluateAll((lignes) => lignes.map((l) => [...l.cells].filter((td) => !td.classList.contains("col-check")).map((x) => {
      const copie = x.cloneNode(true);
      copie.querySelectorAll(".visually-hidden").forEach((cache) => cache.remove());
      return copie.textContent.replace(/\s+/g, " ").trim();
    })));
    await c.correspondant("Numéro finissant par 00 01").first().waitFor();
    assert.deepEqual(await c.page.locator("table.tbl thead th:not(.col-check)").allInnerTexts().then((t) => t.map((x) => x.toLowerCase())), ["correspondant", "type", "durée", "date et heure"]);
    const lignes = await vues();
    assert.deepEqual(lignes.map(([qui]) => qui), ["•• •• 00 01", "•• •• 00 02", "•• •• 00 01", "•• •• 00 03", "•• •• 00 01", "Numéro masqué"]);
    assert.deepEqual(lignes.slice(0, 5).map(([, type, duree]) => `${type} ${duree}`), ["Entrant 4 min 12 s", "Sortant 2 min", "Manqué —", "Entrant 11 min", "Sortant 45 s"]);
    for (const [, , , quand] of lignes) assert.match(quand, /^(aujourd’hui|hier|\d{1,2} \S+( \d{4})?) à \d{2}:\d{2}$/, "le jour est toujours écrit");
    assert.doesNotMatch(await c.page.content(), /a91f|7be2|c40e/, "aucun code quand les chiffres suffisent");
    await c.page.getByTestId("calls-more-menu").locator("summary").click();
    await c.page.getByRole("menuitem", { name: "Sélectionner" }).click();
    assert.match(await c.page.locator("table.tbl input.row-check").first().getAttribute("aria-label"), /^Sélectionner : Numéro finissant par 00.01 — (aujourd’hui|hier) à/);
    ok("la liste : 4 derniers chiffres, type, durée, date et heure ; aucun code à l'écran");
    await c.fermer();

    const d = await ouvrir(serveur({ journal: CORRESPONDANTS }));
    await d.page.getByTestId("period-more-btn").click();
    await d.page.getByTestId("period-more-menu").locator('[data-period="all"]').click();
    await d.correspondant("Numéro finissant par 00 01 · a91f").waitFor();
    const seconds = await d.page.locator("table.tbl tbody tr td.who").evaluateAll((els) => els.map((el) => (el.querySelector("[aria-hidden]") ?? el).textContent.replace(/\s+/g, " ")));
    assert.deepEqual(seconds, ["•• •• 00 01 · a91f", "•• •• 00 01 · c40e", "•• •• 00 02", "Numéro court ou spécial", "Numéro masqué"]);
    assert.ok(await d.page.getByText(/le petit repère à côté \(par exemple « a91f »\) évite de les confondre/).isVisible());
    ok("deux numéros qui finissent pareil : un petit repère les distingue, expliqué sous la liste ; numéro court ou masqué : aucun chiffre");
    await d.fermer();
  }

  // --- 4. Refus et retrait ----------------------------------------------------------------
  for (const [decision, phrase] of [["refused", /Léa a refusé à \d{2}:\d{2}\. Rien n’est recueilli\./], ["withdrawn", /Léa a arrêté le partage à \d{2}:\d{2}\. Plus rien n’est recueilli\./]]) {
    const etat = serveur();
    etat.accords[LEA] = accord({ phones: [telephone({ decision, decided_at: iso() })], next_request_at: iso(7 * J) });
    const c = await ouvrir(etat);
    await c.statut.getByText(phrase).waitFor();
    assert.match(await c.statut.innerText(), /Vous pourrez refaire une demande le \d{1,2}\s\S+(\s\d{4})? à \d{2}:\d{2}\./);
    assert.ok(await c.bouton("Demander l’accord de Léa").isDisabled());
    ok(`${decision === "refused" ? "refusé" : "retiré"} : la date, celle de la prochaine demande possible, et un bouton désactivé jusque-là`);
    await c.fermer();
  }

  // --- 5. Annuler ; demande que le serveur refuse ----------------------------------------
  {
    const etat = serveur();
    const c = await ouvrir(etat);
    // L'autre parent a demandé juste avant : ce parent ne le sait pas encore.
    etat.avant = (fn, e) => {
      if (fn !== "calls_consent_request") return;
      e.accords[LEA].request = { id: "demande-autre", status: "pending", requested_at: iso(-60_000), received_at: null, answered_at: null };
      delete e.avant;
    };
    await c.bouton("Demander l’accord de Léa").click();
    await c.carte.getByRole("alert").getByText("Une demande attend déjà la réponse de votre enfant.").waitFor();
    await c.statut.getByText("Léa n’a pas encore répondu à votre demande.").waitFor();
    ok("l'autre parent a déjà demandé : la raison est donnée, et l'état affiché est le vrai");
    await c.bouton("Annuler la demande").click();
    await c.statut.getByText(PAS_ENCORE).waitFor();
    assert.equal(await c.carte.getByRole("alert").count(), 0);
    assert.deepEqual(envoyes(etat, "calls_consent_stop"), [{ fn: "calls_consent_stop", enfant: LEA }]);
    ok("annuler sa demande : un appui, sans effet sur le reste");
    await c.fermer();
  }

  // --- Réponses qui se croisent : l'écran garde le dernier état, jamais un état dépassé ------
  for (const [cas, moment, lente] of [["une relecture qui traîne", "apres", "calls_consent_view"], ["une relecture pendant l'envoi", "avant", "calls_consent_request"]]) {
    const etat = serveur();
    const c = await ouvrir(etat);
    await c.statut.getByText(PAS_ENCORE).waitFor();
    let lacher;
    const retenue = new Promise((r) => { lacher = r; });
    etat[moment] = (fn) => (fn === lente ? retenue : undefined);
    const demander = async () => {
      const partie = c.page.waitForRequest((r) => r.url().endsWith("/calls_consent_request"));
      await c.bouton("Demander l’accord de Léa").click();
      await partie;
    };
    if (moment === "apres") {
      const partie = c.page.waitForRequest((r) => r.url().endsWith("/calls_consent_view"));
      await c.relire();
      await partie;
      await demander();
      await c.statut.getByText("Léa n’a pas encore répondu à votre demande.").waitFor();
    } else {
      await demander();
      const relue = c.page.waitForResponse((r) => r.url().includes("/rest/v1/comm_events"));
      await c.relire();
      await (await relue).finished();
      await c.page.waitForTimeout(300); // le temps qu'une lecture de trop parte et revienne
    }
    const recue = c.page.waitForResponse((r) => r.url().endsWith(`/${lente}`));
    lacher();
    await (await recue).finished();
    await c.page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
    assert.match(await c.statut.innerText(), /Demande envoyée à/, cas);
    await c.fermer();
  }
  ok("réponses qui se croisent : la demande envoyée reste affichée");

  // --- 6. Application trop ancienne --------------------------------------------------------
  {
    const etat = serveur();
    etat.accords[LEA] = accord({ phones: [telephone({ supported: false })] });
    const c = await ouvrir(etat);
    await c.statut.getByText(/n’a pas encore indiqué qu’elle sait recevoir cette demande.*Léa ne verra rien\./).waitFor();
    assert.doesNotMatch(await c.statut.innerText(), /sans demande|s’affichera sur son téléphone/);
    await c.bouton("Demander l’accord de Léa").click();
    await c.statut.getByText("Léa n’a pas encore répondu à votre demande.").waitFor();
    assert.match(await c.statut.innerText(), /Léa ne verra rien/);
    assert.doesNotMatch(await c.statut.innerText(), /ne l’a pas encore reçue/);
    ok("application trop ancienne : la console ne promet pas que l'enfant verra la demande");
    await c.fermer();
  }

  // --- 7. Textes à confirmer d'abord ; accord périmé ------------------------------------------
  {
    const etat = serveur();
    etat.accords[LEA] = accord({ terms_ok: false });
    const c = await ouvrir(etat);
    const textes = c.carte.getByTestId("attest-refresh");
    await textes.waitFor();
    assert.equal(await c.bouton("Demander l’accord de Léa").count(), 0);
    for (const caseACocher of await textes.getByRole("checkbox").all()) await caseACocher.check();
    await textes.getByRole("button").last().click();
    await c.bouton("Demander l’accord de Léa").waitFor();
    assert.equal(envoyes(etat, "child_attest").length, 1);
    ok("textes mis à jour : à confirmer dans la carte, puis la demande devient possible");
    etat.accords[LEA].phones[0] = telephone({ sharing: "age", decision: "accepted", decided_at: iso(-30 * J) });
    await c.relire();
    await c.statut.getByText(/Léa avait accepté, mais son âge a changé : cet accord ne compte plus\./).waitFor();
    assert.equal(await c.pastille.innerText(), "Coupé");
    ok("accord devenu trop ancien (âge) : « Coupé », c'est à l'enfant de choisir à nouveau");
    await c.fermer();
  }

  // --- 8. Un enfant à la fois -------------------------------------------------------------------
  {
    const etat = serveur();
    etat.accords[HUGO].request = { id: "demande-hugo", status: "pending", requested_at: iso(), received_at: iso(), answered_at: null };
    const c = await ouvrir(etat);
    await c.statut.getByText(PAS_ENCORE).waitFor();
    // La réponse pour Hugo tarde : l'état de Léa ne doit pas passer pour le sien en attendant.
    let lacher;
    const retenue = new Promise((r) => { lacher = r; });
    etat.avant = () => (etat.appels.at(-1).enfant === HUGO ? retenue : undefined);
    const partie = c.page.waitForRequest((r) => r.url().endsWith("/calls_consent_view") && r.postData().includes(HUGO));
    await c.page.getByTestId(`child-pill-${HUGO}`).click();
    await partie;
    await c.carte.getByRole("heading", { name: "Accord de Hugo" }).waitFor();
    assert.deepEqual([await c.statut.count(), await c.carte.getByRole("button").count()], [0, 0], "l'état de Léa est affiché sous le nom de Hugo");
    lacher();
    await c.statut.getByText("Hugo n’a pas encore répondu à votre demande.").waitFor();
    await c.page.getByTestId(`child-pill-${LEA}`).click();
    await c.statut.getByText(PAS_ENCORE).waitFor();
    assert.doesNotMatch(await c.statut.innerText(), /Hugo|Demande envoyée/);
    ok("changer d'enfant : chacun son accord, sa demande et son nom");
    await c.fermer();

    const fini = await ouvrir(serveur({ fin: iso(-J) }));
    await fini.page.getByText("Journal des appels").waitFor();
    await fini.page.waitForLoadState("networkidle");
    assert.equal(await fini.carte.count(), 0);
    ok("supervision terminée (18 ans) : plus rien à demander, la carte n'apparaît pas");
    await fini.fermer();
  }

  // --- 9. Registre des accords ---------------------------------------------------------------------
  {
    const ligne = (id, basis, granted, source, heures) => ({ id, family_id: FAM, child_id: LEA, purpose: "call_details", basis, granted, granted_by: basis === "parental_authority" ? USER.id : null, version: "2026-12-26", source, created_at: iso(-heures * 3600_000) });
    const etat = serveur({ consents: [ligne("a1", "parental_authority", false, "deactivation", 1), ligne("a2", "child_assent", false, "deactivation", 2), ligne("a3", "child_assent", true, "rpc", 3), ligne("a4", "child_assent", false, "rpc", 4)] });
    const c = await ouvrir(etat, { vue: "privacy" });
    const registre = c.page.getByTestId("consents-card");
    await registre.getByText("Détail des appels (choix de l’enfant)").first().waitFor();
    const lignes = await registre.locator("li").evaluateAll((els) => els.map((el) => el.innerText.replace(/\s+/g, " ")));
    assert.deepEqual(lignes.map((l) => l.split(" ")[0]), ["Retrait", "Retrait", "Accord", "Refus"]);
    assert.match(lignes[0], /Parent · coupure d’une fonction/);
    assert.match(lignes[1], /Enfant \(assentiment\) · coupure d’une fonction/);
    ok("registre : l'arrêt par un parent, le retrait, l'accord et le refus de l'enfant se distinguent");
    await c.fermer();
  }

  // --- 10. Petits écrans, texte à 200 %, droite à gauche, sombre ------------------------------------
  const situations = {
    rien: () => accord(),
    attente: () => accord({ request: { id: "d", status: "pending", requested_at: iso(-3600_000), received_at: iso(-1800_000), answered_at: null } }),
    partage: () => accord({ phones: [partage()] }),
    autorisation: () => accord({ phones: [partage({ can_read: false })] }),
    refuse: () => accord({ phones: [telephone({ decision: "refused", decided_at: iso(-J) })], next_request_at: iso(6 * J) }),
    ancienne: () => accord({ phones: [telephone({ supported: false })] }),
    textes: () => accord({ terms_ok: false }),
  };
  const TEXTE_AGRANDI = ["195", "640"];
  const formats = [
    ["390", { width: 390, height: 844 }, {}], ["1280", { width: 1280, height: 800 }, {}], ["320", { width: 320, height: 640 }, {}],
    // Texte à 200 % : la même page dans une fenêtre deux fois plus étroite.
    ["195", { width: 195, height: 422 }, {}], ["640", { width: 640, height: 400 }, {}],
    ["390-sombre", { width: 390, height: 844 }, { colorScheme: "dark" }], ["390-rtl", { width: 390, height: 844 }, { rtl: true }],
  ];
  for (const [nom, viewport, { rtl, ...options }] of formats) {
    const etat = serveur();
    const c = await ouvrir(etat, { viewport, options: { deviceScaleFactor: 2, ...options } });
    if (rtl) await c.page.evaluate(() => { document.documentElement.dir = "rtl"; });
    for (const [situation, faire] of Object.entries(situations)) {
      etat.accords[LEA] = faire();
      etat.journal = situation === "partage" ? TABLES.comm_events : [];
      const lue = c.page.waitForResponse((r) => r.url().endsWith("/calls_consent_view"));
      await c.relire();
      await lue;
      await c.statut.waitFor();
      await c.page.getByText("Journal des appels").waitFor({ state: situation === "partage" ? "visible" : "detached" });
      if (situation === "partage") {
        const liste = c.page.locator(".card:has(table.tbl)");
        await liste.evaluate((el) => el.scrollIntoView({ block: "start" }));
        await liste.screenshot({ path: join(shots, `appels-liste-${nom}.png`) });
        assert.deepEqual(await defautsDeListe(liste), [], `${nom}, liste des appels`);
        etat.journal = CORRESPONDANTS;
        await c.relire();
        await c.correspondant("Numéro court ou spécial").waitFor();
        assert.deepEqual(await defautsDeListe(liste), [], `${nom}, liste avec repères`);
        await c.bouton("Arrêter le partage").click();
      }
      await c.carte.locator("details.free-help").evaluate((d, ouvert) => { d.open = ouvert; }, situation === "rien");
      // Texte à 200 % : l'en-tête et les tuiles dépassent déjà (LOTS 31 et 33), et l'encadré d'attestation de la
      // page Famille serre ses mots. La carte, elle, ne sort jamais de l'écran et ne coupe pas ses propres textes.
      const defauts = await c.carte.evaluate((carte) => [carte, ...carte.querySelectorAll("*")].flatMap((x) => {
        const r = x.getBoundingClientRect();
        const dehors = r.width > 0 && !x.closest("svg") && (r.right > document.documentElement.clientWidth + 1 || r.left < -1);
        const coupe = x.matches("button, p, li, h2, label, .badge") && !x.closest("form") && x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).display !== "inline";
        return dehors || coupe ? [`${dehors ? "hors de l'écran" : "coupé"} : ${x.tagName.toLowerCase()} « ${x.textContent.trim().slice(0, 40)} »`] : [];
      }));
      assert.deepEqual(defauts, [], `${nom}, ${situation}`);
      const over = await c.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(over <= 0 || TEXTE_AGRANDI.includes(nom), `${nom}, ${situation} : défilement horizontal de ${over}px`);
      await c.carte.evaluate((el) => el.scrollIntoView({ block: "start" }));
      if (nom === "390" || nom === "1280") await c.page.screenshot({ path: join(shots, `appels-${situation}-${nom}.png`) });
      else if (["rien", "partage", "refuse"].includes(situation)) await c.carte.screenshot({ path: join(shots, `appels-${situation}-${nom}.png`) });
    }
    ok(`${nom} : ${Object.keys(situations).length} situations, la carte et la liste tiennent dans l'écran, rien n'est coupé ni recouvert`);
    await c.fermer();
  }

  console.log(`\n${passed} contrôles réussis.`);
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
  rmSync(outDir, { recursive: true, force: true });
}
