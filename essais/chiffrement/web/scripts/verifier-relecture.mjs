// Défauts trouvés par la relecture indépendante (RELECTURE-CRYPTO.md), côté web.
// Mêmes essais que RelectureCryptoTest.kt. Données fictives (famille DURAND, enfant Léa).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const racineWeb = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dossier = fs.mkdtempSync(path.join(os.tmpdir(), "relecture-"));
await build({
  entryPoints: ["format-binaire", "hpke-solution-b", "messagerie-preuve"].map((n) => path.join(racineWeb, `src/${n}.ts`)),
  outdir: dossier, outExtension: { ".js": ".mjs" }, bundle: true, platform: "node", format: "esm",
});
const charger = (n) => import(pathToFileURL(path.join(dossier, `${n}.mjs`)).href);
const { EcrivainBinaire, LecteurBinaire, hexVersOctets, octetsVersHex } = await charger("format-binaire");
const { setupBaseRB } = await charger("hpke-solution-b");
const { chiffrerMessage, dechiffrerEtVerifierMessage, genererPaireSignatureNonExportable } = await charger("messagerie-preuve");

const cleEpoque = new Uint8Array(32).fill(0x42);
const parent = await genererPaireSignatureNonExportable();
const entete = {
  familleUuid: "11111111-2222-4333-8444-555555555555",
  enfantUuid: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  epoque: 1,
  empreinteRegistre: new Uint8Array(32).fill(0x3c),
  roleAuteur: "parent",
  auteurId: "parent-maman-durand",
  installationSignataire: "inst-web-maman-1",
  appairageUuid: null,
  messageUuid: "40000000-0000-4000-8000-000000000004",
  reponseAUuid: null,
  piecesUuids: [],
  referenceAffichageUuid: null,
};
// Ce que le registre approuvé dit de la clé du parent.
const attendu = {
  familleUuid: entete.familleUuid,
  enfantUuid: entete.enfantUuid,
  epoque: 1,
  empreinteRegistre: entete.empreinteRegistre,
  signataire: { auteurId: "parent-maman-durand", role: "parent", installation: "inst-web-maman-1", appairageUuid: null },
};
const envoyer = async (modif, empreintes = []) =>
  (await chiffrerMessage(cleEpoque, parent.privateKey, { ...entete, ...modif }, "Je vais bien", empreintes)).paquetOctets;
const ouvrir = (paquet) => dechiffrerEtVerifierMessage(cleEpoque, parent.publicKey, paquet, attendu);

test("une longueur géante est refusée", async () => {
  await assert.rejects(ouvrir(new Uint8Array([0x43, 0x50, 0x31, 0x21, 0x01, 0x7f, 0xff, 0xff, 0xff])), /tronqué/);
});

test("un texte UTF-8 invalide est refusé", () => {
  const octets = new EcrivainBinaire().octets(new Uint8Array([0x4c, 0xc3, 0x28])).terminer();
  assert.throws(() => new LecteurBinaire(octets).texte());
});

test("une marque invisible en tête reste une différence, comme sur Android", () => {
  const octets = new EcrivainBinaire().texte("\uFEFFparent").terminer();
  assert.equal(new LecteurBinaire(octets).texte(), "\uFEFFparent");
});

test("un parent ne peut pas signer au nom de Léa", async () => {
  for (const usurpe of [
    { auteurId: "enfant-lea-durand" },
    { roleAuteur: "enfant" },
    { installationSignataire: "inst-android-lea" },
    { appairageUuid: "20000000-0000-4000-8000-000000000002" },
  ]) {
    await assert.rejects(ouvrir(await envoyer(usurpe)), /signataire approuvé/, JSON.stringify(usurpe));
  }
  assert.equal((await ouvrir(await envoyer({}))).texte, "Je vais bien");
});

test("les pièces annoncées et leurs empreintes sont en même nombre", async () => {
  const piece = { piecesUuids: ["99999999-8888-4777-8666-555555555555"] };
  await assert.rejects(ouvrir(await envoyer(piece)), /nombre différent/);
  assert.equal((await ouvrir(await envoyer(piece, [new Uint8Array(32).fill(7)]))).texte, "Je vais bien");
});

test("un secret ECDH qui commence par zéro garde ses 32 octets", async () => {
  const v = JSON.parse(fs.readFileSync(path.join(racineWeb, "../vecteurs/ecdh-zero-de-tete.json"), "utf-8"));
  const pk = hexVersOctets(v.pk_destinataire_hex);
  const b64u = (o) => Buffer.from(o).toString("base64url");
  const P256 = { name: "ECDH", namedCurve: "P-256" };
  const jwk = { kty: "EC", crv: "P-256", x: b64u(pk.slice(1, 33)), y: b64u(pk.slice(33)), d: b64u(hexVersOctets(v.sk_destinataire_hex)) };
  const paire = {
    privateKey: await crypto.subtle.importKey("jwk", jwk, P256, false, ["deriveBits"]),
    publicKey: await crypto.subtle.importKey("raw", pk, P256, true, []),
  };
  const { sharedSecret } = await setupBaseRB(hexVersOctets(v.enc_hex), paire, new Uint8Array(0));
  assert.equal(octetsVersHex(sharedSecret), v.shared_secret_hex);
});
