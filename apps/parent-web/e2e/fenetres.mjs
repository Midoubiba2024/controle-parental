#!/usr/bin/env node
/* =============================================================================
   LOT 33 — Parcours de la console : fenêtres « Vous voyez » et « Ouvertures
   d'apps », confirmation d'un effacement.      npm run e2e:tous -- fenetres
   Famille fictive DURAND, enfants Léa et Hugo.
     1. Vue d'ensemble : la carte de transparence ne montre que son titre ; tout
        le texte s'ouvre dans une fenêtre qui défile (barre visible).
     2. Temps d'écran : la tuile « Ouvertures d'apps » ouvre la liste des applis ;
        le total est celui de la tuile, sur 7 et sur 30 jours.
     3. Effacement : aperçu en cours, en échec, refusé, vide ; jamais « 0 élément ».
     4. SOS : l'alerte reste entière, au-dessus de la fenêtre et utilisable, qu'elle
        soit déjà là ou qu'elle arrive fenêtre ouverte.
     5. Petits écrans, droite à gauche, texte à 200 %, clavier affiché, encoche.
   Une partie en échec n'arrête pas les autres : le bilan est à la fin. Chacune a
   son propre navigateur vierge, plusieurs se jouent en même temps. Pour n'en
   jouer que quelques-unes : node e2e/fenetres.mjs 3 "4 bis".
   Réseau : Supabase est servi par des fixtures (e2e/fixtures.mjs), rien ne sort.
   ============================================================================= */
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import ts from "typescript";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { TABLES, RPC, USER, dayKey } from "./fixtures.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE_URL = "https://demo-cocon.supabase.co";
const STORAGE_KEY = "sb-demo-cocon-auth-token";
const FAM = TABLES.families[0].id;
const LEA = TABLES.children[0].id;
const HUGO = "c0a1b2c3-0000-4000-8000-000000000033";
const DEV = TABLES.devices[0].id;
const H = 3600_000;
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();

const outDir = mkdtempSync(join(tmpdir(), "cocon-fenetres-"));
// Captures gardées si E2E_CAPTURES désigne un dossier (CI : artefact) ; sinon jetées avec le build.
const shots = process.env.E2E_CAPTURES || outDir;
mkdirSync(shots, { recursive: true });

// Textes attendus : lus dans le catalogue, jamais recopiés ici.
writeFileSync(join(outDir, "fr.mjs"), ts.transpileModule(readFileSync(join(root, "src/i18n/locales/fr.ts"), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText);
const fr = (await import(pathToFileURL(join(outDir, "fr.mjs")).href)).default;
const T = fr.views.overview.transparency;
const S = fr.views.screenTime;
/** Texte du catalogue avec ses valeurs ; { one, other } : selon `count`. */
const texte = (modele, valeurs) => Object.entries(valeurs).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v),
  typeof modele === "string" ? modele : valeurs.count === 1 ? modele.one : modele.other);
const TITRE = texte(T.title, { name: "Léa" });
const OUVERTURES = S.tiles.appLaunches;
const FERMER = fr.ui.modal.close;

process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
console.log("→ build (dossier temporaire)…");
const dist = join(outDir, "dist");
await build({ root, logLevel: "warn", build: { outDir: dist, emptyOutDir: true } });
const server = await preview({ root, logLevel: "warn", build: { outDir: dist }, preview: { port: 4186, strictPort: false, open: false } });
const base = server.resolvedUrls.local[0];
const executablePath = process.env.PW_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
// Playwright cesse de simuler le réseau juste avant de fermer une page : les requêtes en cours à cet
// instant partaient pour de vrai. Le navigateur ne connaît donc aucun autre hôte que cette machine.
const SANS_RESEAU = ["--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"];
// Playwright cache les barres de défilement : ici, elles font partie de ce qu'on vérifie.
const browser = await chromium.launch({ executablePath, args: ["--lang=fr-FR", ...SANS_RESEAU], ignoreDefaultArgs: ["--hide-scrollbars"] });

const TELEPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const PETIT = { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true };
const BUREAU = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 };
const LOUPE = { viewport: { width: 195, height: 422 } };   // 390 × 844 avec le texte à 200 %
const PAYSAGE = { viewport: { width: 640, height: 400 } };
const taille = (f) => `${f.viewport.width}x${f.viewport.height}`;

/** Assez pour une machine chargée, sans faire durer un essai déjà perdu. */
const ATTENTE_MS = 10_000;

let passed = 0;
const echecs = [];
const parties = [];
/** Partie en cours : ses lignes (affichées d'un bloc à la fin) et ses navigateurs ouverts. */
const enCours = new AsyncLocalStorage();
const ok = (msg) => { passed++; enCours.getStore().lignes.push(`  ✓ ${msg}`); };
const partie = (titre, fn) => parties.push({ titre, fn });

async function jouer({ titre, fn }) {
  const store = { lignes: [titre], ouverts: new Set() };
  await enCours.run(store, async () => {
    try {
      await fn();
    } catch (e) {
      echecs.push(titre);
      store.lignes.push(`  ✗ ${String(e?.message ?? e).split("\n").slice(0, 12).join("\n    ")}`);
      for (const p of [...store.ouverts].flatMap((c) => c.pages())) {
        await p.screenshot({ path: join(shots, `echec-${echecs.length}.png`) }).catch(() => {});
      }
    }
    for (const c of store.ouverts) await c.close().catch(() => {});
  });
  console.log(store.lignes.join("\n"));
}

// --- Données fictives --------------------------------------------------------------
const PLUS = [
  // paquet, nom, catégorie, ouvertures et minutes par jour, jours concernés (0 = aujourd'hui)
  ["com.exemple.messagerie", "Messagerie familiale", "social", 180, 12, [0, 1, 2, 3, 4, 5, 6]],   // total > 1 000
  ["com.exemple.animaux", "Dictionnaire illustré des animaux de la ferme et de la forêt", "news", 3, 4, [4]],
  ["org.exemple.boussole", null, "maps", 2, 6, [5]],             // sans nom : fin du nom de paquet
  ["com.exemple.radio", "Radio", "audio", 1, 10, [2]],           // mêmes ouvertures, même durée que « Calcul »
  ["com.exemple.calcul", "Calcul", "productivity", 1, 10, [3]],
  ["com.exemple.films", "Films", "video", 1, 25, [1]],           // mêmes ouvertures, plus longue
  ["com.exemple.horloge", "Horloge", null, 0, 3, [0, 1]],        // jamais ouverte
  ["com.exemple.vacances", "Vacances", "maps", 5, 9, [12, 20]],  // hors des 7 derniers jours
];
const USAGE = [
  ...TABLES.usage_daily,
  ...PLUS.flatMap(([pkg, label, category, launch_count, minutes, jours], i) => jours.map((off) => ({
    id: `plus-${i}-${off}`, child_id: LEA, device_id: DEV, day: dayKey(off), package_name: pkg, app_label: label, category,
    total_foreground_ms: minutes * 60_000, launch_count, last_used_at: iso(off * 24 * H),
  }))),
].sort((a, b) => b.day.localeCompare(a.day));

/** Ce que la fenêtre doit lister : recalculé ici, sans le code de la console. */
function attendu(rows, jours) {
  const par = new Map();
  for (const r of rows) {
    if (r.day < dayKey(jours - 1)) continue;
    const a = par.get(r.package_name) ?? { nom: r.app_label ?? r.package_name.split(".").pop(), ms: 0, n: 0 };
    a.ms += r.total_foreground_ms;
    a.n += r.launch_count;
    par.set(r.package_name, a);
  }
  const liste = [...par.values()].filter((a) => a.n > 0).sort((a, b) => b.n - a.n || b.ms - a.ms || a.nom.localeCompare(b.nom));
  return { liste, total: liste.reduce((s, a) => s + a.n, 0) };
}
const nombre = (n) => new Intl.NumberFormat("fr-FR").format(n);
/** Espaces insécables et retours à la ligne ramenés à une espace. */
const lisse = (s) => s.replace(/\s+/g, " ").trim();

function sosActif(id = "sos-live") {
  return { id, family_id: FAM, child_id: LEA, device_id: DEV, status: "active", message: null, started_at: iso(40_000),
    acked_by: null, acked_at: null, ended_at: null, notified_at: iso(35_000), seen_at: null, seen_by: null, ack_shown_at: null,
    children: { display_name: "Léa" } };
}
function alerte(id, child_id, heures) {
  return { id, family_id: FAM, child_id, device_id: DEV, type: "request", severity: "info", source_table: "requests", source_id: `rq-${id}`,
    detail: {}, repeat_count: 1, occurred_at: iso(heures * H), last_occurred_at: iso(heures * H), created_at: iso(heures * H),
    push_state: "sent", push_skip_reason: null, push_targets: 1, push_sent: 1, first_notified_at: iso(heures * H),
    parent_alert_reads: [] };
}
/** `tables` remplace une table des fixtures ; `effacer` répond à history_erase. */
const etat = (over = {}) => ({ sos: [], tables: { usage_daily: USAGE }, erase: [], effacer: null, ...over });
const apercu = (count, over = {}) => ({ kind: "alerts", count, kept: 0, linked: {}, dry_run: true, deleted: 0, ...over });

// --- Réseau simulé et ouverture de la console ----------------------------------------
function session() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aud: "authenticated", exp, email: USER.email, aal: "aal1", amr: [{ method: "password", timestamp: exp - 60 }] })}.c2lnbmF0dXJl`;
  return { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "refresh-factice", user: USER };
}

async function mockNetwork(context, state) {
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === new URL(base).origin) return route.continue();
    if (url.origin !== SUPABASE_URL) return route.abort();
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body), headers: cors });
    if (req.method() === "OPTIONS") return json({});
    const path = url.pathname;
    if (path.startsWith("/auth/v1/user")) return json({ ...USER, user_metadata: { mfa_offer_seen_at: USER.user_metadata?.mfa_offer_seen_at } });
    if (path.startsWith("/auth/v1/token")) return json(session());
    if (path.startsWith("/rest/v1/rpc/")) {
      const fn = path.split("/").pop();
      if (fn === "history_erase") {
        const args = JSON.parse(req.postData() || "{}");
        state.erase.push(args);
        return state.effacer({ args, json, couper: () => route.abort("failed"),
          page502: () => route.fulfill({ status: 502, contentType: "text/html", body: "<html><h1>502 Bad Gateway</h1></html>", headers: cors }) });
      }
      if (fn === "alerts_unread_count") return json(0);
      return json(RPC[fn] ? RPC[fn]() : null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.slice("/rest/v1/".length);
      if (req.method() !== "GET" && req.method() !== "HEAD") return json([], 201);
      let rows = state.tables[table] ?? TABLES[table] ?? [];
      if (table === "sos_events") {
        rows = state.sos;
        const statuses = url.searchParams.get("status");
        if (statuses?.startsWith("in.")) rows = rows.filter((r) => statuses.includes(r.status));
      }
      for (const [k, v] of url.searchParams) {
        if (v.startsWith("eq.") && !["select", "order", "limit"].includes(k)) rows = rows.filter((r) => r[k] === undefined || String(r[k]) === v.slice(3));
      }
      if (req.method() === "HEAD") {
        return route.fulfill({ status: 200, headers: { ...cors, "content-range": `*/${rows.length}`, "access-control-expose-headers": "Content-Range" }, body: "" });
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

async function openConsole(state, view, format, { rtl = false, avant = null } = {}) {
  const context = await browser.newContext({ locale: "fr-FR", timezoneId: "Europe/Paris", reducedMotion: "reduce", ...format });
  const { ouverts } = enCours.getStore();
  ouverts.add(context);
  context.setDefaultTimeout(ATTENTE_MS);
  await mockNetwork(context, state);
  await context.addInitScript(([k, s, v]) => { localStorage.setItem(k, s); localStorage.setItem("cp.view", v); },
    [STORAGE_KEY, JSON.stringify(session()), view]);
  if (avant) await context.addInitScript(avant);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base, { timeout: 30_000 });
  await page.waitForSelector("main h1", { timeout: 30_000 });
  await page.waitForLoadState("networkidle").catch(() => {});
  if (rtl) await page.evaluate(() => { document.documentElement.dir = "rtl"; });
  const fermer = async () => { assert.deepEqual(errors, []); await context.close(); ouverts.delete(context); };
  return { context, page, fermer };
}

// --- Outils de mesure -------------------------------------------------------------
const fenetre = (page) => page.getByRole("dialog");
const zoneDe = (page) => fenetre(page).getByRole("region");
const boutonFermer = (page) => fenetre(page).getByRole("button", { name: FERMER, exact: true });
const carte = (page) => page.locator("section.transparency");
const titreCarte = (page) => carte(page).getByRole("button");
const tuile = (page) => page.locator(".tile", { hasText: OUVERTURES });
const shot = (page, nom, format) => page.screenshot({ path: join(shots, `${nom}-${taille(format)}.png`) });
const scrollY = (page) => page.evaluate(() => Math.round(window.scrollY));
const image = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
const rect = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { haut: r.top, bas: r.bottom, gauche: r.left, droite: r.right }; });
const ecran = (page) => page.evaluate(() => ({ largeur: document.documentElement.clientWidth, hauteur: window.innerHeight }));
/** Un appui au centre de l'élément le touche bien, lui : rien n'est posé dessus, il est à l'écran. */
const touche = (loc) => loc.evaluate((el) => {
  const r = el.getBoundingClientRect();
  const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return e !== null && el.contains(e);
});
const actif = (loc) => loc.evaluate((el) => el === document.activeElement);
const attendreActif = (page, loc, quoi) => loc.evaluate((el) => new Promise((r) => {
  const fin = performance.now() + 3000;
  (function voir() { if (el === document.activeElement) r(true); else if (performance.now() > fin) r(false); else requestAnimationFrame(voir); })();
})).then((vu) => assert.ok(vu, `le focus n'est pas sur ${quoi}`));

/** Le défilement au clavier est animé, et une touche tapée pendant ce temps est perdue. */
const immobile = (loc) => loc.evaluate((el) => new Promise((r) => {
  let y = el.scrollTop, calme = 0;
  (function voir() { calme = el.scrollTop === y ? calme + 1 : 0; y = el.scrollTop; if (calme > 10) r(); else requestAnimationFrame(voir); })();
}));

/** Un doigt posé en (x, y) glisse de `dy` pixels, puis se lève. */
async function glisser(page, x, y, dy) {
  const cdp = await page.context().newCDPSession(page);
  const doigt = (type, ...touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  await doigt("touchStart", { x, y });
  for (let i = 1; i <= 20; i++) await doigt("touchMove", { x, y: y + (dy * i) / 20 });
  await doigt("touchEnd");
  await cdp.detach();
}

/** Appui tenu, comme par une personne : le bouton enfoncé descend de 1 px, la page ne doit pas en bouger. */
const TENU = { delay: 100 };

/** Pour vérifier qu'il ne se passe RIEN, aucun état n'est à attendre : on laisse passer un court instant. */
const unInstant = (page) => page.waitForTimeout(150);

/** La page derrière la fenêtre est figée, puis libérée : ni saut, ni reste de style. */
async function pageFigee(page) {
  const y = await scrollY(page);
  await page.mouse.move(3, Math.round(page.viewportSize().height / 2));
  await page.mouse.wheel(0, y > 300 ? -300 : 300);
  await unInstant(page);
  assert.equal(await scrollY(page), y, "la page défile derrière la fenêtre");
}
const styleDuCorps = (page) => page.evaluate(() => document.body.getAttribute("style") || "");

/** Fenêtre lisible : dans l'écran, titre et « Fermer » visibles, aucun défilement horizontal. */
async function lisible(page, quoi) {
  const f = await rect(fenetre(page));
  const e = await ecran(page);
  assert.ok(f.haut >= 0 && f.bas <= e.hauteur + 0.5 && f.gauche >= 0 && f.droite <= e.largeur + 0.5,
    `${quoi} : la fenêtre sort de l'écran ${JSON.stringify({ f, e })}`);
  const large = await zoneDe(page).evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(large <= 0, `${quoi} : la fenêtre défile de ${large}px sur le côté`);
  const dedans = await fenetre(page).evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(dedans <= 0, `${quoi} : la fenêtre déborde de ${dedans}px`);
  assert.ok(await touche(fenetre(page).getByRole("heading", { level: 2 }).first()), `${quoi} : titre de la fenêtre caché`);
  assert.ok(await touche(boutonFermer(page)), `${quoi} : bouton « Fermer » caché`);
  // Il reste de quoi lire, et le texte n'est coupé nulle part.
  assert.ok((await zoneDe(page).evaluate((el) => el.clientHeight)) >= 40, `${quoi} : plus de place pour le texte`);
}

try {
  // =============================================================================
  // 1. Vue d'ensemble
  // =============================================================================
  for (const format of [TELEPHONE, BUREAU]) {
    partie(`1. Vue d'ensemble — carte de transparence (${taille(format)})`, async () => {
      const { page, fermer } = await openConsole(etat(), "overview", format);
      const c = carte(page);
      await c.waitFor();
      assert.equal(lisse(await c.innerText()), lisse(TITRE));
      assert.equal(await page.getByText(T.youSee, { exact: true }).count(), 0);
      const titre = titreCarte(page);
      assert.equal(await titre.getAttribute("aria-haspopup"), "dialog");
      assert.equal(await c.getByRole("heading", { level: 2 }).count(), 1);
      await titre.scrollIntoViewIfNeeded();
      await shot(page, "carte-repliee", format);
      ok("la carte ne montre que son titre, qui est un bouton");

      // Position de départ : la carte dépasse à moitié du bas de l'écran.
      await titre.evaluate((el) => { window.scrollTo(0, 0); window.scrollTo(0, el.getBoundingClientRect().top - window.innerHeight + 24); });
      const avant = { y: await scrollY(page), carte: await rect(titre), h1: await rect(page.locator("main h1")), style: await styleDuCorps(page) };
      await page.mouse.click(avant.carte.gauche + 60, avant.carte.haut + 12, TENU);
      await fenetre(page).waitFor();
      assert.equal(await fenetre(page).getAttribute("aria-modal"), "true");
      assert.equal(await page.getByRole("dialog", { name: TITRE }).count(), 1);
      ok("un appui sur le titre ouvre la fenêtre, annoncée avec le titre de la carte");

      const lignes = await fenetre(page).getByRole("listitem").allInnerTexts();
      assert.deepEqual(lignes.map((l) => l.trim()), [...Object.values(T.see), ...Object.values(T.never)]);
      const tout = await fenetre(page).innerText();
      for (const k of ["subtitle", "sameList"]) assert.ok(tout.includes(texte(T[k], { name: "Léa" })), `${k} absent`);
      for (const k of ["youSee", "youNeverSee"]) assert.ok(tout.toLowerCase().includes(T[k].toLowerCase()), `${k} absent`);
      assert.ok(await fenetre(page).getByRole("button", { name: T.link }).count() === 1);
      ok("tout le texte est dans la fenêtre : les deux listes complètes, dans l'ordre, les phrases et le lien");

      await lisible(page, taille(format));
      const z = zoneDe(page);
      const mesure = await z.evaluate((el) => ({ barre: el.offsetWidth - el.clientWidth, reste: el.scrollHeight - el.clientHeight, haut: el.scrollTop }));
      assert.ok(mesure.reste > 50, "le texte devrait dépasser de la fenêtre");
      assert.ok(mesure.barre >= 8, `barre de défilement de ${mesure.barre}px : invisible à l'ouverture`);
      assert.equal(mesure.haut, 0);
      const suite = page.locator(".modal-more");
      assert.ok(await suite.isVisible(), "rien ne montre qu'il reste du texte");
      await shot(page, "fenetre-vous-voyez-haut", format);
      ok("barre de défilement visible dès l'ouverture, et un repère en bas tant qu'il reste du texte");

      assert.ok(await actif(z), "le focus n'entre pas dans la zone qui défile");
      await page.keyboard.press("PageDown");
      await page.waitForFunction(() => document.querySelector("[role=dialog] [role=region]").scrollTop > 100);
      await immobile(z);
      await page.keyboard.press("End");
      await suite.waitFor({ state: "hidden" });
      assert.ok(await touche(fenetre(page).getByRole("button", { name: T.link })), "le bas du texte reste caché");
      await shot(page, "fenetre-vous-voyez-bas", format);
      ok("au clavier : le texte défile jusqu'au bout, le repère disparaît à la fin");

      // Texte replié qu'on ouvre, police qui arrive : la fin du texte grandit sans nouvel élément ni défilement.
      const grandir = (px) => z.locator("p").last().evaluate((el, h) => { el.style.paddingBottom = h; }, px);
      await grandir("300px");
      await suite.waitFor();
      await grandir("");
      await suite.waitFor({ state: "hidden" });
      ok("le repère suit un contenu qui grandit ou rétrécit fenêtre ouverte");

      if (format.hasTouch) {
        const f = await rect(fenetre(page));
        const milieu = (f.gauche + f.droite) / 2;
        const lu = async () => { await immobile(z); return z.evaluate((el) => el.scrollTop); };
        const fin = await lu();
        await glisser(page, milieu, f.haut + 200, 400);
        const remonte = await lu();
        assert.ok(remonte < fin - 100, `le doigt ne fait pas remonter le texte (${fin} → ${remonte})`);
        await glisser(page, milieu, f.bas - 20, -300);          // départ sur le repère du bas
        assert.ok(await lu() > remonte + 100, "le repère du bas empêche de faire défiler le texte au doigt");
        await glisser(page, milieu, f.haut + 30, 300);          // départ sur le titre : rien ne défile
        assert.equal(await fenetre(page).count(), 1);
        ok("au doigt : le texte défile dans les deux sens, même depuis le repère du bas");
      }

      await pageFigee(page);
      assert.deepEqual(await rect(titre), avant.carte);
      assert.deepEqual(await rect(page.locator("main h1")), avant.h1);
      const caches = await page.evaluate(() => [document.documentElement, document.body, document.getElementById("root"), document.querySelector("main")]
        .filter((el) => el.hasAttribute("inert") || el.hasAttribute("aria-hidden")).length);
      assert.equal(caches, 0, "la page est cachée aux lecteurs d'écran : une alerte SOS le serait aussi");
      ok("la page derrière ne bouge pas (barre du navigateur comprise) et n'est pas masquée aux lecteurs d'écran");

      // Une relecture des données (toutes les minutes) ne referme rien et ne fait pas remonter le texte.
      const avantLecture = await z.evaluate((el) => el.scrollTop);
      const relu = page.waitForResponse((r) => r.url().includes("/rest/v1/usage_daily"));
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await relu;
      await image(page);
      assert.equal(await z.evaluate((el) => el.scrollTop), avantLecture);
      ok("une relecture des données laisse la fenêtre ouverte, au même endroit du texte");

      await page.keyboard.press("Escape");
      await fenetre(page).waitFor({ state: "detached" });
      await attendreActif(page, titre, "le titre de la carte");
      assert.equal(await scrollY(page), avant.y, "la page a sauté à la fermeture");
      assert.deepEqual(await rect(titre), avant.carte);
      assert.equal(await styleDuCorps(page), avant.style);
      ok("Échap ferme ; le focus revient au titre et la page n'a pas bougé d'un pixel");

      await page.keyboard.press("Enter");
      await fenetre(page).waitFor();
      await boutonFermer(page).click();
      await fenetre(page).waitFor({ state: "detached" });
      await attendreActif(page, titre, "le titre de la carte");
      await page.keyboard.press("Space", TENU);
      await fenetre(page).waitFor();
      ok("Entrée et Espace ouvrent aussi ; « Fermer » ferme et rend le focus");

      // Voile : l'appui doit commencer ET finir dehors (un texte sélectionné trop loin ne ferme rien).
      const f = await rect(fenetre(page));
      const [dedans, dehors] = [f.gauche + 60, Math.max(3, f.gauche / 2)].map((x) => [x, Math.round((f.haut + f.bas) / 2)]);
      for (const [de, a, quoi] of [[dedans, dehors, "commencé"], [dehors, dedans, "fini"]]) {
        await page.evaluate(() => getSelection().removeAllRanges());      // sinon le navigateur déplace le texte sélectionné
        await page.mouse.move(...de);
        await page.mouse.down();
        await page.mouse.move(...a);
        await page.mouse.up();
        await image(page);
        assert.equal(await fenetre(page).count(), 1, `un glissement ${quoi} dans la fenêtre l'a fermée`);
      }
      await page.mouse.click(...dehors);
      await fenetre(page).waitFor({ state: "detached" });
      await attendreActif(page, titre, "le titre de la carte");
      assert.equal(await scrollY(page), avant.y, "la page a sauté à la fermeture");
      assert.equal(await styleDuCorps(page), avant.style);
      ok("un appui sur le voile ferme, pas un glissement commencé ou fini dans la fenêtre");

      const bord = await rect(c);
      await page.mouse.click(bord.gauche + 8, bord.haut + 8);
      await fenetre(page).waitFor();
      ok("toute la carte répond à l'appui, jusqu'à son bord");

      const tour = [];
      for (const appui of ["Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
        await page.keyboard.press(appui);
        tour.push(await page.evaluate(() => {
          const a = document.activeElement;
          return a.closest("[role=dialog]") ? a.getAttribute("role") ?? a.textContent.trim() : "PAGE";
        }));
      }
      assert.deepEqual(tour, [T.link, FERMER, "region", FERMER, T.link, "region"]);
      // Le focus revenu dans la page (barre d'adresse, raccourci) est ramené dans la fenêtre.
      await page.evaluate(() => document.querySelector(".topbar button").focus());
      assert.ok(await page.evaluate(() => document.activeElement.closest("[role=dialog]") !== null), "le focus reste derrière la fenêtre");
      ok("Tab et Maj+Tab tournent dans la fenêtre, chacun dans son sens ; un focus parti dans la page y est ramené");

      await fenetre(page).getByRole("button", { name: T.link }).click();
      await page.waitForFunction((t) => document.querySelector("main h1")?.textContent === t, fr.dashboard.viewTitle.privacy);
      assert.equal(await fenetre(page).count(), 0);
      assert.equal(await styleDuCorps(page), avant.style);
      ok("le lien mène à la page Confidentialité, fenêtre fermée et page de nouveau libre");
      await fermer();
    });
  }

  partie("1 bis. Vue d'ensemble — aucun appareil relié", async () => {
    const devices = TABLES.devices.map((d) => ({ ...d, revoked_at: iso(H) }));
    const { page, fermer } = await openConsole(etat({ tables: { usage_daily: USAGE, devices } }), "overview", BUREAU);
    const sans = texte(T.titleNoDevice, { name: "Léa" });
    await carte(page).waitFor();
    assert.equal(lisse(await carte(page).innerText()), lisse(sans));
    await titreCarte(page).click();
    await page.getByRole("dialog", { name: sans }).waitFor();
    ok("même carte et même fenêtre, avec le titre « Aucun appareil relié »");
    await fermer();
  });

  // =============================================================================
  // 2. Temps d'écran
  // =============================================================================
  for (const format of [TELEPHONE, BUREAU]) {
    partie(`2. Temps d'écran — « Ouvertures d'apps » (${taille(format)})`, async () => {
      const { page, fermer } = await openConsole(etat(), "screen", format);
      const tuiles = page.locator(".grid.cols-3 > *");
      await tuiles.first().waitFor();
      assert.deepEqual(await tuiles.evaluateAll((l) => l.map((e) => e.tagName)), ["DIV", "DIV", "BUTTON"]);
      const laTuile = tuile(page);
      assert.equal(await laTuile.getAttribute("aria-haspopup"), "dialog");
      assert.equal(await laTuile.locator("div, p, ul, h2").count(), 0, "un bouton ne contient que des <span>");
      const look = (l) => l.evaluate((el) => {
        const s = getComputedStyle(el), v = getComputedStyle(el.querySelector(".tile-value"));
        return [s.backgroundColor, s.borderTopColor, s.borderRadius, s.boxShadow, s.textAlign, s.padding, v.fontSize, v.fontFamily, v.fontWeight, v.color, v.lineHeight,
          Math.round(el.querySelector(".tile-value").getBoundingClientRect().left - el.getBoundingClientRect().left)].join(" | ");
      });
      assert.equal(await look(laTuile), await look(tuiles.nth(1)));
      ok("seule la tuile « Ouvertures d'apps » est un bouton, avec le même aspect que ses voisines");

      for (const jours of [7, 30]) {
        const a = attendu(USAGE, jours);
        if (jours === 30) {
          await page.locator(".screen-periods").getByTestId("period-more-btn").click();
          await page.locator(".screen-periods").getByTestId("period-more-menu").locator('[data-period="30d"]').click();
        } else {
          const btnName = texte(S.periodDays, { count: jours });
          await page.getByRole("button", { name: btnName, exact: true }).click();
        }
        const chiffre = (await laTuile.locator(".tile-value").innerText()).trim();
        assert.equal(chiffre, nombre(a.total));
        await laTuile.scrollIntoViewIfNeeded();
        await laTuile.click();
        await page.getByRole("dialog", { name: OUVERTURES }).waitFor();
        await lisible(page, `${jours} jours`);
        const lignes = await fenetre(page).getByRole("listitem").allInnerTexts();
        assert.deepEqual(lignes.map((l) => l.split("\n")[0].trim()), a.liste.map((x) => x.nom));
        a.liste.forEach((x, i) => assert.ok(lisse(lignes[i]).includes(lisse(texte(S.launches.opened, { count: x.n, n: nombre(x.n) }))),
          `${x.nom} : ${x.n} ouvertures attendues dans « ${lignes[i]} »`));
        assert.ok(!lignes.some((l) => l.includes("Horloge")), "une appli jamais ouverte est listée");
        ok(`${jours} jours : ${a.liste.length} applis listées, de la plus à la moins ouverte (à égalité : durée, puis nom)`);

        const total = fenetre(page).locator(".launches-total");
        assert.ok((await total.innerText()).split("\n").map((s) => s.trim()).includes(chiffre), `total différent de la tuile : ${await total.innerText()}`);
        assert.ok((await fenetre(page).innerText()).includes(texte(S.launches.period, { days: jours })), "la période n'est pas rappelée");
        ok(`${jours} jours : le total en bas est écrit comme sur la tuile (${chiffre}) et la période est rappelée`);
        if (jours === 7) {
          const films = lisse(lignes.find((l) => l.startsWith("Films")));
          assert.match(films, /25 min/);
          assert.ok(films.includes(fr.enums.appCategory.video), films);
          const coupes = await fenetre(page).getByRole("listitem").evaluateAll((l) => l.flatMap((li) => [...li.querySelectorAll("*")])
            .filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline").map((e) => e.textContent));
          assert.deepEqual(coupes, [], "un nom d'application est coupé");
          ok("chaque ligne donne le nom entier, la catégorie, les ouvertures et la durée");
          await shot(page, "fenetre-ouvertures-haut", format);
          await page.keyboard.press("End");
          await page.locator(".modal-more").waitFor({ state: "hidden" });
          assert.ok(await touche(total), "le total reste caché en bas de la fenêtre");
          await shot(page, "fenetre-ouvertures-bas", format);
        }
        await page.keyboard.press("Escape");
        await fenetre(page).waitFor({ state: "detached" });
        await attendreActif(page, laTuile, "la tuile");
      }
      ok("Échap ferme, le focus revient à la tuile");
      await fermer();
    });
  }

  partie("2 bis. Temps d'écran — aucune ouverture", async () => {
    const usage_daily = USAGE.map((r) => ({ ...r, launch_count: 0 }));
    const { page, fermer } = await openConsole(etat({ tables: { usage_daily } }), "screen", BUREAU);
    await tuile(page).waitFor();
    assert.equal(await tuile(page).evaluate((e) => e.tagName), "DIV");
    assert.equal((await tuile(page).locator(".tile-value").innerText()).trim(), fr.common.none);
    ok("sans aucune ouverture, la tuile affiche « — » et n'est pas un bouton");
    await fermer();
  });

  partie("2 ter. Catégorie d'appli inattendue, envoyée par un téléphone", async () => {
    // Texte libre pour le serveur. Un nom interne de JavaScript remplaçait la page par un message d'erreur.
    const categories = ["constructor", "__proto__", "nouvelle"];
    const usage_daily = USAGE.map((r, i) => ({ ...r, category: categories[i % categories.length] }));
    const autre = fr.enums.appCategory.other;
    const ecran = await openConsole(etat({ tables: { usage_daily } }), "screen", BUREAU);
    await ecran.page.getByRole("button", { name: texte(S.periodDays, { count: 7 }), exact: true }).click();
    await tuile(ecran.page).click();
    const lignes = await fenetre(ecran.page).getByRole("listitem").allInnerTexts();
    assert.equal(lignes.length, attendu(USAGE, 7).liste.length);
    assert.ok(lignes.every((l) => l.includes(autre)), lignes.join(" / "));
    await ecran.fermer();
    const vue = await openConsole(etat({ tables: { usage_daily } }), "overview", BUREAU);
    await carte(vue.page).waitFor();
    assert.ok((await vue.page.locator(".app-list li").first().innerText()).includes(autre));
    await vue.fermer();
    ok("la fenêtre et la vue d'ensemble l'affichent dans « Autre », avec une icône neutre");
  });

  // =============================================================================
  // 3. Effacement des historiques
  // =============================================================================
  const alertes = { parent_alerts: [alerte("al-1", LEA, 3), alerte("al-2", LEA, 5), alerte("al-3", HUGO, 6)] };
  const DEFINITIF = fr.erase.confirm.title.replace(" ?", "");
  const boite = (page) => page.locator(".confirm-box");
  const effacer = (page) => boite(page).getByRole("button", { name: new RegExp(DEFINITIF) });
  const bouton = (page, nom) => boite(page).getByRole("button", { name: nom, exact: true });
  const definitif = (count) => texte(fr.erase.confirm.button, { count });
  const toutEffacer = async (page) => {
    await page.getByTestId("alerts-more-menu").locator("summary").click();
    await page.getByRole("menuitem", { name: fr.erase.clear.all }).click();
  };
  const dansLaBoite = (page) => page.evaluate(() => document.activeElement.closest(".confirm-box") !== null);
  async function sansZero(page) {
    const t = await boite(page).innerText();
    assert.doesNotMatch(t, /\b0 élément/, `« 0 élément » affiché : ${t}`);
    return t;
  }

  for (const format of [TELEPHONE, BUREAU]) {
    partie(`3. Effacement — aperçu en échec (${taille(format)})`, async () => {
      const state = etat({ tables: alertes });
      const { page, fermer } = await openConsole(state, "alerts", format);
      await page.locator(".alert-list").first().waitFor();

      // Serveur pas encore à jour : la fonction n'existe pas (404 AVEC le corps de PostgREST).
      state.effacer = ({ json }) => json({ code: "PGRST202", message: "Could not find the function public.history_erase in the schema cache", details: null, hint: null }, 404);
      await toutEffacer(page);
      const msg = boite(page).getByRole("alert");
      await msg.waitFor();
      const precis = (await msg.innerText()).trim();
      assert.equal(precis, fr.errors.serverOutdated);
      assert.equal(await effacer(page).count(), 0, "un bouton d'effacement est proposé sans aperçu");
      assert.deepEqual(await boite(page).getByRole("button").allInnerTexts(), [fr.common.retry, fr.erase.confirm.cancel]);
      await sansZero(page);
      await boite(page).scrollIntoViewIfNeeded();
      await shot(page, "effacement-apercu-echec", format);
      ok(`fonction absente du serveur : « ${precis} », avec « Réessayer » et « Annuler » seulement`);

      state.effacer = ({ couper }) => couper();
      await bouton(page, fr.common.retry).click();
      await boite(page).getByText(fr.errors.network).waitFor();
      assert.ok(await dansLaBoite(page), "le focus est sorti de la boîte après « Réessayer »");
      ok("« Réessayer » relance l'aperçu ; réseau coupé : le message le dit, le focus reste dans la boîte");

      for (const [quoi, reponse] of [
        ["page d'erreur 502", ({ page502 }) => page502()],
        ["erreur 503", ({ json }) => json({ code: "PGRST001", message: "Database connection error", details: null, hint: null }, 503)],
      ]) {
        state.effacer = reponse;
        await bouton(page, fr.common.retry).click();
        await boite(page).getByText(fr.errors.serviceUnavailable).waitFor();
        ok(`panne du serveur (${quoi}) : « ${fr.errors.serviceUnavailable} »`);
      }

      state.effacer = ({ json }) => json(apercu(3));
      await bouton(page, fr.common.retry).click();
      await bouton(page, definitif(3)).waitFor();
      assert.equal(await boite(page).getByRole("alert").count(), 0);
      assert.ok(await dansLaBoite(page), "le focus est sorti de la boîte après « Réessayer »");
      assert.ok(state.erase.every((a) => a.p_dry_run === true));
      ok("« Réessayer » qui réussit : la confirmation normale, avec le bon nombre ; rien n'a été effacé");
      await fermer();
    });
  }

  partie("3 bis. Effacement — calcul en cours, refus, rien à effacer, échec de l'effacement", async () => {
    const state = etat({ tables: alertes });
    const { page, fermer } = await openConsole(state, "alerts", BUREAU);
    await page.locator(".alert-list").first().waitFor();
    /** Réponse retenue jusqu'à ce que l'essai la libère. */
    const retenir = () => { let rendre; const p = new Promise((r) => { rendre = r; }); state.effacer = async ({ json }) => { const corps = await p; return json(corps); }; return rendre; };

    let rendre = retenir();
    await toutEffacer(page);
    await boite(page).getByText(fr.erase.confirm.loading).waitFor();
    assert.doesNotMatch((await boite(page).getByRole("button").allInnerTexts()).join(" "), /\d/, "un nombre est affiché pendant le calcul");
    assert.ok(await effacer(page).isDisabled());
    ok("calcul en cours : bouton désactivé, sans aucun nombre");

    // « Annuler » pendant le calcul : la réponse arrive après, et ne rouvre rien.
    await bouton(page, fr.erase.confirm.cancel).click();
    await boite(page).waitFor({ state: "detached" });
    const recue = page.waitForResponse((r) => r.url().includes("history_erase"));
    rendre(apercu(3));
    await recue;
    await unInstant(page);
    assert.equal(await boite(page).count(), 0, "la réponse tardive rouvre la boîte après « Annuler »");
    ok("une réponse arrivée après « Annuler » est ignorée");

    // Même chose entre deux demandes : la première réponse ne remplace pas la seconde.
    rendre = retenir();
    await toutEffacer(page);
    await boite(page).getByText(fr.erase.confirm.loading).waitFor();
    await bouton(page, fr.erase.confirm.cancel).click();
    state.effacer = ({ json }) => json(apercu(2));
    await toutEffacer(page);
    await bouton(page, definitif(2)).waitFor();
    const tardive = page.waitForResponse((r) => r.url().includes("history_erase"));
    rendre(apercu(9));
    await tardive;
    await unInstant(page);
    assert.equal(await bouton(page, definitif(2)).count(), 1, "l'ancienne réponse a remplacé la nouvelle");
    await bouton(page, fr.erase.confirm.cancel).click();
    ok("la réponse d'une demande abandonnée ne remplace pas celle de la demande en cours");

    state.effacer = ({ json }) => json({ error: "sos_open", kind: "alerts", kept: 1 });
    await toutEffacer(page);
    await boite(page).getByText(fr.erase.refused.sos_open).waitFor();
    assert.ok(await effacer(page).isDisabled());
    assert.doesNotMatch(await effacer(page).innerText(), /\d/);
    await sansZero(page);
    await bouton(page, fr.erase.confirm.cancel).click();
    ok("refus du serveur : bouton présent, désactivé, sans nombre");

    state.effacer = ({ json }) => json(apercu(0));
    await toutEffacer(page);
    await boite(page).getByText(fr.erase.confirm.nothing).waitFor();
    assert.equal(await effacer(page).count(), 0);
    await sansZero(page);
    await bouton(page, fr.erase.confirm.cancel).click();
    ok("rien à effacer : le message seul, sans bouton d'effacement");

    /** Trois éléments comptés, puis un effacement dont la réponse n'arrive pas (réseau coupé). */
    const effacementCoupe = async () => {
      state.effacer = ({ args, json, couper }) => (args.p_dry_run ? json(apercu(3)) : couper());
      await toutEffacer(page);
      await bouton(page, definitif(3)).click();
      await boite(page).getByText(fr.errors.network).waitFor();
    };
    await effacementCoupe();
    assert.ok(await bouton(page, definitif(3)).isEnabled());
    assert.equal(await boite(page).getByRole("alert").count(), 1);
    assert.ok(await dansLaBoite(page), "le focus est sorti de la boîte après l'échec de l'effacement");
    ok("échec de l'effacement lui-même : le message, le bouton garde le bon nombre, le focus reste dans la boîte");

    // Un SOS est déclenché entre les deux essais : le refus remplace l'ancien message.
    state.effacer = ({ json }) => json({ error: "sos_open", kind: "alerts", kept: 1 });
    await bouton(page, definitif(3)).click();
    await boite(page).getByText(fr.erase.refused.sos_open).waitFor();
    assert.deepEqual((await boite(page).getByRole("alert").allInnerTexts()).map(lisse), [lisse(fr.erase.refused.sos_open)]);
    assert.ok(await effacer(page).isDisabled());
    assert.ok(await dansLaBoite(page), "le focus est sorti de la boîte après un refus");
    await bouton(page, fr.erase.confirm.cancel).click();
    ok("échec, puis refus au second essai : seul le refus est affiché");

    // La réponse s'était perdue mais l'effacement avait eu lieu : le second essai ne trouve plus rien.
    await effacementCoupe();
    state.effacer = ({ json }) => json(apercu(0, { dry_run: false }));
    await bouton(page, definitif(3)).click();
    await boite(page).getByText(fr.erase.confirm.nothing).waitFor();
    assert.equal(await effacer(page).count(), 0);
    await sansZero(page);
    assert.equal(await page.getByTestId("dashboard-flash").count(), 0, "« 0 élément effacé » est annoncé");
    assert.ok(await dansLaBoite(page), "le focus est sorti de la boîte quand il n'y a plus rien à effacer");
    ok("déjà effacé au premier essai (réponse perdue) : « Rien à effacer », jamais « 0 élément »");
    await fermer();
  });

  partie("3 ter. Effacement — la confirmation porte sur ce qui a été compté", async () => {
    const children = [TABLES.children[0], { ...TABLES.children[0], id: HUGO, display_name: "Hugo" }];
    const state = etat({ tables: { ...alertes, children } });
    const { page, fermer } = await openConsole(state, "alerts", BUREAU);
    await page.locator(".alert-list").first().waitFor();
    state.effacer = ({ args, json }) => json(apercu(args.p_child_id ? 2 : 3, args.p_dry_run ? {} : { dry_run: false, deleted: args.p_child_id ? 2 : 3 }));
    const filtre = page.getByRole("combobox", { name: new RegExp(`^${fr.views.alerts.filterChild}`) });
    await filtre.selectOption({ label: "Léa" });
    await toutEffacer(page);
    await bouton(page, definitif(2)).waitFor();
    // Le filtre change pendant que la confirmation est affichée : elle parle toujours de Léa.
    await filtre.selectOption("");
    await image(page);
    assert.ok((await boite(page).innerText()).includes(texte(fr.erase.confirm.journal, { name: "Léa" })));
    await bouton(page, definitif(2)).click();
    await page.getByTestId("dashboard-flash").waitFor();
    const [compte, efface] = state.erase;
    assert.equal(compte.p_child_id, LEA);
    assert.equal(efface.p_dry_run, false);
    assert.equal(efface.p_child_id, LEA, "l'effacement porte sur toute la famille alors que l'aperçu n'a compté que Léa");
    ok("filtre changé pendant la confirmation : seul ce qui a été compté est effacé");
    await fermer();
  });

  for (const format of [TELEPHONE, PETIT, LOUPE, BUREAU]) {
    partie(`3 quater. Effacement — cocher ne déplace pas la liste (${taille(format)})`, async () => {
      // Le compteur prenait une ligne de plus : la liste descendait sous le doigt, et l'appui suivant cochait une autre ligne.
      const positions = Array.from({ length: 12 }, (_, i) => ({ ...TABLES.location_fixes[0], id: `pos-${i}`, captured_at: iso(i * 24 * H) }));
      for (const [vue, sorte] of [["location", "locations"]]) {
        const { page, fermer } = await openConsole(etat({ tables: { ...alertes, location_fixes: positions } }), vue, format);
        const barre = page.locator(`.erase-bar[data-erase="${sorte}"]`);
        const lignes = barre.locator("xpath=..").locator("input.row-check:enabled");
        await lignes.nth(1).waitFor();
        // Place de chaque commande dans la barre, et de la première ligne sous elle.
        const places = async () => JSON.stringify(await barre.evaluate((el, ligne) => {
          const haut = el.getBoundingClientRect();
          return [...el.querySelectorAll("input, button, select"), ligne].map((c) => {
            const b = c.getBoundingClientRect();
            return [b.left - haut.left, b.top - haut.top].map(Math.round);
          });
        }, await lignes.first().elementHandle()));
        const avant = await places();
        await lignes.nth(0).check();
        assert.equal(await places(), avant, `${vue} : une ligne cochée`);
        const fond = (c) => c.evaluate((el) => getComputedStyle(el).backgroundColor);
        assert.equal(await fond(barre.getByRole("checkbox")), await fond(page.locator(".row-check:checked")), `${vue} : la case du haut paraît vide`);
        await lignes.nth(1).check();
        assert.equal(await places(), avant, `${vue} : deux lignes cochées`);
        await barre.getByRole("checkbox").check();
        assert.equal(await places(), avant, `${vue} : tout coché`);
        const n = await lignes.count();
        assert.ok(lisse(await barre.innerText()).includes(texte(sorte === "locations" ? fr.erase.selectedDays : fr.erase.selected, { count: n })));
        await fermer();
      }
      // Mode compact (Alertes & Appels) : la barre de sélection est en bas, cocher ne fait pas sauter la liste.
      for (const [vue, selecteurMenu, selecteurLignes] of [
        ["alerts", '[data-testid="alerts-more-menu"] > summary', ".alerts-card input.row-check:enabled"],
        ["calls", '.erase-bar[data-erase="calls"] details.more-menu > summary', '.erase-bar[data-erase="calls"] ~ .tbl-wrap input.row-check:enabled'],
      ]) {
        const { page, fermer } = await openConsole(etat({ tables: alertes }), vue, format);
        if (vue === "calls") {
          await page.locator(".screen-periods").getByTestId("period-more-btn").click();
          await page.locator(".screen-periods").getByTestId("period-more-menu").locator('[data-period="all"]').click();
        }
        await page.locator(selecteurMenu).click();
        await page.getByRole("menuitem", { name: fr.erase.selectMode }).click();
        const lignes = page.locator(selecteurLignes);
        await lignes.nth(1).waitFor();
        const topAvant = await lignes.first().evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY));
        await lignes.nth(0).check();
        assert.equal(await lignes.first().evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY)), topAvant, `${vue} : la liste a bougé`);
        await fermer();
      }
      ok("une, deux, toutes les lignes cochées : ni les boutons ni la liste ne bougent, et le compte est affiché");
    });
  }

  // =============================================================================
  // 4. SOS au-dessus de la fenêtre
  // =============================================================================
  const alarme = (page) => page.locator(".sos-alarm");
  const voir = (page) => alarme(page).getByRole("button", { name: fr.sosAlarm.open });
  const couper = (page) => alarme(page).getByRole("button", { name: fr.sosAlarm.mute });
  const relire = (page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  /** L'alerte est entière à l'écran, rien n'est posé dessus, ses boutons répondent. */
  async function alerteEntiere(page, quoi) {
    const vue = await alarme(page).evaluate((el) => {
      const r = el.getBoundingClientRect();
      const points = [0.02, 0.25, 0.5, 0.75, 0.98].flatMap((x) => [0.08, 0.5, 0.92].map((y) => [r.left + r.width * x, r.top + r.height * y]));
      return { haut: r.top, bas: r.bottom, ecran: innerHeight, caches: points.filter(([x, y]) => !el.contains(document.elementFromPoint(x, y))).length };
    });
    assert.ok(vue.haut >= 0 && vue.bas <= vue.ecran, `${quoi} : l'alerte sort de l'écran ${JSON.stringify(vue)}`);
    assert.equal(vue.caches, 0, `${quoi} : l'alerte est en partie couverte`);
    assert.ok(await touche(voir(page)), `${quoi} : « Voir le SOS » n'est pas atteignable`);
    assert.ok(await touche(couper(page)), `${quoi} : « Couper le son » n'est pas atteignable`);
    return vue;
  }
  /** L'alerte est entière, et la fenêtre, entière elle aussi, commence dessous. */
  async function alertePuisFenetre(page, quoi) {
    const vue = await alerteEntiere(page, quoi);
    const f = await rect(fenetre(page));
    assert.ok(f.haut >= vue.bas, `${quoi} : la fenêtre passe sous l'alerte (${f.haut} < ${vue.bas})`);
    await lisible(page, quoi);
    assert.equal(await fenetre(page).getAttribute("aria-modal"), null, `${quoi} : aria-modal cacherait l'alerte aux lecteurs d'écran`);
  }
  /** Compte, image par image, celles où « Voir le SOS » serait caché ou hors de l'écran. */
  const surveiller = (page) => page.evaluate(() => {
    window.__images = 0; window.__cachees = 0;
    (function tic() {
      const b = document.querySelector(".sos-alarm-actions button");
      if (b && document.querySelector("[role=dialog]")) {
        const r = b.getBoundingClientRect();
        const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        window.__images++;
        if (!e || !b.contains(e)) window.__cachees++;
      }
      requestAnimationFrame(tic);
    })();
  });

  for (const format of [TELEPHONE, PETIT]) {
    for (const [vue, position, ouvreur, nom] of [["screen", "page en haut", tuile, OUVERTURES], ["overview", "page en bas", titreCarte, TITRE]]) {
      for (const dejaLa of [true, false]) {
        const quoi = `${taille(format)}, ${position}, ${dejaLa ? "alerte déjà affichée" : "SOS qui arrive fenêtre ouverte"}`;
        partie(`4. SOS — ${quoi}`, async () => {
          const state = etat({ sos: dejaLa ? [sosActif()] : [] });
          const { page, fermer } = await openConsole(state, vue, format);
          if (dejaLa) await alarme(page).waitFor();
          const o = ouvreur(page);
          await o.waitFor();
          await page.evaluate((bas) => window.scrollTo(0, bas ? document.documentElement.scrollHeight : 0), position === "page en bas");
          await image(page);
          const avant = { y: await scrollY(page), o: await rect(o) };
          await surveiller(page);
          await o.evaluate((el) => el.click());          // sans faire défiler la page
          await page.getByRole("dialog", { name: nom }).waitFor();
          if (!dejaLa) {
            assert.equal(await fenetre(page).getAttribute("aria-modal"), "true");
            state.sos.push(sosActif());
            await relire(page);
            await alarme(page).waitFor();
          }
          await image(page);
          await alertePuisFenetre(page, quoi);
          const [images, cachees] = await page.evaluate(() => [window.__images, window.__cachees]);
          assert.ok(images > 0);
          assert.equal(cachees, 0, `alerte cachée pendant ${cachees} image(s) sur ${images}`);
          ok("alerte entière, au-dessus de tout et utilisable, sans une seule image où elle serait cachée ; la fenêtre commence dessous");

          const vus = [];
          for (let i = 0; i < 8; i++) {
            await page.keyboard.press("Tab");
            vus.push(await page.evaluate(() => {
              const a = document.activeElement;
              const zone = a.closest(".sos-alarm") ? "alerte" : a.closest("[role=dialog]") ? "fenêtre" : "PAGE";
              return `${zone} : ${(a.getAttribute("aria-label") ?? a.textContent).trim().slice(0, 40)}`;
            }));
          }
          for (const b of [`alerte : ${fr.sosAlarm.open}`, `alerte : ${fr.sosAlarm.mute}`, `fenêtre : ${FERMER}`]) assert.ok(vus.includes(b), `Tab n'atteint pas « ${b} » : ${vus.join(" / ")}`);
          assert.ok(!vus.some((v) => v.startsWith("PAGE")), `Tab sort de l'alerte et de la fenêtre : ${vus.join(" / ")}`);
          await alertePuisFenetre(page, quoi);
          ok("Tab passe par « Voir le SOS », « Couper le son » et « Fermer », sans jamais aller derrière");

          await page.keyboard.press("Escape");
          await fenetre(page).waitFor({ state: "detached" });
          await attendreActif(page, o, "l'élément qui a ouvert la fenêtre");
          assert.equal(await styleDuCorps(page), "");
          const apres = await rect(o);
          const bas = (await rect(alarme(page))).bas;
          assert.ok(Math.abs(apres.haut - avant.o.haut) <= 1 || Math.abs(apres.haut - bas) <= 24,
            `la page n'est pas revenue à sa place : ${JSON.stringify({ avant: avant.o, apres, bas })}`);
          if (position === "page en bas") assert.ok(await touche(o), "l'élément qui a ouvert est caché après la fermeture");
          ok("à la fermeture : focus rendu et page revenue à sa place, sous l'alerte");

          await o.evaluate((el) => el.click());
          await fenetre(page).waitFor();
          await image(page);
          await voir(page).click();
          await page.waitForFunction((t) => document.querySelector("main h1")?.textContent === t, fr.dashboard.viewTitle.security);
          assert.equal(await fenetre(page).count(), 0);
          assert.equal(await styleDuCorps(page), "");
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.mouse.move(100, 300);
          await page.mouse.wheel(0, 200);
          await page.waitForFunction(() => window.scrollY > 0);
          ok("« Voir le SOS » ferme la fenêtre, mène à la page Sécurité & SOS et rend son défilement à la page");
          await fermer();
        });
      }
    }
  }

  partie("4 bis. SOS — fin de l'alerte, son coupé et plusieurs SOS, fenêtre ouverte", async () => {
    const state = etat({ sos: [sosActif()] });
    const { page, fermer } = await openConsole(state, "overview", TELEPHONE);
    await alarme(page).waitFor();
    await titreCarte(page).click();
    await fenetre(page).waitFor();
    await couper(page).click();
    await alarme(page).getByRole("button", { name: fr.sosAlarm.unmute }).waitFor();
    assert.equal(await fenetre(page).count(), 1, "« Couper le son » a fermé la fenêtre");
    ok("« Couper le son » agit et laisse la fenêtre ouverte");

    // L'alerte grandit (second SOS) : la fenêtre se décale dessous.
    const seul = (await rect(alarme(page))).bas;
    state.sos.push(sosActif("sos-live-2"));
    await relire(page);
    await page.waitForFunction(() => document.querySelectorAll(".sos-alarm-row").length === 2);
    await image(page);
    const deux = (await rect(alarme(page))).bas;
    assert.ok(deux > seul);
    assert.ok((await rect(fenetre(page))).haut >= deux, "la fenêtre passe sous le second SOS");
    await lisible(page, "deux SOS");
    ok("un second SOS agrandit l'alerte : la fenêtre se décale dessous");

    // Fin des SOS alors que le focus est sur un bouton de l'alerte : il revient dans la fenêtre.
    await voir(page).first().focus();
    for (const s of state.sos) s.status = "resolved";
    await relire(page);
    await alarme(page).waitFor({ state: "detached" });
    await image(page);
    assert.ok(await page.evaluate(() => document.activeElement.closest("[role=dialog]") !== null), "focus perdu à la fin de l'alerte");
    assert.equal(await fenetre(page).getAttribute("aria-modal"), "true");
    assert.ok((await rect(fenetre(page))).haut < seul);
    ok("fin de l'alerte : la fenêtre reprend sa place et garde le focus");

    // Une fenêtre ouverte depuis la page « Sécurité & SOS » elle-même (aucune aujourd'hui) : « Voir le SOS » n'y
    // change pas de page. Imité avec une copie du bouton, que la console ne connaît pas : rien ne change derrière.
    state.sos.push(sosActif("sos-live-3"));
    await relire(page);
    await voir(page).evaluate((b) => b.replaceWith(b.cloneNode(true)));
    await voir(page).click();
    await fenetre(page).waitFor({ state: "detached" });
    assert.equal(await page.locator("main h1").innerText(), fr.dashboard.viewTitle.overview);
    assert.equal(await styleDuCorps(page), "");
    ok("« Voir le SOS » ferme la fenêtre même quand la page derrière ne change pas");
    await fermer();
  });

  partie("4 quater. SOS — l'élément qui a ouvert était tout en haut de l'écran", async () => {
    const state = etat();
    const { page, fermer } = await openConsole(state, "screen", TELEPHONE);
    const o = tuile(page);
    await o.waitFor();
    await o.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 10));
    await o.evaluate((el) => el.click());
    await fenetre(page).waitFor();
    state.sos.push(sosActif());
    await relire(page);
    await alarme(page).waitFor();
    await image(page);
    await page.keyboard.press("Escape");
    await fenetre(page).waitFor({ state: "detached" });
    await attendreActif(page, o, "la tuile");
    const [a, b] = [await rect(alarme(page)), await rect(o)];
    assert.ok(b.haut >= a.bas, `la tuile, qui a le focus, reste sous l'alerte (${b.haut} < ${a.bas})`);
    ok("à la fermeture, la page descend juste assez pour que la tuile ne reste pas sous l'alerte");
    await fermer();
  });

  partie("4 ter. SOS — plus de place sous l'alerte", async () => {
    const state = etat();
    const { page, fermer } = await openConsole(state, "overview", PETIT);
    await titreCarte(page).click();
    await fenetre(page).waitFor();
    state.sos.push(sosActif("sos-1"), sosActif("sos-2"), sosActif("sos-3"));
    await relire(page);
    await fenetre(page).waitFor({ state: "detached" });
    assert.equal(await alarme(page).locator(".sos-alarm-row").count(), 3);
    assert.equal(await styleDuCorps(page), "");
    ok("trois SOS sur un petit écran : la fenêtre se ferme d'elle-même et laisse l'écran à l'alerte");
    await fermer();
  });

  // =============================================================================
  // 5. Petits écrans, droite à gauche, texte à 200 %, clavier, encoche
  // =============================================================================
  const CAS = [
    [PETIT, false], [PETIT, true], [LOUPE, false], [LOUPE, true], [PAYSAGE, false], [PAYSAGE, true], [BUREAU, true],
  ];
  for (const [format, rtl] of CAS) {
    const quoi = `${taille(format)}${rtl ? ", droite à gauche" : ""}`;
    partie(`5. Petits écrans — ${quoi}`, async () => {
      for (const [vue, ouvreur] of [["overview", titreCarte], ["screen", tuile]]) {
        const state = etat();
        const { page, fermer } = await openConsole(state, vue, format, { rtl });
        const o = ouvreur(page);
        await o.scrollIntoViewIfNeeded();
        await image(page);
        const h1 = await rect(page.locator("main h1"));
        const coupe = await o.evaluate((el) => el.scrollWidth - el.clientWidth);
        assert.ok(coupe <= 0, `${quoi}, ${vue} : le texte du bouton qui ouvre dépasse de ${coupe}px`);
        await o.evaluate((el) => el.click());
        await fenetre(page).waitFor();
        await lisible(page, `${quoi}, ${vue}`);
        assert.deepEqual(await rect(page.locator("main h1")), h1, "la page se décale à l'ouverture");
        await shot(page, `petit-${vue}${rtl ? "-rtl" : ""}`, format);
        state.sos.push(sosActif());
        await relire(page);
        await alarme(page).waitFor();
        await image(page);
        const avecSos = `${quoi}, ${vue}, avec SOS`;
        if (format === LOUPE && await fenetre(page).count() === 0) {
          // Écran minuscule : l'alerte, et ce qui est fixe au-dessus d'elle, peuvent ne plus laisser deux
          // lignes à la fenêtre. Elle se ferme alors d'elle-même (4 ter) : l'alerte passe avant elle.
          const vue = await alerteEntiere(page, avecSos);
          assert.ok(vue.ecran - vue.bas < vue.ecran / 2, `${avecSos} : la fenêtre s'est fermée alors qu'il restait de la place`);
        } else await alertePuisFenetre(page, avecSos);
        await shot(page, `petit-${vue}${rtl ? "-rtl" : ""}-sos`, format);
        await fermer();
      }
      ok("les deux fenêtres tiennent dans l'écran, titre et « Fermer » visibles, sans défilement de côté ; avec un SOS, l'alerte reste entière");
    });
  }

  partie("5 quater. Tuiles — l'icône reste dans sa tuile", async () => {
    // À 200 %, deux tuiles par ligne ne laissaient plus de place : le libellé poussait l'icône hors de l'écran.
    for (const [format, rtl] of [[LOUPE, false], [LOUPE, true], [PETIT, false]]) for (const vue of ["overview", "screen", "location", "calls"]) {
      const { page, fermer } = await openConsole(etat(), vue, format, { rtl });
      await page.locator(".tile").first().waitFor();
      const dehors = await page.locator(".tile").evaluateAll((tuiles) => tuiles.flatMap((t) => {
        const c = t.getBoundingClientRect();
        return [...t.querySelectorAll(".tile-label, .tile-ic, .tile-value")].filter((el) => {
          const b = el.getBoundingClientRect();
          return b.left < c.left || b.right > c.right || c.left < 0 || c.right > document.documentElement.clientWidth || el.scrollWidth > el.clientWidth + 1;
        }).map((el) => `${el.className} : ${el.textContent || t.querySelector(".tile-label").textContent}`);
      }));
      assert.deepEqual(dehors, [], `${taille(format)}${rtl ? ", droite à gauche" : ""}, ${vue}`);
      await fermer();
    }
    ok("libellé, icône et chiffre tiennent dans chaque tuile, sur les quatre pages qui en ont");
  });

  partie("5 bis. Clavier du téléphone affiché", async () => {
    // Chromium n'ouvre pas de clavier ici : on réduit la zone visible annoncée au navigateur.
    const avant = () => {
      const vv = Object.assign(new EventTarget(), { width: innerWidth, height: 844, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1 });
      Object.defineProperty(window, "visualViewport", { configurable: true, get: () => vv });
      window.__visible = (o) => { Object.assign(vv, o); vv.dispatchEvent(new Event("resize")); };
    };
    const { page, fermer } = await openConsole(etat(), "overview", TELEPHONE, { avant });
    await titreCarte(page).click();
    await fenetre(page).waitFor();
    const plein = await rect(fenetre(page));
    await page.evaluate(() => window.__visible({ height: 430, offsetTop: 40 }));
    await image(page);
    const reduit = await rect(fenetre(page));
    assert.ok(reduit.haut >= 40 && reduit.bas <= 470, `la fenêtre passe sous le clavier ${JSON.stringify(reduit)}`);
    await lisible(page, "clavier affiché");
    // Zoom à deux doigts : la zone visible rétrécit aussi, mais la fenêtre ne doit pas changer.
    await page.evaluate(() => window.__visible({ height: 422, offsetTop: 100, scale: 2 }));
    await image(page);
    assert.deepEqual(await rect(fenetre(page)), plein);
    ok("la fenêtre se réduit à la zone laissée par le clavier, et ne bouge pas quand on zoome");
    await fermer();
  });

  partie("5 ter. Encoche et coins arrondis de l'écran", async () => {
    for (const [format, insets] of [[TELEPHONE, { top: 59, bottom: 34 }], [PAYSAGE, { left: 59, right: 59, bottom: 21 }]]) {
      const { context, page, fermer } = await openConsole(etat(), "overview", format);
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets });
      await titreCarte(page).click();
      await fenetre(page).waitFor();
      const f = await rect(fenetre(page));
      const e = await ecran(page);
      assert.ok(f.haut >= (insets.top ?? 0) && f.bas <= e.hauteur - (insets.bottom ?? 0) && f.gauche >= (insets.left ?? 0) && f.droite <= e.largeur - (insets.right ?? 0),
        `${taille(format)} : la fenêtre passe sous l'encoche ${JSON.stringify({ f, insets })}`);
      await lisible(page, taille(format));
      await fermer();
    }
    ok("la fenêtre évite l'encoche, en portrait comme en paysage");
  });

  const choix = process.argv.slice(2);
  const file = parties.filter(({ titre }) => !choix.length || choix.some((c) => titre.startsWith(`${c}.`)));
  const enParallele = Math.max(1, Math.min(3, availableParallelism() - 1));
  await Promise.all(Array.from({ length: enParallele }, async () => { while (file.length) await jouer(file.shift()); }));

  if (echecs.length || !passed) {
    console.error(`\n✗ fenêtres : ${echecs.length} partie(s) en échec, ${passed} contrôles réussis\n  - ${echecs.join("\n  - ")}`);
    process.exitCode = 1;
  } else {
    console.log(`\n✓ fenêtres et effacement : ${passed} contrôles réussis`);
  }
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
  rmSync(outDir, { recursive: true, force: true });
}
