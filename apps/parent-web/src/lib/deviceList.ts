// LOT 24 — Liste des appareils d'un enfant dans « Famille » : logique PURE (testée par
// scripts/test-logic.mjs). Incident du 10/12/2026 : deux téléphones du même modèle
// indiscernables, le parent a retiré celui en service au lieu de l'ancien, muet.
//  - dernier signe de vie : le plus récent de last_seen_at (relève des commandes),
//    du dernier compte rendu de mise à jour et de l'appairage ;
//  - présence : « actif » (dernier signe de moins de 30 min) ou « muet » ; muet depuis
//    plus de 24 h (même seuil que l'alerte « appareil silencieux ») : on propose le retrait ;
//  - homonymes : suffixe « · appairé le 08/12 » ;
//  - ordre : actifs d'abord, puis muets, puis retirés ;
//  - retrait d'un appareil en service (signe < 10 min) alors qu'un autre du même enfant
//    est muet : avertissement, et proposition de retirer plutôt celui-là.
import type { Device } from "./types";

export const ACTIVE_WITHIN_MS = 30 * 60_000;
export const SILENT_SUGGEST_AFTER_MS = 24 * 60 * 60_000;
export const IN_SERVICE_WITHIN_MS = 10 * 60_000;

export type Presence = "active" | "silent" | "revoked";

export interface DeviceRow {
  device: Device;
  /** Dernier signe de vie (ISO), null si jamais vu ni appairé. */
  lastSign: string | null;
  presence: Presence;
  /** Muet depuis plus de 24 h : « Le retirer ? ». */
  suggestRemoval: boolean;
  /** Un autre appareil affiché porte le même nom : ajouter la date d'appairage. */
  sameName: boolean;
}

const ms = (iso: string | null | undefined): number => {
  const v = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(v) ? -Infinity : v;
};

export function lastSign(d: Pick<Device, "last_seen_at" | "enrolled_at">, reportedAt?: string | null): string | null {
  const best = [d.last_seen_at, reportedAt, d.enrolled_at].filter((x): x is string => !!x && !Number.isNaN(Date.parse(x)))
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  return best ?? null;
}

export function deviceRows(
  devices: Device[], reportedAt: ReadonlyMap<string, string | null>, nowMs: number, nameOf: (d: Device) => string,
): DeviceRow[] {
  const counts = new Map<string, number>();
  for (const d of devices) counts.set(nameOf(d), (counts.get(nameOf(d)) ?? 0) + 1);
  const rows = devices.map((d): DeviceRow => {
    const sign = lastSign(d, reportedAt.get(d.id) ?? null);
    const age = nowMs - ms(sign);
    const presence: Presence = d.revoked_at ? "revoked" : age <= ACTIVE_WITHIN_MS ? "active" : "silent";
    return {
      device: d, lastSign: sign, presence,
      suggestRemoval: presence === "silent" && age >= SILENT_SUGGEST_AFTER_MS,
      sameName: (counts.get(nameOf(d)) ?? 0) > 1,
    };
  });
  const rank: Record<Presence, number> = { active: 0, silent: 1, revoked: 2 };
  return rows.sort((a, b) => rank[a.presence] - rank[b.presence] || ms(b.lastSign) - ms(a.lastSign));
}

/**
 * Retrait de [target] : s'il semble être le téléphone en service (signe < 10 min) alors
 * qu'un autre appareil non retiré du même enfant est muet, renvoie cet autre (le plus
 * anciennement muet) — la console avertit et propose de retirer plutôt celui-là.
 */
export function revokeWarning(target: DeviceRow, rows: DeviceRow[], nowMs: number): DeviceRow | null {
  if (target.presence === "revoked" || nowMs - ms(target.lastSign) > IN_SERVICE_WITHIN_MS) return null;
  const others = rows.filter((r) => r.device.id !== target.device.id && r.presence === "silent");
  return others.sort((a, b) => ms(a.lastSign) - ms(b.lastSign))[0] ?? null;
}
