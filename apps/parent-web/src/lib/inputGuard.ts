// LOT 18 (#42) — « Saisie en cours ? » pour la mise à jour automatique de la console :
// jamais de rechargement qui ferait perdre un message à l'enfant, une règle en
// édition ou un réglage non enregistré.
//
// Sans toucher aux formulaires existants : un champ est « en cours » tant qu'il est
// affiché et que sa valeur diffère de celle qu'il avait quand on y est entré. La saisie
// n'est considérée TERMINÉE que si le champ revient à sa valeur de départ (message
// envoyé puis vidé par la console, abandon), disparaît (formulaire fermé après un envoi
// réussi, page quittée), ou si la vue dit l'avoir enregistré (SAVED_EVENT). Un simple
// clic, ou un envoi qui échoue et laisse le formulaire rempli, ne la termine PAS : mieux
// vaut retarder la mise à jour que perdre un texte.
//
// Par prudence, le texte en cours est aussi gardé en BROUILLON dans sessionStorage (cet
// onglet seulement, 2 h au plus, jamais un mot de passe, une clé ni un code) et remis dans le
// champ vide correspondant si la page est rechargée malgré tout (fermeture de l'appli
// par iOS, rechargement manuel).
//
// LOT 35 — Un brouillon ne revient que LÀ où il a été écrit (même page, même enfant) et
// seulement s'il n'a PAS été envoyé : dès que le champ a retrouvé sa valeur de départ,
// son brouillon est effacé, qu'une mise à jour attende ou non. Les règles (quels champs
// comptent, quel nom porte un brouillon) sont dans inputDrafts.ts.
//
// Les écrans dont l'état échappe aux champs (codes affichés une seule fois, centre d'une
// zone choisi sur la carte) posent une retenue (reloadHold).

import { useLayoutEffect } from "react";
import {
  canDraft, countsAsInput, draftKey, draftScope, isConfirmation, parseDrafts, uniqueKeys, withDraft, withoutDraft,
  type Draft, type FieldTraits,
} from "./inputDrafts";

const DRAFTS_KEY = "cp.drafts";
/** Relecture des champs en cours : la console vide un champ envoyé sans aucun événement. */
const SWEEP_MS = 1_000;

/**
 * Une vue vient d'ENREGISTRER un champ ou un formulaire qui garde sa valeur à l'écran :
 * `element.dispatchEvent(new Event("cp:saisie-enregistree", { bubbles: true }))`.
 */
const SAVED_EVENT = "cp:saisie-enregistree";

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function traits(el: Field): FieldTraits {
  return {
    tag: el.tagName, type: el instanceof HTMLInputElement ? el.type : "", inForm: el.form !== null,
    autocomplete: el.getAttribute("autocomplete") ?? "", inputmode: el.getAttribute("inputmode") ?? "",
    code: el.getAttribute("translate") === "no", noDraft: el.hasAttribute("data-no-draft"),
  };
}

function asField(t: EventTarget | null): Field | null {
  const field = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
  return field && countsAsInput(traits(t)) ? t : null;
}

/** Valeur comparée à celle de départ (état coché pour une case ou un bouton radio). */
function current(el: Field): string {
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) return el.checked ? "1" : "0";
  return el.value;
}

/** Valeur de départ de chaque champ. */
const baseline = new WeakMap<Field, string>();
/** Champs modifiés dont la saisie n'est pas terminée. */
const touched = new Set<Field>();
/** Texte remis par la console après un rechargement, que le parent n'a pas encore retouché. */
const restored = new WeakMap<Field, { value: string; at: number }>();
const settledListeners = new Set<() => void>();
/** Dernier geste du parent (clic ou touche). */
let lastGesture = 0;
/** La console remet un texte : ce n'est pas une frappe. */
let restoring = false;

/* ------------------------------ Brouillons ---------------------------------- */

/** Page, famille et enfant affichés (useDraftScope) ; « » hors de la console. */
let scope = "";
/** Nom sous lequel le texte d'un champ est gardé (le champ a pu disparaître depuis). */
const keys = new WeakMap<Field, string>();
/** Brouillons trouvés au démarrage, à remettre quand leur champ apparaît. */
const toRestore = new Set<string>();

function loadDrafts(): Draft[] {
  try { return parseDrafts(window.sessionStorage.getItem(DRAFTS_KEY), Date.now()); } catch { return []; }
}

function storeDrafts(list: Draft[]): void {
  try {
    if (list.length) window.sessionStorage.setItem(DRAFTS_KEY, JSON.stringify(list));
    else window.sessionStorage.removeItem(DRAFTS_KEY);
  } catch { /* stockage indisponible */ }
}

/** Champs affichés qui peuvent avoir un brouillon, avec le nom de ce brouillon. */
function draftFields(): { el: Field; key: string }[] {
  const named = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].flatMap((el) => {
    if (!canDraft(traits(el))) return [];
    const key = draftKey(scope, el.tagName, [
      el.getAttribute("name"), el.id, el.getAttribute("aria-label"), el.getAttribute("placeholder"), el.labels?.[0]?.textContent,
    ]);
    return key ? [{ el, key }] : [];
  });
  const alone = uniqueKeys(named.map((f) => f.key));
  return named.filter((f) => alone.has(f.key));
}

function dropDraft(el: Field): void {
  const key = keys.get(el);
  if (!key) return;
  keys.delete(el);
  toRestore.delete(key);
  storeDrafts(withoutDraft(loadDrafts(), key));
}

function keepDraft(el: Field): void {
  const key = isConfirmation(el.value, el.getAttribute("placeholder")) ? undefined : draftFields().find((f) => f.el === el)?.key;
  if (keys.get(el) !== key) dropDraft(el);
  if (!key) return;
  keys.set(el, key);
  storeDrafts(withDraft(loadDrafts(), key, el.value, Date.now()));
}

/** Déconnexion : un texte écrit sous un compte ne revient jamais sous un autre. */
export function clearDrafts(): void {
  toRestore.clear();
  storeDrafts([]);
}

/** Page, famille et enfant affichés : le brouillon d'un message ne revient jamais chez un autre enfant. */
export function useDraftScope(view: string, familyId: string | null, childId: string | null): void {
  const next = draftScope(view, familyId, childId);
  useLayoutEffect(() => {
    scope = next;
    return () => { scope = ""; };
  }, [next]);
}

/* ------------------------------ Saisie en cours ------------------------------ */

function fieldDirty(el: Field): boolean {
  if (!el.isConnected || !baseline.has(el)) return false;
  // Texte remis, puis remplacé par la console elle-même (envoyé et vidé, valeur relue sur
  // le serveur) : le parent n'a rien en cours.
  const put = restored.get(el);
  return (!put || el.value === put.value) && current(el) !== baseline.get(el);
}

/** Saisie terminée (envoyée, enregistrée, abandonnée) : son brouillon n'a plus lieu d'être. */
function settle(el: Field): void {
  touched.delete(el);
  const put = restored.get(el);
  restored.delete(el);
  // Remis, puis retiré par la console sans aucun geste du parent (page réaffichée au
  // premier chargement des enfants) : ni envoyé ni abandonné, le texte attend son champ.
  if (put && !el.isConnected && lastGesture < put.at) return;
  dropDraft(el);
}

/** Une saisie est-elle en cours (champ modifié, encore affiché, non envoyé) ? */
export function hasDirtyInput(): boolean {
  let dirty = false;
  for (const el of [...touched]) {
    if (fieldDirty(el)) dirty = true;
    else settle(el);
  }
  return dirty;
}

/** Prévient quand une saisie vient de se terminer (pour reprendre un rechargement en attente). */
export function onInputSettled(fn: () => void): void { settledListeners.add(fn); }

function notifySettledSoon(): void {
  window.setTimeout(() => { if (!hasDirtyInput()) settledListeners.forEach((fn) => fn()); }, 0);
}

let sweeping: number | null = null;
/** Tant qu'une saisie est en cours, relit les champs : un envoi réussi les vide sans prévenir. */
function sweep(): void {
  sweeping ??= window.setInterval(() => {
    if (hasDirtyInput()) return;
    if (sweeping !== null) window.clearInterval(sweeping);
    sweeping = null;
    settledListeners.forEach((fn) => fn());
  }, SWEEP_MS);
}

/** Signale un enregistrement réussi (champ, formulaire ou bloc de champs). */
export function inputSaved(el: Element | null | undefined): void {
  el?.dispatchEvent(new Event(SAVED_EVENT, { bubbles: true }));
}

function onSaved(e: Event): void {
  const t = e.target;
  const nodes: Iterable<Element> = t instanceof HTMLFormElement ? t.elements
    : t instanceof Element ? [t, ...t.querySelectorAll("input, textarea, select")] : [];
  for (const node of nodes) {
    const el = asField(node);
    if (!el) continue;
    baseline.set(el, current(el));
    settle(el);
  }
  notifySettledSoon();
}

/* ------------------------------ Remise des brouillons ------------------------- */

/** Remet un texte dans un champ vide (contrôlé par React : setter natif + événement input). */
function restoreInto(el: Field, key: string, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  baseline.set(el, current(el));
  restoring = true;
  try {
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  } finally { restoring = false; }
  keys.set(el, key);
  restored.set(el, { value: el.value, at: performance.now() });
  touched.add(el);
  sweep();
}

function restoreDrafts(): void {
  // D'abord oublier ce qui vient d'être envoyé : sinon le texte reviendrait aussitôt.
  hasDirtyInput();
  const drafts = new Map(loadDrafts().map((d) => [d.k, d.v]));
  for (const key of [...toRestore]) if (!drafts.has(key)) toRestore.delete(key);
  if (!toRestore.size) return;
  for (const { el, key } of draftFields()) {
    const text = toRestore.has(key) ? drafts.get(key) : undefined;
    // Un ancien texte ne s'écrit jamais sous les doigts du parent : ni dans le champ où il
    // se trouve, ni dans un champ qu'il a déjà modifié.
    const busy = el === document.activeElement || touched.has(el);
    if (text && !busy && !el.value && !el.disabled) restoreInto(el, key, text);
  }
}

let restoreTimer: number | null = null;
function restoreSoon(): void {
  if (!toRestore.size) return;
  restoreTimer ??= window.setTimeout(() => { restoreTimer = null; restoreDrafts(); }, 150);
}

/* ------------------------------ Branchement ----------------------------------- */

let installed = false;

/** Branche la surveillance des champs (une fois, au démarrage de la console). */
export function installInputGuard(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;

  // Valeur de départ : ce que montre le champ quand on y entre, puis juste avant la
  // première frappe (la console a pu le remplir ou le vider entre-temps).
  const onStart = (e: Event) => {
    const el = asField(e.target);
    if (el && !touched.has(el)) baseline.set(el, current(el));
  };
  // Un champ de date est fait de plusieurs cases (jour, mois, année) : selon le navigateur, il
  // annonce une deuxième entrée APRÈS avoir pris sa nouvelle date et avant de la signaler.
  // Seule la première compte, sinon la date choisie passerait pour celle de départ.
  let entered: EventTarget | null = null;
  const onEnter = (e: Event) => {
    if (e.target === entered) return;
    entered = e.target;
    onStart(e);
  };
  document.addEventListener("focusin", onEnter, true);
  document.addEventListener("focusout", () => { entered = null; }, true);
  document.addEventListener("beforeinput", onStart, true);

  const onEdit = (e: Event) => {
    const el = restoring ? null : asField(e.target);
    if (!el) return;
    // Aucune entrée dans le champ avant (clic direct sur une case, un curseur) : l'état
    // de départ est l'inverse de l'état coché, ou inconnu (curseur, liste) → modifié.
    if (!baseline.has(el)) {
      const type = el instanceof HTMLInputElement ? el.type : el.tagName;
      const box = type === "checkbox" || type === "radio";
      baseline.set(el, box ? (current(el) === "1" ? "0" : "1") : ["range", "color", "SELECT"].includes(type) ? "\u0000" : "");
    }
    restored.delete(el);
    touched.add(el);
    if (fieldDirty(el)) { keepDraft(el); sweep(); } else { settle(el); notifySettledSoon(); }
  };
  document.addEventListener("input", onEdit, true);
  document.addEventListener("change", onEdit, true);
  document.addEventListener(SAVED_EVENT, onSaved, true);
  // Champ quitté sans rien y écrire : son ancien texte, non envoyé, peut revenir.
  document.addEventListener("focusout", restoreSoon, true);

  const onGesture = (e: Event) => { if (e.isTrusted) lastGesture = performance.now(); };
  document.addEventListener("pointerdown", onGesture, true);
  document.addEventListener("keydown", onGesture, true);

  // Champ retiré de la page (formulaire fermé) : la saisie est abandonnée.
  new MutationObserver(() => {
    if ([...touched].some((el) => !el.isConnected)) notifySettledSoon();
    restoreSoon();
  }).observe(document.documentElement, { childList: true, subtree: true });

  // Page quittée ou mise de côté (iOS peut la fermer sans prévenir) : ce qui a déjà été
  // envoyé ne doit pas revenir.
  const onLeave = () => { if (touched.size && !hasDirtyInput()) notifySettledSoon(); };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") onLeave(); });
  window.addEventListener("pagehide", onLeave);

  // Brouillons laissés par un rechargement : remis quand leur champ apparaît.
  for (const d of loadDrafts()) toRestore.add(d.k);
  restoreSoon();
}
