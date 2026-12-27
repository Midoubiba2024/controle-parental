// LOT 35 — Règles de la saisie en cours et des brouillons, sans page ni navigateur :
// inputGuard.ts les applique aux champs affichés, scripts/test-logic-saisie.mjs les
// essaie une par une. Aucun import à l'exécution (contrainte de ces essais).

const TEXT_TYPES = new Set(["text", "search", "email", "tel", "url", "number", "date", "time", "datetime-local", "month", "week", "password", ""]);
/** Comptés seulement dans un <form> (ailleurs : interrupteurs enregistrés d'eux-mêmes). */
const FORM_TYPES = new Set(["checkbox", "radio", "range", "color"]);
const DRAFT_TTL_MS = 2 * 60 * 60_000;
const DRAFTS_MAX = 20;
const DRAFT_LENGTH_MAX = 5_000;

/** Ce que les règles regardent d'un champ. */
export interface FieldTraits {
  /** Balise : INPUT, TEXTAREA ou SELECT. */
  tag: string;
  /** Type d'un <input> (« » pour une zone de texte ou une liste). */
  type: string;
  /** Le champ appartient à un <form>. */
  inForm: boolean;
  autocomplete: string;
  /** Clavier demandé : « numeric » pour des chiffres. */
  inputmode: string;
  /** Le champ demande à ne JAMAIS être gardé (data-no-draft) : texte promis « non gardé » au parent. */
  noDraft?: boolean;
  /** Champ d'un code (translate="no") : code de secours, d'invitation, à usage unique. */
  code: boolean;
}

/**
 * Modifier ce champ, est-ce une saisie en cours ? Un texte : toujours. Une liste, une
 * case, un bouton radio, un curseur : seulement DANS un formulaire, qu'un bouton
 * enregistre. Ailleurs, le choix agit aussitôt (l'enfant choisi dans l'en-tête…) :
 * rien n'est en cours.
 */
export function countsAsInput(f: FieldTraits): boolean {
  if (f.tag === "TEXTAREA") return true;
  if (f.tag === "SELECT") return f.inForm;
  return f.tag === "INPUT" && (TEXT_TYPES.has(f.type) || (FORM_TYPES.has(f.type) && f.inForm));
}

/**
 * Ce champ peut-il avoir un brouillon ? Du texte seulement, et JAMAIS un secret : mot de
 * passe, clé ou jeton (même affiché en clair : son type devient alors « text », pas son
 * autocomplete), code, et tout TEXTE fait de chiffres (code reçu par SMS, identifiant
 * d'opérateur). Une durée ou une quantité n'est pas concernée : elle a type="number".
 */
export function canDraft(f: FieldTraits): boolean {
  if (f.tag !== "TEXTAREA" && !(f.tag === "INPUT" && TEXT_TYPES.has(f.type))) return false;
  const digits = f.inputmode === "numeric" && f.type !== "number";
  if (f.noDraft) return false;
  return f.type !== "password" && !/password|one-time-code/.test(f.autocomplete) && !f.code && !digits;
}

/**
 * Le texte recopie ce que le champ demande lui-même (nom de l'enfant, adresse du compte) :
 * c'est la confirmation d'une suppression. Elle ne doit jamais revenir toute remplie.
 */
export function isConfirmation(value: string, placeholder: string | null): boolean {
  const same = (s: string | null) => (s ?? "").trim().toLocaleLowerCase();
  return same(value) !== "" && same(value) === same(placeholder);
}

/** Pages communes à la famille : l'enfant choisi n'y change rien. */
const FAMILY_PAGES = new Set(["family", "requests", "settings", "alerts"]);

/** Où un texte est écrit : page, famille et enfant affichés (« » hors de la console). */
export function draftScope(view: string, familyId: string | null, childId: string | null): string {
  if (!familyId) return "";
  return FAMILY_PAGES.has(view) ? `${view}/${familyId}` : `${view}/${familyId}/${childId ?? ""}`;
}

/** Identifiant fabriqué par React (useId) : il change d'un chargement à l'autre. */
const GENERATED_ID = /:r[0-9a-z]+:/i;

/**
 * Nom d'un brouillon : où il est écrit, et le premier nom stable du champ (`names`, du
 * plus sûr au moins sûr). null : champ sans nom, pas de brouillon.
 */
export function draftKey(scope: string, tag: string, names: readonly (string | null | undefined)[]): string | null {
  const name = names.map((n) => (n ?? "").trim()).find((n) => n !== "" && !GENERATED_ID.test(n));
  return name ? `${scope}|${tag}|${name}`.slice(0, 300) : null;
}

/**
 * Noms portés par UN SEUL champ de la page. Deux champs du même nom ne se distinguent
 * pas (les sept jours d'une limite…) : on ne saurait pas auquel rendre le texte.
 */
export function uniqueKeys(keys: readonly string[]): Set<string> {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const k of keys) (seen.has(k) ? twice : seen).add(k);
  return new Set([...seen].filter((k) => !twice.has(k)));
}

export interface Draft { k: string; v: string; at: number }

/** Lecture tolérante des brouillons encore valables (2 heures). */
export function parseDrafts(raw: string | null, now: number): Draft[] {
  try {
    const list = JSON.parse(raw ?? "[]") as unknown;
    if (!Array.isArray(list)) return [];
    return (list as Partial<Draft>[]).filter((d): d is Draft =>
      !!d && typeof d.k === "string" && typeof d.v === "string" && typeof d.at === "number" && now - d.at < DRAFT_TTL_MS);
  } catch { return []; }
}

/** Garde ce texte sous ce nom (remplace le précédent ; les plus anciens partent d'abord). */
export function withDraft(list: readonly Draft[], k: string, v: string, now: number): Draft[] {
  return [...withoutDraft(list, k), { k, v: v.slice(0, DRAFT_LENGTH_MAX), at: now }].slice(-DRAFTS_MAX);
}

export function withoutDraft(list: readonly Draft[], k: string): Draft[] {
  return list.filter((d) => d.k !== k);
}
