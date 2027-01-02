#!/usr/bin/env node
/* =============================================================================
   LOT 32 — Parcours de la console : la page « Réglages ».
                                    npm run e2e:tous -- reglages
   (pendant le développement, quelques sections : node e2e/reglages.mjs 5 7)
   Famille fictive DURAND ; deux numéros (plage réservée à la fiction 06 39 98 xx xx).

     1. Six parties de même niveau, fermées par défaut, contenu déjà monté ; une seule
        ouverte à la fois, à la souris et au clavier ; l'état est gardé pour l'onglet.
     2. Lignes d'état : ce qui est écrit, partie FERMÉE, est vrai ; chaque alerte s'y voit ;
        lecture lente ou en échec → « état non lu ».
     3. Rien ne saute : l'en-tête touché ne bouge pas, l'alerte SOS reste au-dessus ;
        « Activer dans Réglages » ouvre la bonne partie ; un seul numéro déplié, ouvert
        d'office quand une action est attendue.
     4. Rien de payant n'est montré tant que le prestataire n'est pas prêt ; un seul essai
        par canal.
     5. Relais SOS : un choix se voit tout de suite, revient si le serveur refuse, et
        l'erreur s'affiche sous le bon numéro ; une lecture périmée ne défait rien.
     6. Lien Telegram (montré une seule fois) : pas de mise à jour automatique tant qu'il
        est affiché ; compte relié ou lien expiré → la mise à jour reprend.
     7. Changer d'identité visuelle ne fait pas bouger la vignette touchée.
     8. Fenêtre étroite, texte à 200 %, écriture de droite à gauche : rien ne déborde.
     9. Longueur sur un téléphone 390 × 844 : page fermée en deux écrans au plus, chaque
        partie ouverte en trois au plus.
    10. Captures pour le parent (E2E_CAPTURES=<dossier>), 390 × 844 et 1280 × 800.

   Réseau : Supabase est simulé (e2e/fixtures.mjs et les réponses ci-dessous, reprises de
   sms-operateurs.mjs et telegram.mjs) ; rien ne sort. L'abonnement aux notifications du
   navigateur est factice, comme dans alerts.mjs.
   ============================================================================= */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { TABLES, RPC, USER } from "./fixtures.mjs";
import { constater, suivre } from "./lib/constat.mjs";
import { ouvrirReglages, PARTIES } from "./lib/reglages.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE_URL = "https://demo-cocon.supabase.co";
const STORAGE_KEY = "sb-demo-cocon-auth-token";
const VAPID = RPC.alerts_capabilities().vapid_public_key;
const ADRESSE_PUSH = "https://fcm.googleapis.com/fcm/send/abonnement-factice-e2e";
const MIN = 60_000;
const JOUR = 24 * 60 * MIN;
const iso = (dans = 0) => new Date(Date.now() + dans).toISOString();
const TELEPHONE = { width: 390, height: 844 };
const ORDINATEUR = { width: 1280, height: 800 };

const outDir = mkdtempSync(join(tmpdir(), "cocon-reglages-"));
const captures = process.env.E2E_CAPTURES || outDir;
mkdirSync(captures, { recursive: true });
process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
process.env.VITE_APP_VERSION = "e2e-1";
process.env.VITE_APP_BUILD = "1";   // affiché dans « À propos », comme sur la console publiée
process.env.VITE_APP_BUILT_AT = "2026-01-15T09:00:00Z";
console.log("→ build (dossier temporaire)…");
await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: "warn", build: { outDir }, preview: { port: 4192, strictPort: false, open: false } });
const base = server.resolvedUrls.local[0];
const executablePath = process.env.PW_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const browser = await chromium.launch({ executablePath, channel: executablePath ? undefined : "chromium", args: ["--lang=fr-FR"] });

let reussis = 0;
const ok = (msg) => { reussis++; console.log(`  ✓ ${msg}`); };

/* ----------------------------- Serveur simulé ----------------------------- */

/** Une porte fermée retient la réponse d'une RPC jusqu'à `ouvrir()`. */
function porte() {
  let ouvrir;
  const attente = new Promise((r) => { ouvrir = r; });
  return { attente, ouvrir };
}
const canal = (plus = {}) => ({ last_sent_at: null, last_failed_at: null, last_error: null, ...plus });
/** Un numéro vérifié qui reçoit ses SMS par Free. */
const numero = (id, phone, label, plus = {}) => ({
  id, phone, label, verified: true, carrier: "free", sms_enabled: true, whatsapp_enabled: false, show_to_child: true, code_pending: false,
  free: { stored_at: iso(-3 * JOUR), last_ok_at: iso(-120 * MIN), auth_failed_at: null }, free_ready: true,
  sms_ready: true, sms_route: "free", callmebot: null, whatsapp_ready: false, whatsapp_route: null,
  channels: { sms: canal({ last_sent_at: iso(-120 * MIN) }), whatsapp: canal() }, ...plus,
});
const appareil = (plus = {}) => ({
  id: "sub-1", label: "Ordinateur · Chrome", created_at: iso(-20 * JOUR), last_success_at: iso(-3 * 60 * MIN), last_failure_at: null,
  last_error: null, disabled_at: null, endpoint_hash: createHash("sha256").update(ADRESSE_PUSH).digest("hex"), ...plus,
});
const bot = (plus = {}) => ({ username: "alertes_durand_bot", stored_at: iso(-JOUR), checked_at: iso(-MIN), last_ok_at: iso(-MIN), auth_failed_at: null, checking: false, ...plus });
const liaison = (plus = {}) => ({ linked_at: iso(-JOUR), last_ok_at: iso(-MIN), blocked_at: null, ...plus });

/** Tout va bien : Free sur deux numéros, cet appareil abonné, double authentification active. */
function etat() {
  return {
    relais: {
      sms_ready: false, whatsapp_ready: false, free_available: true, callmebot_available: true, callmebot_terms_ok: true,
      function_configured: true, probed_at: iso(), terms_ok: true, episode_cap: 10, daily_cap: 30,
      sms_cost_cents: 8, whatsapp_cost_cents: 6, month_sms: 0, month_sms_free: 4, month_whatsapp: 0,
      phones: [numero("n1", "+33639980001", "Parent 1"), numero("n2", "+33639980002", "Parent 2")],
    },
    telegram: {
      available: true, function_configured: true, terms_ok: true, can_manage: true, bot: null, link: null,
      linked_adults: 0, code_expires_at: null, month_sent: 0,
    },
    appareils: [appareil()],
    secours: 6,              // codes de secours restants
    protege: true,           // double authentification active
    utilisateur: {},         // champs du compte à changer (new_email…)
    verifications: 0,        // « Vérifier » : relié à la 2ᵉ
    sosActif: false,
    portes: {},              // nom de RPC → porte()
    pannes: new Set(),       // noms de RPC (ou "compte") en échec
    appels: [],              // { fn, args }
  };
}
const telephone = (st, id) => st.relais.phones.find((p) => p.id === id);

/** Mêmes réponses que sms-operateurs.mjs (RELAY_RPC) et telegram.mjs (TG_RPC), sur l'état ci-dessus. */
const REPONSES = {
  sos_relay_overview: (_a, st) => st.relais,
  parent_phone_update: (a, st) => {
    const p = telephone(st, a.p_id);
    if (a.p_label) p.label = a.p_label;
    if (a.p_sms !== null) p.sms_enabled = a.p_sms;
    if (a.p_whatsapp !== null) p.whatsapp_enabled = a.p_whatsapp;
    if (a.p_show_to_child !== null) p.show_to_child = a.p_show_to_child;
    return { ok: true };
  },
  parent_phone_set_carrier: (a, st) => {
    const p = telephone(st, a.p_id);
    Object.assign(p, { carrier: a.p_carrier }, a.p_carrier === "free" ? {} : { free: null, free_ready: false, sms_ready: st.relais.sms_ready, sms_route: st.relais.sms_ready ? "twilio" : null });
    return { ok: true };
  },
  parent_phone_add: (a, st) => {
    const id = `n${st.relais.phones.length + 1}`;
    st.relais.phones.push(numero(id, a.p_phone, a.p_label, { verified: false, carrier: a.p_carrier ?? "other", free: null, free_ready: false, sms_route: "twilio", code_pending: true }));
    return { id, verified: false, code_sent: true, channel: "sms" };
  },
  telegram_overview: (_a, st) => st.telegram,
  telegram_link_start: (_a, st) => ({ url: "https://t.me/alertes_durand_bot?start=0123456789abcdef0123456789abcdef", bot_username: "alertes_durand_bot", expires_at: iso(10 * MIN) }),
  telegram_link_check: (_a, st) => ({ job_id: `lien-${++st.verifications}` }),
  telegram_job_status: (a, st) => {
    if (a.p_job === "lien-1") return { kind: "link", status: "done", result: "not_found", linked: false };
    st.telegram.link = liaison(); st.telegram.linked_adults = 1;
    return { kind: "link", status: "done", result: "linked", linked: true };
  },
  push_subscriptions_list: (_a, st) => st.appareils,
  account_secret_status: (_a, st) => ({ stored_at: st.coffre ? iso() : null }),
  account_secret_set: (a, st) => { st.coffre = a.p_secret; return { stored_at: a.p_secret ? iso() : null }; },
  account_secret_reveal: (_a, st) => (appels(st, "identite").length ? { secret: st.coffre } : { error: "reauth_required" }),
  mfa_recovery_status: (_a, st) => ({ mfa_mode: "opt_in", mfa_enabled: st.protege, codes_remaining: st.secours, generated_at: iso(-JOUR) }),
};

/** Mot de passe fictif du compte de démonstration. */
const MOT_DE_PASSE = "mot-de-passe-du-compte";

function compteJson(st) {
  return { ...USER, ...st.utilisateur, factors: st.protege ? [{ id: "facteur-1", factor_type: "totp", status: "verified" }] : [] };
}
function session(st) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aud: "authenticated", exp, email: USER.email, aal: st.protege ? "aal2" : "aal1", amr: [{ method: "password", timestamp: exp - 60 }], session_id: "s1" })}.c2lnbmF0dXJl`;
  return { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "refresh-factice", user: compteJson(st) };
}

/** Console publiée ensuite : une autre page, avec un autre code d'entrée, comme après une vraie publication. */
const NOUVELLE_CONSOLE = '<!doctype html><html lang="fr"><title>Nouvelle console</title><div id="root"></div><script type="module" src="./nouvelle-console.js"></script></html>';

/**
 * `serveur.st` : l'état en cours ; le remplacer puis recharger la page change de cas.
 * `serveur.publiee` : la version en ligne (version.json, et la page `?v=…` d'une version suivante).
 */
async function simulerReseau(context, serveur) {
  await context.route("**/*", async (route) => {
    const st = serveur.st;
    const req = route.request();
    const url = new URL(req.url());
    const enTetes = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body), headers: enTetes });
    if (url.pathname.endsWith("/version.json")) return json({ version: serveur.publiee, builtAt: iso() });
    if (url.origin === new URL(base).origin) {
      if (serveur.publiee !== "e2e-1" && url.searchParams.get("v") === serveur.publiee) return route.fulfill({ contentType: "text/html", body: NOUVELLE_CONSOLE });
      if (url.pathname.endsWith("/nouvelle-console.js")) return route.fulfill({ contentType: "text/javascript", body: "" });
      if (url.pathname.endsWith(".woff2") && serveur.polices) { serveur.policesRetenues++; await serveur.polices.attente; }
      return route.continue();
    }
    if (url.origin !== SUPABASE_URL) return route.abort();
    if (req.method() === "OPTIONS") return json({});
    const path = url.pathname;
    if (path === "/auth/v1/user" && req.method() === "PUT") {
      if (st.pannes.has("compte")) return json({ message: "panne simulée" }, 500);
      const { data = {} } = JSON.parse(req.postData() ?? "{}");
      st.appels.push({ fn: "compte", args: data });
      st.utilisateur = { ...st.utilisateur, user_metadata: { ...USER.user_metadata, ...st.utilisateur.user_metadata, ...data } };
      return json(compteJson(st));
    }
    if (path === "/auth/v1/user") return st.pannes.has("compte") ? json({ message: "panne simulée" }, 500) : json(compteJson(st));
    if (path === "/auth/v1/token") {
      const { password } = JSON.parse(req.postData() ?? "{}");
      if (password !== undefined && password !== MOT_DE_PASSE) return json({ code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" }, 400);
      if (password !== undefined) st.appels.push({ fn: "identite", args: {} });
      return json(session(st));
    }
    if (path.startsWith("/auth/v1/")) return json({});
    if (path.startsWith("/rest/v1/rpc/")) {
      const fn = path.split("/").pop();
      const args = JSON.parse(req.postData() || "{}");
      st.appels.push({ fn, args });
      const panne = st.pannes.has(fn);
      // La réponse est fixée À L'ARRIVÉE de la demande : retenue par une porte, elle est périmée.
      const lire = REPONSES[fn] ?? RPC[fn];
      const corps = JSON.stringify(panne ? { code: "XX000", message: "panne simulée" } : (lire ? lire(args, st) : null) ?? null);
      if (st.portes[fn]) await st.portes[fn].attente;
      return route.fulfill({ status: panne ? 500 : 200, contentType: "application/json", body: corps, headers: enTetes }).catch(() => {});
    }
    if (path.startsWith("/rest/v1/")) {
      if (req.method() !== "GET" && req.method() !== "HEAD") return json([], 201);
      const table = path.slice("/rest/v1/".length);
      let lignes = TABLES[table] ?? [];
      if (table === "sos_events" && st.sosActif) lignes = lignes.map((r) => ({ ...r, status: "active", started_at: iso(-2 * MIN), acked_by: null, acked_at: null, ended_at: null }));
      const statut = url.searchParams.get("status");
      if (statut?.startsWith("in.")) lignes = lignes.filter((r) => statut.includes(r.status));
      if (req.method() === "HEAD") return route.fulfill({ status: 200, headers: { ...enTetes, "content-range": `*/${lignes.length}` }, body: "" });
      if ((req.headers().accept || "").includes("vnd.pgrst.object")) return lignes[0] ? json(lignes[0]) : json({ code: "PGRST116", message: "0 rows" }, 406);
      return json(lignes);
    }
    return json({});
  });
  await context.routeWebSocket(/\/realtime\/v1\//, () => {});
}

/** Abonnement du navigateur, factice et déjà présent (Chromium sans écran n'a pas de service de push). */
const PUSH_FACTICE = `(() => {
  const cle = (v) => Uint8Array.from(atob(v.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const abonnement = { endpoint: "${ADRESSE_PUSH}", options: { applicationServerKey: cle("${VAPID}").buffer, userVisibleOnly: true },
    getKey: (nom) => new Uint8Array(nom === "p256dh" ? 65 : 16).fill(7).buffer, unsubscribe: async () => true, toJSON: () => ({}) };
  PushManager.prototype.getSubscription = async () => (globalThis.__abonne ? abonnement : null);
  Object.defineProperty(Notification, "permission", { configurable: true, get: () => globalThis.__permission ?? "granted" });
})();`;

/**
 * Ouvre la console sur Réglages (ou une autre `vue`), sans rien déplier. `abonne` : ce navigateur
 * reçoit déjà les notifications. `avance` : horloge de l'appareil, en avance de tant de ms.
 */
async function ouvrir(st, { viewport = ORDINATEUR, echelle = 1, permission = "granted", tactile = false, avance = 0, vue = "settings", abonne = true } = {}) {
  const serveur = { st, publiee: "e2e-1", polices: null, policesRetenues: 0 };
  const context = await browser.newContext({
    locale: "fr-FR", timezoneId: "Europe/Paris", reducedMotion: "reduce", colorScheme: "light", viewport, deviceScaleFactor: echelle, hasTouch: tactile,
  });
  await simulerReseau(context, serveur);
  await context.addInitScript(PUSH_FACTICE);
  await context.addInitScript((avance) => {
    const vraie = Date.now;
    globalThis.__avance = avance;
    Date.now = () => vraie() + globalThis.__avance;
  }, avance);
  await context.addInitScript(([cle, s, p, a, v]) => {
    globalThis.__permission = p;
    globalThis.__abonne = a;
    localStorage.setItem(cle, s);
    if (!localStorage.getItem("cp.view")) localStorage.setItem("cp.view", v);
  }, [STORAGE_KEY, JSON.stringify(session(st)), permission, abonne, vue]);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const erreurs = [];
  page.on("pageerror", (e) => erreurs.push(String(e)));
  suivre(page);
  await page.goto(base);
  await (vue === "settings" ? partie(page, "notifications") : page.locator("main h1")).waitFor();
  return { context, page, serveur, erreurs, fermer: async () => { assert.deepEqual(erreurs, [], "erreurs JavaScript"); await context.close(); } };
}

/* ----------------------------- Repères de la page ----------------------------- */

const partie = (page, id) => page.getByTestId(`reglages-${id}`);
const tete = (page, id) => page.locator(`#reglages-tete-${id}`);
const carte = (page, nom) => page.getByTestId("relay-phone").filter({ has: page.locator("strong", { hasText: nom }) });

/** Attend qu'une lecture rende la valeur voulue ; sinon, montre la dernière valeur lue. */
async function attendre(lire, voulu, message, delai = 8000) {
  const fin = Date.now() + delai;
  let lu;
  for (;;) {
    lu = await lire().catch((e) => String(e));
    try { assert.deepEqual(lu, voulu); return; } catch { /* pas encore */ }
    if (Date.now() > fin) assert.deepEqual(lu, voulu, message);
    await new Promise((r) => setTimeout(r, 50));
  }
}
/** La page est remontée quand l'enfant choisi est connu, et tout est relu : attend que plus aucune lecture ne parte. */
async function installee(st) {
  for (let avant = -1; avant !== st.appels.length;) { avant = st.appels.length; await new Promise((r) => setTimeout(r, 400)); }
}
const ouvertes = (page) => page.evaluate((ids) => ids.filter((id) => document.querySelector(`details[data-testid="reglages-${id}"]`)?.open), PARTIES);
const lignes = (page, id) => tete(page, id).locator(".reglages-ligne").allInnerTexts();
/** Tous les moyens d'être prévenu, dans l'ordre de la page. */
const moyens = async (page) => [...await lignes(page, "notifications"), ...await lignes(page, "sos"), ...await lignes(page, "telegram")];
const recharger = async (page) => { await page.reload(); await partie(page, "notifications").waitFor(); };
const enTeteNumero = (page, nom) => carte(page, nom).locator(":scope > details > summary");
/** Noms des numéros dépliés. */
const deplies = (page) => page.evaluate(() => [...document.querySelectorAll('[data-testid="relay-phone"] > details[open] > summary strong')].map((n) => n.textContent.trim()));
/** Le parent revient sur l'onglet : la console se relit, comme avec « Actualiser ». */
const revenir = (page) => page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });
const haut = (repere) => repere.evaluate((el) => el.getBoundingClientRect().top);
const images = (page, n = 12) => page.evaluate(async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => { requestAnimationFrame(r); }); }, n);
const appels = (st, fn) => st.appels.filter((a) => a.fn === fn);
/** Le temps passe d'un coup sur l'appareil ; la page regarde l'heure chaque seconde. */
const avancer = (page, ms) => page.evaluate((plus) => { globalThis.__avance += plus; }, ms);
const uneSeconde = (page) => page.evaluate(() => new Promise((r) => { setTimeout(r, 1300); }));

const NOTIF = "Notifications : actives sur cet appareil";
const FREE_2 = "SMS gratuit Free : actif sur 2 numéros";
const FREE_1 = "SMS gratuit Free : actif sur 1 numéro";
const WA_NON = "WhatsApp : inactif";
const TG_NON = "Telegram : non relié";

const sections = [];
const section = (titre, essai) => { sections.push({ titre, essai }); };

/* ===== 1. Six parties, une seule ouverte à la fois ===== */
section("1. Six parties, une seule ouverte à la fois", async () => {
  {
    const { page, context, fermer } = await ouvrir(etat());
    assert.deepEqual(await page.locator(".settings > details").evaluateAll((ds) => ds.map((d) => [d.dataset.testid, d.open])),
      PARTIES.map((id) => [`reglages-${id}`, false]));
    assert.deepEqual(await page.locator(".settings summary h2").allInnerTexts(),
      ["Alertes et notifications", "Être prévenu d’un SOS", "Telegram (gratuit)", "Apparence", "Mon compte et sécurité", "À propos"]);
    assert.equal(await page.locator(".reglages-partie .reglages-partie").count(), 0);
    ok("six parties de même niveau, dans l'ordre, toutes fermées à l'arrivée");

    for (const id of ["sos-relay-settings", "telegram-settings", "mfa-block", "settings-console-version"]) {
      assert.equal(await page.getByTestId(id).count(), 1, id);
      assert.equal(await page.getByTestId(id).isVisible(), false, id);
    }
    assert.ok(await page.getByText("ni ce que voit l’enfant dans « Mes données »").isVisible());
    ok("leur contenu est déjà monté, invisible ; la note sur les données de l'enfant reste visible");

    await tete(page, "sos").click();
    await attendre(() => ouvertes(page), ["sos"]);
    assert.ok(await page.getByTestId("sos-relay-settings").isVisible());
    await tete(page, "compte").focus();
    await page.keyboard.press("Enter");
    await attendre(() => ouvertes(page), ["compte"]);
    await page.keyboard.press("Space");
    await attendre(() => ouvertes(page), []);
    ok("une partie s'ouvre à la souris, avec Entrée ou avec Espace ; ouvrir l'une referme l'autre");

    await tete(page, "sos").click();
    await page.locator('nav button:has-text("Accueil")').click();
    await partie(page, "sos").waitFor({ state: "detached" });
    await page.locator('nav button:has-text("Réglages")').click();
    await attendre(() => ouvertes(page), ["sos"]);
    await recharger(page);
    await attendre(() => ouvertes(page), ["sos"]);
    ok("la partie ouverte le reste en changeant de page et après un rechargement");

    const autre = await context.newPage();
    await autre.goto(base);
    await partie(autre, "notifications").waitFor();
    assert.deepEqual(await ouvertes(autre), []);
    await autre.close();
    ok("un autre onglet de la console garde ses parties fermées");

    // L'assistant des autres parcours : la partie, un numéro, les replis ; jamais les aides.
    await ouvrirReglages(page, "sos");
    assert.deepEqual(await deplies(page), ["Parent 1"]);
    await carte(page, "Parent 1").getByTestId("free-replace").click();
    await ouvrirReglages(page, "sos");
    assert.ok(await page.getByTestId("relay-limits").isVisible() && await page.getByTestId("relay-new-phone").isVisible());
    assert.equal(await carte(page, "Parent 1").getByTestId("free-help").evaluate((d) => d.open), false);
    ok("ouvrirReglages ouvre la partie, un numéro et les replis, pas les aides");

    const niveaux = await page.locator(".settings :is(h1,h2,h3,h4,h5,h6)").evaluateAll((hs) => hs.map((h) => [Number(h.tagName[1]), h.textContent]));
    niveaux.reduce((avant, [n, texte]) => { assert.ok(n <= avant + 1 && n >= 2, `titre « ${texte} » : niveau ${n} après ${avant}`); return n; }, 1);
    assert.equal(niveaux.filter(([, texte]) => /compte et sécurité/i.test(texte)).length, 1);
    ok(`${niveaux.length} titres, aucun niveau sauté ; un seul « compte et sécurité »`);
    await fermer();
  }
});

/* ===== 2. Lignes d'état, parties fermées ===== */
section("2. Lignes d'état, parties fermées", async () => {
  {
    const { page, serveur, fermer } = await ouvrir(etat());
    const dernier = canal({ last_sent_at: iso(-JOUR), last_failed_at: iso(-60 * MIN), last_error: "http_500" });
    const CAS = [
      ["tout va bien", () => {}, [NOTIF, FREE_2, WA_NON, TG_NON]],
      ["Telegram relié", (s) => { s.telegram.bot = bot(); s.telegram.link = liaison(); }, [NOTIF, FREE_2, WA_NON, "Telegram : relié"]],
      ["WhatsApp par CallMeBot", (s) => { Object.assign(s.relais.phones[0], { whatsapp_enabled: true, whatsapp_ready: true, whatsapp_route: "callmebot", callmebot: { stored_at: iso(-JOUR), last_ok_at: null, auth_failed_at: null } }); },
        [NOTIF, FREE_2, "WhatsApp (CallMeBot, non officiel) : actif sur 1 numéro", TG_NON]],
      ["clé Free enregistrée, mais SMS par le service payant", (s) => { s.relais.sms_ready = true; s.relais.phones[0].sms_route = "twilio"; },
        [NOTIF, "SMS : actif sur 2 numéros, dont 1 par Free (gratuit)", WA_NON, TG_NON]],
      ["textes du relais à accepter", (s) => { s.relais.terms_ok = false; }, [NOTIF, "SMS et WhatsApp : textes à accepter", TG_NON]],
      ["textes de Telegram à accepter", (s) => { s.telegram.terms_ok = false; }, [NOTIF, FREE_2, WA_NON, "Telegram : textes à accepter"]],
      ["clé Free refusée", (s) => { s.relais.phones[0].free.auth_failed_at = iso(-MIN); }, [NOTIF, "Clé Free refusée : Parent 1", FREE_1, WA_NON, TG_NON]],
      ["clé Free refusée, le service payant prend le relais", (s) => { s.relais.sms_ready = true; Object.assign(s.relais.phones[0], { sms_route: "twilio", free: { ...s.relais.phones[0].free, auth_failed_at: iso(-MIN) } }); },
        [NOTIF, "Clé Free refusée : Parent 1", "SMS : actif sur 2 numéros, dont 1 par Free (gratuit)", WA_NON, TG_NON]],
      ["clé CallMeBot refusée", (s) => { s.relais.phones[1].callmebot = { stored_at: iso(-JOUR), last_ok_at: null, auth_failed_at: iso(-MIN) }; },
        [NOTIF, FREE_2, "Clé CallMeBot refusée : Parent 2", TG_NON]],
      ["jeton du bot refusé", (s) => { s.telegram.bot = bot({ auth_failed_at: iso(-MIN) }); s.telegram.link = liaison(); }, [NOTIF, FREE_2, WA_NON, "Telegram : jeton du bot refusé"]],
      ["compte Telegram bloqué", (s) => { s.telegram.bot = bot(); s.telegram.link = liaison({ blocked_at: iso(-MIN) }); }, [NOTIF, FREE_2, WA_NON, "Telegram : compte bloqué"]],
      ["dernier SMS en échec", (s) => { s.relais.phones[1].channels.sms = dernier; }, [NOTIF, "Dernier SMS non parti : Parent 2", FREE_1, WA_NON, TG_NON]],
      ["numéro à vérifier", (s) => { s.relais.phones[1].verified = false; }, [NOTIF, "Numéro à vérifier : Parent 2", FREE_1, WA_NON, TG_NON]],
      ["SMS coché, aucune route", (s) => { Object.assign(s.relais.phones[0], { carrier: "orange", free: null, free_ready: false, sms_ready: false, sms_route: null }); },
        [NOTIF, "SMS coché, mais aucun envoi possible : Parent 1", FREE_1, WA_NON, TG_NON]],
      ["abonnement de cet appareil terminé", (s) => { s.appareils = [appareil({ disabled_at: iso(-MIN), last_error: "subscription_gone" })]; },
        ["Notifications : à réactiver sur cet appareil", FREE_2, WA_NON, TG_NON]],
      ["aucun numéro", (s) => { s.relais.phones = []; }, [NOTIF, "SMS et WhatsApp : pas encore de numéro", TG_NON]],
    ];
    for (const [nom, changer, attendues] of CAS) {
      serveur.st = etat();
      changer(serveur.st);
      await recharger(page);
      await attendre(() => moyens(page), attendues, nom);
      ok(`${nom} → ${attendues.filter((l) => ![NOTIF, FREE_2, WA_NON, TG_NON].includes(l)).join(" ; ") || attendues.join(" ; ")}`);
    }

    // L'en-tête d'un numéro, carte fermée, dit la même chose que la partie.
    const etatCarte = async () => [...await carte(page, "Parent 1").getByTestId("relay-phone-state").allInnerTexts(),
      ...await enTeteNumero(page, "Parent 1").locator(".reglages-ligne").allInnerTexts()];
    serveur.st = etat();
    serveur.st.relais.phones[0].free.auth_failed_at = iso(-MIN);
    await tete(page, "sos").click();
    await recharger(page);
    await attendre(etatCarte, ["Ne reçoit ni SMS ni WhatsApp", "Clé Free refusée"]);
    assert.deepEqual(await lignes(page, "sos"), ["Clé Free refusée : Parent 1", FREE_1, WA_NON]);
    ok("partie ouverte : son état et ses alertes restent dans l'en-tête");
    serveur.st.relais.sms_ready = true;
    serveur.st.relais.phones[0].sms_route = "twilio";
    await recharger(page);
    await attendre(etatCarte, ["Reçoit les SOS par SMS", "Clé Free refusée"]);
    serveur.st = etat();
    serveur.st.relais.phones[0].channels.sms = dernier;
    await recharger(page);
    await attendre(etatCarte, ["Dernier SMS non parti"]);
    await tete(page, "sos").click();
    ok("en-tête d'un numéro : clé refusée, relais par le service payant (alerte gardée), dernier envoi raté");

    // Lecture lente : on ne sait pas encore, on le dit.
    const NON_LU = ["Notifications : état non lu", "SMS et WhatsApp : état non lu", "Telegram : état non lu"];
    const lectures = ["sos_relay_overview", "telegram_overview", "push_subscriptions_list"];
    serveur.st = etat();
    lectures.forEach((fn) => { serveur.st.portes[fn] = porte(); });
    await recharger(page);
    await attendre(async () => lectures.every((fn) => appels(serveur.st, fn).length > 0), true, "lectures parties");
    assert.deepEqual(await moyens(page), NON_LU);
    assert.equal(await page.getByTestId("types-alerte").locator(":scope > summary").textContent(), "15 types d’alerte activés sur 15");
    lectures.forEach((fn) => serveur.st.portes[fn].ouvrir());
    await attendre(() => moyens(page), [NOTIF, FREE_2, WA_NON, TG_NON]);
    ok("lecture en cours → « état non lu » partout ; puis le vrai état");

    // La console ne démarre pas sans lire le compte : la panne arrive ensuite, page ouverte.
    serveur.st = etat();
    await page.locator('nav button:has-text("Accueil")').click();
    await partie(page, "notifications").waitFor({ state: "detached" });
    [...lectures, "compte"].forEach((fn) => serveur.st.pannes.add(fn));
    await page.locator('nav button:has-text("Réglages")').click();
    await page.locator('[data-testid="sos-relay-settings"] > .msg.error').waitFor({ state: "attached" });
    await page.locator('[data-testid="telegram-settings"] > .msg.error').waitFor({ state: "attached" });
    assert.deepEqual(await moyens(page), NON_LU);
    await attendre(() => lignes(page, "compte"), ["Double authentification : état non lu"]);
    ok("lecture en échec → « état non lu », jamais « non relié » ni « actif »");
    await fermer();
  }
  {
    const refuse = etat();
    refuse.appareils = [];
    const { page, fermer } = await ouvrir(refuse, { permission: "denied" });
    await attendre(() => moyens(page), ["Notifications : refusées dans ce navigateur", FREE_2, WA_NON, TG_NON]);
    ok("notifications refusées dans le navigateur → visible partie fermée");
    await fermer();

    const st = etat();
    Object.assign(st, { secours: 0, utilisateur: { new_email: "parent2@exemple.fr" } });
    const b = await ouvrir(st);
    await attendre(() => lignes(b.page, "compte"), ["Plus aucun code de secours", "Changement d’adresse e-mail à confirmer", "Double authentification : activée"]);
    ok("plus aucun code de secours, adresse e-mail à confirmer → visibles partie fermée");
    await b.fermer();
  }
});

/* ===== 3. Rien ne saute, et la bonne partie s'ouvre ===== */
section("3. Rien ne saute, et la bonne partie s'ouvre", async () => {
  /**
   * Tout est lu : la page a sa taille. Avant cela, ce qui arrive au-dessus d'une partie la pousse
   * après la mesure ; en haut de page, le défilement ne peut plus le rattraper quand elle remonte.
   */
  const chargee = async (page) => {
    await page.locator(".status-pill").waitFor();
    await attendre(() => moyens(page), [NOTIF, FREE_2, WA_NON, TG_NON]);
    await page.waitForLoadState("networkidle");
    await attendre(() => page.locator('[aria-busy="true"]').count(), 0);
    await images(page);
  };
  /** Comme Safari : aucun ancrage du défilement par le navigateur. */
  const sansAncrage = (page) => page.addStyleTag({ content: "* { overflow-anchor: none !important; }" });
  {
    const st = etat();
    st.sosActif = true;
    const { page, fermer } = await ouvrir(st, { viewport: TELEPHONE, tactile: true });
    const alerte = page.locator(".sos-alarm");
    await alerte.waitFor();
    await chargee(page);
    await sansAncrage(page);
    for (const [avant, apres] of [["notifications", "sos"], ["sos", "compte"], ["compte", "telegram"]]) {
      if ((await ouvertes(page))[0] !== avant) await tete(page, avant).tap();
      await attendre(() => ouvertes(page), [avant]);
      await images(page);
      await tete(page, apres).evaluate((el) => el.scrollIntoView({ block: "center" }));
      const y = await haut(tete(page, apres));
      await tete(page, apres).tap();
      await attendre(() => ouvertes(page), [apres]);
      await images(page);
      const ecart = Math.abs(await haut(tete(page, apres)) - y);
      assert.ok(ecart <= 2, `« ${avant} » se referme, « ${apres} » bouge de ${ecart} px`);
    }
    const dessus = await alerte.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 20)); });
    assert.ok(dessus, "l'alerte SOS est à l'écran, rien ne la recouvre");
    ok("ouvrir une partie referme celle du dessus : l'en-tête touché ne bouge pas, l'alerte SOS reste au-dessus");
    await fermer();
  }
  {
    // « Activer dans Réglages » (rappel de la vue d'ensemble) : la partie est ouverte, à l'écran, avec le focus.
    const st = etat();
    st.appareils = [];
    const { page, fermer } = await ouvrir(st, { viewport: TELEPHONE, tactile: true, vue: "overview", abonne: false });
    await page.evaluate(() => sessionStorage.setItem("cp.settings.open", "compte"));
    await page.getByRole("button", { name: "Activer dans Réglages" }).tap();
    await attendre(() => ouvertes(page), ["notifications"]);
    await attendre(() => page.evaluate(() => document.activeElement?.id), "reglages-tete-notifications");
    const place = await tete(page, "notifications").evaluate((s) => { const r = s.getBoundingClientRect(); return { haut: r.top, bas: r.bottom, ecran: innerHeight }; });
    assert.ok(place.haut >= 0 && place.bas <= place.ecran, JSON.stringify(place));
    assert.ok(await page.getByRole("button", { name: "Recevoir les alertes sur cet appareil", exact: true }).isVisible());
    ok("« Activer dans Réglages » ouvre « Alertes et notifications », à l'écran, et y place le focus");
    await recharger(page);
    await tete(page, "notifications").tap();
    await attendre(() => ouvertes(page), []);
    await recharger(page);
    assert.deepEqual(await ouvertes(page), []);
    ok("le lien ne sert qu'une fois : ensuite, c'est le parent qui décide");
    await fermer();
  }
  {
    const st = etat();
    const { page, serveur, fermer } = await ouvrir(st, { viewport: TELEPHONE, tactile: true });
    await sansAncrage(page);
    await tete(page, "sos").tap();
    await carte(page, "Parent 1").waitFor();
    assert.deepEqual(await deplies(page), []);
    assert.equal(await page.getByTestId("relay-new-phone").isVisible(), false);
    assert.equal(await page.getByTestId("relay-limits").isVisible(), false);
    ok("deux numéros en règle : une ligne chacun, formulaire d'ajout et explications repliés");
    await enTeteNumero(page, "Parent 1").tap();
    await attendre(() => deplies(page), ["Parent 1"]);
    await images(page);
    await enTeteNumero(page, "Parent 2").evaluate((el) => el.scrollIntoView({ block: "center" }));
    const y = await haut(enTeteNumero(page, "Parent 2"));
    await enTeteNumero(page, "Parent 2").tap();
    await attendre(() => deplies(page), ["Parent 2"]);
    await images(page);
    assert.ok(Math.abs(await haut(enTeteNumero(page, "Parent 2")) - y) <= 2);
    ok("un seul numéro déplié à la fois ; la ligne touchée ne bouge pas");

    // Une action est attendue : la carte s'ouvre d'elle-même. Refermée, elle le reste.
    serveur.st.relais.phones[1].verified = false;
    await recharger(page);
    await attendre(() => deplies(page), ["Parent 2"]);
    const champ = carte(page, "Parent 2").getByTestId("relay-code");
    assert.ok(await champ.isVisible());
    assert.deepEqual([await champ.getAttribute("autocomplete"), await champ.getAttribute("translate")], ["one-time-code", "no"]);
    await enTeteNumero(page, "Parent 2").tap();
    await attendre(() => deplies(page), []);
    const lues = appels(st, "sos_relay_overview").length;
    await revenir(page);
    await attendre(async () => appels(st, "sos_relay_overview").length > lues, true, "Réglages relu au retour sur l'onglet");
    await images(page);
    assert.deepEqual(await deplies(page), []);
    assert.ok(await enTeteNumero(page, "Parent 2").getByText("À vérifier").isVisible());
    ok("numéro à vérifier : ouvert d'office, champ « Code reçu » prêt ; refermé par le parent, il le reste");
    serveur.st.relais.phones[0].free.auth_failed_at = iso(-MIN);
    await revenir(page);
    await attendre(() => deplies(page), ["Parent 1"]);
    ok("une nouvelle alerte (clé Free refusée) ouvre le numéro concerné");
    serveur.st.relais.phones = [];
    await recharger(page);
    await page.getByTestId("relay-new-phone").waitFor();
    ok("aucun numéro : le formulaire d'ajout est ouvert");
    await fermer();
  }
});

/* ===== 4. Rien de payant sans prestataire ===== */
section("4. Rien de payant sans prestataire", async () => {
  {
    const st = etat();
    Object.assign(st.relais.phones[1], { carrier: "orange", free: null, free_ready: false, sms_ready: false, sms_route: null });
    const { page, serveur, fermer } = await ouvrir(st);
    await ouvrirReglages(page, "sos");
    const limites = page.getByTestId("relay-limits");
    await limites.waitFor();
    assert.equal(await page.getByTestId("relay-channel-sms").count(), 0);
    assert.equal(await page.getByTestId("relay-channel-whatsapp").count(), 0);
    assert.equal(await limites.innerText(), "Plafonds anti-dérapage : 10 messages par SOS et 30 par jour, pour chaque canal. Ce mois-ci : 4 SMS gratuits par Free.");
    assert.doesNotMatch(await page.getByTestId("sos-relay-settings").innerText(), /€/);
    ok("ni ligne « service payant », ni coût, ni total payant ; plafonds et SMS gratuits affichés");
    const essais = async (nom) => {
      await ouvrirReglages(page, "sos", { numero: nom });
      return carte(page, nom).getByRole("button", { name: /^Envoyer un (SMS|WhatsApp) d’essai$/ }).evaluateAll((bs) => bs.map((b) => b.dataset.testid));
    };
    assert.deepEqual([await essais("Parent 1"), await essais("Parent 2")], [["free-test"], []]);
    for (const nom of ["Parent 1", "Parent 2"]) {
      await ouvrirReglages(page, "sos", { numero: nom });
      assert.ok(await carte(page, nom).getByTestId("relay-toggle-sms").isVisible());
      assert.ok(await carte(page, nom).getByTestId("relay-toggle-whatsapp").isVisible());
    }
    assert.match(await carte(page, "Parent 2").getByTestId("carrier-paid-hint").innerText(), /Orange/);
    ok("les cases SMS et WhatsApp restent ; le numéro Orange dit pourquoi il ne reçoit rien");
    assert.equal(await page.getByText("E-mail en cas de SOS").count(), 0);
    ok("e-mail du SOS : le serveur ne sait pas l'envoyer, la rubrique n'existe pas");

    const relire = async () => { await recharger(page); await ouvrirReglages(page, "sos"); };
    serveur.st.relais.month_sms = 1;
    await relire();
    await attendre(async () => /Ce mois-ci : 1 SMS payant vers vos numéros \(environ 0,08\s€\)\. Et 4 SMS gratuits par Free\./.test(await limites.innerText()), true);
    assert.doesNotMatch(await limites.innerText(), /Coût indicatif/);
    ok("un envoi payant a eu lieu ce mois-ci : son total s'affiche");

    serveur.st.relais.sms_ready = true;
    await relire();
    await page.getByTestId("relay-channel-sms").waitFor();
    assert.match(await page.getByTestId("relay-channel-sms").innerText(), /Configuré/);
    assert.equal(await page.getByTestId("relay-channel-whatsapp").count(), 0);
    assert.match(await limites.innerText(), /Coût indicatif : 0,08\s€ par SMS\./);
    ok("prestataire SMS prêt : « Configuré », coût d'un SMS ; toujours rien sur WhatsApp");

    Object.assign(serveur.st.relais.phones[1], { sms_ready: true, sms_route: "twilio" });
    await recharger(page);
    assert.deepEqual([await essais("Parent 1"), await essais("Parent 2")], [["free-test"], ["relay-test-sms"]]);
    serveur.st.relais.phones[0].free.auth_failed_at = iso(-MIN);
    serveur.st.relais.phones[0].sms_route = "twilio";
    await recharger(page);
    assert.deepEqual(await essais("Parent 1"), ["relay-test-sms"]);
    ok("un seul « SMS d'essai » par numéro : par Free, ou par le service payant s'il envoie à sa place");
    await fermer();
  }
});

/* ===== 5. Relais SOS : un choix se voit tout de suite ===== */
section("5. Relais SOS : un choix se voit tout de suite", async () => {
  {
    const st = etat();
    st.relais.phones[1].sms_enabled = false;
    const { page, fermer } = await ouvrir(st);
    await ouvrirReglages(page, "sos", { numero: "Parent 2" });
    const p2 = carte(page, "Parent 2");
    const sms = p2.getByTestId("relay-toggle-sms");
    const etatSms = page.locator('[data-testid^="etat-sms_"]');
    await attendre(() => etatSms.innerText(), FREE_1);

    st.portes.parent_phone_update = porte();
    await sms.click();
    assert.equal(await sms.isChecked(), true);
    assert.match(await p2.innerText(), /enregistrement…/);
    assert.equal(await etatSms.innerText(), FREE_1);
    assert.equal(await p2.getByTestId("relay-phone-state").innerText(), "Ne reçoit ni SMS ni WhatsApp");
    const relecture = porte();
    st.portes.sos_relay_overview = relecture;
    const lues = appels(st, "sos_relay_overview").length;
    st.portes.parent_phone_update.ouvrir();
    await attendre(async () => appels(st, "sos_relay_overview").length, lues + 1, "relecture partie");
    assert.equal(await sms.isChecked(), true);
    assert.equal(await etatSms.innerText(), FREE_1);
    relecture.ouvrir(); delete st.portes.sos_relay_overview; delete st.portes.parent_phone_update;
    await attendre(() => etatSms.innerText(), FREE_2);
    assert.equal(await p2.getByTestId("relay-phone-state").innerText(), "Reçoit les SOS par SMS");
    ok("case cochée aussitôt ; « actif » seulement après la relecture du serveur");

    // Échec : retour à la valeur d'avant, erreur dans la carte du numéro touché.
    st.pannes.add("parent_phone_update");
    st.portes.parent_phone_update = porte();
    const enfant = p2.getByTestId("relay-toggle-child");
    await enfant.click();
    assert.equal(await enfant.isChecked(), false);
    st.portes.parent_phone_update.ouvrir(); delete st.portes.parent_phone_update;
    await p2.getByTestId("relay-notice").waitFor();
    assert.equal(await enfant.isChecked(), true);
    assert.equal(await p2.getByTestId("relay-notice").innerText(), "Réglage non enregistré, réessayez.");
    assert.equal(await page.getByTestId("relay-notice").count(), 1);
    st.pannes.clear();
    ok("refus : la case revient, l'erreur est dans la carte de ce numéro, une seule dans la page");

    // Une relecture commencée avant un choix plus récent ne le défait pas.
    const perimee = porte();
    st.portes.sos_relay_overview = perimee;
    const avant = appels(st, "sos_relay_overview").length;
    await sms.click();                                       // décochée, enregistrée, relecture retenue
    await attendre(async () => appels(st, "sos_relay_overview").length, avant + 1);
    delete st.portes.sos_relay_overview;
    st.portes.parent_phone_update = porte();
    await sms.click();                                       // recochée : la réponse retenue dit « décochée »
    perimee.ouvrir();
    await page.waitForResponse((r) => r.url().endsWith("/sos_relay_overview")).catch(() => {});
    assert.equal(await sms.isChecked(), true);
    st.portes.parent_phone_update.ouvrir(); delete st.portes.parent_phone_update;
    await attendre(() => etatSms.innerText(), FREE_2);
    assert.equal(telephone(st, "n2").sms_enabled, true);
    ok("une relecture plus ancienne que le dernier choix est ignorée");

    // Deux gestes rapides sur le même numéro : le serveur les reçoit dans l'ordre.
    st.appels.length = 0;
    st.portes.parent_phone_update = porte();
    await sms.click(); await sms.click();
    assert.equal(await sms.isChecked(), true);
    st.portes.parent_phone_update.ouvrir(); delete st.portes.parent_phone_update;
    await attendre(async () => appels(st, "parent_phone_update").map((a) => a.args.p_sms), [false, true]);
    await attendre(() => etatSms.innerText(), FREE_2);
    ok("deux appuis rapides : envoyés dans l'ordre, le dernier choix l'emporte");

    // Le premier geste échoue, le second passe : ce qui est affiché est enregistré, aucune erreur.
    st.appels.length = 0;
    st.pannes.add("parent_phone_update");
    st.portes.parent_phone_update = porte();
    await sms.click();
    await attendre(async () => appels(st, "parent_phone_update").length, 1);
    st.pannes.clear();
    await sms.click();
    const relues = appels(st, "sos_relay_overview").length;
    st.portes.parent_phone_update.ouvrir(); delete st.portes.parent_phone_update;
    await attendre(async () => appels(st, "parent_phone_update").map((a) => a.args.p_sms), [false, true]);
    await attendre(async () => appels(st, "sos_relay_overview").length > relues && !/enregistrement…/.test(await p2.innerText()), true);
    assert.equal(await sms.isChecked(), true);
    assert.equal(await page.getByTestId("relay-notice").count(), 0);
    ok("premier appui refusé, second accepté : pas d'erreur pour un choix déjà remplacé");

    // Opérateur : la liste change tout de suite et reste utilisable pendant l'enregistrement.
    const liste = p2.getByTestId("relay-carrier-n2");
    st.portes.parent_phone_set_carrier = porte();
    await liste.focus();
    const place = () => liste.evaluate((el) => ({ focus: document.activeElement === el, busy: el.getAttribute("aria-busy"), y: Math.round(el.getBoundingClientRect().top) }));
    const { y } = await place();
    await liste.selectOption("orange");
    assert.equal(await liste.inputValue(), "orange");
    assert.equal(await liste.isDisabled(), false);
    assert.deepEqual(await place(), { focus: true, busy: "true", y });
    assert.match(await p2.getByTestId("carrier-paid-hint").innerText(), /Orange/);
    st.portes.parent_phone_set_carrier.ouvrir(); delete st.portes.parent_phone_set_carrier;
    await attendre(() => page.getByTestId("etat-sms_no_route").innerText(), "SMS coché, mais aucun envoi possible : Parent 2");
    // Relu : l'alerte apparue au-dessus décale la page d'une ligne ou deux, mais le focus reste.
    assert.deepEqual({ ...await place(), y }, { focus: true, busy: "false", y });
    st.pannes.add("parent_phone_set_carrier");
    await liste.selectOption("sfr");
    await p2.getByTestId("relay-notice").waitFor();
    assert.equal(await liste.inputValue(), "orange");
    st.pannes.clear();
    assert.equal((await place()).focus, true);
    ok("opérateur : visible aussitôt, liste jamais bloquée (elle garde le focus, rien ne bouge pendant l'enregistrement) ; refus → retour à l'opérateur d'avant");

    // Relecture en échec après un choix accepté : on ne prétend plus connaître l'état.
    await ouvrirReglages(page, "sos", { numero: "Parent 1" });
    st.pannes.add("sos_relay_overview");
    await carte(page, "Parent 1").getByTestId("relay-toggle-child").click();
    await page.getByTestId("etat-relay_unread").waitFor();
    assert.equal(await etatSms.count(), 0);
    assert.equal(await p2.getByTestId("relay-phone-state").innerText(), "État non lu");
    ok("relecture en échec : « état non lu », la page ne garde pas un « actif » incertain");
    await fermer();
  }
  {
    // Première lecture lente, qui n'arrive qu'APRÈS l'ajout d'un numéro : elle ne le connaît pas.
    const st = etat();
    const lente = porte();
    st.portes.sos_relay_overview = lente;
    const { page, fermer } = await ouvrir(st);
    await tete(page, "sos").click();
    await installee(st);
    assert.ok(appels(st, "sos_relay_overview").length > 0 && await carte(page, "Parent 1").count() === 0, "première lecture partie, sans réponse");
    delete st.portes.sos_relay_overview;
    await page.getByTestId("relay-new").locator(":scope > summary").click();
    await page.getByTestId("relay-new-phone").fill("06 39 98 00 03");
    await page.getByTestId("relay-new-label").fill("Parent 3");
    await page.getByTestId("relay-add").click();
    await carte(page, "Parent 3").getByTestId("relay-notice").waitFor();
    assert.deepEqual(await deplies(page), ["Parent 3"]);
    assert.ok(await carte(page, "Parent 3").getByTestId("relay-code").isVisible());
    const arrivee = page.waitForResponse((r) => r.url().endsWith("/sos_relay_overview"));
    lente.ouvrir();
    await arrivee;
    await images(page);
    assert.equal(await page.getByTestId("relay-phone").count(), 3);
    assert.ok(await carte(page, "Parent 3").getByTestId("relay-code").isVisible());
    ok("numéro ajouté pendant une première lecture lente : il reste, déplié, prêt pour le code reçu");
    await fermer();
  }
  {
    // « Actualiser », ou le retour sur l'onglet : Réglages se relit aussi, sans rechargement.
    const st = etat();
    const { page, fermer } = await ouvrir(st);
    await ouvrirReglages(page, "notifications");
    await attendre(() => moyens(page), [NOTIF, FREE_2, WA_NON, TG_NON]);
    const lectures = ["sos_relay_overview", "telegram_overview", "push_subscriptions_list", "mfa_recovery_status"];
    await installee(st);
    const avant = lectures.map((fn) => appels(st, fn).length);
    await page.evaluate(() => { globalThis.__memePage = true; });
    st.relais.phones[1].sms_enabled = false;
    st.telegram.bot = bot(); st.telegram.link = liaison();
    st.appareils = [];
    st.secours = 0;
    await revenir(page);
    await attendre(() => moyens(page), ["Notifications : inactives sur cet appareil", FREE_1, WA_NON, "Telegram : relié"]);
    await attendre(() => lignes(page, "compte"), ["Plus aucun code de secours", "Double authentification : activée"]);
    await installee(st);
    // Le compte demande la dernière deux fois par lecture : l'état de la double authentification s'en sert aussi.
    assert.deepEqual(lectures.map((fn, i) => appels(st, fn).length - avant[i]), [1, 1, 1, 2]);
    assert.ok(await page.evaluate(() => globalThis.__memePage));
    ok("la console se relit : SMS, Telegram, appareils et compte sont à jour, une seule lecture chacun");
    await fermer();
  }
});

/* ===== 6. Lien Telegram montré une seule fois ===== */
// Demande du parent du 26/12/2026 : ne pas oublier l'adresse qui envoie les e-mails.
section("5 ter. Adresse d'envoi des e-mails : notée, retrouvée, et sa boîte ouverte d'un appui", async () => {
  const st = etat();
  const { page, fermer } = await ouvrir(st);
  await ouvrirReglages(page, "compte");
  const bloc = page.getByTestId("account-sender");
  const champ = bloc.getByLabel("Adresse d’envoi", { exact: true });
  const noter = bloc.getByRole("button", { name: "Enregistrer" });
  const boite = page.getByTestId("account-sender-open");
  assert.equal(await champ.inputValue(), "");
  assert.ok(await noter.isDisabled());
  assert.equal(await boite.count(), 0);
  st.pannes.add("compte");
  await champ.fill("envoi@gmail.com");
  await noter.click();
  await bloc.getByRole("alert").waitFor();
  assert.equal(await champ.inputValue(), "envoi@gmail.com");
  st.pannes.delete("compte");
  await noter.click();
  await bloc.getByText("Adresse notée.").waitFor();
  assert.deepEqual(st.appels.filter((a) => a.fn === "compte" && "app_sender_email" in a.args).map((a) => a.args), [{ app_sender_email: "envoi@gmail.com" }]);
  assert.equal(await boite.getAttribute("href"), "https://mail.google.com/mail/?authuser=envoi%40gmail.com");
  assert.equal(await boite.getAttribute("target"), "_blank");
  ok("panne : la saisie reste ; enregistrée : « Adresse notée. » et « Ouvrir la boîte Gmail »");
  await champ.fill("envoi@exemple.fr");
  await noter.click();
  await attendre(() => boite.count(), 0);
  assert.equal(await champ.inputValue(), "envoi@exemple.fr");
  ok("autre fournisseur : l'adresse est notée, sans bouton Gmail");
  await fermer();
});

// Demande du parent du 26/12/2026 : il oublie le mot de passe de cette boîte et veut le relire.
section("5 quater. Coffre : rangé, relu après une preuve d'identité, caché tout seul", async () => {
  const st = etat();
  st.protege = false;
  const { page, fermer } = await ouvrir(st);
  await page.clock.install();
  await ouvrirReglages(page, "compte");
  const bloc = page.getByTestId("account-vault");
  const bouton = (name) => bloc.getByRole("button", { name, exact: true });
  const secret = page.getByTestId("vault-secret");
  await bloc.getByLabel("Mot de passe à ranger").fill("Secret-Fictif-1");
  await bouton("Ranger dans le coffre").click();
  await bloc.getByText("Mot de passe rangé.").waitFor();
  assert.equal(st.coffre, "Secret-Fictif-1");
  assert.ok(!(await page.content()).includes("Secret-Fictif"), "le secret ne reste pas dans la page");
  const garde = () => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  assert.ok(!(await garde()).includes("Secret-Fictif"), "ni dans un brouillon du navigateur");
  ok("rangé, et plus rien dans la page ni dans le navigateur");

  await bouton("Afficher le mot de passe").click();
  await bloc.getByLabel("Mot de passe actuel", { exact: true }).fill("mauvais");
  await bouton("Ouvrir le coffre").click();
  await bloc.getByRole("alert").waitFor();
  assert.equal(appels(st, "account_secret_reveal").length, 0, "rien n'est demandé au coffre sans preuve d'identité");
  assert.equal(await secret.count(), 0);
  ok("mauvais mot de passe du compte : le coffre reste fermé");
  await bloc.getByLabel("Mot de passe actuel", { exact: true }).fill(MOT_DE_PASSE);
  if (captures) await bloc.screenshot({ path: `${captures}/coffre-identite.png` });
  await bouton("Ouvrir le coffre").click();
  await secret.waitFor();
  assert.equal(await secret.innerText(), "Secret-Fictif-1");
  if (captures) await bloc.screenshot({ path: `${captures}/coffre-ouvert.png` });
  await page.clock.fastForward(29_000);
  assert.equal(await secret.count(), 1);
  await page.clock.fastForward(1_500);
  await attendre(() => secret.count(), 0);
  ok("bonne identité : affiché, puis caché tout seul après 30 secondes");

  await bouton("Retirer du coffre").click();
  await bouton("Annuler").click();
  assert.equal(st.coffre, "Secret-Fictif-1");
  await bouton("Retirer du coffre").click();
  await bouton("Retirer du coffre").click();
  await bloc.getByText("Mot de passe retiré du coffre.").waitFor();
  assert.equal(st.coffre, "");
  await bloc.getByLabel("Mot de passe à ranger").waitFor();
  ok("retiré seulement après confirmation");
  await fermer();
});

// Demande du parent du 25/12/2026 : changer le nom d'un numéro quand il le veut.
section("5 bis. Nom d'un numéro modifiable à tout moment", async () => {
  const st = etat();
  const { page, fermer } = await ouvrir(st);
  await ouvrirReglages(page, "sos", { numero: "Parent 2" });
  const p2 = carte(page, "Parent 2");
  const champ = p2.getByTestId("relay-name");
  const bouton = p2.getByTestId("relay-rename");
  assert.equal(await champ.inputValue(), "Parent 2");
  assert.equal(await bouton.isDisabled(), true, "rien à enregistrer");
  await champ.fill("   ");
  assert.equal(await bouton.isDisabled(), true, "un nom vide ne s'enregistre pas");

  // Refus du serveur : le texte tapé reste, le nom affiché ne change pas.
  await champ.fill("Papa bureau");
  st.pannes.add("parent_phone_update");
  await bouton.click();
  await p2.getByTestId("relay-notice").waitFor();
  assert.equal(await p2.getByTestId("relay-notice").innerText(), "Réglage non enregistré, réessayez.");
  assert.equal(await champ.inputValue(), "Papa bureau");
  st.pannes.clear();

  await champ.press("Enter");
  const renomme = carte(page, "Papa bureau");
  await renomme.waitFor();
  assert.equal(await page.getByTestId("relay-phone").filter({ hasText: "Parent 2" }).count(), 0);
  assert.equal(await renomme.getByTestId("relay-notice").innerText(), "Nom enregistré : Papa bureau.");
  assert.equal(await renomme.getByTestId("relay-rename").isDisabled(), true);
  assert.deepEqual(appels(st, "parent_phone_update").at(-1).args ?? appels(st, "parent_phone_update").at(-1),
    { p_id: st.relais.phones[1].id, p_label: "Papa bureau", p_sms: null, p_whatsapp: null, p_show_to_child: null });
  ok("nom changé dans la fiche, sans toucher aux SMS, à WhatsApp ni au bouton « Appeler »");
  await fermer();
});

section("6. Lien Telegram montré une seule fois", async () => {
  /** Une nouvelle version de la console est publiée ; la page le vérifie en reprenant le focus. */
  async function publier(page, serveur, version) {
    serveur.publiee = version;
    await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
  }
  async function avecLien(options = {}) {
    const st = etat();
    st.telegram.bot = bot();
    const r = await ouvrir(st, options);
    await ouvrirReglages(r.page, "telegram");
    await r.page.getByTestId("tg-get-link").click();
    await r.page.getByTestId("tg-open").waitFor();
    return { ...r, st };
  }
  {
    const { page, serveur, fermer } = await avecLien();
    await publier(page, serveur, "e2e-2");
    await page.locator(".update-notice").waitFor();
    assert.doesNotMatch(page.url(), /v=e2e-2/);
    assert.ok(await page.getByTestId("tg-open").isVisible());
    ok("lien affiché : une nouvelle version publiée attend, la page n'est pas rechargée");
    await page.getByTestId("tg-verify").click();
    await page.getByTestId("tg-notice").waitFor();
    assert.ok(await page.getByTestId("tg-open").isVisible());
    assert.doesNotMatch(page.url(), /v=e2e-2/);
    await page.getByTestId("tg-verify").click();
    await page.waitForURL(/v=e2e-2/, { timeout: 15_000, waitUntil: "commit" });
    ok("« Démarrer » pas encore appuyé : le lien reste ; compte relié : la mise à jour reprend");
    await fermer();
  }
  {
    const { page, serveur, fermer } = await avecLien();
    await avancer(page, 9 * MIN); await uneSeconde(page);
    assert.ok(await page.getByTestId("tg-open").isVisible());
    await avancer(page, MIN);
    await page.getByTestId("tg-notice").waitFor();
    assert.match(await page.getByTestId("tg-notice").innerText(), /expiré/);
    assert.equal(await page.getByTestId("tg-open").count(), 0);
    assert.ok(await page.getByTestId("tg-get-link").isVisible());
    ok("dix minutes après : lien retiré, le message le dit, on peut en demander un autre");
    await page.getByTestId("tg-get-link").click();
    await page.getByTestId("tg-open").waitFor();
    await publier(page, serveur, "e2e-3");
    await page.locator(".update-notice").waitFor();
    await avancer(page, 10 * MIN);
    await page.waitForURL(/v=e2e-3/, { timeout: 15_000, waitUntil: "commit" });
    ok("à l'expiration, la mise à jour retenue reprend toute seule");
    await fermer();
  }
  {
    // Téléphone en avance de neuf minutes : à son heure, le lien n'aurait plus qu'une minute.
    const { page, fermer } = await avecLien({ avance: 9 * MIN });
    await avancer(page, 5 * MIN); await uneSeconde(page);
    assert.ok(await page.getByTestId("tg-open").isVisible());
    ok("horloge du téléphone fausse : le lien n'est pas retiré trop tôt");
    await fermer();
  }
});

/* ===== 7. La vignette d'identité visuelle ne bouge pas ===== */
section("7. La vignette d'identité visuelle ne bouge pas", async () => {
  for (const [nom, viewport] of [["téléphone", TELEPHONE], ["ordinateur", ORDINATEUR]]) {
    const { page, serveur, fermer } = await ouvrir(etat(), { viewport });
    await ouvrirReglages(page, "apparence");
    await page.getByTestId("relay-limits").waitFor({ state: "attached" });
    // Comme Safari : aucun ancrage du défilement par le navigateur.
    await page.addStyleTag({ content: "* { overflow-anchor: none !important; }" });
    for (const id of ["clarte", "jardin", "cocon"]) {
      const vignette = page.locator("label.palette-option", { has: page.locator(`input[value="${id}"]`) });
      await vignette.evaluate((el) => el.scrollIntoView({ block: "center" }));
      serveur.polices = porte();
      serveur.policesRetenues = 0;
      const depart = await vignette.evaluate((el) => {
        // Place de la vignette dans chaque image AFFICHÉE : l'observateur la donne telle que cette image la dessine.
        // Une mesure prise entre deux images verrait la police arrivée AVANT que la page soit recalée, ce que
        // personne ne voit à l'écran.
        const haut = el.getBoundingClientRect().top;
        const suivi = { ecart: 0, defile: 0, y: scrollY, images: 0, actif: true };
        const image = () => {
          new IntersectionObserver(([vu], observateur) => {
            observateur.disconnect();
            suivi.images++;
            suivi.ecart = Math.max(suivi.ecart, Math.abs(vu.boundingClientRect.top - haut));
            suivi.defile = Math.max(suivi.defile, Math.abs(scrollY - suivi.y));
          }).observe(el);
          if (suivi.actif) requestAnimationFrame(image);
        };
        requestAnimationFrame(image);
        globalThis.__suivi = suivi;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await page.mouse.click(depart.x, depart.y);
      await attendre(() => page.evaluate(() => document.documentElement.dataset.palette ?? "cocon"), id);
      await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
      const auChangement = await page.evaluate(() => ({ ...globalThis.__suivi }));
      serveur.polices.ouvrir();
      serveur.polices = null;
      await page.evaluate(async () => { await document.fonts.ready; await new Promise((r) => { setTimeout(r, 300); }); await document.fonts.ready; });
      const suivi = await page.evaluate(() => { globalThis.__suivi.actif = false; return { ...globalThis.__suivi }; });
      assert.ok(suivi.images > auChangement.images && auChangement.images > 0, `${id} : aucune image relevée`);
      assert.ok(auChangement.ecart <= 2, `${id}, au changement : ${auChangement.ecart} px`);
      assert.ok(suivi.ecart <= 2, `${id}, à l'arrivée de la police : ${suivi.ecart} px`);
      ok(`${nom}, ${id} : écart ${suivi.ecart.toFixed(1)} px (page compensée de ${Math.round(suivi.defile)} px, ${serveur.policesRetenues} police(s) arrivée(s) après coup)`);
    }
    await fermer();
  }
});

/* ===== 8. Fenêtre étroite, texte à 200 %, droite à gauche ===== */
section("8. Fenêtre étroite, texte à 200 %, droite à gauche", async () => {
  /** Tout élément de la page qui sort de son cadre (carte, partie ou page). */
  const debordements = (page) => page.evaluate(() => {
    const CADRES = ".relay-phone, .relay-new, .repli, .free-block, .palette-option, .reglages-corps, summary, .settings";
    return [...document.querySelectorAll(".settings *")].filter((el) => !el.closest(".visually-hidden, .palette-thumb, svg") && el.checkVisibility())
      .flatMap((el) => {
        const cadre = el.parentElement.closest(CADRES).getBoundingClientRect();
        const r = el.getBoundingClientRect();
        // Texte coupé DANS son élément. Pas un champ de saisie : un nom plus long que lui y défile avec le curseur, et
        // se lit en entier dans la tête de la fiche ; que le champ lui-même sorte de son cadre reste un défaut.
        const coupe = el.tagName !== "INPUT" && el.scrollWidth - el.clientWidth > 1 && getComputedStyle(el).overflowX !== "visible";
        const trop = Math.max(cadre.left - r.left, r.right - cadre.right, coupe ? el.scrollWidth - el.clientWidth : 0);
        return trop > 1 ? [`${el.tagName.toLowerCase()}.${el.className} (${Math.round(trop)} px) « ${el.textContent.slice(0, 40)} »`] : [];
      });
  });
  {
    const st = etat();
    st.telegram.bot = bot();
    st.relais.sms_ready = true;
    Object.assign(st.relais.phones[1], { label: "Grand-père de Léa et de Hugo", verified: false, carrier: "orange", free: null, free_ready: false, sms_route: "twilio",
      callmebot: { stored_at: iso(-JOUR), last_ok_at: null, auth_failed_at: iso(-MIN) } });
    st.appareils = [appareil(), appareil({ id: "sub-2", label: "iPhone · Console installée", endpoint_hash: "autre" })];
    for (const [nom, viewport, sens] of [
      ["320 px", { width: 320, height: 800 }, "ltr"],
      ["390 px, texte à 200 %", { width: 195, height: 422 }, "ltr"],
      ["1280 px, texte à 200 %", { width: 640, height: 400 }, "ltr"],
      ["390 px, droite à gauche", TELEPHONE, "rtl"],
      ["1280 px, droite à gauche", ORDINATEUR, "rtl"],
    ]) {
      const { page, fermer } = await ouvrir(st, { viewport });
      await page.evaluate((d) => { document.documentElement.dir = d; }, sens);
      await page.getByTestId("relay-limits").waitFor({ state: "attached" });
      assert.deepEqual(await debordements(page), [], `${nom}, parties fermées`);
      await page.evaluate(() => document.fonts.ready);
      for (const id of PARTIES) {
        for (const quel of id === "sos" ? ["Parent 1", st.relais.phones[1].label] : [null]) {
          await ouvrirReglages(page, id, { numero: quel });
          if (quel === "Parent 1") await carte(page, quel).getByTestId("free-replace").click();
          if (id === "telegram") await page.getByTestId("tg-token-replace").click();
          await partie(page, id).evaluate((d) => { d.querySelectorAll(".free-help").forEach((aide) => { aide.open = true; }); });
          assert.deepEqual(await debordements(page), [], `${nom}, ${id}${quel ? `, ${quel}` : ""}`);
        }
      }
      ok(`${nom} : rien ne déborde, page fermée puis chaque partie ouverte, aides comprises`);
      await fermer();
    }
  }
});

/* ===== 9. Longueur sur un téléphone ===== */
section("9. Longueur sur un téléphone", async () => {
  const ECRAN = TELEPHONE.height;
  const st = etat();
  const { page, serveur, fermer } = await ouvrir(st, { viewport: TELEPHONE, tactile: true });
  const dit = (px) => `${Math.round(px)} px, ${(px / ECRAN).toFixed(1).replace(".", ",")} écran(s)`;
  const pret = async () => {
    await attendre(async () => (await moyens(page)).length > 0 && (await page.locator('.settings [aria-busy="true"]').count()) === 0, true);
    await page.getByTestId("mfa-block").locator(".badge").waitFor({ state: "attached" });
    await page.evaluate(() => document.fonts.ready);
  };
  await pret();
  const fermee = await page.evaluate(() => document.documentElement.scrollHeight);
  assert.ok(fermee <= 2 * ECRAN, `page fermée : ${dit(fermee)}`);
  ok(`page fermée : ${dit(fermee)} (deux au plus)`);
  const mesurer = async (id, quoi) => {
    if (!(await ouvertes(page)).includes(id)) await tete(page, id).tap();
    await attendre(() => ouvertes(page), [id]);
    await images(page);
    const px = (await partie(page, id).boundingBox()).height;
    assert.ok(px <= 3 * ECRAN, `${quoi} : ${dit(px)}`);
    ok(`${quoi} : ${dit(px)} (trois au plus)`);
  };
  for (const [id, quoi] of [["notifications", "Alertes et notifications"], ["sos", "Être prévenu d'un SOS, deux numéros"], ["telegram", "Telegram non relié, aide ouverte"],
    ["apparence", "Apparence"], ["compte", "Mon compte et sécurité"], ["a-propos", "À propos"]]) await mesurer(id, quoi);
  await mesurer("sos", "Être prévenu d'un SOS");
  await enTeteNumero(page, "Parent 1").tap();
  await attendre(() => deplies(page), ["Parent 1"]);
  await mesurer("sos", "Être prévenu d'un SOS, un numéro déplié");
  // Le cas le plus long : clé Free à saisir et code à recevoir, le tout avec WhatsApp gratuit actif.
  Object.assign(serveur.st.relais.phones[0], { verified: false, free: null, sms_ready: false, sms_route: null, callmebot: { stored_at: iso(-JOUR), last_ok_at: null, auth_failed_at: iso(-MIN) } });
  await recharger(page);
  await pret();
  await attendre(() => deplies(page), ["Parent 1"]);
  await mesurer("sos", "Être prévenu d'un SOS, numéro à finir de régler");
  await fermer();
});

/* ===== 10. Captures ===== */
section("10. Captures", async () => {
  for (const viewport of [TELEPHONE, ORDINATEUR]) {
    const taille = `${viewport.width}x${viewport.height}`;
    const st = etat();
    const { page, serveur, fermer } = await ouvrir(st, { viewport, echelle: 2 });
    let prises = 0;
    const prendre = async (nom) => {
      await page.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); return document.fonts.ready; });
      await page.screenshot({ path: join(captures, `reglages-${taille}-${String(++prises).padStart(2, "0")}-${nom}.png`), fullPage: true });
    };
    await attendre(() => moyens(page), [NOTIF, FREE_2, WA_NON, TG_NON]);
    await attendre(() => lignes(page, "compte"), ["Double authentification : activée"]);
    await prendre("page-fermee");
    /** Recharge la page avec cette seule partie ouverte (aucune : null). */
    const seule = async (id) => {
      await page.evaluate((o) => sessionStorage.setItem("cp.settings.open", o), id ?? "");
      await recharger(page);
      await page.locator('[data-testid="sos-relay-settings"][aria-busy="false"]').waitFor({ state: "attached" });
      await page.getByTestId("mfa-block").locator(".badge").waitFor({ state: "attached" });
    };
    await seule("notifications"); await prendre("alertes-et-notifications");
    await seule("sos"); await prendre("sos");
    await enTeteNumero(page, "Parent 1").click(); await prendre("sos-un-numero-deplie");
    await seule("telegram"); await prendre("telegram-non-relie");
    await seule("apparence"); await prendre("apparence");
    await seule("compte"); await prendre("compte-et-securite");
    await seule("a-propos"); await prendre("a-propos");
    serveur.st.telegram.bot = bot(); serveur.st.telegram.link = liaison(); serveur.st.telegram.linked_adults = 1;
    await seule("telegram"); await page.getByTestId("tg-linked").waitFor(); await prendre("telegram-relie");
    serveur.st.telegram.link.blocked_at = iso(-MIN);
    serveur.st.relais.phones[0].free.auth_failed_at = iso(-MIN);
    serveur.st.relais.phones[1].verified = false;
    await seule(null); await prendre("alertes-page-fermee");
    await seule("sos"); await prendre("alertes-sos");
    await fermer();
    ok(`${taille} : ${prises} captures (page fermée, chaque partie ouverte, un numéro déplié, Telegram relié, alertes)`);
  }
});

const voulues = process.argv.slice(2);
try {
  for (const { titre, essai } of sections.filter((x) => !voulues.length || voulues.includes(x.titre.split(".")[0]))) {
    const depart = Date.now();
    console.log(titre);
    await essai();
    console.log(`  (${Math.round((Date.now() - depart) / 1000)} s)`);
  }
  console.log(`\n${reussis} contrôles réussis.`);
} catch (e) {
  console.error(`\n  ✗ ${e.stack ?? e}`);
  await constater(captures);
  process.exitCode = 1;
} finally {
  await browser.close();
  await new Promise((r) => { server.httpServer.close(r); });
  rmSync(outDir, { recursive: true, force: true });
}
process.exit();
