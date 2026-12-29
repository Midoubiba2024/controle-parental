// LOT 29 — Phrases sur une commande, communes aux boutons et à la liste des dernières commandes.
import { fmt, t } from "../../i18n";
import {
  COMMAND_RESULT_CODES, messageReadView, messageSoundView, ringView, type CommandResultCode, type CommandView,
} from "../../lib/commands";
import type { Command, CommandType } from "../../lib/types";

const TYPES: readonly CommandType[] = ["lock_now", "pause", "resume", "ring", "ring_stop", "message", "locate", "refresh_report", "update_app"];
const STATUSES: readonly CommandView["status"][] = ["pending", "delivered", "acked", "failed", "expired", "cancelled", "awaiting_report"];

/** Nom d'une commande (« Pause », « Arrêt de la sonnerie »…). */
export function commandName(c: Pick<Command, "type">): string {
  return TYPES.includes(c.type) ? t(`views.rules.commandType.${c.type}`) : c.type;
}

export function statusText(status: CommandView["status"]): string {
  return STATUSES.includes(status) ? t(`views.rules.instantControl.commandStatus.${status}`) : status;
}

/** Ce qui s'est réellement passé sur le téléphone, ou null (raison inconnue de cette version). */
export function resultText(c: Pick<Command, "type">, reason: CommandResultCode | null): string | null {
  if (!reason || !COMMAND_RESULT_CODES.includes(reason)) return null;
  return c.type === "refresh_report" && (reason === "supervision_not_visible" || reason === "supervision_stopped")
    ? t(`views.rules.instantControl.refreshResult.${reason}`)
    : t(`views.rules.instantControl.result.${reason}`);
}

/** État d'une sonnerie lancée, ou null. */
export function ringText(c: Command, nowMs: number): string | null {
  const ring = ringView(c, nowMs);
  if (!ring) return null;
  return t(`views.rules.instantControl.ringState.${ring.state === "stopped" ? ring.reason : ring.state}`);
}

/** Son d'un message affiché : précise qu'il parle du dernier message avec son heure (Lot A2e). */
export function soundText(c: Command): string | null {
  const sound = messageSoundView(c);
  if (!sound) return null;
  const when = fmt.time(c.delivered_at ?? c.created_at);
  return t(`views.rules.instantControl.soundResult.${sound}`, { when });
}

/** Lecture d'un message « En grand », ou null. */
export function readText(c: Command): string | null {
  const read = messageReadView(c);
  if (!read) return null;
  switch (read.state) {
    case "read": return t("views.rules.instantControl.readAt", { time: fmt.time(read.at) });
    case "unread": return t("views.rules.instantControl.notReadYet");
    case "fallback": return t("views.rules.instantControl.readFallback");
    case "legacy": return t("views.rules.instantControl.readLegacy");
  }
}
