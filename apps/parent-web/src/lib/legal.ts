// LOT 15 — Textes légaux affichés dans la console (page Confidentialité) et
// versionnés pour les consentements. Le texte lui-même vit dans le catalogue
// i18n (clé `legal`) ; ce module en donne la structure et la version.
import { t } from "../i18n";

/**
 * Version en vigueur des textes. DOIT rester égale à app.legal_version()
 * (supabase/migrations/0048_l15_consentements.sql) — vérifié par test:logic.
 * À changer dès qu'un texte change sur le fond.
 */
export const LEGAL_VERSION = "2026-12-01";

export type LegalDocId = "policy" | "child6" | "child11";

/** Sections de chaque document, dans l'ordre d'affichage. */
export const LEGAL_SECTIONS: Record<LegalDocId, readonly string[]> = {
  policy: ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10"],
  child6: ["s1", "s2", "s3", "s4", "s5"],
  child11: ["s1", "s2", "s3", "s4", "s5", "s6"],
};

export interface LegalSection { title: string; blocks: LegalBlock[] }
export type LegalBlock = { kind: "p"; text: string } | { kind: "ul"; items: string[] };

/** Découpe un corps de texte : paragraphes séparés par une ligne vide, « • » = puce. */
export function parseLegalBody(body: string): LegalBlock[] {
  const blocks: LegalBlock[] = [];
  for (const chunk of body.split(/\n\s*\n/)) {
    const lines = chunk.split("\n").map((l) => l.trim()).filter(Boolean);
    let list: string[] = [];
    const flush = () => { if (list.length) { blocks.push({ kind: "ul", items: list }); list = []; } };
    for (const line of lines) {
      if (line.startsWith("•")) list.push(line.replace(/^•\s*/, ""));
      else { flush(); blocks.push({ kind: "p", text: line }); }
    }
    flush();
  }
  return blocks;
}

// Clés construites dynamiquement (legal.<doc>.<section>.title|body) : toutes sans paramètre.
const tx = t as unknown as (key: string) => string;
const key = (doc: LegalDocId, path: string) => `legal.${doc}.${path}`;

export function legalTitle(doc: LegalDocId): string {
  return tx(key(doc, "title"));
}

export function legalSections(doc: LegalDocId): LegalSection[] {
  return LEGAL_SECTIONS[doc].map((s) => ({
    title: tx(key(doc, `${s}.title`)),
    blocks: parseLegalBody(tx(key(doc, `${s}.body`))),
  }));
}

/** Texte brut d'un document (pour l'empreinte jointe à un accord). */
export function legalPlainText(doc: LegalDocId): string {
  return [legalTitle(doc), ...LEGAL_SECTIONS[doc].flatMap((s) => [tx(key(doc, `${s}.title`)), tx(key(doc, `${s}.body`))])].join("\n\n");
}

/** Empreinte SHA-256 (hexadécimal) ; null si l'API n'est pas disponible. */
export async function sha256Hex(text: string): Promise<string | null> {
  try {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch { return null; }
}

/**
 * Attestation du parent envoyée à public.child_create / child_attest : version
 * des textes + empreinte de ce qui a été affiché (politique + les deux notices).
 */
export async function parentalAttestation(): Promise<Record<string, unknown>> {
  const hash = await sha256Hex((["policy", "child6", "child11"] as const).map(legalPlainText).join("\n\n---\n\n"));
  return { parental_authority: true, child_informed: true, version: LEGAL_VERSION, ...(hash ? { text_hash: hash } : {}) };
}
