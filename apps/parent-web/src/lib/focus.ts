// LOT 15 — Gestion du focus clavier (accessibilité) : un élément qui apparaît
// après une action reçoit le focus, et le focus revient au bouton d'origine
// quand le panneau se referme. Sans cela, il retombait sur <body>.
import { useEffect, useRef } from "react";

/** Ref à poser sur l'élément à focaliser dès son affichage (tabIndex={-1} pour un titre). */
export function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return ref;
}

/**
 * Ref à poser sur le bouton qui ouvre un panneau : le focus y revient quand
 * `open` repasse à faux (Annuler, Fermer). Le bouton doit rester monté.
 */
export function useReturnFocus<T extends HTMLElement>(open: boolean) {
  const ref = useRef<T | null>(null);
  const prev = useRef(open);
  useEffect(() => {
    if (prev.current && !open) ref.current?.focus();
    prev.current = open;
  }, [open]);
  return ref;
}
