// LOT 35 — Famille et enfant affichés, gardés d'un rechargement à l'autre de CET onglet
// (sessionStorage : effacés à sa fermeture et à la déconnexion). Sans cette mémoire, la
// console qui se met à jour toute seule revenait au premier enfant : le parent pouvait
// lire ou régler le mauvais enfant sans s'en apercevoir.
//
// La mémoire n'est JAMAIS un état de départ : elle n'est appliquée qu'après la lecture
// des listes, à une famille et un enfant qui y figurent encore. Sinon la console lirait,
// et inscrirait au journal, un enfant que le parent ne peut plus voir.
//
// La partie pure est essayée par scripts/test-logic-saisie.mjs (aucun import).

const KEY = "cp.selection";
const ALL_KEY = "cp.overviewAll";

export interface Selection { family: string; child: string | null }

/** Lecture tolérante ; null si rien n'est gardé ou si c'est illisible. */
export function parseSelection(raw: string | null): Selection | null {
  try {
    const o = JSON.parse(raw ?? "null") as Partial<Selection> | null;
    if (!o || typeof o.family !== "string" || !o.family) return null;
    return { family: o.family, child: typeof o.child === "string" && o.child ? o.child : null };
  } catch { return null; }
}

/**
 * Ce qu'il faut garder quand la famille ou l'enfant affiché change. Enfant pas encore
 * connu (liste en cours de lecture) : celui qu'on gardait reste valable pour la même famille.
 */
export function nextSelection(before: Selection | null, family: string | null, child: string | null): Selection | null {
  if (!family) return before;
  return { family, child: child ?? (before?.family === family ? before.child : null) };
}

/**
 * Élément à afficher parmi ceux que le parent peut voir : celui qui est déjà demandé
 * (choisi, ou désigné par une notification ou un lien de SOS), sinon celui gardé avant le
 * rechargement, sinon le premier. null : liste vide.
 */
export function pickId(asked: string | null, remembered: string | null | undefined, list: readonly { id: string }[]): string | null {
  const visible = (id: string | null | undefined) => !!id && list.some((x) => x.id === id);
  if (visible(asked)) return asked;
  return visible(remembered) ? remembered ?? null : list[0]?.id ?? null;
}

/* ------------------------------ Navigateur ----------------------------------- */

export function readSelection(): Selection | null {
  try { return parseSelection(window.sessionStorage.getItem(KEY)); } catch { return null; }
}

/** Enfant gardé pour CETTE famille (null : aucun, ou gardé pour une autre). */
export function rememberedChild(family: string): string | null {
  const s = readSelection();
  return s?.family === family ? s.child : null;
}

export function rememberSelection(family: string | null, child: string | null): void {
  const next = nextSelection(readSelection(), family, child);
  if (!next) return;
  try { window.sessionStorage.setItem(KEY, JSON.stringify(next)); } catch { /* stockage indisponible */ }
}

/** Mode « Tous » sur l'accueil mémorisé dans l'onglet (vrai par défaut). */
export function readOverviewAll(): boolean {
  try { return window.sessionStorage.getItem(ALL_KEY) !== "0"; } catch { return true; }
}

export function rememberOverviewAll(all: boolean): void {
  try { window.sessionStorage.setItem(ALL_KEY, all ? "1" : "0"); } catch { /* stockage indisponible */ }
}

/** Déconnexion : le compte suivant repart de sa première famille. */
export function clearSelection(): void {
  try {
    window.sessionStorage.removeItem(KEY);
    window.sessionStorage.removeItem(ALL_KEY);
  } catch { /* stockage indisponible */ }
}
