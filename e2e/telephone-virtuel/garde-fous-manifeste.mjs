#!/usr/bin/env node
// LOT 18 — Contrôle rapide (sans émulateur) du manifeste latest.json produit par le
// script de publication (.github/scripts/publier-app-enfant.sh) pour un APK construit :
// exactement ce que l'app lira (UpdatePolicy.parseManifest).
//   node garde-fous-manifeste.mjs <latest.json> <apk>
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [fichier, apk] = process.argv.slice(2);
const ecarts = [];
const verifier = (ok, message) => { if (!ok) ecarts.push(message); };

const PAQUET_ATTENDU = "fr.coconfamilial.enfant";
const LIGNE_BADGING = "package: name='fr.coconfamilial.enfant' versionCode='522' versionName='0.1.0 (build 522, 2026-12-30)' platformBuildVersionName='15' platformBuildVersionCode='35' compileSdkVersion='35' compileSdkVersionCodename='15'";
const racineDepot = fileURLToPath(new URL("../..", import.meta.url));
const scriptPublication = readFileSync(new URL("../../.github/scripts/publier-app-enfant.sh", import.meta.url), "utf8").replace(/\r/g, "");
const fonctionPaquet = scriptPublication.match(/^paquet_du_badging\(\).*$/m)?.[0];
const bashBin = process.platform === "win32" && existsSync("C:\\Program Files\\Git\\bin\\bash.exe")
  ? "C:\\Program Files\\Git\\bin\\bash.exe"
  : "bash";
function paquetDuBadging(ligne) {
  if (!fonctionPaquet) throw new Error("fonction paquet_du_badging absente du script de publication");
  const resultat = spawnSync(bashBin, ["-c", `${fonctionPaquet}\npaquet_du_badging "$1"`, "badging", ligne], { windowsHide: true, encoding: "utf8" });
  if (resultat.status !== 0) throw new Error(`paquet_du_badging a échoué : ${resultat.stderr}`);
  return resultat.stdout.trim();
}
const paquetLu = paquetDuBadging(LIGNE_BADGING);
const autrePaquet = paquetDuBadging(LIGNE_BADGING.replace(PAQUET_ATTENDU, "org.exemple.enfant"));
verifier(paquetLu === PAQUET_ATTENDU, `paquet lu dans la ligne aapt2 : '${paquetLu}' au lieu de '${PAQUET_ATTENDU}'`);
verifier(autrePaquet === "org.exemple.enfant" && autrePaquet !== PAQUET_ATTENDU,
  `un autre paquet doit être distingué puis refusé par le garde-fou de publication, lu : '${autrePaquet}'`);

// Preuve complète sur le script « publier » : un APK d'un autre paquet est refusé (code 4) avant toute publication.
{
  const ligneAutre = LIGNE_BADGING.replace(PAQUET_ATTENDU, "org.exemple.enfant");
  const refus = spawnSync(bashBin, ["-c", [
    "set -euo pipefail",
    'bac="$(mktemp -d)"',
    'trap \'rm -rf "$bac"\' EXIT',
    'mkdir -p "$bac/build-tools/35.0.0"',
    'printf \'#!/usr/bin/env bash\\necho "%s"\\n\' "$1" > "$bac/build-tools/35.0.0/aapt2"',
    'chmod +x "$bac/build-tools/35.0.0/aapt2"',
    'printf "apk-factice" > "$bac/autre.apk"',
    'tr -d "\\r" < .github/scripts/publier-app-enfant.sh > "$bac/publier.sh"',
    'ANDROID_HOME="$bac" ANDROID_SDK_ROOT="$bac" bash "$bac/publier.sh" publier "$bac/autre.apk" "exemple/depot" "0000000"',
  ].join("\n"), "refus-paquet", ligneAutre], { windowsHide: true, cwd: racineDepot, encoding: "utf8" });
  verifier(refus.status === 4 && /paquet 'org\.exemple\.enfant' au lieu de 'fr\.coconfamilial\.enfant'/.test(refus.stderr),
    `publier doit refuser un autre paquet avec le code 4 (obtenu code ${refus.status} : ${refus.stderr.trim()})`);
}

const m = JSON.parse(readFileSync(fichier, "utf8"));
verifier(Number.isInteger(m.versionCode) && m.versionCode > 0, `versionCode invalide : ${m.versionCode}`);
verifier(typeof m.apkUrl === "string" && m.apkUrl.startsWith("https://") && m.apkUrl.endsWith(".apk"), `apkUrl invalide : ${m.apkUrl}`);
verifier(/^[0-9a-f]{64}$/.test(m.sha256 ?? ""), "sha256 absent ou mal formé");
verifier(m.sha256 === createHash("sha256").update(readFileSync(apk)).digest("hex"), "sha256 différent de celui de l'APK");
verifier(m.size === statSync(apk).size, `taille ${m.size} différente de celle de l'APK`);
verifier(/^[0-9a-f]{64}$/.test(m.signingCertSha256 ?? ""), "empreinte du certificat de signature absente ou mal formée");
verifier(typeof m.versionName === "string" && m.versionName.length > 0 && m.versionName.length <= 64, "versionName invalide");
for (const e of ecarts) console.log(`::error title=Manifeste de mise à jour::${e}`);
console.log(ecarts.length ? `${ecarts.length} écart(s).` : `Manifeste conforme : version ${m.versionCode} (${m.versionName}), ${m.size} octets, certificat ${m.signingCertSha256.slice(0, 12)}…`);
process.exit(ecarts.length ? 1 : 0);
