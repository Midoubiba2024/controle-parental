// Banc exécuté dans un vrai navigateur (Chromium / WebKit via Playwright) :
// - Phase 1 : créer clés P-256 non exportables, stocker dans IndexedDB, sceller des enveloppes témoins (A et B)
// - Rechargement complet de la page (page.reload())
// - Phase 2 : relire depuis IndexedDB, prouver non-exportabilité, ouvrir les enveloppes témoins (A et B),
//   vérifier les vecteurs croisés et les refus, mesurer texte et vidéo de 20 Mio
// - Phase 3 : simuler l'éviction IndexedDB (Safari 7 jours) et vérifier sa détection

import {
  encoderInfoEnveloppe,
  hexVersOctets,
  octetsVersHex,
  type ContexteEnveloppe,
  type EnteteMessage,
} from "./format-binaire.ts";
import { ouvrirEnveloppeA, scellerEnveloppeA } from "./hpke-solution-a.ts";
import { exporterClePubliqueP256, ouvrirEnveloppeB, scellerEnveloppeB } from "./hpke-solution-b.ts";
import {
  aleatoire,
  chiffrerFichierParBlocs,
  chiffrerMessage,
  dechiffrerEtVerifierMessage,
  dechiffrerFichierParBlocs,
  importerClePubliqueSignature,
  sha256,
  TAILLE_VIDEO_20_MIO,
} from "./messagerie-preuve.ts";
import {
  creerEtEnregistrerCles,
  relireCles,
  verifierNonExportabilite,
  verifierPersistanceNavigateur,
} from "./stockage-idb.ts";

const ID_INSTALLATION = "inst-parent-web-durand-1";
const FAMILLE_UUID = "11111111-2222-4333-8444-555555555555";
const ENFANT_UUID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const EMPREINTE_REGISTRE = hexVersOctets("a1".repeat(32));

function egalOctets(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

async function doitRefuser(nom: string, fn: () => Promise<unknown>): Promise<{ nom: string; refuse: boolean; erreur: string }> {
  try {
    await fn();
    return { nom, refuse: false, erreur: "AUCUNE ERREUR (échec attendu)" };
  } catch (e) {
    return { nom, refuse: true, erreur: e instanceof Error ? e.message : String(e) };
  }
}

async function phase1CreerEtSceller() {
  const persistance = await verifierPersistanceNavigateur();
  const enr = await creerEtEnregistrerCles(ID_INSTALLATION);
  const nonExpEcdh = await verifierNonExportabilite(enr.ecdh.privateKey);
  const nonExpEcdsa = await verifierNonExportabilite(enr.ecdsa.privateKey);
  const pkEcdh65 = await exporterClePubliqueP256(enr.ecdh.publicKey);
  const empreinteCle = await sha256(pkEcdh65);

  const ctxEnveloppe: ContexteEnveloppe = {
    familleUuid: FAMILLE_UUID,
    enfantUuid: ENFANT_UUID,
    epoque: 1,
    empreinteRegistre: EMPREINTE_REGISTRE,
    emetteurId: "parent-maman-durand",
    destinataireId: "parent-papa-durand",
    roleDestinataire: "parent",
    empreinteCleDestinataire: empreinteCle,
  };
  const info = encoderInfoEnveloppe(ctxEnveloppe);
  const cleEpoque = aleatoire(32);

  // Sceller la même clé d'époque avec Solution A et Solution B vers la clé non exportable enregistrée
  const envA = await scellerEnveloppeA(pkEcdh65, info, cleEpoque);
  const envB = await scellerEnveloppeB(pkEcdh65, info, cleEpoque);

  const temoin = {
    idInstallation: ID_INSTALLATION,
    empreinteEcdhHex: enr.empreinteEcdhHex,
    empreinteEcdsaHex: enr.empreinteEcdsaHex,
    cleEpoqueHex: octetsVersHex(cleEpoque),
    infoHex: octetsVersHex(info),
    envA: { encHex: octetsVersHex(envA.enc), chiffreHex: octetsVersHex(envA.chiffre) },
    envB: { encHex: octetsVersHex(envB.enc), chiffreHex: octetsVersHex(envB.chiffre) },
  };
  sessionStorage.setItem("temoin_phase1", JSON.stringify(temoin));

  return {
    isSecureContext: window.isSecureContext,
    persistance,
    nonExpEcdh,
    nonExpEcdsa,
    empreinteEcdhHex: enr.empreinteEcdhHex,
    empreinteEcdsaHex: enr.empreinteEcdsaHex,
  };
}

async function phase2RelireVerifierEtMesurer(vecteursCroises: any) {
  const brut = sessionStorage.getItem("temoin_phase1");
  if (!brut) throw new Error("Témoin phase 1 absent");
  const temoin = JSON.parse(brut);

  const enr = await relireCles(ID_INSTALLATION);
  if (!enr) throw new Error("Clés absentes d'IndexedDB après rechargement");

  const nonExpEcdhApres = await verifierNonExportabilite(enr.ecdh.privateKey);
  const nonExpEcdsaApres = await verifierNonExportabilite(enr.ecdsa.privateKey);
  const pkEcdhApres = await exporterClePubliqueP256(enr.ecdh.publicKey);
  const empreinteApresHex = octetsVersHex(await sha256(pkEcdhApres));
  const memeCle = empreinteApresHex === temoin.empreinteEcdhHex;

  const cleEpoqueAttendue = hexVersOctets(temoin.cleEpoqueHex);
  const info = hexVersOctets(temoin.infoHex);

  // Ouvrir après rechargement : A ouvre A, A ouvre B, B ouvre A, B ouvre B (croisement interne avec clé non exportable)
  const ouvAA = await ouvrirEnveloppeA(enr.ecdh, hexVersOctets(temoin.envA.encHex), info, hexVersOctets(temoin.envA.chiffreHex));
  const ouvAB = await ouvrirEnveloppeA(enr.ecdh, hexVersOctets(temoin.envB.encHex), info, hexVersOctets(temoin.envB.chiffreHex));
  const ouvBA = await ouvrirEnveloppeB(enr.ecdh, hexVersOctets(temoin.envA.encHex), info, hexVersOctets(temoin.envA.chiffreHex));
  const ouvBB = await ouvrirEnveloppeB(enr.ecdh, hexVersOctets(temoin.envB.encHex), info, hexVersOctets(temoin.envB.chiffreHex));

  const ouvertureApresRechargement = {
    A_ouvre_A: egalOctets(ouvAA, cleEpoqueAttendue),
    A_ouvre_B: egalOctets(ouvAB, cleEpoqueAttendue),
    B_ouvre_A: egalOctets(ouvBA, cleEpoqueAttendue),
    B_ouvre_B: egalOctets(ouvBB, cleEpoqueAttendue),
  };

  // Vérifier les vecteurs croisés figés (web->android et android->web) dans le navigateur
  const verifCroises: Record<string, boolean> = {};
  for (const nom of ["web_vers_android", "android_vers_web"] as const) {
    const v = vecteursCroises[nom];
    if (!v) continue;
    const pkR65 = hexVersOctets(v.destinataire_ecdh.pk_hex);
    const skR32 = hexVersOctets(v.destinataire_ecdh.sk_hex);
    const pairR = await importerPaireEcdhDepuisBrut(pkR65, skR32);
    const infoV = hexVersOctets(v.enveloppe.info_hex);
    const encV = hexVersOctets(v.enveloppe.enc_hex);
    const ctV = hexVersOctets(v.enveloppe.chiffre_hex);
    const cleEpoqueV = hexVersOctets(v.cle_epoque_hex);

    const kA = await ouvrirEnveloppeA(pairR, encV, infoV, ctV);
    const kB = await ouvrirEnveloppeB(pairR, encV, infoV, ctV);
    const pkSig = await importerClePubliqueSignature(hexVersOctets(v.auteur_ecdsa.pk_hex));
    const msg = await dechiffrerEtVerifierMessage(kB, pkSig, hexVersOctets(v.message.paquet_hex), {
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
    });
    verifCroises[`${nom}_hpke_A`] = egalOctets(kA, cleEpoqueV);
    verifCroises[`${nom}_hpke_B`] = egalOctets(kB, cleEpoqueV);
    verifCroises[`${nom}_message`] = msg.texte === v.message.texte_clair;
  }

  // Cas de refus : 1 octet modifié, mauvais destinataire, mauvais contexte
  const encModifie = hexVersOctets(temoin.envB.encHex);
  encModifie[encModifie.length - 1] ^= 0x01;
  const ctModifie = hexVersOctets(temoin.envB.chiffreHex);
  ctModifie[0] ^= 0x80;
  const mauvaisInfo = info.slice();
  mauvaisInfo[mauvaisInfo.length - 1] ^= 0x01;
  const autrePaire = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);

  const refus = await Promise.all([
    doitRefuser("B: 1 octet modifié dans chiffre", () =>
      ouvrirEnveloppeB(enr.ecdh, hexVersOctets(temoin.envB.encHex), info, ctModifie),
    ),
    doitRefuser("A: 1 octet modifié dans chiffre", () =>
      ouvrirEnveloppeA(enr.ecdh, hexVersOctets(temoin.envA.encHex), info, ctModifie),
    ),
    doitRefuser("B: 1 octet modifié dans enc", () =>
      ouvrirEnveloppeB(enr.ecdh, encModifie, info, hexVersOctets(temoin.envB.chiffreHex)),
    ),
    doitRefuser("B: mauvais destinataire", () =>
      ouvrirEnveloppeB(autrePaire, hexVersOctets(temoin.envB.encHex), info, hexVersOctets(temoin.envB.chiffreHex)),
    ),
    doitRefuser("A: mauvais destinataire", () =>
      ouvrirEnveloppeA(autrePaire, hexVersOctets(temoin.envA.encHex), info, hexVersOctets(temoin.envA.chiffreHex)),
    ),
    doitRefuser("B: mauvais contexte info", () =>
      ouvrirEnveloppeB(enr.ecdh, hexVersOctets(temoin.envB.encHex), mauvaisInfo, hexVersOctets(temoin.envB.chiffreHex)),
    ),
    doitRefuser("A: mauvais contexte info", () =>
      ouvrirEnveloppeA(enr.ecdh, hexVersOctets(temoin.envA.encHex), mauvaisInfo, hexVersOctets(temoin.envA.chiffreHex)),
    ),
  ]);

  // Mesures de temps : message texte (moyenne sur 20 itérations après 3 chauffes) + vidéo 20 Mio (80 blocs de 256 Kio)
  const enteteBase: Omit<EnteteMessage, "sel"> = {
    familleUuid: FAMILLE_UUID,
    enfantUuid: ENFANT_UUID,
    epoque: 1,
    empreinteRegistre: EMPREINTE_REGISTRE,
    roleAuteur: "parent",
    auteurId: "parent-maman-durand",
    installationSignataire: ID_INSTALLATION,
    appairageUuid: null,
    messageUuid: "12345678-1234-4123-8123-123456789abc",
    reponseAUuid: null,
    piecesUuids: [],
    referenceAffichageUuid: null,
  };
  const texteTest = "Bonjour Léa ! N'oublie pas ton goûter à 16h30 et tes devoirs de français 🍎";
  const contexteAttendu = {
    familleUuid: FAMILLE_UUID,
    enfantUuid: ENFANT_UUID,
    epoque: 1,
    empreinteRegistre: EMPREINTE_REGISTRE,
    signataire: {
      auteurId: "parent-maman-durand",
      role: "parent" as const,
      installation: ID_INSTALLATION,
      appairageUuid: null,
    },
  };

  // Chauffe
  for (let i = 0; i < 3; i++) {
    const eA = await scellerEnveloppeA(pkEcdhApres, info, cleEpoqueAttendue);
    await ouvrirEnveloppeA(enr.ecdh, eA.enc, info, eA.chiffre);
    const eB = await scellerEnveloppeB(pkEcdhApres, info, cleEpoqueAttendue);
    await ouvrirEnveloppeB(enr.ecdh, eB.enc, info, eB.chiffre);
    const m = await chiffrerMessage(cleEpoqueAttendue, enr.ecdsa.privateKey, enteteBase, texteTest);
    await dechiffrerEtVerifierMessage(cleEpoqueAttendue, enr.ecdsa.publicKey, m.paquetOctets, contexteAttendu);
  }

  const N_ITER = 20;
  const tA0 = performance.now();
  for (let i = 0; i < N_ITER; i++) {
    const e = await scellerEnveloppeA(pkEcdhApres, info, cleEpoqueAttendue);
    await ouvrirEnveloppeA(enr.ecdh, e.enc, info, e.chiffre);
  }
  const hpkeA_ms = (performance.now() - tA0) / N_ITER;

  const tB0 = performance.now();
  for (let i = 0; i < N_ITER; i++) {
    const e = await scellerEnveloppeB(pkEcdhApres, info, cleEpoqueAttendue);
    await ouvrirEnveloppeB(enr.ecdh, e.enc, info, e.chiffre);
  }
  const hpkeB_ms = (performance.now() - tB0) / N_ITER;

  const tMsgChiffre0 = performance.now();
  let dernierPaquet: { paquetOctets: Uint8Array; iv12: Uint8Array; enteteOctets: Uint8Array } | null = null;
  const ivsMessages = new Set<string>();
  for (let i = 0; i < N_ITER; i++) {
    dernierPaquet = await chiffrerMessage(cleEpoqueAttendue, enr.ecdsa.privateKey, enteteBase, texteTest);
    ivsMessages.add(octetsVersHex(dernierPaquet.iv12));
  }
  const texteChiffreMs = (performance.now() - tMsgChiffre0) / N_ITER;

  const tMsgDechiffre0 = performance.now();
  for (let i = 0; i < N_ITER; i++) {
    await dechiffrerEtVerifierMessage(cleEpoqueAttendue, enr.ecdsa.publicKey, dernierPaquet!.paquetOctets, contexteAttendu);
  }
  const texteDechiffreMs = (performance.now() - tMsgDechiffre0) / N_ITER;

  // Test vidéo fictive de 20 Mio (20 971 520 octets = 80 blocs de 256 Kio, IV aléatoire 96 bits par bloc)
  const video20Mio = new Uint8Array(TAILLE_VIDEO_20_MIO);
  for (let i = 0; i < video20Mio.length; i += 4096) video20Mio[i] = (i >>> 12) & 0xff;
  const cleFichier = aleatoire(32);
  const pieceUuid = "99999999-8888-4777-8666-555555555555";

  const tVidChiffre0 = performance.now();
  const resVid = await chiffrerFichierParBlocs(cleFichier, dernierPaquet!.enteteOctets, pieceUuid, video20Mio);
  const videoChiffreMs = performance.now() - tVidChiffre0;

  const tVidDechiffre0 = performance.now();
  const videoOuverte = await dechiffrerFichierParBlocs(
    cleFichier,
    dernierPaquet!.enteteOctets,
    pieceUuid,
    resVid.chiffre,
    video20Mio.length,
  );
  const videoDechiffreMs = performance.now() - tVidDechiffre0;

  // Vérification d'intégrité de la vidéo déchiffrée + refus sur 1 octet modifié
  const videoIntegre =
    videoOuverte.length === video20Mio.length &&
    videoOuverte[0] === video20Mio[0] &&
    videoOuverte[video20Mio.length - 1] === video20Mio[video20Mio.length - 1] &&
    videoOuverte[10_000_000] === video20Mio[10_000_000];
  const vidModifiee = resVid.chiffre.slice();
  vidModifiee[262144 + 50] ^= 0x01;
  const videoRefusModif = await doitRefuser("Vidéo 20 Mio : 1 octet modifié dans bloc 1", () =>
    dechiffrerFichierParBlocs(cleFichier, dernierPaquet!.enteteOctets, pieceUuid, vidModifiee, video20Mio.length),
  );

  // Vérifier les refus sur le paquet message
  const msgOctetModifie = dernierPaquet!.paquetOctets.slice();
  msgOctetModifie[msgOctetModifie.length - 10] ^= 0x01;
  const refusMessage = await Promise.all([
    doitRefuser("Message : 1 octet modifié", () =>
      dechiffrerEtVerifierMessage(cleEpoqueAttendue, enr.ecdsa.publicKey, msgOctetModifie, contexteAttendu),
    ),
    doitRefuser("Message : mauvais enfant", () =>
      dechiffrerEtVerifierMessage(cleEpoqueAttendue, enr.ecdsa.publicKey, dernierPaquet!.paquetOctets, {
        ...contexteAttendu,
        enfantUuid: "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      }),
    ),
    doitRefuser("Message : mauvaise époque", () =>
      dechiffrerEtVerifierMessage(cleEpoqueAttendue, enr.ecdsa.publicKey, dernierPaquet!.paquetOctets, {
        ...contexteAttendu,
        epoque: 2,
      }),
    ),
  ]);

  return {
    memeCle,
    nonExpEcdhApres,
    nonExpEcdsaApres,
    ouvertureApresRechargement,
    verifCroises,
    refus: [...refus, ...refusMessage, videoRefusModif],
    ivMessagesUniques: ivsMessages.size === N_ITER,
    mesures: {
      hpkeA_aller_retour_ms: Number(hpkeA_ms.toFixed(2)),
      hpkeB_aller_retour_ms: Number(hpkeB_ms.toFixed(2)),
      texte_chiffre_ms: Number(texteChiffreMs.toFixed(2)),
      texte_dechiffre_ms: Number(texteDechiffreMs.toFixed(2)),
      video20Mio_taille_chiffree: resVid.chiffre.length,
      video20Mio_blocs: resVid.nombreBlocs,
      video20Mio_iv_uniques: resVid.ivUniques,
      video20Mio_integre: videoIntegre,
      video20Mio_chiffre_ms: Number(videoChiffreMs.toFixed(1)),
      video20Mio_dechiffre_ms: Number(videoDechiffreMs.toFixed(1)),
    },
  };
}

async function phase3SimulerEvictionSafari() {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase("preuve-chiffrement-idb");
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error("Suppression IDB impossible"));
  });
  const apresSuppression = await relireCles(ID_INSTALLATION);
  return { evictionDetectee: apresSuppression === null };
}

function octetsVersBase64Url(b: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function importerPaireEcdhDepuisBrut(pk65: Uint8Array, sk32: Uint8Array): Promise<CryptoKeyPair> {
  const x = octetsVersBase64Url(pk65.slice(1, 33));
  const y = octetsVersBase64Url(pk65.slice(33, 65));
  const d = octetsVersBase64Url(sk32);
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x, y, d },
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
  const publicKey = await crypto.subtle.importKey(
    "raw",
    pk65.buffer.slice(pk65.byteOffset, pk65.byteOffset + pk65.byteLength) as ArrayBuffer,
    { name: "ECDH", namedCurve: "P-256" },
    true,
    [],
  );
  return { privateKey, publicKey };
}

(window as any).__PREUVE__ = {
  phase1CreerEtSceller,
  phase2RelireVerifierEtMesurer,
  phase3SimulerEvictionSafari,
};
