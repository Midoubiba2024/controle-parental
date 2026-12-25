import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import type { Ligne } from "../../lib/reglagesEtat";

/* =============================================================================
   LOT 32 — grandes parties de la page Réglages (contrat C11) : des <details>
   fermés par défaut, contenu toujours monté. L'état ouvert est gardé pour
   l'ONGLET (sessionStorage) : la page est remontée quand l'enfant choisi change,
   et rechargée quand une nouvelle version de la console est publiée ; le parent
   retrouve la partie qu'il lisait.
   ============================================================================= */

export type IdPartie = "prevenu" | "apparence" | "compte" | "a-propos";
const PARTIES: readonly IdPartie[] = ["prevenu", "apparence", "compte", "a-propos"];
const CLE = "cp.settings.open";

function lire(): IdPartie[] {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(CLE) ?? "[]");
    return Array.isArray(v) ? PARTIES.filter((p) => v.includes(p)) : [];
  } catch { return []; }   // stockage indisponible ou illisible : tout est fermé
}

/** Les parties ouvertes, et de quoi en ouvrir ou en fermer une. */
export function useParties(): [readonly IdPartie[], (id: IdPartie, ouverte: boolean) => void] {
  const [ouvertes, setOuvertes] = useState<readonly IdPartie[]>(lire);
  const basculer = useCallback((id: IdPartie, ouverte: boolean) => {
    setOuvertes((avant) => (avant.includes(id) === ouverte ? avant
      : PARTIES.filter((p) => (p === id ? ouverte : avant.includes(p)))));
  }, []);
  useEffect(() => {
    try { sessionStorage.setItem(CLE, JSON.stringify(ouvertes)); } catch { /* vaut pour cette visite */ }
  }, [ouvertes]);
  return [ouvertes, basculer];
}

/**
 * Chaque moyen d'alerte calcule son état et le donne à la page, qui le montre dans le
 * résumé de la partie fermée. Comparaison par VALEUR : rien ne repart si rien n'a changé.
 * Avant l'affichage (useLayoutEffect) : le résumé n'est jamais vide, même un instant.
 */
export function useDonnerEtat(lignes: readonly Ligne[], onEtat: (lignes: Ligne[]) => void): void {
  const valeur = JSON.stringify(lignes);
  useLayoutEffect(() => { onEtat(JSON.parse(valeur) as Ligne[]); }, [valeur, onEtat]);
}
