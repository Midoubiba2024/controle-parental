#!/usr/bin/env node
/* =============================================================================
   LOT 25 — Parcours de la console : effacer tout ou partie d'un historique.
                                                   npm run e2e:effacer
   Famille fictive DURAND, enfant Léa : 8 SOS de test clos + 1 SOS « Aide en
   route », et des alertes.
     1. Historique SOS : la case du SOS en cours est désactivée (raison donnée) ;
        sélection partielle → confirmation (nombre, « définitif », ce qui part
        avec, export proposé) → seuls les SOS choisis sont envoyés au serveur.
     2. « Tout effacer » (« Tout ») : l'aperçu annonce le SOS en cours conservé ;
        après confirmation il ne reste que lui.
     3. Refus pour un SOS en cours : le serveur refuse (sos_open), la console le
        dit et n'efface rien ; « Annuler » ne déclenche aucun effacement.
     4. Alertes : « Tout sélectionner (sur ce filtre) » ne prend que les alertes
        du filtre en cours.
   Réseau : Supabase est servi par des fixtures (e2e/fixtures.mjs) et par un
   serveur simulé de history_erase ; rien ne sort.
   ============================================================================= */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { TABLES, RPC, USER } from "./fixtures.mjs";
import { ouvrirReglages } from "./lib/reglages.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE_URL = "https://demo-cocon.supabase.co";
const STORAGE_KEY = "sb-demo-cocon-auth-token";
const FAM = TABLES.families[0].id;
const CHILD = TABLES.children[0].id;
const DEV = TABLES.devices[0].id;
const H = 3600_000;
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();

const outDir = mkdtempSync(join(tmpdir(), "cocon-effacer-"));
// Captures gardées si E2E_CAPTURES désigne un dossier (CI : artefact) ; sinon jetées avec le build.
const shots = process.env.E2E_CAPTURES || outDir;
mkdirSync(shots, { recursive: true });
process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
console.log("→ build (dossier temporaire)…");
await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: "warn", build: { outDir }, preview: { port: 4185, strictPort: false, open: false } });
const base = server.resolvedUrls.local[0];
const executablePath = process.env.PW_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const browser = await chromium.launch({ executablePath, args: ["--lang=fr-FR"] });

let passed = 0;
const ok = (msg) => { passed++; console.log(`  ✓ ${msg}`); };

function session(userOver = {}) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aud: "authenticated", exp, email: USER.email, aal: "aal1", amr: [{ method: "password", timestamp: exp - 60 }] })}.c2lnbmF0dXJl`;
  return { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "refresh-factice", user: { ...USER, ...userOver } };
}

function alertRow(id, type, sosId, hoursAgo) {
  return {
    id, family_id: FAM, child_id: CHILD, device_id: DEV, type, severity: type === "sos" ? "critical" : "info",
    source_table: sosId ? "sos_events" : "requests", source_id: sosId ?? `rq-${id}`, detail: {}, repeat_count: 1,
    occurred_at: iso(hoursAgo * H), last_occurred_at: iso(hoursAgo * H), created_at: iso(hoursAgo * H),
    push_state: "sent", push_skip_reason: null, push_targets: 1, push_sent: 1, first_notified_at: iso(hoursAgo * H),
    parent_alert_reads: [{ read_at: iso(0) }],
  };
}

/** Serveur simulé : mêmes règles que public.history_erase (0086) pour ce qui est essayé ici. */
function serverState() {
  const sos = [];
  for (let i = 1; i <= 8; i++) {
    sos.push({ id: `sos-test-${i}`, family_id: FAM, child_id: CHILD, device_id: DEV, status: "resolved", message: null,
      started_at: iso((24 * i + 2) * H), acked_by: null, acked_at: null, ended_at: iso((24 * i + 1) * H) });
  }
  sos.unshift({ id: "sos-en-cours", family_id: FAM, child_id: CHILD, device_id: DEV, status: "acked", message: null,
    started_at: iso(0.1 * H), acked_by: USER.id, acked_at: iso(0.05 * H), ended_at: null });
  const alerts = [
    alertRow("al-sos", "sos", "sos-en-cours", 0.1),
    alertRow("al-fin-1", "sos_ended", "sos-test-1", 25),
    alertRow("al-fin-2", "sos_ended", "sos-test-2", 49),
    alertRow("al-dem-1", "request", null, 3),
    alertRow("al-dem-2", "request", null, 5),
  ];
  return { sos, alerts, erase: [] };
}

function erase(state, args) {
  const open = (s) => s.status !== "resolved";
  const isAlerts = args.p_kind === "alerts";
  const rows = isAlerts ? state.alerts : state.sos;
  const prot = isAlerts ? (a) => a.source_table === "sos_events" && state.sos.some((s) => s.id === a.source_id && open(s)) : open;
  let target;
  if (args.p_ids) target = rows.filter((r) => args.p_ids.includes(r.id));
  else if (args.p_all) target = rows;
  else target = rows.filter((r) => Date.parse(r.started_at ?? r.created_at) < Date.now() - args.p_older_than_days * 24 * H);
  const kept = target.filter(prot).length;
  if (args.p_ids && kept > 0) return { error: "sos_open", kind: args.p_kind, kept };
  const ids = target.filter((r) => !prot(r)).map((r) => r.id);
  const linked = isAlerts ? {} : { positions: 3 * ids.length, photos: ids.length ? 1 : 0, notes: 2 * ids.length,
    alerts: state.alerts.filter((a) => ids.includes(a.source_id)).length };
  if (!args.p_dry_run) {
    if (isAlerts) state.alerts = state.alerts.filter((a) => !ids.includes(a.id));
    else { state.sos = state.sos.filter((s) => !ids.includes(s.id)); state.alerts = state.alerts.filter((a) => !ids.includes(a.source_id)); }
  }
  return { kind: args.p_kind, scope: args.p_ids ? "selection" : args.p_all ? "all" : "older_than", count: ids.length, kept,
    linked, dry_run: !!args.p_dry_run, deleted: args.p_dry_run ? 0 : ids.length };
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
    if (path.startsWith("/auth/v1/user")) return json({ ...USER, ...(state.userOver ?? {}), user_metadata: { mfa_offer_seen_at: USER.user_metadata?.mfa_offer_seen_at } });
    if (path.startsWith("/auth/v1/token")) return json(session());
    if (path.startsWith("/rest/v1/rpc/")) {
      const fn = path.split("/").pop();
      const args = body();
      if (fn === "history_erase") { state.erase.push(args); return json(erase(state, args)); }
      if (fn === "alerts_unread_count") return json(0);
      if (state.rpc?.[fn]) return json(state.rpc[fn](args));
      return json(RPC[fn] ? RPC[fn]() : null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.slice("/rest/v1/".length);
      if (req.method() !== "GET" && req.method() !== "HEAD") return json([], 201);
      let rows = TABLES[table] ?? [];
      if (table === "sos_events") {
        rows = state.sos;
        const statuses = url.searchParams.get("status");
        if (statuses?.startsWith("in.")) rows = rows.filter((r) => statuses.includes(r.status));
      }
      if (table === "parent_alerts") rows = state.alerts;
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

async function openConsole(state, view, viewport = { width: 1280, height: 900 }, { userOver = {}, hash = "" } = {}) {
  const context = await browser.newContext({ locale: "fr-FR", timezoneId: "Europe/Paris", reducedMotion: "reduce", viewport });
  await mockNetwork(context, state);
  await context.addInitScript(([k, s, v]) => { localStorage.setItem(k, s); localStorage.setItem("cp.view", v); },
    [STORAGE_KEY, JSON.stringify(session(userOver)), view]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base + hash);
  await page.waitForSelector("main h1");
  await page.waitForLoadState("networkidle").catch(() => {});
  if (view === "settings") await ouvrirReglages(page, "sos");
  // Ces essais portent sur toutes les alertes : la page s'ouvre sur les non lues.
  if (view === "alerts") await page.getByRole("button", { name: "Toutes", exact: true }).click();
  return { context, page, errors };
}

try {
  // --- 1. Historique SOS : sélection partielle -----------------------------------
  {
    const state = serverState();
    const { context, page, errors } = await openConsole(state, "security");
    const card = page.locator("#sos-history");
    await card.waitFor();
    const checks = card.locator("tbody input.row-check");
    assert.equal(await checks.count(), 9);
    assert.equal(await card.locator("tbody input.row-check:disabled").count(), 1);
    const reason = await card.locator("tbody input.row-check:disabled").getAttribute("aria-label");
    assert.match(reason, /SOS en cours : clôturez-le d’abord/);
    ok("9 SOS listés ; la case du SOS « Aide en route » est désactivée, avec sa raison");
    assert.match(await card.innerText(), /Un SOS en cours \(actif ou « Aide en route »\) ne s’efface pas/);
    ok("la phrase « ce qui ne s'efface pas » est affichée sous la barre");

    const enabled = card.locator("tbody input.row-check:not(:disabled)");
    await enabled.nth(0).check();
    await enabled.nth(1).check();
    assert.match(await card.locator(".erase-tools").innerText(), /2 éléments sélectionnés/);
    await card.getByRole("button", { name: "Supprimer la sélection" }).click();
    const box = card.locator(".confirm-box");
    await box.getByText("Effacer définitivement ?").waitFor();
    await box.getByText(/2 éléments seront effacés \(SOS\)/).waitFor();
    const text = await box.innerText();
    assert.match(text, /C’est définitif : rien ne pourra être récupéré/);
    assert.match(text, /6 positions du SOS/);
    assert.match(text, /4 messages de l’enfant/);
    assert.match(text, /1 photo/);
    assert.match(text, /Léa verra dans « Mon journal »/);
    assert.ok(await box.getByRole("button", { name: /Exporter avant d’effacer/ }).isVisible());
    await card.screenshot({ path: join(shots, "effacer-sos-confirmation.png") });
    ok("confirmation : nombre, « définitif », ce qui part avec (positions, messages, photo), journal de Léa, export proposé");
    const dry = state.erase.at(-1);
    assert.equal(dry.p_dry_run, true);
    assert.deepEqual([...dry.p_ids].sort(), ["sos-test-1", "sos-test-2"]);
    assert.equal(state.sos.length, 9);
    ok("l'aperçu n'efface rien (p_dry_run) et ne porte que les 2 SOS choisis");

    await box.getByRole("button", { name: "Effacer définitivement 2 éléments" }).click();
    await card.getByText("2 éléments effacés.").waitFor();
    await page.getByTestId("dashboard-flash").getByText("2 éléments effacés.").waitFor();
    const real = state.erase.at(-1);
    assert.equal(real.p_dry_run, false);
    assert.equal(real.p_kind, "sos");
    assert.equal(real.p_child_id, CHILD);
    await page.waitForFunction(() => document.querySelectorAll("#sos-history tbody input.row-check").length === 7);
    ok("après confirmation : 2 SOS effacés côté serveur, la liste en montre 7");
    await page.screenshot({ path: join(shots, "effacer-sos-selection.png"), fullPage: true });
    assert.deepEqual(errors, []);
    await context.close();
  }

  // --- 2. « Tout effacer » : le SOS en cours est conservé ------------------------
  {
    const state = serverState();
    const { context, page, errors } = await openConsole(state, "security");
    const card = page.locator("#sos-history");
    await card.waitFor();
    await card.getByLabel("Période à effacer").selectOption("all");
    await card.getByRole("button", { name: "Tout effacer…" }).click();
    const box = card.locator(".confirm-box");
    await box.getByText(/8 éléments seront effacés \(SOS\)/).waitFor();
    assert.match(await box.innerText(), /1 élément protégé est conservé/);
    ok("« Tout » : 8 SOS clos annoncés, le SOS en cours annoncé conservé");
    await box.getByRole("button", { name: "Annuler" }).click();
    assert.equal(state.erase.filter((a) => !a.p_dry_run).length, 0);
    assert.equal(state.sos.length, 9);
    ok("« Annuler » : aucun effacement envoyé");
    await card.getByRole("button", { name: "Tout effacer…" }).click();
    await box.getByRole("button", { name: "Effacer définitivement 8 éléments" }).click();
    await card.getByText("8 éléments effacés.").waitFor();
    await page.waitForFunction(() => document.querySelectorAll("#sos-history tbody input.row-check").length === 1);
    assert.deepEqual(state.sos.map((s) => s.id), ["sos-en-cours"]);
    assert.equal(state.erase.at(-1).p_all, true);
    ok("après « Tout effacer » il ne reste que le SOS en cours");
    assert.deepEqual(errors, []);
    await context.close();
  }

  // --- 3 bis. Liste vidée entièrement : la liste se vide, le résultat reste affiché
  {
    const state = serverState();
    state.sos = state.sos.filter((s) => s.status === "resolved");
    state.alerts = state.alerts.filter((a) => a.id !== "al-sos");
    const { context, page, errors } = await openConsole(state, "alerts");
    await page.locator(".alert-list").first().waitFor();
    await page.getByTestId("alerts-more-menu").locator("summary").click();
    await page.getByRole("menuitem", { name: "Tout effacer…" }).click();
    await page.locator(".confirm-box").getByRole("button", { name: "Effacer définitivement 4 éléments" }).click();
    await page.getByTestId("dashboard-flash").getByText("4 éléments effacés.").waitFor();
    await page.waitForFunction(() => document.querySelectorAll(".alert-item").length === 0);
    assert.equal(state.alerts.length, 0);
    ok("liste vidée entièrement : plus aucune alerte, le résultat reste affiché en haut de la page");
    assert.deepEqual(errors, []);
    await context.close();
  }

  // --- 3 ter. « Tout effacer… » efface tout, même des alertes d'aujourd'hui --------
  // En mode compact (Lot A4), la période se choisit dans la fenêtre de confirmation.
  {
    const state = serverState();
    state.sos = state.sos.filter((s) => s.status === "resolved");
    state.alerts = state.alerts.filter((a) => a.id !== "al-sos");
    const { context, page, errors } = await openConsole(state, "alerts");
    await page.locator(".alert-list").first().waitFor();
    const ouvrirTout = async () => {
      await page.getByTestId("alerts-more-menu").locator("summary").click();
      await page.getByRole("menuitem", { name: "Tout effacer…" }).click();
    };
    const box = page.locator(".confirm-box");
    await ouvrirTout();
    const periode = box.getByLabel("Période à effacer");
    assert.equal(await periode.inputValue(), "all");
    await box.getByText(/4 éléments seront effacés \(alertes\)/).waitFor();
    assert.equal(await box.getByText(/Le filtre de la page ne compte pas ici/).count(), 0);
    ok("sans rien choisir, « Tout effacer… » compte toutes les alertes, même récentes");

    await periode.selectOption("older30");
    await box.getByText("Rien n’a plus de 30 jours. Pour effacer le reste, choisissez « Tout ».").waitFor();
    assert.equal(await box.getByRole("button", { name: /Effacer définitivement/ }).count(), 0);
    await page.screenshot({ path: join(shots, "effacer-rien-d-ancien.png"), fullPage: true });
    await periode.selectOption("older7");
    await box.getByText(/^Rien n’a plus de 7 jours\./).waitFor();
    await box.getByRole("button", { name: "Annuler" }).click();
    ok("période choisie dans la confirmation : rien d'assez ancien l'explique et indique « Tout »");

    await page.getByLabel("Type").selectOption("request");
    await ouvrirTout();
    await box.getByText(/4 éléments seront effacés/).waitFor();
    await box.getByText("Le filtre de la page ne compte pas ici : ce qu’il cache sera effacé aussi.").waitFor();
    assert.equal(state.erase.filter((a) => !a.p_dry_run).length, 0);
    ok("un filtre est posé : la confirmation prévient que « Tout » emporte aussi ce qu'il cache");
    assert.deepEqual(errors, []);
    await context.close();
  }

  // --- 3 quater. Seul un SOS en cours a plus de 7 jours : il est annoncé conservé --
  {
    const state = serverState();
    state.alerts = [alertRow("al-sos", "sos", "sos-en-cours", 24 * 9)];
    const { context, page, errors } = await openConsole(state, "alerts");
    await page.locator(".alert-list").first().waitFor();
    await page.getByTestId("alerts-more-menu").locator("summary").click();
    await page.getByRole("menuitem", { name: "Tout effacer…" }).click();
    const box = page.locator(".confirm-box");
    await box.getByLabel("Période à effacer").selectOption("older7");
    await box.getByText("Rien à effacer pour ce choix.").waitFor();
    await box.getByText("1 élément protégé est conservé.").waitFor();
    ok("seule une alerte protégée est assez ancienne : elle est annoncée conservée");
    assert.deepEqual(errors, []);
    await context.close();
  }

  // --- 3 et 4. Alertes : filtre + mode Sélectionner (A4), et SOS épinglé protégé ----
  {
    const state = serverState();
    const { context, page, errors } = await openConsole(state, "alerts");
    await page.locator(".alert-list").first().waitFor();
    // Par défaut aucune case à cocher ; le SOS en cours est épinglé en haut.
    assert.equal(await page.locator(".alert-item input.row-check").count(), 0);
    await page.getByTestId("alerts-pinned-sos").waitFor();
    await page.getByLabel("Type").selectOption("request");
    await page.getByTestId("alerts-more-menu").locator("summary").click();
    await page.getByRole("menuitem", { name: "Sélectionner" }).click();
    const bar = page.getByTestId("alerts-selection-bar");
    await bar.locator('input[type="checkbox"]').check();
    await bar.getByRole("button", { name: "Supprimer" }).click();
    await page.locator(".confirm-box").getByText(/2 éléments seront effacés \(alertes\)/).waitFor();
    assert.deepEqual([...state.erase.at(-1).p_ids].sort(), ["al-dem-1", "al-dem-2"]);
    ok("Alertes : mode Sélectionner ne prend que les 2 demandes du filtre");
    await page.locator(".confirm-box").getByRole("button", { name: "Annuler" }).click();

    // Le SOS en cours épinglé n'a aucune case à cocher : protégé, impossible à sélectionner.
    await page.getByLabel("Type").selectOption("sos");
    assert.equal(await page.getByTestId("alerts-pinned-sos").locator("input.row-check").count(), 0);
    assert.ok(state.alerts.some((a) => a.id === "al-sos"));
    assert.equal(state.erase.filter((a) => !a.p_dry_run).length, 0);
    ok("SOS en cours épinglé : aucune case à cocher, rien d'effacé");
    await page.screenshot({ path: join(shots, "effacer-alertes-refus.png"), fullPage: true });
    assert.deepEqual(errors, []);
    await context.close();
  }

  // --- 5. Petit écran : la barre tient sans défilement horizontal et 1re alerte visible
  for (const view of ["security", "alerts"]) {
    const state = serverState();
    if (view === "alerts") state.sos = state.sos.filter((s) => s.status === "resolved");
    const { context, page, errors } = await openConsole(state, view, { width: 375, height: 667 });
    if (view === "security") {
      await page.getByText("Tout sélectionner (sur ce filtre)").first().waitFor();
    } else {
      await page.locator(".alert-item").first().waitFor();
      const firstBox = await page.locator(".alert-item").first().boundingBox();
      assert.ok(firstBox && firstBox.y < 667 - 40, `Alertes 375×667 : 1re alerte hors du premier écran (y=${firstBox?.y})`);
    }
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(over <= 0, `${view} : défilement horizontal de ${over}px à 375 px`);
    await page.screenshot({ path: join(shots, `effacer-${view}-375.png`), fullPage: true });
    ok(`${view} : aucun défilement horizontal à 375 px${view === "alerts" ? " et 1re alerte visible sans défiler" : ""}`);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // --- 9. Ajout au LOT 25 : numéros de portable sur UNE ligne (Réglages → SOS) -----
  {
    const phone = (id, label, num, verified) => ({ id, label, phone: num, verified, sms_enabled: true, whatsapp_enabled: false,
      show_to_child: true, channels: {} });
    const overview = {
      sms_ready: true, whatsapp_ready: true, function_configured: true, probed_at: null, terms_ok: true,
      episode_cap: 10, daily_cap: 30, sms_cost_cents: 8, whatsapp_cost_cents: 6, month_sms: 0, month_whatsapp: 0,
      phones: [phone("ph-1", "Papa portable", "+33639980002", false), phone("ph-2", "Maman travail", "+33639980001", true)],
    };
    for (const width of [320, 360, 375, 390]) {
      const state = { ...serverState(), rpc: { sos_relay_overview: () => overview } };
      const { context, page, errors } = await openConsole(state, "settings", { width, height: 900 });
      const nums = page.getByTestId("relay-phone-number");
      await nums.first().waitFor();
      await page.getByTestId("relay-phone").first().scrollIntoViewIfNeeded();
      await page.getByTestId("relay-phone").first().screenshot({ path: join(shots, `numeros-${width}.png`) });
      for (let i = 0; i < await nums.count(); i++) {
        const n = nums.nth(i);
        const text = (await n.innerText()).trim();
        assert.match(text, /^\+33[ \u00a0]6[ \u00a0]\d{2}[ \u00a0]\d{2}[ \u00a0]\d{2}[ \u00a0]\d{2}$/, `${width}px : format du numéro changé (${text})`);
        const box = await n.boundingBox();
        const lh = await n.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.5);
        assert.ok(box.height <= lh * 1.3, `${width}px : numéro « ${text} » sur plusieurs lignes (${box.height}px pour une ligne de ${lh}px)`);
      }
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(over <= 0, `${width}px : défilement horizontal de ${over}px`);
      ok(`Réglages → SOS à ${width}px : chaque numéro tient sur une ligne, format inchangé, sans débordement`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  }

  // --- 8. Ajout au LOT 25 + Lot 1 (Audit #1) : « Déconnexion » au MÊME endroit sur PC (≥ 1024 px),
  //        et dans le menu latéral sur mobile/tablette (< 1024 px) où la cloche termine l'en-tête. ----
  for (const vp of [{ width: 1440, height: 900 }, { width: 375, height: 812 }, { width: 900, height: 800 }]) {
    const wide = vp.width >= 1024;
    let ref = null;
    for (const view of ["overview", "alerts", "settings", "requests", "security", "location"]) {
      const state = serverState();
      const { context, page, errors } = await openConsole(state, view, vp);
      const btn = wide ? page.getByTestId("signout-header") : page.locator(".bell-btn");
      await btn.waitFor();
      const b = await btn.boundingBox();
      const top = await page.locator(".header-top").boundingBox();
      const pos = { top: Math.round(b.y - top.y), right: Math.round(top.x + top.width - (b.x + b.width)) };
      await page.screenshot({ path: join(shots, `entete-${vp.width}-${view}.png`), clip: { x: 0, y: 0, width: vp.width, height: Math.min(260, vp.height) } });
      if (process.env.MESURE) console.log(vp.width, view, JSON.stringify(pos));
      assert.ok(pos.top <= 2, `${vp.width}px ${view} : bouton pas sur la 1re ligne de l'en-tête (${pos.top}px)`);
      assert.ok(b.height >= 44 && b.width >= 44, `${vp.width}px ${view} : cible < 44 px (${Math.round(b.width)}×${Math.round(b.height)})`);
      ref ??= pos;
      assert.ok(Math.abs(pos.top - ref.top) <= 2 && Math.abs(pos.right - ref.right) <= 2,
        `${vp.width}px ${view} : bouton déplacé ${JSON.stringify(pos)} au lieu de ${JSON.stringify(ref)}`);
      assert.deepEqual(errors, []);
      await context.close();
    }
    ok(`${vp.width}×${vp.height} : ${wide ? "« Déconnexion »" : "cloche d'alertes"} en haut à droite, au même endroit sur les 6 pages`);
  }
  // Même chose en RTL : en haut à GAUCHE.
  for (const view of ["overview", "alerts"]) {
    const state = serverState();
    const { context, page } = await openConsole(state, view, { width: 1440, height: 900 });
    await page.getByTestId("signout-header").waitFor();
    await page.locator(view === "alerts" ? ".alert-list" : "h1").first().waitFor();
    await page.evaluate(() => { document.documentElement.dir = "rtl"; });
    // Mesure STABLE : deux lectures identiques à 300 ms d'écart (mise en page terminée).
    const measure = async () => ({ b: await page.getByTestId("signout-header").boundingBox(), top: await page.locator(".header-top").boundingBox() });
    let m = await measure();
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(300);
      const n = await measure();
      if (JSON.stringify(n) === JSON.stringify(m)) break;
      m = n;
    }
    const { b, top } = m;
    await page.screenshot({ path: join(shots, `entete-rtl-${view}.png`), clip: { x: 0, y: 0, width: 1440, height: 260 } });
    assert.ok(Math.abs(b.x - top.x) <= 2 && b.y - top.y <= 2, `RTL ${view} : bouton pas en haut à gauche (${JSON.stringify(b)} / ${JSON.stringify(top)})`);
    await context.close();
  }
  ok("RTL : « Déconnexion » en haut à gauche (overview, alerts)");

  // --- 7. Ajout au LOT 25 + Lot 1 (Audit #1) : sur mobile, en-tête allégé (≥ 44 px, date visible)
  //        et « Se déconnecter » accessible dans le tiroir sans débordement ---------
  for (const [width, rtl] of [[320, false], [360, false], [375, false], [390, false], [360, true]]) {
    const state = serverState();
    const { context, page, errors } = await openConsole(state, "overview", { width, height: 800 });
    if (rtl) await page.evaluate(() => { document.documentElement.dir = "rtl"; });
    const bell = page.locator(".bell-btn");
    await bell.waitFor();
    const bBell = await bell.boundingBox();
    assert.ok(bBell.height >= 44 && bBell.width >= 44, `${width}px : cloche < 44 px`);
    assert.ok(bBell.x >= 0 && bBell.x + bBell.width <= width, `${width}px : cloche hors de l'écran`);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(over <= 0, `${width}px${rtl ? " (rtl)" : ""} : défilement horizontal de ${over}px`);
    // Ouvre le menu tiroir : « Se déconnecter », Thème et Aide y sont tous présents (≥ 44 px).
    await page.locator(".menu-btn").click();
    const sideBtn = page.getByTestId("signout-sidebar");
    await sideBtn.waitFor();
    assert.ok(await sideBtn.isVisible(), `${width}px : « Se déconnecter » invisible dans le menu`);
    assert.ok((await sideBtn.boundingBox()).height >= 44, `${width}px : « Se déconnecter » < 44 px`);
    if (width === 360 && !rtl) await page.screenshot({ path: join(shots, "deconnexion-360.png") });
    ok(`accueil ${width}px${rtl ? " en RTL" : ""} : en-tête allégé ≥ 44 px, « Se déconnecter » dans le menu, sans débordement`);
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    const state = serverState();
    const { context, page, errors } = await openConsole(state, "overview");
    const side = page.getByTestId("signout-sidebar");
    assert.ok(await side.isVisible());
    assert.equal((await side.innerText()).trim(), "Se déconnecter");
    // Même logique que l'en-tête (signOutHere) : cet appareil ne reçoit pas les alertes
    // (aucun abonnement) → pas de confirmation, fin de session, écran de connexion.
    let asked = 0;
    page.on("dialog", (d) => { asked++; void d.dismiss(); });
    await side.click();
    await page.locator('input[type="email"]').first().waitFor({ timeout: 15_000 });
    assert.equal(asked, 0);
    ok("menu latéral : « Se déconnecter » sous l'adresse, même déconnexion que l'en-tête (retour à l'écran de connexion)");
    assert.deepEqual(errors, []);
    await context.close();
  }

  // --- 6. Ajout au LOT 25 : adresse e-mail en cours (Réglages → Compte) ----------
  {
    const userOver = { new_email: "nouvelle-adresse@exemple.fr" };
    const state = { ...serverState(), userOver };
    const { context, page, errors } = await openConsole(state, "settings", undefined,
      { userOver, hash: "#message=Confirmation+link+accepted.+Please+proceed+to+confirm+link+sent+to+the+other+email" });
    await page.getByText("Lien accepté. Ouvrez maintenant le lien reçu à l’autre adresse").waitFor();
    ok("retour du premier lien de changement d'adresse : message clair (et adresse nettoyée)");
    assert.ok(!page.url().includes("message="));
    await ouvrirReglages(page, "compte");
    const current = page.getByTestId("account-email-current");
    await current.waitFor();
    assert.match(await current.innerText(), new RegExp(`Adresse actuelle : ${USER.email.replace(".", "\\.")}`));
    const pending = page.getByTestId("account-email-pending");
    assert.match(await pending.innerText(), /Changement en attente vers nouvelle-adresse@exemple\.fr : cliquez sur le lien reçu à CHACUNE des deux adresses/);
    ok("Réglages → Compte : adresse actuelle affichée, et le changement en attente avec la marche à suivre");
    await page.screenshot({ path: join(shots, "compte-adresse-en-attente.png"), fullPage: true });
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    const state = serverState();
    const { context, page, errors } = await openConsole(state, "overview", undefined,
      { hash: "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired" });
    await page.getByText("Ce lien n’est plus valable : refaites le changement d’adresse").waitFor();
    assert.ok(!page.url().includes("error="));
    ok("lien de changement d'adresse expiré, console connectée : message compréhensible au lieu de rien");
    assert.deepEqual(errors, []);
    await context.close();
  }

  console.log(`\n✓ effacement des historiques : ${passed} contrôles réussis`);
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
  rmSync(outDir, { recursive: true, force: true });
}
