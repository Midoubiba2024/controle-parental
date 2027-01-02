// Solution B : fine couche RFC 9180 (HPKE mode Base) écrite uniquement au-dessus de WebCrypto
// (ECDH P-256, HMAC-SHA256, AES-256-GCM). Zéro dépendance cryptographique externe.
// Accepte directement une CryptoKey privée non extractible (extractable: false).

const ENCODEUR = new TextEncoder();
const LABEL_VERSION = ENCODEUR.encode("HPKE-v1");
const SUITE_ID_KEM = new Uint8Array([0x4b, 0x45, 0x4d, 0x00, 0x10]); // "KEM" || 0x0010 (DHKEM P-256)
const SUITE_ID_HPKE_AES256 = new Uint8Array([
  0x48, 0x50, 0x4b, 0x45, 0x00, 0x10, 0x00, 0x01, 0x00, 0x02,
]); // "HPKE" || 0x0010 || 0x0001 || 0x0002

const N_SECRET = 32;
const N_K = 32; // AES-256-GCM
const N_N = 12; // Nonce 96 bits
const N_H = 32; // SHA-256
const MODE_BASE = 0x00;
const ZEROS_32 = new Uint8Array(32);
const VIDE = new Uint8Array(0);

function concat(...parties: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parties) total += p.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parties) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

function i2osp2(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0 || n > 0xffff) throw new RangeError(`i2osp2 : ${n}`);
  return new Uint8Array([(n >>> 8) & 0xff, n & 0xff]);
}

function copieTampon(u: Uint8Array): ArrayBuffer {
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
}

async function hmacSha256(cle: Uint8Array, donnees: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey(
    "raw",
    copieTampon(cle.length > 0 ? cle : ZEROS_32),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", k, copieTampon(donnees));
  return new Uint8Array(sig);
}

export async function hkdfExtract(sel: Uint8Array, ikm: Uint8Array): Promise<Uint8Array> {
  return hmacSha256(sel.length > 0 ? sel : ZEROS_32, ikm);
}

export async function hkdfExpand(prk: Uint8Array, info: Uint8Array, longueur: number): Promise<Uint8Array> {
  if (longueur < 0 || longueur > 255 * N_H) throw new RangeError(`Longueur HKDF invalide : ${longueur}`);
  if (longueur === 0) return VIDE;
  const n = Math.ceil(longueur / N_H);
  const out = new Uint8Array(n * N_H);
  let precedent: Uint8Array = VIDE;
  for (let i = 1; i <= n; i++) {
    precedent = await hmacSha256(prk, concat(precedent, info, new Uint8Array([i])));
    out.set(precedent, (i - 1) * N_H);
  }
  return out.slice(0, longueur);
}

export async function labeledExtract(
  sel: Uint8Array,
  etiquette: string,
  ikm: Uint8Array,
  suiteId: Uint8Array,
): Promise<Uint8Array> {
  const labeledIkm = concat(LABEL_VERSION, suiteId, ENCODEUR.encode(etiquette), ikm);
  return hkdfExtract(sel, labeledIkm);
}

export async function labeledExpand(
  prk: Uint8Array,
  etiquette: string,
  info: Uint8Array,
  longueur: number,
  suiteId: Uint8Array,
): Promise<Uint8Array> {
  const labeledInfo = concat(i2osp2(longueur), LABEL_VERSION, suiteId, ENCODEUR.encode(etiquette), info);
  return hkdfExpand(prk, labeledInfo, longueur);
}

async function extractAndExpand(dh: Uint8Array, kemContext: Uint8Array): Promise<Uint8Array> {
  const eaePrk = await labeledExtract(VIDE, "eae_prk", dh, SUITE_ID_KEM);
  return labeledExpand(eaePrk, "shared_secret", kemContext, N_SECRET, SUITE_ID_KEM);
}

export async function importerClePubliqueP256(pkBrute65: Uint8Array): Promise<CryptoKey> {
  if (pkBrute65.length !== 65 || pkBrute65[0] !== 0x04) {
    throw new Error(`Clé publique P-256 non compressée attendue (65 octets, 0x04), reçu ${pkBrute65.length}`);
  }
  return crypto.subtle.importKey(
    "raw",
    copieTampon(pkBrute65),
    { name: "ECDH", namedCurve: "P-256" },
    true,
    [],
  );
}

export async function exporterClePubliqueP256(clePublique: CryptoKey): Promise<Uint8Array> {
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", clePublique));
  if (raw.length !== 65 || raw[0] !== 0x04) throw new Error("Export P-256 inattendu");
  return raw;
}

async function ecdhP256(clePrivee: CryptoKey, clePubliquePaire: CryptoKey): Promise<Uint8Array> {
  const bits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: clePubliquePaire },
    clePrivee,
    256,
  );
  const dh = new Uint8Array(bits);
  if (dh.length !== 32) throw new Error(`Secret ECDH P-256 invalide : ${dh.length}`);
  return dh;
}

function calculerNonce(baseNonce: Uint8Array, seq: number): Uint8Array {
  if (!Number.isSafeInteger(seq) || seq < 0) throw new RangeError(`Numéro de séquence invalide : ${seq}`);
  const nonce = baseNonce.slice();
  let s = BigInt(seq);
  for (let i = N_N - 1; i >= 0 && s > 0n; i--) {
    nonce[i] ^= Number(s & 0xffn);
    s >>= 8n;
  }
  return nonce;
}

export interface EtatHoraireHpke {
  readonly keyScheduleContext: Uint8Array;
  readonly secret: Uint8Array;
  readonly key: Uint8Array;
  readonly baseNonce: Uint8Array;
  readonly exporterSecret: Uint8Array;
}

export class ContexteHpkeB {
  private seq = 0;

  constructor(
    private readonly cleAes: CryptoKey,
    public readonly etat: EtatHoraireHpke,
  ) {}

  async sceller(aad: Uint8Array, clair: Uint8Array, seqForce?: number): Promise<Uint8Array> {
    const numero = seqForce !== undefined ? seqForce : this.seq++;
    const nonce = calculerNonce(this.etat.baseNonce, numero);
    const ct = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: copieTampon(nonce), additionalData: copieTampon(aad), tagLength: 128 },
      this.cleAes,
      copieTampon(clair),
    );
    return new Uint8Array(ct);
  }

  async ouvrir(aad: Uint8Array, chiffre: Uint8Array, seqForce?: number): Promise<Uint8Array> {
    const numero = seqForce !== undefined ? seqForce : this.seq++;
    const nonce = calculerNonce(this.etat.baseNonce, numero);
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: copieTampon(nonce), additionalData: copieTampon(aad), tagLength: 128 },
      this.cleAes,
      copieTampon(chiffre),
    );
    return new Uint8Array(pt);
  }

  async exporterSecret(contexte: Uint8Array, longueur: number): Promise<Uint8Array> {
    return labeledExpand(this.etat.exporterSecret, "sec", contexte, longueur, SUITE_ID_HPKE_AES256);
  }
}

export async function keyScheduleBaseB(
  sharedSecret: Uint8Array,
  info: Uint8Array,
): Promise<ContexteHpkeB> {
  const pskIdHash = await labeledExtract(VIDE, "psk_id_hash", VIDE, SUITE_ID_HPKE_AES256);
  const infoHash = await labeledExtract(VIDE, "info_hash", info, SUITE_ID_HPKE_AES256);
  const keyScheduleContext = concat(new Uint8Array([MODE_BASE]), pskIdHash, infoHash);
  const secret = await labeledExtract(sharedSecret, "secret", VIDE, SUITE_ID_HPKE_AES256);
  const key = await labeledExpand(secret, "key", keyScheduleContext, N_K, SUITE_ID_HPKE_AES256);
  const baseNonce = await labeledExpand(secret, "base_nonce", keyScheduleContext, N_N, SUITE_ID_HPKE_AES256);
  const exporterSecret = await labeledExpand(secret, "exp", keyScheduleContext, N_H, SUITE_ID_HPKE_AES256);
  const cleAes = await crypto.subtle.importKey("raw", copieTampon(key), { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
  return new ContexteHpkeB(cleAes, { keyScheduleContext, secret, key, baseNonce, exporterSecret });
}

export async function genererPaireEcdhNonExportable(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
}

export async function setupBaseSB(
  pkDestinataire65: Uint8Array,
  info: Uint8Array,
  paireEphemere?: CryptoKeyPair,
): Promise<{ enc: Uint8Array; sharedSecret: Uint8Array; contexte: ContexteHpkeB }> {
  const pkR = await importerClePubliqueP256(pkDestinataire65);
  const ephemere = paireEphemere ?? (await genererPaireEcdhNonExportable());
  const enc = await exporterClePubliqueP256(ephemere.publicKey);
  const dh = await ecdhP256(ephemere.privateKey, pkR);
  const sharedSecret = await extractAndExpand(dh, concat(enc, pkDestinataire65));
  const contexte = await keyScheduleBaseB(sharedSecret, info);
  return { enc, sharedSecret, contexte };
}

export async function setupBaseRB(
  enc: Uint8Array,
  destinataire: CryptoKeyPair,
  info: Uint8Array,
): Promise<{ sharedSecret: Uint8Array; contexte: ContexteHpkeB }> {
  const pkE = await importerClePubliqueP256(enc);
  const pkRm = await exporterClePubliqueP256(destinataire.publicKey);
  const dh = await ecdhP256(destinataire.privateKey, pkE);
  const sharedSecret = await extractAndExpand(dh, concat(enc, pkRm));
  const contexte = await keyScheduleBaseB(sharedSecret, info);
  return { sharedSecret, contexte };
}

export async function scellerEnveloppeB(
  pkDestinataire65: Uint8Array,
  info: Uint8Array,
  clair: Uint8Array,
  aad: Uint8Array = VIDE,
): Promise<{ enc: Uint8Array; chiffre: Uint8Array }> {
  const { enc, contexte } = await setupBaseSB(pkDestinataire65, info);
  const chiffre = await contexte.sceller(aad, clair);
  return { enc, chiffre };
}

export async function ouvrirEnveloppeB(
  destinataire: CryptoKeyPair,
  enc: Uint8Array,
  info: Uint8Array,
  chiffre: Uint8Array,
  aad: Uint8Array = VIDE,
): Promise<Uint8Array> {
  const { contexte } = await setupBaseRB(enc, destinataire, info);
  return contexte.ouvrir(aad, chiffre);
}
