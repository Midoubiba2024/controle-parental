#!/usr/bin/env node
/* =============================================================================
   LOT 18 (#42) — Essai FONCTIONNEL de la mise à jour automatique de la console,
   dans Chromium, sur la console RÉELLEMENT construite :      npm run e2e:mise-a-jour

   La console est construite avec la version « e2e-1 » ; `version.json` est servi
   par l'essai, qui le change en cours de route (comme une publication sur GitHub
   Pages pendant que la page reste ouverte).

   M1. Page ouverte, rien en cours : `version.json` passe à « e2e-2 » → la console se
       recharge TOUTE SEULE vers ./?v=e2e-2 en 70 s au plus.
   M2. Saisie en cours (formulaire rempli, non envoyé) : `version.json` passe à
       « e2e-3 » → AUCUN rechargement pendant 75 s, la saisie reste intacte et un
       message discret dit que la nouvelle version attend ; un envoi qui ÉCHOUE ne
       libère rien ; saisie abandonnée (champs vidés) → rechargement en 70 s au plus.
   M3. Le brouillon n'est jamais un mot de passe (sessionStorage relu).

   Réseau : Supabase est simulé (rien ne sort) ; identités fictives.
   ============================================================================= */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { build, preview } from "vite";
import { chromium } from "playwright-core";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE_URL = "https://demo-mise-a-jour.supabase.co";
const LIMITE_MS = 70_000;

const outDir = mkdtempSync(join(tmpdir(), "cocon-maj-"));
process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
process.env.VITE_APP_VERSION = "e2e-1";
console.log("→ build de la console, version e2e-1 (dossier temporaire)…");
await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: "warn", build: { outDir }, preview: { port: 4187, strictPort: false, open: false } });
const baseUrl = server.resolvedUrls.local[0];

const executablePath = process.env.PW_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const browser = await chromium.launch({ executablePath, args: ["--lang=fr-FR"] });
let publiee = "e2e-1";

/**
 * La page part vers ?v=<version> : attente du DÉBUT de la navigation (« commit »).
 * Un chargement interrompu par le rechargement (ERR_ABORTED) n'est pas un échec
 * si l'adresse a bien changé.
 */
async function attendreVersion(page, version) {
  const motif = new RegExp(`[?&]v=${version}`);
  const fin = Date.now() + LIMITE_MS + 5_000;
  while (!motif.test(page.url())) {
    if (Date.now() > fin) throw new Error(`pas de rechargement vers ?v=${version} en ${Math.round((LIMITE_MS + 5_000) / 1000)} s`);
    await new Promise((r) => setTimeout(r, 250));
  }
  await page.waitForLoadState("domcontentloaded").catch(() => {});
}
let resultat = 0;
const t0 = () => Date.now();
const secondes = (debut) => Math.round((Date.now() - debut) / 1000);

try {
  const context = await browser.newContext({ locale: "fr-FR" });
  // version.json : servi par l'essai (la « publication »).
  await context.route("**/version.json*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", headers: { "cache-control": "no-store" },
      body: JSON.stringify({ version: publiee, builtAt: new Date().toISOString() }) }));
  // Supabase simulé : la connexion échoue proprement (identifiants fictifs).
  await context.route(`${SUPABASE_URL}/**`, (route) => {
    const url = route.request().url();
    if (url.includes("/auth/v1/token")) {
      return route.fulfill({ status: 400, contentType: "application/json",
        body: JSON.stringify({ error: "invalid_grant", error_description: "Invalid login credentials" }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
  const page = await context.newPage();
  const erreurs = [];
  page.on("pageerror", (e) => erreurs.push(e.message));
  const email = page.locator("#login-email");

  // --- M1 ------------------------------------------------------------------------
  console.log("M1 — page ouverte, nouvelle version publiée");
  await page.goto(baseUrl);
  await email.waitFor({ timeout: 20_000 });
  await page.waitForTimeout(10_000);   // la page est « déjà ouverte » depuis un moment
  publiee = "e2e-2";
  let debut = t0();
  await attendreVersion(page, "e2e-2");
  const m1 = Date.now() - debut;
  assert.ok(m1 <= LIMITE_MS, `M1 rechargement en ${secondes(debut)} s (limite 70 s)`);
  console.log(`   OK  M1 rechargée toute seule vers ?v=e2e-2 en ${Math.round(m1 / 1000)} s`);
  // La console servie reste la même construction : on remet la publication d'origine
  // (sinon la garde anti-boucle s'en chargerait après deux essais).
  publiee = "e2e-1";
  await email.waitFor({ timeout: 20_000 });

  // --- M2 ------------------------------------------------------------------------
  console.log("M2 — saisie en cours : pas de rechargement avant l'envoi");
  await page.goto(baseUrl);
  await email.waitFor({ timeout: 20_000 });
  await page.waitForTimeout(8_000);
  await email.fill("parent@exemple.fr");
  await page.locator("input[type=password]").fill("Mot-de-passe-fictif-2026");
  publiee = "e2e-3";
  debut = t0();
  await page.waitForTimeout(75_000);
  assert.ok(!/[?&]v=e2e-3/.test(page.url()), "M2 la console s'est rechargée pendant une saisie en cours");
  assert.equal(await email.inputValue(), "parent@exemple.fr", "M2 la saisie doit rester intacte");
  const attente = await page.getByText("Une nouvelle version de la console est prête").count();
  assert.ok(attente > 0, "M2 un message discret dit que la nouvelle version attend la fin de la saisie");
  console.log(`   OK  M2 aucun rechargement pendant ${secondes(debut)} s de saisie ; saisie intacte ; message d'attente affiché`);

  // M3 — brouillon : jamais de mot de passe.
  const brouillons = await page.evaluate(() => sessionStorage.getItem("cp.drafts") ?? "");
  assert.ok(brouillons.includes("parent@exemple.fr"), "M3 le brouillon de la saisie est gardé dans sessionStorage");
  assert.ok(!brouillons.includes("Mot-de-passe-fictif-2026"), "M3 un mot de passe n'est JAMAIS gardé en brouillon");
  console.log("   OK  M3 brouillon gardé, sans le mot de passe");

  // Envoi qui ÉCHOUE (identifiants fictifs refusés) : le formulaire reste rempli, la saisie
  // n'est pas terminée → toujours aucun rechargement.
  await page.locator("input[type=password]").press("Enter");
  await page.waitForTimeout(70_000);
  assert.ok(!/[?&]v=e2e-3/.test(page.url()), "M2 un envoi en échec ne doit pas libérer le rechargement");
  assert.equal(await email.inputValue(), "parent@exemple.fr", "M2 la saisie reste intacte après un envoi en échec");
  console.log("   OK  M2 envoi en échec : toujours aucun rechargement, saisie intacte");

  // Abandon de la saisie (champs vidés) → rechargement en 70 s au plus.
  debut = t0();
  // Attente armée AVANT l'abandon : le rechargement peut partir aussitôt.
  const navigation = attendreVersion(page, "e2e-3");
  await email.fill("").catch(() => {});
  await page.locator("input[type=password]").fill("").catch(() => {});
  await navigation;
  const m2 = Date.now() - debut;
  assert.ok(m2 <= LIMITE_MS, `M2 rechargement ${secondes(debut)} s après l'abandon de la saisie (limite 70 s)`);
  console.log(`   OK  M2 rechargée ${Math.round(m2 / 1000)} s après l'abandon de la saisie`);
  publiee = "e2e-1";

  assert.deepEqual(erreurs, [], `erreurs JavaScript dans la page : ${erreurs.join(" | ")}`);
  console.log("e2e mise à jour de la console : OK");
} catch (e) {
  console.error(`ÉCHEC : ${e.message}`);
  resultat = 1;
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
  rmSync(outDir, { recursive: true, force: true });
}
process.exit(resultat);
