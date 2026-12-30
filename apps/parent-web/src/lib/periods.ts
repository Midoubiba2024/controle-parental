import { shiftDay } from "./format";

export const PERIODS = ["today", "yesterday", "7d", "15d", "month", "30d"] as const;
export type Period = typeof PERIODS[number];
export type PeriodChoice = Period | "custom" | "all";

/** Jours civils inclus, ancrés sur le relevé pour l’usage et sur le calendrier local pour les événements. */
export function periodRange(period: Exclude<PeriodChoice, "all">, anchor: string, start = anchor, end = anchor) {
  const to = period === "yesterday" ? shiftDay(anchor, -1) : anchor;
  if (period === "custom") {
    const a = start && start < anchor ? start : anchor;
    const b = end && end < anchor ? end : anchor;
    return a <= b ? { from: a, to: b } : { from: b, to: a };
  }
  const from = period === "month" ? anchor.slice(0, 8) + "01"
    : period === "7d" || period === "15d" || period === "30d" ? shiftDay(to, 1 - parseInt(period, 10)) : to;
  return { from, to };
}

/** Nombre de jours inclus entre deux dates YYYY-MM-DD (au moins 1). */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T12:00:00Z`);
  const b = Date.parse(`${to}T12:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return 1;
  return Math.round((b - a) / 86_400_000) + 1;
}
