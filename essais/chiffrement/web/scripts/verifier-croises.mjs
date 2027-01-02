// Vérifie en Node (WebCrypto) les vecteurs croisés figés (web_vers_android + android_vers_web)
// avec Solution A et Solution B, ainsi que tous les cas de refus (1 octet changé, mauvais destinataire, mauvais contexte).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const racineWeb = path.resolve(__dirname, "..");
const bundleDir = path.resolve(racineWeb, ".tmp-node");
const cheminVecteurs = path.resolve(racineWeb, "../vecteurs/croises-web-android.json");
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

const { hexVersOctets, octetsVersHex, encoderInfoEnveloppe } = await import(
  pathToFileURL(path.join(bundleDir, "format-binaire.js")).href
);
const { ouvrirEnveloppeA } = await import(pathToFileURL(path.join(bundleDir, "hpke-solution-a.js")).href);
const { ouvrirEnveloppeB } = await import(pathToFileURL(path.join(bundleDir, "hpke-solution-b.js")).href);
const { dechiffrerEtVerifierMessage, importerClePubliqueSignature, sha256 } = await import(
  pathToFileURL(path.join(bundleDir, "messagerie-preuve.js")).href
);

function b64u(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

async function importerPaireNonExportable(pk65, sk32) {
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: b64u(pk65.slice(1, 33)),
      y: b64u(pk65.slice(33, 65)),
      d: b64u(sk32),
    },
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
  const publicKey = await crypto.subtle.importKey("raw", pk65, { name: "ECDH", namedCurve: "P-256" }, true, []);
  return { privateKey, publicKey };
}

const donnees = JSON.parse(fs.readFileSync(cheminVecteurs, "utf-8"));
const autreDest = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);

const bilan = {};
for (const sens of ["web_vers_android", "android_vers_web"]) {
  const v = donnees[sens];
  const pkR65 = hexVersOctets(v.destinataire_ecdh.pk_hex);
  const skR32 = hexVersOctets(v.destinataire_ecdh.sk_hex);
  const paireR = await importerPaireNonExportable(pkR65, skR32);

  // Recalculer info depuis le contexte et vérifier l'identité binaire exacte
  const infoRecalcule = encoderInfoEnveloppe({
    familleUuid: v.contexte.famille_uuid,
    enfantUuid: v.contexte.enfant_uuid,
    epoque: v.contexte.epoque,
    empreinteRegistre: hexVersOctets(v.contexte.empreinte_registre_hex),
    emetteurId: v.contexte.emetteur_id,
    destinataireId: v.contexte.destinataire_id,
    roleDestinataire: v.contexte.role_destinataire,
    empreinteCleDestinataire: await sha256(pkR65),
  });
  assert.equal(octetsVersHex(infoRecalcule), v.enveloppe.info_hex, `${sens} info binaire différent`);

  const enc = hexVersOctets(v.enveloppe.enc_hex);
  const ct = hexVersOctets(v.enveloppe.chiffre_hex);

  // Ouverture Solution A et Solution B
  const kA = await ouvrirEnveloppeA(paireR, enc, infoRecalcule, ct);
  const kB = await ouvrirEnveloppeB(paireR, enc, infoRecalcule, ct);
  assert.equal(octetsVersHex(kA), v.cle_epoque_hex, `${sens} Solution A`);
  assert.equal(octetsVersHex(kB), v.cle_epoque_hex, `${sens} Solution B`);

  // Déchiffrement et vérification de signature du message
  const pkSig = await importerClePubliqueSignature(hexVersOctets(v.auteur_ecdsa.pk_hex));
  const paquet = hexVersOctets(v.message.paquet_hex);
  const contexteAttendu = {
    familleUuid: v.contexte.famille_uuid,
    enfantUuid: v.contexte.enfant_uuid,
    epoque: v.contexte.epoque,
    empreinteRegistre: hexVersOctets(v.contexte.empreinte_registre_hex),
    signataire: {
      auteurId: v.contexte.auteur_id,
      role: v.contexte.role_auteur,
      installation: v.contexte.installation_signataire,
      appairageUuid: v.contexte.appairage_uuid ?? null,
    },
  };
  const msg = await dechiffrerEtVerifierMessage(kB, pkSig, paquet, contexteAttendu);
  assert.equal(msg.texte, v.message.texte_clair, `${sens} texte clair`);

  // Cas de refus obligatoires :
  // 1) 1 octet changé dans le chiffré d'enveloppe
  const ctMod = ct.slice();
  ctMod[ctMod.length - 1] ^= 0x01;
  await assert.rejects(() => ouvrirEnveloppeA(paireR, enc, infoRecalcule, ctMod), "A doit refuser octet changé");
  await assert.rejects(() => ouvrirEnveloppeB(paireR, enc, infoRecalcule, ctMod), "B doit refuser octet changé");

  // 2) Mauvais destinataire
  await assert.rejects(() => ouvrirEnveloppeA(autreDest, enc, infoRecalcule, ct), "A doit refuser mauvais destinataire");
  await assert.rejects(() => ouvrirEnveloppeB(autreDest, enc, infoRecalcule, ct), "B doit refuser mauvais destinataire");

  // 3) Mauvais contexte info
  const infoMod = infoRecalcule.slice();
  infoMod[10] ^= 0x01;
  await assert.rejects(() => ouvrirEnveloppeA(paireR, enc, infoMod, ct), "A doit refuser mauvais contexte");
  await assert.rejects(() => ouvrirEnveloppeB(paireR, enc, infoMod, ct), "B doit refuser mauvais contexte");

  // 4) 1 octet changé dans le paquet message (signature ou chiffré)
  const paquetMod = paquet.slice();
  paquetMod[paquetMod.length - 1] ^= 0x01;
  await assert.rejects(
    () => dechiffrerEtVerifierMessage(kB, pkSig, paquetMod, contexteAttendu),
    "Message doit refuser signature modifiée",
  );
  const paquetModCorps = paquet.slice();
  paquetModCorps[Math.floor(paquetModCorps.length / 2)] ^= 0x01;
  await assert.rejects(
    () => dechiffrerEtVerifierMessage(kB, pkSig, paquetModCorps, contexteAttendu),
    "Message doit refuser corps modifié",
  );

  // 5) Mauvais contexte de conversation (autre enfant / autre époque)
  await assert.rejects(
    () =>
      dechiffrerEtVerifierMessage(kB, pkSig, paquet, {
        ...contexteAttendu,
        enfantUuid: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      }),
    "Message doit refuser mauvais enfant",
  );
  await assert.rejects(
    () =>
      dechiffrerEtVerifierMessage(kB, pkSig, paquet, {
        ...contexteAttendu,
        epoque: v.contexte.epoque + 1,
      }),
    "Message doit refuser mauvaise époque",
  );

  bilan[sens] = {
    produit_par: v.produit_par,
    hpke_A: true,
    hpke_B: true,
    message: true,
    refus_verifies: 10,
  };
}

console.log(JSON.stringify({ statut: "OK", bilan }, null, 2));
