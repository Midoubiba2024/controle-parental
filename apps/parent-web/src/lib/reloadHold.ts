// LOT 18 (#42) — Retenues EXPLICITES de la mise à jour automatique de la console.
//
// La garde de saisie (inputGuard) voit le texte tapé et les champs d'un formulaire ;
// certains écrans ont un état qu'elle ne peut pas voir et qu'un rechargement ferait
// perdre pour de bon : codes de secours de la double authentification (affichés
// UNE seule fois, jusqu'à « J'ai noté mes codes »), inscription en cours, zone en
// édition (centre choisi sur la carte). Ces écrans posent une retenue tant qu'ils
// sont affichés / modifiés : aucun rechargement automatique pendant ce temps.

import { useEffect } from "react";

const holds = new Set<symbol>();
const releasedListeners = new Set<() => void>();

/** Pose une retenue ; rend la fonction qui la lève (sans effet si appelée deux fois). */
export function holdReload(): () => void {
  const key = Symbol("retenue");
  holds.add(key);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    holds.delete(key);
    if (holds.size === 0) setTimeout(() => releasedListeners.forEach((fn) => fn()), 0);
  };
}

/** Au moins une retenue posée ? */
export function hasReloadHold(): boolean {
  return holds.size > 0;
}

/** Prévient quand la dernière retenue est levée (pour reprendre un rechargement en attente). */
export function onReloadHoldReleased(fn: () => void): void {
  releasedListeners.add(fn);
}

/** Retenue tant que [active] est vrai et que le composant est affiché. */
export function useReloadHold(active: boolean): void {
  useEffect(() => (active ? holdReload() : undefined), [active]);
}
