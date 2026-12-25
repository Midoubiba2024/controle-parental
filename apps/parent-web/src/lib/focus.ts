// LOT 15 — Gestion du focus clavier (accessibilité) : un élément qui apparaît
// après une action reçoit le focus, et le focus revient au bouton d'origine
// quand le panneau se referme. Sans cela, il retombait sur <body>.
import { useEffect, useRef, type RefObject } from "react";

/** Ref à poser sur l'élément à focaliser dès son affichage (tabIndex={-1} pour un titre). */
export function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return ref;
}

/**
 * Ref à poser sur le bouton qui ouvre un panneau : le focus y revient quand
 * `open` repasse à faux (Annuler, Fermer). Le bouton doit rester monté.
 * `options` : `{ preventScroll: true }` pour que la page ne bouge pas (fenêtre).
 */
export function useReturnFocus<T extends HTMLElement>(open: boolean, options?: FocusOptions) {
  const ref = useRef<T | null>(null);
  const prev = useRef(open);
  useEffect(() => {
    if (prev.current && !open) ref.current?.focus(options);
    prev.current = open;
  }, [open]);
  return ref;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), '
  + 'textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * LOT 33 — Piège de focus d'une fenêtre (components/Modal.tsx). Tant que le
 * composant est affiché, Tab et Maj+Tab tournent dans les `zones` (relues à chaque
 * fois : l'une d'elles peut apparaître ou disparaître), et un focus parti
 * ailleurs dans la page (retour de la barre d'adresse…) est ramené sur `home`.
 */
export function useFocusTrap(zones: () => HTMLElement[], home: RefObject<HTMLElement>) {
  const current = useRef(zones);
  current.current = zones;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const stops = current.current().flatMap((z) => [...z.querySelectorAll<HTMLElement>(FOCUSABLE)])
        .filter((el) => el.getClientRects().length > 0);
      if (stops.length === 0) return;
      e.preventDefault();
      const at = stops.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : (at + 1) % stops.length;
      stops[next].focus();
    };
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof Node && !current.current().some((z) => z.contains(e.target as Node))) {
        home.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [home]);
}
