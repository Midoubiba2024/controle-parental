// Format binaire canonique unique (docs/32 § 4), identique octet par octet entre Web et Android.
// Remplace CBOR déterministe + COSE_Sign1 par un encodage à champs ordonnés et longueurs big-endian.

export const PREFIXE_FORMAT = new Uint8Array([0x43, 0x50, 0x31]); // "CP1"
export const VERSION_FORMAT = 1;
export const SUITE_CRYPTO_V1 = 1; // DHKEM(P-256, HKDF-SHA256) + HKDF-SHA256 + AES-256-GCM + ES256

export const DOMAINE_MESSAGE = 0x01;
export const DOMAINE_DESCRIPTEUR = 0x02;
export const DOMAINE_BLOC = 0x03;
export const DOMAINE_ENVELOPPE = 0x04;
export const DOMAINE_REGISTRE = 0x05;
export const DOMAINE_LIAISON = 0x06;
export const DOMAINE_SIGNATURE_MESSAGE = 0x11;
export const DOMAINE_PAQUET_MESSAGE = 0x21;

const encodeurUtf8 = new TextEncoder();
// ignoreBOM : sans lui, une marque invisible en tête disparaîtrait ici, mais pas sur Android.
const decodeurUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export class EcrivainBinaire {
  private morceaux: Uint8Array[] = [];
  private longueur = 0;

  u8(v: number): this {
    if (!Number.isInteger(v) || v < 0 || v > 0xff) throw new RangeError(`u8 hors bornes : ${v}`);
    this.ajouter(new Uint8Array([v]));
    return this;
  }

  u16(v: number): this {
    if (!Number.isInteger(v) || v < 0 || v > 0xffff) throw new RangeError(`u16 hors bornes : ${v}`);
    this.ajouter(new Uint8Array([(v >>> 8) & 0xff, v & 0xff]));
    return this;
  }

  u32(v: number): this {
    if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new RangeError(`u32 hors bornes : ${v}`);
    this.ajouter(new Uint8Array([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]));
    return this;
  }

  u64(v: bigint): this {
    if (v < 0n || v > 0xffffffffffffffffn) throw new RangeError(`u64 hors bornes : ${v}`);
    const b = new Uint8Array(8);
    let courant = v;
    for (let i = 7; i >= 0; i--) {
      b[i] = Number(courant & 0xffn);
      courant >>= 8n;
    }
    this.ajouter(b);
    return this;
  }

  octetsFixes(donnees: Uint8Array, tailleAttendue: number): this {
    if (donnees.length !== tailleAttendue) {
      throw new RangeError(`Longueur fixe invalide : ${donnees.length} au lieu de ${tailleAttendue}`);
    }
    this.ajouter(donnees);
    return this;
  }

  octets(donnees: Uint8Array): this {
    this.u32(donnees.length);
    this.ajouter(donnees);
    return this;
  }

  texte(chaine: string): this {
    return this.octets(encodeurUtf8.encode(chaine));
  }

  optionnel<T>(valeur: T | null | undefined, ecrire: (w: EcrivainBinaire, v: T) => void): this {
    if (valeur === null || valeur === undefined) {
      this.u8(0);
    } else {
      this.u8(1);
      ecrire(this, valeur);
    }
    return this;
  }

  liste<T>(elements: readonly T[], ecrire: (w: EcrivainBinaire, v: T) => void): this {
    this.u16(elements.length);
    for (const el of elements) ecrire(this, el);
    return this;
  }

  terminer(): Uint8Array {
    const out = new Uint8Array(this.longueur);
    let pos = 0;
    for (const m of this.morceaux) {
      out.set(m, pos);
      pos += m.length;
    }
    return out;
  }

  private ajouter(b: Uint8Array): void {
    this.morceaux.push(b);
    this.longueur += b.length;
  }
}

export class LecteurBinaire {
  private pos = 0;

  constructor(private readonly buf: Uint8Array) {}

  u8(): number {
    this.exiger(1);
    return this.buf[this.pos++];
  }

  u16(): number {
    this.exiger(2);
    const v = (this.buf[this.pos] << 8) | this.buf[this.pos + 1];
    this.pos += 2;
    return v;
  }

  u32(): number {
    this.exiger(4);
    const v =
      ((this.buf[this.pos] << 24) >>> 0) |
      (this.buf[this.pos + 1] << 16) |
      (this.buf[this.pos + 2] << 8) |
      this.buf[this.pos + 3];
    this.pos += 4;
    return v >>> 0;
  }

  u64(): bigint {
    this.exiger(8);
    let v = 0n;
    for (let i = 0; i < 8; i++) {
      v = (v << 8n) | BigInt(this.buf[this.pos + i]);
    }
    this.pos += 8;
    return v;
  }

  octetsFixes(taille: number): Uint8Array {
    this.exiger(taille);
    const out = this.buf.slice(this.pos, this.pos + taille);
    this.pos += taille;
    return out;
  }

  octets(): Uint8Array {
    const taille = this.u32();
    return this.octetsFixes(taille);
  }

  texte(): string {
    return decodeurUtf8.decode(this.octets());
  }

  optionnel<T>(lire: (r: LecteurBinaire) => T): T | null {
    const drapeau = this.u8();
    if (drapeau === 0) return null;
    if (drapeau === 1) return lire(this);
    throw new Error(`Drapeau optionnel invalide : ${drapeau}`);
  }

  liste<T>(lire: (r: LecteurBinaire) => T): T[] {
    const n = this.u16();
    const resultat: T[] = [];
    for (let i = 0; i < n; i++) resultat.push(lire(this));
    return resultat;
  }

  verifierFin(): void {
    if (this.pos !== this.buf.length) {
      throw new Error(`Octets excédentaires en fin de flux : ${this.buf.length - this.pos}`);
    }
  }

  private exiger(n: number): void {
    if (n < 0 || this.pos + n > this.buf.length) {
      throw new Error(`Flux tronqué (position ${this.pos}, besoin ${n}, taille ${this.buf.length})`);
    }
  }
}

export function uuidVersOctets(uuid: string): Uint8Array {
  const propre = uuid.replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(propre)) throw new Error(`UUID invalide : ${uuid}`);
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = parseInt(propre.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function octetsVersUuid(b: Uint8Array): string {
  if (b.length !== 16) throw new Error(`Longueur UUID invalide : ${b.length}`);
  const h = octetsVersHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function octetsVersHex(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, "0");
  return s;
}

export function hexVersOctets(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new Error(`Hexadécimal invalide (longueur ${hex.length})`);
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function egaliteConstante(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function ecrireEnteteFormat(w: EcrivainBinaire, domaine: number, version = VERSION_FORMAT): void {
  w.octetsFixes(PREFIXE_FORMAT, 3).u8(domaine).u8(version);
}

function verifierEnteteFormat(r: LecteurBinaire, domaineAttendu: number): number {
  const pref = r.octetsFixes(3);
  if (!egaliteConstante(pref, PREFIXE_FORMAT)) throw new Error("Préfixe de format invalide");
  const dom = r.u8();
  if (dom !== domaineAttendu) throw new Error(`Domaine invalide : ${dom} != ${domaineAttendu}`);
  const ver = r.u8();
  if (ver !== VERSION_FORMAT) throw new Error(`Version non prise en charge : ${ver}`);
  return ver;
}

export interface ContexteEnveloppe {
  familleUuid: string;
  enfantUuid: string;
  epoque: number;
  empreinteRegistre: Uint8Array; // 32 octets
  emetteurId: string;
  destinataireId: string;
  roleDestinataire: "parent" | "enfant";
  empreinteCleDestinataire: Uint8Array; // 32 octets (SHA-256 de pkR 65 octets)
}

export function encoderInfoEnveloppe(ctx: ContexteEnveloppe): Uint8Array {
  const w = new EcrivainBinaire();
  ecrireEnteteFormat(w, DOMAINE_ENVELOPPE);
  w.u8(SUITE_CRYPTO_V1)
    .octetsFixes(uuidVersOctets(ctx.familleUuid), 16)
    .octetsFixes(uuidVersOctets(ctx.enfantUuid), 16)
    .u32(ctx.epoque)
    .octetsFixes(ctx.empreinteRegistre, 32)
    .texte(ctx.emetteurId)
    .texte(ctx.destinataireId)
    .texte(ctx.roleDestinataire)
    .octetsFixes(ctx.empreinteCleDestinataire, 32);
  return w.terminer();
}

export interface EnteteMessage {
  familleUuid: string;
  enfantUuid: string;
  epoque: number;
  empreinteRegistre: Uint8Array; // 32 octets
  roleAuteur: "parent" | "enfant";
  auteurId: string;
  installationSignataire: string;
  appairageUuid: string | null;
  messageUuid: string;
  reponseAUuid: string | null;
  piecesUuids: string[];
  referenceAffichageUuid: string | null;
  sel: Uint8Array; // 32 octets
}

export function encoderEnteteMessage(e: EnteteMessage): Uint8Array {
  const w = new EcrivainBinaire();
  ecrireEnteteFormat(w, DOMAINE_MESSAGE);
  w.u8(SUITE_CRYPTO_V1)
    .octetsFixes(uuidVersOctets(e.familleUuid), 16)
    .octetsFixes(uuidVersOctets(e.enfantUuid), 16)
    .u32(e.epoque)
    .octetsFixes(e.empreinteRegistre, 32)
    .texte(e.roleAuteur)
    .texte(e.auteurId)
    .texte(e.installationSignataire)
    .optionnel(e.appairageUuid, (bw, v) => bw.octetsFixes(uuidVersOctets(v), 16))
    .octetsFixes(uuidVersOctets(e.messageUuid), 16)
    .optionnel(e.reponseAUuid, (bw, v) => bw.octetsFixes(uuidVersOctets(v), 16))
    .liste(e.piecesUuids, (bw, v) => bw.octetsFixes(uuidVersOctets(v), 16))
    .optionnel(e.referenceAffichageUuid, (bw, v) => bw.octetsFixes(uuidVersOctets(v), 16))
    .octetsFixes(e.sel, 32);
  return w.terminer();
}

export function decoderEnteteMessage(octets: Uint8Array): EnteteMessage {
  const r = new LecteurBinaire(octets);
  verifierEnteteFormat(r, DOMAINE_MESSAGE);
  const suite = r.u8();
  if (suite !== SUITE_CRYPTO_V1) throw new Error(`Suite crypto inconnue : ${suite}`);
  const familleUuid = octetsVersUuid(r.octetsFixes(16));
  const enfantUuid = octetsVersUuid(r.octetsFixes(16));
  const epoque = r.u32();
  const empreinteRegistre = r.octetsFixes(32);
  const roleBrut = r.texte();
  if (roleBrut !== "parent" && roleBrut !== "enfant") throw new Error(`Rôle invalide : ${roleBrut}`);
  const auteurId = r.texte();
  const installationSignataire = r.texte();
  const appairageUuid = r.optionnel((br) => octetsVersUuid(br.octetsFixes(16)));
  const messageUuid = octetsVersUuid(r.octetsFixes(16));
  const reponseAUuid = r.optionnel((br) => octetsVersUuid(br.octetsFixes(16)));
  const piecesUuids = r.liste((br) => octetsVersUuid(br.octetsFixes(16)));
  const referenceAffichageUuid = r.optionnel((br) => octetsVersUuid(br.octetsFixes(16)));
  const sel = r.octetsFixes(32);
  r.verifierFin();
  return {
    familleUuid,
    enfantUuid,
    epoque,
    empreinteRegistre,
    roleAuteur: roleBrut,
    auteurId,
    installationSignataire,
    appairageUuid,
    messageUuid,
    reponseAUuid,
    piecesUuids,
    referenceAffichageUuid,
    sel,
  };
}

export function encoderEntreeSignatureMessage(
  enteteOctets: Uint8Array,
  iv12: Uint8Array,
  chiffreAvecTag: Uint8Array,
  empreintesDescripteurs: readonly Uint8Array[],
): Uint8Array {
  const w = new EcrivainBinaire();
  ecrireEnteteFormat(w, DOMAINE_SIGNATURE_MESSAGE);
  w.octets(enteteOctets)
    .octetsFixes(iv12, 12)
    .octets(chiffreAvecTag)
    .liste(empreintesDescripteurs, (bw, h) => bw.octetsFixes(h, 32));
  return w.terminer();
}

export interface PaquetMessage {
  enteteOctets: Uint8Array;
  iv12: Uint8Array;
  chiffreAvecTag: Uint8Array;
  empreintesDescripteurs: Uint8Array[];
  signature64: Uint8Array;
}

export function encoderPaquetMessage(p: PaquetMessage): Uint8Array {
  const w = new EcrivainBinaire();
  ecrireEnteteFormat(w, DOMAINE_PAQUET_MESSAGE);
  w.octets(p.enteteOctets)
    .octetsFixes(p.iv12, 12)
    .octets(p.chiffreAvecTag)
    .liste(p.empreintesDescripteurs, (bw, h) => bw.octetsFixes(h, 32))
    .octetsFixes(p.signature64, 64);
  return w.terminer();
}

export function decoderPaquetMessage(octets: Uint8Array): PaquetMessage {
  const r = new LecteurBinaire(octets);
  verifierEnteteFormat(r, DOMAINE_PAQUET_MESSAGE);
  const enteteOctets = r.octets();
  const iv12 = r.octetsFixes(12);
  const chiffreAvecTag = r.octets();
  const empreintesDescripteurs = r.liste((br) => br.octetsFixes(32));
  const signature64 = r.octetsFixes(64);
  r.verifierFin();
  return { enteteOctets, iv12, chiffreAvecTag, empreintesDescripteurs, signature64 };
}

export function encoderAadBloc(
  enteteMessageOctets: Uint8Array,
  pieceUuid: string,
  indiceBloc: number,
  totalBlocs: number,
  tailleUtileBloc: number,
  tailleTotaleFichier: bigint,
): Uint8Array {
  const w = new EcrivainBinaire();
  ecrireEnteteFormat(w, DOMAINE_BLOC);
  w.octets(enteteMessageOctets)
    .octetsFixes(uuidVersOctets(pieceUuid), 16)
    .u32(indiceBloc)
    .u32(totalBlocs)
    .u32(tailleUtileBloc)
    .u64(tailleTotaleFichier);
  return w.terminer();
}
