import { labelMap, t } from "../i18n";
import { supabase } from "./supabase";

/** Bilan de la dernière semaine complète (week_summary, 0105) : l'enfant lit exactement les mêmes chiffres. */
export interface WeekSummary {
  week_start: string;
  days: number;
  avg_ms: number;
  previous_avg_ms: number | null;
  top_app: { package: string; label: string | null; ms: number };
  longest: { day: string; ms: number };
  shortest: { day: string; ms: number };
}

/** null : pas assez de relevés ; undefined : lecture impossible. */
export async function readWeekSummary(childId: string): Promise<WeekSummary | null | undefined> {
  const { data, error } = await supabase.rpc("week_summary", { p_child: childId });
  return error ? undefined : (data as WeekSummary | null);
}

/** En dessous de 5 minutes d'écart : « comme la semaine d'avant » (même seuil sur le téléphone). */
export function weekTrend(w: Pick<WeekSummary, "avg_ms" | "previous_avg_ms">): { kind: "alone" | "same" | "less" | "more"; diffMs: number } {
  if (w.previous_avg_ms == null) return { kind: "alone", diffMs: 0 };
  const diff = Math.round(w.avg_ms / 60_000) - Math.round(w.previous_avg_ms / 60_000);
  return { kind: Math.abs(diff) < 5 ? "same" : diff < 0 ? "less" : "more", diffMs: Math.abs(diff) * 60_000 };
}

/** Jours écrits en entier (0 = dimanche). */
export const DOW_NAMES: Readonly<Record<number, string>> = labelMap(
  ["0", "1", "2", "3", "4", "5", "6"] as const, (d) => t(`weekSummary.dow.d${d}`));
