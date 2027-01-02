// LOT 15 — Textes légaux affichés dans la console (page Confidentialité) et
// versionnés pour les consentements. Le texte lui-même vit dans le catalogue
// i18n (clé `legal`) ; ce module en donne la structure et la version.
import { t } from "../i18n";

/**
 * Version en vigueur des textes. DOIT rester égale à app.legal_version() — la
 * dernière migration qui la définit (LOT 38 : 0098) — vérifié par test:logic.
 * À changer dès qu'un texte change sur le fond.
 * 2026-12-11 (LOT 26) : SMS par l'opérateur du parent (Free) et WhatsApp gratuit par
 * CallMeBot (service non officiel, possiblement hors UE).
 * 2026-12-12 (LOT 28) : alertes SOS par Telegram (Bot API officielle, hors UE).
 * 2026-12-26 (LOT 38) : détail des appels, seulement avec l'accord de l'enfant.
 * 2026-12-29 (Lot B2) : numéro entier chiffré côté serveur avec un nouvel accord ;
 * 27/12/2026, SANS montée de version (décision du parent) : une ligne d'information dit que les
 * adresses proposées pour placer une zone viennent du service public des adresses. Rien n'est
 * recueilli de plus sur l'enfant ; aucune nouvelle confirmation n'est demandée.
 * 27/12/2026, SANS montée de version non plus (même précédent) : une ligne d'information dit que
 * l'invitation d'un adulte peut partir par le service d'envoi d'e-mails du compte (migration 0110).
 * Rien n'est recueilli ni transmis de plus sur l'enfant.
 * 2026-12-29 (Lot B) : réveil silencieux du téléphone par Web Push (aucune donnée dans le réveil),
 * numéros entiers des appels chiffrés avec nouvel accord de l'enfant (supprimés aussitôt à l'arrêt),
 * pièces jointes dans la messagerie interne (sélecteurs système uniquement, 30 jours, 700 Mo/famille),
 * adresse exacte à la demande (IGN Géoplateforme) et positions 90 j par défaut, alerte 60 min réseaux
 * sociaux / vidéo (sans blocage, hors messageries), messages 90 j et nettoyage automatique par semaine
 * au-delà de 80 % d'occupation.
 */
// AP-3 — Photo de profil facultative, sans changement des seuils spécialisés.
export const LEGAL_VERSION = "2027-01-02";

/**
 * LOT 26 — Version de BASE (= app.legal_base_version()) : une attestation sur cette
 * version ou une plus récente garde tout ce qui existait (appairage, SOS, notification,
 * SMS Free / service payant). Au-dessus, chaque fonction nouvelle a SA version minimale :
 * CallMeBot, Telegram, puis le détail des appels (app.legal_calls_version(), LOT 38).
 */
export const LEGAL_BASE_VERSION = "2026-12-09";

/** LOT 28 — Version minimale pour CallMeBot (= app.legal_callmebot_version()) : inchangée. */
export const LEGAL_CALLMEBOT_VERSION = "2026-12-11";

/** LOT 38 — Version minimale pour Telegram (= app.legal_telegram_version()) : inchangée, elle aussi. */
export const LEGAL_TELEGRAM_VERSION = "2026-12-12";

/** Numéro entier : seuil de l’accord de chaque téléphone (app.legal_full_calls_version, 0114). */
export const LEGAL_FULL_CALLS_VERSION = "2026-12-29";

/** Version attestée encore valable pour les fonctions de base (même règle que app.legal_version_ok). */
export function legalVersionOk(v: string | null | undefined): boolean {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= LEGAL_BASE_VERSION && v <= LEGAL_VERSION;
}

/**
 * LOT 21 — Version des NOTICES ENFANT (legal.child6 / legal.child11), propre à elles :
 * l'application enfant les embarque (res/values/notices_enfant.xml) et redemande l'avis
 * de l'enfant (child_record_assent) quand elle monte. Jamais antérieure à LEGAL_VERSION
 * (test:logic). Monter LEGAL_VERSION ne la change pas d'office ; changer le fond d'une
 * notice enfant impose de la monter (NoticeEnfantVersionTest, app enfant).
 * 2026-12-09 : ce qu'une action du parent laisse deviner pendant un appel (sonnerie,
 * verrouillage) est dit à l'enfant.
 * 2026-12-10 : l'écart d'heure signalé au parent (device_status.clock_shift_minutes) est dit
 * à l'enfant (relecture du LOT 21, constats 2 et 14).
 * 2026-12-11 (LOT 26) : l'alerte peut aussi passer par l'opérateur du téléphone des
 * parents (SMS) ou par un service WhatsApp non officiel, qui ne reçoit que le prénom et l'heure.
 * 2026-12-12 (LOT 28) : l'alerte peut aussi passer par Telegram (prénom, heure, lien).
 * 2026-12-26 (LOT 38) : l'enfant décide seul de partager ou non le détail de ses appels ;
 * les secours et les numéros d'aide ne sont jamais montrés.
 * 2026-12-29 (Lot B2) : numéro entier chiffré avec nouvel accord et effacé dès l'arrêt.
 * 2026-12-29 (Lot B) : numéros entiers des appels avec nouvel accord (effacés dès l'arrêt),
 * pièces jointes choisies par l'enfant dans la messagerie interne (30 j), alerte 60 min réseaux
 * sociaux / vidéo sans blocage, réveil silencieux sans donnée, conservation des messages à 90 j.
 */
export const CHILD_NOTICE_VERSION = "2027-01-02";

/** Version d'un document légal (les notices enfant ont la leur). */
export function legalVersionOf(doc: LegalDocId): string {
  return doc === "policy" ? LEGAL_VERSION : CHILD_NOTICE_VERSION;
}

export type LegalDocId = "policy" | "child6" | "child11";

/** Sections de chaque document, dans l'ordre d'affichage. */
export const LEGAL_SECTIONS: Record<LegalDocId, readonly string[]> = {
  policy: ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10"],
  child6: ["s1", "s2", "s3", "s4", "s5"],
  child11: ["s1", "s2", "s3", "s4", "s5", "s6"],
};

import { parseLegalBody, type LegalBlock } from "./legalParse";
export type { LegalBlock } from "./legalParse";
export { parseLegalBody } from "./legalParse";

export interface LegalSection { title: string; blocks: LegalBlock[] }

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
 * `version` reste LEGAL_VERSION : le serveur range parental_authority ET child_informed
 * sous cette seule version, et exige depuis le LOT 20 qu'elle égale app.legal_version()
 * (0074, has_parental_attestation). Dater child_informed de CHILD_NOTICE_VERSION demande
 * une migration (point ouvert du LOT 21) ; d'ici là, l'empreinte couvre le texte exact des
 * notices affichées, et l'écran montre les deux dates.
 */
export async function parentalAttestation(): Promise<Record<string, unknown>> {
  const hash = await sha256Hex((["policy", "child6", "child11"] as const).map(legalPlainText).join("\n\n---\n\n"));
  return { parental_authority: true, child_informed: true, version: LEGAL_VERSION, ...(hash ? { text_hash: hash } : {}) };
}
