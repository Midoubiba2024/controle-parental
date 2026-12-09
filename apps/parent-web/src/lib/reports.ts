// LOT 17 (#40, #37) — Fréquence des relevés, position périodique, fraîcheur de
// l'état affiché. Logique PURE (aucune dépendance : testée par
// scripts/check-reports.mjs).
//
// Un « relevé » = temps d'écran agrégé, applications, journal d'appels
// (métadonnées, si activé) et état de l'appareil. Le parent choisit sa
// fréquence ; le SOS (instantané) et les commandes (~15 s : « Faire sonner »,
// messages, pause, verrouillage…) n'y sont JAMAIS soumis.

/** Choix proposés (minutes) — les mêmes pour les relevés et la position. */
export const CADENCE_CHOICES: readonly number[] = [1, 5, 15, 30, 45, 60];

/** Bornes du serveur (0057 : CHECK + RPC). */
export const REPORT_MIN_MINUTES = 1;
export const REPORT_MAX_MINUTES = 240;
export const REPORT_DEFAULT_MINUTES = 15;

/** Position périodique : 60..21600 s (0057). Personnalisé en minutes : 1..360. */
export const LOCATION_MIN_SEC = 60;
export const LOCATION_MAX_SEC = 21_600;
export const LOCATION_DEFAULT_SEC = 900;
/** Sous ce seuil, la console avertit : batterie sollicitée. */
export const LOCATION_BATTERY_WARN_SEC = 300;

export type Consumption = "low" | "medium" | "high";

/** Indication de consommation (batterie, données) pour une fréquence en minutes. */
export function consumptionOf(minutes: number): Consumption {
  if (minutes < 5) return "high";
  if (minutes < 15) return "medium";
  return "low";
}

/** Entier dans les bornes ? (aucune valeur approximative n'est envoyée au serveur) */
export function isValidMinutes(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

/** Saisie libre « Personnalisé » → minutes, ou null si invalide. */
export function parseCustomMinutes(text: string, min: number, max: number): number | null {
  const clean = text.trim();
  if (!/^\d{1,4}$/.test(clean)) return null;
  const n = Number(clean);
  return isValidMinutes(n, min, max) ? n : null;
}

/** Fréquence affichée par défaut tant qu'aucun réglage n'est enregistré. */
export function reportIntervalOf(row: { interval_min: number } | null | undefined): number {
  const v = row?.interval_min;
  return typeof v === "number" && isValidMinutes(v, REPORT_MIN_MINUTES, REPORT_MAX_MINUTES) ? v : REPORT_DEFAULT_MINUTES;
}

/** Secondes de la position → minutes affichées (arrondi), et l'inverse. */
export const secToMinutes = (sec: number): number => Math.max(1, Math.round(sec / 60));
export const minutesToSec = (minutes: number): number => minutes * 60;

/** Au-delà, un relevé attendu est « en retard » (supervision arrêtée, téléphone éteint, réseau…). */
export const REPORT_LATE_SLACK_MS = 3 * 60_000;

export interface ReportTiming {
  /** Date du dernier relevé COMPLET, ou null. */
  lastAt: string | null;
  /** Heure prévue du suivant (ms), ou null s'il est en retard / inconnu. */
  nextAtMs: number | null;
  /** Le relevé suivant aurait dû arriver (plus la marge) et n'est pas là. */
  late: boolean;
}

/**
 * « Dernier relevé il y a 2 min · prochain vers 14 h 35 ». [readAtMs] : heure de
 * LECTURE des relevés (jamais l'horloge de la page qui avance seule).
 */
export function reportTiming(lastFullAt: string | null, intervalMinutes: number, readAtMs: number | null): ReportTiming {
  const last = lastFullAt ? Date.parse(lastFullAt) : NaN;
  if (Number.isNaN(last) || readAtMs == null) return { lastAt: null, nextAtMs: null, late: false };
  const next = last + intervalMinutes * 60_000;
  const late = readAtMs > next + REPORT_LATE_SLACK_MS;
  return { lastAt: lastFullAt, nextAtMs: late ? null : next, late };
}

/** Au-delà, l'état des autorisations affiché est daté (« état d'il y a 47 min — Actualiser »). */
export const STATUS_STALE_MS = 5 * 60_000;

/** Âge de l'état affiché (ligne la plus récente, même réduite) à l'heure de lecture. */
export function statusAge(signalAt: string | null | undefined, readAtMs: number | null): { ageMs: number | null; stale: boolean } {
  const at = signalAt ? Date.parse(signalAt) : NaN;
  if (Number.isNaN(at) || readAtMs == null) return { ageMs: null, stale: false };
  const ageMs = Math.max(0, readAtMs - at);
  return { ageMs, stale: ageMs >= STATUS_STALE_MS };
}

/** Clés d'autorisation suivies par la bannière (colonnes device_status.perm_*). */
export const PERMISSION_KEYS = ["perm_usage_access", "perm_overlay", "perm_notifications", "perm_location"] as const;
export type PermissionKey = (typeof PERMISSION_KEYS)[number];

/**
 * #37 — Autorisation « pas encore accordée » (installation en cours) ou « retirée »
 * (accordée puis retirée) ? Retirée si une ligne PLUS ANCIENNE du même appareil la
 * disait accordée (fenêtre : les lignes lues). [everGranted] : autorisations vues
 * accordées au moins une fois (latestStatusPerDevice).
 */
export function permissionLoss(key: PermissionKey, everGranted: readonly string[] | undefined): "not_yet" | "removed" {
  return everGranted?.includes(key) ? "removed" : "not_yet";
}

/** Suivi de « Actualiser maintenant » : relève rapide de la commande, bornée. */
export const REFRESH_POLL_MS = 3_000;
export const REFRESH_GIVE_UP_MS = 90_000;
