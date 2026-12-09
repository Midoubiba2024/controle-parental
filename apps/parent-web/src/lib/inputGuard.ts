// LOT 18 (#42) — « Saisie en cours ? » pour la mise à jour automatique de la console :
// jamais de rechargement qui ferait perdre un message à l'enfant, une règle en
// édition ou un réglage non enregistré.
//
// Sans toucher aux formulaires existants : un champ (texte, nombre, date, heure,
// liste, zone de texte) est « en cours » tant qu'il est affiché et que sa valeur
// diffère de celle qu'il avait quand on y est entré. La saisie n'est considérée
// TERMINÉE que si le champ revient à sa valeur de départ (message envoyé puis vidé
// par la console, abandon) ou disparaît (formulaire fermé après un envoi réussi,
// page quittée). Un simple clic, ou un envoi qui échoue et laisse le formulaire
// rempli, ne la termine PAS : mieux vaut retarder la mise à jour que perdre un texte.
//
// Par prudence, le texte en cours est aussi gardé en BROUILLON dans sessionStorage
// (cet onglet seulement, 2 h au plus, jamais un mot de passe) et remis dans le
// champ vide correspondant si la page est rechargée malgré tout (fermeture de
// l'appli par iOS, rechargement manuel).
//
// Cases à cocher, boutons radio et curseurs : comptés seulement DANS un formulaire
// (<form>, enregistré par un bouton) ; ailleurs ce sont des interrupteurs qui
// s'enregistrent d'eux-mêmes. Les écrans dont l'état échappe aux champs (codes de
// secours, centre d'une zone choisi sur la carte) posent une retenue (reloadHold).

const TEXT_TYPES = new Set(["text", "search", "email", "tel", "url", "number", "date", "time", "datetime-local", "month", "week", "password", ""]);
/** Comptés seulement dans un <form> (ailleurs : interrupteurs enregistrés d'eux-mêmes). */
const FORM_TYPES = new Set(["checkbox", "radio", "range", "color"]);
const DRAFTS_KEY = "cp.drafts";
const DRAFT_TTL_MS = 2 * 60 * 60_000;

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function asField(t: EventTarget | null): Field | null {
  if (t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return t;
  if (t instanceof HTMLInputElement && TEXT_TYPES.has(t.type)) return t;
  if (t instanceof HTMLInputElement && FORM_TYPES.has(t.type) && t.form !== null) return t;
  return null;
}

/** Valeur comparée à celle de départ (état coché pour une case ou un bouton radio). */
function current(el: Field): string {
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) return el.checked ? "1" : "0";
  return el.value;
}

/** Brouillon possible : texte seulement (jamais un mot de passe, une case, un curseur). */
function draftable(el: Field): boolean {
  return !(el instanceof HTMLInputElement) || TEXT_TYPES.has(el.type);
}

const baseline = new WeakMap<Field, string>();
const touched = new Set<Field>();
const settledListeners = new Set<() => void>();

/** Clé stable d'un champ pour son brouillon : page + nom / libellé ; null = pas de brouillon. */
function draftKey(el: Field): string | null {
  if (!draftable(el)) return null;
  if (el instanceof HTMLInputElement && el.type === "password") return null;
  const label = el.getAttribute("name") || el.id || el.getAttribute("aria-label") || el.getAttribute("placeholder")
    || (el.labels && el.labels[0]?.textContent?.trim()) || "";
  if (!label) return null;
  return `${window.location.hash}|${el.tagName}|${label}`.slice(0, 200);
}

interface Draft { k: string; v: string; at: number }

function readDrafts(): Draft[] {
  try {
    const list = JSON.parse(window.sessionStorage.getItem(DRAFTS_KEY) ?? "[]") as Draft[];
    const now = Date.now();
    return Array.isArray(list) ? list.filter((d) => d && typeof d.k === "string" && typeof d.v === "string" && now - d.at < DRAFT_TTL_MS) : [];
  } catch { return []; }
}

function writeDrafts(list: Draft[]): void {
  try {
    if (list.length) window.sessionStorage.setItem(DRAFTS_KEY, JSON.stringify(list.slice(-20)));
    else window.sessionStorage.removeItem(DRAFTS_KEY);
  } catch { /* stockage indisponible */ }
}

function saveDraft(el: Field, dirty: boolean): void {
  const k = draftKey(el);
  if (!k) return;
  const others = readDrafts().filter((d) => d.k !== k);
  writeDrafts(dirty ? [...others, { k, v: el.value.slice(0, 5_000), at: Date.now() }] : others);
}

function fieldDirty(el: Field): boolean {
  return el.isConnected && baseline.has(el) && current(el) !== baseline.get(el);
}

/** Une saisie est-elle en cours (champ modifié, encore affiché, non envoyé) ? */
export function hasDirtyInput(): boolean {
  let dirty = false;
  for (const el of [...touched]) {
    if (!el.isConnected) { touched.delete(el); continue; }
    if (fieldDirty(el)) dirty = true;
    else touched.delete(el);
  }
  return dirty;
}

/** Prévient quand une saisie vient de se terminer (pour reprendre un rechargement en attente). */
export function onInputSettled(fn: () => void): void { settledListeners.add(fn); }

function notifySettledSoon(): void {
  window.setTimeout(() => { if (!hasDirtyInput()) settledListeners.forEach((fn) => fn()); }, 0);
}

/** Remet un brouillon dans un champ vide (contrôlé par React : setter natif + événement input). */
function restoreInto(el: Field, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
    : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  baseline.set(el, current(el));
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  touched.add(el);
}

let installed = false;

/** Branche la surveillance des champs (une fois, au démarrage de la console). */
export function installInputGuard(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;

  document.addEventListener("focusin", (e) => {
    const el = asField(e.target);
    if (el && !baseline.has(el)) baseline.set(el, current(el));
  }, true);

  const onEdit = (e: Event) => {
    const el = asField(e.target);
    if (!el) return;
    // Pas de « focusin » avant (clic direct sur une case, un curseur) : l'état de
    // départ est l'inverse de l'état coché, ou inconnu (curseur) → modifié.
    if (!baseline.has(el)) {
      const box = el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio");
      baseline.set(el, box ? (current(el) === "1" ? "0" : "1") : draftable(el) ? "" : "\u0000");
    }
    touched.add(el);
    const dirty = fieldDirty(el);
    saveDraft(el, dirty);
    if (!dirty) notifySettledSoon();
  };
  document.addEventListener("input", onEdit, true);
  document.addEventListener("change", onEdit, true);

  // Champ retiré de la page (formulaire fermé) : la saisie est abandonnée.
  new MutationObserver(() => {
    if (!touched.size) return;
    let removed = false;
    for (const el of [...touched]) if (!el.isConnected) { touched.delete(el); saveDraft(el, false); removed = true; }
    if (removed) notifySettledSoon();
  }).observe(document.documentElement, { childList: true, subtree: true });

  // Brouillons laissés par un rechargement inattendu : remis dans le champ vide
  // correspondant quand il apparaît (pendant 30 s après le démarrage).
  const drafts = readDrafts();
  if (!drafts.length) return;
  const until = Date.now() + 30_000;
  const timer = window.setInterval(() => {
    const left = readDrafts();
    if (!left.length || Date.now() > until) { window.clearInterval(timer); return; }
    document.querySelectorAll("input, textarea").forEach((node) => {
      const el = asField(node);
      if (!el || el.value) return;
      const k = draftKey(el);
      const d = k ? left.find((x) => x.k === k) : undefined;
      if (d) restoreInto(el, d.v);
    });
  }, 500);
}
