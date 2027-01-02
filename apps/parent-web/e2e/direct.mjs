#!/usr/bin/env node
/* =============================================================================
   LOT 30 — Parcours de la console : « direct » (console ouverte, relevé du
   téléphone environ chaque minute).              npm run e2e:tous -- direct
   Famille fictive DURAND, enfants Léa (tablette) et Hugo (sans relevé).
     1. Battement tout de suite à l'ouverture, puis toutes les 30 s ; tout de
        suite aussi au changement d'enfant. Il demande la relève rapide des commandes
        tant que le parent est actif : sur « Règles d'accès », tant que le direct n'est
        pas en pause ; ailleurs, 2 minutes après le dernier geste. Relève rapide
        retombée : le premier geste, ou l'entrée dans « Règles d'accès », fait partir
        un battement tout de suite (observation n° 2 du 27/12/2026).
     2. Un relevé arrive : relecture LÉGÈRE seulement (ce que le relevé contient, pas
        l'historique), et la pastille dit « environ chaque minute ». Aucun relevé : rien
        n'est relu. Plus rien ne vient ensuite : elle le dit, et n'est plus verte.
     3. Page cachée : plus aucun battement ; au retour, battement immédiat.
     4. 10 minutes sans geste : le battement s'arrête, la pastille le dit ; il
        reprend au premier geste (une page qui bouge sous la souris n'en est pas un).
     5. Appli enfant trop ancienne : dit seulement après un signe de vie.
     6. Fonction absente du serveur, réponse vide, panne ou serveur muet : aucun message,
        la pastille garde son texte habituel ; une panne est réessayée, une absence non.
     7. Lecture des données en échec (réseau pas encore revenu) : le battement suivant
        les relit EN ENTIER, et le message d'erreur part seul, sans clignoter.
     8. La page ne bouge pas quand le texte de la pastille change : même hauteur dans tous
        ses états et bandeau SOS immobile, de 320 à 1280 px ; texte à 200 %, de droite à
        gauche, prénom long.
     9. Premier appui après une pause : le bouton touché est bien celui qui répond.
    10. Page « Localisation » : rien ne laisse croire que la position suit chaque minute.
    11. Bandeau des protections : il compte le dernier relevé réussi.
    12. Listes d'applications : même ordre avant et après deux relevés (LOTS 29 et 34).
    13. Relève rapide demandée dès l'ouverture sur toutes les pages ; le battement ne porte
        que l'enfant et ce choix, et aucun geste ne fait partir de commande.
    14. « Actualiser » : un battement part AU MOMENT de l'envoi, avant la commande ; la
        phrase dit ce qui va se passer sans promettre l'instant, puis l'heure d'arrivée
        du compte rendu du téléphone.
    15. « Demander la position » : même chose, avec l'heure limite de la demande.
    16. Ordinateur du parent en avance sur le serveur : la demande de position n'est jamais relue
        plus lentement qu'avant (5 s).
    17. « Verrouiller » et « À table ! » préviennent aussi le battement ; un envoi après une
        pause ne fait partir qu'un battement.
    18. 320 px et texte à 200 % : les phrases se lisent jusqu'au bout.
   Réseau : Supabase est servi par des fixtures (e2e/fixtures.mjs) ; rien ne sort.
   Le temps de la page est avancé à la main (page.clock) : aucune attente réelle.
   ============================================================================= */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { fuseauDeMidi } from "./lib/fuseau.mjs";
import { deplierLesRegles } from "./lib/regles-ouvertes.mjs";

// L'essai et la page partagent le même fuseau, donc le même « aujourd'hui » : avec une machine à l'heure
// universelle et une page à l'heure de Paris, leurs dates différaient d'un jour entre minuit et 1 h.
const FUSEAU = fuseauDeMidi();
process.env.TZ = FUSEAU;
// Les relevés relatifs doivent eux aussi être créés dans ce fuseau.
const { TABLES, RPC, USER, dayKey } = await import("./fixtures.mjs");

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE_URL = "https://demo-cocon.supabase.co";
const STORAGE_KEY = "sb-demo-cocon-auth-token";
const FAM = TABLES.families[0].id;
const LEA = TABLES.children[0].id;
const HUGO = "c0a1b2c3-0000-4000-8000-000000000004";
const DEV = TABLES.devices[0].id;
const S = 1000;
const MIN = 60 * S;
// Pour rejouer le parcours avec un serveur lent, en millisecondes réelles.
const retardReponse = Number(process.env.DIRECT_REPONSE_MS ?? 0);
if (retardReponse) console.log(`→ Réponses aux battements retardées de ${retardReponse} ms.`);

const outDir = mkdtempSync(join(tmpdir(), "cocon-direct-"));
// Captures gardées si E2E_CAPTURES désigne un dossier ; sinon jetées avec le build.
const shots = process.env.E2E_CAPTURES || outDir;
mkdirSync(shots, { recursive: true });
process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
console.log("→ build (dossier temporaire)…");
await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: "warn", build: { outDir }, preview: { port: 4191, strictPort: false, open: false } });
const base = server.resolvedUrls.local[0];
const executablePath = process.env.PW_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const browser = await chromium.launch({ executablePath, args: ["--lang=fr-FR"] });

let passed = 0;
const ok = (msg) => { passed++; console.log(`  ✓ ${msg}`); };

function session() {
  const exp = Math.floor(Date.now() / 1000) + 3 * 3600;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aud: "authenticated", exp, email: USER.email, aal: "aal1", amr: [{ method: "password", timestamp: exp - 60 }] })}.c2lnbmF0dXJl`;
  return { access_token: jwt, token_type: "bearer", expires_in: 3 * 3600, expires_at: exp, refresh_token: "refresh-factice", user: USER };
}

/**
 * Serveur simulé, avec sa propre horloge (avancée en même temps que celle de la page).
 * [battement] : « ok » | « vide » | « absent » | « panne » | « muet » (la demande part, aucune
 * réponse n'arrive : Wi-Fi sans Internet). [enPanne] : tables (parmi DONNEES,
 * lues ensemble pour un enfant) qui répondent par une erreur. [sos] : un SOS en cours.
 */
const DONNEES = ["usage_daily", "device_status", "app_inventory", "comm_events", "devices"];
function serveur({ battement = "ok", declare = true, enPanne = [], sos = false, prenom = "Léa", avanceDuParent = 0 } = {}) {
  // [corps] : champs de chaque battement ; [envoyees] : commandes écrites par la page, telles que le
  // serveur les rend (l'essai y écrit ensuite la réponse du téléphone). [avanceDuParent] : de combien
  // l'horloge de l'ordinateur du parent avance sur celle du serveur, qui date les commandes.
  const etat = { avance: 0, battement, enPanne, avanceDuParent, battements: [], muets: 0, corps: [], lectures: [], commandes: [], envoyees: [] };
  etat.maintenant = () => Date.now() + etat.avance;
  etat.iso = (ilYa = 0) => new Date(etat.maintenant() - ilYa).toISOString();
  etat.dernierReleve = etat.iso(8 * MIN);
  etat.dernierSignal = etat.iso(1 * MIN);
  etat.declare = declare ? etat.iso(24 * 60 * MIN) : null;
  etat.usage = structuredClone(TABLES.usage_daily);
  etat.status = TABLES.device_status.map((r) => ({ ...r, captured_at: etat.iso(8 * MIN), created_at: etat.iso(8 * MIN) }));
  etat.applis = structuredClone(TABLES.app_inventory);
  etat.appels = TABLES.comm_events.map((c) => ({ ...c, created_at: c.occurred_at }));
  // Un relevé du téléphone : 30 minutes de plus aujourd'hui, état inchangé (aucune ligne device_status).
  etat.releve = () => {
    // L’application toujours autorisée n’alimente plus le temps compté de la tuile.
    etat.usage.find((u) => u.day === dayKey(0) && u.category === "video").total_foreground_ms += 30 * MIN;
    etat.dernierReleve = etat.iso();
    etat.dernierSignal = etat.iso();
  };
  etat.tables = () => ({
    ...TABLES,
    children: [{ ...TABLES.children[0], display_name: prenom }, { ...TABLES.children[0], id: HUGO, display_name: "Hugo", age_profile: "teen" }],
    sos_events: sos ? [{
      ...TABLES.sos_events[0], id: "sos-en-cours", status: "active", started_at: etat.iso(2 * MIN),
      acked_by: null, acked_at: null, ended_at: null, children: { display_name: prenom },
    }] : TABLES.sos_events,
    usage_daily: etat.usage, device_status: etat.status, app_inventory: etat.applis, comm_events: etat.appels,
    commands: [...TABLES.commands, ...etat.envoyees],
    devices: [{ ...TABLES.devices[0], last_seen_at: etat.dernierSignal }],
    device_report_state: [{
      device_id: DEV, child_id: LEA, applied_interval_min: 15, applied_at: etat.iso(24 * 60 * MIN),
      last_report_at: etat.dernierReleve, granted_usage_access: true, granted_overlay: true, granted_notifications: true, granted_location: true,
    }],
  });
  return etat;
}

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

async function simulerReseau(context, etat) {
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === new URL(base).origin) return route.continue();
    if (url.origin !== SUPABASE_URL) return route.abort();
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body), headers: CORS });
    if (req.method() === "OPTIONS") return json({});
    const path = url.pathname;
    if (path.startsWith("/auth/v1/user")) return json(USER);
    if (path.startsWith("/auth/v1/token")) return json(session());
    if (path.startsWith("/rest/v1/rpc/")) {
      const fn = path.split("/").pop();
      if (fn === "parent_watch_beat") {
        const args = JSON.parse(req.postData() || "{}");
        etat.battements.push({ enfant: args.p_child, rapide: args.p_fast });
        etat.corps.push(Object.keys(args).sort().join(", "));
        if (etat.battement === "muet") { etat.muets++; return; }
        if (retardReponse) await new Promise((r) => setTimeout(r, retardReponse));
        if (etat.battement === "vide") return json(null);
        if (etat.battement === "absent") return json({ code: "PGRST202", message: "Could not find the function public.parent_watch_beat" }, 404);
        if (etat.battement === "panne") return json({ message: "indisponible" }, 503);
        // Pendant un pas de temps, [avance] est déjà à la fin du pas : l'heure juste est celle de la page.
        const heure = await req.frame().evaluate(() => Date.now()).catch(() => etat.maintenant());
        return json({
          valid_ms: 90_000, server_now: new Date(heure).toISOString(),
          devices: args.p_child === LEA
            ? [{ device_id: DEV, last_report_at: etat.dernierReleve, last_seen_at: etat.dernierSignal, direct_ack_at: etat.declare }] : [],
        });
      }
      return json(RPC[fn] ? RPC[fn]() : null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.slice("/rest/v1/".length);
      if (req.method() === "POST" && table === "commands") {
        const envoi = JSON.parse(req.postData());
        etat.commandes.push(envoi);
        // Comme le serveur : en attente, valable 10 minutes.
        const ligne = {
          id: `cmd-envoyee-${etat.envoyees.length + 1}`, ...envoi, status: "pending", result_code: null,
          created_at: etat.iso(etat.avanceDuParent), expires_at: etat.iso(etat.avanceDuParent - 10 * MIN), delivered_at: null, acked_at: null,
        };
        etat.envoyees.push(ligne);
        return json((req.headers()["accept"] || "").includes("vnd.pgrst.object") ? ligne : [ligne], 201);
      }
      if (req.method() !== "GET" && req.method() !== "HEAD") return json([], 201);
      etat.lectures.push({ table, params: url.searchParams });
      if (etat.enPanne.includes(table)) return json({ message: "indisponible" }, 500);
      let rows = etat.tables()[table] ?? [];
      for (const [k, v] of url.searchParams) {
        if (["select", "order", "limit"].includes(k)) continue;
        if (v.startsWith("eq.")) rows = rows.filter((r) => r[k] === undefined || String(r[k]) === v.slice(3));
        if (v.startsWith("gte.")) rows = rows.filter((r) => r[k] === undefined || r[k] >= v.slice(4));
        if (v.startsWith("gt.")) rows = rows.filter((r) => r[k] === undefined || r[k] > v.slice(3));
        if (v.startsWith("in.(")) rows = rows.filter((r) => r[k] === undefined || v.slice(4, -1).split(",").includes(String(r[k])));
      }
      const range = `${rows.length ? `0-${rows.length - 1}` : "*"}/${rows.length}`;
      if (req.method() === "HEAD") {
        return route.fulfill({ status: 200, headers: { ...CORS, "content-range": range, "access-control-expose-headers": "Content-Range" }, body: "" });
      }
      if ((req.headers()["accept"] || "").includes("vnd.pgrst.object")) {
        return rows[0] ? json(rows[0]) : json({ code: "PGRST116", message: "0 rows" }, 406);
      }
      return json(rows);
    }
    return json({});
  });
  await context.routeWebSocket(/\/realtime\/v1\//, () => {});
}

async function ouvrir(etat, { vue = "overview", viewport = { width: 1280, height: 800 }, rtl = false, vu = ".status-pill" } = {}) {
  const context = await browser.newContext({ locale: "fr-FR", timezoneId: FUSEAU, reducedMotion: "reduce", viewport, deviceScaleFactor: 2 });
  await simulerReseau(context, etat);
  await deplierLesRegles(context);
  await context.addInitScript(([k, s, v, droite]) => {
    localStorage.setItem(k, s);
    if (!localStorage.getItem("cp.view")) localStorage.setItem("cp.view", v);
    // Page cachée ou visible, au choix de l'essai (le navigateur d'essai est toujours « visible »).
    let visible = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visible });
    window.montrer = (oui) => { visible = oui ? "visible" : "hidden"; document.dispatchEvent(new Event("visibilitychange")); };
    // Ordre dans lequel le battement et les commandes PARTENT de la page (avant le réseau).
    window.partis = [];
    // Contrairement à la liste « partis », ces compteurs ne sont jamais remis à zéro.
    window.battements = { envoyes: 0, reponses: 0 };
    const envoyer = window.fetch;
    window.fetch = (...appel) => {
      const adresse = String(appel[0]?.url ?? appel[0]);
      const methode = appel[1]?.method ?? appel[0]?.method ?? "GET";
      if (adresse.includes("/rpc/parent_watch_beat")) {
        window.partis.push("battement");
        window.battements.envoyes++;
        return envoyer(...appel).then((reponse) => {
          // fetch se résout dès les en-têtes. Attendre aussi le corps pour
          // ne pas dater la réponse du pas suivant (validité du direct).
          void reponse.clone().arrayBuffer().then(() => { window.battements.reponses++; });
          return reponse;
        });
      }
      if (methode === "POST" && adresse.includes("/rest/v1/commands")) window.partis.push("commande");
      else if (adresse.includes("/rpc/family_pause")) window.partis.push("pause familiale");
      return envoyer(...appel);
    };
    if (droite) document.addEventListener("DOMContentLoaded", () => { document.documentElement.dir = "rtl"; });
    sessionStorage.setItem("cp.overviewAll", "0");
  }, [STORAGE_KEY, JSON.stringify(session()), vue, rtl]);
  const page = await context.newPage();
  const erreurs = [];
  page.on("pageerror", (e) => erreurs.push(String(e)));
  await page.clock.install();
  await page.goto(base);
  await page.waitForSelector(vu);
  await page.waitForLoadState("networkidle").catch(() => {});
  // Tout relevé de l'essai arrive ainsi nettement après cette première lecture.
  await avancer(page, etat, 5 * S);
  return { context, page, erreurs, pastille: page.locator(".status-pill") };
}

// Le navigateur programme le prochain battement AVANT la réponse. Si l'horloge
// franchit le délai d'abandon (15 s) avant même que Playwright reçoive la requête,
// le serveur simulé ne la compte jamais. Attendre les deux côtés, y compris pour
// le battement immédiat d'un geste. Seul le serveur volontairement muet ne répond pas.
async function attendreBattements(page, etat) {
  await attendre(async () => {
    const { envoyes, reponses } = await page.evaluate(() => window.battements);
    return etat.battements.length === envoyes && reponses + etat.muets === envoyes;
  }, "réception des battements par le serveur et de leurs réponses par la page");
}

/** Heure de la page (horloge simulée), en ms. */
const heure = (page) => page.evaluate(() => Date.now());

/** Avance les deux horloges par pas plus courts que le délai d'abandon, même
 * quand le battement tombe au tout début du pas.
 * L'horloge de la page continue aussi de tourner seule : quand les deux avancent au même
 * instant, runFor peut perdre une partie du pas (1,5 à 11 s mesurées). La page prenait alors du
 * retard sur le serveur simulé, et un battement dû manquait au compte. Ce retard est rattrapé
 * tout de suite : chaque pas dure au moins le temps demandé. */
async function avancer(page, etat, ms) {
  await attendreBattements(page, etat);
  for (let reste = ms; reste > 0; reste -= 10 * S) {
    const pas = Math.min(reste, 10 * S);
    const fin = (await heure(page)) + pas;
    etat.avance += pas;
    await page.clock.runFor(pas);
    for (let essai = 0, retard; (retard = fin - (await heure(page))) > 0; essai++) {
      assert.ok(essai < 5, `l'horloge de la page garde ${retard} ms de retard`);
      await page.clock.runFor(retard);
    }
    await attendreBattements(page, etat);
  }
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(150);
}

/** Attend [fait] (réponse du réseau simulé, affichage), 5 s au plus. */
async function attendre(fait, quoi) {
  const fin = Date.now() + 5000;
  while (!(await fait())) {
    if (Date.now() > fin) assert.fail(`jamais vu : ${quoi}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
/** Seconde ligne de la pastille. */
const DEMANDE = /Relevé demandé, rien reçu pour l’instant$/;
const CHAQUE_MINUTE = /Nouveau relevé environ chaque minute$/;
const EN_PAUSE = /En pause : touchez l’écran pour reprendre$/;
const HABITUELLE = /(Prochain relevé (vers \d{2}:\d{2}|attendu maintenant)|Relevé en retard \(prévu toutes les 15 min\))$/;
const texte = async (l) => (await l.innerText()).replace(/\s+/g, " ").trim();
/** Le texte attendu finit par s'afficher (React écrit un instant après la réponse du serveur) ; sinon, dit ce qui est écrit. */
const dit = async (l, motif, quoi) => {
  await attendre(async () => motif.test(await texte(l)), quoi ?? String(motif)).catch(() => {});
  assert.match(await texte(l), motif, quoi);
};
/**
 * Comme [dit], mais 1,5 s au plus : pour juger un RYTHME de relecture. L'horloge de la page continue
 * d'avancer pendant une attente : après 5 s d'attente, une relecture deux fois plus lente passerait aussi.
 */
const ditVite = async (l, motif, quoi) => {
  const fin = Date.now() + 1500;
  while (!motif.test(await texte(l)) && Date.now() < fin) await new Promise((r) => setTimeout(r, 50));
  assert.match(await texte(l), motif, quoi);
};
const tables = (etat) => new Set(etat.lectures.map((l) => l.table));

try {
  // --- 1 et 2. Battement, relevé qui arrive, relecture légère -------------------------------
  {
    const etat = serveur();
    const { context, page, erreurs, pastille } = await ouvrir(etat);
    assert.deepEqual(etat.battements, [{ enfant: LEA, rapide: true }]);
    ok("ouverture : un battement tout de suite, pour l'enfant affiché, qui demande la relève rapide des commandes");
    assert.equal(await texte(pastille), "Appareil de Léa · relevé il y a 8 min Relevé demandé, rien reçu pour l’instant");
    ok("la pastille dit « demandé, rien reçu pour l'instant », sans heure annoncée ni cause supposée");
    await pastille.screenshot({ path: join(shots, "1-demande.png") });

    etat.lectures.length = 0;
    await avancer(page, etat, 30 * S);
    assert.deepEqual(etat.battements.slice(1), [{ enfant: LEA, rapide: true }]);
    assert.equal(etat.lectures.filter((l) => ["usage_daily", "device_status", "app_inventory", "comm_events"].includes(l.table)).length, 0);
    ok("30 s après : deuxième battement, relève rapide encore demandée ; aucun relevé nouveau, donc rien n'est relu");

    const total = () => page.locator(".tile-value").first().innerText();
    const avant = await total();
    // Depuis l'ouverture : une application installée, une autre retirée, un appel passé.
    const [retiree] = etat.applis;
    retiree.removed_at = etat.iso();
    etat.applis.push({ ...retiree, id: "inv-neuve", package_name: "fr.exemple.neuve", app_label: "Appli toute neuve", first_seen_at: etat.iso(), removed_at: null });
    etat.appels.push({ ...etat.appels[0], id: "call-neuf", occurred_at: etat.iso(2 * MIN), created_at: etat.iso() });
    const releveA = await page.evaluate(() => Date.now());
    etat.releve();
    await avancer(page, etat, 30 * S);
    await attendre(async () => CHAQUE_MINUTE.test(await texte(pastille)), "pastille « environ chaque minute »");
    await dit(pastille, /^Appareil de Léa · relevé (à l’instant|il y a 1 min) Nouveau relevé environ chaque minute$/);
    assert.doesNotMatch(await pastille.getAttribute("class"), /stale/);
    ok("un relevé arrive : la pastille verte dit « environ chaque minute »");
    await pastille.screenshot({ path: join(shots, "2-en-direct.png") });
    await page.screenshot({ path: join(shots, "2-en-direct-ordinateur.png") });
    for (const t of DONNEES) assert.equal(etat.lectures.filter((l) => l.table === t).length, 1, `${t} : relue une fois`);
    const filtre = (table, colonne) => etat.lectures.find((l) => l.table === table).params.get(colonne);
    assert.equal(filtre("usage_daily", "day"), `gte.${dayKey(2)}`);
    for (const t of ["device_status", "comm_events"]) assert.match(filtre(t, "created_at") ?? "", /^gt\./, `${t} : seulement les nouvelles lignes`);
    ok("relecture légère : 3 derniers jours, applications, appareils, nouvelles lignes d'état et nouveaux appels ; pas l'historique");
    assert.notEqual(await total(), avant);
    ok(`le temps d'écran affiché suit (${avant} → ${await total()})`);
    await page.locator(".sidebar .nav-item", { hasText: "Applications" }).click();
    await page.getByRole("searchbox").fill("appli toute");
    await attendre(async () => await page.locator(".app-row").count() === 1, "application installée pendant le direct");
    await page.getByRole("searchbox").fill(retiree.app_label);
    await attendre(async () => await page.locator(".app-row").count() === 0, "application retirée pendant le direct");
    await page.locator(".sidebar .nav-item", { hasText: "Appels" }).click();
    await page.getByTestId("period-more-btn").click();
    await page.getByTestId("period-more-menu").locator('[data-period="all"]').click();
    await attendre(async () => await page.locator(".tbl tbody tr").count() === etat.appels.length, "nouvel appel");
    ok("l'application installée apparaît, celle qui a été retirée disparaît, le nouvel appel s'ajoute");

    // Le téléphone s'endort après avoir répondu : ni « rien reçu », ni « chaque minute », ni vert.
    await avancer(page, etat, 5 * MIN);
    await dit(pastille, /^Appareil de Léa · relevé il y a \d+ min Plus aucun relevé reçu pour l’instant$/);
    // L'horloge de la page suit aussi le temps réel : le chiffre exact dépend de la machine. Redessiné
    // une fois par minute, il ne doit jamais retarder de plus d'une minute sur l'âge réel du relevé.
    const lu = Number(/il y a (\d+) min/.exec(await texte(pastille))[1]);
    const reel = Math.floor((await page.evaluate(() => Date.now()) - releveA) / MIN);
    assert.ok(reel >= 5 && (lu === reel || lu === reel - 1), `âge affiché : ${lu} min, âge réel : ${reel} min`);
    assert.match(await pastille.getAttribute("class"), /stale/);
    ok("des relevés arrivaient, puis plus rien : la pastille le dit, et n'est plus verte");

    // 5 minutes sans geste, hors de « Règles d'accès » : la relève rapide n'est plus demandée.
    assert.equal(etat.battements.at(-1).rapide, false);
    assert.ok(etat.battements.filter((b) => !b.rapide).length >= 5, "plusieurs battements sans relève rapide");
    ok("plus de 2 minutes sans geste : les battements continuent, sans demander la relève rapide");

    // Règles d'accès : battement immédiat avec la relève rapide.
    let n = etat.battements.length;
    await page.locator('.sidebar .nav-item', { hasText: "Règles & pauses" }).click();
    await attendre(() => etat.battements.length > n, "battement à l'entrée dans Règles d'accès");
    assert.deepEqual(etat.battements.at(-1), { enfant: LEA, rapide: true });
    await page.waitForTimeout(200);
    assert.equal(etat.battements.length, n + 1, "un seul battement pour l'appui et le changement de page");
    ok("entrée dans « Règles d'accès » : un battement immédiat, relève rapide demandée");
    await avancer(page, etat, 5 * MIN);
    assert.ok(etat.battements.slice(n).length >= 10 && etat.battements.slice(n).every((b) => b.rapide));
    ok("« Règles d'accès », 5 minutes sans geste : la relève rapide reste demandée, comme avant");
    // Les deux battements de la minute comptée doivent tomber loin de ses bords (vers 20 s et 50 s).
    // Au hasard, l'un pouvait partir au tout dernier instant : la page ne l'appelle qu'après avoir
    // relu sa session, il n'était pas encore arrivé au moment du compte. Le dernier reste à moins de
    // 15 s de la fin (délai d'abandon) : même parti en retard, il arrive.
    const dernier = etat.battements.length;
    for (let s = 0; s < 40 && etat.battements.length === dernier; s++) await avancer(page, etat, S);
    assert.equal(etat.battements.length, dernier + 1, "un battement pour caler la minute");
    await avancer(page, etat, 10 * S);
    n = etat.battements.length;
    await page.locator('.sidebar .nav-item', { hasText: "Accueil" }).click();
    await avancer(page, etat, 60 * S);
    await attendre(() => etat.battements.length >= n + 2, "les deux battements de la minute");
    await page.waitForTimeout(200);
    assert.deepEqual(etat.battements.slice(n), [{ enfant: LEA, rapide: true }, { enfant: LEA, rapide: true }]);
    ok("en quittant la page : aucun battement de plus, et la relève rapide reste demandée tant que le parent est actif");
    await avancer(page, etat, 2 * MIN);
    assert.equal(etat.battements.at(-1).rapide, false);
    ok("2 minutes sans geste : les battements ne demandent plus la relève rapide");
    n = etat.battements.length;
    await page.mouse.move(300, 300);
    await page.mouse.move(340, 320);
    await attendre(() => etat.battements.length === n + 1, "battement au premier geste");
    assert.deepEqual(etat.battements.at(-1), { enfant: LEA, rapide: true });
    await page.mouse.move(380, 330);
    await page.keyboard.press("Tab");
    await page.mouse.wheel(0, 40);
    await page.waitForTimeout(200);
    assert.equal(etat.battements.length, n + 1);
    ok("premier geste : battement immédiat, relève rapide de nouveau demandée ; les gestes suivants n'en font partir aucun");

    // Autre enfant : battement immédiat pour lui, et plus pour Léa.
    n = etat.battements.length;
    await page.getByTestId(`child-pill-${HUGO}`).click();
    await attendre(() => etat.battements.length > n, "battement au changement d'enfant");
    await avancer(page, etat, 60 * S);
    assert.ok(etat.battements.slice(n).every((b) => b.enfant === HUGO));
    ok("changement d'enfant : battement immédiat pour Hugo, plus aucun pour Léa");
    assert.deepEqual(erreurs, []);
    await context.close();
  }

  // --- 3. Page cachée -----------------------------------------------------------------------
  {
    const etat = serveur();
    const { context, page, erreurs, pastille } = await ouvrir(etat);
    await page.evaluate(() => window.montrer(false));
    const n = etat.battements.length;
    await avancer(page, etat, 5 * MIN);
    assert.equal(etat.battements.length, n);
    ok("page cachée pendant 5 minutes : aucun battement");
    etat.lectures.length = 0;
    await page.evaluate(() => window.montrer(true));
    await attendre(() => etat.battements.length === n + 1, "battement au retour");
    await attendre(() => tables(etat).has("app_inventory"), "relecture complète au retour");
    ok("retour au premier plan : battement immédiat et relecture complète");
    await dit(pastille, DEMANDE);
    assert.deepEqual(erreurs, []);
    await context.close();
  }

  // --- 4. Dix minutes sans geste ------------------------------------------------------------
  {
    const etat = serveur();
    const { context, page, erreurs, pastille } = await ouvrir(etat);
    for (let pas = 0; pas < 18; pas++) {
      const avant = etat.battements.length;
      await avancer(page, etat, 30 * S);
      await attendre(() => etat.battements.length === avant + 1, `battement ${pas + 1} des 9 minutes`);
    }
    const actif = etat.battements.length;
    assert.ok(actif >= 18, `${actif} battements en 9 min`);
    await avancer(page, etat, 2 * MIN);
    const arret = etat.battements.length;
    await avancer(page, etat, 10 * MIN);
    assert.equal(etat.battements.length, arret);
    ok(`10 minutes sans geste : le battement s'arrête (${arret} battements, puis plus aucun)`);
    await dit(pastille, EN_PAUSE);
    ok("la pastille le dit, et dit comment reprendre");
    await pastille.screenshot({ path: join(shots, "3-pause.png") });
    await page.evaluate(() => window.dispatchEvent(new PointerEvent("pointermove", { movementX: 0, movementY: 0 })));
    await page.waitForTimeout(200);
    assert.equal(etat.battements.length, arret);
    ok("la page qui bouge sous une souris immobile ne relance rien");
    await page.keyboard.press("Tab");
    await attendre(() => etat.battements.length === arret + 1, "battement au premier geste");
    await attendre(async () => !EN_PAUSE.test(await texte(pastille)), "ligne « en pause » retirée");
    ok("premier geste : battement immédiat, la ligne disparaît");
    await avancer(page, etat, 9 * MIN);
    // La relève rapide est retombée depuis 7 minutes : ce geste fait aussi partir un battement.
    const avantLeGeste = etat.battements.length;
    await page.mouse.move(200, 200);
    await page.mouse.move(260, 240);
    await attendre(() => etat.battements.length === avantLeGeste + 1, "battement au geste, relève rapide retombée");
    await attendreBattements(page, etat);
    const m = etat.battements.length;
    // Les battements suivants partent 30 s après celui du geste, quelques millisecondes après le
    // pas de l'essai : 10 s de plus pour compter le dixième.
    await avancer(page, etat, 5 * MIN + 10 * S);
    assert.equal(etat.battements.length, m + 10);
    ok("chaque geste repousse la pause de 10 minutes");
    await avancer(page, etat, 6 * MIN);
    await dit(pastille, EN_PAUSE);
    const pause = etat.battements.length;
    // Certains lecteurs d'écran n'envoient à la page que l'évènement « click ».
    await page.evaluate(() => document.querySelector("h1").click());
    await attendre(() => etat.battements.length === pause + 1, "battement au clic d'un lecteur d'écran");
    ok("lecteur d'écran (clic seul, sans touche ni pointeur) : c'est aussi un geste");
    assert.deepEqual(erreurs, []);
    await context.close();
  }

  // --- 5. Appli enfant trop ancienne --------------------------------------------------------
  {
    const etat = serveur({ declare: false });
    const { context, page, erreurs, pastille } = await ouvrir(etat);
    await avancer(page, etat, 2 * MIN);
    await dit(pastille, DEMANDE);
    ok("appli jamais déclarée mais téléphone muet : la console n'accuse pas l'appli");
    etat.dernierSignal = etat.iso();
    await avancer(page, etat, 60 * S);
    await dit(pastille, /^Appareil de Léa · relevé il y a \d+ min Appli enfant trop ancienne pour le direct$/);
    ok("signe de vie sans déclaration : « appli enfant trop ancienne pour le direct »");
    await pastille.screenshot({ path: join(shots, "4-trop-ancienne.png") });
    assert.deepEqual(erreurs, []);
    await context.close();
  }

  // --- 6. Serveur sans la fonction, réponse vide, panne -------------------------------------
  for (const [battement, quoi] of [["vide", "réponse vide"], ["absent", "fonction absente (PGRST202)"]]) {
    const etat = serveur({ battement });
    const { context, page, erreurs, pastille } = await ouvrir(etat);
    await avancer(page, etat, 3 * MIN);
    await page.locator('.sidebar .nav-item', { hasText: "Règles & pauses" }).click();
    await page.evaluate(() => { window.montrer(false); window.montrer(true); });
    await page.waitForTimeout(300);
    assert.equal(etat.battements.length, 1);
    await dit(pastille, /^Appareil de Léa · relevé il y a \d+ min Prochain relevé vers \d{2}:\d{2}$/);
    assert.equal(await page.locator(".msg.error").count(), 0);
    assert.deepEqual(erreurs, []);
    ok(`${quoi} : un seul essai jusqu'au prochain chargement, aucun message, pastille habituelle`);
    await context.close();
  }
  {
    const etat = serveur({ battement: "panne" });
    const { context, page, erreurs, pastille } = await ouvrir(etat);
    await avancer(page, etat, 60 * S);
    assert.equal(etat.battements.length, 3);
    await dit(pastille, /Prochain relevé vers \d{2}:\d{2}$/);
    etat.battement = "ok";
    await avancer(page, etat, 30 * S);
    await dit(pastille, DEMANDE);
    etat.battement = "panne";
    // Réponse valable 90 s, jugée à chaque battement (30 s) : sur une machine lente, celui des 90 s
    // tombe juste avant la limite. Un battement de plus, et le résultat n'en dépend plus.
    await avancer(page, etat, 2 * MIN + 30 * S);
    await dit(pastille, HABITUELLE);
    assert.equal(await page.locator(".msg.error").count(), 0);
    assert.deepEqual(erreurs, []);
    ok("panne passagère : nouvel essai à chaque battement, en silence ; battement périmé, plus rien sur le direct");
    await context.close();
  }
  {
    const etat = serveur();
    const { context, page, erreurs, pastille } = await ouvrir(etat);
    etat.releve();
    await avancer(page, etat, 30 * S);
    await attendre(async () => CHAQUE_MINUTE.test(await texte(pastille)), "pastille « environ chaque minute »");
    etat.battement = "muet";
    const abandonnes = [];
    page.on("requestfailed", (q) => { if (q.url().includes("parent_watch_beat")) abandonnes.push(q); });
    const n = etat.battements.length;
    await avancer(page, etat, 2 * MIN);
    assert.equal(etat.battements.length, n + 4);
    await attendre(async () => HABITUELLE.test(await texte(pastille)), "plus rien sur le direct, serveur muet");
    await attendre(() => abandonnes.length >= 3, "appels sans réponse abandonnés");
    etat.battement = "ok";
    await avancer(page, etat, 30 * S);
    await dit(pastille, DEMANDE);
    assert.equal(await page.locator(".msg.error").count(), 0);
    assert.deepEqual(erreurs, []);
    ok("serveur muet : appels abandonnés au bout de 15 s, la pastille ne dit plus rien du direct, puis tout reprend");
    await context.close();
  }

  // --- 7. Lecture des données en échec ------------------------------------------------------
  {
    const erreurVue = ".msg.error, .zone-message.error";
    const etat = serveur({ enPanne: DONNEES });
    const { context, page, erreurs, pastille } = await ouvrir(etat, { vu: erreurVue });
    const message = page.locator(erreurVue);
    const enEntier = () => DONNEES.every((t) => tables(etat).has(t))
      && etat.lectures.find((l) => l.table === "usage_daily").params.get("day") === `gte.${dayKey(65)}`;
    // Panne qui dure : nouvel essai à chaque battement, sans que le message clignote.
    await page.evaluate((vue) => {
      window.disparu = 0;
      new MutationObserver(() => { if (!document.querySelector(vue)) window.disparu++; })
        .observe(document.body, { childList: true, subtree: true });
    }, erreurVue);
    etat.lectures.length = 0;
    await avancer(page, etat, 30 * S);
    assert.ok(enEntier(), "nouvelle lecture complète au battement suivant");
    assert.equal(await page.evaluate(() => window.disparu), 0, "le message d'erreur a clignoté");
    etat.enPanne = [];
    await avancer(page, etat, 30 * S);
    await attendre(async () => await message.count() === 0, "message d'erreur retiré");
    await dit(pastille, /^Appareil de Léa · relevé il y a \d+ min/);
    ok("première lecture en échec : tout est relu au battement suivant, le message part seul, sans clignoter");

    // Retour au premier plan avant le réseau : même chose, sans attendre un nouveau relevé.
    etat.enPanne = DONNEES;
    await page.evaluate(() => { window.montrer(false); window.montrer(true); });
    await attendre(async () => await message.count() === 1, "message d'erreur au retour");
    etat.enPanne = [];
    etat.lectures.length = 0;
    await avancer(page, etat, 30 * S);
    await attendre(async () => await message.count() === 0, "message d'erreur retiré après le retour");
    assert.ok(enEntier(), "lecture complète après un retour sans réseau");
    ok("retour au premier plan sans réseau : tout est relu dès que le serveur répond");

    // Une seule lecture en échec, sans message à l'écran (la liste des applications).
    etat.enPanne = ["app_inventory"];
    etat.lectures.length = 0;
    await page.evaluate(() => { window.montrer(false); window.montrer(true); });
    await attendre(async () => tables(etat).has("app_inventory"), "lecture complète au retour");
    await avancer(page, etat, 1 * S);
    etat.enPanne = [];
    etat.lectures.length = 0;
    await avancer(page, etat, 30 * S);
    assert.ok(enEntier(), "lecture complète après un échec partiel");
    ok("une seule lecture en échec : tout est relu aussi");
    etat.lectures.length = 0;
    await avancer(page, etat, 60 * S);
    assert.equal(etat.lectures.filter((l) => DONNEES.includes(l.table)).length, 0);
    ok("ensuite, plus rien n'est relu sans nouveau relevé");
    assert.deepEqual(erreurs, []);
    await context.close();
  }

  // --- 8. La page ne bouge pas quand le texte de la pastille change ------------------------
  /** Images cadrées sur la pastille, avec un peu de ce qui l'entoure. */
  const photographier = async (page, nom) => {
    const { width } = page.viewportSize();
    const b = await page.locator(".status-pill").boundingBox();
    const haut = b.y + await page.evaluate(() => window.scrollY);
    // Page entière : sur un écran minuscule, l'alerte SOS pousse la pastille sous le bord de l'écran.
    await page.screenshot({ path: join(shots, `5-${nom}.png`), fullPage: true, clip: { x: 0, y: Math.max(0, haut - 14), width, height: b.height + 28 } });
  };
  const lire = (page) => page.evaluate(() => {
    const e = document.documentElement;
    const p = document.querySelector(".status-pill"), b = p.getBoundingClientRect();
    const [qui, age, suite] = [".who", ".age", ".next"].map((s) => p.querySelector(s));
    const coupe = (x) => x.scrollWidth > x.clientWidth;
    const avec = e.scrollWidth - e.clientWidth;
    p.style.display = "none";
    const sans = e.scrollWidth - e.clientWidth;
    p.style.display = "";
    const dehors = [qui, age, suite].some((x) => {
      const r = x.getBoundingClientRect();
      return r.left < b.left || r.right > b.right || r.top < b.top || r.bottom > b.bottom;
    });
    return {
      pastille: b.height, sos: document.querySelector(".sos-alarm")?.getBoundingClientRect().top ?? null,
      quiCoupe: coupe(qui), suiteCoupee: coupe(suite), dehors, avec, sans,
    };
  });
  {
    const LARGEURS = [[320, 640], [360, 740], [390, 844], [1024, 768], [1280, 800]];
    const vus = new Map(LARGEURS.map(([l]) => [l, []]));
    const mesurer = async ({ page, pastille }, cas, attendu) => {
      await attendre(async () => attendu.test(await texte(pastille)), `pastille : ${cas}`);
      for (const [width, height] of LARGEURS) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(120);   // la page se remet en place après le changement de taille
        const m = await lire(page);
        assert.ok(!m.quiCoupe && !m.suiteCoupee && !m.dehors, `${width} px, ${cas} : texte coupé ${JSON.stringify(m)}`);
        assert.ok(m.avec <= 0, `${width} px, ${cas} : défilement horizontal de ${m.avec} px (sans pastille: ${m.sans} px)`);
        vus.get(width).push({ cas, pastille: m.pastille, sos: m.sos });
        await photographier(page, `${width}-${cas.replaceAll(" ", "-")}`);
      }
    };
    // Trois pages indépendantes, en même temps.
    await Promise.all([
      async () => {
        const etat = serveur({ sos: true });
        const o = await ouvrir(etat, { vu: ".sos-alarm" });
        await mesurer(o, "demande", DEMANDE);
        etat.releve();
        await avancer(o.page, etat, 30 * S);
        await mesurer(o, "chaque minute", CHAQUE_MINUTE);
        await avancer(o.page, etat, 5 * MIN);
        await mesurer(o, "plus rien", /Plus aucun relevé reçu pour l’instant$/);
        await avancer(o.page, etat, 6 * MIN);
        await mesurer(o, "pause", EN_PAUSE);
        await o.context.close();
      },
      async () => {
        const etat = serveur({ declare: false, sos: true });
        const o = await ouvrir(etat, { vu: ".sos-alarm" });
        etat.dernierSignal = etat.iso();
        await avancer(o.page, etat, 60 * S);
        await mesurer(o, "trop ancienne", /Appli enfant trop ancienne pour le direct$/);
        await o.context.close();
      },
      async () => {
        const etat = serveur({ battement: "absent", sos: true });
        const o = await ouvrir(etat, { vu: ".sos-alarm" });
        await mesurer(o, "prochain", /Prochain relevé vers \d{2}:\d{2}$/);
        // Heure prévue passée, données pas encore relues : aucune heure passée n'est annoncée.
        await avancer(o.page, etat, 8 * MIN);
        await mesurer(o, "attendu", /Prochain relevé attendu maintenant$/);
        await avancer(o.page, etat, 12 * MIN);
        await o.page.evaluate(() => { window.montrer(false); window.montrer(true); });
        await mesurer(o, "retard", /Relevé en retard \(prévu toutes les 15 min\)$/);
        await o.context.close();
      },
    ].map((cas) => cas()));
    for (const [largeur, liste] of vus) {
      assert.equal(new Set(liste.map((m) => m.pastille)).size, 1, `${largeur} px : hauteurs différentes ${JSON.stringify(liste)}`);
      assert.equal(new Set(liste.map((m) => m.sos)).size, 1, `${largeur} px : le bandeau SOS bouge ${JSON.stringify(liste)}`);
    }
    ok(`même hauteur dans ses ${vus.get(320).length} états, bandeau SOS immobile, aucun texte coupé, de 320 à 1280 px`);
    ok("l'heure du prochain relevé n'est plus annoncée une fois passée");
  }

  // Texte à 200 %, de droite à gauche. [dejaLa] : défilement horizontal connu SANS la pastille (à
  // 195 px, les trois boutons de l'en-tête sont plus larges que l'écran) ; elle ne doit rien y ajouter.
  await Promise.all([
    ["200pc-portrait", { width: 195, height: 422 }, { dejaLa: true }], ["200pc-paysage", { width: 640, height: 400 }],
    ["rtl", { width: 390, height: 844 }, { rtl: true }],
  ].map(async ([nom, viewport, { rtl = false, dejaLa = false } = {}]) => {
    const etat = serveur({ sos: true });
    const { context, page, pastille } = await ouvrir(etat, { viewport, rtl, vu: ".sos-alarm" });
    const hauteurs = new Set();
    const verifier = async (cas, attendu) => {
      await attendre(async () => attendu.test(await texte(pastille)), `${nom} : ${cas}`);
      const m = await lire(page);
      assert.ok(m.avec <= (dejaLa ? m.sans : 0), `${nom}, ${cas} : défilement horizontal de ${m.avec} px (${m.sans} sans la pastille)`);
      assert.ok(!m.quiCoupe && !m.suiteCoupee && !m.dehors, `${nom}, ${cas} : texte coupé ${JSON.stringify(m)}`);
      hauteurs.add(m.pastille);
      await photographier(page, `${nom}-${cas}`);
    };
    await verifier("demande", DEMANDE);
    etat.releve();
    await avancer(page, etat, 30 * S);
    await verifier("chaque-minute", CHAQUE_MINUTE);
    await avancer(page, etat, 11 * MIN);
    await verifier("pause", EN_PAUSE);
    assert.equal(hauteurs.size, 1, `${nom} : hauteurs ${[...hauteurs]}`);
    await context.close();
  }));
  ok("texte à 200 % (portrait et paysage) et droite à gauche : pastille entière, même hauteur, aucun défilement horizontal ajouté");

  for (const viewport of [{ width: 320, height: 640 }, { width: 1280, height: 800 }]) {
    const etat = serveur({ prenom: "Léa-Prénom-Très-Long-Plus-Long-Que-La-Ligne" });
    const { context, page } = await ouvrir(etat, { viewport });
    const m = await lire(page);
    assert.ok(!m.dehors && m.avec <= 0, `prénom long, ${viewport.width} px ${JSON.stringify(m)}`);
    if (viewport.width === 320) assert.ok(m.quiCoupe, "à 320 px, ce prénom ne peut pas tenir en entier");
    await photographier(page, `${viewport.width}-prenom-long`);
    await context.close();
  }
  ok("prénom long : il est coupé, l'âge du relevé reste entier");

  // --- 9. Premier appui après une pause ----------------------------------------------------
  // Le geste relance le direct et change le texte de la pastille AVANT le clic : le bouton
  // visé doit toujours être sous le doigt.
  await Promise.all([{ width: 360, height: 740 }, { width: 390, height: 844 }, { width: 1280, height: 800 }].map(async (viewport) => {
    const etat = serveur({ sos: true });
    const { context, page, pastille } = await ouvrir(etat, { vue: "rules", viewport, vu: ".sos-alarm" });
    await page.getByTestId("regles-instant").locator("> summary").click();
    const appuyer = async (nom) => {
      await avancer(page, etat, 11 * MIN);
      await attendre(async () => EN_PAUSE.test(await texte(pastille)), "en pause");
      const bouton = page.getByRole("button", { name: nom, exact: true });
      await bouton.scrollIntoViewIfNeeded();
      const b = await bouton.boundingBox();
      const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
      await page.mouse.move(x - 3, y);
      await page.mouse.move(x, y);
      await attendre(async () => DEMANDE.test(await texte(pastille)), "direct repris");
      await page.mouse.down();
      await page.mouse.up();
    };
    await appuyer("Verrouiller l’écran maintenant");
    await attendre(() => etat.commandes.length > 0, "commande envoyée");
    assert.deepEqual(etat.commandes.map((c) => c.type), ["lock_now"], `${viewport.width} px : commande du bouton touché`);
    await page.mouse.move(5, 5);
    await appuyer("Voir le SOS");
    await attendre(() => page.evaluate(() => localStorage.getItem("cp.view") === "security"), "page du SOS ouverte");
    await context.close();
  }));
  ok("premier appui après une pause : « Verrouiller » verrouille, « Voir le SOS » ouvre le SOS");

  // --- 10. Page « Localisation » -----------------------------------------------------------
  {
    const etat = serveur();
    const { context, page, erreurs, pastille } = await ouvrir(etat, { vue: "location" });
    etat.releve();
    await avancer(page, etat, 30 * S);
    await attendre(async () => /La position garde son propre rythme$/.test(await texte(pastille)), "page Localisation");
    assert.doesNotMatch(await texte(pastille), /direct|chaque minute/i);
    await page.locator(".sidebar .nav-item", { hasText: "Accueil" }).click();
    await page.getByTestId(`child-pill-${LEA}`).click();
    await attendre(async () => CHAQUE_MINUTE.test(await texte(pastille)), "autre page");
    assert.deepEqual(erreurs, []);
    ok("page « Localisation » : la pastille dit que la position garde son propre rythme");
    await context.close();
  }

  // --- 11. Bandeau des protections ---------------------------------------------------------
  {
    const etat = serveur();
    etat.status[0].perm_notifications = false;
    const { context, page, erreurs } = await ouvrir(etat);
    const bandeau = page.locator(".banner.danger");
    await dit(bandeau, /il y a 8 min/, "état d'il y a 8 min : le bandeau le date");
    etat.releve();
    await avancer(page, etat, 30 * S);
    await attendre(async () => !/8 min/.test(await texte(bandeau)), "bandeau : relevé tout juste reçu");
    for (let i = 0; i < 9; i++) { etat.releve(); await avancer(page, etat, 60 * S); }
    assert.doesNotMatch(await texte(bandeau), /\d+ min/, "10 minutes de relevés sans changement : l'état n'est pas ancien");
    assert.deepEqual(erreurs, []);
    ok("bandeau des protections : un relevé réussi sans changement confirme l'état, il n'est pas dit ancien");
    await context.close();
  }

  // --- 12. Ordre des listes d'applications ------------------------------------------------
  // L'ordre ne doit pas changer sous le doigt à l'arrivée d'un relevé : une règle est déjà partie
  // sur une autre application.
  await Promise.all([["rules", "Règles d'accès"], ["apps", "Applications"]].map(async ([vue, quoi]) => {
    const etat = serveur();
    const { context, page, erreurs } = await ouvrir(etat, { vue });
    if (vue === "rules") await page.getByTestId("regles-apps").locator("> summary").click();
    const carte = page.locator(".card").filter({ has: page.getByRole("searchbox") });
    // Règles d'accès : « Nouvelles apps » est coché d'office (27/12/2026) ; l'essai porte sur toute la liste.
    if (vue === "rules") await carte.locator(".rule-filters button").first().click();
    const noms = async () => (await carte.locator(".nm").allInnerTexts()).map((n) => n.trim());
    await attendre(async () => (await noms()).length >= 3, `${quoi} : liste d'applications`);
    const avant = await noms();
    // L'application la moins utilisée de la liste devient la plus utilisée, puis la suivante.
    for (const nom of [avant.at(-1), avant.at(-2)]) {
      const appli = etat.applis.find((x) => x.app_label === nom);
      etat.usage.push({ ...etat.usage.find((u) => u.day === dayKey(0)), id: `u-${nom}`, package_name: appli.package_name, total_foreground_ms: 9 * 60 * MIN });
      etat.releve();
      await avancer(page, etat, 60 * S);
    }
    await attendre(() => etat.lectures.filter((l) => l.table === "usage_daily").length >= 3, "données relues deux fois");
    const memeOrdre = JSON.stringify(await noms()) === JSON.stringify(avant);
    assert.ok(memeOrdre, `${quoi} : l'ordre a changé pendant que la page est ouverte`);
    ok(`${quoi} : même ordre avant et après deux relevés`);
    assert.deepEqual(erreurs, []);
    await context.close();
  }));

  // --- 13. Relève rapide sur toutes les pages ; le battement ne porte rien d'autre -----------
  await Promise.all(["apps", "location", "messages", "family", "settings"].map(async (vue) => {
    const etat = serveur();
    const { context, page, erreurs } = await ouvrir(etat, { vue });
    assert.deepEqual(etat.battements, [{ enfant: LEA, rapide: true }], `page ${vue} : battement d'ouverture`);
    await page.mouse.move(400, 300);
    await page.mouse.move(430, 320);
    await page.mouse.wheel(0, 60);
    await avancer(page, etat, 3 * MIN);
    assert.ok(etat.battements.length >= 6, `page ${vue} : ${etat.battements.length} battements en 3 minutes`);
    assert.equal(etat.battements.at(-1).rapide, false, `page ${vue} : relève rapide arrêtée après 2 minutes sans geste`);
    assert.deepEqual([...new Set(etat.corps)], ["p_child, p_fast"], `page ${vue} : champs du battement`);
    assert.equal(etat.commandes.length, 0, `page ${vue} : une commande est partie sans que le parent l'envoie`);
    assert.deepEqual(erreurs, []);
    await context.close();
  }));
  ok("Applications, Localisation, Messages, Famille, Réglages : relève rapide demandée dès l'ouverture, arrêtée après 2 minutes sans geste");
  ok("le battement ne porte que l'enfant et le choix de la relève rapide ; aucun geste ne fait partir de commande");

  /** Heure affichée par la page (« 14:32 ») pour une date du serveur. */
  const heure = (iso) => new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: FUSEAU }).format(new Date(iso));
  const partis = (page) => page.evaluate(() => window.partis);

  // --- 14. « Actualiser » : battement au moment de l'envoi, phrase vraie, heure d'arrivée ------
  {
    const etat = serveur();
    const { context, page, erreurs } = await ouvrir(etat);
    await avancer(page, etat, 3 * S);
    assert.equal(etat.battements.length, 1, "dernier battement il y a plus de 5 s, le suivant n'est dû que dans 20 s");
    await page.evaluate(() => { window.partis.length = 0; });
    await page.locator(".topbar").getByRole("button", { name: /^Actualiser maintenant/ }).click();
    await attendre(() => etat.commandes.length === 1 && etat.battements.length === 2, "battement et commande au moment de l'envoi");
    assert.deepEqual(etat.battements.at(-1), { enfant: LEA, rapide: true });
    assert.deepEqual(etat.commandes.map((c) => c.type), ["refresh_report"]);
    assert.deepEqual(await partis(page), ["battement", "commande"]);
    ok("« Actualiser » : un battement part au moment de l'envoi, avant la commande, et demande la relève rapide");

    const zone = page.locator(".zone-message");
    const envoyee = zone.getByText("Demande envoyée. Le téléphone la prend dans quelques secondes s’il est allumé ; sinon à son réveil.");
    await envoyee.waitFor();
    // Défaut connu, HORS de ce lot (bouton du LOT 17), signalé à la relecture du lot : pendant sa propre
    // demande, « Actualiser » porte aria-busy ET disabled, alors que la règle de l'application est
    // « aria-busy, jamais disabled » (lib/pageActions.ts). Un bouton désactivé perd le focus : au
    // clavier, le parent repart du haut de la page. Mesuré et cité à chaque exécution, sans échec ;
    // à retirer d'ici quand le bouton sera corrigé.
    {
      const bouton = page.locator(".topbar").getByRole("button", { name: /^Actualiser maintenant/ });
      const occupe = await bouton.getAttribute("aria-busy");
      const focusPerdu = await page.evaluate(() => document.activeElement === document.body);
      console.log(await bouton.isDisabled()
        ? `  ! hors du lot (connu) : « Actualiser » est désactivé pendant sa propre demande (aria-busy="${occupe}", focus perdu : ${focusPerdu ? "oui" : "non"})`
        : "  ! « Actualiser » n'est plus désactivé pendant sa demande : constat à retirer de ce parcours");
    }
    await avancer(page, etat, 3 * S);
    assert.ok(await envoyee.isVisible(), "sans réponse du téléphone, la phrase reste");
    ok("demande acceptée par le serveur : la phrase dit ce qui va se passer, sans promettre l'instant");

    // Le téléphone répond ; l'application ne peut le lire qu'une minute plus tard (réseau du parent).
    const arrivee = etat.iso();
    Object.assign(etat.envoyees[0], { status: "acked", result_code: "report_sent", delivered_at: arrivee, acked_at: arrivee });
    etat.enPanne = ["commands"];
    await avancer(page, etat, 63 * S);
    assert.ok(await envoyee.isVisible(), "compte rendu pas encore lu : rien n'est affirmé");
    etat.enPanne = [];
    await avancer(page, etat, 3 * S);
    await zone.getByText(`Relevé reçu à ${heure(arrivee)} : les données sont à jour.`).waitFor();
    assert.notEqual(heure(arrivee), heure(etat.iso()), "l'essai doit lire le compte rendu à une autre minute que celle de son arrivée");
    ok(`compte rendu du téléphone : « Relevé reçu à ${heure(arrivee)} », l'heure de son arrivée, pas celle de sa lecture`);
    assert.ok(etat.battements.length <= 5, `${etat.battements.length} battements en 70 s`);
    assert.deepEqual([...new Set(etat.corps)], ["p_child, p_fast"]);
    assert.deepEqual(erreurs, []);
    await context.close();
  }

  // --- 15. « Demander la position » ----------------------------------------------------------
  {
    const etat = serveur();
    const { context, page, erreurs } = await ouvrir(etat, { vue: "location" });
    await avancer(page, etat, 3 * S);
    await page.evaluate(() => { window.partis.length = 0; });
    await page.getByRole("button", { name: "Demander la position" }).click();
    await attendre(() => etat.commandes.length === 1 && etat.battements.length === 2, "battement et commande au moment de l'envoi");
    assert.deepEqual(etat.battements.at(-1), { enfant: LEA, rapide: true });
    assert.deepEqual(etat.commandes.map((c) => c.type), ["locate"]);
    assert.deepEqual(await partis(page), ["battement", "commande"]);
    ok("« Demander la position » : un battement part au moment de l'envoi, avant la commande");

    const suivi = page.locator('p.msg[role="status"]');
    const [demande] = etat.envoyees;
    await dit(suivi, new RegExp(`^Envoyée Demande envoyée\\. Le téléphone la prend dans quelques secondes s’il est allumé ; sinon à son réveil, jusqu’à ${heure(demande.expires_at)} au plus tard\\.$`));
    ok("demande envoyée : ce qui va se passer, et jusqu'à quelle heure elle reste valable");
    // 2,5 s puis une attente courte : une relecture toutes les 5 s, comme avant, ne passerait pas.
    Object.assign(demande, { status: "delivered", delivered_at: etat.iso() });
    await avancer(page, etat, 2.5 * S);
    await ditVite(suivi, /^Reçue par le téléphone Demande reçue par le téléphone — en attente de sa position\.$/);
    ok("relue toutes les 2 secondes : « reçue par le téléphone » s'affiche sans attendre");
    const arrivee = etat.iso();
    Object.assign(demande, { status: "acked", result_code: "position_sent", acked_at: arrivee });
    await avancer(page, etat, 2.5 * S);
    await ditVite(suivi, new RegExp(`^Exécutée Position envoyée\\. Réponse reçue à ${heure(arrivee)}\\.$`));
    ok(`compte rendu du téléphone : « Réponse reçue à ${heure(arrivee)} »`);
    assert.deepEqual(erreurs, []);
    await context.close();
  }

  // --- 16. Horloge du parent en avance sur celle du serveur ----------------------------------
  // La demande est datée par le serveur : vue de l'ordinateur du parent, elle a déjà 3 minutes.
  {
    const etat = serveur({ avanceDuParent: 3 * MIN });
    const { context, page, erreurs } = await ouvrir(etat, { vue: "location" });
    await page.getByRole("button", { name: "Demander la position" }).click();
    await attendre(() => etat.envoyees.length === 1, "demande de position envoyée");
    const suivi = page.locator('p.msg[role="status"]');
    await dit(suivi, /^Envoyée Demande envoyée\. /);
    Object.assign(etat.envoyees[0], { status: "delivered", delivered_at: etat.iso(etat.avanceDuParent) });
    await avancer(page, etat, 6 * S);
    await ditVite(suivi, /^Reçue par le téléphone /, "6 s après la réponse du téléphone, la page ne l'a pas encore lue");
    ok("ordinateur du parent en avance de 3 minutes : la demande de position est relue toutes les 5 s au plus, comme avant");
    assert.deepEqual(erreurs, []);
    await context.close();
  }

  // --- 17. Les autres envois préviennent aussi le battement ----------------------------------
  {
    // Boutons de « Règles d'accès » (pause, verrouillage, sonnerie) : même chemin, sendCommand.
    const etat = serveur();
    const { context, page, erreurs } = await ouvrir(etat, { vue: "rules" });
    await page.getByTestId("regles-instant").locator("> summary").click();
    await avancer(page, etat, 3 * S);
    const avant = etat.battements.length;
    await page.evaluate(() => { window.partis.length = 0; });
    await page.getByRole("button", { name: "Verrouiller l’écran maintenant", exact: true }).click();
    await attendre(() => etat.commandes.length === 1 && etat.battements.length === avant + 1, "battement et commande au moment de l'envoi");
    assert.deepEqual(etat.commandes.map((c) => c.type), ["lock_now"]);
    assert.deepEqual(await partis(page), ["battement", "commande"]);
    ok("« Verrouiller » : un battement part au moment de l'envoi, avant la commande");
    assert.deepEqual(erreurs, []);
    await context.close();
  }
  {
    const etat = serveur();
    const { context, page, erreurs, pastille } = await ouvrir(etat, { vue: "rules" });
    await page.getByTestId("regles-instant").locator("> summary").click();
    await avancer(page, etat, 3 * S);
    const avant = etat.battements.length;
    await page.evaluate(() => { window.partis.length = 0; });
    const carte = page.locator(".family-pause-in-rules");
    await carte.getByRole("button", { name: "Mettre tout le monde en pause" }).click();
    await attendre(async () => (await partis(page)).includes("pause familiale") && etat.battements.length === avant + 1, "battement et pause familiale");
    assert.deepEqual(await partis(page), ["battement", "pause familiale"]);
    assert.deepEqual(etat.battements.at(-1), { enfant: LEA, rapide: true });
    ok("« À table ! » : un battement part au moment de l'envoi, avant la pause, pour l'enfant affiché");

    // Après 10 minutes sans geste, plus aucun battement ne part : l'envoi suivant relance tout, une seule fois.
    await avancer(page, etat, 11 * MIN);
    await attendre(async () => EN_PAUSE.test(await texte(pastille)), "direct en pause");
    const enPause = etat.battements.length;
    await page.evaluate(() => { window.partis.length = 0; });
    await page.locator(".topbar").getByRole("button", { name: /^Actualiser maintenant/ }).click();
    await attendre(() => etat.commandes.length === 1, "commande « Actualiser »");
    await page.waitForTimeout(200);
    assert.deepEqual(etat.battements.slice(enPause), [{ enfant: LEA, rapide: true }], "un seul battement pour le geste et l'envoi");
    assert.deepEqual(await partis(page), ["battement", "commande"]);
    ok("« Actualiser » après une pause : un seul battement, relève rapide demandée, avant la commande");
    assert.deepEqual(erreurs, []);
    await context.close();
  }

  // --- 18. Très petit écran et texte agrandi : les phrases se lisent jusqu'au bout ---------------
  // Téléphone dont le texte est grossi à 200 % : 195 × 422. La zone des messages reste collée sous le
  // bandeau : la fin d'un message qui dépasse le bas de l'écran ne pourrait jamais être lue.
  await Promise.all([["320 px", { width: 320, height: 640 }], ["texte à 200 %", { width: 195, height: 422 }]].map(async ([nom, viewport]) => {
    const large = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    /** Message de la zone : tout entier dans l'écran ; sa phrase, entière ou à faire défiler jusqu'à sa fin. */
    const lisible = (page) => page.evaluate(async () => {
      const m = document.querySelector(".zone-message"), p = m.querySelector("p"), b = m.getBoundingClientRect();
      p.scrollTop = p.scrollHeight;
      await new Promise((r) => requestAnimationFrame(r));
      const fin = p.scrollTop + p.clientHeight >= p.scrollHeight - 1;
      p.scrollTop = 0;
      return { haut: Math.round(b.top), bas: Math.round(b.bottom), gauche: Math.round(b.left), droite: Math.round(b.right),
        ecran: [window.innerWidth, window.innerHeight], largeur: p.scrollWidth <= p.clientWidth, fin };
    });
    const verifier = async (page, phrase) => {
      const m = await lisible(page);
      assert.ok(m.gauche >= 0 && m.droite <= m.ecran[0] && m.largeur, `${nom}, ${phrase} : coupée en largeur ${JSON.stringify(m)}`);
      assert.ok(m.haut >= 0 && m.bas <= m.ecran[1] && m.fin, `${nom}, ${phrase} : sa fin sort de l'écran et ne peut pas être lue ${JSON.stringify(m)}`);
    };
    {
      const etat = serveur();
      const { context, page } = await ouvrir(etat, { viewport });
      const sans = await large(page);
      const zone = page.locator(".zone-message");
      await page.locator(".refresh-btn").click();
      await zone.getByText("Demande envoyée. Le téléphone la prend dans quelques secondes s’il est allumé ; sinon à son réveil.").waitFor();
      await verifier(page, "« Demande envoyée… »");
      assert.ok(await large(page) <= sans, `${nom} : la phrase d'« Actualiser » ajoute un défilement horizontal`);
      await page.screenshot({ path: join(shots, `7-actualiser-${viewport.width}.png`) });
      // Le téléphone ne répond pas : la phrase d'après, la plus longue.
      await avancer(page, etat, 95 * S);
      await zone.getByText("Pas encore de réponse du téléphone", { exact: false }).waitFor();
      await verifier(page, "« Pas encore de réponse… »");
      await page.screenshot({ path: join(shots, `7-sans-reponse-${viewport.width}.png`) });
      await context.close();
    }
    {
      const etat = serveur();
      const { context, page } = await ouvrir(etat, { vue: "location", viewport });
      const sans = await large(page);
      await page.getByRole("button", { name: "Demander la position" }).click();
      const suivi = page.locator('p.msg[role="status"]');
      await dit(suivi, /^Envoyée Demande envoyée\. .* au plus tard\.$/);
      // Dans la page, et non dans la zone collée : elle défile avec elle.
      const entiere = await suivi.evaluate((p) => {
        const b = p.getBoundingClientRect();
        return b.left >= 0 && b.right <= window.innerWidth && p.scrollWidth <= p.clientWidth && p.scrollHeight <= p.clientHeight;
      });
      assert.ok(entiere, `${nom} : phrase de « Demander la position » coupée ou hors de l'écran`);
      assert.ok(await large(page) <= sans, `${nom} : la phrase de « Demander la position » ajoute un défilement horizontal`);
      await suivi.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, `7-position-${viewport.width}.png`) });
      await context.close();
    }
  }));
  ok("320 px et texte à 200 % : « Demande envoyée… » et « Pas encore de réponse… » se lisent jusqu'au bout, sans rien ajouter en largeur");
  ok("320 px et texte à 200 % : la phrase de « Demander la position » tient dans la page");

  console.log(`direct : ${passed} contrôles OK`);
} finally {
  await browser.close();
  await server.close();
  rmSync(outDir, { recursive: true, force: true });
}
