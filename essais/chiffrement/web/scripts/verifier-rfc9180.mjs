// Vérification des vecteurs OFFICIELS de la RFC 9180 (CFRG test-vectors.json)
// pour la Solution A (@hpke/core) et la Solution B (fine couche RFC 9180).
// Vérifie DeriveKeyPair(ikmR/ikmE), Encap/Decap, KeySchedule, toutes les encryptions (seq 0..7 et 256) et exports.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const racineWeb = path.resolve(__dirname, "..");
const fichierVecteurs = path.resolve(racineWeb, "../vecteurs/rfc9180-p256-aes256gcm.json");
const bundleDir = path.resolve(racineWeb, ".tmp-node");
fs.mkdirSync(bundleDir, { recursive: true });

// Compiler les modules TypeScript en ESM Node via esbuild (rapide, aucune étape séparée).
await build({
  entryPoints: [
    path.join(racineWeb, "src/hpke-solution-a.ts"),
    path.join(racineWeb, "src/hpke-solution-b.ts"),
    path.join(racineWeb, "src/format-binaire.ts"),
  ],
  outdir: bundleDir,
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
});

const { creerSuiteHpkeA } = await import(pathToFileURL(path.join(bundleDir, "hpke-solution-a.js")).href);
const { labeledExtract, labeledExpand, setupBaseSB, setupBaseRB } = await import(
  pathToFileURL(path.join(bundleDir, "hpke-solution-b.js")).href
);
const { hexVersOctets, octetsVersHex } = await import(pathToFileURL(path.join(bundleDir, "format-binaire.js")).href);

const P256_ORDER = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");
const SUITE_ID_KEM = new Uint8Array([0x4b, 0x45, 0x4d, 0x00, 0x10]);

async function deriveScalarP256(ikm) {
  const dkpPrk = await labeledExtract(new Uint8Array(0), "dkp_prk", ikm, SUITE_ID_KEM);
  for (let counter = 0; counter < 256; counter++) {
    const cand = await labeledExpand(dkpPrk, "candidate", new Uint8Array([counter]), 32, SUITE_ID_KEM);
    const sk = BigInt("0x" + octetsVersHex(cand));
    if (sk > 0n && sk < P256_ORDER) return cand;
  }
  throw new Error("DeriveKeyPair échec");
}

function b64u(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

async function importerPaireDepuisVecteur(pk65, sk32) {
  const x = b64u(pk65.slice(1, 33));
  const y = b64u(pk65.slice(33, 65));
  const d = b64u(sk32);
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x, y, d },
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
  const publicKey = await crypto.subtle.importKey(
    "raw",
    pk65,
    { name: "ECDH", namedCurve: "P-256" },
    true,
    [],
  );
  return { privateKey, publicKey };
}

const donnees = JSON.parse(fs.readFileSync(fichierVecteurs, "utf-8"));
const v = donnees.p256_hkdfsha256_aes256gcm_base;

assert.equal(v.mode, 0);
assert.equal(v.kem_id, 0x0010);
assert.equal(v.kdf_id, 0x0001);
assert.equal(v.aead_id, 0x0002);

// 1. Vérification DeriveKeyPair RFC 9180 § 7.1.3
const skRmDerive = await deriveScalarP256(hexVersOctets(v.ikmR));
const skEmDerive = await deriveScalarP256(hexVersOctets(v.ikmE));
assert.equal(octetsVersHex(skRmDerive), v.skRm, "DeriveKeyPair(ikmR) != skRm");
assert.equal(octetsVersHex(skEmDerive), v.skEm, "DeriveKeyPair(ikmE) != skEm");

const pkRm = hexVersOctets(v.pkRm);
const pkEm = hexVersOctets(v.pkEm);
const skRm = hexVersOctets(v.skRm);
const skEm = hexVersOctets(v.skEm);
const info = hexVersOctets(v.info);

const paireR = await importerPaireDepuisVecteur(pkRm, skRm);
const paireE = await importerPaireDepuisVecteur(pkEm, skEm);

// 2. Solution B : vérifier SetupBaseS, SetupBaseR, tous les champs internes, toutes les encryptions et exports
const resS = await setupBaseSB(pkRm, info, paireE);
assert.equal(octetsVersHex(resS.enc), v.enc, "Solution B enc != vecteur officiel");
assert.equal(octetsVersHex(resS.sharedSecret), v.shared_secret, "Solution B shared_secret != vecteur officiel");
assert.equal(octetsVersHex(resS.contexte.etat.keyScheduleContext), v.key_schedule_context, "Solution B key_schedule_context");
assert.equal(octetsVersHex(resS.contexte.etat.secret), v.secret, "Solution B secret");
assert.equal(octetsVersHex(resS.contexte.etat.key), v.key, "Solution B key");
assert.equal(octetsVersHex(resS.contexte.etat.baseNonce), v.base_nonce, "Solution B base_nonce");
assert.equal(octetsVersHex(resS.contexte.etat.exporterSecret), v.exporter_secret, "Solution B exporter_secret");

const resR = await setupBaseRB(hexVersOctets(v.enc), paireR, info);
assert.equal(octetsVersHex(resR.sharedSecret), v.shared_secret, "Solution B Decap shared_secret");
assert.equal(octetsVersHex(resR.contexte.etat.key), v.key, "Solution B Decap key");
assert.equal(octetsVersHex(resR.contexte.etat.baseNonce), v.base_nonce, "Solution B Decap base_nonce");

for (const e of v.encryptions) {
  const aad = hexVersOctets(e.aad);
  const pt = hexVersOctets(e.pt);
  const ctAttendu = hexVersOctets(e.ct);
  const ctProduit = await resS.contexte.sceller(aad, pt, e.seq);
  assert.equal(octetsVersHex(ctProduit), e.ct, `Solution B Seal seq=${e.seq}`);
  const ptOuvert = await resR.contexte.ouvrir(aad, ctAttendu, e.seq);
  assert.equal(octetsVersHex(ptOuvert), e.pt, `Solution B Open seq=${e.seq}`);
}

for (const ex of v.exports) {
  const val = await resR.contexte.exporterSecret(hexVersOctets(ex.exporter_context), ex.L);
  assert.equal(octetsVersHex(val), ex.exported_value, `Solution B Export L=${ex.L}`);
}

// 3. Solution A (@hpke/core) : vérifier SetupBaseR avec la clé privée NON EXTRACTIBLE importée + encryptions séquentielles + exports
assert.equal(paireR.privateKey.extractable, false, "La clé privée de test doit être non extractible");
const suiteA = creerSuiteHpkeA();
const recA = await suiteA.createRecipientContext({
  recipientKey: paireR,
  enc: hexVersOctets(v.enc),
  info,
});
// Les 8 premières encryptions sont séquentielles (seq 0..7)
for (const e of v.encryptions.filter((x) => x.seq < 8)) {
  const pt = await recA.open(hexVersOctets(e.ct), hexVersOctets(e.aad));
  assert.equal(octetsVersHex(new Uint8Array(pt)), e.pt, `Solution A Open seq=${e.seq}`);
}
for (const ex of v.exports) {
  const val = await recA.export(hexVersOctets(ex.exporter_context), ex.L);
  assert.equal(octetsVersHex(new Uint8Array(val)), ex.exported_value, `Solution A Export L=${ex.L}`);
}

console.log(
  JSON.stringify(
    {
      statut: "OK",
      source: donnees.source.rfc,
      suite: "DHKEM(P-256, HKDF-SHA256) / HKDF-SHA256 / AES-256-GCM (mode Base)",
      deriveKeyPair: true,
      solutionB_encryptions_verifiees: v.encryptions.length,
      solutionB_exports_verifies: v.exports.length,
      solutionA_encryptions_verifiees: v.encryptions.filter((x) => x.seq < 8).length,
      solutionA_exports_verifies: v.exports.length,
      clePriveeNonExtractible: true,
    },
    null,
    2,
  ),
);
