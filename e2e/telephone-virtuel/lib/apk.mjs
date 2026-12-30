// Garde-fous de LIVRAISON (S17) : ce que contient réellement l'APK construit, lu avec
// aapt2 (outil du SDK Android). Aucune confiance dans le code source : on regarde le
// manifeste FUSIONNÉ de l'APK, bibliothèques comprises.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lancer } from "./outils.mjs";

export function trouverAapt2() {
  if (process.env.AAPT2 && existsSync(process.env.AAPT2)) return process.env.AAPT2;
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!sdk) throw new Error("ANDROID_HOME absent : impossible de trouver aapt2.");
  const versions = readdirSync(join(sdk, "build-tools")).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (const v of versions.reverse()) {
    const chemin = join(sdk, "build-tools", v, "aapt2");
    if (existsSync(chemin)) return chemin;
  }
  throw new Error("aapt2 introuvable dans le SDK Android.");
}

export function lireListeApprouvee(fichier) {
  return readFileSync(fichier, "utf8").split("\n").map((l) => l.replace(/#.*/, "").trim()).filter(Boolean).sort();
}

/** Autorisations, manifeste et chaînes sensibles d'un APK. */
export async function inspecter(apk) {
  const aapt2 = trouverAapt2();
  const { sortie: permissions } = await lancer(aapt2, ["dump", "permissions", apk]);
  const { sortie: manifeste } = await lancer(aapt2, ["dump", "xmltree", "--file", "AndroidManifest.xml", apk]);
  const { sortie: adresseHote } = await lancer("sh", ["-c", `unzip -p "${apk}" 'classes*.dex' | grep -a -c '10\\.0\\.2\\.2' || true`]);
  const { sortie: serveurHeberge } = await lancer("sh", ["-c", `unzip -p "${apk}" 'classes*.dex' | grep -a -c 'xjfuaszukuumqxgzitzq' || true`]);
  // LOT 23 : classes du paquet d'essai (crochets du filtre) — descripteur de classe dans le dex.
  const { sortie: crochets } = await lancer("sh", ["-c", `unzip -p "${apk}" 'classes*.dex' | grep -a -c 'Lfr/controleparental/child/e2e/' || true`]);
  const autorisations = [...new Set([...permissions.matchAll(/^uses-permission(?:-sdk-\d+)?: name='([^']+)'/gm)].map((m) => m[1]))].sort();
  return {
    autorisations,
    manifeste,
    reseauPersonnalise: /networkSecurityConfig/.test(manifeste),
    clairAutorise: /usesCleartextTraffic\([^)]*\)=(?:\(type 0x12\))?(?:0xffffffff|true)/i.test(manifeste),
    accessibilite: /accessibilityservice|BIND_ACCESSIBILITY_SERVICE/i.test(manifeste),
    mentionneHoteEmulateur: Number(adresseHote.trim() || 0) > 0,
    mentionneServeurHeberge: Number(serveurHeberge.trim() || 0) > 0,
    crochetsEssai: Number(crochets.trim() || 0) > 0,
  };
}

const INTERDITES = [
  "android.permission.CAMERA", "android.permission.RECORD_AUDIO", "android.permission.CAPTURE_AUDIO_OUTPUT",
  "android.permission.READ_SMS", "android.permission.RECEIVE_SMS", "android.permission.SEND_SMS", "android.permission.RECEIVE_MMS",
  "android.permission.READ_CONTACTS", "android.permission.WRITE_CONTACTS",
  "android.permission.BIND_ACCESSIBILITY_SERVICE", "android.permission.READ_PHONE_NUMBERS",
  "android.permission.FOREGROUND_SERVICE_CAMERA", "android.permission.FOREGROUND_SERVICE_MICROPHONE",
  "android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION", "android.permission.QUERY_ALL_PACKAGES",
  "android.permission.READ_MEDIA_IMAGES", "android.permission.READ_MEDIA_VIDEO", "android.permission.READ_EXTERNAL_STORAGE",
];

/** aapt2 xmltree : vérifier le chemin de l'action, pas seulement la présence de la chaîne. */
export function declareDictaphone(manifeste) {
  const pile = [];
  for (const ligne of manifeste.split("\n")) {
    const element = /^(\s*)E: (\S+)/.exec(ligne);
    if (element) {
      const retrait = element[1].length;
      while (pile.length && pile.at(-1).retrait >= retrait) pile.pop();
      pile.push({ retrait, nom: element[2] });
    } else if (/A: (?:\S+:)?name(?:\([^)]*\))?="android\.provider\.MediaStore\.RECORD_SOUND"/.test(ligne)
        && pile.map((e) => e.nom).join("/") === "manifest/queries/intent/action") return true;
  }
  return false;
}

/** Rend la liste des écarts (vide = conforme) pour un APK LIVRÉ. */
export function ecartsLivraison(inspection, approuvees) {
  const ecarts = { interdites: [], accessibilite: [], clair: [], liste: [] };
  if (!declareDictaphone(inspection.manifeste)) ecarts.interdites.push("action RECORD_SOUND absente des requêtes du manifeste");
  for (const p of inspection.autorisations) if (INTERDITES.includes(p)) ecarts.interdites.push(`autorisation interdite : ${p}`);
  if (inspection.accessibilite) ecarts.accessibilite.push("le manifeste déclare un service d'accessibilité");
  if (inspection.reseauPersonnalise) ecarts.clair.push("le manifeste porte une configuration réseau personnalisée (networkSecurityConfig)");
  if (inspection.clairAutorise) ecarts.clair.push("le manifeste autorise le trafic en clair (usesCleartextTraffic)");
  if (inspection.mentionneHoteEmulateur) ecarts.clair.push("le code contient l'adresse 10.0.2.2 de l'émulateur");
  // LOT 23 : crochets d'essai du filtre (amont muet, panne de lecture) : variante e2e SEULEMENT.
  ecarts.crochets = inspection.crochetsEssai ? ["le code contient les crochets d'essai du filtre (paquet fr.controleparental.child.e2e)"] : [];
  const ajoutees = inspection.autorisations.filter((p) => !approuvees.includes(p));
  const retirees = approuvees.filter((p) => !inspection.autorisations.includes(p));
  if (ajoutees.length) ecarts.liste.push(`autorisation(s) non approuvée(s) : ${ajoutees.join(", ")}`);
  if (retirees.length) ecarts.liste.push(`autorisation(s) approuvée(s) mais absente(s) de l'APK : ${retirees.join(", ")}`);
  return ecarts;
}
