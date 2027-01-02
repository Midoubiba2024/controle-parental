// Stockage IndexedDB des paires P-256 non exportables (WebCrypto) + détection d'éviction Safari
// et contrôle de navigator.storage.persist() (docs/32 § 2).

import { exporterClePubliqueP256, genererPaireEcdhNonExportable } from "./hpke-solution-b.ts";
import { exporterClePubliqueSignature, genererPaireSignatureNonExportable, sha256 } from "./messagerie-preuve.ts";
import { octetsVersHex } from "./format-binaire.ts";

const NOM_BASE = "preuve-chiffrement-idb";
const NOM_MAGASIN = "installations";

export interface EnregistrementClesWeb {
  idInstallation: string;
  ecdh: CryptoKeyPair;
  ecdsa: CryptoKeyPair;
  empreinteEcdhHex: string;
  empreinteEcdsaHex: string;
  creeLe: string;
}

function ouvrirBase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(NOM_BASE, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(NOM_MAGASIN)) {
        db.createObjectStore(NOM_MAGASIN, { keyPath: "idInstallation" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Ouverture IndexedDB impossible"));
  });
}

export async function verifierNonExportabilite(clePrivee: CryptoKey): Promise<{
  drapeauExtractableFaux: boolean;
  exportRefuse: boolean;
  erreurExport: string;
}> {
  const drapeauExtractableFaux = clePrivee.extractable === false;
  let exportRefuse = false;
  let erreurExport = "";
  try {
    await crypto.subtle.exportKey("pkcs8", clePrivee);
  } catch (e) {
    exportRefuse = true;
    erreurExport = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
  return { drapeauExtractableFaux, exportRefuse, erreurExport };
}

export async function creerEtEnregistrerCles(idInstallation: string): Promise<EnregistrementClesWeb> {
  const ecdh = await genererPaireEcdhNonExportable();
  const ecdsa = await genererPaireSignatureNonExportable();
  const pkEcdh = await exporterClePubliqueP256(ecdh.publicKey);
  const pkEcdsa = await exporterClePubliqueSignature(ecdsa.publicKey);
  const enr: EnregistrementClesWeb = {
    idInstallation,
    ecdh,
    ecdsa,
    empreinteEcdhHex: octetsVersHex(await sha256(pkEcdh)),
    empreinteEcdsaHex: octetsVersHex(await sha256(pkEcdsa)),
    creeLe: new Date().toISOString(),
  };

  const db = await ouvrirBase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(NOM_MAGASIN, "readwrite");
      tx.objectStore(NOM_MAGASIN).put(enr);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Écriture IndexedDB impossible"));
      // Disque plein : le navigateur peut annuler sans « error ». Sans cette ligne, l'attente serait sans fin.
      tx.onabort = () => reject(tx.error ?? new Error("Écriture IndexedDB annulée"));
    });
  } finally {
    db.close();
  }
  return enr;
}

export async function relireCles(idInstallation: string): Promise<EnregistrementClesWeb | null> {
  const db = await ouvrirBase();
  try {
    return await new Promise<EnregistrementClesWeb | null>((resolve, reject) => {
      const tx = db.transaction(NOM_MAGASIN, "readonly");
      const req = tx.objectStore(NOM_MAGASIN).get(idInstallation);
      req.onsuccess = () => resolve((req.result as EnregistrementClesWeb | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("Lecture IndexedDB impossible"));
    });
  } finally {
    db.close();
  }
}

export async function verifierPersistanceNavigateur(): Promise<{
  apiDisponible: boolean;
  persisteAvant: boolean | null;
  persisteApres: boolean | null;
}> {
  if (typeof navigator === "undefined" || !navigator.storage) {
    return { apiDisponible: false, persisteAvant: null, persisteApres: null };
  }
  const persisteAvant =
    typeof navigator.storage.persisted === "function" ? await navigator.storage.persisted() : null;
  const persisteApres =
    typeof navigator.storage.persist === "function" ? await navigator.storage.persist() : persisteAvant;
  return { apiDisponible: true, persisteAvant, persisteApres };
}
