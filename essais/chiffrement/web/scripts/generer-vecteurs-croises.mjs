// Génère les vecteurs croisés figés (Web -> Android) et vérifie le fichier croises-web-android.json.
// La direction Android -> Web est ensuite produite par un vrai émulateur Android en CI puis figée dans ce même fichier.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const racineWeb = path.resolve(__dirname, "..");
const bundleDir = path.resolve(racineWeb, ".tmp-node");
const cheminSortie = path.resolve(racineWeb, "../vecteurs/croises-web-android.json");
fs.mkdirSync(bundleDir, { recursive: true });

await build({
  entryPoints: [
    path.join(racineWeb, "src/format-binaire.ts"),
    path.join(racineWeb, "src/hpke-solution-a.ts"),
    path.join(racineWeb, "src/hpke-solution-b.ts"),
    path.join(racineWeb, "src/messagerie-preuve.ts"),
  ],
  outdir: bundleDir,
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
});

const { encoderInfoEnveloppe, hexVersOctets, octetsVersHex } = await import(
  pathToFileURL(path.join(bundleDir, "format-binaire.js")).href
);
const { scellerEnveloppeA } = await import(pathToFileURL(path.join(bundleDir, "hpke-solution-a.js")).href);
const { ouvrirEnveloppeB } = await import(pathToFileURL(path.join(bundleDir, "hpke-solution-b.js")).href);
const { chiffrerMessage, sha256 } = await import(pathToFileURL(path.join(bundleDir, "messagerie-preuve.js")).href);

async function creerPaireExportablePourVecteur(algo) {
  const usages = algo === "ECDH" ? ["deriveBits"] : ["sign", "verify"];
  const pair = await crypto.subtle.generateKey({ name: algo, namedCurve: "P-256" }, true, usages);
  const pk65 = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const sk32 = new Uint8Array(Buffer.from(jwk.d, "base64url"));
  return { pair, pk65, sk32 };
}

// Clés fictives jetables (famille DURAND fictive, aucun secret réel)
const destAndroid = await creerPaireExportablePourVecteur("ECDH");
const auteurWeb = await creerPaireExportablePourVecteur("ECDSA");
const destWeb = await creerPaireExportablePourVecteur("ECDH");
const auteurAndroid = await creerPaireExportablePourVecteur("ECDSA");

const familleUuid = "11111111-2222-4333-8444-555555555555";
const enfantUuid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const empreinteRegistre = hexVersOctets("3c".repeat(32));

const cleEpoqueWebVersAndroid = hexVersOctets("42".repeat(32));
const infoWebVersAndroid = encoderInfoEnveloppe({
  familleUuid,
  enfantUuid,
  epoque: 1,
  empreinteRegistre,
  emetteurId: "parent-maman-durand",
  destinataireId: "enfant-lea-durand",
  roleDestinataire: "enfant",
  empreinteCleDestinataire: await sha256(destAndroid.pk65),
});
// Scellé avec Solution A (@hpke/core), vérifié immédiatement avec Solution B
const envWA = await scellerEnveloppeA(destAndroid.pk65, infoWebVersAndroid, cleEpoqueWebVersAndroid);
const verifWA = await ouvrirEnveloppeB(destAndroid.pair, envWA.enc, infoWebVersAndroid, envWA.chiffre);
if (octetsVersHex(verifWA) !== octetsVersHex(cleEpoqueWebVersAndroid)) {
  throw new Error("Auto-vérification Web->Android échouée");
}

const texteWA = "Coucou Léa, on mange à 19h30 🍝 — vérification accents éèêëàçœ et UTF-8";
const msgWA = await chiffrerMessage(
  cleEpoqueWebVersAndroid,
  auteurWeb.pair.privateKey,
  {
    familleUuid,
    enfantUuid,
    epoque: 1,
    empreinteRegistre,
    roleAuteur: "parent",
    auteurId: "parent-maman-durand",
    installationSignataire: "inst-web-maman-1",
    appairageUuid: null,
    messageUuid: "10000000-0000-4000-8000-000000000001",
    reponseAUuid: null,
    piecesUuids: [],
    referenceAffichageUuid: null,
  },
  texteWA,
);

// Conserver un vecteur android_vers_web déjà produit par Android s'il existe, sinon préparer la cible
let existant = null;
if (fs.existsSync(cheminSortie)) {
  existant = JSON.parse(fs.readFileSync(cheminSortie, "utf-8"));
}

// Préparer aussi un vecteur initial côté android_vers_web (remplacé ensuite par le vrai chiffré produit sur Android)
const cleEpoqueAndroidVersWeb = hexVersOctets("7a".repeat(32));
const infoAndroidVersWeb = encoderInfoEnveloppe({
  familleUuid,
  enfantUuid,
  epoque: 2,
  empreinteRegistre,
  emetteurId: "enfant-lea-durand",
  destinataireId: "parent-papa-durand",
  roleDestinataire: "parent",
  empreinteCleDestinataire: await sha256(destWeb.pk65),
});
const envAW = await scellerEnveloppeA(destWeb.pk65, infoAndroidVersWeb, cleEpoqueAndroidVersWeb);
const texteAW = "D'accord maman ! J'ai fini mes exercices de maths ✏️";
const msgAW = await chiffrerMessage(
  cleEpoqueAndroidVersWeb,
  auteurAndroid.pair.privateKey,
  {
    familleUuid,
    enfantUuid,
    epoque: 2,
    empreinteRegistre,
    roleAuteur: "enfant",
    auteurId: "enfant-lea-durand",
    installationSignataire: "inst-android-lea-1",
    appairageUuid: "20000000-0000-4000-8000-000000000002",
    messageUuid: "30000000-0000-4000-8000-000000000003",
    reponseAUuid: "10000000-0000-4000-8000-000000000001",
    piecesUuids: [],
    referenceAffichageUuid: null,
  },
  texteAW,
);

const resultat = {
  note: "Vecteurs fictifs figés (famille DURAND, aucun secret réel) pour prouver l'interopérabilité Web <-> Android.",
  web_vers_android: {
    produit_par: "web (@hpke/core 1.11.0 + WebCrypto Node/Chromium)",
    contexte: {
      famille_uuid: familleUuid,
      enfant_uuid: enfantUuid,
      epoque: 1,
      empreinte_registre_hex: octetsVersHex(empreinteRegistre),
      emetteur_id: "parent-maman-durand",
      destinataire_id: "enfant-lea-durand",
      role_destinataire: "enfant",
      auteur_id: "parent-maman-durand",
      role_auteur: "parent",
      installation_signataire: "inst-web-maman-1",
    },
    destinataire_ecdh: {
      pk_hex: octetsVersHex(destAndroid.pk65),
      sk_hex: octetsVersHex(destAndroid.sk32),
    },
    auteur_ecdsa: {
      pk_hex: octetsVersHex(auteurWeb.pk65),
    },
    cle_epoque_hex: octetsVersHex(cleEpoqueWebVersAndroid),
    enveloppe: {
      info_hex: octetsVersHex(infoWebVersAndroid),
      enc_hex: octetsVersHex(envWA.enc),
      chiffre_hex: octetsVersHex(envWA.chiffre),
    },
    message: {
      texte_clair: texteWA,
      iv_hex: octetsVersHex(msgWA.iv12),
      entete_hex: octetsVersHex(msgWA.enteteOctets),
      paquet_hex: octetsVersHex(msgWA.paquetOctets),
    },
  },
  android_vers_web:
    existant?.android_vers_web?.produit_par?.startsWith("android")
      ? existant.android_vers_web
      : {
          produit_par: "initial_avant_emulateur_android (remplacé par sortie CI Android)",
          contexte: {
            famille_uuid: familleUuid,
            enfant_uuid: enfantUuid,
            epoque: 2,
            empreinte_registre_hex: octetsVersHex(empreinteRegistre),
            emetteur_id: "enfant-lea-durand",
            destinataire_id: "parent-papa-durand",
            role_destinataire: "parent",
            auteur_id: "enfant-lea-durand",
            role_auteur: "enfant",
            installation_signataire: "inst-android-lea-1",
            appairage_uuid: "20000000-0000-4000-8000-000000000002",
          },
          destinataire_ecdh: {
            pk_hex: octetsVersHex(destWeb.pk65),
            sk_hex: octetsVersHex(destWeb.sk32),
          },
          auteur_ecdsa: {
            pk_hex: octetsVersHex(auteurAndroid.pk65),
            sk_hex: octetsVersHex(auteurAndroid.sk32),
          },
          cle_epoque_hex: octetsVersHex(cleEpoqueAndroidVersWeb),
          enveloppe: {
            info_hex: octetsVersHex(infoAndroidVersWeb),
            enc_hex: octetsVersHex(envAW.enc),
            chiffre_hex: octetsVersHex(envAW.chiffre),
          },
          message: {
            texte_clair: texteAW,
            iv_hex: octetsVersHex(msgAW.iv12),
            entete_hex: octetsVersHex(msgAW.enteteOctets),
            paquet_hex: octetsVersHex(msgAW.paquetOctets),
          },
        },
};

fs.writeFileSync(cheminSortie, JSON.stringify(resultat, null, 2) + "\n", "utf-8");
console.log("Vecteurs croisés écrits dans", cheminSortie);
