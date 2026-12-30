import { useI18n } from "../i18n";
import { fmtAgo, fmtDatedTime } from "../lib/format";
import { episodeDuration, filterExplanation, type FilterEpisode } from "../lib/filterHistory";
import type { Child } from "../lib/types";

export function FilterHistory({ rows, children }: { rows: FilterEpisode[] | null; children: Child[] }) {
  const { t } = useI18n();
  if (!rows) return null;
  const groups = new Map<string, FilterEpisode[]>();
  for (const row of rows) {
    if (!groups.has(row.device_id)) groups.set(row.device_id, []);
    groups.get(row.device_id)!.push(row);
  }
  return (
    <details className="filter-history" data-testid="filter-history">
      <summary>{t("views.filtering.history.title")}</summary>
      {!rows.length && <p className="muted small">{t("views.filtering.history.empty")}</p>}
      {[...groups].map(([id, events]) => {
        const { devices, child_id } = events[0];
        const name = children.find((c) => c.id === child_id)?.display_name;
        return (
          <section key={id}>
            <h3><bdi>{name}</bdi> · <bdi>{devices?.label || devices?.model || t("views.filtering.status.device")}</bdi></h3>
            <ol>
              {events.map((e) => {
                const end = e.duration_seconds;
                const text = filterExplanation(e.reason);
                const result = end === null ? "pending" : e.recovery ?? "paused";
                return (
                  <li key={e.event_id}>
                    <time dateTime={e.received_at}>{fmtDatedTime(e.received_at)}</time>
                    <strong>{t(`views.filtering.history.return.${result}`)}</strong>
                    <div>{text.reason}</div>
                    {end === null ? <>
                      <div>{text.advice}</div>
                      <div className="muted small">{t("views.filtering.history.elapsed", { ago: fmtAgo(e.received_at) })}</div>
                    </> :
                      <div className="muted small">{t("views.filtering.history.end", {
                        duration: episodeDuration(end), at: fmtDatedTime(new Date(Date.parse(e.received_at) + end * 1000).toISOString()),
                      })}</div>}
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
    </details>
  );
}
