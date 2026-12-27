/* =============================================================================
   Émojis dans les messages du parent à l'enfant — module PUR (aucun import), essayé par
   scripts/test-logic-emojis.mjs.

   Un émoji tient souvent en plusieurs « caractères » : « 👍🏽 » en compte quatre, une
   famille « 👨‍👩‍👧 » huit, un drapeau quatre. Couper au milieu donne un autre dessin ou
   un carré vide. Ici, un texte ne se coupe et ne se complète qu'ENTRE deux graphèmes (ce
   que l'œil voit comme un seul signe).

   La longueur, elle, se compte comme partout ailleurs dans l'application parent et dans
   l'application enfant : `length`, en unités UTF-16. C'est le compte le plus sévère :
     - le serveur compte en caractères Unicode (char_length), jamais plus que `length` :
       un texte dans la limite ici est toujours accepté ;
     - l'application enfant recoupe à 500 unités ce qu'elle reçoit d'une commande
       (CommandPolicy.messageOf) : un texte dans la limite ici n'y est jamais recoupé.
   ============================================================================= */

interface Segmenteur { segment(text: string): Iterable<{ segment: string }> }
type FabriqueDeSegmenteur = new (locales?: string, options?: { granularity: "grapheme" }) => Segmenteur;

let segmenteur: Segmenteur | null | undefined;

/** Le découpage du navigateur (Intl.Segmenter), ou null s'il n'en a pas. */
function duNavigateur(): Segmenteur | null {
  if (segmenteur === undefined) {
    const Fabrique = typeof Intl === "object" ? (Intl as { Segmenter?: FabriqueDeSegmenteur }).Segmenter : undefined;
    try { segmenteur = Fabrique ? new Fabrique(undefined, { granularity: "grapheme" }) : null; } catch { segmenteur = null; }
  }
  return segmenteur;
}

const LIANT = "\u200D";
/** Ce qui s'accroche au signe d'avant : accents, variantes de dessin, teintes de peau, étiquettes. */
const SUITE = /^[\p{M}\uFE0E\uFE0F\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]$/u;
const REGIONAL = /^[\u{1F1E6}-\u{1F1FF}]$/u;

/**
 * Découpage de secours, pour un navigateur sans Intl.Segmenter : moins fin que la norme,
 * mais il ne sépare jamais un drapeau, une teinte de peau, ni les membres d'un émoji composé.
 */
export function* graphemesDeSecours(text: string): Generator<string> {
  const points = Array.from(text);   // par caractère Unicode : une paire UTF-16 reste entière
  let i = 0;
  while (i < points.length) {
    let g = points[i++];
    if (g === "\r" && points[i] === "\n") g += points[i++];
    else if (REGIONAL.test(g) && i < points.length && REGIONAL.test(points[i])) g += points[i++];
    else {
      for (;;) {
        while (i < points.length && SUITE.test(points[i])) g += points[i++];
        if (points[i] !== LIANT) break;
        g += points[i++];
        if (i < points.length) g += points[i++];   // ce qui suit le liant fait partie du même dessin
      }
    }
    yield g;
  }
}

/** Les graphèmes d'un texte, un par un (on peut s'arrêter avant la fin). */
export function* graphemes(text: string): Generator<string> {
  const decoupe = duNavigateur();
  if (!decoupe) { yield* graphemesDeSecours(text); return; }
  for (const { segment } of decoupe.segment(text)) yield segment;
}

/** Le plus long début de `text`, en graphèmes entiers, qui tient dans `max` unités. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  let kept = 0;
  for (const g of graphemes(text)) {
    if (kept + g.length > max) break;
    kept += g.length;
  }
  return text.slice(0, kept);
}

/** Les `count` premiers graphèmes d'un texte (libellé court : jamais un demi-émoji). */
export function firstGraphemes(text: string, count: number): string {
  let kept = 0, n = 0;
  for (const g of graphemes(text)) {
    if (n++ >= count) break;
    kept += g.length;
  }
  return text.slice(0, kept);
}

/** Position entre deux graphèmes, à `at` ou juste après (un curseur n'est jamais dans un émoji). */
function boundary(text: string, at: number): number {
  const wanted = Math.max(0, Math.min(at, text.length));
  let end = 0;
  for (const g of graphemes(text)) {
    if (end >= wanted) break;
    end += g.length;
  }
  return end;
}

export interface Edited { text: string; caret: number }

/**
 * Ajoute `piece` à la place de la sélection [start, end]. Rend le texte et la place du
 * curseur, juste après l'ajout ; null si le texte dépasserait `max` : rien n'est ajouté à
 * moitié.
 */
export function insertAt(text: string, start: number, end: number, piece: string, max: number): Edited | null {
  const from = boundary(text, Math.min(start, end));
  const to = Math.max(from, boundary(text, Math.max(start, end)));
  const next = text.slice(0, from) + piece + text.slice(to);
  return next.length > max ? null : { text: next, caret: from + piece.length };
}

/**
 * Après une frappe ou un collage : ramène le texte à `max` unités en retirant la FIN de ce
 * qui vient d'arriver (juste avant le curseur), par graphèmes entiers. Ce qui était déjà
 * écrit après le curseur reste. Dans la limite : rien ne change.
 */
export function fitTyped(text: string, caret: number, max: number): Edited {
  const at = Math.max(0, Math.min(caret, text.length));
  if (text.length <= max) return { text, caret: at };
  const after = text.slice(at);
  if (after.length >= max) {
    const cut = cutText(text, max);
    return { text: cut, caret: cut.length };
  }
  const before = cutText(text.slice(0, at), max - after.length);
  return { text: before + after, caret: before.length };
}

/**
 * Panneau d'émojis, flèches haut et bas : dans la rangée d'à côté (`dir` 1 : dessous,
 * -1 : dessus), la case la plus proche de la colonne de la case `i`. -1 : pas de rangée.
 * Les cases viennent de l'écran (plusieurs groupes, largeur variable) : rien n'est supposé
 * du nombre de colonnes.
 */
export function rowNeighbour(boxes: readonly { top: number; left: number }[], i: number, dir: 1 | -1): number {
  const from = boxes[i];
  if (!from) return -1;
  const gap = (n: number) => (boxes[n].top - from.top) * dir;
  let best = -1;
  for (let n = 0; n < boxes.length; n++) {
    if (gap(n) <= 1) continue;   // même rangée, ou de l'autre côté
    if (best < 0 || gap(n) < gap(best) - 1) best = n;
    else if (gap(n) <= gap(best) + 1 && Math.abs(boxes[n].left - from.left) < Math.abs(boxes[best].left - from.left)) best = n;
  }
  return best;
}
