// LOT 13a (K10) — Quelles applications le TÉLÉPHONE peut-il mettre en attente de
// validation (« Bloquer les nouvelles applications ») ? Module pur, sans import
// d'exécution : testé par scripts/check-devices.mjs.
//
// Le téléphone fige sa « base » des applications connues à sa PREMIÈRE synchro et
// ne considère « nouvelle » qu'une application à icône, NON système, installée
// APRÈS. La console n'a pas cette base : elle prend, pour CHAQUE appareil, le
// premier instant où une de ses applications a été vue (min first_seen_at, soit
// la première synchro), plus une marge pour l'inventaire initial envoyé en
// plusieurs fois. On compare des INSTANTS (Date.parse), jamais des jours : le
// fuseau du navigateur n'a aucun effet.
import type { AppInventory } from "./types";

export const NEW_APP_BASELINE_MARGIN_MS = 15 * 60_000;

type InventoryRow = Pick<AppInventory, "device_id" | "first_seen_at">;

/** Base de chaque appareil : instant (ms) de la première application vue. */
export function inventoryBaselines(inventory: readonly InventoryRow[]): Map<string, number> {
  const bases = new Map<string, number>();
  for (const a of inventory) {
    const seen = Date.parse(a.first_seen_at);
    if (Number.isNaN(seen)) continue;
    const cur = bases.get(a.device_id);
    if (cur === undefined || seen < cur) bases.set(a.device_id, seen);
  }
  return bases;
}

/** Application non système vue après la base de SON appareil (+ marge). */
export function installedAfterBaseline(
  app: InventoryRow & Pick<AppInventory, "is_system">,
  baselines: ReadonlyMap<string, number>,
): boolean {
  if (app.is_system) return false;
  const base = baselines.get(app.device_id);
  const seen = Date.parse(app.first_seen_at);
  return base !== undefined && !Number.isNaN(seen) && seen > base + NEW_APP_BASELINE_MARGIN_MS;
}
