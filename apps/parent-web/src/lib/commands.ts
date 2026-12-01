// LOT 13d — Lecture PURE d'une commande parent → appareil et du silence d'un
// appareil (aucune dépendance : testé par scripts/check-commands.mjs).
//
// Cycle : envoyée (pending) → reçue (delivered) → exécutée (acked) ou échec
// (failed, avec une raison) ; expirée si la date limite est passée. Le serveur
// marque les commandes échues (app.expire_stale_commands, commands_pull) ; en
// attendant son passage, l'affichage déduit « expirée » de expires_at : la
// console n'affiche jamais « en attente » pour une commande qui ne s'exécutera plus.
import type { Command, CommandStatus, DeviceStatus } from "./types";

/** Codes de résultat connus (CommandPolicy côté appareil, 0035 côté serveur). */
export const COMMAND_RESULT_CODES = [
  "paused", "paused_supervision_stopped", "resumed", "screen_locked", "paused_no_device_admin",
  "overlay_permission_missing", "ringing", "ring_blocked_dnd", "ring_failed", "message_shown",
  "notifications_off", "position_sent", "location_sharing_off", "location_permission_denied",
  "location_unavailable", "position_upload_failed", "supervision_not_visible", "supervision_stopped",
  "expired_on_device", "expired_before_delivery", "expired_before_execution", "unsupported_command",
] as const;
export type CommandResultCode = (typeof COMMAND_RESULT_CODES)[number];

/** Résultats « exécutée, mais pas comme demandé » : à signaler au parent. */
const DEGRADED: readonly CommandResultCode[] = ["paused_no_device_admin", "paused_supervision_stopped"];

export interface CommandView {
  /** Statut à afficher (peut différer du statut en base : expiration déduite). */
  status: CommandStatus;
  /** Raison connue à afficher en clair, ou null. */
  reason: CommandResultCode | null;
  /** warn = échec, expirée ou exécution dégradée ; ok = exécutée ; wait = en cours. */
  tone: "ok" | "warn" | "wait" | "muted";
}

export function commandView(
  c: Pick<Command, "status" | "expires_at" | "result_code">, nowMs: number,
): CommandView {
  const known = (COMMAND_RESULT_CODES as readonly string[]).includes(c.result_code ?? "")
    ? (c.result_code as CommandResultCode) : null;
  const open = c.status === "pending" || c.status === "delivered";
  const expiresAt = Date.parse(c.expires_at);
  if (open && !Number.isNaN(expiresAt) && expiresAt <= nowMs) {
    return {
      status: "expired",
      reason: c.status === "pending" ? "expired_before_delivery" : "expired_before_execution",
      tone: "warn",
    };
  }
  switch (c.status) {
    case "pending":
    case "delivered":
      return { status: c.status, reason: null, tone: "wait" };
    case "acked":
      return { status: "acked", reason: known, tone: known && DEGRADED.includes(known) ? "warn" : "ok" };
    case "failed":
    case "expired":
      return { status: c.status, reason: known, tone: "warn" };
    default:
      return { status: c.status, reason: null, tone: "muted" };
  }
}

/** Durées de pause proposées (minutes) ; null = jusqu'à « Reprendre ». */
export const PAUSE_DURATIONS: readonly (number | null)[] = [null, 15, 30, 60];

/** Charge utile d'une commande de pause / verrouillage (message facultatif). */
export function pausePayload(minutes: number | null, message: string): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  if (minutes != null) payload.duration_minutes = minutes;
  const text = message.trim();
  if (text) payload.message = text.slice(0, 500);
  return payload;
}

/** Au-delà, un appareil qui relève ses commandes toutes les 15 s est « silencieux ». */
export const SILENT_AFTER_MS = 30 * 60_000;

/**
 * Dernier signal d'un appareil (devices.last_seen_at, mis à jour par la relève
 * des commandes). « silent » : éteint, sans réseau, supervision arrêtée… ou
 * application désinstallée (Android ne prévient pas l'app, elle ne peut rien
 * envoyer : le silence est le seul indice).
 */
export function deviceSignal(lastSeenAt: string | null, nowMs: number): "unknown" | "recent" | "silent" {
  const seen = lastSeenAt ? Date.parse(lastSeenAt) : NaN;
  if (Number.isNaN(seen)) return "unknown";
  return nowMs - seen > SILENT_AFTER_MS ? "silent" : "recent";
}

/** Ligne device_status RÉDUITE (signal de transparence, sans batterie ni stockage). */
export function isReducedStatus(s: Pick<DeviceStatus, "battery_level" | "storage_total_bytes">): boolean {
  return s.battery_level == null && s.storage_total_bytes == null;
}

/**
 * Dernier état par appareil, à partir de lignes triées captured_at DÉCROISSANT.
 * Les protections et l'état de la supervision viennent de la ligne la plus
 * récente (même réduite) ; batterie, stockage et DATE DU RELEVÉ viennent du
 * dernier relevé COMPLET : une ligne réduite ne rafraîchit plus à tort la date
 * du « dernier relevé ». Sans aucun relevé complet, la ligne est marquée `reduced`.
 */
export function latestStatusPerDevice(rows: readonly DeviceStatus[]): DeviceStatus[] {
  const newest = new Map<string, DeviceStatus>();
  const full = new Map<string, DeviceStatus>();
  for (const r of rows) {
    if (!newest.has(r.device_id)) newest.set(r.device_id, r);
    if (!full.has(r.device_id) && !isReducedStatus(r)) full.set(r.device_id, r);
  }
  return [...newest.values()].map((n) => {
    const f = full.get(n.device_id);
    return {
      ...(f ?? n),
      perm_usage_access: n.perm_usage_access,
      perm_overlay: n.perm_overlay,
      perm_notifications: n.perm_notifications,
      perm_location: n.perm_location,
      perm_device_admin: n.perm_device_admin ?? null,
      battery_unrestricted: n.battery_unrestricted ?? null,
      supervision_state: n.supervision_state ?? null,
      signal_at: n.captured_at,
      reduced: !f,
    };
  });
}
