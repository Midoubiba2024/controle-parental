// Solution A : bibliothèque HPKE maintenue (@hpke/core) configurée en
// DHKEM(P-256, HKDF-SHA256) / HKDF-SHA256 / AES-256-GCM (RFC 9180 mode Base).

import { Aes256Gcm, CipherSuite, DhkemP256HkdfSha256, HkdfSha256 } from "@hpke/core";

export function creerSuiteHpkeA(): CipherSuite {
  return new CipherSuite({
    kem: new DhkemP256HkdfSha256(),
    kdf: new HkdfSha256(),
    aead: new Aes256Gcm(),
  });
}

function copieTampon(u: Uint8Array): ArrayBuffer {
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
}

export async function scellerEnveloppeA(
  pkDestinataire65: Uint8Array,
  info: Uint8Array,
  clair: Uint8Array,
  aad?: Uint8Array,
): Promise<{ enc: Uint8Array; chiffre: Uint8Array }> {
  const suite = creerSuiteHpkeA();
  const recipientPublicKey = await suite.kem.deserializePublicKey(copieTampon(pkDestinataire65));
  const expediteur = await suite.createSenderContext({
    recipientPublicKey,
    info: copieTampon(info),
  });
  const ct = await expediteur.seal(
    copieTampon(clair),
    aad && aad.length > 0 ? copieTampon(aad) : undefined,
  );
  return {
    enc: new Uint8Array(expediteur.enc),
    chiffre: new Uint8Array(ct),
  };
}

export async function ouvrirEnveloppeA(
  destinataire: CryptoKeyPair,
  enc: Uint8Array,
  info: Uint8Array,
  chiffre: Uint8Array,
  aad?: Uint8Array,
): Promise<Uint8Array> {
  const suite = creerSuiteHpkeA();
  const recepteur = await suite.createRecipientContext({
    recipientKey: destinataire,
    enc: copieTampon(enc),
    info: copieTampon(info),
  });
  const pt = await recepteur.open(
    copieTampon(chiffre),
    aad && aad.length > 0 ? copieTampon(aad) : undefined,
  );
  return new Uint8Array(pt);
}
