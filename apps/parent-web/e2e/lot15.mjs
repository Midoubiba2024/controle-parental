#!/usr/bin/env node
/* =============================================================================
   LOT 15 — Parcours de la console sur RÉSEAU SIMULÉ (hors CI) :
       npm run e2e:lot15            (captures dans $SHOTS_DIR, défaut <tmp>/lot15-shots)

   Comme e2e/visual.mjs : build avec une URL Supabase FACTICE, `vite preview`,
   Chromium préinstallé, tout le réseau intercepté. Ici le faux service
   d'authentification a un ÉTAT (facteurs TOTP, niveau aal du jeton, métadonnées)
   et chaque appel RPC est enregistré pour vérifier ce que la console envoie.

   Parcours vérifiés :
     A  lien de réinitialisation expiré → message sur l'écran de connexion
     B  mot de passe oublié → e-mail demandé avec la bonne adresse de retour
        (chemin de GitHub Pages conservé)
     C  retour du lien → nouveau mot de passe (contrôles, envoi)
     D  connexion + double authentification : code faux, code juste
     E  téléphone perdu → code de secours → double authentification retirée
     F  première connexion : proposition, inscription guidée, codes de secours ;
        « Plus tard » → rappel dans la console
     G  Réglages › Compte : état, nouveaux codes, mot de passe, suppression du
        compte (décision exigée, confirmation par l'e-mail)
     H  Famille : adultes, invitation, modification du profil, assistant de
        création (rien d'intrusif coché), attestation, notes d'âge, journal
     I  sans famille : rejoindre par code (erreur puis succès)
     J  pages sensibles signalées au journal (carte)
     K  Confidentialité : textes légaux, accords, demande de l'enfant, export lisible
     L  aucun défilement horizontal à 375 px sur les nouveaux écrans

   Données 100 % fictives (famille DURAND, Léa, parent@exemple.fr, parent2@exemple.fr).
   ============================================================================= */
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { TABLES, RPC, USER } from "./fixtures.mjs";
import { ouvrirReglages } from "./lib/reglages.mjs";

// Version en vigueur des textes légaux, lue dans la source de la console
// (src/lib/legal.ts) pour ne pas la recopier ici à chaque mise à jour.
const LEGAL_VERSION = readFileSync(new URL("../src/lib/legal.ts", import.meta.url), "utf8")
  .match(/LEGAL_VERSION = "(\d{4}-\d{2}-\d{2})"/)?.[1];
// … et telle que la console l'affiche (« 9 décembre 2026 »).
const LEGAL_DATE = new Date(`${LEGAL_VERSION}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE_URL = "https://demo-lot15.supabase.co";
const STORAGE_KEY = "sb-demo-lot15-auth-token";
const OUT = process.env.SHOTS_DIR || join(tmpdir(), "lot15-shots");
const CONTEXT = { locale: "fr-FR", timezoneId: "Europe/Paris", reducedMotion: "reduce" };
const DESKTOP = { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 };
const PHONE = { viewport: { width: 375, height: 740 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
const GOOD_TOTP = "123456";
const FAM = TABLES.families[0].id;
const CHILD = TABLES.children[0].id;
const P2 = "5c0b7a1e-2f4d-4e8a-9b3c-0d1e2f3a4b5c";

mkdirSync(OUT, { recursive: true });
const outDir = mkdtempSync(join(tmpdir(), "lot15-build-"));
process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
console.log("→ build (dossier temporaire)…");
await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: "warn", build: { outDir }, preview: { port: 4183, strictPort: false, open: false } });
const base = server.resolvedUrls.local[0];
console.log(`→ preview : ${base}`);
const executablePath = process.env.PW_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const browser = await chromium.launch({ executablePath, args: ["--lang=fr-FR"] });

const failures = [];
function expect(ok, label) {
  if (ok) console.log(`  ✓ ${label}`);
  else { failures.push(label); console.log(`  ✗ ${label}`); }
}

/* ----------------------------- Faux serveur ----------------------------- */

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(user, aal) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: user.id, role: "authenticated", aud: "authenticated", exp, email: user.email, aal, amr: [{ method: "password", timestamp: exp - 60 }], session_id: "s1" })}.c2lnbmF0dXJl`  /* « signature » en base64url (le client valide le format) */;
}
const clone = (x) => JSON.parse(JSON.stringify(x));

/**
 * État d'un « serveur » simulé. `opts` : user (compte), factors (TOTP vérifiés),
 * aal (niveau du jeton restauré), tables (surcharge), rpc (surcharge par RPC).
 */
function makeState(opts = {}) {
  const user = { ...clone(USER), ...(opts.user ?? {}) };
  return {
    user,
    factors: clone(opts.factors ?? []),
    aal: opts.aal ?? "aal1",
    mfaMode: opts.mfaMode ?? "opt_in",
    tables: { ...clone(TABLES), ...clone(opts.tables ?? {}) },
    rpc: opts.rpc ?? {},
    calls: [],          // { kind, name, body, url }
  };
}
function userJson(st) {
  return { ...st.user, factors: st.factors };
}
function session(st) {
  const access_token = jwt(st.user, st.aal);
  return {
    access_token, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: "refresh-factice", user: userJson(st),
  };
}

function filterRows(rows, params) {
  let out = rows;
  for (const [k, v] of params) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
    const [op, ...rest] = v.split(".");
    const val = rest.join(".");
    if (op === "eq") out = out.filter((r) => r[k] === undefined || String(r[k]) === val);
    else if (op === "in") {
      const set = new Set(val.replace(/^\(|\)$/g, "").split(",").map((s) => s.replace(/^"|"$/g, "")));
      out = out.filter((r) => r[k] === undefined || set.has(String(r[k])));
    } else if (op === "is" && val === "null") out = out.filter((r) => r[k] == null);
  }
  return out;
}

async function mockNetwork(context, st) {
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === new URL(base).origin) return route.continue();
    if (/openstreetmap\.org$/.test(url.hostname)) return route.fulfill({ status: 204, body: "" });
    if (url.origin !== SUPABASE_URL) return route.abort();
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body), headers });
    if (req.method() === "OPTIONS") return json({}, 200);
    const path = url.pathname;
    let body = null;
    try { body = req.postData() ? JSON.parse(req.postData()) : null; } catch { body = req.postData(); }

    // --- Auth -------------------------------------------------------------
    if (path === "/auth/v1/reauthenticate") {
      st.calls.push({ kind: "auth", name: "reauthenticate" });
      return json({});
    }
    if (path === "/auth/v1/user") {
      if (req.method() === "PUT") {
        // secure_password_change : connexion « ancienne » → code reçu par e-mail exigé.
        if (body?.password && st.requireNonce && !body?.nonce) {
          st.calls.push({ kind: "auth", name: "update_user_refused", body });
          return json({ code: 400, error_code: "reauthentication_needed", msg: "Password update requires reauthentication" }, 400);
        }
        if (body?.password && st.requireNonce && body?.nonce !== "246810") {
          return json({ code: 422, error_code: "reauthentication_not_valid", msg: "Nonce has expired or is invalid" }, 422);
        }
        st.calls.push({ kind: "auth", name: "update_user", body });
        if (body?.data) st.user.user_metadata = { ...st.user.user_metadata, ...body.data };
        if (body?.email) st.calls.push({ kind: "auth", name: "email_change", body });
      }
      return json(userJson(st));
    }
    if (path === "/auth/v1/token") {
      const grant = url.searchParams.get("grant_type");
      st.calls.push({ kind: "auth", name: `token_${grant}`, body });
      if (grant === "password" && body?.password !== "phrase secrète longue") {
        return json({ code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" }, 400);
      }
      return json(session(st));
    }
    if (path === "/auth/v1/recover") {
      st.calls.push({ kind: "auth", name: "recover", body, url: url.toString() });
      return json({});
    }
    if (path === "/auth/v1/logout") { st.calls.push({ kind: "auth", name: "logout" }); return route.fulfill({ status: 204, body: "", headers }); }
    if (path === "/auth/v1/factors" && req.method() === "POST") {
      st.calls.push({ kind: "auth", name: "enroll", body });
      st.factors = st.factors.filter((f) => f.status === "verified");
      st.factors.push({ id: "factor-new", factor_type: "totp", status: "unverified", friendly_name: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      return json({ id: "factor-new", type: "totp", friendly_name: "", totp: {
        qr_code: "<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'><rect width='10' height='10'/></svg>",
        secret: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/demo:parent%40exemple.fr?secret=JBSWY3DPEHPK3PXP",
      } });
    }
    let m;
    if ((m = path.match(/^\/auth\/v1\/factors\/([^/]+)\/challenge$/))) {
      st.calls.push({ kind: "auth", name: "challenge", factor: m[1] });
      return json({ id: "challenge-1", type: "totp", expires_at: Math.floor(Date.now() / 1000) + 300 });
    }
    if ((m = path.match(/^\/auth\/v1\/factors\/([^/]+)\/verify$/))) {
      st.calls.push({ kind: "auth", name: "verify", factor: m[1], body });
      if (body?.code !== GOOD_TOTP) return json({ code: 422, error_code: "mfa_verification_failed", msg: "Invalid TOTP code entered" }, 422);
      st.factors = st.factors.map((f) => (f.id === m[1] ? { ...f, status: "verified" } : f));
      st.aal = "aal2";
      return json(session(st));
    }
    if ((m = path.match(/^\/auth\/v1\/factors\/([^/]+)$/)) && req.method() === "DELETE") {
      st.calls.push({ kind: "auth", name: "unenroll", factor: m[1] });
      st.factors = st.factors.filter((f) => f.id !== m[1]);
      return json({ id: m[1] });
    }

    // --- RPC ----------------------------------------------------------------
    if (path.startsWith("/rest/v1/rpc/")) {
      const fn = path.split("/").pop();
      st.calls.push({ kind: "rpc", name: fn, body });
      const handler = st.rpc[fn] ?? DEFAULT_RPC[fn] ?? RPC[fn];
      if (!handler) return json(null);
      const r = handler(body, st);
      if (r && r.__status) return json(r.body, r.__status);
      return json(r ?? null);
    }

    // --- Tables ---------------------------------------------------------------
    if (path.startsWith("/rest/v1/")) {
      const table = path.slice("/rest/v1/".length);
      if (req.method() !== "GET" && req.method() !== "HEAD") {
        st.calls.push({ kind: "table", name: `${req.method()} ${table}`, body, url: url.search });
        // Modification d'une ligne désignée par son identifiant : appliquée, pour que
        // la page relue montre l'état réel (ex. date de naissance renseignée).
        const id = url.searchParams.get("id")?.replace(/^eq\./, "");
        if (req.method() === "PATCH" && id && body && typeof body === "object") {
          st.tables[table] = (st.tables[table] ?? []).map((r) => (r.id === id ? { ...r, ...body } : r));
        }
        return json([], req.method() === "POST" ? 201 : 200);
      }
      const rows = filterRows(st.tables[table] ?? [], url.searchParams);
      const range = `${rows.length ? `0-${rows.length - 1}` : "*"}/${rows.length}`;
      if (req.method() === "HEAD") return route.fulfill({ status: 200, headers: { ...headers, "content-range": range }, body: "" });
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows[0] ? json(rows[0]) : json({ code: "PGRST116", message: "0 rows" }, 406);
      return json(rows);
    }
    return json({});
  });
  await context.routeWebSocket(/\/realtime\/v1\//, () => {});
}

/** Réponses par défaut des RPC du LOT 15. */
const DEFAULT_RPC = {
  mfa_recovery_status: (_b, st) => ({ mfa_mode: st.mfaMode ?? "opt_in", mfa_enabled: st.factors.some((f) => f.status === "verified"), codes_remaining: 6, generated_at: new Date().toISOString() }),
  mfa_recovery_generate: () => ({ codes: ["7KQ2M-X9D4F", "AB12C-DE34F", "GH56J-KM78N", "PQ90R-ST12V", "WX34Y-Z5678", "9ABCD-EFGH1", "JKMNP-QRST2", "VWXYZ-34567"] }),
  mfa_recovery_consume: (b, st) => {
    if ((b?.p_code ?? "") !== "7KQ2MX9D4F") return { error: "code_not_found" };
    st.factors = [];
    return { recovered: true };
  },
  family_members: () => ([
    { user_id: USER.id, role: "owner", display_name: "Maman", email: USER.email, joined_at: new Date().toISOString(), is_self: true, mfa_enabled: true },
    { user_id: P2, role: "parent", display_name: null, email: "parent2@exemple.fr", joined_at: new Date().toISOString(), is_self: false, mfa_enabled: false },
  ]),
  family_invite_create: (b) => ({ invitation_id: "inv-1", code: "AB12CDE34F", code_display: "AB12C-DE34F", expires_at: new Date(Date.now() + 864e5).toISOString(), role: b.p_role, email: String(b.p_email).trim().toLowerCase() }),
  family_audit_log: () => ([
    { id: "a1", action: "command.lock_now", actor_id: USER.id, actor_role: "owner", actor_name: "Maman", subject_child_id: CHILD, child_name: "Léa", target_table: "commands", target_id: null, target_name: null, detail: {}, created_at: new Date(Date.now() - 6e5).toISOString() },
    { id: "a2", action: "member.role_changed", actor_id: P2, actor_role: "parent", actor_name: "parent2@exemple.fr", subject_child_id: null, child_name: null, target_table: "memberships", target_id: USER.id, target_name: "Maman", detail: { from: "parent", to: "owner" }, created_at: new Date(Date.now() - 9e5).toISOString() },
    { id: "a3", action: "child.age_profile_changed", actor_id: null, actor_role: null, actor_name: null, subject_child_id: CHILD, child_name: "Léa", target_table: "children", target_id: CHILD, target_name: null, detail: { from: "young_child", to: "preteen" }, created_at: new Date(Date.now() - 1.2e6).toISOString() },
    { id: "a4", action: "view.location_map", actor_id: null, actor_role: "child", actor_name: null, subject_child_id: CHILD, child_name: "Léa", target_table: null, target_id: null, target_name: null, detail: {}, created_at: new Date(Date.now() - 1.5e6).toISOString() },
    { id: "a5", action: "action.inconnue_du_futur", actor_id: USER.id, actor_role: "owner", actor_name: "Maman", subject_child_id: null, child_name: null, target_table: null, target_id: null, target_name: null, detail: {}, created_at: new Date(Date.now() - 1.8e6).toISOString() },
  ]),
  child_create: (b) => ({ id: "child-new", family_id: b.p_family_id, display_name: b.p_display_name, birth_date: b.p_birth_date }),
  // Comme le serveur : l'attestation inscrit deux lignes au registre des consentements.
  child_attest: (b, s) => {
    const now = new Date().toISOString();
    s.tables.consents = [...(s.tables.consents ?? []),
      ...["parental_authority", "child_informed"].map((purpose, i) => ({
        id: `att-${b.p_child_id}-${i}`, family_id: FAM, child_id: b.p_child_id, purpose, basis: "parental_authority",
        granted: true, granted_by: USER.id, version: LEGAL_VERSION, source: "rpc", created_at: now }))];
    return { attested: true };
  },
  child_notice_dismiss: () => ({ dismissed: true }),
  audit_view: () => ({ logged: true }),
  account_mfa_changed: () => ({ logged: true }),
  maintenance_status: () => ({ last_retention_at: new Date(Date.now() - 5 * 3600e3).toISOString() }),
  data_request_handle: () => ({ status: "done" }),
  account_deletion_preview: () => ({ families: [{
    family_id: FAM, name: "DURAND", role: "owner", children: 1, sole_owner: true, sole_adult: false,
    other_adults: [{ user_id: P2, role: "parent", display_name: null, email: "parent2@exemple.fr" }],
  }] }),
  delete_my_account: () => ({ deleted: true, families_deleted: 0 }),
  export_child_data: () => ({
    export_metadata: { exported_at: new Date().toISOString() },
    child: { id: CHILD, display_name: "Léa <script>alert(1)</script>", birth_date: "2016-03-14", age_profile: "young_child" },
    consents: [{ id: "c1", purpose: "parental_authority", basis: "parental_authority", granted: true, version: LEGAL_VERSION, created_at: new Date().toISOString() }],
    messages: [],
  }),
};

/** Tables du LOT 15 ajoutées aux fixtures. */
const LOT15_TABLES = {
  consents: [
    { id: "cs1", family_id: FAM, child_id: CHILD, purpose: "parental_authority", basis: "parental_authority", granted: true, granted_by: USER.id, version: LEGAL_VERSION, source: "rpc", created_at: new Date(Date.now() - 864e5).toISOString() },
    { id: "cs2", family_id: FAM, child_id: CHILD, purpose: "child_informed", basis: "parental_authority", granted: true, granted_by: USER.id, version: LEGAL_VERSION, source: "rpc", created_at: new Date(Date.now() - 864e5).toISOString() },
    { id: "cs3", family_id: FAM, child_id: CHILD, purpose: "supervision", basis: "child_assent", granted: true, granted_by: "x", version: LEGAL_VERSION, source: "rpc", created_at: new Date(Date.now() - 8e7).toISOString() },
    { id: "cs4", family_id: FAM, child_id: CHILD, purpose: "location_tracking", basis: "parental_authority", granted: true, granted_by: null, version: "legacy", source: "legacy", created_at: new Date(Date.now() - 9e7).toISOString() },
  ],
  child_notices: [
    { id: "n1", family_id: FAM, child_id: CHILD, kind: "profile_changed", dedupe_key: "preteen", payload: { from: "young_child", to: "preteen" }, created_at: new Date().toISOString(), dismissed_at: null },
  ],
  data_requests: [
    { id: "dr1", family_id: FAM, child_id: CHILD, kind: "access", status: "pending", child_note: "Je voudrais voir mes données", response_note: null, handled_at: null, created_at: new Date().toISOString() },
  ],
  family_invitations: [
    { id: "inv-0", family_id: FAM, email: "tiers@exemple.fr", role: "guardian", expires_at: new Date(Date.now() + 5e7).toISOString(), consumed_at: null, revoked_at: null, created_at: new Date().toISOString() },
  ],
};

/* ------------------------------ Outils ---------------------------------- */

async function open(st, { vp = DESKTOP, view = "overview", withSession = true, hash = "" } = {}) {
  const context = await browser.newContext({ ...vp, ...CONTEXT, colorScheme: "light", acceptDownloads: true });
  await mockNetwork(context, st);
  await context.addInitScript(([key, sess, v]) => {
    try {
      if (sessionStorage.getItem("e2e-init")) return;
      sessionStorage.setItem("e2e-init", "1");
      localStorage.clear();
      if (sess) localStorage.setItem(key, JSON.stringify(sess));
      localStorage.setItem("cp.view", v);
      localStorage.setItem("cp.theme", "light");
    } catch { /* */ }
  }, [STORAGE_KEY, withSession ? session(st) : null, view]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base + hash);
  if (view === "settings") await ouvrirReglages(page, "compte");
  return { context, page, errors };
}
const calls = (st, name) => st.calls.filter((c) => c.name === name);
async function settle(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(250);
}
async function shot(page, name) {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true, animations: "disabled" });
}
async function noOverflow(page, label) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over <= 0, `${label} : aucun défilement horizontal à 375 px (${over}px)`);
}
async function run(label, fn) {
  console.log(`→ ${label}`);
  try { await fn(); } catch (e) {
    failures.push(`${label} : ${e.message.split("\n")[0]}`);
    console.log(`  ✗ ${e.message.split("\n")[0]}`);
    // Pour comprendre un échec : la ligne qui attendait (sélecteur Playwright).
    const wait = e.message.split("\n").find((l) => l.includes("waiting for"));
    if (wait) console.log(`    ${wait.trim()}`);
  }
}

try {
  await run("A — lien expiré", async () => {
    const st = makeState();
    const { context, page } = await open(st, { withSession: false, hash: "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired" });
    await page.getByRole("heading", { name: "Application parent" }).waitFor();
    expect(await page.getByRole("alert").filter({ hasText: "Ce lien a expiré" }).isVisible(), "message « lien expiré » affiché");
    expect(!page.url().includes("error_code"), "fragment d'erreur retiré de l'adresse");
    await context.close();
  });

  await run("B — mot de passe oublié", async () => {
    const st = makeState();
    const { context, page } = await open(st, { withSession: false });
    await page.getByRole("button", { name: "Mot de passe oublié ?" }).click();
    expect(!(await page.locator("#login-password").count()), "le champ mot de passe disparaît");
    await page.getByLabel("E-mail").fill("parent@exemple.fr");
    await page.getByRole("button", { name: "Envoyer le lien" }).click();
    await page.getByRole("status").filter({ hasText: "Si un compte existe" }).waitFor();
    const rec = calls(st, "recover")[0];
    expect(rec?.body?.email === "parent@exemple.fr", "e-mail envoyé au service");
    const redirect = rec && new URL(rec.url).searchParams.get("redirect_to");
    expect(redirect === base, `adresse de retour = la console (${redirect})`);
    await shot(page, "B-mot-de-passe-oublie");
    await page.getByRole("button", { name: "Retour à la connexion" }).click();
    expect(await page.locator("#login-password").isVisible(), "retour à la connexion");
    await context.close();
  });

  await run("C — nouveau mot de passe après le lien", async () => {
    const st = makeState();
    const token = session(st).access_token;
    const { context, page } = await open(st, { withSession: false, hash: `#access_token=${token}&expires_at=${Math.floor(Date.now() / 1000) + 3600}&expires_in=3600&refresh_token=r&token_type=bearer&type=recovery` });
    await page.getByRole("heading", { name: "Nouveau mot de passe" }).waitFor({ timeout: 15000 });
    const [href, histLen] = await page.evaluate(() => [location.href, history.length]);
    // about:blank + la page = 2 entrées ; `location.hash = ''` (client Supabase) en
    // ajouterait une 3e, et « Précédent » ramènerait l'adresse avec les jetons.
    expect(!href.includes("access_token") && histLen === 2, `jetons retirés de l'adresse sans entrée d'historique (${histLen})`);
    await page.getByLabel("Nouveau mot de passe", { exact: true }).fill("court");
    await page.getByLabel("Confirmer le mot de passe").fill("court");
    await page.getByRole("button", { name: "Enregistrer le mot de passe" }).click();
    expect(await page.getByRole("alert").filter({ hasText: "au moins 10 caractères" }).isVisible(), "mot de passe trop court refusé");
    await page.getByLabel("Nouveau mot de passe", { exact: true }).fill("phrase secrète longue");
    await page.getByLabel("Confirmer le mot de passe").fill("phrase secrète autre");
    await page.getByRole("button", { name: "Enregistrer le mot de passe" }).click();
    expect(await page.getByRole("alert").filter({ hasText: "pas identiques" }).isVisible(), "confirmation différente refusée");
    expect(calls(st, "update_user").every((c) => !c.body?.password), "rien n'est envoyé tant que la saisie est invalide");
    await page.getByLabel("Confirmer le mot de passe").fill("phrase secrète longue");
    await shot(page, "C-nouveau-mot-de-passe");
    await page.getByRole("button", { name: "Enregistrer le mot de passe" }).click();
    await page.locator(".shell h1").waitFor({ timeout: 15000 });
    expect(calls(st, "update_user").some((c) => c.body?.password === "phrase secrète longue"), "nouveau mot de passe envoyé");
    expect(await page.getByTestId("mfa-reminder").isVisible(), "console ouverte, rappel de double authentification affiché");
    await context.close();
  });

  await run("C2 — lien de réinitialisation refusé", async () => {
    const st = makeState();
    const { context, page } = await open(st, { withSession: false, hash: `#access_token=jeton-refuse&expires_in=3600&refresh_token=r&token_type=bearer&type=recovery` });
    await page.getByRole("heading", { name: "Application parent" }).waitFor({ timeout: 15000 });
    expect(await page.getByText("expiré", { exact: false }).first().isVisible(), "retour à la connexion avec l'explication du lien");
    expect(!(await page.getByRole("heading", { name: "Nouveau mot de passe" }).count()), "pas d'écran « nouveau mot de passe » sans session");
    const flag = await page.evaluate(() => sessionStorage.getItem("cp.recovery"));
    expect(flag === null, "aucune réinitialisation laissée en attente dans l'onglet");
    // Connexion puis déconnexion : le message « lien expiré » ne revient pas.
    await page.getByLabel("E-mail").fill("parent@exemple.fr");
    await page.locator("#login-password").fill("phrase secrète longue");
    await page.getByRole("button", { name: "Se connecter" }).click();
    await page.locator(".shell h1").waitFor({ timeout: 15000 });
    await page.getByRole("button", { name: "Déconnexion" }).click();
    await page.getByRole("heading", { name: "Application parent" }).waitFor();
    expect(!(await page.getByText("expiré", { exact: false }).count()), "après une connexion, le message « lien expiré » ne réapparaît pas");
    await context.close();
  });

  await run("D — connexion avec double authentification", async () => {
    const st = makeState({ factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }] });
    const { context, page } = await open(st, { withSession: false });
    await page.getByLabel("E-mail").fill("parent@exemple.fr");
    await page.locator("#login-password").fill("phrase secrète longue");
    await page.getByRole("button", { name: "Se connecter" }).click();
    await page.getByRole("heading", { name: "Vérification en deux étapes" }).waitFor();
    expect(!(await page.locator(".shell").count()), "la console n'est pas affichée avant le code");
    await shot(page, "D-verification");
    await page.getByLabel("Code à 6 chiffres").fill("000000");
    await page.getByRole("button", { name: "Vérifier" }).click();
    await page.getByRole("alert").filter({ hasText: "Code incorrect" }).waitFor();
    expect(true, "code faux : message clair");
    await page.getByLabel("Code à 6 chiffres").fill("12 34 56");
    expect(await page.getByLabel("Code à 6 chiffres").inputValue() === GOOD_TOTP, "saisie limitée aux chiffres");
    await page.getByRole("button", { name: "Vérifier" }).click();
    await page.locator(".shell h1").waitFor();
    expect(calls(st, "verify").at(-1)?.body?.code === GOOD_TOTP, "code envoyé au service");
    expect(!(await page.getByTestId("mfa-reminder").count()), "pas de rappel quand la double authentification est active");
    await context.close();
  });

  await run("E — code de secours", async () => {
    const st = makeState({ factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }] });
    const { context, page } = await open(st);
    await page.getByRole("button", { name: "Je n’ai plus accès à mon application de codes" }).click();
    expect(await page.getByText("La double authentification sera ensuite retirée").isVisible(), "conséquence expliquée avant d'utiliser un code");
    await page.getByLabel("Code de secours (10 caractères)").fill("0000000000");
    await page.getByRole("button", { name: "Utiliser ce code" }).click();
    await page.getByRole("alert").filter({ hasText: "Code de secours incorrect" }).waitFor();
    expect(true, "code de secours faux : refusé");
    await page.getByLabel("Code de secours (10 caractères)").fill("7kq2m-x9d4f");
    await shot(page, "E-code-de-secours");
    await page.getByRole("button", { name: "Utiliser ce code" }).click();
    await page.locator(".shell h1").waitFor();
    expect(calls(st, "mfa_recovery_consume").at(-1)?.body?.p_code === "7KQ2MX9D4F", "code normalisé envoyé (forme du serveur)");
    expect(await page.getByTestId("mfa-reminder").isVisible(), "console ouverte, rappel de réactivation");
    await context.close();
  });

  await run("F — proposition et inscription guidée", async () => {
    const st = makeState({ user: { user_metadata: {} } });
    const { context, page } = await open(st);
    await page.getByRole("heading", { name: "Protégez l’accès à votre application parent" }).waitFor();
    await shot(page, "F-proposition");
    await page.getByRole("button", { name: "Activer maintenant" }).click();
    await page.getByRole("img", { name: "QR code à scanner avec votre application de codes" }).waitFor();
    expect(await page.getByTestId("mfa-secret").textContent() === "JBSWY3DPEHPK3PXP", "clé de saisie manuelle affichée");
    await page.getByLabel("Code à 6 chiffres").fill(GOOD_TOTP);
    await shot(page, "F-inscription");
    await page.getByRole("button", { name: "Activer", exact: true }).click();
    await page.getByTestId("recovery-codes").waitFor();
    expect(await page.getByTestId("recovery-codes").locator("li").count() === 8, "8 codes de secours affichés");
    expect(await page.evaluate(() => document.activeElement?.textContent) === "Notez vos codes de secours", "focus sur le titre des codes de secours");
    const finish = page.getByRole("button", { name: "Terminer" });
    expect(await finish.isDisabled(), "« Terminer » exige d'avoir noté les codes");
    await shot(page, "F-codes-de-secours");
    await page.getByLabel("J’ai noté mes codes de secours en lieu sûr").check();
    await finish.click();
    await page.locator(".shell h1").waitFor();
    expect(calls(st, "update_user").some((c) => c.body?.data?.mfa_offer_seen_at), "proposition marquée comme vue dans le compte");
    expect(!(await page.getByTestId("mfa-reminder").count()), "plus de rappel après activation");
    await context.close();

    const st2 = makeState({ user: { user_metadata: {} } });
    const r = await open(st2);
    await r.page.getByRole("button", { name: "Plus tard" }).click();
    await r.page.locator(".shell h1").waitFor();
    expect(await r.page.getByTestId("mfa-reminder").isVisible(), "« Plus tard » : console + rappel discret");
    await r.page.getByTestId("mfa-reminder").locator("summary").click();
    await r.page.getByRole("button", { name: "Activer la double authentification" }).click();
    await r.page.getByRole("img", { name: "QR code à scanner avec votre application de codes" }).waitFor();
    await r.page.getByRole("button", { name: "Annuler" }).click();
    await r.page.locator(".shell h1").waitFor();
    await settle(r.page);
    expect(calls(st2, "unenroll").some((c) => c.factor === "factor-new"), "abandon de l'inscription : facteur non vérifié retiré");
    await r.context.close();
  });

  await run("F2 — mode « obligatoire »", async () => {
    const st = makeState({ user: { user_metadata: {} }, mfaMode: "required" });
    const { context, page } = await open(st);
    await page.getByText("Pour ce service, la double authentification est obligatoire").waitFor();
    expect(!(await page.getByRole("button", { name: "Plus tard" }).count()), "aucun « Plus tard » en mode obligatoire");
    expect(!(await page.locator(".shell").count()), "console non affichée sans facteur");
    await page.getByRole("button", { name: "Activer maintenant" }).click();
    await page.getByRole("img", { name: "QR code à scanner avec votre application de codes" }).waitFor();
    expect(calls(st, "enroll").at(-1)?.body?.issuer === "Amana", "nom affiché dans l'application de codes (issuer)");
    await page.getByRole("button", { name: "Annuler" }).click();
    expect(await page.getByText("Pour ce service, la double authentification est obligatoire").isVisible(), "« Annuler » revient à l'obligation, pas à la console");
    await shot(page, "F2-obligatoire");
    await page.getByRole("button", { name: "Se déconnecter" }).click();
    await page.getByRole("heading", { name: "Application parent" }).waitFor();
    expect(calls(st, "logout").length >= 1, "déconnexion possible");
    await context.close();

    // Inscription complète en mode obligatoire : les codes de secours sont montrés
    // (même si la proposition a déjà été vue sur ce compte), puis la console.
    const st3 = makeState({ mfaMode: "required" });
    const r3 = await open(st3);
    await r3.page.getByRole("button", { name: "Activer maintenant" }).click();
    await r3.page.getByLabel("Code à 6 chiffres").fill(GOOD_TOTP);
    await r3.page.getByRole("button", { name: "Activer", exact: true }).click();
    await r3.page.getByTestId("recovery-codes").waitFor();
    expect(await r3.page.getByTestId("recovery-codes").locator("li").count() === 8, "mode obligatoire : codes de secours affichés après l'activation");
    await r3.page.getByLabel("J’ai noté mes codes de secours en lieu sûr").check();
    await r3.page.getByRole("button", { name: "Terminer" }).click();
    await r3.page.locator(".shell h1").waitFor();
    expect(!(await r3.page.getByRole("heading", { name: "Protégez l’accès à votre application parent" }).count()), "après « Terminer » : la console, pas une nouvelle proposition");
    await r3.context.close();

    const st2 = makeState({ factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }], aal: "aal2", mfaMode: "required" });
    const r = await open(st2, { view: "settings" });
    await r.page.getByTestId("mfa-block").getByText("Activée", { exact: true }).waitFor();
    expect(!(await r.page.getByRole("button", { name: "Désactiver…" }).count()), "mode obligatoire : pas de bouton « Désactiver »");
    await r.context.close();
  });

  await run("G — Réglages › Compte et sécurité", async () => {
    const st = makeState({ factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }], aal: "aal2" });
    const { context, page } = await open(st, { view: "settings" });
    await page.getByRole("heading", { name: "Compte et sécurité" }).waitFor();
    const block = page.getByTestId("mfa-block");
    await block.getByText("Activée").waitFor();
    expect(calls(st, "account_mfa_changed").length >= 1, "au chargement, l'état de la double authentification est retracé (changements faits hors console)");
    expect(await block.getByText("6 codes de secours restants.").isVisible(), "codes de secours restants affichés");
    await block.getByRole("button", { name: "Créer de nouveaux codes de secours" }).click();
    expect(await block.getByText("Les anciens codes ne fonctionneront plus.").first().isVisible()
           && !calls(st, "mfa_recovery_generate").length, "confirmation demandée avant de remplacer les codes");
    await block.getByRole("button", { name: "Créer les nouveaux codes" }).click();
    await page.getByTestId("recovery-codes").waitFor();
    expect(calls(st, "mfa_recovery_generate").length === 1, "nouveaux codes demandés au serveur");
    await page.getByLabel("J’ai noté mes codes de secours en lieu sûr").check();
    await page.getByRole("button", { name: "Terminer" }).click();
    // Connexion de plus de 24 h : Supabase exige un code reçu par e-mail (nonce).
    st.requireNonce = true;
    await page.getByLabel("Nouveau mot de passe", { exact: true }).fill("phrase secrète longue");
    await page.getByLabel("Confirmer le mot de passe").fill("phrase secrète longue");
    await page.getByRole("button", { name: "Changer le mot de passe" }).click();
    await page.getByLabel("Code reçu par e-mail").waitFor();
    expect(calls(st, "update_user_refused").length === 1 && calls(st, "reauthenticate").length === 1,
      "mot de passe refusé (reauthentication_needed) : code envoyé par e-mail");
    // Code faux : message, puis le clic suivant redemande un code (pas de blocage).
    await page.getByLabel("Code reçu par e-mail").fill("000000");
    await page.getByRole("button", { name: "Changer le mot de passe" }).click();
    await page.getByRole("alert").filter({ hasText: "incorrect ou a expiré" }).waitFor();
    await page.getByRole("button", { name: "Changer le mot de passe" }).click();
    await page.getByLabel("Code reçu par e-mail").waitFor();
    expect(calls(st, "reauthenticate").length === 2, "code faux ou expiré : un nouveau code est envoyé au clic suivant");
    await page.getByLabel("Code reçu par e-mail").fill("246810");
    await page.getByRole("button", { name: "Changer le mot de passe" }).click();
    await page.getByRole("status").filter({ hasText: "Mot de passe modifié." }).waitFor();
    expect(calls(st, "update_user").some((c) => c.body?.password === "phrase secrète longue" && c.body?.nonce === "246810"),
      "changement de mot de passe envoyé AVEC le code");
    st.requireNonce = false;

    // Désactiver la double authentification : nouveau code exigé, puis trace au journal.
    await block.getByRole("button", { name: "Désactiver…" }).click();
    const off = block.getByRole("button", { name: "Désactiver", exact: true });
    expect(await off.isDisabled(), "désactivation bloquée sans nouveau code");
    const verifiesBeforeOff = calls(st, "verify").length;
    await block.getByLabel("Code à 6 chiffres").fill(GOOD_TOTP);
    await off.click();
    await block.getByText("Non activée", { exact: true }).waitFor();
    const seq = st.calls.map((c) => c.name);
    expect(calls(st, "verify").length === verifiesBeforeOff + 1 && seq.lastIndexOf("verify") < seq.indexOf("unenroll"),
      "nouveau code vérifié AVANT de retirer le facteur");
    expect(calls(st, "account_mfa_changed").length >= 1, "désactivation inscrite au journal (RPC account_mfa_changed)");
    // Pour la suite (suppression du compte par code) : facteur rétabli.
    st.factors = [{ id: "factor-1", factor_type: "totp", status: "verified" }]; st.aal = "aal2";
    await page.reload(); await ouvrirReglages(page, "compte"); await page.getByTestId("mfa-block").getByText("Activée").waitFor();
    await page.getByLabel("Nouvelle adresse e-mail").fill("nouvelle@exemple.fr");
    await page.getByRole("button", { name: "Changer l’adresse" }).click();
    await page.getByRole("status").filter({ hasText: "nouvelle@exemple.fr" }).waitFor();
    expect(calls(st, "email_change").some((c) => c.body?.email === "nouvelle@exemple.fr"), "changement d'adresse envoyé");

    const del = page.getByTestId("delete-account");
    await del.getByRole("button", { name: "Supprimer mon compte…" }).click();
    await del.getByText("vous êtes le seul propriétaire").waitFor();
    const confirmBtn = del.getByRole("button", { name: "Supprimer définitivement mon compte" });
    expect(await confirmBtn.isDisabled(), "suppression bloquée sans décision");
    await del.getByLabel("La confier à parent2@exemple.fr, qui en devient propriétaire").check();
    expect(await confirmBtn.isDisabled(), "suppression bloquée sans confirmation par l'e-mail");
    await del.getByLabel("Saisissez votre adresse e-mail pour confirmer").fill("PARENT@exemple.fr");
    expect(await confirmBtn.isDisabled(), "suppression bloquée sans nouvelle authentification");
    const verifiesBefore = calls(st, "verify").length;
    await del.getByLabel("Code à 6 chiffres").fill(GOOD_TOTP);
    await shot(page, "G-suppression-compte");
    await confirmBtn.click();
    await page.getByRole("heading", { name: "Application parent" }).waitFor();
    const d = calls(st, "delete_my_account")[0]?.body?.p_decisions;
    expect(JSON.stringify(d) === JSON.stringify([{ family_id: FAM, action: "transfer", new_owner: P2 }]), `décision envoyée (${JSON.stringify(d)})`);
    const order = st.calls.map((c) => c.name);
    expect(calls(st, "verify").length === verifiesBefore + 1
      && order.lastIndexOf("verify") < order.indexOf("delete_my_account"), "nouveau code vérifié juste AVANT la suppression");
    expect(!(await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY)), "session locale effacée");
    await context.close();
  });

  await run("H — Famille", async () => {
    const st = makeState({
      aal: "aal2", factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }],
      tables: {
        ...LOT15_TABLES,
        children: [...TABLES.children, { id: "child-old", family_id: FAM, display_name: "Hugo", birth_date: null, age_profile: "young_child", user_id: null, created_at: new Date().toISOString() }],
      },
    });
    const { context, page, errors } = await open(st, { view: "family" });
    await page.getByTestId("members-card").getByText("parent2@exemple.fr").first().waitFor();
    // La note d'âge vient d'une AUTRE lecture que la carte des membres (listNotices, dans le
    // chargement de la page Famille) : elle peut arriver après — on l'attend (bornée), au
    // lieu de lire sa visibilité à l'instant (course révélée par le LOT 17, qui ajoute des
    // lectures à cette page).
    const note = page.getByTestId("age-notices").getByText("Léa est maintenant dans la tranche « Préado ».");
    await note.waitFor({ state: "visible", timeout: 10_000 }).catch(() => {});
    expect(await note.isVisible(), "note d'âge affichée");
    expect(await page.getByTestId("age-notices").getByText("Aucune fonction nouvelle n’a été activée.").isVisible(), "aucune activation automatique annoncée");
    await page.getByTestId("age-notices").getByRole("button", { name: "J’ai compris" }).click();
    await settle(page);
    expect(calls(st, "child_notice_dismiss")[0]?.body?.p_notice_id === "n1", "note marquée comme lue");

    // Adultes et invitation.
    expect(await page.getByLabel("Rôle de parent2@exemple.fr").isVisible(), "le propriétaire peut changer le rôle d'un adulte");
    await page.getByLabel("Rôle de parent2@exemple.fr").selectOption("guardian");
    expect(!calls(st, "family_member_set_role").length, "choisir dans la liste n'applique rien (clavier : pas de changement à chaque flèche)");
    await page.getByRole("button", { name: "Donner le rôle « Tuteur » à parent2@exemple.fr" }).click();
    await settle(page);
    expect(calls(st, "family_member_set_role")[0]?.body?.p_role === "guardian", "rôle appliqué au bouton « Changer le rôle »");
    await page.getByTestId("open-invite").click();
    await page.getByLabel("Adresse e-mail de la personne").fill(" Parent2@Exemple.fr ");
    await page.locator("#invite-role").selectOption("guardian");
    await page.getByRole("button", { name: "Créer l’invitation" }).click();
    await page.getByTestId("invite-ticket").waitFor();
    expect(await page.getByTestId("invite-ticket").getByText("AB12C-DE34F").isVisible(), "code d'invitation affiché groupé 5+5");
    // « Aucun adulte n'a reçu l'invitation » (parent, 25/12/2026) : dit en clair, et envoyée en un geste.
    const billet = page.getByTestId("invite-ticket");
    expect(await billet.getByText("Rien ne part tout seul : envoyez-lui l’invitation.").isVisible(), "l'application dit que rien ne part tout seul");
    const courriel = new URL(await billet.getByTestId("invite-mail").getAttribute("href"));
    const texte = courriel.searchParams.get("body");
    expect(courriel.protocol === "mailto:" && courriel.pathname === "parent2@exemple.fr" && !!courriel.searchParams.get("subject"), "« Par e-mail » : à la bonne adresse, avec un objet");
    expect(texte.includes("#invitation=AB12CDE34F&adresse=parent2%40exemple.fr") && texte.includes("AB12C-DE34F") && !texte.includes("{"), `message : lien, adresse et code (${texte.slice(0, 200)})`);
    const whatsapp = new URL(await billet.getByTestId("invite-whatsapp").getAttribute("href"));
    expect(whatsapp.origin === "https://wa.me" && whatsapp.searchParams.get("text").replace(/\n/g, "\r\n") === texte, "« Par WhatsApp » : le même message, destinataire choisi par le parent");
    const inv = calls(st, "family_invite_create")[0]?.body;
    expect(inv?.p_family_id === FAM && inv?.p_role === "guardian", "invitation : famille et rôle envoyés");
    expect(await page.getByText("tiers@exemple.fr · Tuteur").isVisible(), "invitations en attente listées");

    // Journal (dans le tiroir « Historique des changements »).
    await page.getByTestId("journal-drawer").locator("> summary").click();
    const journal = page.getByTestId("journal");
    expect(await journal.getByText("Verrouillage de l’appareil demandé").isVisible(), "libellé français d'une commande");
    expect(await journal.getByText("pour Léa").first().isVisible(), "enfant concerné affiché");
    expect(await journal.getByText("Vous").first().isVisible(), "« Vous » pour ses propres actions");
    expect(await journal.getByText("Concerne : Maman · Parent → Propriétaire").isVisible(), "changement de rôle détaillé");
    expect(await journal.getByText("Jeune enfant → Préado").isVisible(), "changement de tranche détaillé");
    expect(await journal.getByText("Automatique").isVisible(), "action du système");
    expect(await journal.getByText("Appareil de Léa").isVisible(), "action de l'appareil de l'enfant");
    expect(await journal.getByText("Autre action").isVisible(), "action inconnue : jamais de code technique");
    expect(!(await journal.getByText("inconnue_du_futur").count()), "aucun code brut affiché");

    // Attestation d'un enfant ancien.
    // Enfant créé avant le lot, sans date de naissance : elle est demandée d'abord
    // (le serveur refuse attestation et appairage sans elle).
    const hugoCard = page.locator("article.child-card").filter({ hasText: "Hugo" });
    expect(await hugoCard.getByTestId("birth-needed").isVisible() && !(await page.getByTestId("attest-box").count()),
      "sans date de naissance : elle est demandée avant l'attestation");
    await page.getByRole("button", { name: "Modifier le profil de Hugo" }).click();
    await page.getByTestId("child-edit").getByLabel("Date de naissance").fill("2017-05-02");
    await page.getByTestId("child-edit").getByRole("button", { name: "Enregistrer" }).click();
    await settle(page);
    const attest = page.getByTestId("attest-box");
    await attest.waitFor();
    expect(await attest.isVisible(), "attestation demandée pour l'enfant créé avant le lot");
    expect(await hugoCard.getByTestId("pair-device").count() === 0,
      "sans attestation : aucun bouton d'appairage pour cet enfant (le serveur refuserait de toute façon)");
    const confirm = attest.getByRole("button", { name: "Confirmer" });
    expect(await confirm.isDisabled(), "attestation : les deux cases sont exigées");
    await attest.getByLabel("J’exerce l’autorité parentale sur cet enfant.").check();
    await attest.getByLabel(/J’ai expliqué à l’enfant/).check();
    await confirm.click();
    await settle(page);
    const at = calls(st, "child_attest")[0]?.body;
    expect(at?.p_child_id === "child-old" && LEGAL_VERSION && at?.p_attestation?.version === LEGAL_VERSION && /^[0-9a-f]{64}$/.test(at?.p_attestation?.text_hash ?? ""), "attestation versionnée et empreinte des textes envoyées");
    expect(await hugoCard.getByTestId("pair-device").count() === 1, "après l'attestation : appairage proposé pour cet enfant");

    // Modification du profil.
    await page.getByRole("button", { name: "Modifier le profil de Léa" }).click();
    const edit = page.getByTestId("child-edit");
    await edit.getByLabel("Prénom de l’enfant").fill("Léa-Marie");
    await edit.getByLabel("Date de naissance").fill("2099-01-01");
    await edit.getByRole("button", { name: "Enregistrer" }).click();
    expect(await edit.getByRole("alert").filter({ hasText: "dans le futur" }).isVisible(), "date future refusée");
    await edit.getByLabel("Date de naissance").fill("2015-03-14");
    await edit.getByRole("button", { name: "Enregistrer" }).click();
    await settle(page);
    const patch = st.calls.find((c) => c.name === "PATCH children" && c.body?.display_name === "Léa-Marie");
    expect(patch?.body?.display_name === "Léa-Marie" && patch?.body?.birth_date === "2015-03-14" && !("age_profile" in (patch?.body ?? {})),
      "rectification envoyée sans tranche d'âge (calculée par le serveur)");

    // Assistant de création.
    await page.getByTestId("add-child").click();
    const wiz = page.getByTestId("child-wizard");
    await wiz.getByLabel("Prénom de l’enfant").fill("Inès");
    await wiz.getByLabel("Date de naissance").fill("2030-01-01");
    await wiz.getByRole("button", { name: "Continuer" }).click();
    expect(await wiz.getByRole("alert").filter({ hasText: "dans le futur" }).isVisible(), "assistant : date future refusée");
    const y = new Date().getFullYear();
    await wiz.getByLabel("Date de naissance").fill(`${y - 12}-01-15`);
    expect(await wiz.getByText("Tranche d’âge : Préado").isVisible(), "assistant : aperçu de la tranche d'âge");
    await wiz.getByRole("button", { name: "Continuer" }).click();
    const cont = wiz.getByRole("button", { name: "Continuer" });
    expect(await cont.isDisabled(), "assistant : engagement exigé");
    expect(await page.evaluate(() => document.activeElement?.tagName) === "LEGEND", "assistant : le focus passe au titre de l'étape");
    await wiz.getByText("Lire la notice à expliquer à Inès (11 ans et plus)").click();
    expect(await wiz.getByText("Ce qui est partagé avec tes parents").isVisible(), "assistant : notice adaptée à l'âge lisible sur place");
    await wiz.getByLabel("J’exerce l’autorité parentale sur cet enfant.").check();
    await wiz.getByLabel(/J’ai expliqué à l’enfant/).check();
    await cont.click();
    expect(!(await wiz.getByLabel("Pouvoir demander sa position").isChecked()), "position NON cochée d'avance");
    expect(!(await wiz.getByLabel("Être prévenu des arrivées dans une zone").isChecked()), "zones NON cochées d'avance");
    expect(!(await wiz.getByLabel("Limiter le temps d’écran").isChecked()), "limite de temps NON cochée d'avance");
    expect(await wiz.getByLabel("Filtrer les sites inadaptés").isChecked(), "filtrage proposé coché (protecteur, sans collecte nouvelle)");
    expect(await wiz.getByText("Suggestion pour cet âge : 120 minutes par jour.").isVisible(), "suggestion de temps selon l'âge");
    await wiz.getByLabel("Limiter le temps d’écran").check();
    await shot(page, "H-assistant");
    await wiz.getByRole("button", { name: "Créer le profil" }).click();
    await settle(page);
    const cc = calls(st, "child_create")[0]?.body;
    expect(cc?.p_display_name === "Inès" && cc?.p_birth_date === `${y - 12}-01-15`, "assistant : prénom et date envoyés");
    expect(JSON.stringify(cc?.p_setup) === JSON.stringify({ filtering: true, location: "off", geofence_alerts: false, screen_time_minutes: 120 }),
      `assistant : réglages envoyés (${JSON.stringify(cc?.p_setup)})`);
    const niveau = st.calls.find((c) => c.name === "PATCH filter_policy")?.body;
    expect(niveau?.age_preset === "preteen" && niveau?.whitelist_only === false && niveau?.ask_to_browse === true
      && niveau?.blocked_categories?.includes("social"), `assistant : niveau de filtrage conseillé appliqué (${JSON.stringify(niveau)})`);
    expect(cc?.p_attestation?.parental_authority === true && cc?.p_attestation?.child_informed === true, "assistant : attestation envoyée");
    await shot(page, "H-famille");
    expect(errors.length === 0, `aucune erreur JavaScript (${errors.join(" | ")})`);
    await context.close();
  });

  await run("H2 — deux téléphones du même modèle : distinguer, avertir, retirer le bon (LOT 24)", async () => {
    // Incident du 10/12/2026 : deux téléphones du même modèle indiscernables, le parent a retiré celui en
    // service. Données fictives : Léa (famille DURAND), un ancien téléphone muet depuis 2 jours.
    const now = Date.now();
    const iso = (msAgo) => new Date(now - msAgo).toISOString();
    const tel = (id, enrolledAgo, seenAgo) => ({ id, family_id: FAM, child_id: CHILD, platform: "android", mode: "standard",
      label: null, model: "SM-E2E01", enrolled_at: iso(enrolledAgo), last_seen_at: iso(seenAgo), revoked_at: null });
    const st = makeState({
      aal: "aal2", factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }],
      tables: { ...LOT15_TABLES, devices: [tel("dev-ancien", 2 * 864e5 + 36e5, 2 * 864e5), tel("dev-nouveau", 80 * 6e4, 6e4)] },
    });
    const { context, page, errors } = await open(st, { view: "family" });
    const metas = page.getByTestId("device-meta");
    await metas.first().waitFor({ timeout: 15_000 });
    expect(await metas.count() === 2, "les deux téléphones sont listés");
    // Lot 2 (2a + Audit #5) : l'appareil à vérifier (muet) passe en premier, le téléphone actif en second.
    expect(/Sans nouvelles/.test(await page.getByTestId("device-presence").first().innerText()), "l'ancien, muet, passe en premier (à vérifier)");
    expect(/En ligne/.test(await page.getByTestId("device-presence").nth(1).innerText()), "le téléphone en ligne en second");
    expect(await page.getByText(/^SM-E2E01 · relié le /).count() >= 2, "même modèle : suffixe « relié le … » sur les deux");
    expect(/Relié le .*Dernières nouvelles : /.test(await metas.first().textContent()), "date de liaison et dernières nouvelles affichées");
    expect(await page.getByTestId("device-silent-suggest").isVisible(), "retrait proposé pour le téléphone muet depuis 2 jours");
    await shot(page, "famille-deux-memes-modeles");

    // Le parent ouvre « Détails & options » puis le retrait du téléphone EN SERVICE (le second) : avertissement.
    await page.getByTestId("device-card").nth(1).getByTestId("device-details-toggle").click();
    await page.getByRole("button", { name: /^Retirer l’appareil SM-E2E01/ }).first().click();
    const warn = page.getByTestId("device-revoke-warning");
    await warn.waitFor({ timeout: 5_000 });
    expect(/semble être celui en service/.test(await warn.innerText()), "avertissement : ce téléphone semble être celui en service");
    expect(await page.getByText(/actif à l’instant|actif il y a/).count() > 0
      && await page.getByText(/toutes les restrictions seront levées/).count() > 0,
      "la confirmation rappelle l'appairage, l'activité et les conséquences");
    await shot(page, "famille-retrait-avertissement");
    // « Retirer plutôt l'autre » : la confirmation passe sur l'ancien téléphone.
    await warn.getByRole("button", { name: "Retirer plutôt l’autre" }).click();
    expect(!(await warn.isVisible().catch(() => false)), "plus d'avertissement pour l'ancien téléphone");
    expect(await page.getByText(/sans nouvelles il y a/).count() > 0, "confirmation de l'ancien : « sans nouvelles … »");
    await page.getByRole("button", { name: "Retirer l’appareil", exact: true }).click();
    await settle(page);
    const retrait = calls(st, "PATCH devices");
    expect(retrait.length === 1 && /dev-ancien/.test(retrait[0].url), `c'est l'ANCIEN téléphone qui est retiré (${retrait.map((c) => c.url).join(" | ")})`);
    expect(!errors.length, `aucune erreur de page (${errors.join(" | ")})`);
    await context.close();
  });

  await run("I bis — ouvrir le lien d'une invitation", async () => {
    const hash = "#invitation=AB12CDE34F&adresse=parent2%40exemple.fr";
    // Sans compte : l'écran de création s'ouvre, avec l'adresse invitée ; le code quitte l'adresse de la page.
    const sans = await open(makeState(), { withSession: false, hash });
    await sans.page.getByTestId("login-invited").waitFor();
    expect(await sans.page.locator("#login-email").inputValue() === "parent2@exemple.fr", "adresse invitée déjà remplie");
    expect(await sans.page.locator("#login-confirm").isVisible(), "écran de création de compte ouvert d'emblée");
    expect(!(await sans.page.evaluate(() => location.href)).includes("invitation"), "code retiré de l'adresse de la page");
    await sans.page.reload();
    await sans.page.getByTestId("login-invited").waitFor();
    expect(await sans.page.locator("#login-email").inputValue() === "parent2@exemple.fr", "gardé sur l'appareil le temps de confirmer l'e-mail");
    await sans.context.close();

    // Compte prêt, sans famille : le code est rempli, un appui suffit ; puis il est oublié.
    const st = makeState({
      aal: "aal2", factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }],
      tables: { families: [] },
      rpc: { family_invite_accept: (b, s) => { s.tables.families = clone(TABLES.families); return { family_id: FAM, family_name: "DURAND", role: "parent" }; } },
    });
    const { context, page } = await open(st, { hash });
    const form = page.getByTestId("join-form");
    await form.waitFor();
    expect(await form.getByLabel("Code d’invitation").inputValue() === "AB12C-DE34F", "code déjà rempli");
    expect(await form.evaluate((f) => !!(f.compareDocumentPosition([...document.querySelectorAll("h1, h2, h3")].find((h) => h.textContent.includes("Créer une famille"))) & Node.DOCUMENT_POSITION_FOLLOWING)), "« Rejoindre » avant « Créer une famille »");
    await form.getByRole("button", { name: "Rejoindre la famille" }).click();
    await page.locator(".shell h1").waitFor();
    expect(calls(st, "family_invite_accept").at(-1)?.body?.p_code === "AB12CDE34F", "invitation acceptée en un appui");
    expect(await page.evaluate(() => localStorage.getItem("cp.invitation")) === null, "invitation oubliée une fois utilisée");
    await context.close();
  });

  await run("I — rejoindre une famille par code", async () => {
    let joined = false;
    const st = makeState({
      aal: "aal2", factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }],
      tables: { families: [] },
      rpc: { family_invite_accept: (b, s) => {
        if (b.p_code !== "AB12CDE34F") return { error: "code_not_found" };
        joined = true; s.tables.families = clone(TABLES.families);
        return { family_id: FAM, family_name: "DURAND", role: "parent" };
      } },
    });
    const { context, page } = await open(st);
    await page.getByRole("heading", { name: "Créer une famille" }).waitFor();
    const form = page.getByTestId("join-form");
    await form.getByLabel("Code d’invitation").fill("0000000000");
    await form.getByRole("button", { name: "Rejoindre la famille" }).click();
    await form.getByRole("alert").filter({ hasText: "Code d’invitation invalide" }).waitFor();
    expect(true, "code faux : message sans oracle");
    await form.getByLabel("Code d’invitation").fill("ab12c-de34f");
    await form.getByRole("button", { name: "Rejoindre la famille" }).click();
    await page.locator(".shell h1").waitFor();
    expect(joined && calls(st, "family_invite_accept").at(-1)?.body?.p_code === "AB12CDE34F", "code normalisé, famille rejointe et console ouverte");
    expect(await page.getByTestId("dashboard-flash").getByText("Vous avez rejoint la famille « DURAND ».").isVisible(), "message « famille rejointe » affiché dans la console");
    await context.close();
  });

  await run("H3 — note « position conservée » : ouvre la page du bon enfant", async () => {
    const st = makeState({
      aal: "aal2", factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }],
      tables: {
        ...LOT15_TABLES,
        children: [...TABLES.children, { id: "child-old", family_id: FAM, display_name: "Hugo", birth_date: "2016-05-02", age_profile: "young_child", user_id: null, created_at: new Date().toISOString() }],
        child_notices: [{ id: "n9", family_id: FAM, child_id: "child-old", kind: "location_review", dedupe_key: "lot15", payload: {}, created_at: new Date().toISOString(), dismissed_at: null }],
      },
    });
    const { context, page } = await open(st, { view: "overview" });
    await page.getByTestId("notices-banner").waitFor();
    expect((await page.getByTestId("family-notices-count").textContent()).startsWith("1"), "pastille « Famille » : 1 note à lire");
    await page.getByTestId("notices-banner").getByRole("button", { name: "Voir les notes" }).click();
    const notes = page.getByTestId("age-notices");
    await notes.getByText("Position de Hugo : le réglage d’avant est conservé").waitFor();
    expect(!(await notes.getByText("18 ans").count()), "pas de texte « majorité » pour cette note");
    await notes.getByRole("button", { name: "Vérifier le réglage de position" }).click();
    await page.locator(".shell h1").waitFor();
    await settle(page);
    expect(await page.getByTestId("child-pill-child-old").getAttribute("aria-pressed") === "true", "la page s'ouvre pour Hugo, l'enfant de la note");
    expect((await page.locator(".shell h1").textContent()).includes("Position & trajets"), "… sur la page Position & trajets, où se règle la position");
    await page.getByRole("heading", { name: "Partage de position" }).waitFor();
    await context.close();
  });

  // Intégration 13d × LOT 15 : la clé de la vue contient l'enfant sélectionné (13d,
  // aucune donnée de l'enfant précédent) — mais pas pour les vues familiales, sinon
  // créer le PREMIER enfant (enfant sélectionné : aucun → le nouveau) remonterait la
  // page Famille : ticket d'invitation perdu, focus renvoyé sur la page.
  await run("H4 — premier enfant : la page Famille n'est pas remontée", async () => {
    const st = makeState({
      aal: "aal2", factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }],
      tables: { ...LOT15_TABLES, children: [], devices: [], device_status: [], child_notices: [] },
      rpc: {
        child_create: (b, s) => {
          const row = { id: "child-first", family_id: b.p_family_id, display_name: b.p_display_name, birth_date: b.p_birth_date,
            age_profile: "preteen", user_id: null, created_at: new Date().toISOString() };
          s.tables.children = [...s.tables.children, row];
          return row;
        },
      },
    });
    const { context, page, errors } = await open(st, { view: "family" });
    await page.getByTestId("members-card").getByText("parent2@exemple.fr").first().waitFor();
    await page.getByTestId("open-invite").click();
    await page.getByLabel("Adresse e-mail de la personne").fill("parent2@exemple.fr");
    await page.getByRole("button", { name: "Créer l’invitation" }).click();
    await page.getByTestId("invite-ticket").waitFor();
    await page.getByTestId("add-child").click();
    const wiz = page.getByTestId("child-wizard");
    await wiz.getByLabel("Prénom de l’enfant").fill("Inès");
    await wiz.getByLabel("Date de naissance").fill(`${new Date().getFullYear() - 12}-01-15`);
    await wiz.getByRole("button", { name: "Continuer" }).click();
    await wiz.getByLabel("J’exerce l’autorité parentale sur cet enfant.").check();
    await wiz.getByLabel(/J’ai expliqué à l’enfant/).check();
    await wiz.getByRole("button", { name: "Continuer" }).click();
    await wiz.getByRole("button", { name: "Créer le profil" }).click();
    await page.getByRole("button", { name: "Modifier le profil de Inès" }).waitFor();
    await settle(page);
    expect(await page.getByTestId("invite-ticket").getByText("AB12C-DE34F").isVisible(),
      "après le premier enfant : le code d'invitation affiché est toujours là (page non remontée)");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid")) === "add-child",
      "après le premier enfant : le focus revient sur « Ajouter un enfant »");
    expect(errors.length === 0, `aucune erreur JavaScript (${errors.join(" | ")})`);
    await context.close();
  });

  // … et la page Demandes, elle, est remontée au changement de famille : le bonus
  // manuel n'est jamais adressé à un enfant de la famille précédente.
  await run("H5 — Demandes : bonus après un changement de famille", async () => {
    const FAM2 = "f0a1b2c3-0000-4000-8000-0000000000f2";
    const TOM = "c0a1b2c3-0000-4000-8000-0000000000f2";
    const st = makeState({
      aal: "aal2", factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }],
      tables: {
        ...LOT15_TABLES,
        families: [...TABLES.families, { id: FAM2, name: "DURAND (grands-parents)", created_at: new Date().toISOString() }],
        children: [...TABLES.children, { id: TOM, family_id: FAM2, display_name: "Tom", birth_date: `${new Date().getFullYear() - 9}-05-02`, age_profile: "young_child", user_id: null, created_at: new Date().toISOString() }],
      },
    });
    const { context, page, errors } = await open(st, { view: "requests" });
    await page.getByRole("button", { name: "Offrir" }).waitFor();
    await page.locator("#family-picker").selectOption(FAM2);
    await settle(page);
    await page.getByRole("button", { name: "Offrir" }).click();
    await settle(page);
    const post = calls(st, "POST time_grants")[0]?.body;
    const row = Array.isArray(post) ? post[0] : post;
    expect(row?.family_id === FAM2 && row?.child_id === TOM,
      `bonus adressé à l'enfant de la famille affichée (${JSON.stringify(row)})`);
    expect(errors.length === 0, `aucune erreur JavaScript (${errors.join(" | ")})`);
    await context.close();
  });

  await run("J — pages sensibles signalées", async () => {
    const st = makeState({ aal: "aal2", factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }] });
    const { context, page } = await open(st, { view: "location" });
    await page.locator(".shell h1").waitFor();
    await settle(page);
    expect(calls(st, "audit_view").some((c) => c.body?.p_what === "location_map" && c.body?.p_child_id === CHILD), "ouverture de la carte signalée");
    await page.getByRole("button", { name: "Accueil" }).first().click();
    await settle(page);
    expect(calls(st, "audit_view").length === 1, "aucun signalement pour une page non sensible");
    await context.close();
  });

  await run("K — Confidentialité", async () => {
    const st = makeState({ aal: "aal2", factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }], tables: LOT15_TABLES });
    const { context, page } = await open(st, { view: "privacy" });
    const legal = page.getByTestId("legal-card");
    await legal.waitFor();
    await legal.getByLabel("Texte à afficher").selectOption("child6");
    expect(await legal.getByText("Ce que tes parents ne voient jamais").isVisible(), "notice 6-10 ans affichée");
    await legal.getByLabel("Texte à afficher").selectOption("child11");
    expect(await legal.getByText("L’analyse de bien-être", { exact: true }).isVisible(), "notice 11 ans et plus affichée");
    const consents = page.getByTestId("consents-card");
    // Liste des accords chargée à part (lecture asynchrone) : on l'attend avant de juger
    // (constaté en CI le 10/12/2026 : lue trop tôt, alors que les lignes suivantes passaient).
    await consents.getByText("Supervision (réponse de l’enfant)").waitFor({ timeout: 10_000 }).catch(() => {});
    expect(await consents.getByText("Supervision (réponse de l’enfant)").isVisible(), "accord de l'enfant affiché");
    expect(await consents.getByText(`Enfant (assentiment) · réponse depuis son appareil · texte du ${LEGAL_DATE}`).isVisible(), "auteur, origine et version affichés");
    expect(await consents.getByText(`Parent · attestation · texte du ${LEGAL_DATE}`).first().isVisible(), "attestation du parent : origine affichée");
    expect(await consents.getByText("Automatique · réglage antérieur aux accords datés · aucun texte daté").isVisible(),
      "accord repris d'un réglage antérieur : jamais présenté comme un accord sur un texte daté");
    const dr = page.getByTestId("data-requests");
    expect(await dr.getByText("Son message : « Je voudrais voir mes données »").isVisible(), "demande de l'enfant affichée");
    await dr.getByRole("button", { name: "Refuser…" }).click();
    expect(await dr.getByRole("button", { name: "Envoyer le refus" }).isDisabled(), "refus impossible sans motif");
    await dr.getByRole("button", { name: "Annuler" }).click();
    await dr.getByRole("button", { name: "Marquer comme traitée" }).click();
    await settle(page);
    expect(calls(st, "data_request_handle")[0]?.body?.p_status === "done", "demande marquée comme traitée");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Télécharger la version lisible" }).click()]);
    const html = readFileSync(await dl.path(), "utf8");
    expect(dl.suggestedFilename().endsWith(".html"), `export lisible téléchargé (${dl.suggestedFilename()})`);
    expect(!html.includes("<script>alert(1)</script>") && html.includes("&lt;script&gt;"), "export lisible : contenu échappé");
    expect(html.includes("Accords enregistrés") && html.includes("Exercice de l’autorité parentale")
           && !html.includes(">parental_authority<"), "export lisible : sections et valeurs en français (pas de code brut)");
    expect(calls(st, "export_child_data").length === 1, "export demandé au serveur (journalisé par lui)");
    const lastRun = page.getByTestId("retention-last-run");
    expect((await lastRun.textContent()).startsWith("Dernier passage de l’effacement automatique")
           && !(await lastRun.getAttribute("role")), "dernier passage de la purge affiché, sans alerte (moins de 48 h)");
    await shot(page, "K-confidentialite");
    await context.close();
  });

  await run("K2 — Effacement d'un enfant : identité confirmée juste avant", async () => {
    const st = makeState({ tables: LOT15_TABLES });
    const { context, page } = await open(st, { view: "privacy" });
    const card = page.locator(".danger-zone").filter({ hasText: "Supprimer les données de Léa" });
    await card.getByRole("button", { name: "Supprimer cet enfant…" }).click();
    const go = card.getByRole("button", { name: "Confirmer la suppression définitive" });
    await card.getByLabel("Saisissez « Léa » pour confirmer").fill("Léa");
    await card.getByLabel("Mot de passe actuel").waitFor();
    expect(await go.isDisabled(), "effacement bloqué sans mot de passe");
    await card.getByLabel("Mot de passe actuel").fill("mauvais mot de passe");
    await go.click();
    await card.locator(".msg.error").waitFor();
    expect(!calls(st, "rgpd_delete_child").length, "mauvais mot de passe : rien n'est effacé");
    await card.getByLabel("Mot de passe actuel").fill("phrase secrète longue");
    await go.click();
    await settle(page);
    const order = st.calls.map((c) => c.name);
    expect(calls(st, "rgpd_delete_child")[0]?.body?.p_child_id === CHILD, "effacement demandé pour Léa");
    expect(order.lastIndexOf("token_password") < order.indexOf("rgpd_delete_child"), "mot de passe vérifié juste AVANT l'effacement");
    await context.close();
  });

  await run("K3 — purge quotidienne absente : alerte", async () => {
    const st = makeState({ tables: LOT15_TABLES, rpc: { maintenance_status: () => ({ last_retention_at: null }) } });
    const { context, page } = await open(st, { view: "privacy" });
    const lastRun = page.getByTestId("retention-last-run");
    await lastRun.waitFor();
    expect(await lastRun.getAttribute("role") === "alert" && (await lastRun.textContent()).includes("jamais passé"),
           "aucune purge enregistrée : alerte (ni effacement, ni arrêt à 18 ans)");
    await context.close();
  });

  await run("K4 — nouvelle version des textes : attestation et SMS / WhatsApp redemandés", async () => {
    // Léa attestée sur une version ANTÉRIEURE : la console redemande l'attestation, et
    // Réglages prévient qu'aucun SMS / WhatsApp ne part avant (le serveur le refuse aussi).
    const ancienne = (TABLES.consents ?? []).map((c) => ({ ...c, version: "2026-12-01" }));
    const overview = {
      sms_ready: true, whatsapp_ready: false, function_configured: true, probed_at: null, terms_ok: false,
      episode_cap: 10, daily_cap: 30, sms_cost_cents: 8, whatsapp_cost_cents: 6, month_sms: 0, month_whatsapp: 0, phones: [],
    };
    const st = makeState({ tables: { consents: ancienne }, rpc: { sos_relay_overview: () => overview } });
    const fam = await open(st, { view: "family" });
    const leaCard = fam.page.locator("article.child-card").filter({ hasText: "Léa" }).first();
    await leaCard.getByTestId("attest-box").waitFor();
    expect(await leaCard.getByTestId("attest-box").isVisible(), "attestation d'une version antérieure : l'encadré d'attestation réapparaît");
    expect(await leaCard.getByText("Générer un code d’appairage").count() === 0, "… et aucun nouvel appairage n'est proposé avant");
    await fam.context.close();
    const reg = await open(st, { view: "settings" });
    await ouvrirReglages(reg.page, "sos");
    const bandeau = reg.page.getByTestId("relay-terms-required");
    await bandeau.waitFor();
    expect((await bandeau.textContent()).includes("aucun SMS ni WhatsApp"), "Réglages : SMS / WhatsApp suspendus tant que les textes ne sont pas acceptés");
    await reg.context.close();
  });

  await run("L — petits écrans", async () => {
    const st = makeState({ aal: "aal2", factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }], tables: LOT15_TABLES });
    for (const view of ["family", "privacy", "settings"]) {
      const { context, page } = await open(st, { vp: PHONE, view });
      await page.locator(".shell h1").waitFor();
      await settle(page);
      await noOverflow(page, view);
      await shot(page, `L-${view}-375`);
      await context.close();
    }
    const st2 = makeState({ user: { user_metadata: {} } });
    const { context, page } = await open(st2, { vp: PHONE });
    await page.getByRole("button", { name: "Activer maintenant" }).click();
    await page.getByRole("img", { name: "QR code à scanner avec votre application de codes" }).waitFor();
    await noOverflow(page, "inscription double authentification");
    await shot(page, "L-inscription-375");
    await context.close();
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
console.log("✓ Parcours du LOT 15 : tout est conforme.");
