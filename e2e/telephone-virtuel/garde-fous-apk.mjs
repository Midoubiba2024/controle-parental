#!/usr/bin/env node
// LOT 13c — Contrôle rapide (sans émulateur) des APK construits :
//   node garde-fous-apk.mjs --livre <apk> [--livre <apk>…] [--essai <apk e2e>]
// Échoue si un APK LIVRÉ demande une autorisation non approuvée
// (apps/child-android/autorisations-attendues.txt), déclare caméra / micro / service
// d'accessibilité, permet le trafic en clair, contient les crochets d'essai du filtre
// (LOT 23) ou un secret de hachage des numéros d'appel (LOT 38). Vérifie à l'inverse que
// l'APK d'ESSAI (variante e2e) est bien le seul à porter la configuration réseau et les
// crochets des essais.
import { dirname, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { inspecter, ecartsLivraison, lireListeApprouvee } from "./lib/apk.mjs";
import { lancer } from "./lib/outils.mjs";

const ici = dirname(fileURLToPath(import.meta.url));
const approuvees = lireListeApprouvee(resolve(ici, "../../apps/child-android/autorisations-attendues.txt"));
const args = process.argv.slice(2);
const contient = async (apk, mot) => (await lancer("sh", ["-c", `unzip -p "${apk}" 'classes*.dex' | grep -a -c '${mot}' || true`])).sortie.trim() !== "0";
let rouge = false;
for (let i = 0; i < args.length; i += 2) {
  const [genre, apk] = [args[i], args[i + 1]];
  const inspection = await inspecter(apk);
  console.log(`\n== ${genre === "--livre" ? "APK LIVRÉ" : "APK d'essai"} : ${basename(apk)}`);
  console.log(inspection.autorisations.map((p) => `   ${p}`).join("\n"));
  if (genre === "--livre") {
    const ecarts = Object.values(ecartsLivraison(inspection, approuvees)).flat();
    for (const e of ecarts) console.log(`::error title=Garde-fou de livraison (${basename(apk)})::${e}`);
    if (ecarts.length) rouge = true; else console.log("   conforme : dictaphone externe déclaré (RECORD_SOUND), ni caméra, ni micro, ni accessibilité, ni trafic en clair, ni crochets d'essai ; liste d'autorisations approuvée.");
    // LOT 38 : le code des correspondants d'appel est calculé par le serveur. Un secret présent
    // dans l'APK se lit sans effort et permettrait de retrouver les numéros.
    if (!await contient(apk, "FEATURE_CALL_LOG")) { console.log(`::error title=Garde-fou de livraison (${basename(apk)})::les réglages de construction (BuildConfig) sont illisibles : l'absence de secret de hachage ne serait pas prouvée.`); rouge = true; }
    else if (await contient(apk, "COMM_HASH_PEPPER") || await contient(apk, "dev-pepper")) { console.log(`::error title=Garde-fou de livraison (${basename(apk)})::le code contient un secret de hachage des numéros d'appel (COMM_HASH_PEPPER).`); rouge = true; }
    else console.log("   conforme : aucun secret de hachage des numéros d'appel.");
    // Listes de sites par catégorie : absentes de l'APK, les catégories cochées ne bloqueraient rien.
    const listes = (await lancer("sh", ["-c", `unzip -l "${apk}" 'listes-sites/*.bin' | grep -c '\\.bin$' || true`])).sortie.trim();
    if (listes !== "12") { console.log(`::error title=Garde-fou de livraison (${basename(apk)})::${listes} liste(s) de sites embarquée(s) au lieu de 12.`); rouge = true; }
    else console.log("   conforme : les 12 listes de sites par catégorie sont embarquées.");
  } else {
    if (!inspection.reseauPersonnalise) { console.log(`::error title=Variante d'essai::${basename(apk)} ne porte pas la configuration réseau des essais : le contrôle ne prouverait rien.`); rouge = true; }
    else console.log("   témoin positif : la variante d'essai porte bien la configuration réseau réservée aux essais.");
    // LOT 23 : témoin positif des crochets d'essai du filtre (sinon « absents du livré » ne prouverait rien).
    if (!inspection.crochetsEssai) { console.log(`::error title=Variante d'essai::${basename(apk)} ne contient pas les crochets d'essai du filtre : le contrôle ne prouverait rien.`); rouge = true; }
    else console.log("   témoin positif : la variante d'essai porte bien les crochets d'essai du filtre (absents des APK livrés).");

  }
}
process.exit(rouge ? 1 : 0);
