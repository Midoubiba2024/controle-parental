import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Ligne } from "../../lib/reglagesEtat";

/* =============================================================================
   LOT 32 — grandes parties de la page Réglages (contrat C11) : des <details> fermés
   par défaut, UN SEUL ouvert à la fois, contenu toujours monté. La partie ouverte est
   gardée pour l'ONGLET (sessionStorage) : la page est remontée quand l'enfant choisi
   change, et rechargée quand une nouvelle version de la console est publiée ; le
   parent retrouve la partie qu'il lisait.
   ============================================================================= */

export const PARTIES = ["notifications", "sos", "telegram", "apparence", "compte", "a-propos"] as const;
export type IdPartie = (typeof PARTIES)[number];
const CLE = "cp.settings.open";
export const idTete = (id: IdPartie) => `reglages-tete-${id}`;

/** Lien venu d'une autre page (« Activer dans Réglages ») : Réglages s'ouvrira sur cette partie. */
let demandee: IdPartie | null = null;
export function demanderPartie(id: IdPartie): void { demandee = id; }

function lire(): IdPartie | null {
  try {
    const v = sessionStorage.getItem(CLE);
    return PARTIES.find((p) => p === v) ?? null;
  } catch { return null; }   // stockage indisponible : tout est fermé
}

/** La partie ouverte (ou aucune), et de quoi en ouvrir une autre. */
export function usePartieOuverte(): [IdPartie | null, (id: IdPartie | null) => void] {
  const [ouverte, setOuverte] = useState<IdPartie | null>(() => demandee ?? lire());
  useEffect(() => {
    try { sessionStorage.setItem(CLE, ouverte ?? ""); } catch { /* vaut pour cette visite */ }
  }, [ouverte]);
  // Partie demandée par un lien : elle vient en haut de l'écran, avec le focus.
  useEffect(() => {
    if (!demandee) return;
    const tete = document.getElementById(idTete(demandee));
    demandee = null;
    tete?.focus({ preventScroll: true });
    tete?.scrollIntoView({ block: "start" });
  }, []);
  return [ouverte, setOuverte];
}

/**
 * « Actualiser », ou le retour sur l'onglet, relit les données de la console : Réglages se
 * relit aussi. Le nombre rendu change alors (à mettre dans les dépendances d'une lecture) ;
 * il ne change pas à l'arrivée sur la page, qui vient d'être lue.
 */
export function useRelecture(luLe: number | null): number {
  const premiere = useRef(luLe);
  premiere.current ??= luLe;
  return luLe === premiere.current ? 0 : luLe ?? 0;
}

/**
 * Chaque moyen d'alerte calcule son état et le donne à la page, qui le montre dans
 * l'en-tête de sa partie. Comparaison par VALEUR : rien ne repart si rien n'a changé.
 * Avant l'affichage (useLayoutEffect) : l'en-tête n'est jamais vide, même un instant.
 */
export function useDonnerEtat(lignes: readonly Ligne[], onEtat: (lignes: Ligne[]) => void): void {
  const valeur = JSON.stringify(lignes);
  useLayoutEffect(() => { onEtat(JSON.parse(valeur) as Ligne[]); }, [valeur, onEtat]);
}
