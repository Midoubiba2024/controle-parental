import { useLayoutEffect } from "react";

/** Gestes du parent : dès le premier, la page est à lui, plus rien ne la déplace. */
const GESTURES = ["pointerdown", "wheel", "keydown"] as const;
/** Fiche affichée, elle est encore suivie ce temps-là : ce qui finit de se charger au-dessus la repousse. */
const SETTLE_MS = 3_000;

/**
 * LOT 31 — « Voir le SOS » : Sécurité s'ouvre en haut, et la fiche du SOS y est la première carte.
 * Sur un petit écran, l'en-tête et l'alerte ne lui laissent pas la place : si ses boutons
 * (« Aide en route », « Clôturer ») ne sont pas à l'écran, la page descend jusqu'à elle, juste
 * sous ce qui reste fixe. Pas de scrollIntoView : le bouton touché est DANS l'alerte, la place
 * réservée en haut est alors nulle, et la fiche passerait derrière elle.
 *
 * `request` : numéro de la demande (0 = aucune) ; `topbar` : le bandeau, premier enfant de <main>.
 */
export function useShowSosCard(request: number, topbar: HTMLElement | null) {
  useLayoutEffect(() => {
    const main = topbar?.parentElement;
    if (!request || !main) return;
    let timer: number | undefined;
    // La fiche arrive avec les données de la page : <main> change alors de hauteur.
    const sizes = new ResizeObserver(() => {
      const card = main.querySelector<HTMLElement>(".sos-banner");
      const actions = card?.querySelector("button")?.parentElement;
      if (!card || !actions) return;
      timer ??= window.setTimeout(stop, SETTLE_MS);
      const style = getComputedStyle(document.documentElement);
      const fixed = ["--h-bandeau", "--h-alerte", "--h-messages"]
        .reduce((sum, name) => sum + (parseFloat(style.getPropertyValue(name)) || 0), 0);
      const { top, bottom } = actions.getBoundingClientRect();
      if (top >= fixed && bottom <= window.innerHeight) return;
      window.scrollTo(0, window.scrollY + card.getBoundingClientRect().top - fixed - 12);
    });
    const stop = () => {
      sizes.disconnect();
      window.clearTimeout(timer);
      GESTURES.forEach((g) => window.removeEventListener(g, stop, true));
    };
    GESTURES.forEach((g) => window.addEventListener(g, stop, { capture: true, passive: true }));
    sizes.observe(main);
    return stop;
  }, [request, topbar]);
}
