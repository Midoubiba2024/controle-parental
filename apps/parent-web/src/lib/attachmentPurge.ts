/* =============================================================================
   Lot B3 (Point A) — Sélection pure des pièces jointes effectivement effacées
   par Supabase Storage. Module PUR (aucun import à l'exécution) testé par
   scripts/test-logic.mjs.
   ============================================================================= */

export interface ExpirableAttachmentRef {
  id: string;
  storage_path: string;
}

/**
 * Supabase Storage `remove(paths)` peut répondre sans erreur avec un tableau vide
 * (ex. si une règle RLS empêche la suppression). On ne marque « purgée » en base
 * QUE une pièce dont le chemin exact apparaît dans la liste rendue par Storage.
 */
export function selectPurgedAttachmentIds(
  rows: readonly ExpirableAttachmentRef[],
  removedData: unknown,
): string[] {
  if (!Array.isArray(removedData) || removedData.length === 0) return [];
  const removed = new Set<string>();
  for (const item of removedData) {
    if (item && typeof item === "object") {
      const name = (item as { name?: unknown }).name;
      if (typeof name === "string" && name.length > 0) removed.add(name);
    }
  }
  if (removed.size === 0) return [];
  return rows.filter((r) => removed.has(r.storage_path)).map((r) => r.id);
}
