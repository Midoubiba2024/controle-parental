#!/usr/bin/env node
/* =============================================================================
   LOT 26 — Parcours de la console « SMS du SOS par opérateur » sur RÉSEAU SIMULÉ :
       npm run e2e:sms-operateurs        (captures dans $SHOTS_DIR, défaut <tmp>/lot26-shots)

   Même banc que e2e/lot15.mjs : build avec une URL Supabase FACTICE, `vite preview`,
   Chromium, tout le réseau intercepté ; le faux serveur garde un ÉTAT (numéros,
   identifiants Free) et enregistre chaque appel RPC.

   Parcours vérifiés :
     A  ajout d'un numéro Free : champ « Opérateur », aide pas à pas, identifiant et
        clé envoyés UNE fois (écriture seule), code de vérification demandé ensuite ;
     B  la clé n'est JAMAIS réaffichée : ni dans la page, ni dans un champ, ni dans
        une autre requête ; seulement « clé enregistrée le … », « Remplacer »,
        « Retirer » ; « Remplacer » rouvre des champs VIDES ;
     C  « Envoyer un SMS d'essai » ; « Retirer » ;
     D  autre opérateur : message clair (service payant s'il est configuré, sinon
        notification et bouton « Appeler ») ;
     E  numéro TOUJOURS sur une ligne, sans défilement horizontal, à 375 px et 320 px ;
     F  WhatsApp gratuit CallMeBot (service non officiel) : activation explicite,
        avertissement affiché, aide vers la page officielle, clé jamais réaffichée,
        code par WhatsApp ; textes non attestés → activation impossible, rien d'autre.

   Données 100 % fictives (famille DURAND, Léa, parent@exemple.fr, +33 6 00 00 00 0x,
   identifiants Free inventés).
   ============================================================================= */
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { TABLES, RPC, USER } from "./fixtures.mjs";
import { ouvrirReglages } from "./lib/reglages.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE_URL = "https://demo-lot26.supabase.co";
const STORAGE_KEY = "sb-demo-lot26-auth-token";
const OUT = process.env.SHOTS_DIR || join(tmpdir(), "lot26-shots");
const CONTEXT = { locale: "fr-FR", timezoneId: "Europe/Paris", reducedMotion: "reduce" };
const DESKTOP = { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 };
const PHONE = { viewport: { width: 375, height: 800 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
const NARROW = { viewport: { width: 320, height: 800 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
// Identifiants FICTIFS (aucun compte Free réel).
const FREE_USER = "12345678";
const FREE_KEY = "CleFictiveE2eL26";
const CMB_KEY = "8642097";

mkdirSync(OUT, { recursive: true });
const outDir = mkdtempSync(join(tmpdir(), "lot26-build-"));
process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
console.log("→ build (dossier temporaire)…");
await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: "warn", build: { outDir }, preview: { port: 4186, strictPort: false, open: false } });
const base = server.resolvedUrls.local[0];
const executablePath = process.env.PW_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const browser = await chromium.launch({ executablePath, args: ["--lang=fr-FR"] });

const failures = [];
function expect(ok, label) {
  if (ok) console.log(`  ✓ ${label}`);
  else { failures.push(label); console.log(`  ✗ ${label}`); }
}

/* ----------------------------- Faux serveur ----------------------------- */
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function session() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const access_token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aud: "authenticated", exp, email: USER.email, aal: "aal1", amr: [{ method: "password", timestamp: exp - 60 }], session_id: "s1" })}.c2lnbmF0dXJl`;
  return { access_token, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "refresh-factice", user: { ...USER, factors: [] } };
}
const now = () => new Date().toISOString();
const channels = () => ({ sms: { last_sent_at: null, last_failed_at: null, last_error: null }, whatsapp: { last_sent_at: null, last_failed_at: null, last_error: null } });

/** État du serveur simulé : numéros du parent, identifiants Free (dates seulement exposées). */
function makeState({ smsPaid = false, phones = [], cmbTerms = true } = {}) {
  return { smsPaid, phones, cmbTerms, secrets: new Map(), cmb: new Map(), calls: [], seq: 0 };
}
function phoneView(st, p) {
  const free = st.secrets.get(p.id);
  const freeReady = p.carrier === "free" && !!free;
  const route = freeReady ? "free" : st.smsPaid ? "twilio" : null;
  return {
    id: p.id, phone: p.phone, label: p.label, verified: p.verified, carrier: p.carrier,
    sms_enabled: true, whatsapp_enabled: false, show_to_child: true, code_pending: !p.verified,
    // Comme le serveur (0085) : des DATES seulement, jamais la clé ni l'identifiant.
    free: free ? { stored_at: free.stored_at, last_ok_at: null, auth_failed_at: null } : null,
    free_ready: freeReady, sms_ready: route !== null, sms_route: route, channels: channels(),
    callmebot: st.cmb.has(p.id) ? { stored_at: st.cmb.get(p.id).stored_at, last_ok_at: null, auth_failed_at: null } : null,
    whatsapp_ready: st.cmb.has(p.id), whatsapp_route: st.cmb.has(p.id) ? "callmebot" : null,
  };
}
const RELAY_RPC = {
  sos_relay_overview: (_b, st) => ({
    sms_ready: st.smsPaid, whatsapp_ready: false, free_available: true, function_configured: true, probed_at: now(), terms_ok: true,
    callmebot_available: true, callmebot_terms_ok: st.cmbTerms,
    episode_cap: 10, daily_cap: 30, sms_cost_cents: 8, whatsapp_cost_cents: 6, month_sms: 0, month_sms_free: 0, month_whatsapp: 0,
    phones: st.phones.map((p) => phoneView(st, p)),
  }),
  parent_phone_add: (b, st) => {
    const id = `ph-${++st.seq}`;
    st.phones.push({ id, phone: b.p_phone, label: b.p_label, carrier: b.p_carrier ?? "other", verified: false });
    if (b.p_carrier === "free") return { id, code_deferred: true };
    return st.smsPaid ? { id, code_sent: true, channel: "sms" } : { id, error: "not_configured" };
  },
  parent_phone_set_free_credentials: (b, st) => {
    if (!/^[0-9]{6,12}$/.test(b.p_user ?? "")) return { error: "invalid_free_user" };
    st.secrets.set(b.p_id, { stored_at: now() });
    const p = st.phones.find((x) => x.id === b.p_id);
    if (p) p.carrier = "free";
    return { ok: true, stored_at: now() };
  },
  parent_phone_clear_free_credentials: (b, st) => ({ ok: true, removed: st.secrets.delete(b.p_id) }),
  parent_phone_set_carrier: (b, st) => {
    const p = st.phones.find((x) => x.id === b.p_id);
    if (!p) return { error: "not_found" };
    p.carrier = b.p_carrier;
    if (b.p_carrier !== "free") st.secrets.delete(b.p_id);
    return { ok: true };
  },
  parent_phone_set_callmebot_key: (b, st) => {
    if (!st.cmbTerms) return { error: "terms_required" };
    st.cmb.set(b.p_id, { stored_at: now() });
    return { ok: true, stored_at: now() };
  },
  parent_phone_clear_callmebot_key: (b, st) => ({ ok: true, removed: st.cmb.delete(b.p_id) }),
  parent_phone_send_code: (b, st) => b.p_channel === "whatsapp" && st.cmb.has(b.p_id)
    ? { code_sent: true, channel: "whatsapp", route: "callmebot" } : (st.secrets.has(b.p_id) || st.smsPaid ? { code_sent: true, channel: "sms", route: st.secrets.has(b.p_id) ? "free" : "twilio" } : { error: "not_configured" }),
  parent_phone_verify: (b, st) => { const p = st.phones.find((x) => x.id === b.p_id); if (p) p.verified = true; return { verified: true }; },
  sos_relay_test: () => ({ id: "test-1", route: "free" }),
  sos_relay_test_status: () => ({ status: "sent", error: null, attempts: 1 }),
};

async function mockNetwork(context, st) {
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === new URL(base).origin) return route.continue();
    if (url.origin !== SUPABASE_URL) return route.abort();
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body), headers });
    if (req.method() === "OPTIONS") return json({}, 200);
    const path = url.pathname;
    let body = null;
    try { body = req.postData() ? JSON.parse(req.postData()) : null; } catch { body = req.postData(); }
    if (path === "/auth/v1/user") return json({ ...USER, factors: [] });
    if (path === "/auth/v1/token") return json(session());
    if (path.startsWith("/auth/v1/")) return json({});
    if (path.startsWith("/rest/v1/rpc/")) {
      const fn = path.split("/").pop();
      st.calls.push({ name: fn, body, raw: req.postData() ?? "" });
      const handler = RELAY_RPC[fn] ?? RPC[fn];
      return json(handler ? (handler(body, st) ?? null) : null);
    }
    if (path.startsWith("/rest/v1/")) {
      if (req.method() !== "GET" && req.method() !== "HEAD") return json([], 200);
      const table = path.slice("/rest/v1/".length);
      const rows = TABLES[table] ?? [];
      if (req.method() === "HEAD") return route.fulfill({ status: 200, headers: { ...headers, "content-range": `*/${rows.length}` }, body: "" });
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows[0] ? json(rows[0]) : json({ code: "PGRST116", message: "0 rows" }, 406);
      return json(rows);
    }
    return json({});
  });
  await context.routeWebSocket(/\/realtime\/v1\//, () => {});
}

async function open(st, vp = DESKTOP) {
  const context = await browser.newContext({ ...vp, ...CONTEXT, colorScheme: "light" });
  await mockNetwork(context, st);
  await context.addInitScript(([key, sess]) => {
    try {
      if (sessionStorage.getItem("e2e-init")) return;
      sessionStorage.setItem("e2e-init", "1");
      localStorage.clear();
      localStorage.setItem(key, JSON.stringify(sess));
      localStorage.setItem("cp.view", "settings");
      localStorage.setItem("cp.theme", "light");
    } catch { /* */ }
  }, [STORAGE_KEY, session()]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base);
  await ouvrirReglages(page, "sos");
  await page.getByTestId("sos-relay-settings").waitFor();
  return { context, page, errors };
}
const calls = (st, name) => st.calls.filter((c) => c.name === name);
/** Capture de la carte « Être prévenu d'un SOS » seulement (lisible dans les artefacts). */
async function shot(page, name) {
  await page.getByTestId("sos-relay-settings").screenshot({ path: join(OUT, `${name}.png`), animations: "disabled" });
}
async function run(label, fn) {
  console.log(`→ ${label}`);
  try { await fn(); } catch (e) {
    failures.push(`${label} : ${e.message.split("\n")[0]}`);
    console.log(`  ✗ ${e.message.split("\n")[0]}`);
    const wait = e.message.split("\n").find((l) => l.includes("waiting for"));
    if (wait) console.log(`    ${wait.trim()}`);
  }
}
/** La clé apparaît-elle quelque part dans la page (texte, attributs, valeurs des champs) ? */
async function keyVisibleInPage(page, k = FREE_KEY) {
  return page.evaluate((key) => {
    if (document.documentElement.outerHTML.includes(key)) return true;
    return [...document.querySelectorAll("input, textarea")].some((i) => i.value.includes(key));
  }, k);
}
/** Nombre de lignes occupées par le texte d'un numéro affiché (1 = jamais coupé). */
async function numberLines(page, digits) {
  return page.evaluate((d) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const out = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.textContent.replace(/\D/g, "") === d && n.parentElement?.offsetParent !== null) {
        const range = document.createRange();
        range.selectNodeContents(n);
        const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
        out.push(tops.size);
      }
    }
    return out;
  }, digits);
}

try {
  await run("A — ajout d'un numéro Free (opérateur, aide, identifiants en écriture seule)", async () => {
    const st = makeState();
    const { context, page, errors } = await open(st);
    const settings = page.getByTestId("sos-relay-settings");
    expect(await page.getByTestId("relay-channel-free").isVisible(), "ligne « SMS gratuits Free » dans les moyens d'être prévenu");
    // LOT 32 : sans prestataire configuré, rien de payant n'est montré (« service payant » : voir D).
    expect(await page.getByTestId("relay-channel-sms").count() === 0 && await page.getByTestId("relay-channel-whatsapp").count() === 0,
           "aucune ligne payante (SMS, WhatsApp) tant que le prestataire n'est pas configuré");
    await page.getByTestId("relay-new-phone").fill("06 00 00 00 01");
    await page.getByTestId("relay-new-label").fill("Papa");
    const options = await page.getByTestId("relay-new-carrier").locator("option").allTextContents();
    expect(JSON.stringify(options) === JSON.stringify(["Free", "Orange", "SFR", "Bouygues Telecom", "Autre / je ne sais pas"]),
           `opérateurs proposés : ${options.join(", ")}`);
    expect(await page.getByTestId("relay-new-free").count() === 0, "bloc Free absent tant que Free n'est pas choisi");
    await page.getByTestId("relay-new-carrier").selectOption("free");
    const block = page.getByTestId("relay-new-free");
    await block.waitFor();
    await block.getByTestId("free-help").locator("summary").click();
    const help = await block.getByTestId("free-help").textContent();
    expect(/Espace abonné/.test(help) && /Mes options/.test(help) && /Notifications par SMS/.test(help) && /CE numéro/.test(help),
           "aide pas à pas : Espace abonné → Mes options → Notifications par SMS ; clé de CE numéro");
    expect(await page.getByTestId("relay-new-free-key").getAttribute("type") === "password", "la clé se saisit dans un champ masqué");
    await page.getByTestId("relay-new-free-user").fill(FREE_USER);
    await page.getByTestId("relay-new-free-key").fill(FREE_KEY);
    await shot(page, "A-ajout-free");
    await page.getByTestId("relay-add").click();
    await page.getByTestId("relay-notice").filter({ hasText: "Clé Free enregistrée" }).waitFor();
    const add = calls(st, "parent_phone_add")[0];
    expect(add?.body?.p_carrier === "free" && add?.body?.p_phone === "+33600000001", "ajout avec l'opérateur Free et le numéro normalisé");
    const set = calls(st, "parent_phone_set_free_credentials");
    expect(set.length === 1 && set[0].body.p_user === FREE_USER && set[0].body.p_key === FREE_KEY, "identifiant et clé envoyés une seule fois");
    const order = st.calls.map((c) => c.name).filter((n) => n.startsWith("parent_phone_"));
    expect(order.indexOf("parent_phone_set_free_credentials") < order.indexOf("parent_phone_send_code"),
           "le code de vérification est demandé APRÈS l'enregistrement de la clé (il part par Free)");
    expect((await page.getByTestId("relay-notice").textContent()).includes("gratuitement"), "le parent lit que le code part gratuitement par Free");
    expect(errors.length === 0, `aucune erreur JavaScript (${errors.join(" | ")})`);
    await settings.getByTestId("free-stored").waitFor();

    // B — jamais réaffichée.
    expect(!(await keyVisibleInPage(page)), "B la clé n'apparaît nulle part dans la page après l'enregistrement");
    expect(st.calls.filter((c) => c.raw.includes(FREE_KEY)).every((c) => c.name === "parent_phone_set_free_credentials"),
           "B aucune autre requête ne transporte la clé");
    const stored = await settings.getByTestId("free-stored").textContent();
    expect(/Clé enregistrée le\s\d{1,2}\s\S+\s\d{4}/u.test(stored.replace(/[\u00a0\u202f]/g, " ")), `B seulement « ${stored.trim()} »`);
    expect(await settings.getByTestId("free-replace").isVisible() && await settings.getByTestId("free-remove").isVisible(),
           "B boutons « Remplacer » et « Retirer »");
    await page.reload();
    await ouvrirReglages(page, "sos");
    await settings.getByTestId("free-stored").waitFor();
    expect(!(await keyVisibleInPage(page)), "B toujours absente après rechargement de la page");
    await settings.getByTestId("free-replace").click();
    const keyField = settings.locator('input[type="password"]').first();
    await keyField.waitFor();
    expect(await keyField.inputValue() === "" && !(await keyVisibleInPage(page)), "B « Remplacer » rouvre un champ VIDE (rien n'est relu)");
    await shot(page, "B-remplacer");
    await settings.getByRole("button", { name: "Annuler" }).click();

    // C — essai, puis retrait.
    await settings.getByTestId("free-test").click();
    await page.getByTestId("relay-notice").filter({ hasText: "Test SMS envoyé" }).waitFor();
    expect(calls(st, "sos_relay_test")[0]?.body?.p_channel === "sms", "C « Envoyer un SMS d'essai » : essai par SMS");
    await settings.getByTestId("free-remove").click();
    await page.getByTestId("relay-notice").filter({ hasText: "Clé Free retirée" }).waitFor();
    expect(calls(st, "parent_phone_clear_free_credentials").length === 1, "C « Retirer » efface la clé côté serveur");
    // Le message s'affiche avant la relecture des numéros : on attend le champ, sans le supposer déjà là.
    expect(await settings.getByTestId("free-save").waitFor({ timeout: 10_000 }).then(() => true, () => false),
           "C après retrait : on peut saisir une nouvelle clé");
    await context.close();
  });

  await run("D — autre opérateur : ce qui se passe vraiment", async () => {
    const st = makeState({ phones: [{ id: "ph-or", phone: "+33600000003", label: "Maman", carrier: "orange", verified: true }] });
    const { context, page } = await open(st);
    const hint = page.getByTestId("carrier-paid-hint");
    await hint.waitFor();
    const text = await hint.textContent();
    expect(/Orange ne propose pas/.test(text) && /pas encore configuré/.test(text) && /notification/.test(text) && /Appeler/.test(text),
           "Orange sans service payant : pas de passerelle gratuite ; notification et bouton « Appeler »");
    await page.getByTestId("relay-new-carrier").selectOption("sfr");
    expect((await page.getByTestId("relay-new-carrier-hint").textContent()).includes("SFR ne propose pas"), "à l'ajout : même explication pour SFR");
    await context.close();
    const st2 = makeState({ smsPaid: true, phones: [{ id: "ph-or", phone: "+33600000003", label: "Maman", carrier: "orange", verified: true }] });
    const r2 = await open(st2);
    const t2 = await r2.page.getByTestId("carrier-paid-hint").textContent();
    expect(/service SMS payant du serveur, qui est configuré/.test(t2), "service payant configuré : les SMS passent par lui");
    expect((await r2.page.getByTestId("relay-channel-sms").textContent()).includes("service payant"), "le SMS du prestataire est dit « service payant »");
    // Changer l'opérateur en Free fait apparaître le bloc Free.
    await r2.page.getByTestId("relay-carrier-ph-or").selectOption("free");
    await r2.page.getByTestId("free-block").waitFor();
    expect(calls(st2, "parent_phone_set_carrier")[0]?.body?.p_carrier === "free", "changement d'opérateur enregistré");
    await r2.context.close();
  });

  await run("E — numéro toujours sur une ligne (375 px, 320 px)", async () => {
    for (const [vp, name] of [[PHONE, "375"], [NARROW, "320"]]) {
      const st = makeState({ phones: [
        { id: "ph-a", phone: "+33600000001", label: "Papa", carrier: "free", verified: true },
        { id: "ph-b", phone: "+33600000003", label: "Maman (téléphone du travail)", carrier: "orange", verified: false },
      ] });
      st.secrets.set("ph-a", { stored_at: now() });
      const { context, page } = await open(st, vp);
      // LOT 32 : « Maman », à vérifier, se déplie d'office ; la clé Free est sur la carte de « Papa ».
      await ouvrirReglages(page, "sos", { numero: "Papa" });
      await page.getByTestId("free-stored").waitFor();
      for (const d of ["33600000001", "33600000003"]) {
        const lines = await numberLines(page, d);
        expect(lines.length > 0 && lines.every((n) => n === 1), `${name} px : +${d} sur une seule ligne (${JSON.stringify(lines)})`);
      }
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(over <= 0, `${name} px : aucun défilement horizontal (${over}px)`);
      await shot(page, `E-numeros-${name}`);
      await context.close();
    }
  });

  await run("F — WhatsApp gratuit CallMeBot (non officiel) : choix explicite, avertissement, clé en écriture seule", async () => {
    const st = makeState({ phones: [{ id: "ph-w", phone: "+33600000003", label: "Maman", carrier: "orange", verified: false }] });
    const { context, page, errors } = await open(st);
    const block = page.getByTestId("cmb-block");
    await block.waitFor();
    expect(await page.getByTestId("relay-channel-callmebot").isVisible(), "ligne « WhatsApp gratuit (CallMeBot, non officiel) » dans les moyens d'être prévenu");
    expect(await block.getByTestId("cmb-warning").count() === 0 && await block.getByTestId("cmb-save").count() === 0,
           "rien d'activé ni de saisi tant que le parent ne l'a pas choisi");
    await block.getByTestId("cmb-toggle").check();
    const warning = (await block.getByTestId("cmb-warning").textContent()) ?? "";
    expect(warning.includes("Service gratuit non officiel, sans garantie de délai ni de confidentialité")
           && warning.includes("jamais le texte de l’enfant, sa position ni ses photos"), "avertissement affiché à l'activation");
    await block.getByTestId("cmb-help").locator("summary").click();
    const help = block.getByTestId("cmb-help");
    const href = await help.locator("a").getAttribute("href");
    const helpText = (await help.textContent()) ?? "";
    expect(/^https:\/\/www\.callmebot\.com\//.test(href ?? "") && /I allow callmebot to send me messages/.test(helpText),
           "aide : page officielle CallMeBot (numéro du bot jamais écrit en dur) et phrase à envoyer");
    expect(!/\+34|\+1 ?\d{3}/.test(helpText), "aucun numéro de bot codé en dur dans l'aide");
    const key = page.getByTestId("relay-ph-w-cmb-key");
    expect(await key.getAttribute("type") === "password", "clé saisie dans un champ masqué");
    await key.fill(CMB_KEY);
    await shot(page, "F-callmebot-activation");
    await block.getByTestId("cmb-save").click();
    await page.getByTestId("relay-notice").filter({ hasText: "WhatsApp gratuit activé" }).waitFor();
    const set = calls(st, "parent_phone_set_callmebot_key");
    expect(set.length === 1 && set[0].body.p_key === CMB_KEY, "clé envoyée une seule fois");
    expect(calls(st, "parent_phone_send_code").some((c) => c.body.p_channel === "whatsapp"), "code de vérification demandé sur WhatsApp (par CallMeBot)");
    await block.getByTestId("cmb-stored").waitFor();
    expect(await block.getByTestId("cmb-warning").isVisible(), "avertissement toujours visible tant que le service est actif");
    expect(!(await keyVisibleInPage(page, CMB_KEY)), "la clé CallMeBot n'est jamais réaffichée");
    expect(st.calls.filter((c) => c.raw.includes(CMB_KEY)).every((c) => c.name === "parent_phone_set_callmebot_key"),
           "aucune autre requête ne transporte la clé");
    await block.getByTestId("cmb-replace").click();
    expect(await page.getByTestId("relay-ph-w-cmb-key").inputValue() === "", "« Remplacer la clé » rouvre un champ vide");
    expect(errors.length === 0, `aucune erreur JavaScript (${errors.join(" | ")})`);
    await context.close();

    // Textes en vigueur non attestés : l'activation est impossible, le reste ne bouge pas.
    const st2 = makeState({ cmbTerms: false, phones: [{ id: "ph-w", phone: "+33600000003", label: "Maman", carrier: "orange", verified: true }] });
    const r2 = await open(st2);
    await r2.page.getByTestId("cmb-toggle").check();
    expect(await r2.page.getByTestId("cmb-terms").isVisible(), "textes en vigueur non attestés : le parent est guidé vers la page Famille");
    await r2.page.getByTestId("relay-ph-w-cmb-key").fill(CMB_KEY);
    expect(await r2.page.getByTestId("cmb-save").isDisabled(), "… et l'activation est impossible");
    expect(await r2.page.getByTestId("relay-add").isEnabled(), "… sans rien bloquer d'autre (ajout de numéro possible)");
    await r2.context.close();
  });
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}

console.log(`\nCaptures : ${OUT}`);
if (failures.length) {
  console.error(`\n${failures.length} échec(s) :\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("✓ Parcours du LOT 26 (SMS par opérateur) : tout est conforme.");
