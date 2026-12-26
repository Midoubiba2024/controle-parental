import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import { appLabelOf, fmtDuration } from "../lib/format";
import { DOW_NAMES, readWeekSummary, weekTrend, type WeekSummary } from "../lib/weekSummary";
import type { Child } from "../lib/types";
import { CardHead } from "./Ui";

/** Bilan de la semaine dernière en trois phrases ; l'enfant lit les mêmes chiffres. Absent s'il n'y en a pas. */
export function WeekSummaryCard({ child, readAt }: { child: Child; readAt: number | null }) {
  const { t, fmt } = useI18n();
  const day = readAt == null ? null : new Date(readAt).toDateString();   // une lecture par jour : le bilan change le lundi
  const [week, setWeek] = useState<WeekSummary | null>(null);
  useEffect(() => {
    let live = true;
    void readWeekSummary(child.id).then((w) => { if (live && w !== undefined) setWeek(w); });   // échec : le bilan affiché reste
    return () => { live = false; };
  }, [child.id, day]);
  if (!week) return null;

  const name = child.display_name;
  const trend = weekTrend(week);
  const dow = (day: string) => DOW_NAMES[new Date(`${day}T12:00:00`).getDay()];
  return (
    <section className="card stack-card" aria-labelledby="week-summary">
      <CardHead id="week-summary" title={t("weekSummary.title", { name })}
        sub={t("weekSummary.since", { date: fmt.date(`${week.week_start}T12:00:00`, { day: "numeric", month: "long" }) })} />
      <ul style={{ margin: 0, paddingInlineStart: 18, display: "grid", gap: 6 }}>
        <li>{t(`weekSummary.average.${trend.kind}`, { name, avg: fmtDuration(week.avg_ms), diff: fmtDuration(trend.diffMs) })}</li>
        <li>{t("weekSummary.topApp", { app: appLabelOf(week.top_app.label, week.top_app.package), duration: fmtDuration(week.top_app.ms) })}</li>
        <li>{t("weekSummary.days", { longest: dow(week.longest.day), longestTime: fmtDuration(week.longest.ms),
          shortest: dow(week.shortest.day), shortestTime: fmtDuration(week.shortest.ms) })}</li>
      </ul>
      <p className="muted small" style={{ margin: "10px 0 0" }}>{t("weekSummary.same", { name })}</p>
    </section>
  );
}
