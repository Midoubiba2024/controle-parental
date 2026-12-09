// LOT 13d — Lecture PURE d'une commande parent → appareil et du silence d'un
// appareil (aucune dépendance : testé par scripts/check-commands.mjs).
//
// Cycle : envoyée (pending) → reçue (delivered) → exécutée (acked) ou échec
// (failed, avec une raison) ; expirée si la date limite est passée. Le serveur
// marque les commandes échues (app.expire_stale_commands, commands_pull) ; en
// attendant son passage, l'affichage déduit « expirée » de expires_at.
//
// Règle d'honnêteté (tour 1, S1) : une ligne n'est vraie qu'à l'heure où elle a été
// LUE. « Expirée » n'est affiché que si la date limite était déjà passée à la
// dernière lecture ; si elle est passée DEPUIS, la console ne sait pas encore ce
// qui s'est passé (le téléphone a peut-être exécuté en quelques secondes) : elle
// affiche « en attente de confirmation du téléphone » et relit la liste.
import type { Command, CommandReceipt, CommandStatus, DeviceMode, DeviceStatus, LocationSettings } from "./types";

/** Codes de résultat connus (CommandPolicy côté appareil, 0035 côté serveur). */
export const COMMAND_RESULT_CODES = [
  "paused", "paused_supervision_stopped", "resumed", "screen_locked", "paused_no_device_admin",
  "overlay_permission_missing", "ringing", "ring_blocked_dnd", "ring_failed", "message_shown",
  "notifications_off", "position_sent", "location_sharing_off", "location_permission_denied",
  "location_unavailable", "position_upload_failed", "supervision_not_visible", "supervision_stopped",
  "expired_on_device", "expired_before_delivery", "expired_before_execution", "unsupported_command",
  // Tour 1 de revue (PR #32) : nouveaux comptes rendus de l'appareil.
  "location_needs_app_open", "lock_supervision_stopped", "ring_in_call", "ring_supervision_stopped",
  // Tour 3 : « Verrouiller » pendant un appel téléphonique, plus le temps d'attendre.
  "lock_in_call",
  // LOT 17 : « Actualiser maintenant » (refresh_report).
  "report_sent", "report_failed",
  // LOT 18 : « Mettre à jour maintenant » (nouvelle vérification lancée sur le téléphone).
  "update_check_started",
  // LOT 19 : message Important (plein écran, différé, repli) et « Arrêter la sonnerie ».
  "message_fullscreen", "message_waiting", "message_priority_notification",
  "message_notification_fallback",
  "ring_stopped", "ring_not_ringing",
] as const;
export type CommandResultCode = (typeof COMMAND_RESULT_CODES)[number];

/** Résultats « exécutée, mais pas comme demandé » : à signaler au parent. */
const DEGRADED: readonly CommandResultCode[] = [
  "paused_no_device_admin", "paused_supervision_stopped", "message_priority_notification",
  "message_notification_fallback"];

/**
 * Statut AFFICHÉ : celui de la base, ou `awaiting_report` = date limite passée
 * depuis la dernière lecture, compte rendu pas encore relu.
 */
export type CommandDisplayStatus = CommandStatus | "awaiting_report";

export interface CommandView {
  /** Statut à afficher (peut différer du statut en base : expiration déduite). */
  status: CommandDisplayStatus;
  /** Raison connue à afficher en clair, ou null. */
  reason: CommandResultCode | null;
  /** warn = échec, expirée ou exécution dégradée ; ok = exécutée ; wait = en cours. */
  tone: "ok" | "warn" | "wait" | "muted";
}

/** La commande peut-elle encore changer (attente du téléphone ou de son compte rendu) ? */
export function isOpenCommand(status: CommandDisplayStatus): boolean {
  return status === "pending" || status === "delivered" || status === "awaiting_report";
}

/**
 * @param nowMs       heure courante (horloge de la page).
 * @param fetchedAtMs heure à laquelle la ligne a été LUE (début de la requête) ;
 *                    par défaut `nowMs` (ligne lue à l'instant).
 */
export function commandView(
  c: Pick<Command, "status" | "expires_at" | "result_code">, nowMs: number, fetchedAtMs: number = nowMs,
): CommandView {
  const known = (COMMAND_RESULT_CODES as readonly string[]).includes(c.result_code ?? "")
    ? (c.result_code as CommandResultCode) : null;
  const open = c.status === "pending" || c.status === "delivered";
  const expiresAt = Date.parse(c.expires_at);
  if (open && !Number.isNaN(expiresAt)) {
    // Encore ouverte À LA LECTURE alors que la date limite était passée : aucun
    // compte rendu n'est arrivé à temps (le serveur la marquera expirée).
    if (expiresAt <= fetchedAtMs) {
      return {
        status: "expired",
        reason: c.status === "pending" ? "expired_before_delivery" : "expired_before_execution",
        tone: "warn",
      };
    }
    // Échue depuis la lecture : on ne sait pas encore (jamais « expirée » à tort).
    if (expiresAt <= nowMs) return { status: "awaiting_report", reason: null, tone: "wait" };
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

/** Relève rapide juste après l'envoi, puis plus espacée. */
export const COMMAND_POLL_FAST_MS = 5_000;
export const COMMAND_POLL_SLOW_MS = 10_000;
export const COMMAND_POLL_FAST_FOR_MS = 2 * 60_000;

/**
 * Délai avant la prochaine relecture des commandes, ou null = plus rien à suivre.
 * Seules les commandes OUVERTES à l'affichage sont suivies : une ligne échue à la
 * dernière lecture (serveur sans passe d'expiration) n'entretient pas de relève
 * sans fin. Une relève est forcée juste après chaque date limite à venir.
 */
export function commandPollDelay(
  cmds: readonly Pick<Command, "status" | "expires_at" | "result_code" | "created_at">[],
  nowMs: number, fetchedAtMs: number | null,
): number | null {
  if (fetchedAtMs == null) return null;
  let delay: number | null = null;
  for (const c of cmds) {
    const v = commandView(c, nowMs, fetchedAtMs);
    if (!isOpenCommand(v.status)) continue;
    const created = Date.parse(c.created_at);
    let d = !Number.isNaN(created) && nowMs - created < COMMAND_POLL_FAST_FOR_MS
      ? COMMAND_POLL_FAST_MS : COMMAND_POLL_SLOW_MS;
    if (v.status === "awaiting_report") d = COMMAND_POLL_FAST_MS;
    const expiresAt = Date.parse(c.expires_at);
    if (v.status !== "awaiting_report" && !Number.isNaN(expiresAt)) {
      d = Math.min(d, Math.max(500, expiresAt - nowMs + 500));
    }
    delay = delay == null ? d : Math.min(delay, d);
  }
  return delay;
}

/** Durées de pause proposées (minutes) ; null = jusqu'à « Reprendre ». */
export const PAUSE_DURATIONS: readonly (number | null)[] = [null, 15, 30, 60];

/**
 * Charge utile d'une commande de pause (durée seulement). Le message du parent
 * part dans une commande `message` SÉPARÉE (messagePayload) : joint à la pause ou
 * au verrouillage, il n'était affiché nulle part sur le téléphone.
 */
export function pausePayload(minutes: number | null): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  if (minutes != null) payload.duration_minutes = minutes;
  return payload;
}

/** Longueur maximale d'un message (PauseTimer.MAX_MESSAGE côté appareil). */
export const MESSAGE_MAX = 500;

/**
 * LOT 19 — Niveau d'un message : « important » = en grand au milieu de l'écran du
 * téléphone, avec un son court et « J'ai lu » ; « normal » = notification, comme
 * avant. Important par défaut (le parent veut être vu).
 */
export const MESSAGE_LEVELS = ["important", "normal"] as const;
export type MessageLevel = (typeof MESSAGE_LEVELS)[number];
export const DEFAULT_MESSAGE_LEVEL: MessageLevel = "important";

/** Charge utile d'une commande `message`, ou null si le texte est vide. */
export function messagePayload(
  text: string, level: MessageLevel = DEFAULT_MESSAGE_LEVEL,
): { message: string; level: MessageLevel } | null {
  const clean = text.trim();
  return clean ? { message: clean.slice(0, MESSAGE_MAX), level } : null;
}

/** Niveau d'une commande `message` envoyée (sans niveau : « normal », consoles d'avant le LOT 19). */
export function messageLevelOf(c: Pick<Command, "type" | "payload">): MessageLevel | null {
  if (c.type !== "message") return null;
  return c.payload?.level === "important" ? "important" : "normal";
}

/**
 * Accusé de l'appareil joint à la commande (PostgREST rend un objet pour une
 * relation un-à-un, un tableau sinon ; absent avant la migration 0066).
 */
export function receiptOf(c: Pick<Command, "command_receipts">): CommandReceipt | null {
  const r = c.command_receipts;
  if (!r) return null;
  return Array.isArray(r) ? (r[0] ?? null) : r;
}

/** Comptes rendus d'une appli enfant qui sait afficher un message Important en grand (LOT 19). */
const IMPORTANT_MESSAGE_CODES: readonly string[] = ["message_fullscreen", "message_waiting", "message_priority_notification"];

/**
 * « Lu à … » / « Pas encore lu » d'un message IMPORTANT affiché sur le téléphone
 * (le message Normal, une notification, n'a pas de bouton « J'ai lu »).
 * `legacy` : appli enfant d'avant le LOT 19 — le message est parti en simple
 * notification, il n'y aura jamais d'accusé de lecture (et on ne l'attend pas).
 * `fallback` : appli à jour, mais l'affichage en grand n'a pas pu être préparé
 * (stockage sécurisé indisponible) : simple notification, pas d'accusé non plus.
 * null : rien à dire (pas un message Important, ou pas encore affiché).
 */
export function messageReadView(
  c: Pick<Command, "type" | "payload" | "status" | "result_code" | "command_receipts">,
): { state: "read"; at: string } | { state: "unread" } | { state: "legacy" } | { state: "fallback" } | null {
  if (messageLevelOf(c) !== "important") return null;
  const readAt = receiptOf(c)?.read_at;
  if (readAt) return { state: "read", at: readAt };
  if (c.status !== "acked") return null;
  if (c.result_code === "message_notification_fallback") return { state: "fallback" };
  return IMPORTANT_MESSAGE_CODES.includes(c.result_code ?? "") ? { state: "unread" } : { state: "legacy" };
}

/** Durée maximale d'une sonnerie (RingPolicy.MAX_MS côté appareil). */
export const RING_MAX_MS = 60_000;
/** Marge (relève, horloges) avant de dire « terminée » sans accusé de fin. */
const RING_END_SLACK_MS = 20_000;

/** Raisons de fin rapportées par le téléphone. Aucune ne nomme un appel (confidentialité) :
 *  un appel ou le composeur au premier plan arrête la sonnerie en « other ». */
export const RING_END_REASONS = ["child_button", "child_key", "parent", "timeout", "other"] as const;
export type RingEndReason = (typeof RING_END_REASONS)[number];

/**
 * État d'une commande « Faire sonner » (LOT 19) :
 *   - ringing : le téléphone sonne (lancée, pas encore d'accusé de fin, moins d'une minute) ;
 *   - stopped : arrêtée, avec la raison rapportée par le téléphone ;
 *   - ended   : plus d'une minute sans accusé (la sonnerie s'arrête toujours seule) ;
 *   - null    : pas une sonnerie lancée (en attente, refusée, expirée…).
 */
export function ringView(
  c: Pick<Command, "type" | "status" | "result_code" | "acked_at" | "command_receipts">, nowMs: number,
): { state: "ringing" } | { state: "stopped"; reason: RingEndReason } | { state: "ended" } | null {
  if (c.type !== "ring" || c.status !== "acked" || c.result_code !== "ringing") return null;
  const r = receiptOf(c);
  if (r?.ring_end_reason) {
    const reason = (RING_END_REASONS as readonly string[]).includes(r.ring_end_reason)
      ? (r.ring_end_reason as RingEndReason) : "other";
    return { state: "stopped", reason };
  }
  const acked = c.acked_at ? Date.parse(c.acked_at) : NaN;
  if (Number.isNaN(acked) || nowMs - acked > RING_MAX_MS + RING_END_SLACK_MS) return { state: "ended" };
  return { state: "ringing" };
}

/** Une sonnerie demandée il y a moins de 2 min peut encore partir (relève ~15 s). */
const RING_OPEN_FOR_MS = 2 * 60_000;

/**
 * Téléphone dont il faut arrêter la sonnerie (bouton « Arrêter la sonnerie »), ou
 * null. Par appareil : sa dernière commande sonnerie / arrêt ; s'il sonne, ou si une
 * sonnerie vient de lui être demandée sans compte rendu, et qu'aucun arrêt n'est déjà
 * en route pour LUI. Plusieurs : le plus récent. L'arrêt part vers CE téléphone,
 * quel que soit celui sélectionné dans la carte.
 */
export function ringToStop(
  cmds: readonly Pick<Command, "type" | "device_id" | "status" | "result_code" | "acked_at" | "created_at" | "expires_at" | "command_receipts">[],
  nowMs: number, fetchedAtMs: number = nowMs,
): string | null {
  const newestByDevice = new Map<string, (typeof cmds)[number]>();
  for (const c of cmds) {
    if (c.type !== "ring" && c.type !== "ring_stop") continue;
    const prev = newestByDevice.get(c.device_id);
    if (!prev || Date.parse(c.created_at) > Date.parse(prev.created_at)) newestByDevice.set(c.device_id, c);
  }
  let best: { device: string; at: number } | null = null;
  for (const [device, c] of newestByDevice) {
    if (c.type !== "ring") continue;
    const created = Date.parse(c.created_at);
    const active = ringView(c, nowMs)?.state === "ringing"
      || (isOpenCommand(commandView(c, nowMs, fetchedAtMs).status) && !Number.isNaN(created) && nowMs - created < RING_OPEN_FOR_MS);
    if (active && (!best || created > best.at)) best = { device, at: created };
  }
  return best?.device ?? null;
}

/** Relecture pendant une sonnerie (fin attendue sous une minute). */
export const RING_POLL_MS = 5_000;
/** Relecture tant qu'un message Important récent n'est pas lu (« Lu à … »). */
export const READ_POLL_MS = 15_000;
/** Au-delà, on n'attend plus activement la lecture (la page relit au retour). */
export const READ_POLL_FOR_MS = 30 * 60_000;

/**
 * Délai avant de relire les accusés (sonnerie en cours, message Important pas
 * encore lu), ou null. Combiné avec commandPollDelay par la console.
 */
export function receiptPollDelay(
  cmds: readonly Pick<Command, "type" | "payload" | "status" | "result_code" | "acked_at" | "command_receipts">[],
  nowMs: number,
): number | null {
  let delay: number | null = null;
  for (const c of cmds) {
    if (ringView(c, nowMs)?.state === "ringing") delay = Math.min(delay ?? RING_POLL_MS, RING_POLL_MS);
    const read = messageReadView(c);
    const acked = c.acked_at ? Date.parse(c.acked_at) : NaN;
    if (read?.state === "unread" && !Number.isNaN(acked) && nowMs - acked < READ_POLL_FOR_MS) {
      delay = Math.min(delay ?? READ_POLL_MS, READ_POLL_MS);
    }
  }
  return delay;
}

/** Au-delà, un appareil qui relève ses commandes toutes les 15 s est « silencieux ». */
export const SILENT_AFTER_MS = 30 * 60_000;

/**
 * Dernier signal d'un appareil (devices.last_seen_at, mis à jour par la relève
 * des commandes), mesuré à l'heure où les appareils ont été LUS (`readAtMs`) :
 * une page restée ouverte sans relecture ne déclare jamais un téléphone
 * « silencieux » parce que l'horloge avance. « silent » : éteint, sans réseau,
 * supervision arrêtée… ou application désinstallée (Android ne prévient pas l'app,
 * elle ne peut rien envoyer : le silence est le seul indice).
 */
/** Les appareils sont relus chaque minute tant que la page est visible (tour 3, T1). */
export const DEVICES_REFRESH_MS = 60_000;

/**
 * Âge du dernier signal d'un téléphone À L'HEURE DE LECTURE des appareils (tour 3,
 * T1) — jamais à l'horloge de la page qui avance : sinon une page restée ouverte
 * affiche « il y a 2 h » alors que le téléphone relève toutes les 15 s. null = pas
 * de signal connu ou appareils pas encore lus. Jamais négatif (horloges décalées).
 */
export function signalAgeMs(lastSeenAt: string | null, readAtMs: number | null): number | null {
  const seen = lastSeenAt ? Date.parse(lastSeenAt) : NaN;
  if (Number.isNaN(seen) || readAtMs == null) return null;
  return Math.max(0, readAtMs - seen);
}

export function deviceSignal(lastSeenAt: string | null, readAtMs: number | null): "unknown" | "recent" | "silent" {
  const seen = lastSeenAt ? Date.parse(lastSeenAt) : NaN;
  if (Number.isNaN(seen) || readAtMs == null) return "unknown";
  return readAtMs - seen > SILENT_AFTER_MS ? "silent" : "recent";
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
 *
 * `device_admin_removed` : l'administrateur de l'appareil a été RETIRÉ — la ligne
 * la plus récente dit « non » ET une ligne plus ancienne du même appareil disait
 * « oui ». Un administrateur jamais activé ne déclenche aucune alerte. (Fenêtre :
 * les lignes lues, 200 au plus par enfant.)
 * `is_device_owner` : dernière valeur CONNUE (une ligne sans la colonne ne l'efface pas).
 */
export function latestStatusPerDevice(rows: readonly DeviceStatus[]): DeviceStatus[] {
  const newest = new Map<string, DeviceStatus>();
  const full = new Map<string, DeviceStatus>();
  const adminWasOn = new Set<string>();
  const owner = new Map<string, boolean>();
  const ever = new Map<string, Set<string>>();
  for (const r of rows) {
    // LOT 17 (#37) : autorisations vues accordées au moins une fois (« retirée » vs « pas encore accordée »).
    for (const k of ["perm_usage_access", "perm_overlay", "perm_notifications", "perm_location"] as const) {
      if (r[k] === true) {
        const set = ever.get(r.device_id) ?? new Set<string>();
        set.add(k);
        ever.set(r.device_id, set);
      }
    }
    const isNewest = !newest.has(r.device_id);
    if (isNewest) newest.set(r.device_id, r);
    if (!full.has(r.device_id) && !isReducedStatus(r)) full.set(r.device_id, r);
    if (!isNewest && r.perm_device_admin === true) adminWasOn.add(r.device_id);
    if (!owner.has(r.device_id) && r.is_device_owner != null) owner.set(r.device_id, r.is_device_owner);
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
      is_device_owner: owner.get(n.device_id) ?? null,
      device_admin_removed: n.perm_device_admin === false && adminWasOn.has(n.device_id),
      signal_at: n.captured_at,
      reduced: !f,
      perm_ever_granted: [...(ever.get(n.device_id) ?? [])].sort(),
    };
  });
}

/** Au-delà, la pastille « relevé il y a … » passe en ton neutre (relevé ancien). */
export const REPORT_FRESH_MS = 30 * 60_000;

/**
 * Pastille d'appareil du tableau de bord (S13) : la date d'un RELEVÉ COMPLET,
 * jamais celle d'une ligne réduite. Sans relevé complet : « aucun relevé, dernier
 * signal … », jamais en vert.
 */
export function deviceReportBadge(
  s: Pick<DeviceStatus, "captured_at" | "signal_at" | "reduced">, nowMs: number,
): { kind: "report" | "signal_only"; at: string; fresh: boolean } {
  if (s.reduced) return { kind: "signal_only", at: s.signal_at ?? s.captured_at, fresh: false };
  const at = Date.parse(s.captured_at);
  return { kind: "report", at: s.captured_at, fresh: !Number.isNaN(at) && nowMs - at < REPORT_FRESH_MS };
}

/**
 * Mode RÉEL d'un appareil (S2h) : « Renforcé » demandé à l'appairage mais l'app
 * n'est pas propriétaire de l'appareil (device_status.is_device_owner = false) →
 * `reinforced_inactive`. Inconnu (ancien client, null) → mode demandé, inchangé.
 */
export function deviceModeState(
  mode: DeviceMode | string, isDeviceOwner: boolean | null | undefined,
): "standard" | "reinforced" | "reinforced_inactive" | "other" {
  if (mode === "reinforced") return isDeviceOwner === false ? "reinforced_inactive" : "reinforced";
  return mode === "standard" ? "standard" : "other";
}

/**
 * « Demander la position » (S6) : inutile si le partage est coupé pour l'enfant
 * (le téléphone répondrait « partage désactivé »).
 * LOT 15 (W2) : le serveur donne à chaque enfant une ligne de réglage EXPLICITE,
 * « désactivé » par défaut (0052). Une absence de ligne (lecture en échec, ancien
 * serveur) ne promet donc pas une position : partage considéré coupé.
 */
export function locateAvailability(
  settings: Pick<LocationSettings, "enabled" | "mode"> | null,
): "ok" | "sharing_off" {
  if (!settings) return "sharing_off";
  return !settings.enabled || settings.mode === "off" ? "sharing_off" : "ok";
}

/** Diffusion de la position pendant un SOS : bornée à 15 min (MAX_SOS_LIVE_MS côté appareil). */
export const SOS_LIVE_WINDOW_MS = 15 * 60_000;
/** Sans nouvelle position SOS depuis ce délai, la console le dit (une toutes les 12 s attendue). */
export const SOS_SILENT_AFTER_MS = 2 * 60_000;
/** Tolérance d'horloge entre le début du SOS (serveur) et les positions (téléphone). */
const SOS_CLOCK_SLACK_MS = 60_000;

/**
 * Positions reçues pendant un SOS actif. `lastAt` : dernière position SOS de cet
 * épisode (source « sos », même appareil, après le déclenchement). `silentMs` :
 * temps écoulé depuis cette position (ou depuis le déclenchement s'il n'y en a
 * aucune). `state` :
 *   - receiving   : positions récentes (ou SOS qui vient de commencer) ;
 *   - silent      : plus rien depuis plus de 2 min — le téléphone ne peut peut-être
 *                   pas la partager (application fermée, localisation coupée) ;
 *   - window_over : la diffusion est allée au bout de ses 15 minutes ;
 *   - unknown     : début illisible.
 */
type SosRef = { started_at: string; device_id?: string | null };
type FixRef = { source: string; captured_at: string; device_id?: string | null };

/** Position diffusée pendant CET épisode SOS (source « sos », même appareil, après le début). */
export function isSosFixOf(sos: SosRef, f: FixRef): boolean {
  if (f.source !== "sos") return false;
  if (sos.device_id && f.device_id && f.device_id !== sos.device_id) return false;
  const started = Date.parse(sos.started_at);
  const at = Date.parse(f.captured_at);
  return !Number.isNaN(started) && !Number.isNaN(at) && at >= started - SOS_CLOCK_SLACK_MS;
}

export function sosPositionState(
  sos: SosRef, fixes: readonly FixRef[], nowMs: number,
): { lastAt: string | null; state: "receiving" | "silent" | "window_over" | "unknown"; silentMs: number } {
  const started = Date.parse(sos.started_at);
  if (Number.isNaN(started)) return { lastAt: null, state: "unknown", silentMs: 0 };
  let lastAt: string | null = null;
  let last = -Infinity;
  for (const f of fixes) {
    if (!isSosFixOf(sos, f)) continue;
    const at = Date.parse(f.captured_at);
    if (at <= last) continue;
    last = at; lastAt = f.captured_at;
  }
  const ref = lastAt ? last : started;
  const silentMs = Math.max(0, nowMs - ref);
  const windowEnd = started + SOS_LIVE_WINDOW_MS;
  if (nowMs > windowEnd && ref >= windowEnd - SOS_SILENT_AFTER_MS) return { lastAt, state: "window_over", silentMs };
  return { lastAt, state: silentMs > SOS_SILENT_AFTER_MS ? "silent" : "receiving", silentMs };
}
