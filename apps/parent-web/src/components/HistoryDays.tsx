import type { ReactNode } from "react";
import { useI18n } from "../i18n";
import { dayKey, localDayKey } from "../lib/format";

/** Regroupe les lignes déjà triées et filtrées, dans le calendrier du parent. */
export function HistoryDays<T>({ items, date, render }: {
  items: readonly T[]; date: (item: T) => string; render: (item: T) => ReactNode;
}) {
  const { t, fmt } = useI18n();
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = localDayKey(date(item));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }
  return <>{[...groups].map(([key, rows]) => (
    <section key={key} className="alerts-day-group history-day">
      <div className="alerts-day-row">
        <h3 className="alerts-day-head">{key === dayKey() ? t("views.alerts.dayToday")
          : key === dayKey(1) ? t("views.alerts.dayYesterday") : fmt.dayFull(key)}</h3>
        <span className="alerts-day-count">{rows.length}</span>
        <span className="alerts-day-rule" aria-hidden="true" />
      </div>
      <ul className="alert-list">{rows.map(render)}</ul>
    </section>
  ))}</>;
}
