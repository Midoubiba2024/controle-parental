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
import type { AppInventory, Device } from "./types";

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

/**
 * Dédoublonne l'inventaire des applications d'un enfant par nom de paquet.
 * Un enfant qui a plusieurs appareils (ou un appareil ré-appairé) possède une ligne
 * `app_inventory` par appareil pour la même application : sans regroupement, celle-ci
 * apparaît plusieurs fois dans la liste avec le même temps total.
 *
 * - Ignore les applications désinstallées (`removed_at`) et celles des appareils révoqués.
 * - Garde UNE ligne par `package_name` : celle vue le plus récemment (`last_seen_at`),
 *   en complétant le nom et la catégorie s'ils manquaient sur cette ligne.
 */
export function uniqueActiveApps<T extends Pick<
  AppInventory,
  "device_id" | "package_name" | "app_label" | "category" | "removed_at" | "last_seen_at"
>>(
  inventory: readonly T[],
  devices: readonly Pick<Device, "id" | "revoked_at">[] = [],
): T[] {
  const revoked = new Set(devices.filter((d) => d.revoked_at).map((d) => d.id));
  const byPkg = new Map<string, T>();
  const seenMs = (a: T) => {
    const ms = a.last_seen_at ? Date.parse(a.last_seen_at) : NaN;
    return Number.isNaN(ms) ? -Infinity : ms;
  };
  for (const a of inventory) {
    if (a.removed_at || revoked.has(a.device_id)) continue;
    const cur = byPkg.get(a.package_name);
    if (!cur) {
      byPkg.set(a.package_name, a);
      continue;
    }
    const aMs = seenMs(a);
    const cMs = seenMs(cur);
    const newer = aMs > cMs || (aMs === cMs && !cur.app_label && Boolean(a.app_label));
    const best = newer ? a : cur;
    const other = newer ? cur : a;
    const label = best.app_label || other.app_label;
    const category = best.category && best.category !== "other" ? best.category : (other.category || best.category);
    byPkg.set(
      a.package_name,
      label === best.app_label && category === best.category ? best : { ...best, app_label: label, category },
    );
  }
  return [...byPkg.values()];
}
