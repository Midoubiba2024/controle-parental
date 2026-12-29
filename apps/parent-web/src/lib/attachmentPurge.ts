/* =============================================================================
   Lot B3 (Point B) — Utilitaires purs pour la purge par lots des pièces jointes
   dans Supabase Storage. Module PUR (aucun import à l'exécution) testé par
   scripts/test-logic.mjs.
   ============================================================================= */

/** Découpe une liste de chemins Storage en lots de taille bornée (ex. 50) pour `remove()`. */
export function chunkStoragePaths(paths: readonly string[], size = 50): string[][] {
  if (paths.length === 0 || size <= 0) return [];
  const out: string[][] = [];
  for (let i = 0; i < paths.length; i += size) {
    out.push(paths.slice(i, i + size));
  }
  return out;
}
