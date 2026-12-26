// Réponse à une demande de l'enfant : logique PURE (scripts/test-logic-reponses.mjs).
// L'écriture est faite par le serveur en une transaction (RPC request_answer, 0099).
import type { AccessRequest } from "./types";

/** Longueur maximale de la raison. DOIT rester égale à celle de request_answer (0099). */
export const ANSWER_NOTE_MAX = 200;

export interface RequestAnswerChoice {
  approve: boolean;
  /** Minutes accordées (temps en plus, récompense). */
  minutes?: number;
  /** Application ou site : aujourd'hui seulement (vrai) ou pour toujours (faux). */
  today?: boolean;
  /** Raison donnée à l'enfant, vide si aucune. */
  note: string;
}

type Asked = Pick<AccessRequest, "kind" | "payload">;

/** Ce que le parent peut nuancer : les minutes, la durée de l'accord, ou rien (nouvelle appli). */
export function answerScope(req: Asked): "minutes" | "duration" | "once" {
  if (req.kind === "extra_time" || req.kind === "reward") return "minutes";
  return req.kind === "unblock_app" && req.payload?.reason === "new_app" ? "once" : "duration";
}

const MINUTES = [5, 10, 15, 20, 30, 45, 60, 90, 120];

/** Durées proposées : les habituelles et celle demandée (choisie d'avance). */
export function answerMinuteChoices(asked: unknown): { asked: number; values: number[] } {
  const n = Number(asked);
  const wanted = Number.isInteger(n) && n >= 1 && n <= 600 ? n : 15;
  return { asked: wanted, values: [...new Set([...MINUTES, wanted])].sort((a, b) => a - b) };
}

/** L'accord du jour est-il encore en vigueur ? [today] et [decidedDay] : jours locaux AAAA-MM-JJ. */
export function isActiveToday(req: Pick<AccessRequest, "status" | "answer">, decidedDay: string | null, today: string): boolean {
  return req.status === "approved" && req.answer?.today === true && req.answer.withdrawn !== true && decidedDay === today;
}

export type AnswerDetail = { kind: "none" } | { kind: "minutes"; minutes: number } | { kind: "today" } | { kind: "withdrawn" };

/** Ce que l'historique dit de l'accord (rien pour une demande tranchée avant 0099). */
export function answerDetail(req: Pick<AccessRequest, "status" | "answer">): AnswerDetail {
  if (req.status !== "approved" || !req.answer) return { kind: "none" };
  if (req.answer.today) return { kind: req.answer.withdrawn ? "withdrawn" : "today" };
  return typeof req.answer.minutes === "number" ? { kind: "minutes", minutes: req.answer.minutes } : { kind: "none" };
}
