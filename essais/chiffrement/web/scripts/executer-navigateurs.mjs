// Exécute la preuve web dans de vrais navigateurs via Playwright (Chromium et WebKit si disponible) :
// 1. Sert la page de preuve sur http://localhost:<port> (contexte sécurisé WebCrypto)
// 2. Crée une clé P-256 non exportable dans IndexedDB
// 3. Recharge complètement la page (page.reload())
// 4. Relit la clé depuis IndexedDB, vérifie la non-exportabilité, déchiffre A et B, vérifie les vecteurs croisés et refus,
//    mesure texte + vidéo 20 Mio, et teste la détection d'éviction IndexedDB (Safari).

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium, webkit } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const racineWeb = path.resolve(__dirname, "..");
const cheminVecteursCroises = path.resolve(racineWeb, "../vecteurs/croises-web-android.json");
const sortieJson = process.env.SORTIE_WEB_JSON || path.resolve(racineWeb, ".tmp-resultats-web.json");

const bundle = await build({
  entryPoints: [path.join(racineWeb, "src/page-preuve.ts")],
  bundle: true,
  format: "iife",
  target: "es2022",
  write: false,
});
const scriptJs = bundle.outputFiles[0].text;
const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Preuve chiffrement</title></head><body><h1>Preuve chiffrement</h1><script src="/preuve.js"></script></body></html>`;

const serveur = http.createServer((req, res) => {
  if (req.url === "/preuve.js") {
    res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
    res.end(scriptJs);
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(html);
});

await new Promise((resolve) => serveur.listen(0, "127.0.0.1", resolve));
const { port } = serveur.address();
const url = `http://localhost:${port}/`;

const vecteursCroises = JSON.parse(fs.readFileSync(cheminVecteursCroises, "utf-8"));

async function lancerPourNavigateur(nom, typeNavigateur) {
  let browser;
  try {
    const options = { headless: true };
    if (nom === "chromium" && process.env.PW_CHROMIUM && fs.existsSync(process.env.PW_CHROMIUM)) {
      options.executablePath = process.env.PW_CHROMIUM;
    }
    browser = await typeNavigateur.launch(options);
  } catch (e) {
    return {
      navigateur: nom,
      disponible: false,
      statut: "INDISPONIBLE",
      raison: e instanceof Error ? e.message.split("\n")[0] : String(e),
    };
  }

  try {
    const version = browser.version();
    const context = await browser.newContext();
    const page = await context.newPage();
    const erreursConsole = [];
    page.on("pageerror", (err) => erreursConsole.push(err.message));

    await page.goto(url, { waitUntil: "load" });
    const phase1 = await page.evaluate(() => window.__PREUVE__.phase1CreerEtSceller());

    // Rechargement réel de la page pour prouver la survie de la clé non exportable dans IndexedDB
    await page.reload({ waitUntil: "load" });
    const phase2 = await page.evaluate((v) => window.__PREUVE__.phase2RelireVerifierEtMesurer(v), vecteursCroises);
    const phase3 = await page.evaluate(() => window.__PREUVE__.phase3SimulerEvictionSafari());

    const tousRefusOk = phase2.refus.every((r) => r.refuse === true);
    const tousCroisesOk = Object.values(phase2.verifCroises).every((ok) => ok === true);
    const toutesOuverturesOk = Object.values(phase2.ouvertureApresRechargement).every((ok) => ok === true);
    const ok =
      phase1.isSecureContext &&
      phase1.nonExpEcdh.drapeauExtractableFaux &&
      phase1.nonExpEcdh.exportRefuse &&
      phase1.nonExpEcdsa.drapeauExtractableFaux &&
      phase1.nonExpEcdsa.exportRefuse &&
      phase2.memeCle &&
      phase2.nonExpEcdhApres.drapeauExtractableFaux &&
      phase2.nonExpEcdhApres.exportRefuse &&
      toutesOuverturesOk &&
      tousCroisesOk &&
      tousRefusOk &&
      phase2.ivMessagesUniques &&
      phase2.mesures.video20Mio_iv_uniques &&
      phase2.mesures.video20Mio_integre &&
      phase2.mesures.video20Mio_taille_chiffree === 20_973_760 &&
      phase3.evictionDetectee &&
      erreursConsole.length === 0;

    return {
      navigateur: nom,
      version,
      disponible: true,
      statut: ok ? "VERT" : "ROUGE",
      erreursConsole,
      phase1,
      phase2,
      phase3,
    };
  } catch (e) {
    return {
      navigateur: nom,
      disponible: true,
      statut: "ROUGE",
      erreur: e instanceof Error ? e.stack || e.message : String(e),
    };
  } finally {
    await browser.close();
  }
}

try {
  const resultats = [];
  resultats.push(await lancerPourNavigateur("chromium", chromium));
  resultats.push(await lancerPourNavigateur("webkit", webkit));

  const rapport = {
    date: new Date().toISOString(),
    plateforme: `${process.platform}-${process.arch}`,
    node: process.version,
    resultats,
  };
  fs.writeFileSync(sortieJson, JSON.stringify(rapport, null, 2) + "\n", "utf-8");
  console.log(JSON.stringify(rapport, null, 2));

  const echec = resultats.some((r) => r.statut === "ROUGE");
  const aucunDisponible = resultats.every((r) => !r.disponible);
  if (echec || aucunDisponible) process.exitCode = 1;
} finally {
  serveur.close();
}
