#!/usr/bin/env node
/* =============================================================================
   LOT 14 — Essai FONCTIONNEL des alertes de la console, avec un service worker
   RÉEL (le sw.js du build) dans Chromium :       npm run e2e:alerts

   1. Service worker réel : enregistrement, puis un push RÉEL lui est remis par
      le protocole DevTools (ServiceWorker.deliverPushMessage) → il affiche une
      vraie notification (« SOS de Léa », notification d'essai) ; son texte ne
      contient ni position ni détail ; le clic ramène la console sur la bonne page.
   2. Réglages : abonnement de cet appareil, notification d'essai, liste et
      retrait ; serveur non configuré → bouton absent, message honnête ; iPhone
      hors écran d'accueil → explication d'installation ; préférences par type ;
      cycle de vie : adresse expirée (« gone ») remplacée une fois, sans boucle,
      confirmation de déconnexion, navigateur partagé, rappel après connexion.
   3. Cloche, page « Alertes » (lu / non lu, filtres), bandeau SOS persistant sur
      toutes les pages, titre de l'onglet, marquage « vu » (geste abouti, après
      2 s d'affichage), état de « Aide en route » chez l'enfant.

   LIMITE (expliquée dans docs/17) : Chromium sans interface refuse
   pushManager.subscribe (« Registration failed - permission denied » : aucun
   service de push n'y est branché). L'abonnement du NAVIGATEUR est donc simulé
   (objet PushSubscription factice) ; tout le reste est réel. Le trajet complet
   navigateur ↔ service de push se vérifie à la main (docs/17, recette).

   Réseau : Supabase est servi par des fixtures (e2e/fixtures.mjs) ; rien ne sort.
   ============================================================================= */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { TABLES, RPC, USER } from "./fixtures.mjs";
import { ouvrirReglages } from "./lib/reglages.mjs";
import { fuseauDeMidi } from "./lib/fuseau.mjs";

/** Un seul fuseau pour tout le parcours. */
const FUSEAU = fuseauDeMidi();

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE_URL = "https://demo-cocon.supabase.co";
const STORAGE_KEY = "sb-demo-cocon-auth-token";
const VAPID = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
const FAM = TABLES.families[0].id;
const CHILD = TABLES.children[0].id;
const DEV = TABLES.devices[0].id;
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();

const outDir = mkdtempSync(join(tmpdir(), "cocon-alerts-"));
process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
console.log("→ build (dossier temporaire)…");
await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: "warn", build: { outDir }, preview: { port: 4183, strictPort: false, open: false } });
const base = server.resolvedUrls.local[0];
const executablePath = process.env.PW_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
// Chromium COMPLET : la version allégée que Playwright lance par défaut n'affiche pas les
// notifications d'un service worker (section 1).
const browser = await chromium.launch({ executablePath, channel: executablePath ? undefined : "chromium", args: ["--lang=fr-FR"] });

let passed = 0;
const ok = (msg) => { passed++; console.log(`  ✓ ${msg}`); };

function session() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  // LOT 15 : la console lit le niveau d'assurance du jeton dès le démarrage
  // (double authentification) ; le client Supabase valide alors son format —
  // signature en base64url (« signature ») et claims aal / amr.
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aud: "authenticated", exp, email: USER.email, aal: "aal1", amr: [{ method: "password", timestamp: exp - 60 }] })}.c2lnbmF0dXJl`;
  return { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "refresh-factice", user: USER };
}

/** État simulé du serveur pour un scénario (RPC et tables du LOT 14). */
function serverState(over = {}) {
  return {
    capabilities: { push_ready: true, vapid_public_key: VAPID, email_available: false },
    subscriptions: [],          // lignes renvoyées par push_subscriptions_list (owner: "other" = autre parent)
    seq: 0,                     // identifiants des abonnements créés
    goneAlways: false,          // le service de push refuse toute adresse (404 / 410)
    legacyServer: false,        // serveur antérieur : « disabled » au lieu de « gone »
    listeLente: 0,              // délai (ms) de la liste des appareils : réseau lent
    testGone: null,             // essai → 410 : "renew" (une fois), "dead" (puis toute adresse refusée)
    unsubscribeFails: false,    // push_unsubscribe en échec (hors ligne, serveur en panne)
    alerts: [],
    reads: new Set(),
    sos: [],
    prefs: [],
    calls: [],                  // journal des RPC / écritures reçues
    ...over,
  };
}

async function sha256Hex(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Buffer.from(d).toString("hex");
}

async function mockNetwork(context, state) {
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === new URL(base).origin) return route.continue();
    if (url.origin !== SUPABASE_URL) return route.abort();
    const json = (body, status = 200) => route.fulfill({
      status, contentType: "application/json", body: JSON.stringify(body),
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" },
    });
    if (req.method() === "OPTIONS") return json({}, 200);
    const path = url.pathname;
    const body = () => { try { return JSON.parse(req.postData() || "{}"); } catch { return {}; } };
    // LOT 15 : garder « proposition de double authentification déjà vue »
    // (fixtures.USER), sinon la console l'affiche avant tout écran.
    if (path.startsWith("/auth/v1/user")) return json({ ...USER, user_metadata: { mfa_offer_seen_at: USER.user_metadata?.mfa_offer_seen_at } });
    if (path.startsWith("/auth/v1/token")) return json(session());
    if (path.startsWith("/auth/v1/logout")) return json({}, 204);
    if (path.startsWith("/rest/v1/rpc/")) {
      const fn = path.split("/").pop();
      const args = body();
      state.calls.push({ fn, args });
      switch (fn) {
        case "alerts_capabilities": return json(state.capabilities);
        case "alerts_unread_count": return json(state.alerts.filter((a) => !state.reads.has(a.id)).length);
        case "alerts_mark_read": args.p_ids.forEach((id) => state.reads.add(id)); return json(args.p_ids.length);
        case "alerts_mark_all_read": state.alerts.forEach((a) => state.reads.add(a.id)); return json(state.alerts.length);
        case "push_subscriptions_list":
          if (state.listeLente) await new Promise((r) => setTimeout(r, state.listeLente));
          return json(state.subscriptions.filter((s) => s.owner !== "other").map(({ owner: _o, ...s }) => s));
        case "push_subscribe": {
          const hash = await sha256Hex(args.p_endpoint);
          let row = state.subscriptions.find((s) => s.endpoint_hash === hash);
          // Navigateur partagé : l'adresse appartient à un AUTRE parent (en rafraîchissement,
          // avant tout autre contrôle ; sinon après celui de l'adresse morte, comme 0042).
          if (row?.owner === "other" && (args.p_refresh_only || !row.disabled_at)) {
            return json({ error: args.p_refresh_only ? "other_owner" : "endpoint_in_use" });
          }
          // Adresse désactivée par le service de push (404 / 410). Serveur à jour : {"error":"gone"},
          // rafraîchissement compris. Serveur antérieur : rafraîchissement « disabled », et un
          // abonnement explicite réactivait l'adresse morte.
          // goneAlways : toute adresse est déclarée morte (essai « jamais de boucle »).
          if (row?.disabled_at || (state.goneAlways && (row || !args.p_refresh_only))) {
            if (!state.legacyServer || !row) return json({ error: "gone" });
            if (args.p_refresh_only) return json({ id: row.id, disabled: true });
            row.disabled_at = null;
            return json({ id: row.id });
          }
          if (args.p_refresh_only) return json(row ? { id: row.id } : { error: "not_found" });
          if (!row) {
            row = { id: `sub-${++state.seq}`, label: args.p_label, created_at: iso(0), last_success_at: null, last_failure_at: null, last_error: null, disabled_at: null, endpoint_hash: hash };
            state.subscriptions.push(row);
          }
          return json({ id: row.id });
        }
        case "push_unsubscribe": {
          if (state.unsubscribeFails) return json({ message: "service indisponible" }, 503);
          // Comme le serveur : seulement les abonnements du compte connecté ; vrai si retiré.
          const hash = args.p_endpoint ? await sha256Hex(args.p_endpoint) : null;
          const mine = (s) => s.owner !== "other" && (s.id === args.p_id || s.endpoint_hash === hash);
          const removed = state.subscriptions.some(mine);
          state.subscriptions = state.subscriptions.filter((s) => !mine(s));
          return json(removed);
        }
        case "push_send_test": {
          const row = state.subscriptions.find((s) => s.id === args.p_subscription && !s.disabled_at && s.owner !== "other");
          if (!row) return json({ error: "subscription_not_found" });
          state.testSub = row.id;
          return json({ id: "test-1" });
        }
        case "push_test_status": {
          // Le service de push répond 410 à l'essai : abonnement désactivé (comme app.push_collect).
          if (state.testGone) {
            const row = state.subscriptions.find((s) => s.id === state.testSub);
            if (row) Object.assign(row, { disabled_at: iso(0), last_failure_at: iso(0), last_error: "subscription_gone" });
            if (state.testGone === "dead") state.goneAlways = true;
            state.testGone = null;
            return json({ status: "gone", error: "subscription_gone", attempts: 1 });
          }
          return json({ status: "sent", error: null, attempts: 1 });
        }
        case "sos_mark_seen": {
          const s = state.sos.find((x) => x.id === args.p_sos);
          if (s) s.seen_at = iso(0);
          return json({ seen_at: s?.seen_at ?? null });
        }
        default: return json(RPC[fn] ? RPC[fn]() : null);
      }
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.slice("/rest/v1/".length);
      if (req.method() !== "GET" && req.method() !== "HEAD") {
        state.calls.push({ table, method: req.method(), body: body() });
        if (table === "alert_preferences") {
          const b = body();
          const reponse = await state.enregistrer?.(b);
          if (reponse) return json({ message: "simulé" }, reponse);
          state.prefs = [...state.prefs.filter((p) => p.alert_type !== b.alert_type), b];
        }
        return json([], 201);
      }
      let rows = TABLES[table] ?? [];
      if (table === "parent_alerts") rows = state.alerts.map((a) => ({ ...a, parent_alert_reads: state.reads.has(a.id) ? [{ read_at: iso(0) }] : [] }));
      if (table === "sos_events") {
        const statuses = url.searchParams.get("status");
        rows = [...state.sos, ...rows];
        if (statuses?.startsWith("in.")) rows = rows.filter((r) => statuses.includes(r.status));
        for (const borne of url.searchParams.getAll("id")) {
          if (borne.startsWith("gte.")) rows = rows.filter((r) => r.id >= borne.slice(4));
          if (borne.startsWith("lte.")) rows = rows.filter((r) => r.id <= borne.slice(4));
        }
      }
      if (table === "alert_preferences") rows = state.prefs;
      for (const [k, v] of url.searchParams) {
        if (v.startsWith("eq.") && !["select", "order", "limit"].includes(k)) rows = rows.filter((r) => r[k] === undefined || String(r[k]) === v.slice(3));
      }
      const range = `${rows.length ? `0-${rows.length - 1}` : "*"}/${rows.length}`;
      if (req.method() === "HEAD") {
        return route.fulfill({ status: 200, headers: { "content-range": range, "access-control-allow-origin": "*", "access-control-expose-headers": "Content-Range" }, body: "" });
      }
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows[0] ? json(rows[0]) : json({ code: "PGRST116", message: "0 rows" }, 406);
      return json(rows);
    }
    return json({});
  });
  await context.routeWebSocket(/\/realtime\/v1\//, () => {});
}

/** Abonnement push SIMULÉ du navigateur (Chromium sans interface n'a pas de service de push). */
const FAKE_PUSH = `(() => {
  let sub = null;
  const key = (n) => new Uint8Array(n).fill(7).buffer;
  let counter = 0;
  const make = (options) => ({
    endpoint: "https://fcm.googleapis.com/fcm/send/abonnement-factice-e2e" + (counter++ ? "-" + counter : ""),
    options: { applicationServerKey: options.applicationServerKey.buffer ?? options.applicationServerKey, userVisibleOnly: true },
    getKey: (name) => key(name === "p256dh" ? 65 : 16),
    unsubscribe: async () => { sub = null; return true; },
    toJSON: () => ({}),
  });
  PushManager.prototype.subscribe = async function (options) { sub = make(options); return sub; };
  PushManager.prototype.getSubscription = async function () { return sub; };
  // Abonnement déjà présent au démarrage (clé VAPID donnée), pour les essais de synchronisation.
  const seed = globalThis.__cpSeedKey;
  if (seed) {
    const b = Uint8Array.from(atob(seed.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    sub = make({ applicationServerKey: b });
  }
})();`;

/** Verrous Web Locks demandés par la page (noms), pour vérifier la sérialisation entre onglets. */
const LOCK_LOG = `(() => {
  globalThis.__cpLocks = [];
  if (typeof LockManager === "undefined") return;
  const request = LockManager.prototype.request;
  LockManager.prototype.request = function (name, ...rest) { globalThis.__cpLocks.push(name); return request.call(this, name, ...rest); };
})();`;

async function openConsole(state, { view = "settings", contextOptions = {}, fakePush = true, grant = true, seedKey = null, storage = {} } = {}) {
  const context = await browser.newContext({ locale: "fr-FR", timezoneId: FUSEAU, reducedMotion: "reduce", viewport: { width: 1280, height: 900 }, ...contextOptions });
  if (grant) await context.grantPermissions(["notifications"], { origin: new URL(base).origin });
  await mockNetwork(context, state);
  await context.addInitScript(([k, s, v, extra]) => {
    localStorage.setItem(k, s); localStorage.setItem("cp.view", v);
    for (const [key, value] of Object.entries(extra)) localStorage.setItem(key, value);
  }, [STORAGE_KEY, JSON.stringify(session()), view, storage]);
  await context.addInitScript(LOCK_LOG);
  if (seedKey) await context.addInitScript((k) => { globalThis.__cpSeedKey = k; }, seedKey);
  if (fakePush) await context.addInitScript(FAKE_PUSH);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base);
  await page.waitForSelector("main h1");
  await page.waitForLoadState("networkidle").catch(() => {});
  if (view === "settings") await ouvrirReglages(page, "notifications");
  return { context, page, errors };
}

// Adresses successives données par l'abonnement simulé du navigateur.
const E1 = "https://fcm.googleapis.com/fcm/send/abonnement-factice-e2e";
const E2 = `${E1}-2`;
/** Bouton d'activation — nom EXACT : « Ne plus recevoir les alertes sur cet appareil » le contient aussi. */
const ENABLE = { name: "Recevoir les alertes sur cet appareil", exact: true };
/** Adresse de l'abonnement du NAVIGATEUR (simulé), null s'il n'y en a pas. */
const browserEndpoint = (page) => page.evaluate(async () =>
  (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.endpoint ?? null);
/** Attend (≤ ms) qu'une condition sur l'état simulé devienne vraie ; renvoie son état final. */
async function until(page, cond, ms = 5000) {
  for (let i = 0; i < ms / 100 && !(await cond()); i++) await page.waitForTimeout(100);
  return await cond();
}
/** Adresses enregistrées par un abonnement EXPLICITE (hors rafraîchissement), dans l'ordre. */
const subscribes = (state) => state.calls.filter((c) => c.fn === "push_subscribe" && !c.args.p_refresh_only).map((c) => c.args.p_endpoint);
/** Abonnement de cette adresse désactivé par le service de push (404 / 410). */
const deadRow = async (endpoint, over = {}) => ({
  id: "sub-dead", label: "Mac · Chrome", created_at: iso(20 * 86_400_000), last_success_at: null,
  last_failure_at: iso(3_600_000), last_error: "subscription_gone", disabled_at: iso(3_600_000),
  endpoint_hash: await sha256Hex(endpoint), ...over,
});

const alert = (id, type, over = {}) => ({
  id, family_id: FAM, child_id: CHILD, device_id: DEV, type, severity: type === "sos" ? "critical" : "info",
  source_table: null, source_id: null, detail: {}, repeat_count: 1,
  occurred_at: iso(5 * 60_000), last_occurred_at: iso(5 * 60_000), created_at: iso(5 * 60_000),
  push_state: "sent", push_skip_reason: null, push_targets: 2, push_sent: 2, first_notified_at: iso(5 * 60_000), ...over,
});

const attendreLecture = (page) => page.waitForResponse(
  r => r.request().method() === "POST" && new URL(r.url()).pathname === "/rest/v1/rpc/alerts_mark_read",
  { timeout: 8000 },
);

try {
  // ===========================================================================
  // 1 — Service worker RÉEL : push réel → notification réelle → clic
  // ===========================================================================
  console.log("1. Service worker réel");
  {
    const state = serverState({ alerts: [alert("a-sos", "sos"), alert("a-wb", "wellbeing")] });
    const { context, page, errors } = await openConsole(state, { view: "overview", fakePush: false });
    const reg = await page.evaluate(async () => {
      const r = await navigator.serviceWorker.ready;
      return { scope: r.scope, script: r.active?.scriptURL ?? null, state: r.active?.state ?? null };
    });
    assert.equal(reg.script, new URL("sw.js", base).href);
    assert.equal(reg.scope, base);
    ok("le service worker du build (sw.js) est enregistré sur la portée de la console");

    const cdp = await context.newCDPSession(page);
    const registrations = [];
    cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => registrations.push(...e.registrations));
    await cdp.send("ServiceWorker.enable");
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null || true);
    for (let i = 0; i < 50 && registrations.length === 0; i++) await page.waitForTimeout(100);
    const registrationId = registrations.find((r) => r.scopeURL === base)?.registrationId;
    assert.ok(registrationId, "identifiant d'enregistrement du service worker");
    const origin = new URL(base).origin;
    const push = (data) => cdp.send("ServiceWorker.deliverPushMessage", { origin, registrationId, data: JSON.stringify(data) });
    const notifications = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications())
      .map((n) => ({ title: n.title, body: n.body, tag: n.tag, data: n.data, requireInteraction: n.requireInteraction })));
    const waitNotifications = async (n) => {
      for (let i = 0; i < 50; i++) { const list = await notifications(); if (list.length >= n) return list; await page.waitForTimeout(100); }
      return notifications();
    };

    await push({ v: 1, kind: "alert", type: "sos", severity: "critical", alert_id: "a-sos", family_id: FAM, child_id: CHILD, child_name: "Léa", ts: 1 });
    let list = await waitNotifications(1);
    assert.equal(list.length, 1);
    assert.equal(list[0].title, "SOS de Léa");
    assert.equal(list[0].body, "Ouvrez l’application parent tout de suite.");
    assert.equal(list[0].requireInteraction, true);
    assert.doesNotMatch(JSON.stringify(list[0]), /latitude|longitude|48\.|École/);
    ok("push réel « sos » → notification « SOS de Léa », sobre, qui reste à l'écran");

    // Une reprise d'envoi de la même alerte remplace la notification (même étiquette).
    await push({ v: 1, kind: "alert", type: "sos", alert_id: "a-sos", family_id: FAM, child_id: CHILD, child_name: "Léa", ts: 2 });
    await page.waitForTimeout(400);
    assert.equal((await notifications()).length, 1);
    ok("reprise d'envoi de la même alerte → une seule notification");

    await push({ v: 1, kind: "alert", type: "wellbeing", alert_id: "a-wb", family_id: FAM, child_id: CHILD, child_name: "Léa", category: "self_harm", ts: 3 });
    list = await waitNotifications(2);
    const wb = list.find((n) => n.tag === "cp-alert-a-wb");
    assert.equal(wb.title, "Léa : alerte de bien-être");
    assert.doesNotMatch(JSON.stringify(wb), /self_harm|Mal-être/);
    ok("push « bien-être » → ni catégorie ni détail dans la notification");

    await push({ v: 1, kind: "test", ts: 4 });
    list = await waitNotifications(3);
    assert.ok(list.some((n) => n.title === "Notification d’essai" && n.body === "Les alertes arrivent bien sur cet appareil."));
    ok("push « test » → notification d'essai");

    // « SOS terminé » du même épisode remplace la notification « SOS ».
    await push({ v: 1, kind: "alert", type: "sos", alert_id: "a-sos2", episode: "11111111-2222-3333-4444-555555555555", child_name: "Léa", ts: 6 });
    await push({ v: 1, kind: "alert", type: "sos_ended", alert_id: "a-end2", episode: "11111111-2222-3333-4444-555555555555", child_name: "Léa", ts: 7 });
    await page.waitForTimeout(500);
    const episode = (await notifications()).filter((n) => n.tag === "cp-sos-11111111-2222-3333-4444-555555555555");
    assert.equal(episode.length, 1);
    assert.equal(episode[0].title, "SOS de Léa terminé");
    await page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications())
      .filter((n) => n.tag.startsWith("cp-sos-")).forEach((n) => n.close()));
    ok("« SOS terminé » remplace la notification « SOS » du même épisode");

    await push({ v: 1, kind: "alert", type: "type_inconnu_du_futur", ts: 5 });
    list = await waitNotifications(4);
    assert.ok(list.some((n) => n.title === "Nouvelle alerte"));
    await cdp.send("ServiceWorker.deliverPushMessage", { origin, registrationId, data: "pas du json" });
    list = await waitNotifications(5);
    assert.equal(list.length, 5);
    ok("type inconnu ou message illisible → notification générique (jamais de push silencieux)");

    // Clic sur la notification SOS : la console ouverte va sur « Sécurité & SOS ».
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker", { timeout: 5000 });
    const lectureSos = attendreLecture(page);
    await worker.evaluate(async () => {
      const n = (await self.registration.getNotifications()).find((x) => x.tag === "cp-alert-a-sos");
      self.dispatchEvent(new NotificationEvent("notificationclick", { notification: n }));
    });
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Urgence SOS", null, { timeout: 5000 });
    assert.equal((await notifications()).some((n) => n.tag === "cp-alert-a-sos"), false);
    ok("clic sur la notification → la console affiche « Sécurité & SOS » et la notification se ferme");
    await page.waitForFunction(() => document.querySelector(".bell-btn .menu-count")?.textContent === "1");
    assert.ok((await lectureSos).ok());
    assert.deepEqual([...state.reads], ["a-sos"]);
    assert.ok((await notifications()).some(n => n.tag === "cp-alert-a-wb"));
    await page.locator(".bell-btn").click();
    await page.locator(".alert-item.unread").getByRole("button", { name: "Marquer comme lue" }).click();
    await page.waitForFunction(async () => !(await (await navigator.serviceWorker.ready).getNotifications())
      .some(n => n.tag === "cp-alert-a-wb"), null, { timeout: 5000 });
    assert.ok((await notifications()).some(n => n.tag === "cp-test"));
    ok("lecture en console → seule la notification du même identifiant disparaît");
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Console fermée puis ouverte PAR la notification : cible lue dans l'adresse.
  {
    const state = serverState({ alerts: [alert("a1", "request")] });
    const context = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 900 } });
    await mockNetwork(context, state);
    await context.addInitScript(([k, s]) => { localStorage.setItem(k, s); localStorage.setItem("cp.view", "overview"); }, [STORAGE_KEY, JSON.stringify(session())]);
    const page = await context.newPage();
    // Au démarrage, la cloche est aussi vide avant le chargement. Vérifier
    // séparément la réponse du serveur et l'affichage du compteur.
    const lecture = attendreLecture(page);
    await page.goto(`${base}?alert=request&alert_id=a1&family=${FAM}&child=${CHILD}`);
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Demandes", null, { timeout: 5000 });
    assert.equal(new URL(page.url()).search, "");
    assert.ok((await lecture).ok());
    await page.waitForFunction(() => document.querySelector(".bell-btn") && !document.querySelector(".bell-btn .menu-count"));
    assert.deepEqual([...state.reads], ["a1"]);
    ok("console ouverte par une notification → bonne page, adresse nettoyée, alerte lue");
    await context.close();
  }

  // Lien court d'un SMS de SOS : rien que le début de l'identifiant. Léa est affichée, le SOS est
  // celui de Hugo : sa page et sa fiche s'ouvrent. SOS effacé depuis : la page SOS quand même.
  for (const [debut, attendu] of [["1a2b3c4d", "hugo"], ["00000000", CHILD]]) {
    const HUGO = "c0a1b2c3-0000-4000-8000-000000000004";
    const enfant = { hugo: HUGO }[attendu] ?? attendu;
    const state = serverState();
    const clos = { family_id: FAM, device_id: DEV, status: "resolved", message: null, acked_by: null, acked_at: null,
      notified_at: iso(90_000), seen_at: null, seen_by: null, ack_shown_at: null, started_at: iso(100_000), ended_at: iso(10_000) };
    state.sos.push({ ...clos, id: "1a2b3c4d-0000-4000-8000-000000000001", child_id: HUGO }, { ...clos, id: "7a000000-0000-4000-8000-000000000002", child_id: CHILD });
    const context = await browser.newContext({ locale: "fr-FR", viewport: { width: 390, height: 844 } });
    await mockNetwork(context, state);
    await context.route("**/rest/v1/children?*", (route) => (route.request().method() !== "GET" ? route.fallback() : route.fulfill({
      status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify([TABLES.children[0], { ...TABLES.children[0], id: HUGO, display_name: "Hugo" }]) })));
    await context.addInitScript(([k, s]) => { localStorage.setItem(k, s); localStorage.setItem("cp.view", "overview"); }, [STORAGE_KEY, JSON.stringify(session())]);
    const page = await context.newPage();
    await page.goto(`${base}?alert=sos&sos=${debut}`);
    await page.locator("#sos-history").waitFor({ timeout: 5000 });
    await page.waitForFunction((id) => document.querySelector("#child-picker")?.value === id, enfant, { timeout: 5000 });
    if (attendu === "hugo") await page.locator('#sos-history button[aria-expanded="true"]').waitFor({ timeout: 5000 });
    else assert.equal(await page.locator('#sos-history button[aria-expanded="true"]').count(), 0);
    assert.equal(new URL(page.url()).search, "");
    ok(attendu === "hugo" ? "lien court d'un SMS → page SOS du bon enfant, fiche ouverte, adresse nettoyée" : "lien court d'un SOS effacé → page SOS quand même");
    await context.close();
  }

  // ===========================================================================
  // 2 — Réglages : abonnement, essai, liste, retrait, états honnêtes
  // ===========================================================================
  console.log("2. Réglages « Alertes et notifications »");
  {
    const state = serverState();
    const { context, page, errors } = await openConsole(state);
    const enable = page.getByRole("button", ENABLE);
    await enable.waitFor();
    assert.equal(await page.getByText("Aucun appareil abonné pour l’instant.").count(), 1);
    await enable.click();
    await page.getByText("Cet appareil reçoit les alertes.").waitFor();
    const call = state.calls.find((c) => c.fn === "push_subscribe");
    assert.equal(call.args.p_endpoint, "https://fcm.googleapis.com/fcm/send/abonnement-factice-e2e");
    assert.match(call.args.p_p256dh, /^[A-Za-z0-9_-]{87}$/);
    assert.match(call.args.p_auth, /^[A-Za-z0-9_-]{22}$/);
    assert.match(call.args.p_label, / · /);
    ok("« Recevoir les alertes sur cet appareil » → abonnement enregistré (adresse, clés, nom de l'appareil)");
    assert.ok((await page.evaluate(() => globalThis.__cpLocks)).includes("cp-push-subscription"));
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("cp.push.owner")).user), USER.id);
    ok("abonnement : verrou partagé entre onglets (Web Locks), propriétaire noté sur cet appareil");
    const row = page.locator(".device-list li");
    await row.first().waitFor();
    assert.equal(await row.count(), 1);
    assert.equal(await row.getByText("Cet appareil", { exact: true }).count(), 1);
    ok("l'appareil apparaît dans la liste, marqué « Cet appareil »");

    await page.getByRole("button", { name: "Envoyer une notification d’essai" }).click();
    await page.getByText("Notification d’essai envoyée.", { exact: false }).waitFor({ timeout: 8000 });
    assert.ok(state.calls.some((c) => c.fn === "push_send_test" && c.args.p_subscription === "sub-1"));
    ok("« Envoyer une notification d'essai » → demande partie, état réel affiché");

    // Préférences par type : SOS verrouillé, un type coupé est enregistré.
    const sos = page.getByRole("checkbox", { name: /^SOS/ });
    assert.equal(await sos.isChecked(), true);
    assert.equal(await sos.isDisabled(), true);
    const app = page.getByRole("checkbox", { name: /^Nouvelle application/ });
    await app.uncheck();
    await page.waitForTimeout(300);
    const pref = state.calls.find((c) => c.table === "alert_preferences");
    assert.deepEqual({ t: pref.body.alert_type, p: pref.body.push_enabled, u: pref.body.user_id }, { t: "new_app", p: false, u: USER.id });
    ok("préférences : le SOS ne se coupe pas ; « Nouvelle application » coupée est enregistrée");
    {
      // Deux appuis rapides, réponse lente : la case suit le parent, le serveur garde le dernier choix.
      const enCours = [];
      state.enregistrer = () => new Promise((suite) => { enCours.push(suite); });
      const attendre = async (n) => { for (let i = 0; i < 50 && enCours.length < n; i++) await page.waitForTimeout(50); assert.equal(enCours.length, n); };
      await app.check();
      await attendre(1);
      await app.uncheck();
      await page.waitForTimeout(200);
      assert.equal(enCours.length, 1, "le second enregistrement attend la fin du premier");
      enCours[0]();
      await attendre(2);
      assert.equal(await app.isChecked(), false, "la fin du premier enregistrement ne fait pas sauter la case");
      enCours[1](500);
      await page.getByTestId("reglages-notifications").locator("p.msg.error").waitFor();
      assert.equal(await app.isChecked(), true, "échec du second : retour au dernier choix enregistré, le premier");
      state.enregistrer = undefined;
      await app.uncheck();
      await page.waitForTimeout(300);
      assert.equal(state.prefs.find((p) => p.alert_type === "new_app").push_enabled, false);
      ok("préférences : deux appuis pendant un enregistrement → jamais de case qui saute, le dernier choix gagne");
    }
    // LOT 32 : le serveur ne sait pas l'envoyer → la rubrique n'existe pas (ni titre, ni phrase, ni case).
    assert.equal(await page.getByTestId("reglages-notifications").getByText(/e-mail/i).count(), 0);
    assert.equal(await page.getByRole("checkbox", { name: /e-mail/i }).count(), 0);
    ok("e-mail du SOS : rien n'est montré tant que le serveur ne sait pas l'envoyer");

    await page.getByRole("button", { name: /^Retirer l’appareil/ }).click();
    await enable.waitFor();
    assert.equal(state.subscriptions.length, 0);
    assert.ok(state.calls.some((c) => c.fn === "push_unsubscribe"));
    ok("« Retirer » → abonnement supprimé, le bouton d'activation revient");
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    const state = serverState({ capabilities: { push_ready: false, vapid_public_key: null, email_available: false } });
    const { context, page } = await openConsole(state);
    await page.getByText("Les notifications ne sont pas encore activées sur le serveur.", { exact: false }).waitFor();
    assert.equal(await page.getByRole("button", ENABLE).count(), 0);
    ok("serveur non configuré → message honnête, pas de bouton d'activation");
    await context.close();
  }
  {
    const state = serverState({ capabilities: { push_ready: true, vapid_public_key: VAPID, email_available: true } });
    const { context, page } = await openConsole(state);
    const mail = page.getByRole("checkbox", { name: "Recevoir aussi un e-mail quand un enfant déclenche un SOS" });
    await mail.check();
    await page.waitForTimeout(300);
    const pref = state.calls.find((c) => c.table === "alert_preferences");
    assert.deepEqual({ t: pref.body.alert_type, p: pref.body.push_enabled, e: pref.body.email_enabled }, { t: "sos", p: true, e: true });
    ok("fournisseur d'e-mail configuré → la case apparaît et s'enregistre (SOS seulement)");
    await context.close();
  }
  {
    const IOS_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
    const { context, page } = await openConsole(serverState(), { contextOptions: { userAgent: IOS_UA, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } });
    await page.getByText("Sur iPhone ou iPad, installez d’abord l’application parent").waitFor();
    assert.equal(await page.getByText("Choisissez « Sur l’écran d’accueil »", { exact: false }).count(), 1);
    assert.equal(await page.getByRole("button", ENABLE).count(), 0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `débordement horizontal de ${overflow}px sur iPhone`);
    ok("iPhone dans Safari (pas sur l'écran d'accueil) → explication d'installation, pas de bouton");
    await context.close();
  }
  {
    // Autorisation refusée par le parent dans le navigateur.
    const { context, page } = await openConsole(serverState(), { grant: false });
    await page.addInitScript(() => {});
    await page.evaluate(() => { Notification.requestPermission = async () => "denied"; });
    await page.getByRole("button", ENABLE).click();
    await page.getByText("Les notifications sont bloquées pour l’application parent dans ce navigateur.", { exact: false }).waitFor();
    ok("notifications refusées dans le navigateur → explication, aucun abonnement");
    await context.close();
  }

  {
    // Rotation des clés VAPID : au démarrage, l'abonnement fait avec l'ancienne clé
    // est remplacé sans geste (permission déjà accordée).
    const OLD = "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";
    const oldHash = await sha256Hex("https://fcm.googleapis.com/fcm/send/abonnement-factice-e2e");
    const state = serverState({ subscriptions: [{ id: "sub-old", label: "Ancien", created_at: iso(0), last_success_at: null, last_failure_at: iso(1000), last_error: "rejected", disabled_at: null, endpoint_hash: oldHash }] });
    const { context, page } = await openConsole(state, { seedKey: OLD, view: "overview" });
    for (let i = 0; i < 50 && !state.calls.some((c) => c.fn === "push_subscribe" && !c.args.p_refresh_only); i++) await page.waitForTimeout(100);
    const fns = state.calls.filter((c) => c.fn.startsWith("push_")).map((c) => c.fn + (c.args.p_refresh_only ? ":refresh" : ""));
    assert.deepEqual(fns.slice(0, 3), ["push_subscribe:refresh", "push_unsubscribe", "push_subscribe"]);
    ok("rotation des clés VAPID → réabonnement automatique avec la nouvelle clé");
    await context.close();
  }
  {
    // Appareil retiré depuis un autre appareil : son rafraîchissement ne le recrée pas.
    const state = serverState();
    const { context, page } = await openConsole(state, { seedKey: VAPID });
    await page.getByRole("button", ENABLE).waitFor();
    assert.equal(state.subscriptions.length, 0);
    assert.ok(state.calls.some((c) => c.fn === "push_subscribe" && c.args.p_refresh_only));
    assert.equal(state.calls.some((c) => c.fn === "push_subscribe" && !c.args.p_refresh_only), false);
    ok("appareil retiré depuis un autre appareil → il ne se réabonne pas en silence");
    await context.close();
  }

  // --- Cycle de vie de l'abonnement (revue P7) --------------------------------
  for (const legacyServer of [false, true]) {
    // Adresse de CET appareil désactivée par le service de push (404 / 410) : au
    // démarrage, « gone » (ou ligne « disabled », serveur antérieur) → nouvelle adresse.
    const state = serverState({ legacyServer, subscriptions: [await deadRow(E1)] });
    const { context, page, errors } = await openConsole(state, { seedKey: VAPID });
    await page.getByText("Cet appareil reçoit les alertes.").waitFor();
    assert.deepEqual(subscribes(state), [E2]);
    assert.equal(await browserEndpoint(page), E2);
    assert.deepEqual(state.subscriptions.map((s) => s.endpoint_hash), [await sha256Hex(E2)]);
    await page.locator(".device-list li").first().waitFor();
    assert.equal(await page.locator(".device-list li").count(), 1);
    assert.equal(await page.getByText("Expiré", { exact: false }).count(), 0);
    ok(`adresse expirée (${legacyServer ? "ligne « disabled »" : "réponse « gone »"}) → nouvelle adresse au démarrage, ancienne ligne retirée`);
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    // Le serveur refuse toute adresse : UNE tentative de remplacement par action, jamais de boucle.
    const state = serverState({ goneAlways: true, subscriptions: [await deadRow(E1)] });
    const { context, page } = await openConsole(state, { seedKey: VAPID });
    const enable = page.getByRole("button", ENABLE);
    await until(page, () => subscribes(state).length > 0);
    await page.waitForTimeout(1500);
    assert.deepEqual(subscribes(state), [E2]);
    assert.equal(await browserEndpoint(page), null);
    await enable.waitFor();
    await enable.click();
    await page.getByText("L’abonnement n’a pas pu être créé.", { exact: false }).waitFor();
    await page.waitForTimeout(1000);
    assert.equal(subscribes(state).length, 3, "au clic : un enregistrement puis UN remplacement");
    assert.equal(await browserEndpoint(page), null);
    ok("adresse refusée à chaque fois → une seule tentative de remplacement par action, pas de boucle");
    await context.close();
  }
  {
    // Réglages : la liste montre CET appareil « expiré » (serveur antérieur, permission pas
    // encore accordée) → « Recevoir les alertes » demande une NOUVELLE adresse.
    const state = serverState({ legacyServer: true, subscriptions: [await deadRow(E1)] });
    const { context, page } = await openConsole(state, { seedKey: VAPID, grant: false });
    await page.evaluate(() => { Notification.requestPermission = async () => "granted"; });
    await page.getByText("Expiré : cet appareil ne reçoit plus les alertes").waitFor();
    await page.getByRole("button", ENABLE).click();
    await page.getByText("Cet appareil reçoit les alertes.").waitFor();
    assert.deepEqual(subscribes(state), [E2]);
    assert.deepEqual(state.subscriptions.map((s) => s.endpoint_hash), [await sha256Hex(E2)]);
    ok("cet appareil « expiré » dans la liste → nouvelle adresse, l'adresse morte n'est jamais réactivée");
    await context.close();
  }
  for (const outcome of ["renew", "dead"]) {
    // Essai refusé (410) : remplacement enchaîné, une seule fois, sans renvoyer d'essai.
    const state = serverState();
    const { context, page } = await openConsole(state);
    await page.getByRole("button", ENABLE).click();
    await page.getByText("Cet appareil reçoit les alertes.").waitFor();
    state.testGone = outcome;
    // Réseau lent : l'essai suivant ne doit être proposé qu'une fois la nouvelle adresse connue de la page.
    state.listeLente = 1000;
    await page.getByRole("button", { name: "Envoyer une notification d’essai" }).click();
    if (outcome === "renew") {
      await page.getByText("L’abonnement de cet appareil avait expiré : il vient d’être renouvelé.", { exact: false }).waitFor({ timeout: 8000 });
      assert.deepEqual(subscribes(state), [E1, E2]);
      assert.equal(await browserEndpoint(page), E2);
      await page.getByText("Cet appareil reçoit les alertes.").waitFor();
      assert.equal(state.calls.filter((c) => c.fn === "push_send_test").length, 1);
      await page.getByRole("button", { name: "Envoyer une notification d’essai" }).click();
      await page.getByText("Notification d’essai envoyée.", { exact: false }).waitFor({ timeout: 8000 });
      assert.equal(state.calls.filter((c) => c.fn === "push_send_test").at(-1).args.p_subscription, "sub-2");
      ok("essai refusé (abonnement expiré) → nouvelle adresse aussitôt, l'essai suivant part vers elle");
    } else {
      await page.getByText("son abonnement n’a pas pu être renouvelé", { exact: false }).waitFor({ timeout: 8000 });
      await page.waitForTimeout(800);
      assert.deepEqual(subscribes(state), [E1, E2]);
      assert.equal(await browserEndpoint(page), null);
      await page.getByRole("button", ENABLE).waitFor();
      ok("essai refusé et nouvelle adresse refusée → message honnête, une seule tentative, bouton d'activation");
    }
    await context.close();
  }
  {
    // Déconnexion alors que cet appareil reçoit les alertes de ce compte : confirmation.
    const state = serverState();
    const { context, page, errors } = await openConsole(state);
    await page.getByRole("button", ENABLE).click();
    await page.getByText("Cet appareil reçoit les alertes.").waitFor();
    let message = null;
    page.once("dialog", (d) => { message = d.message(); void d.dismiss(); });
    await page.getByRole("button", { name: "Déconnexion" }).click();
    await until(page, () => message !== null);
    assert.equal(message, "Cet appareil ne recevra plus les alertes, SOS compris. Se déconnecter quand même ?");
    await page.waitForTimeout(400);
    assert.equal(state.calls.some((c) => c.fn === "push_unsubscribe"), false);
    assert.equal(await browserEndpoint(page), E1);
    assert.equal(await page.locator("main h1").count(), 1);
    ok("déconnexion d'un appareil qui reçoit les alertes → confirmation ; « Annuler » ne coupe rien");
    page.once("dialog", (d) => { void d.accept(); });
    await page.getByRole("button", { name: "Déconnexion" }).click();
    await page.locator("#login-email").waitFor();
    assert.equal(state.subscriptions.length, 0);
    assert.equal(await browserEndpoint(page), null);
    ok("confirmation acceptée → abonnement retiré (serveur puis navigateur), session fermée");
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    // Navigateur partagé : l'abonnement est celui d'un AUTRE parent. Ni confirmation, ni
    // désabonnement du navigateur (push_unsubscribe renvoie false), ni réabonnement.
    const state = serverState({ subscriptions: [{ ...(await deadRow(E1)), id: "sub-other", disabled_at: null, owner: "other" }] });
    const { context, page } = await openConsole(state, { seedKey: VAPID, view: "overview" });
    let dialogs = 0;
    page.on("dialog", (d) => { dialogs++; void d.dismiss(); });
    await until(page, () => state.calls.some((c) => c.fn === "push_subscribe"));
    await page.waitForTimeout(800);
    // « Recevoir les alertes » le retirerait à l'autre parent sans le prévenir : pas de rappel.
    assert.equal(await page.locator(".push-hint").count(), 0);
    ok("navigateur partagé (abonnement d'un autre parent) → pas de rappel « ne reçoit pas les alertes »");
    await page.getByRole("button", { name: "Déconnexion" }).click();
    await page.locator("#login-email").waitFor();
    assert.equal(dialogs, 0);
    assert.ok(state.calls.some((c) => c.fn === "push_unsubscribe"));
    assert.equal(await browserEndpoint(page), E1);
    assert.equal(state.subscriptions.length, 1);
    assert.deepEqual(subscribes(state), []);
    ok("navigateur partagé (abonnement d'un autre parent) → déconnexion sans le désabonner");
    await context.close();
  }
  for (const owner of ["autre", "moi"]) {
    // Déconnexion HORS LIGNE (push_unsubscribe en échec) : le propriétaire noté localement
    // décide — un autre compte → le navigateur garde l'abonnement ; ce compte → désabonné.
    const other = owner === "autre";
    const state = serverState(other ? { subscriptions: [{ ...(await deadRow(E1)), id: "sub-other", disabled_at: null, owner: "other" }] } : {});
    const storage = other ? { "cp.push.owner": JSON.stringify({ hash: await sha256Hex(E1), user: "0d1f5b8e-0000-4000-8000-0000000000ff" }) } : {};
    const { context, page } = await openConsole(state, other ? { seedKey: VAPID, view: "overview", storage } : {});
    if (!other) {
      await page.getByRole("button", ENABLE).click();
      await page.getByText("Cet appareil reçoit les alertes.").waitFor();
    } else {
      await until(page, () => state.calls.some((c) => c.fn === "push_subscribe"));
    }
    state.unsubscribeFails = true;
    page.on("dialog", (d) => { void d.accept(); });
    await page.getByRole("button", { name: "Déconnexion" }).click();
    await page.locator("#login-email").waitFor();
    assert.ok(state.calls.some((c) => c.fn === "push_unsubscribe"));
    assert.equal(await browserEndpoint(page), other ? E1 : null);
    ok(other
      ? "déconnexion hors ligne, abonnement noté d'un autre parent → le navigateur le garde"
      : "déconnexion hors ligne, abonnement noté de ce compte → navigateur désabonné quand même");
    await context.close();
  }
  {
    // Après la connexion : notifications autorisées, aucun abonnement de ce compte ici →
    // rappel discret (aucun abonnement automatique), lien vers Réglages.
    const state = serverState();
    const { context, page } = await openConsole(state, { view: "overview" });
    const hint = page.locator(".push-hint");
    await hint.waitFor();
    assert.equal(await hint.innerText(), "Les notifications sont autorisées sur cet appareil, mais il ne reçoit pas les alertes de ce compte. Activer dans Réglages · Plus tard");
    assert.equal(state.calls.some((c) => c.fn === "push_subscribe"), false);
    await hint.getByRole("button", { name: "Activer dans Réglages" }).click();
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Réglages");
    // LOT 32 : le lien ouvre lui-même la bonne partie, à l'écran, et y place le focus.
    await page.getByRole("button", ENABLE).waitFor();
    assert.equal(await page.getByTestId("reglages-notifications").evaluate((d) => d.open), true);
    const tete = await page.locator("#reglages-tete-notifications").evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { focus: document.activeElement === el, visible: r.top >= 0 && r.bottom <= innerHeight };
    });
    assert.deepEqual(tete, { focus: true, visible: true });
    assert.equal(await hint.count(), 0);
    await page.locator(".nav-item", { hasText: "Accueil" }).first().click();
    await page.waitForTimeout(300);
    assert.equal(await hint.count(), 0);
    ok("notifications autorisées sans abonnement de ce compte → rappel discret vers Réglages, sans abonnement automatique");
    await context.close();
  }
  {
    // « Plus tard » : rappel masqué et mémorisé pour ce compte (30 jours), même après rechargement.
    const state = serverState();
    const { context, page } = await openConsole(state, { view: "overview" });
    const hint = page.locator(".push-hint");
    await hint.waitFor();
    await hint.getByRole("button", { name: "Plus tard" }).click();
    assert.equal(await hint.count(), 0);
    const at = await page.evaluate((u) => Number(localStorage.getItem(`cp.pushHint.later.${u}`)), USER.id);
    assert.ok(Date.now() - at < 60_000);
    const before = state.calls.filter((c) => c.fn === "alerts_capabilities").length;
    await page.reload();
    await page.waitForSelector("main h1");
    await until(page, () => state.calls.filter((c) => c.fn === "alerts_capabilities").length > before);
    await page.waitForTimeout(800);
    assert.equal(await hint.count(), 0);
    ok("« Plus tard » → rappel masqué et mémorisé pour ce compte, même après rechargement");
    await context.close();
  }
  {
    // Console rouverte sur Réglages : la synchronisation de démarrage se termine là ; le
    // parent s'abonne puis revient à la vue d'ensemble → aucun rappel (il reçoit les alertes).
    const state = serverState();
    const { context, page } = await openConsole(state, { view: "settings" });
    await until(page, () => state.calls.some((c) => c.fn === "alerts_capabilities"));
    await page.waitForTimeout(500);
    await page.getByRole("button", ENABLE).click();
    await page.getByText("Cet appareil reçoit les alertes.").waitFor();
    await page.locator(".nav-item", { hasText: "Accueil" }).first().click();
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Accueil");
    await page.waitForTimeout(600);
    assert.equal(await page.locator(".push-hint").count(), 0);
    ok("abonnement fait dans Réglages puis retour à la vue d'ensemble → pas de rappel faux");
    await context.close();
  }
  {
    // Pas de rappel quand cet appareil reçoit les alertes, ni sans autorisation de notifier.
    const okRow = { ...(await deadRow(E1)), id: "sub-ok", disabled_at: null, last_error: null };
    for (const [over, opts] of [[{ subscriptions: [okRow] }, { seedKey: VAPID }], [{}, { grant: false }]]) {
      const state = serverState(over);
      const { context, page } = await openConsole(state, { view: "overview", ...opts });
      await until(page, () => state.calls.some((c) => c.fn === "alerts_capabilities"));
      await page.waitForTimeout(800);
      assert.equal(await page.locator(".push-hint").count(), 0);
      await context.close();
    }
    ok("pas de rappel si cet appareil reçoit déjà les alertes, ni si les notifications ne sont pas autorisées");
  }

  // ===========================================================================
  // 3 — Cloche, page « Alertes », bandeau SOS
  // ===========================================================================
  console.log("3. Cloche, page « Alertes », bandeau SOS");
  {
    const state = serverState({ alerts: [alert("demande", "request", { source_table: "requests", source_id: TABLES.requests[1].id })] });
    const { context, page } = await openConsole(state, { view: "alerts" });
    const ligne = page.locator(".alert-item");
    const texte = ligne.locator(".alert-text");
    await texte.waitFor();
    // « Toutes » choisi ici doit encore l'être au retour de la demande.
    await page.getByRole("button", { name: "Toutes", exact: true }).click();
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      if (process.env.E2E_CAPTURES) await page.screenshot({ path: join(process.env.E2E_CAPTURES, `ligne-${width}.png`) });
    }
    await texte.selectText();
    await texte.dispatchEvent("click");
    assert.equal(await ligne.count(), 1);
    await page.evaluate(() => getSelection().removeAllRanges());
    await texte.click({ delay: 650 });
    const caseLigne = ligne.getByRole("checkbox");
    assert.ok(await caseLigne.isChecked());
    await texte.click();
    assert.equal(await caseLigne.isChecked(), false);
    await page.getByTestId("alerts-selection-bar").getByRole("button", { name: "Annuler" }).click();
    assert.equal(state.reads.size, 0);
    await texte.click();
    await until(page, () => state.reads.has("demande"));
    await page.waitForFunction(() => localStorage.getItem("cp.view") === "requests");
    const demande = page.locator(".requests-pending .step-source");
    await demande.waitFor({ timeout: 5000 });
    await until(page, async () => /LEGO/i.test(await demande.innerText()));
    assert.match(await demande.innerText(), /LEGO/i);
    await page.locator(".topbar").getByRole("button", { name: "Retour", exact: true }).click();
    await ligne.waitFor();
    ok("Texte sélectionné, appui long, sélection, ouverture de la demande et retour aux alertes");
    await context.close();
  }
  {
    const cible = TABLES.app_inventory[3];
    const state = serverState({ alerts: [alert("installation", "new_app", { source_table: "app_inventory", source_id: cible.id })] });
    const { context, page } = await openConsole(state, { view: "alerts" });
    await page.locator(".alert-item .alert-text").click();
    await page.locator(".app-row.active.step-source").waitFor({ timeout: 5000 });
    assert.equal(await page.locator(".app-row.active .nm").innerText(), cible.app_label);
    await page.goBack();
    await page.getByText("Tout est lu", { exact: true }).waitFor();
    await page.getByText("Touchez « Toutes » pour revoir les alertes déjà lues.").waitFor();
    await page.getByRole("button", { name: "Toutes", exact: true }).click();
    await page.locator(".alert-item").waitFor();
    ok("Installation ouverte sur l’application concernée et retour par le navigateur");
    await context.close();
  }
  {
    const state = serverState({
      alerts: [
        alert("a1", "sos", { push_state: "sent", push_sent: 1 }),
        alert("a2", "zone_enter", { detail: { zone: "École" }, repeat_count: 2 }),
        alert("a3", "wellbeing", { severity: "critical", detail: { category: "harassment", severity: "high" }, push_state: "skipped", push_skip_reason: "no_subscriber", push_targets: 0, push_sent: 0 }),
        alert("a4", "new_app", { detail: { apps: ["Jeu Exemple", "Vidéo Exemple"] }, push_state: "failed", push_sent: 0 }),
        alert("a5", "protection_off", { severity: "warning", detail: { protections: ["perm_location", "filter_vpn"] } }),
      ],
    });
    state.reads.add("a5");
    const { context, page, errors } = await openConsole(state, { view: "overview" });
    const bell = page.locator(".bell-btn");
    await page.waitForFunction(() => document.querySelector(".bell-btn .menu-count")?.textContent === "4");
    assert.equal(await bell.getAttribute("aria-label"), "Alertes : 4 non lues");
    ok("cloche d'en-tête : 4 alertes non lues");
    await bell.click();
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Alertes");
    const items = page.locator(".alert-item");
    await items.first().waitFor();          // vue chargée à la demande
    await page.waitForFunction(() => document.querySelectorAll(".alert-item.unread").length === 4, null, { timeout: 5000 });
    assert.equal(await items.count(), 4);
    assert.equal(await page.getByRole("button", { name: "Non lues", exact: true }).getAttribute("aria-pressed"), "true");
    ok("la page s'ouvre sur les alertes non lues");
    await page.getByRole("button", { name: "Toutes", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll(".alert-item").length === 5, null, { timeout: 5000 });
    const text = (await page.locator(".alert-list").allInnerTexts()).join("\n");
    assert.match(text, /Léa a appuyé sur le bouton SOS\./);
    assert.match(text, /Léa est dans la zone « École »\./);
    assert.match(text, /Signal « Harcèlement » pour Léa \(gravité : Élevée\)/);
    assert.match(text, /Nouvelle application sur le téléphone de Léa : Jeu Exemple, Vidéo Exemple\./);
    assert.match(text, /une protection est désactivée : Localisation, Filtre Internet\./);
    assert.match(text, /Notification envoyée \(1 appareil sur 2\)/);
    assert.match(text, /Aucun appareil abonné : pas de notification/);
    assert.match(text, /La notification n’a pas pu être envoyée/);
    ok("page « Alertes » : texte clair par type, état d'envoi de la notification visible");

    const count = (n) => page.waitForFunction((k) => document.querySelectorAll(".alert-item").length === k, n, { timeout: 5000 });
    await page.getByRole("button", { name: "Non lues", exact: true }).click();
    await count(4);
    await page.getByLabel("Type").selectOption("zone_enter");
    await count(1);
    await page.getByLabel("Type").selectOption("device_silent");
    await page.getByText("Aucune alerte pour ces filtres").waitFor();
    await page.getByLabel("Type").selectOption("");
    ok("filtres : non lues, par type, état vide explicite");

    await items.first().getByRole("button", { name: "Marquer comme lue" }).click();
    await page.waitForFunction(() => document.querySelector(".bell-btn .menu-count")?.textContent === "3");
    await page.getByTestId("alerts-more-menu").locator("summary").click();
    await page.getByRole("menuitem", { name: "Tout marquer comme lu" }).click();
    await page.waitForFunction(() => !document.querySelector(".bell-btn .menu-count"));
    assert.equal(await bell.getAttribute("aria-label"), "Alertes");
    await count(1);
    await page.getByTestId("alerts-pinned-sos").getByText("Léa a appuyé sur le bouton SOS.").waitFor();
    ok("un SOS en cours reste affiché, même lu, sans choisir « Toutes »");
    ok("« Marquer comme lue » puis « Tout marquer comme lu » → compteur à zéro");

    await page.getByRole("button", { name: "Toutes", exact: true }).click();
    await page.locator(".alert-item", { hasText: "École" }).getByRole("button", { name: "Ouvrir la page" }).click();
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Position & trajets");
    ok("« Ouvrir la page » → page concernée (zone → Localisation)");
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    // États « coupée » (raison commune à la famille) et « différée » (aucun délai promis).
    const state = serverState({ alerts: [
      alert("m1", "new_app", { detail: { apps: ["Jeu Exemple"] }, push_state: "skipped", push_skip_reason: "muted", push_targets: 0, push_sent: 0, first_notified_at: null }),
      alert("d1", "sos", { push_state: "none", push_skip_reason: "deferred", push_targets: 0, push_sent: 0, first_notified_at: null }),
    ] });
    const { context, page } = await openConsole(state, { view: "alerts" });
    await page.waitForFunction(() => document.querySelectorAll(".alert-item").length === 2, null, { timeout: 5000 });
    const text = (await page.locator(".alert-list").allInnerTexts()).join("\n");
    assert.match(text, /Pas de notification : les parents abonnés ont coupé ce type d’alerte/);
    assert.match(text, /SOS très rapprochés : notification différée/);
    assert.doesNotMatch(text, /dans la minute/);
    ok("états d'envoi « coupée » (tous les parents abonnés) et « différée » (sans délai promis)");
    await context.close();
  }
  {
    const sos = { id: "sos-live", family_id: FAM, child_id: CHILD, device_id: DEV, status: "active", message: null,
      started_at: iso(40_000), acked_by: null, acked_at: null, ended_at: null, notified_at: iso(35_000), seen_at: null, seen_by: null, ack_shown_at: null,
      children: { display_name: "Léa" } };
    // Le SOS arrive console ouverte, alors qu'un appui est DÉJÀ en cours (bouton enfoncé).
    const state = serverState();
    const { context, page, errors } = await openConsole(state, { view: "screen" });
    const seenCalls = () => state.calls.filter((c) => c.fn === "sos_mark_seen");
    const overTitle = async () => {
      const b = await page.locator("main h1").boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    };
    await overTitle();
    await page.mouse.down();
    state.sos.push(sos);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    const banner = page.locator(".sos-alarm");
    await banner.waitFor();
    const shownAt = Date.now();
    assert.match(await banner.innerText(), /SOS de Léa/);
    assert.equal(await banner.getAttribute("aria-label"), "SOS en cours");
    await page.locator('[role="alert"]', { hasText: "SOS de Léa" }).waitFor({ timeout: 3000 });
    assert.equal(await page.locator('[role="alert"]', { hasText: "SOS de Léa" }).count(), 1);
    ok("SOS ouvert → bandeau « SOS de Léa » sur une page sans rapport, annoncé une fois aux lecteurs d'écran");
    await page.waitForFunction(() => document.title.includes("SOS de Léa"), null, { timeout: 4000 });
    ok("titre de l'onglet remplacé par « 🆘 SOS de Léa »");
    await page.waitForTimeout(Math.max(0, 2600 - (Date.now() - shownAt)));
    assert.equal(seenCalls().length, 0);
    ok("bandeau affiché sans personne devant → le SOS n'est PAS marqué « vu »");
    // Relâché plus de 2 s après l'apparition : le geste avait COMMENCÉ avant.
    await page.mouse.up();
    await page.waitForTimeout(500);
    assert.equal(seenCalls().length, 0);
    ok("appui commencé avant l'apparition du bandeau, relâché plus de 2 s après → pas « vu »");
    // Clic du code (a.click() d'un téléchargement), événements simulés : isTrusted = false.
    await page.evaluate(() => {
      const a = document.createElement("a");
      a.href = "#";
      document.body.append(a);
      a.addEventListener("click", (e) => e.preventDefault(), { once: true });
      a.click();
      a.remove();
      const h = document.querySelector("main h1");
      h.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      h.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await page.waitForTimeout(400);
    assert.equal(seenCalls().length, 0);
    ok("clic programmatique (a.click()) ou événements simulés → pas « vu »");
    // Page passée en arrière-plan puis revenue : le délai d'affichage repart de zéro.
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      delete document.visibilityState;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.locator("main h1").click();
    await page.waitForTimeout(400);
    assert.equal(seenCalls().length, 0);
    ok("geste commencé moins de 2 s après le retour au premier plan → pas « vu »");
    await page.waitForTimeout(2200);
    // Molette, puis appui réel sans relâcher : pas un geste abouti.
    await page.mouse.wheel(0, 300);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(200);
    await overTitle();
    await page.mouse.down();
    await page.waitForTimeout(400);
    assert.equal(seenCalls().length, 0);
    ok("molette ou appui sans relâcher → pas « vu »");
    await page.mouse.up();
    await until(page, () => seenCalls().length > 0, 3000);
    await page.waitForTimeout(300);
    assert.deepEqual(seenCalls().map((c) => c.args.p_sos), ["sos-live"]);
    ok("geste réel commencé 2 s après l'affichage, puis relâché → SOS marqué « vu » une fois (l'enfant le lit)");
    // Son : bloqué tant que la page n'a reçu aucun geste → l'interface le DIT.
    const blocked = await page.getByText("Le navigateur bloque le son", { exact: false }).count();
    const audioState = await page.evaluate(() => { try { return new AudioContext().state; } catch { return "indisponible"; } });
    assert.ok(blocked === 1 || audioState === "running", "son joué, ou blocage signalé");
    ok(blocked === 1 ? "son bloqué par le navigateur → signalé, avec un bouton « Activer le son »" : "signal sonore actif");
    await page.getByRole("button", { name: "Couper le son" }).click();
    await page.getByRole("button", { name: "Remettre le son" }).waitFor();
    ok("bouton « Couper le son » / « Remettre le son »");
    for (const label of ["Applications", "Famille", "Réglages"]) {
      await page.locator(".nav-item", { hasText: label }).first().click();
      await page.waitForTimeout(250);
      assert.equal(await banner.count(), 1, `bandeau présent sur ${label}`);
    }
    ok("le bandeau reste sur toutes les pages");
    await banner.getByRole("button", { name: "Voir le SOS" }).click();
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Urgence SOS");
    await page.getByText("Notification envoyée aux parents à", { exact: false }).waitFor();
    ok("« Voir le SOS » → page Sécurité, avec l'heure réelle d'envoi de la notification");
    // SOS clos → le bandeau disparaît et le titre revient.
    state.sos[0].status = "resolved";
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await banner.waitFor({ state: "detached", timeout: 8000 });
    await page.waitForFunction(() => !document.title.includes("SOS"), null, { timeout: 4000 });
    await page.locator('[role="alert"]', { hasText: "Le SOS de Léa est terminé." }).waitFor({ timeout: 3000 });
    ok("SOS clos → bandeau retiré, titre de l'onglet restauré, fin annoncée aux lecteurs d'écran");
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    // Touche MAINTENUE depuis avant l'apparition du bandeau (répétition automatique) : pas
    // « vu » ; une touche nouvellement enfoncée 2 s après l'apparition : « vu ».
    const state = serverState();
    const { context, page } = await openConsole(state, { view: "screen" });
    const seenCalls = () => state.calls.filter((c) => c.fn === "sos_mark_seen");
    await page.keyboard.down("Shift");
    state.sos.push({ id: "sos-key", family_id: FAM, child_id: CHILD, device_id: DEV, status: "active", message: null,
      started_at: iso(20_000), acked_by: null, acked_at: null, ended_at: null, notified_at: iso(15_000), seen_at: null,
      seen_by: null, ack_shown_at: null, children: { display_name: "Léa" } });
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.locator(".sos-alarm").waitFor();
    await page.waitForTimeout(2600);
    await page.evaluate(() => document.addEventListener("keydown", (e) => { globalThis.__repeat = e.repeat; }, { once: true }));
    await page.keyboard.down("Shift");                 // répétition de la touche maintenue
    assert.equal(await page.evaluate(() => globalThis.__repeat), true);
    await page.keyboard.down("Shift");
    await page.waitForTimeout(500);
    assert.equal(seenCalls().length, 0);
    ok("touche maintenue depuis avant l'apparition (répétition automatique) → pas « vu »");
    await page.keyboard.up("Shift");
    await page.keyboard.press("Shift");
    await until(page, () => seenCalls().length > 0, 3000);
    assert.deepEqual(seenCalls().map((c) => c.args.p_sos), ["sos-key"]);
    ok("touche nouvellement enfoncée 2 s après l'apparition → SOS marqué « vu »");
    await context.close();
  }
  {
    // « Aide en route » chez l'enfant : confirmé seulement sur un écran ALLUMÉ, aucun délai
    // promis ; SOS de plus de 2 h : le téléphone ne le suit plus → appeler.
    const base = { family_id: FAM, child_id: CHILD, device_id: DEV, message: null, ended_at: null,
      seen_at: iso(50_000), seen_by: USER.id, children: { display_name: "Léa" } };
    const state = serverState({ sos: [
      { ...base, id: "sos-wait", status: "acked", started_at: iso(60_000), acked_by: USER.id, acked_at: iso(30_000), notified_at: iso(55_000), ack_shown_at: null },
      { ...base, id: "sos-shown", status: "acked", started_at: iso(5 * 60_000), acked_by: "autre-parent", acked_at: iso(4 * 60_000), notified_at: iso(5 * 60_000), ack_shown_at: iso(3 * 60_000) },
      { ...base, id: "sos-old-acked", status: "acked", started_at: iso(130 * 60_000), acked_by: USER.id, acked_at: iso(100 * 60_000), notified_at: iso(129 * 60_000), ack_shown_at: null },
      { ...base, id: "sos-old", status: "active", started_at: iso(180 * 60_000), acked_by: null, acked_at: null, notified_at: iso(179 * 60_000), ack_shown_at: null },
    ] });
    const { context, page, errors } = await openConsole(state, { view: "security" });
    await page.locator(".sos-alarm-row").nth(3).waitFor();
    await page.locator(".sos-banner").nth(3).waitFor();
    const alarm = await page.locator(".sos-alarm").innerText();
    const cards = (await page.locator(".sos-banner").allInnerTexts()).join("\n");
    const count = (text, needle) => (typeof needle === "string" ? text.split(needle) : text.split(new RegExp(needle.source, "g"))).length - 1;
    assert.match(alarm, /Vous avez répondu « Aide en route »\. Pas encore confirmé sur l’écran allumé de Léa : si vous le pouvez, appelez aussi Léa\./);
    assert.match(cards, /« Aide en route » n’est pas encore confirmé sur l’écran allumé de Léa\. Si vous le pouvez, appelez aussi Léa\./);
    assert.equal(count(alarm, "Pas encore confirmé") + count(cards, "pas encore confirmé"), 2);
    ok("« Aide en route » pas encore confirmé → « si vous le pouvez, appelez aussi Léa »");
    assert.match(alarm, /Un autre parent a répondu « Aide en route »\. Il est apparu sur l’écran allumé de Léa à \d{2}:\d{2}\./);
    assert.match(cards, /« Aide en route » est apparu sur l’écran allumé du téléphone de Léa à \d{2}:\d{2}\./);
    ok("« Aide en route » confirmé par l'app → « apparu sur l'écran allumé à HH:MM »");
    // « 2 h » : espace insécable entre le nombre et l'unité (\s la reconnaît).
    assert.equal(count(alarm, /Ce SOS date de plus de 2\sh : le téléphone ne le suit plus, appelez Léa\./), 2);
    assert.equal(count(cards, /Ce SOS date de plus de 2\sh : le téléphone de Léa ne le suit plus\. Appelez Léa\./), 2);
    ok("SOS de plus de 2 h (répondu ou non) → « le téléphone ne le suit plus, appelez Léa »");
    const ackTitle = await page.locator(".sos-banner").getByRole("button", { name: "Aide en route" }).getAttribute("title");
    const all = `${alarm}\n${cards}\n${ackTitle}\n${await page.locator("body").innerText()}`;
    assert.doesNotMatch(all, /seconde|en général|dès qu’il se connecte/);
    ok("aucun délai promis à l'affichage de « Aide en route » (ni dans la page, ni dans l'infobulle du bouton)");
    assert.deepEqual(errors, []);
    await context.close();
  }

  console.log(`\n✓ alertes : ${passed} contrôles réussis`);
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
  rmSync(outDir, { recursive: true, force: true });
}
