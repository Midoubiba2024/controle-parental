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
import type { UpdateTone } from "./deviceUpdate";
import type { DeviceFilterState } from "./filterJournal";

export const ACTIVE_WITHIN_MS = 30 * 60_000;
/** Silence anormal sur la page Famille : > 3 h ET > 2 × fréquence des relevés (Android Doze). */
export const ATTENTION_SILENCE_MIN_MS = 3 * 60 * 60_000;
export const SILENT_SUGGEST_AFTER_MS = 24 * 60 * 60_000;
export const IN_SERVICE_WITHIN_MS = 10 * 60_000;

export type Presence = "active" | "silent" | "revoked";
export type DeviceSignalState = "online" | "idle" | "silent" | "revoked";
export type WakeState = "active" | "in_progress" | "pending";

/** Métadonnées non sensibles de device_push_tokens (jamais endpoint ni token dans le navigateur). */
export interface DeviceWakeInfo {
  device_id: string;
  provider?: string | null;
  updated_at?: string | null;
  last_wake_at?: string | null;
}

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

/**
 * État lisible du réveil instantané d'un appareil (table device_push_tokens, 0116) :
 * Le serveur filtre déjà les lignes incomplètes (endpoint non nul en webpush, token non nul ailleurs).
 *  - « active » (« Actif ») : jeton push enregistré ;
 *  - « in_progress » (« En cours ») : appareil en ligne, activation en cours ;
 *  - « pending » (« En attente ») : appareil hors ligne ou en attente d'enregistrement.
 */
export function deviceWakeState(presence: Presence, token: DeviceWakeInfo | null | undefined): WakeState {
  if (token) return "active";
  return presence === "active" ? "in_progress" : "pending";
}

/**
 * Seuil de silence anormal sur la page Famille :
 * au moins 3 heures ET plus de 2 × la fréquence choisie (report_settings.interval_min).
 */
export function silenceAttentionThresholdMs(reportIntervalMin?: number | null): number {
  const intervalMs = (reportIntervalMin && reportIntervalMin > 0 ? reportIntervalMin : 15) * 60_000;
  return Math.max(ATTENTION_SILENCE_MIN_MS, 2 * intervalMs);
}

/**
 * État de signal d'un appareil sur la page Famille :
 *  - « online » : vu récemment (≤ 30 min) ;
 *  - « idle » : en veille normale (> 30 min, ≤ max(3 h, 2 × fréquence)) → neutre ;
 *  - « silent » : muet au-delà du seuil (> 3 h ET > 2 × fréquence, ou jamais vu) → à vérifier ;
 *  - « revoked » : appareil retiré.
 */
export function deviceSignalState(
  row: DeviceRow,
  nowMs: number,
  reportIntervalMin?: number | null,
): DeviceSignalState {
  if (row.device.revoked_at || row.presence === "revoked") return "revoked";
  const t = ms(row.lastSign);
  if (!Number.isFinite(t)) return "silent";
  const age = nowMs - t;
  if (age <= ACTIVE_WITHIN_MS) return "online";
  return age > silenceAttentionThresholdMs(reportIntervalMin) ? "silent" : "idle";
}

/**
 * Même règle que la page Internet & sites (deviceFilterState) :
 * un filtre désactivé par choix du parent (« paused ») ou actif / calme (« active », « quiet »)
 * n'est pas un problème à vérifier.
 */
export function deviceFilterNeedsAttention(state: DeviceFilterState | null | undefined): boolean {
  if (!state) return false;
  return state !== "active" && state !== "quiet" && state !== "paused";
}

/**
 * Un appareil demande l'attention (« À vérifier ») s'il n'est pas retiré et présente :
 *  - un silence anormal (> 3 h ET > 2 × fréquence des relevés) ;
 *  - un filtre Internet en défaut (hors pause volontaire du parent) ;
 *  - ou une mise à jour en difficulté / en retard.
 */
export function deviceNeedsAttention(
  row: DeviceRow,
  updateStatus: { tone: UpdateTone; late: boolean } | null | undefined,
  filterState: DeviceFilterState | null | undefined,
  nowMs: number,
  reportIntervalMin?: number | null,
): boolean {
  if (row.device.revoked_at) return false;
  if (deviceSignalState(row, nowMs, reportIntervalMin) === "silent") return true;
  if (deviceFilterNeedsAttention(filterState)) return true;
  if (updateStatus && (updateStatus.tone === "warn" || updateStatus.late)) return true;
  return false;
}

/**
 * Tri stable « à vérifier en premier » (maquette 2a / Audit #5) :
 *  1. appareils à vérifier ;
 *  2. appareils en forme ;
 *  3. appareils retirés.
 * À l'intérieur de chaque groupe : ordre des enfants, puis ordre de liaison (enrolled_at).
 * Les cartes en forme ne bougent jamais d'un relevé à l'autre.
 */
export function sortDevicesAttentionFirst<
  T extends { row: DeviceRow; attention: boolean; childOrder?: number }
>(items: readonly T[]): T[] {
  const rank = (x: T) => (x.row.presence === "revoked" ? 2 : x.attention ? 0 : 1);
  return [...items].sort((a, b) => {
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    const childDiff = (a.childOrder ?? 0) - (b.childOrder ?? 0);
    if (childDiff !== 0) return childDiff;
    const enrollDiff = ms(a.row.device.enrolled_at) - ms(b.row.device.enrolled_at);
    if (enrollDiff !== 0) return enrollDiff;
    return a.row.device.id.localeCompare(b.row.device.id);
  });
}
