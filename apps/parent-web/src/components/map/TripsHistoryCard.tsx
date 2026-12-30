import { Route } from "lucide-react";
import { useI18n } from "../../i18n";
import { fmtDuration } from "../../lib/format";
import { PERIODS, type Period as SharedPeriod } from "../../lib/periods";
import { roundDistance, type TripSummary } from "../../lib/trajets";
import { PeriodPicker as SharedPeriodPicker } from "../PeriodPicker";
import { EmptyState, useShowMore } from "../Ui";
import { ic } from "../icons";

/**
 * P18 — Carte « Historique des trajets » en fin de page Position & trajets.
 * Calculée uniquement à partir des positions déjà gardées (stepsOf) : aucune
 * nouvelle collecte, aucun appel à un service extérieur (pas de recherche d'adresse).
 */
export function TripsHistoryCard({
  period,
  onPeriodChange,
  trips,
  loading,
  error,
  onRetry,
  selectedKey,
  onSelectTrip,
}: {
  period: SharedPeriod;
  onPeriodChange: (next: SharedPeriod) => void;
  trips: TripSummary[];
  loading: boolean;
  error: string | null;
  onRetry?: () => void;
  selectedKey: string | null;
  onSelectTrip: (trip: TripSummary) => void;
}) {
  const { t, fmt } = useI18n();
  const more = useShowMore(trips, 20);

  const fmtDist = (m: number) => {
    const r = roundDistance(m);
    return t(r.unit === "km" ? "views.location.answer.kilometers" : "views.location.answer.meters", {
      value: fmt.number(r.value),
    });
  };

  const zoneSummary = (trip: TripSummary) => {
    if (trip.fromZone && trip.toZone) {
      return t("views.location.tripsHistory.fromToZones", { from: trip.fromZone.name, to: trip.toZone.name });
    }
    if (trip.fromZone) return t("views.location.tripsHistory.fromZone", { zone: trip.fromZone.name });
    if (trip.toZone) return t("views.location.tripsHistory.toZone", { zone: trip.toZone.name });
    return t("views.location.tripsHistory.noZone");
  };

  return (
    <section className="card" id="trips-history" data-testid="trips-history-card" aria-labelledby="trips-history-title">
      <h2 id="trips-history-title">{t("views.location.tripsHistory.title")}</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        {t("views.location.tripsHistory.hint")} {t("views.location.tripsHistory.eraseNote")}
      </p>

      <div style={{ marginBottom: 12 }}>
        <SharedPeriodPicker value={period} options={PERIODS} onChange={onPeriodChange}
          label={t("views.location.tripsHistory.periodLabel")} />
      </div>

      {error ? (
        <p className="msg error" role="alert">
          {t("views.location.period.failed", { error })}{" "}
          {onRetry && <button type="button" className="link" onClick={onRetry}>{t("common.retry")}</button>}
        </p>
      ) : loading ? (
        <p className="muted small" role="status">{t("views.location.period.loading")}</p>
      ) : trips.length === 0 ? (
        <EmptyState icon={Route} title={t("views.location.tripsHistory.emptyTitle")}
          hint={t("views.location.tripsHistory.emptyHint")} />
      ) : (
        <>
          <ul className="trip-history-list">
            {more.visible.map((trip) => {
              const active = selectedKey === trip.key;
              return (
                <li key={trip.key}>
                  <button type="button" className={`trip-history-item${active ? " on" : ""}`}
                    data-help="trip_show" aria-pressed={active} onClick={() => onSelectTrip(trip)}>
                    <span className="trip-ic" aria-hidden="true"><Route {...ic} size={18} /></span>
                    <span className="trip-history-main">
                      <span className="trip-history-top">
                        <strong>{zoneSummary(trip)}</strong>
                        <span className="muted small">{fmt.dayFull(trip.day)}</span>
                      </span>
                      <span className="trip-history-meta muted small">
                        <span>{t("views.location.steps.span", { from: fmt.time(trip.from), to: fmt.time(trip.to) })}</span>
                        <span>{fmtDuration(trip.ms)}</span>
                        <span>{fmtDist(trip.distanceM)}</span>
                      </span>
                    </span>
                    <span className="visually-hidden">{t("views.location.steps.show")}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {more.button}
        </>
      )}
    </section>
  );
}
