#!/usr/bin/env node
/* =============================================================================
   LOT 28 — Parcours de la console « Telegram » sur RÉSEAU SIMULÉ :
       npm run e2e:telegram        (captures dans $SHOTS_DIR, défaut <tmp>/lot28-shots)

   Même banc que e2e/sms-operateurs.mjs : build avec une URL Supabase FACTICE, `vite
   preview`, Chromium, tout le réseau intercepté ; le faux serveur garde un ÉTAT (bot,
   liaison) et enregistre chaque appel RPC. Aucun appel à Telegram : la console ne
   parle qu'au serveur.

   Parcours vérifiés :
     A  bot de la famille : étapes guidées BotFather pour un parent non technique, champ
        jeton MASQUÉ, format vérifié, jeton envoyé UNE fois (écriture seule), jamais
        réaffiché (page, champs, autres requêtes, après rechargement), nom du bot lu ;
     B  mon compte : « Non relié », lien t.me (nouvel onglet, sans référent), « Vérifier »
        (pas encore trouvé, puis relié), message d'essai, « Retirer » ;
     C  textes 2026-12-12 non attestés : Telegram impossible à activer, le reste intact ;
     D  « Remplacer le jeton » rouvre un champ VIDE ; « Retirer le bot » avec confirmation ;
     E  adulte qui ne gère pas la famille : pas de champ jeton, il lie seulement son compte ;
     F  320 px : aucun défilement horizontal ; aucune erreur JavaScript.

   Données 100 % fictives (famille DURAND, parent@exemple.fr, jeton inventé).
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
const SUPABASE_URL = "https://demo-lot28.supabase.co";
const STORAGE_KEY = "sb-demo-lot28-auth-token";
const OUT = process.env.SHOTS_DIR || join(tmpdir(), "lot28-shots");
const CONTEXT = { locale: "fr-FR", timezoneId: "Europe/Paris", reducedMotion: "reduce" };
const DESKTOP = { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 };
const NARROW = { viewport: { width: 320, height: 800 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
// Jeton FICTIF au format BotFather (aucun bot réel).
const TOKEN = "7000000001:AAFictifFictifFictifFictifFictif_E2e";
const CODE = "0123456789abcdef0123456789abcdef";
const FAMILY = TABLES.families[0].id;

mkdirSync(OUT, { recursive: true });
const outDir = mkdtempSync(join(tmpdir(), "lot28-build-"));
process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
console.log("→ build (dossier temporaire)…");
await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: "warn", build: { outDir }, preview: { port: 4188, strictPort: false, open: false } });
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
const in10 = () => new Date(Date.now() + 10 * 60 * 1000).toISOString();

/** État du serveur simulé : bot de la famille (dates et nom seulement), liaison du parent. */
function makeState({ terms = true, canManage = true, bot = null, link = null } = {}) {
  return { terms, canManage, bot, link, code: null, checks: 0, calls: [], overviews: 0 };
}
const TG_RPC = {
  sos_relay_overview: () => ({
    sms_ready: false, whatsapp_ready: false, free_available: true, callmebot_available: true, callmebot_terms_ok: true,
    function_configured: true, probed_at: now(), terms_ok: true, episode_cap: 10, daily_cap: 30,
    sms_cost_cents: 8, whatsapp_cost_cents: 6, month_sms: 0, month_sms_free: 0, month_whatsapp: 0, phones: [],
  }),
  telegram_overview: (b, st) => {
    st.overviews += 1;
    // getMe : le nom du bot arrive au 2ᵉ passage (comme la réponse de sos-relay).
    if (st.bot && !st.bot.username && st.bot.checking && st.bot.reads++ >= 1) { st.bot.username = "alertes_durand_bot"; st.bot.checking = false; }
    return {
      available: true, function_configured: true, terms_ok: st.terms, can_manage: st.canManage,
      bot: st.bot && { username: st.bot.username, stored_at: st.bot.stored_at, checked_at: st.bot.username ? now() : null,
                       last_ok_at: null, auth_failed_at: null, checking: st.bot.checking },
      link: st.link, linked_adults: st.link ? 1 : 0, code_expires_at: st.code ? in10() : null, month_sent: st.link ? 2 : 0,
      ...(b?.p_family === FAMILY ? {} : { error: "forbidden" }),
    };
  },
  telegram_bot_set_token: (b, st) => {
    if (!st.terms) return { error: "terms_required" };
    if (!/^[0-9]{5,16}:[A-Za-z0-9_-]{30,64}$/.test(b.p_token ?? "")) return { error: "invalid_token" };
    st.bot = { username: st.bot?.username ?? null, stored_at: now(), checking: !st.bot?.username, reads: 0 };
    return { ok: true, job_id: "job-me", links_cleared: false, stored_at: now() };
  },
  telegram_bot_clear: (_b, st) => { const removed = !!st.bot; st.bot = null; st.link = null; return { ok: true, removed }; },
  telegram_link_start: (_b, st) => {
    if (!st.terms) return { error: "terms_required" };
    st.code = CODE;
    return { url: `https://t.me/${st.bot.username}?start=${CODE}`, bot_username: st.bot.username, expires_at: in10() };
  },
  telegram_link_check: (_b, st) => (st.code ? { job_id: `job-link-${++st.checks}` } : { error: "code_expired" }),
  telegram_job_status: (b, st) => {
    // 1ʳᵉ vérification : « Démarrer » pas encore appuyé ; 2ᵉ : relié.
    if (b.p_job === "job-link-1") return { kind: "link", status: "done", result: "not_found", linked: false };
    st.link = { linked_at: now(), last_ok_at: now(), blocked_at: null }; st.code = null;
    return { kind: "link", status: "done", result: "linked", linked: true };
  },
  telegram_unlink: (_b, st) => { const removed = !!st.link; st.link = null; return { ok: true, removed }; },
  telegram_test: (_b, st) => (st.link ? { id: "tg-test-1", route: "telegram" } : { error: "not_linked" }),
  sos_relay_test_status: () => ({ status: "sent", error: null, attempts: 1 }),
};

async function mockNetwork(context, st) {
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === new URL(base).origin) return route.continue();
    if (url.origin !== SUPABASE_URL) {
      st.calls.push({ name: `EXTERNE ${url.origin}`, body: null, raw: "" });
      return route.abort();
    }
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
      const handler = TG_RPC[fn] ?? RPC[fn];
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
  await ouvrirReglages(page, "telegram");
  await page.getByTestId("telegram-settings").waitFor();
  return { context, page, errors };
}
const calls = (st, name) => st.calls.filter((c) => c.name === name);
async function shot(page, name) {
  await page.getByTestId("telegram-settings").screenshot({ path: join(OUT, `${name}.png`), animations: "disabled" });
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
/** Le jeton apparaît-il quelque part dans la page (texte, attributs, valeurs des champs) ? */
async function tokenVisibleInPage(page) {
  return page.evaluate((tok) => {
    const secret = tok.split(":")[1];
    if (document.documentElement.outerHTML.includes(secret)) return true;
    return [...document.querySelectorAll("input, textarea")].some((i) => i.value.includes(secret));
  }, TOKEN);
}

try {
  await run("A — bot de la famille : étapes guidées, jeton en écriture seule", async () => {
    const st = makeState();
    const { context, page, errors } = await open(st);
    const card = page.getByTestId("telegram-settings");
    expect((await card.textContent()).includes("Famille : DURAND"), "la carte dit pour quelle famille (un bot par famille)");
    const content = await page.getByTestId("tg-content").textContent();
    expect(content.includes("que le prénom, l’heure et un lien") && content.includes("jamais le texte de l’enfant, sa position ni ses photos")
           && content.includes("hors de l’Union européenne"), "contenu minimal et tiers hors UE annoncés");
    const help = page.getByTestId("tg-help");
    expect(await help.evaluate((d) => d.open), "étapes BotFather ouvertes d'emblée (aucun bot)");
    const steps = await help.textContent();
    expect(/Installez Telegram/.test(steps) && /@BotFather/.test(steps) && /coche bleue/.test(steps) && /\/newbot/.test(steps)
           && /se terminer par « bot »/.test(steps) && /123456789:AA/.test(steps) && /ne le donnez à personne/.test(steps),
           "étapes en français simple : installer, chercher @BotFather (coche bleue), /newbot, nom, identifiant « …bot », jeton secret");
    const field = page.getByTestId("tg-token");
    expect(await field.getAttribute("type") === "password" && await field.getAttribute("autocomplete") === "new-password",
           "jeton saisi dans un champ masqué, jamais proposé par le navigateur");
    expect(await page.getByTestId("tg-token-save").isDisabled(), "bouton inactif tant que rien n'est saisi");
    await field.fill("123456:court");
    expect(await page.getByTestId("tg-token-format").isVisible() && await page.getByTestId("tg-token-save").isDisabled(),
           "format de jeton vérifié avant l'envoi (message clair)");
    await field.fill(TOKEN);
    await shot(page, "A-bot-nouveau");
    await page.getByTestId("tg-token-save").click();
    await page.getByTestId("tg-notice").filter({ hasText: "Jeton enregistré" }).waitFor();
    const set = calls(st, "telegram_bot_set_token");
    expect(set.length === 1 && set[0].body.p_token === TOKEN && set[0].body.p_family === FAMILY, "jeton envoyé une seule fois, pour la famille affichée");
    expect(!(await tokenVisibleInPage(page)), "le jeton n'apparaît nulle part dans la page après l'envoi (champ vidé)");
    await page.getByTestId("tg-bot-state").filter({ hasText: "@alertes_durand_bot" }).waitFor({ timeout: 15000 });
    const state = (await page.getByTestId("tg-bot-state").textContent()).replace(/[  ]/g, " ");
    expect(/Bot @alertes_durand_bot, jeton enregistré le \d{1,2} \S+ \d{4}/u.test(state) && state.includes("Accepté par Telegram"),
           `nom du bot lu par le serveur (getMe) : « ${state.trim()} »`);
    expect(st.calls.filter((c) => c.raw.includes(TOKEN.split(":")[1])).every((c) => c.name === "telegram_bot_set_token"),
           "aucune autre requête ne transporte le jeton");
    expect(!st.calls.some((c) => c.name.startsWith("EXTERNE")), "la console ne contacte jamais Telegram elle-même");
    await page.reload();
    await ouvrirReglages(page, "telegram");
    await page.getByTestId("tg-bot-state").waitFor();
    expect(!(await tokenVisibleInPage(page)), "toujours absent après rechargement de la page");
    expect(errors.length === 0, `aucune erreur JavaScript (${errors.join(" | ")})`);
    await shot(page, "A-bot-enregistre");
    await context.close();
  });

  await run("B — mon compte : lien t.me, Démarrer, Vérifier, essai, Retirer", async () => {
    const st = makeState({ bot: { username: "alertes_durand_bot", stored_at: now(), checking: false, reads: 0 } });
    const { context, page, errors } = await open(st);
    const block = page.getByTestId("tg-link");
    await block.waitFor();
    expect(await page.getByTestId("tg-not-linked").isVisible(), "état « Non relié » affiché");
    const steps = await block.textContent();
    expect(/Obtenir mon lien/.test(steps) && /@alertes_durand_bot/.test(steps) && /« Démarrer »/.test(steps) && /« Vérifier »/.test(steps),
           "trois étapes : lien, « Démarrer » dans Telegram, « Vérifier » ici");
    expect(await page.getByTestId("tg-verify").isDisabled(), "« Vérifier » inactif tant qu'aucun lien n'a été demandé");
    await page.getByTestId("tg-get-link").click();
    const open1 = page.getByTestId("tg-open");
    await open1.waitFor();
    expect(await open1.getAttribute("href") === `https://t.me/alertes_durand_bot?start=${CODE}`, "lien https://t.me/<bot>?start=<code>");
    expect(await open1.getAttribute("target") === "_blank" && /noopener/.test(await open1.getAttribute("rel")) && /noreferrer/.test(await open1.getAttribute("rel")),
           "ouvert dans un nouvel onglet, sans référent (le lien de la console ne fuit pas)");
    expect(/une seule fois/.test(await page.getByTestId("tg-link-expiry").textContent()), "lien personnel, à usage unique, heure d'expiration affichée");
    await shot(page, "B-lien");
    await page.getByTestId("tg-verify").click();
    await page.getByTestId("tg-notice").filter({ hasText: "pas encore vu votre « Démarrer »" }).waitFor({ timeout: 15000 });
    expect(true, "1ʳᵉ vérification : « Démarrer » pas encore vu, consigne claire");
    await page.getByTestId("tg-verify").click();
    await page.getByTestId("tg-notice").filter({ hasText: "votre compte Telegram est relié" }).waitFor({ timeout: 15000 });
    await page.getByTestId("tg-linked").waitFor();
    expect(/Relié le/.test(await page.getByTestId("tg-linked").textContent()), "état « Relié le … »");
    expect(/1 adulte de la famille reçoit les alertes par Telegram/.test(await page.getByTestId("tg-linked-adults").textContent()),
           "nombre d'adultes reliés (jamais leurs comptes)");
    await shot(page, "B-relie");
    await page.getByTestId("tg-test").click();
    await page.getByTestId("tg-notice").filter({ hasText: "Message d’essai envoyé" }).waitFor({ timeout: 15000 });
    expect(calls(st, "telegram_test").length === 1, "message d'essai demandé au serveur");
    await page.getByTestId("tg-unlink").click();
    await page.getByTestId("tg-notice").filter({ hasText: "n’est plus relié" }).waitFor();
    await page.getByTestId("tg-not-linked").waitFor();      // relu après le message
    expect(calls(st, "telegram_unlink").length === 1 && await page.getByTestId("tg-not-linked").isVisible(), "« Retirer » : compte délié, retour à « Non relié »");
    expect(errors.length === 0, `aucune erreur JavaScript (${errors.join(" | ")})`);
    await context.close();
  });

  await run("C — textes 2026-12-12 non attestés : Telegram seulement est bloqué", async () => {
    const st = makeState({ terms: false });
    const { context, page } = await open(st);
    expect(/nomment Telegram/.test(await page.getByTestId("tg-terms").textContent()), "le parent est guidé vers la page Famille");
    await page.getByTestId("tg-token").fill(TOKEN);
    expect(await page.getByTestId("tg-token-save").isDisabled(), "activation impossible");
    expect(await page.getByTestId("relay-add").isEnabled(), "… sans rien bloquer d'autre (numéros, SMS, WhatsApp)");
    await context.close();
  });

  await run("D — Remplacer le jeton (champ vide) ; Retirer le bot avec confirmation", async () => {
    const st = makeState({ bot: { username: "alertes_durand_bot", stored_at: now(), checking: false, reads: 0 } });
    const { context, page } = await open(st);
    await page.getByTestId("tg-token-replace").click();
    expect(await page.getByTestId("tg-token").inputValue() === "", "« Remplacer le jeton » rouvre un champ VIDE (rien n'est relu)");
    expect(!(await page.getByTestId("tg-help").evaluate((d) => d.open)), "étapes repliées quand un bot existe déjà");
    await page.getByRole("button", { name: "Annuler" }).click();
    await page.getByTestId("tg-bot-remove").click();
    expect(calls(st, "telegram_bot_clear").length === 0, "« Retirer le bot » demande d'abord confirmation");
    await page.getByTestId("tg-bot-remove-confirm").click();
    await page.getByTestId("tg-notice").filter({ hasText: "Bot retiré" }).waitFor();
    await page.getByTestId("tg-bot-new").waitFor();
    expect(calls(st, "telegram_bot_clear").length === 1 && await page.getByTestId("tg-bot-new").isVisible(), "bot retiré, on peut en créer un autre");
    await context.close();
  });

  await run("E — adulte qui ne gère pas la famille", async () => {
    const st = makeState({ canManage: false });
    const { context, page } = await open(st);
    await page.getByTestId("telegram-settings").getByText("demandez au parent qui gère la famille", { exact: false }).waitFor();
    expect(await page.getByTestId("tg-token").count() === 0, "aucun bot : pas de champ jeton pour lui");
    expect(/demandez au parent qui gère la famille/.test(await page.getByTestId("telegram-settings").textContent()), "il sait à qui le demander");
    await context.close();
    const st2 = makeState({ canManage: false, bot: { username: "alertes_durand_bot", stored_at: now(), checking: false, reads: 0 } });
    const r2 = await open(st2);
    await r2.page.getByTestId("tg-get-link").waitFor();
    expect(await r2.page.getByTestId("tg-token-replace").count() === 0 && await r2.page.getByTestId("tg-get-link").isVisible(),
           "bot existant : il lie SON compte, sans pouvoir changer le jeton");
    await r2.context.close();
  });

  await run("F — 320 px : aucun défilement horizontal", async () => {
    for (const s of [makeState(), makeState({ bot: { username: "alertes_durand_bot", stored_at: now(), checking: false, reads: 0 }, link: { linked_at: now(), last_ok_at: now(), blocked_at: now() } })]) {
      const { context, page, errors } = await open(s, NARROW);
      await page.getByTestId(s.link ? "tg-linked" : "tg-bot-new").waitFor();
      await page.waitForLoadState("networkidle");
      const over = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const wide = [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > vw + 1).sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)
          .slice(0, 4).map((e) => `${e.tagName.toLowerCase()}.${e.className}[${e.getAttribute("data-testid") ?? ""}] ${Math.round(e.getBoundingClientRect().right)} «${(e.textContent ?? "").slice(0, 40)}»`);
        return { px: document.documentElement.scrollWidth - vw, wide };
      });
      expect(over.px <= 0, `320 px : aucun défilement horizontal (${over.px}px${over.px > 0 ? ` : ${over.wide.join(", ")}` : ""})`);
      if (s.link) expect(await page.getByTestId("tg-blocked").isVisible(), "bot bloqué : le parent le lit");
      await shot(page, s.link ? "F-320-relie-bloque" : "F-320-nouveau");
      expect(errors.length === 0, `aucune erreur JavaScript (${errors.join(" | ")})`);
      await context.close();
    }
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
console.log("✓ Parcours du LOT 28 (Telegram) : tout est conforme.");
