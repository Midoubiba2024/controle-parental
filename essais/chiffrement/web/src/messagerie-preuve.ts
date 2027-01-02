// Chiffrement / vérification des messages (IV aléatoire 96 bits + ECDSA P-256 R||S)
// et des pièces jointes par blocs de 256 Kio (IV aléatoire 96 bits par bloc, docs/32 § 4-5).

import {
  decoderEnteteMessage,
  decoderPaquetMessage,
  egaliteConstante,
  encoderAadBloc,
  encoderEnteteMessage,
  encoderEntreeSignatureMessage,
  encoderPaquetMessage,
  type EnteteMessage,
} from "./format-binaire.ts";
import { hkdfExpand, hkdfExtract } from "./hpke-solution-b.ts";

export const TAILLE_BLOC_FICHIER = 256 * 1024; // 256 Kio
export const TAILLE_VIDEO_20_MIO = 20 * 1024 * 1024; // 20 971 520 octets = 80 blocs
export const SURCOUT_BLOC = 12 + 16; // IV 96 bits + étiquette GCM 128 bits

const encodeurUtf8 = new TextEncoder();
const decodeurUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function copieTampon(u: Uint8Array): ArrayBuffer {
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
}

export function aleatoire(n: number): Uint8Array {
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

export async function sha256(donnees: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", copieTampon(donnees)));
}

export async function genererPaireSignatureNonExportable(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
}

export async function exporterClePubliqueSignature(cle: CryptoKey): Promise<Uint8Array> {
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", cle));
  if (raw.length !== 65 || raw[0] !== 0x04) throw new Error("Clé publique ECDSA P-256 inattendue");
  return raw;
}

export async function importerClePubliqueSignature(pk65: Uint8Array): Promise<CryptoKey> {
  if (pk65.length !== 65 || pk65[0] !== 0x04) throw new Error("Clé publique ECDSA P-256 invalide");
  return crypto.subtle.importKey(
    "raw",
    copieTampon(pk65),
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["verify"],
  );
}

async function deriverCleMessage(cleEpoque32: Uint8Array, sel32: Uint8Array, enteteOctets: Uint8Array): Promise<CryptoKey> {
  if (cleEpoque32.length !== 32) throw new Error("Clé d'époque doit faire 32 octets");
  const prk = await hkdfExtract(sel32, cleEpoque32);
  const cleOctets = await hkdfExpand(prk, enteteOctets, 32);
  return crypto.subtle.importKey("raw", copieTampon(cleOctets), { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function chiffrerMessage(
  cleEpoque32: Uint8Array,
  cleSignaturePrivee: CryptoKey,
  enteteSansSel: Omit<EnteteMessage, "sel">,
  texteClair: string,
  empreintesDescripteurs: readonly Uint8Array[] = [],
  aleasTest?: { sel32: Uint8Array; iv12: Uint8Array },
): Promise<{ paquetOctets: Uint8Array; iv12: Uint8Array; enteteOctets: Uint8Array }> {
  const sel = aleasTest?.sel32 ?? aleatoire(32);
  const iv12 = aleasTest?.iv12 ?? aleatoire(12);
  const entete: EnteteMessage = { ...enteteSansSel, sel };
  const enteteOctets = encoderEnteteMessage(entete);
  const cleAes = await deriverCleMessage(cleEpoque32, sel, enteteOctets);
  const clair = encodeurUtf8.encode(texteClair);
  const chiffreAvecTag = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: copieTampon(iv12), additionalData: copieTampon(enteteOctets), tagLength: 128 },
      cleAes,
      copieTampon(clair),
    ),
  );
  const entreeSignature = encoderEntreeSignatureMessage(enteteOctets, iv12, chiffreAvecTag, empreintesDescripteurs);
  const signature64 = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, cleSignaturePrivee, copieTampon(entreeSignature)),
  );
  if (signature64.length !== 64) throw new Error(`Signature ES256 R||S attendue sur 64 octets, reçu ${signature64.length}`);
  const paquetOctets = encoderPaquetMessage({
    enteteOctets,
    iv12,
    chiffreAvecTag,
    empreintesDescripteurs: empreintesDescripteurs.map((e) => e.slice()),
    signature64,
  });
  return { paquetOctets, iv12, enteteOctets };
}

/**
 * Ligne du registre approuvé qui correspond à la clé publique passée à la vérification.
 * Jamais recopiée depuis l'en-tête reçu : sinon un parent pourrait signer au nom de l'enfant.
 */
export interface SignataireApprouve {
  auteurId: string;
  role: "parent" | "enfant";
  installation: string;
  appairageUuid: string | null;
}

export interface ContexteAttenduMessage {
  familleUuid: string;
  enfantUuid: string;
  epoque: number;
  empreinteRegistre: Uint8Array;
  signataire: SignataireApprouve;
}

export async function dechiffrerEtVerifierMessage(
  cleEpoque32: Uint8Array,
  cleSignaturePublique: CryptoKey,
  paquetOctets: Uint8Array,
  attendu: ContexteAttenduMessage,
): Promise<{ texte: string; entete: EnteteMessage; iv12: Uint8Array }> {
  const paquet = decoderPaquetMessage(paquetOctets);
  const entete = decoderEnteteMessage(paquet.enteteOctets);

  if (entete.familleUuid !== attendu.familleUuid) throw new Error("Famille différente du contexte attendu");
  if (entete.enfantUuid !== attendu.enfantUuid) throw new Error("Enfant différent du contexte attendu");
  if (entete.epoque !== attendu.epoque) throw new Error("Époque différente du contexte attendu");
  if (!egaliteConstante(entete.empreinteRegistre, attendu.empreinteRegistre)) {
    throw new Error("Empreinte de registre différente du contexte attendu");
  }
  const { signataire } = attendu;
  if (entete.auteurId !== signataire.auteurId) throw new Error("Auteur différent du signataire approuvé");
  if (entete.roleAuteur !== signataire.role) throw new Error("Rôle différent du signataire approuvé");
  if (entete.installationSignataire !== signataire.installation) {
    throw new Error("Installation différente du signataire approuvé");
  }
  if (entete.appairageUuid !== signataire.appairageUuid) {
    throw new Error("Appairage différent du signataire approuvé");
  }
  if (entete.piecesUuids.length !== paquet.empreintesDescripteurs.length) {
    throw new Error("Pièces et empreintes en nombre différent");
  }

  const entreeSignature = encoderEntreeSignatureMessage(
    paquet.enteteOctets,
    paquet.iv12,
    paquet.chiffreAvecTag,
    paquet.empreintesDescripteurs,
  );
  const valide = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    cleSignaturePublique,
    copieTampon(paquet.signature64),
    copieTampon(entreeSignature),
  );
  if (!valide) throw new Error("Signature ECDSA invalide");

  const cleAes = await deriverCleMessage(cleEpoque32, entete.sel, paquet.enteteOctets);
  const clair = new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: copieTampon(paquet.iv12),
        additionalData: copieTampon(paquet.enteteOctets),
        tagLength: 128,
      },
      cleAes,
      copieTampon(paquet.chiffreAvecTag),
    ),
  );
  return { texte: decodeurUtf8.decode(clair), entete, iv12: paquet.iv12 };
}

export async function chiffrerFichierParBlocs(
  cleFichier32: Uint8Array,
  enteteMessageOctets: Uint8Array,
  pieceUuid: string,
  donnees: Uint8Array,
): Promise<{ chiffre: Uint8Array; nombreBlocs: number; ivUniques: boolean }> {
  if (donnees.length === 0) throw new Error("Fichier vide interdit");
  const nombreBlocs = Math.ceil(donnees.length / TAILLE_BLOC_FICHIER);
  const tailleSortie = donnees.length + nombreBlocs * SURCOUT_BLOC;
  const sortie = new Uint8Array(tailleSortie);
  const cleAes = await crypto.subtle.importKey("raw", copieTampon(cleFichier32), { name: "AES-GCM" }, false, [
    "encrypt",
  ]);
  const tailleTotale = BigInt(donnees.length);
  const ivsVus = new Set<string>();

  let posSortie = 0;
  for (let i = 0; i < nombreBlocs; i++) {
    const debut = i * TAILLE_BLOC_FICHIER;
    const fin = Math.min(debut + TAILLE_BLOC_FICHIER, donnees.length);
    const bloc = donnees.subarray(debut, fin);
    const iv = aleatoire(12);
    ivsVus.add(Array.from(iv).join(","));
    const aad = encoderAadBloc(enteteMessageOctets, pieceUuid, i, nombreBlocs, bloc.length, tailleTotale);
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: copieTampon(iv), additionalData: copieTampon(aad), tagLength: 128 },
        cleAes,
        copieTampon(bloc),
      ),
    );
    sortie.set(iv, posSortie);
    posSortie += 12;
    sortie.set(ct, posSortie);
    posSortie += ct.length;
  }
  return { chiffre: sortie, nombreBlocs, ivUniques: ivsVus.size === nombreBlocs };
}

export async function dechiffrerFichierParBlocs(
  cleFichier32: Uint8Array,
  enteteMessageOctets: Uint8Array,
  pieceUuid: string,
  chiffre: Uint8Array,
  tailleOriginale: number,
): Promise<Uint8Array> {
  if (tailleOriginale <= 0) throw new Error("Taille originale invalide");
  const nombreBlocs = Math.ceil(tailleOriginale / TAILLE_BLOC_FICHIER);
  const tailleAttendue = tailleOriginale + nombreBlocs * SURCOUT_BLOC;
  if (chiffre.length !== tailleAttendue) {
    throw new Error(`Taille chiffrée inattendue : ${chiffre.length} != ${tailleAttendue}`);
  }
  const sortie = new Uint8Array(tailleOriginale);
  const cleAes = await crypto.subtle.importKey("raw", copieTampon(cleFichier32), { name: "AES-GCM" }, false, [
    "decrypt",
  ]);
  const tailleTotale = BigInt(tailleOriginale);

  let posEntree = 0;
  let posSortie = 0;
  for (let i = 0; i < nombreBlocs; i++) {
    const tailleBloc = Math.min(TAILLE_BLOC_FICHIER, tailleOriginale - posSortie);
    const iv = chiffre.subarray(posEntree, posEntree + 12);
    posEntree += 12;
    const ct = chiffre.subarray(posEntree, posEntree + tailleBloc + 16);
    posEntree += tailleBloc + 16;
    const aad = encoderAadBloc(enteteMessageOctets, pieceUuid, i, nombreBlocs, tailleBloc, tailleTotale);
    const clair = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: copieTampon(iv), additionalData: copieTampon(aad), tagLength: 128 },
        cleAes,
        copieTampon(ct),
      ),
    );
    sortie.set(clair, posSortie);
    posSortie += clair.length;
  }
  return sortie;
}
