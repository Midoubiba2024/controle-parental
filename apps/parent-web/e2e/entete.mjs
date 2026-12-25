#!/usr/bin/env node
/* =============================================================================
   LOT 31 — Parcours de la console : le haut de page.
                                                   npm run e2e:tous -- entete
   Famille fictive DURAND, enfants Léa et Hugo, console « v312 ».
   Réseau : Supabase est servi par des données fictives (e2e/fixtures.mjs) ; rien
   ne sort.
   ============================================================================= */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { TABLES, RPC, USER } from "./fixtures.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE_URL = "https://demo-cocon.supabase.co";
const STORAGE_KEY = "sb-demo-cocon-auth-token";

const outDir = mkdtempSync(join(tmpdir(), "cocon-entete-"));
// Captures gardées si E2E_CAPTURES désigne un dossier (CI : artefact) ; sinon jetées avec le build.
const shots = process.env.E2E_CAPTURES || outDir;
mkdirSync(shots, { recursive: true });
process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
// Numéro et date d'édition fixés : la CI, elle, mettrait le numéro de SON exécution.
process.env.VITE_APP_BUILD = "312";
process.env.VITE_APP_BUILT_AT = "2026-12-10T22:40:00Z";
console.log("→ build (dossier temporaire)…");
await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: "warn", build: { outDir }, preview: { port: 4195, strictPort: false, open: false } });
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

/** Serveur simulé : les données fictives, plus ce que `etat` remplace (tables, appels). */
async function reseauSimule(context, etat) {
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
    if (path.startsWith("/auth/v1/user")) return json(USER);
    if (path.startsWith("/auth/v1/token")) return json(session());
    if (path.startsWith("/rest/v1/rpc/")) {
      const fn = path.split("/").pop();
      if (etat.rpc?.[fn]) return json(etat.rpc[fn]());
      return json(RPC[fn] ? RPC[fn]() : null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.slice("/rest/v1/".length);
      if (req.method() !== "GET" && req.method() !== "HEAD") return json([], 201);
      let rows = etat.tables?.[table] ?? TABLES[table] ?? [];
      const statuts = table === "sos_events" ? url.searchParams.get("status") : null;
      if (statuts?.startsWith("in.")) rows = rows.filter((r) => statuts.includes(r.status));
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

async function ouvrir(viewport, { etat = {}, vue = "overview" } = {}) {
  const context = await browser.newContext({
    locale: "fr-FR", timezoneId: "Europe/Paris", reducedMotion: "reduce", viewport, deviceScaleFactor: 2,
  });
  await reseauSimule(context, etat);
  await context.addInitScript(([k, s, v]) => { localStorage.setItem(k, s); localStorage.setItem("cp.view", v); },
    [STORAGE_KEY, JSON.stringify(session()), vue]);
  const page = await context.newPage();
  const erreurs = [];
  page.on("pageerror", (e) => erreurs.push(String(e)));
  await page.goto(base);
  await page.waitForSelector("header.header h1");
  await page.waitForLoadState("networkidle").catch(() => {});
  return { context, page, erreurs };
}

const capture = (page, nom) => page.screenshot({ path: join(shots, `${nom}.png`) });

try {
  // --- Étape 0 : la présentation à valider --------------------------------------
  await Promise.all([{ width: 390, height: 844 }, { width: 1280, height: 800 }].map(async (viewport) => {
    const taille = `${viewport.width}x${viewport.height}`;
    const { context, page, erreurs } = await ouvrir(viewport);
    await capture(page, `vue-ensemble-haut-${taille}`);
    const avant = await page.getByTestId("signout-header").boundingBox();
    await page.evaluate(() => window.scrollTo(0, 420));
    await page.waitForFunction(() => window.scrollY > 300);
    assert.deepEqual(await page.getByTestId("signout-header").boundingBox(), avant);
    await capture(page, `vue-ensemble-defilee-${taille}`);
    assert.deepEqual(erreurs, []);
    ok(`${taille} : « Déconnexion » ne bouge pas quand la page défile`);
    await context.close();
  }));
  console.log(`\n${passed} contrôles réussis.`);
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
  rmSync(outDir, { recursive: true, force: true });
}
