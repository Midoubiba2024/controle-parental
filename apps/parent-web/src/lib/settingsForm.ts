// LOT 29 — Réglages enregistrés un par un : les décisions, sans écran ni réseau
// (aucune dépendance : testé par scripts/test-logic-regles.mjs).
//
//   * un champ s'enregistre quand on le quitte, et seulement si sa valeur a changé ;
//   * un message d'échec s'affiche à l'endroit touché, dans la carte qui l'a lancé.

/* ------------------------------- Champs ---------------------------------- */

export interface FieldRules {
  type: "number" | "date";
  /** Champ vidé : `clear` = plus de valeur ; `restore` = la valeur enregistrée revient. */
  empty: "clear" | "restore";
  /** Plus grande valeur d'un nombre (la plus petite est 0 : ni durée ni compte négatifs). */
  max?: number;
}

/** Ce qu'il faut faire d'un champ que l'on quitte. */
export type FieldDecision =
  | { kind: "keep" }                     // rien n'a changé : rien à écrire
  | { kind: "restore" }                  // remettre la valeur enregistrée, sans rien écrire
  | { kind: "save"; text: string };      // enregistrer ce texte ("" = plus de valeur)

/** Texte tel qu'il sera enregistré, ou null s'il n'est pas lisible. */
function normalize(text: string, rules: FieldRules): string | null {
  const clean = text.trim();
  // Une année en cours de frappe (« 0002 », « 20267 ») est déjà une date pour le navigateur.
  if (rules.type === "date") return /^2\d{3}-\d{2}-\d{2}$/.test(clean) ? clean : null;
  const n = Number(clean);
  if (clean === "" || !Number.isFinite(n)) return null;
  return String(Math.min(rules.max ?? Infinity, Math.max(0, Math.trunc(n))));
}

/**
 * @param illegible saisie que le navigateur ne sait pas lire (validity.badInput) : son texte
 *                  est alors VIDE, et l'enregistrer effacerait le réglage.
 * @param saved     valeur enregistrée, ou en train de l'être ("" = aucune).
 */
export function decideField(text: string, illegible: boolean, saved: string, rules: FieldRules): FieldDecision {
  if (illegible) return { kind: "restore" };
  if (text.trim() === "") {
    if (saved === "") return { kind: "keep" };
    return rules.empty === "clear" ? { kind: "save", text: "" } : { kind: "restore" };
  }
  const clean = normalize(text, rules);
  if (clean == null) return { kind: "restore" };
  if (clean !== saved) return { kind: "save", text: clean };
  return text === saved ? { kind: "keep" } : { kind: "restore" };
}

/** Contrat C8 : prévient la garde de saisie que la valeur du champ est enregistrée. */
export const INPUT_SAVED_EVENT = "cp:saisie-enregistree";

/** La valeur COURANTE du champ (ou du formulaire) est enregistrée : elle n'est plus une saisie en cours. */
export function settleInput(el: Pick<EventTarget, "dispatchEvent"> | null): void {
  el?.dispatchEvent(new Event(INPUT_SAVED_EVENT, { bubbles: true }));
}

/* -------------------------- Messages des cartes -------------------------- */

/** Un geste du parent qui enregistre quelque chose. */
export interface Gesture {
  /** Endroit où s'affichera son message : « carte:endroit » (« time:weekday »). */
  spot: string;
  /** Réglage touché (nom du champ, de la case, de la liste ou du bouton). */
  control: string;
  /** Champ de saisie : en cas d'échec, il garde le texte tapé, que le serveur n'a pas. */
  field: boolean;
  /** Rang du geste. Gestes et messages partagent le même compteur. */
  start: number;
}

export interface CardNote extends Gesture {
  message: string;
  /** failed = pas enregistré ; unread = enregistré, mais la page n'a pas pu être relue. */
  kind: "failed" | "unread";
  /** Rang auquel le message est apparu. */
  shown: number;
}

const cardOf = (spot: string) => spot.split(":")[0];

/**
 * Messages après l'ÉCRITURE d'un geste (les écritures se suivent, une à la fois).
 * Les messages déjà lus de la même carte s'en vont maintenant, pas au début du geste :
 * rien ne bouge entre l'appui et le relâchement du doigt.
 *
 * @param resets le geste a remis tous les champs de sa carte sur le serveur (préréglage).
 */
export function afterWrite(
  notes: readonly CardNote[], gesture: Gesture, error: string | null, shown: number, resets = false,
): CardNote[] {
  const kept = notes.filter((n) => {
    if (n.control === gesture.control) return false;            // le dernier geste sur ce réglage décide
    if (cardOf(n.spot) !== cardOf(gesture.spot)) return true;
    if (n.shown > gesture.start) return true;                   // apparu depuis : personne ne l'a encore lu
    return n.field && n.kind === "failed" && !(resets && error == null);
  });
  return error == null ? kept : [...kept, { ...gesture, message: error, kind: "failed", shown }];
}

/** Messages après la RELECTURE qui suit un geste ; `error` = phrase à afficher si elle a échoué. */
export function afterRead(notes: readonly CardNote[], gesture: Gesture, error: string | null, shown: number): CardNote[] {
  if (error == null) return notes.filter((n) => n.kind !== "unread");
  if (notes.some((n) => n.control === gesture.control)) return [...notes];
  return [...notes, { ...gesture, message: error, kind: "unread", shown }];
}

/** Le champ montre de nouveau la valeur enregistrée (ou n'est plus affiché) : plus rien à en dire. */
export function forgetField(notes: readonly CardNote[], control: string): CardNote[] {
  return notes.filter((n) => !(n.field && n.kind === "failed" && n.control === control));
}

/** Phrases à afficher à un endroit (une seule fois chacune). */
export function notesAt(notes: readonly CardNote[], spot: string): string[] {
  return [...new Set(notes.filter((n) => n.spot === spot).map((n) => n.message))];
}

/** Le dernier enregistrement de ce réglage a-t-il échoué ? */
export function hasFailed(notes: readonly CardNote[], control: string): boolean {
  return notes.some((n) => n.control === control && n.kind === "failed");
}
