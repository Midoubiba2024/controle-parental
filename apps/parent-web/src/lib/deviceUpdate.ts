// LOT 18 (#41) — Lecture PURE de l'état de mise à jour automatique d'un appareil
// (table app_update_status, écrite par le téléphone ; 0062–0063). Testée par
// scripts/check-updates.mjs. Aucune dépendance.

/** Ligne de public.app_update_status (une par appareil). */
export interface AppUpdateStatus {
  device_id: string;
  version_code: number;
  version_name: string | null;
  available_version_code: number | null;
  available_version_name: string | null;
  available_since: string | null;
  state: string;
  detail: string | null;
  installed_at: string | null;
  previous_version_code: number | null;
  reported_at: string;
}

/** États connus (liste fermée du serveur). */
export const UPDATE_STATES = [
  "unknown", "up_to_date", "update_available", "downloading", "installing",
  "needs_permission", "pending_user_action", "failed", "incompatible", "check_failed",
] as const;
export type UpdateState = (typeof UPDATE_STATES)[number];

/**
 * Raisons connues (codes courts du téléphone, bloc « Raisons » d'UpdatePolicy.kt : mêmes listes,
 * contrôlées dans les deux sens par check-updates.mjs) ; une raison inconnue n'est jamais affichée
 * brute.
 */
export const UPDATE_REASONS = [
  // Aucune raison de report « occupé » : le téléphone n'en envoie jamais (invariant b).
  "update_notifications_off", "signature_mismatch", "manifest_unreachable", "manifest_invalid",
  "network", "storage", "checksum_mismatch", "package_mismatch", "version_mismatch", "archive_unreadable",
  "user_action_required", "install_timeout", "install_session", "install_aborted", "install_blocked",
  "install_invalid", "install_conflict", "install_incompatible", "install_failed", "download_too_large",
  "install_verifier_rejected", "install_verifier_timeout", "install_user_declined", "install_session_abandoned",
  "install_developer_verification",
] as const;
export type UpdateReason = (typeof UPDATE_REASONS)[number];

/** Retard qui déclenche l'alerte (même seuil que le serveur, 0063 : 24 h — moins bruyant, et hors de portée d'un appel ordinaire). */
export const UPDATE_LATE_AFTER_MS = 24 * 60 * 60_000;

export type UpdateTone = "ok" | "wait" | "warn" | "muted";

export interface DeviceUpdateView {
  /** Libellé d'état à afficher (clé i18n views.family.update.state.<state>). */
  state: UpdateState;
  reason: UpdateReason | null;
  tone: UpdateTone;
  /** En retard depuis plus de 24 h (alerte côté serveur). */
  late: boolean;
  /** « Mettre à jour maintenant » utile (forcer un nouvel essai) ? */
  canRetry: boolean;
  /** Version plus récente connue du téléphone, et non installée. */
  behind: boolean;
}

// « Mettre à jour maintenant » : seulement après un ÉCHEC (forcer un nouvel essai).
const RETRYABLE: readonly UpdateState[] = ["failed", "check_failed"];

export function deviceUpdateView(s: Pick<AppUpdateStatus, "state" | "detail" | "version_code" | "available_version_code" | "available_since">,
  nowMs: number): DeviceUpdateView {
  const state: UpdateState = (UPDATE_STATES as readonly string[]).includes(s.state) ? (s.state as UpdateState) : "unknown";
  const reason = (UPDATE_REASONS as readonly string[]).includes(s.detail ?? "") ? (s.detail as UpdateReason) : null;
  const behind = s.available_version_code != null && s.available_version_code > s.version_code;
  const since = s.available_since ? Date.parse(s.available_since) : NaN;
  const late = (behind || state === "incompatible") && state !== "up_to_date"
    && !Number.isNaN(since) && nowMs - since >= UPDATE_LATE_AFTER_MS;
  let tone: UpdateTone;
  switch (state) {
    case "up_to_date": tone = "ok"; break;
    case "downloading": case "installing": tone = "wait"; break;
    case "update_available": tone = late ? "warn" : "wait"; break;
    case "unknown": tone = "muted"; break;
    default: tone = "warn";
  }
  return { state, reason, tone, late, canRetry: RETRYABLE.includes(state), behind };
}

/**
 * LOT 24 — Version de l'appli enfant, en UN numéro lisible par un non-technicien : le
 * numéro de build (versionCode = numéro d'exécution de la CI, celui de
 * `controle-parental-enfant-v295.apk`), affiché « v295 ». Comparée à la dernière version
 * publiée telle que le téléphone l'a lue (latest.json de la Release, lu chaque minute) :
 * « à jour », « mise à jour en attente (v301 disponible) », ou inconnue (jamais lue).
 */
export interface AppVersionSummary {
  installed: number;
  available: number | null;
  status: "up_to_date" | "behind" | "unknown";
  /** LOT 24 — date d'édition de la version installée (AAAA-MM-JJ), lue dans version_name ; null sinon. */
  installedDate: string | null;
}

/** « 0.1.0 (build 301, 2026-12-10) » → « 2026-12-10 » (date posée par la CI à la compilation). */
export function buildDateOf(versionName: string | null | undefined): string | null {
  const m = /\(build \d+, (\d{4}-\d{2}-\d{2})\)\s*$/.exec(versionName ?? "");
  return m && !Number.isNaN(Date.parse(m[1] + "T00:00:00Z")) ? m[1] : null;
}

export function appVersionSummary(
  s: Pick<AppUpdateStatus, "version_code" | "available_version_code"> & { version_name?: string | null },
): AppVersionSummary {
  const installed = s.version_code;
  const available = s.available_version_code ?? null;
  const status = available == null ? "unknown" : available > installed ? "behind" : "up_to_date";
  return { installed, available, status, installedDate: buildDateOf(s.version_name) };
}
