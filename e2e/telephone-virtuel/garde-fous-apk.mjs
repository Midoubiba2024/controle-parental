#!/usr/bin/env node
// LOT 13c — Contrôle rapide (sans émulateur) des APK construits :
//   node garde-fous-apk.mjs --livre <apk> [--livre <apk>…] [--essai <apk e2e>]
// Échoue si un APK LIVRÉ demande une autorisation non approuvée
// (apps/child-android/autorisations-attendues.txt), déclare caméra / micro / service
// d'accessibilité, ou permet le trafic en clair. Vérifie à l'inverse que l'APK d'ESSAI
// (variante e2e) est bien le seul à porter la configuration réseau des essais.
import { dirname, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { inspecter, ecartsLivraison, lireListeApprouvee } from "./lib/apk.mjs";

const ici = dirname(fileURLToPath(import.meta.url));
const approuvees = lireListeApprouvee(resolve(ici, "../../apps/child-android/autorisations-attendues.txt"));
const args = process.argv.slice(2);
let rouge = false;
for (let i = 0; i < args.length; i += 2) {
  const [genre, apk] = [args[i], args[i + 1]];
  const inspection = await inspecter(apk);
  console.log(`\n== ${genre === "--livre" ? "APK LIVRÉ" : "APK d'essai"} : ${basename(apk)}`);
  console.log(inspection.autorisations.map((p) => `   ${p}`).join("\n"));
  if (genre === "--livre") {
    const ecarts = Object.values(ecartsLivraison(inspection, approuvees)).flat();
    for (const e of ecarts) console.log(`::error title=Garde-fou de livraison (${basename(apk)})::${e}`);
    if (ecarts.length) rouge = true; else console.log("   conforme : ni caméra, ni micro, ni accessibilité, ni trafic en clair ; liste d'autorisations approuvée.");
  } else {
    if (!inspection.reseauPersonnalise) { console.log(`::error title=Variante d'essai::${basename(apk)} ne porte pas la configuration réseau des essais : le contrôle ne prouverait rien.`); rouge = true; }
    else console.log("   témoin positif : la variante d'essai porte bien la configuration réseau réservée aux essais.");

  }
}
process.exit(rouge ? 1 : 0);
