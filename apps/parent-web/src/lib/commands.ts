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

/** Comptes rendus d'un message affiché : les seuls qui portent un suffixe de son. */
const MESSAGE_SHOWN_CODES: readonly string[] = [
  "message_fullscreen", "message_waiting", "message_priority_notification",
  "message_notification_fallback", "message_shown"];

/**
 * LOT 29 — Ce que le téléphone a décidé pour le son EN RECEVANT le message (son compte
 * rendu part avant le son : la console ne dit jamais « son joué ») :
 *   - on      : son demandé et autorisé ;
 *   - off     : sans son, comme demandé ;
 *   - limited : son demandé, mais pas à l'arrivée du message. Le téléphone ne dit jamais
 *               pourquoi : la raison pourrait révéler un appel.
 */
export type MessageSoundResult = "on" | "off" | "limited";

/**
 * Sépare le suffixe de son (`_sound_on`, `_sound_off`, `_sound_limited`) du compte rendu
 * d'un message. SEUL endroit qui le connaît : toute comparaison et toute traduction se
 * font sur `code`, et un code suffixé n'entre ni dans COMMAND_RESULT_CODES ni au catalogue.
 */
export function splitResult(result: string | null | undefined): { code: string | null; sound: MessageSoundResult | null } {
  const found = /^(.+)_sound_(on|off|limited)$/.exec(result ?? "");
  return found && MESSAGE_SHOWN_CODES.includes(found[1])
    ? { code: found[1], sound: found[2] as MessageSoundResult }
    : { code: result ?? null, sound: null };
}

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

/**
 * LOT 29 — Heure du résultat d'une commande terminée : celle où le téléphone l'a reçue, ou sa
 * date limite si elle a expiré. Heures du serveur ; faute de mieux, celle de l'envoi.
 */
export function resultTimeMs(
  c: Pick<Command, "created_at" | "delivered_at" | "expires_at">, view: Pick<CommandView, "status">,
): number {
  return Date.parse(view.status === "expired" ? c.expires_at : c.delivered_at ?? c.created_at);
}

/**
 * Heure à laquelle le compte rendu du téléphone est ARRIVÉ (« Reçu à 14:32 ») : celle du serveur
 * (acked_at, 0094) ; à défaut, celle où l'application l'a lu.
 */
export function reportArrivalMs(c: { acked_at?: string | null }, readAtMs: number): number {
  const at = c.acked_at ? Date.parse(c.acked_at) : NaN;
  return Number.isNaN(at) ? readAtMs : at;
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
  const { code } = splitResult(c.result_code);
  const known = (COMMAND_RESULT_CODES as readonly string[]).includes(code ?? "")
    ? (code as CommandResultCode) : null;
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

/**
 * LOT 29 — Un bouton attend le téléphone 2 minutes au plus. La commande, elle, vit plus
 * longtemps (téléphone éteint : 2 heures pour « Pause », 7 jours pour « Reprendre »).
 */
export const COMMAND_WAIT_MS = 2 * 60_000;

/** Relève rapide tant que les boutons attendent, puis plus espacée. */
export const COMMAND_POLL_FAST_MS = 2_000;
export const COMMAND_POLL_SLOW_MS = 10_000;
export const COMMAND_POLL_FAST_FOR_MS = COMMAND_WAIT_MS;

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
/** Durée tapée par le parent : bornes de la base (0090), en minutes. */
export const PAUSE_MAX_MINUTES = 1440;

/** Texte du champ « Autre durée » → minutes entières permises, ou null. */
export function customPauseMinutes(text: string): number | null {
  const clean = text.trim();
  if (!/^\d{1,4}$/.test(clean)) return null;
  const minutes = Number(clean);
  return minutes >= 1 && minutes <= PAUSE_MAX_MINUTES ? minutes : null;
}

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
 * LOT 19 — Taille d'un message : « important » = « En grand », au milieu de l'écran du
 * téléphone, avec « J'ai lu » ; « normal » = « En petit », une notification. En grand par
 * défaut (le parent veut être vu). Les valeurs envoyées n'ont pas changé, seuls les
 * libellés de la console ont changé (LOT 29).
 */
export const MESSAGE_LEVELS = ["important", "normal"] as const;
export type MessageLevel = (typeof MESSAGE_LEVELS)[number];
export const DEFAULT_MESSAGE_LEVEL: MessageLevel = "important";
/** LOT 29 — « Avec son » / « Sans son » : réglage à part de la taille, avec son par défaut. */
export const DEFAULT_MESSAGE_SOUND = true;

export type MessagePayload = { message: string; level: MessageLevel; sound: boolean };

/** Charge utile d'une commande `message` (taille et son toujours écrits), ou null si le texte est vide. */
export function messagePayload(
  text: string, level: MessageLevel = DEFAULT_MESSAGE_LEVEL, sound: boolean = DEFAULT_MESSAGE_SOUND,
): MessagePayload | null {
  const clean = text.trim();
  return clean ? { message: clean.slice(0, MESSAGE_MAX), level, sound } : null;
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
  const { code, sound } = splitResult(c.result_code);
  if (IMPORTANT_MESSAGE_CODES.includes(code ?? "")) return { state: "unread" };
  // Un suffixe de son prouve une appli à jour : jamais « à mettre à jour » dans ce cas.
  return code === "message_notification_fallback" || sound ? { state: "fallback" } : { state: "legacy" };
}

/**
 * LOT 29 — Son d'un message AFFICHÉ : ce que le téléphone a décidé, ou `unsupported` =
 * appli enfant trop ancienne pour tenir compte du choix (elle ne le dit pas dans son compte
 * rendu ; la console ne promet alors ni son ni silence). null : rien à dire (message d'avant
 * ce choix, pas encore affiché, ou échec).
 */
export function messageSoundView(
  c: Pick<Command, "type" | "payload" | "status" | "result_code">,
): MessageSoundResult | "unsupported" | null {
  if (c.type !== "message" || c.status !== "acked" || typeof c.payload?.sound !== "boolean") return null;
  const { code, sound } = splitResult(c.result_code);
  return sound ?? (MESSAGE_SHOWN_CODES.includes(code ?? "") ? "unsupported" : null);
}

/** Durée maximale d'une sonnerie (RingPolicy.MAX_MS côté appareil). */
export const RING_MAX_MS = 60_000;
/** Marge (relève, horloges) avant de dire « terminée » sans accusé de fin. */
const RING_END_SLACK_MS = 20_000;

/** Raisons de fin rapportées par le téléphone. Aucune ne nomme un appel (confidentialité) :
 *  un appel ou le composeur au premier plan arrête la sonnerie en « other ». */
export const RING_END_REASONS = ["child_button", "child_key", "parent", "timeout", "other"] as const;
export type RingEndReason = (typeof RING_END_REASONS)[number];

/** Remise au téléphone il y a plus d'une minute (marge comprise) : une sonnerie s'arrête toujours seule. */
function ringTimeOver(c: Pick<Command, "delivered_at">, nowMs: number): boolean {
  const started = c.delivered_at ? Date.parse(c.delivered_at) : NaN;
  return Number.isNaN(started) || nowMs - started > RING_MAX_MS + RING_END_SLACK_MS;
}

/**
 * État d'une commande « Faire sonner » (LOT 19). Le début est l'heure à laquelle le
 * SERVEUR a remis la commande au téléphone (`delivered_at`, il sonne aussitôt), jamais
 * `acked_at` : l'horloge d'un téléphone peut être fausse (LOT 29, 40 s d'écart mesurées).
 *   - ringing : le téléphone sonne (lancée, pas encore d'accusé de fin, moins d'une minute) ;
 *   - stopped : arrêtée, avec la raison rapportée par le téléphone ;
 *   - ended   : plus d'une minute sans accusé (la sonnerie s'arrête toujours seule) ;
 *   - null    : pas une sonnerie lancée (en attente, refusée, expirée…).
 */
export function ringView(
  c: Pick<Command, "type" | "status" | "result_code" | "delivered_at" | "command_receipts">, nowMs: number,
): { state: "ringing" } | { state: "stopped"; reason: RingEndReason } | { state: "ended" } | null {
  if (c.type !== "ring" || c.status !== "acked" || c.result_code !== "ringing") return null;
  const r = receiptOf(c);
  if (r?.ring_end_reason) {
    const reason = (RING_END_REASONS as readonly string[]).includes(r.ring_end_reason)
      ? (r.ring_end_reason as RingEndReason) : "other";
    return { state: "stopped", reason };
  }
  return { state: ringTimeOver(c, nowMs) ? "ended" : "ringing" };
}

type RingRow = Pick<Command, "type" | "device_id" | "status" | "result_code" | "delivered_at" | "created_at" | "command_receipts">;

/** Le téléphone sonne, ou vient de recevoir l'ordre : il sonne aussitôt, son compte rendu suit (ou se perd). */
function isRinging(c: RingRow, nowMs: number): boolean {
  if (c.type === "ring" && c.status === "delivered") return !ringTimeOver(c, nowMs);
  return ringView(c, nowMs)?.state === "ringing";
}

/**
 * Téléphone dont il faut arrêter la sonnerie (bouton « Arrêter la sonnerie »), ou
 * null. Par appareil : sa dernière commande sonnerie / arrêt ; s'il SONNE et qu'aucun
 * arrêt n'est déjà en route pour LUI. Une sonnerie qu'il n'a pas encore reçue ne compte
 * pas (LOT 29) : le bouton suit l'état réel du téléphone. Plusieurs : le plus récent.
 * L'arrêt part vers CE téléphone, quel que soit celui sélectionné dans la carte.
 */
export function ringToStop(cmds: readonly RingRow[], nowMs: number): string | null {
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
    if (isRinging(c, nowMs) && (!best || created > best.at)) best = { device, at: created };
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
  cmds: readonly Pick<Command, "type" | "payload" | "status" | "result_code" | "delivered_at" | "command_receipts">[],
  nowMs: number,
): number | null {
  let delay: number | null = null;
  for (const c of cmds) {
    if (ringView(c, nowMs)?.state === "ringing") delay = Math.min(delay ?? RING_POLL_MS, RING_POLL_MS);
    const read = messageReadView(c);
    const shown = c.delivered_at ? Date.parse(c.delivered_at) : NaN;
    if (read?.state === "unread" && !Number.isNaN(shown) && nowMs - shown < READ_POLL_FOR_MS) {
      delay = Math.min(delay ?? READ_POLL_MS, READ_POLL_MS);
    }
  }
  return delay;
}

/* -----------------------------------------------------------------------------
   LOT 29 — Boutons de « Pause & verrouillage ». Tout se calcule sur des heures
   écrites par le SERVEUR (created_at, delivered_at, expires_at) comparées à une
   heure courante elle-même corrigée sur le serveur (clockOffsetMs).
   ----------------------------------------------------------------------------- */

/** Aller-retour au-delà duquel la mesure ne vaut rien (page mise en veille, réseau très lent). */
const CLOCK_MAX_ROUND_TRIP_MS = 10_000;

/**
 * Écart à AJOUTER à l'horloge du parent pour obtenir l'heure du serveur (réponse de
 * public.server_now(), supposée écrite au milieu de l'aller-retour), ou null si la réponse
 * est inutilisable (fonction absente du serveur, erreur, horloge changée en route) : on
 * garde alors l'écart précédent, 0 au départ.
 */
export function clockOffsetMs(sentMs: number, receivedMs: number, serverTime: unknown): number | null {
  if (typeof serverTime !== "string" || receivedMs < sentMs || receivedMs - sentMs > CLOCK_MAX_ROUND_TRIP_MS) return null;
  const server = Date.parse(serverTime);
  return Number.isNaN(server) ? null : Math.round(server - (sentMs + receivedMs) / 2);
}

/**
 * Téléphone visé par la carte : celui déjà visé (choisi par le parent, ou retenu au
 * premier affichage) tant qu'il est actif, sinon le premier. L'ordre des téléphones suit
 * leur dernier contact et s'inverse sans cesse : il ne doit jamais déplacer la cible.
 */
export function pickTarget(activeIds: readonly string[], kept: string | null): string | null {
  return kept != null && activeIds.includes(kept) ? kept : (activeIds[0] ?? null);
}

/** Ordre d'envoi, comme le serveur : created_at, puis id. Négatif : `a` a été envoyée avant `b`. */
function bySendTime(a: Pick<Command, "id" | "created_at">, b: Pick<Command, "id" | "created_at">): number {
  return (Date.parse(a.created_at) - Date.parse(b.created_at)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

type ButtonRow = Pick<Command, "id" | "type" | "device_id" | "status" | "result_code" | "created_at" | "expires_at">;

export interface ButtonCommand<C> {
  /** Dernière commande envoyée avec ce bouton à ce téléphone. */
  command: C;
  view: CommandView;
  /** Le téléphone n'a pas encore répondu : bouton désactivé (COMMAND_WAIT_MS au plus). */
  waiting: boolean;
  /** Toujours pas de réponse après COMMAND_WAIT_MS : bouton rendu, on le dit au parent. */
  overdue: boolean;
}

/** Dernière commande d'un bouton (types `types`) envoyée au téléphone `deviceId`, ou null. */
export function lastCommandOf<C extends ButtonRow>(
  cmds: readonly C[], deviceId: string, types: readonly Command["type"][], nowMs: number, fetchedAtMs: number,
): ButtonCommand<C> | null {
  let command: C | null = null;
  for (const c of cmds) {
    if (c.device_id === deviceId && types.includes(c.type) && (!command || bySendTime(c, command) > 0)) command = c;
  }
  if (!command) return null;
  const view = commandView(command, nowMs, fetchedAtMs);
  const open = isOpenCommand(view.status);
  // Heure illisible : jamais un bouton bloqué pour autant.
  const waiting = open && nowMs - Date.parse(command.created_at) < COMMAND_WAIT_MS;
  return { command, view, waiting, overdue: open && !waiting };
}

/** Message IDENTIQUE (texte, taille, son) encore en attente du téléphone : le serveur refuserait le second. */
export function samePendingMessage<C extends ButtonRow & Pick<Command, "payload">>(
  cmds: readonly C[], deviceId: string, payload: MessagePayload | null, nowMs: number, fetchedAtMs: number,
): C | null {
  if (!payload) return null;
  return cmds.find((c) => c.type === "message" && c.device_id === deviceId
    && commandView(c, nowMs, fetchedAtMs).status === "pending"
    && c.payload?.message === payload.message && c.payload?.level === payload.level && c.payload?.sound === payload.sound) ?? null;
}

/** Comptes rendus qui disent si le téléphone est en pause (« écran verrouillé » n'y change rien). */
export const PAUSE_RESULT_CODES = ["paused", "paused_supervision_stopped", "paused_no_device_admin", "resumed"] as const;

/**
 * Le téléphone est-il en pause ? Il ne le dit pas : on le DÉDUIT de ses comptes rendus.
 *   - paused  : `until` = fin d'une pause minutée, null = jusqu'à « Reprendre » ;
 *   - running : pas de pause ;
 *   - unknown : plus aucun compte rendu (commandes effacées, ou purgées après 30 jours), ou
 *               une commande reçue sans compte rendu a pu changer l'état.
 */
export type PauseView = { state: "paused"; until: string | null } | { state: "running" } | { state: "unknown" };

type PauseRow = Pick<Command, "id" | "type" | "device_id" | "status" | "result_code" | "payload" | "created_at" | "expires_at" | "acked_at">;

/** État après l'exécution d'une commande qui met en pause (« Pause », ou « Verrouiller » sans autorisation). */
function pausedBy(c: PauseRow, nowMs: number): PauseView {
  // Seule une pause minutée finit à `expires_at` ; sinon ce n'est que la limite d'envoi.
  if (c.type !== "pause" || c.payload?.duration_minutes == null) return { state: "paused", until: null };
  const end = Date.parse(c.expires_at);
  if (Number.isNaN(end)) return { state: "unknown" };
  return end <= nowMs ? { state: "running" } : { state: "paused", until: c.expires_at };
}

/**
 * Commandes dans l'ordre où le téléphone les a exécutées : celui de l'envoi, sauf pour
 * « Verrouiller », que le téléphone remet à plus tard pendant un appel. Un « Reprendre » envoyé
 * après peut donc être exécuté AVANT lui. On compare alors deux heures du même téléphone : son
 * horloge peut être fausse, l'ordre reste juste.
 */
function byExecution(own: PauseRow[]): PauseRow[] {
  const rows = [...own].sort(bySendTime);
  const ackedAt = (c: PauseRow) => (c.status === "acked" && c.acked_at ? Date.parse(c.acked_at) : NaN);
  for (const lock of rows.filter((c) => c.type === "lock_now" && !Number.isNaN(ackedAt(c)))) {
    const from = rows.indexOf(lock);
    let to = from;
    for (let i = from + 1; i < rows.length; i++) if (ackedAt(rows[i]) < ackedAt(lock)) to = i;
    if (to > from) { rows.splice(from, 1); rows.splice(to, 0, lock); }
  }
  return rows;
}

export function pauseView(cmds: readonly PauseRow[], deviceId: string, nowMs: number): PauseView {
  const own = cmds.filter((c) => c.device_id === deviceId && (c.type === "pause" || c.type === "resume" || c.type === "lock_now"));
  let view: PauseView = { state: "unknown" };
  for (const c of byExecution(own)) {
    if (c.status === "acked") {
      if (c.result_code === "resumed") view = { state: "running" };
      else if ((PAUSE_RESULT_CODES as readonly string[]).includes(c.result_code ?? "")) view = pausedBy(c, nowMs);
      continue;
    }
    // Reçue par le téléphone, sans compte rendu : peut-être exécutée. L'état n'est plus sûr,
    // sauf si l'exécution n'aurait rien changé.
    if (c.status !== "delivered" && c.result_code !== "expired_before_execution") continue;
    const executed: PauseView = c.type === "resume" ? { state: "running" } : pausedBy(c, nowMs);
    const same = executed.state === view.state
      && (executed.state !== "paused" || view.state !== "paused" || executed.until === view.until);
    if (!same) view = { state: "unknown" };
  }
  return view;
}

export interface PauseButton<C> {
  /** Ce que fera (ou ce que vient de demander) le bouton. */
  action: "pause" | "resume";
  pause: PauseView;
  last: ButtonCommand<C> | null;
  /** État inconnu : « Reprendre » reste accessible, un téléphone en pause doit toujours pouvoir être libéré. */
  resumeLink: boolean;
}

/** Bouton « Pause » ↔ « Reprendre » : suit l'état du téléphone, pas le dernier appui. */
export function pauseButton<C extends PauseRow>(
  cmds: readonly C[], deviceId: string | null, nowMs: number, fetchedAtMs: number,
): PauseButton<C> {
  if (deviceId == null) return { action: "pause", pause: { state: "unknown" }, last: null, resumeLink: false };
  const last = lastCommandOf(cmds, deviceId, ["pause", "resume"], nowMs, fetchedAtMs);
  const pause = pauseView(cmds, deviceId, nowMs);
  if (last?.waiting) return { action: last.command.type === "resume" ? "resume" : "pause", pause, last, resumeLink: false };
  return { action: pause.state === "paused" ? "resume" : "pause", pause, last, resumeLink: pause.state === "unknown" };
}

export interface RingButton<C> {
  action: "ring" | "stop";
  /** Téléphone concerné : celui qui sonne pour un arrêt, sinon celui visé par la carte. */
  device: string | null;
  last: ButtonCommand<C> | null;
}

/** Bouton « Faire sonner » ↔ « Arrêter la sonnerie » : suit la sonnerie réelle (ringToStop). */
export function ringButton<C extends ButtonRow & Pick<Command, "delivered_at" | "command_receipts">>(
  cmds: readonly C[], target: string | null, nowMs: number, fetchedAtMs: number,
): RingButton<C> {
  const lastOf = (device: string) => lastCommandOf(cmds, device, ["ring", "ring_stop"], nowMs, fetchedAtMs);
  const ringing = ringToStop(cmds, nowMs);
  if (ringing) {
    // Son compte rendu n'est peut-être pas arrivé : le parent peut déjà l'arrêter.
    const last = lastOf(ringing);
    return { action: "stop", device: ringing, last: last && { ...last, waiting: false } };
  }
  // Arrêt demandé, téléphone qui sonne encore : le bouton attend cette réponse.
  for (const c of cmds) {
    if (!isRinging(c, nowMs)) continue;
    const last = lastOf(c.device_id);
    if (last?.waiting && last.command.type === "ring_stop") return { action: "stop", device: c.device_id, last };
  }
  return { action: "ring", device: target, last: target == null ? null : lastOf(target) };
}

/** Nombre de commandes affichées dans l'historique (plus celles qui sont cochées). */
export const COMMANDS_SHOWN = 6;

/**
 * Commandes affichées : les plus récentes, PLUS celles que le parent a cochées pour les
 * effacer. Une commande qui arrive (relecture toutes les 2 s) ne vide plus sa sélection.
 */
export function shownCommands<C extends Pick<Command, "id">>(cmds: readonly C[], checked: ReadonlySet<string>): C[] {
  return cmds.filter((c, i) => i < COMMANDS_SHOWN || checked.has(c.id));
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
