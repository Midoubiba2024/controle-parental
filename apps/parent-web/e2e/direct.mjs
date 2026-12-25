#!/usr/bin/env node
/* =============================================================================
   LOT 30 — Parcours de la console : « direct » (console ouverte, relevé du
   téléphone environ chaque minute).              npm run e2e:tous -- direct
   Famille fictive DURAND, enfants Léa (tablette) et Hugo (sans relevé).
     1. Battement tout de suite à l'ouverture, puis toutes les 30 s ; tout de
        suite aussi à l'entrée dans « Règles d'accès » (commandes rapides) et au
        changement d'enfant.
     2. Un relevé arrive : relecture LÉGÈRE seulement (ce que le relevé contient, pas
        l'historique), et la pastille passe « en direct ». Aucun relevé : rien n'est relu.
     3. Page cachée : plus aucun battement ; au retour, battement immédiat.
     4. 10 minutes sans geste : le battement s'arrête, la pastille le dit ; il
        reprend au premier geste (une page qui bouge sous la souris n'en est pas un).
     5. Appli enfant trop ancienne : dit seulement après un signe de vie.
     6. Fonction absente du serveur, réponse vide, panne ou serveur muet : aucun message,
        la pastille garde son texte habituel ; une panne est réessayée, une absence non.
     7. Lecture des données en échec (réseau pas encore revenu) : le battement suivant
        les relit EN ENTIER, et le message d'erreur part seul, sans clignoter.
     8. La pastille tient sans défilement horizontal à 320 px, texte à 200 % et de
        droite à gauche.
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
import { TABLES, RPC, USER, dayKey } from "./fixtures.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE_URL = "https://demo-cocon.supabase.co";
const STORAGE_KEY = "sb-demo-cocon-auth-token";
const FAM = TABLES.families[0].id;
const LEA = TABLES.children[0].id;
const HUGO = "c0a1b2c3-0000-4000-8000-000000000004";
const DEV = TABLES.devices[0].id;
const S = 1000;
const MIN = 60 * S;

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
 * lues ensemble pour un enfant) qui répondent par une erreur.
 */
const DONNEES = ["usage_daily", "device_status", "app_inventory", "comm_events", "devices"];
function serveur({ battement = "ok", declare = true, enPanne = [] } = {}) {
  const etat = { avance: 0, battement, enPanne, battements: [], lectures: [] };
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
    etat.usage.find((u) => u.day === dayKey(0)).total_foreground_ms += 30 * MIN;
    etat.dernierReleve = etat.iso();
    etat.dernierSignal = etat.iso();
  };
  etat.tables = () => ({
    ...TABLES,
    children: [...TABLES.children, { ...TABLES.children[0], id: HUGO, display_name: "Hugo", age_profile: "teen" }],
    usage_daily: etat.usage, device_status: etat.status, app_inventory: etat.applis, comm_events: etat.appels,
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
        if (etat.battement === "vide") return json(null);
        if (etat.battement === "absent") return json({ code: "PGRST202", message: "Could not find the function public.parent_watch_beat" }, 404);
        if (etat.battement === "panne") return json({ message: "indisponible" }, 503);
        if (etat.battement === "muet") return;
        return json({
          valid_ms: 90_000, server_now: etat.iso(),
          devices: args.p_child === LEA
            ? [{ device_id: DEV, last_report_at: etat.dernierReleve, last_seen_at: etat.dernierSignal, direct_ack_at: etat.declare }] : [],
        });
      }
      return json(RPC[fn] ? RPC[fn]() : null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.slice("/rest/v1/".length);
      if (req.method() !== "GET" && req.method() !== "HEAD") return json([], 201);
      etat.lectures.push({ table, params: url.searchParams });
      if (etat.enPanne.includes(table)) return json({ message: "indisponible" }, 500);
      let rows = etat.tables()[table] ?? [];
      for (const [k, v] of url.searchParams) {
        if (["select", "order", "limit"].includes(k)) continue;
        if (v.startsWith("eq.")) rows = rows.filter((r) => r[k] === undefined || String(r[k]) === v.slice(3));
        if (v.startsWith("gte.")) rows = rows.filter((r) => r[k] === undefined || r[k] >= v.slice(4));
        if (v.startsWith("gt.")) rows = rows.filter((r) => r[k] === undefined || r[k] > v.slice(3));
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
  const context = await browser.newContext({ locale: "fr-FR", timezoneId: "Europe/Paris", reducedMotion: "reduce", viewport, deviceScaleFactor: 2 });
  await simulerReseau(context, etat);
  await context.addInitScript(([k, s, v, droite]) => {
    localStorage.setItem(k, s);
    if (!localStorage.getItem("cp.view")) localStorage.setItem("cp.view", v);
    // Page cachée ou visible, au choix de l'essai (le navigateur d'essai est toujours « visible »).
    let visible = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visible });
    window.montrer = (oui) => { visible = oui ? "visible" : "hidden"; document.dispatchEvent(new Event("visibilitychange")); };
    if (droite) document.addEventListener("DOMContentLoaded", () => { document.documentElement.dir = "rtl"; });
  }, [STORAGE_KEY, JSON.stringify(session()), vue, rtl]);
  const page = await context.newPage();
  const erreurs = [];
  page.on("pageerror", (e) => erreurs.push(String(e)));
  await page.clock.install();
  await page.goto(base);
  await page.waitForSelector(vu);
  await page.waitForLoadState("networkidle").catch(() => {});
  return { context, page, erreurs, pastille: page.locator(".status-pill") };
}

/** Avance l'heure de la page ET celle du serveur, puis laisse les réponses arriver. */
async function avancer(page, etat, ms) {
  etat.avance += ms;
  await page.clock.runFor(ms);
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
const texte = async (l) => (await l.innerText()).replace(/\s+/g, " ").trim();
const tables = (etat) => new Set(etat.lectures.map((l) => l.table));

try {
  // --- 1 et 2. Battement, relevé qui arrive, relecture légère -------------------------------
  {
    const etat = serveur();
    const { context, page, erreurs, pastille } = await ouvrir(etat);
    assert.deepEqual(etat.battements, [{ enfant: LEA, rapide: false }]);
    ok("ouverture : un battement tout de suite, pour l'enfant affiché, sans commandes rapides");
    assert.equal(await texte(pastille), "Appareil de Léa · relevé il y a 8 min Direct demandé : pas encore de nouveau relevé.");
    ok("la pastille dit « demandé, pas encore de nouveau relevé », sans heure annoncée ni cause supposée");
    await pastille.screenshot({ path: join(shots, "1-demande.png") });

    etat.lectures.length = 0;
    await avancer(page, etat, 30 * S);
    assert.equal(etat.battements.length, 2);
    assert.equal(etat.lectures.filter((l) => ["usage_daily", "device_status", "app_inventory", "comm_events"].includes(l.table)).length, 0);
    ok("30 s après : deuxième battement ; aucun relevé nouveau, donc rien n'est relu");

    const total = () => page.locator(".tile-value").first().innerText();
    const avant = await total();
    // Depuis l'ouverture : une application installée, une autre retirée, un appel passé.
    const [retiree] = etat.applis;
    retiree.removed_at = etat.iso();
    etat.applis.push({ ...retiree, id: "inv-neuve", package_name: "fr.exemple.neuve", app_label: "Appli toute neuve", first_seen_at: etat.iso(), removed_at: null });
    etat.appels.push({ ...etat.appels[0], id: "call-neuf", occurred_at: etat.iso(2 * MIN), created_at: etat.iso() });
    etat.releve();
    await avancer(page, etat, 30 * S);
    await attendre(async () => /en direct, environ chaque minute/.test(await texte(pastille)), "pastille « en direct »");
    assert.match(await texte(pastille), /^Appareil de Léa · relevé (à l’instant|il y a 1 min) · en direct, environ chaque minute$/);
    assert.doesNotMatch(await pastille.getAttribute("class"), /stale/);
    ok("un relevé arrive : la pastille passe « en direct »");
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
    await attendre(async () => await page.locator(".tbl tbody tr").count() === etat.appels.length, "nouvel appel");
    ok("l'application installée apparaît, celle qui a été retirée disparaît, le nouvel appel s'ajoute");

    // Le téléphone s'endort après avoir répondu : la pastille ne dit pas qu'il n'a « pas répondu ».
    await avancer(page, etat, 5 * MIN);
    assert.match(await texte(pastille), /^Appareil de Léa · relevé il y a \d+ min Direct demandé : pas encore de nouveau relevé\.$/);
    ok("plus aucun relevé après une réponse : même phrase, toujours vraie");

    // Règles d'accès : battement immédiat avec les commandes rapides.
    let n = etat.battements.length;
    await page.locator('.sidebar .nav-item', { hasText: "Règles d’accès" }).click();
    await attendre(() => etat.battements.length > n, "battement à l'entrée dans Règles d'accès");
    assert.deepEqual(etat.battements.at(-1), { enfant: LEA, rapide: true });
    ok("entrée dans « Règles d'accès » : battement immédiat, commandes rapides demandées");
    await avancer(page, etat, 30 * S);
    assert.equal(etat.battements.at(-1).rapide, true);
    n = etat.battements.length;
    await page.locator('.sidebar .nav-item', { hasText: "Vue d’ensemble" }).click();
    await attendre(() => etat.battements.length > n, "battement à la sortie");
    assert.equal(etat.battements.at(-1).rapide, false);
    ok("en quittant la page, les battements ne demandent plus les commandes rapides");

    // Autre enfant : battement immédiat pour lui, et plus pour Léa.
    n = etat.battements.length;
    await page.locator("#child-picker").selectOption(HUGO);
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
    assert.match(await texte(pastille), /Direct demandé/);
    assert.deepEqual(erreurs, []);
    await context.close();
  }

  // --- 4. Dix minutes sans geste ------------------------------------------------------------
  {
    const etat = serveur();
    const { context, page, erreurs, pastille } = await ouvrir(etat);
    await avancer(page, etat, 9 * MIN);
    const actif = etat.battements.length;
    assert.ok(actif >= 18, `${actif} battements en 9 min`);
    await avancer(page, etat, 2 * MIN);
    const arret = etat.battements.length;
    await avancer(page, etat, 10 * MIN);
    assert.equal(etat.battements.length, arret);
    ok(`10 minutes sans geste : le battement s'arrête (${arret} battements, puis plus aucun)`);
    assert.match(await texte(pastille), /Direct en pause : 10 min sans geste\. Il reprend au premier geste\.$/);
    ok("la pastille le dit, sur une ligne discrète");
    await pastille.screenshot({ path: join(shots, "3-pause.png") });
    await page.evaluate(() => window.dispatchEvent(new PointerEvent("pointermove", { movementX: 0, movementY: 0 })));
    await page.waitForTimeout(200);
    assert.equal(etat.battements.length, arret);
    ok("la page qui bouge sous une souris immobile ne relance rien");
    await page.keyboard.press("Tab");
    await attendre(() => etat.battements.length === arret + 1, "battement au premier geste");
    await attendre(async () => !/en pause/.test(await texte(pastille)), "ligne « en pause » retirée");
    ok("premier geste : battement immédiat, la ligne disparaît");
    await avancer(page, etat, 9 * MIN);
    await page.mouse.move(200, 200);
    await page.mouse.move(260, 240);
    const m = etat.battements.length;
    await avancer(page, etat, 5 * MIN);
    assert.equal(etat.battements.length, m + 10);
    ok("chaque geste repousse la pause de 10 minutes");
    await avancer(page, etat, 6 * MIN);
    assert.match(await texte(pastille), /Direct en pause/);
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
    assert.match(await texte(pastille), /Direct demandé/);
    ok("appli jamais déclarée mais téléphone muet : la console n'accuse pas l'appli");
    etat.dernierSignal = etat.iso();
    await avancer(page, etat, 60 * S);
    assert.match(await texte(pastille), /^Appareil de Léa · relevé il y a \d+ min · prochain vers \d{2}:\d{2} Appli enfant trop ancienne pour le mode direct\.$/);
    ok("signe de vie sans déclaration : « appli enfant trop ancienne pour le mode direct », prochain relevé à la fréquence habituelle");
    await pastille.screenshot({ path: join(shots, "4-trop-ancienne.png") });
    assert.deepEqual(erreurs, []);
    await context.close();
  }

  // --- 6. Serveur sans la fonction, réponse vide, panne -------------------------------------
  for (const [battement, quoi] of [["vide", "réponse vide"], ["absent", "fonction absente (PGRST202)"]]) {
    const etat = serveur({ battement });
    const { context, page, erreurs, pastille } = await ouvrir(etat);
    await avancer(page, etat, 3 * MIN);
    await page.locator('.sidebar .nav-item', { hasText: "Règles d’accès" }).click();
    await page.evaluate(() => { window.montrer(false); window.montrer(true); });
    await page.waitForTimeout(300);
    assert.equal(etat.battements.length, 1);
    assert.match(await texte(pastille), /^Appareil de Léa · relevé il y a \d+ min · prochain vers \d{2}:\d{2}$/);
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
    assert.match(await texte(pastille), /prochain vers \d{2}:\d{2}$/);
    etat.battement = "ok";
    await avancer(page, etat, 30 * S);
    assert.match(await texte(pastille), /Direct demandé/);
    etat.battement = "panne";
    await avancer(page, etat, 2 * MIN);
    assert.doesNotMatch(await texte(pastille), /[Dd]irect/);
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
    await attendre(async () => /en direct/.test(await texte(pastille)), "pastille « en direct »");
    etat.battement = "muet";
    const n = etat.battements.length;
    await avancer(page, etat, 2 * MIN);
    assert.equal(etat.battements.length, n + 4);
    await attendre(async () => !/[Dd]irect/.test(await texte(pastille)), "plus rien sur le direct, serveur muet");
    etat.battement = "ok";
    await avancer(page, etat, 30 * S);
    assert.match(await texte(pastille), /Direct demandé/);
    assert.equal(await page.locator(".msg.error").count(), 0);
    assert.deepEqual(erreurs, []);
    ok("serveur muet (aucune réponse) : la pastille ne reste pas « en direct », puis tout reprend");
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
    assert.match(await texte(pastille), /^Appareil de Léa · relevé il y a \d+ min/);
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

  // --- 8. Petits écrans, texte à 200 %, droite à gauche -------------------------------------
  // [dejaLa] : défilement horizontal connu SANS la pastille (à 195 px, les trois boutons de
  // l'en-tête sont plus larges que l'écran) ; la pastille ne doit rien y ajouter.
  for (const [nom, viewport, { rtl = false, dejaLa = false } = {}] of [
    ["320", { width: 320, height: 640 }], ["telephone", { width: 390, height: 844 }],
    ["200pc-portrait", { width: 195, height: 422 }, { dejaLa: true }], ["200pc-paysage", { width: 640, height: 400 }],
    ["rtl", { width: 390, height: 844 }, { rtl: true }],
  ]) {
    const etat = serveur();
    const { context, page, pastille } = await ouvrir(etat, { viewport, rtl });
    const verifier = async (cas) => {
      const m = await page.evaluate(() => {
        const e = document.documentElement;
        const p = document.querySelector(".status-pill");
        const t = p.querySelector(".txt").getBoundingClientRect(), b = p.getBoundingClientRect();
        const avec = e.scrollWidth - e.clientWidth;
        p.style.display = "none";
        const sans = e.scrollWidth - e.clientWidth;
        p.style.display = "";
        return { avec, sans, coupe: p.scrollWidth - p.clientWidth, haut: t.top - b.top, bas: b.bottom - t.bottom };
      });
      assert.ok(m.avec <= (dejaLa ? m.sans : 0), `${nom}, ${cas} : défilement horizontal de ${m.avec} px (${m.sans} sans la pastille)`);
      assert.ok(m.coupe <= 0 && m.haut >= 0 && m.bas >= 0, `${nom}, ${cas} : texte hors de la pastille ${JSON.stringify(m)}`);
      await page.screenshot({ path: join(shots, `5-${nom}-${cas}.png`) });
    };
    await verifier("demande");
    etat.releve();
    await avancer(page, etat, 30 * S);
    await attendre(async () => /en direct/.test(await texte(pastille)), "en direct");
    await verifier("en-direct");
    await avancer(page, etat, 11 * MIN);
    await attendre(async () => /en pause/.test(await texte(pastille)), "en pause");
    await verifier("pause");
    await context.close();
  }
  ok("320 px, téléphone, texte à 200 % (portrait et paysage) et droite à gauche : pastille entière, aucun défilement horizontal ajouté");

  console.log(`direct : ${passed} contrôles OK`);
} finally {
  await browser.close();
  await server.close();
  rmSync(outDir, { recursive: true, force: true });
}
