import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useI18n } from "../../i18n";
import { periodRange } from "../../lib/periods";
import {
  canShift, checkCustom, dayStart, oldestDay, periodOf, shiftPeriod, type CustomError, type Period,
} from "../../lib/trajets";
import { ic } from "../icons";

/**
 * Choix de la période des trajets sur la page Position & trajets (P1) :
 * aligné sur le modèle partagé (« Aujourd'hui » par défaut, « Hier », « Semaine »,
 * « Ce mois-ci », « De… à… ») tout en gardant « Récent » et la navigation par flèches.
 * `period` null : « Récent ».
 */
export function PeriodPicker({ period, today, onChange }: {
  period: Period | null;
  today: string;
  onChange: (period: Period | null) => void;
}) {
  const { t, fmt, locale } = useI18n();
  const yesterday = periodRange("yesterday", today).from;
  const last7 = periodRange("7d", today);
  // Jour de référence quand on passe d'une sorte de période à l'autre : celui qu'on regardait.
  const anchor = period ? (period.to > today ? today : period.to) : today;
  const [draft, setDraft] = useState({ from: last7.from, to: last7.to });
  const [customError, setCustomError] = useState<CustomError | null>(null);
  // Les deux dates suivent la période affichée (flèches, autre sorte de période).
  useEffect(() => {
    if (period?.kind === "custom") { setDraft({ from: period.from, to: period.to }); setCustomError(null); }
  }, [period?.kind, period?.from, period?.to]);

  const openCustom = () => {
    const multiDay = period != null && period.kind !== "custom" && period.from !== period.to;
    const from = multiDay
      ? (period.from < oldestDay(today) ? oldestDay(today) : period.from) : draft.from;
    const to = multiDay ? anchor : draft.to;
    const error = checkCustom(from, to, today);
    setDraft({ from, to });
    setCustomError(error);
    // Dates d'avant devenues impossibles (jour changé, page restée ouverte) : la semaine écoulée.
    onChange(error ? { kind: "custom", from: last7.from, to: last7.to } : { kind: "custom", from, to });
  };
  const editCustom = (patch: Partial<typeof draft>) => {
    const next = { ...draft, ...patch };
    const error = checkCustom(next.from, next.to, today);
    setDraft(next);
    setCustomError(error);
    if (!error) onChange({ kind: "custom", ...next });
  };

  const upper = (text: string) => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
  const label = !period || period.kind === "custom" ? null
    : period.kind === "day" ? fmt.dayFull(period.from)
      : period.kind === "week" ? t("views.location.period.weekLabel", {
        from: fmt.date(dayStart(period.from), { day: "numeric", month: "long" }),
        to: fmt.date(dayStart(period.to), { day: "numeric", month: "long", year: "numeric" }),
      })
        : upper(fmt.date(dayStart(period.from), { month: "long", year: "numeric" }));

  const shift = (dir: -1 | 1) => {
    if (period && canShift(period, dir, today)) onChange(shiftPeriod(period, dir));
  };

  const isToday = period?.kind === "day" && period.from === today;
  const isYesterday = period?.kind === "day" && period.from === yesterday;
  // « Ce mois-ci » : toujours le mois d'aujourd'hui, même en venant d'une semaine du mois d'avant.
  const thisMonth = periodOf("month", today);
  const isThisMonth = period?.kind === "month" && period.from === thisMonth.from;

  return (
    <div className="period-picker">
      <div className="seg screen-periods" role="group" aria-label={t("views.location.period.label")}>
        <button type="button" data-help="period" className={isToday ? "on" : ""} aria-pressed={isToday}
          onClick={() => onChange(periodOf("day", today))}>
          {t("views.screenTime.periods.today")}
        </button>
        <button type="button" data-help="period" className={isYesterday ? "on" : ""} aria-pressed={isYesterday}
          onClick={() => onChange(periodOf("day", yesterday))}>
          {t("views.screenTime.periods.yesterday")}
        </button>
        <button type="button" data-help="period" className={period?.kind === "week" ? "on" : ""} aria-pressed={period?.kind === "week"}
          onClick={() => onChange(periodOf("week", anchor))}>
          {t("views.location.period.week")}
        </button>
        <button type="button" data-help="period" className={isThisMonth ? "on" : ""} aria-pressed={isThisMonth}
          onClick={() => onChange(thisMonth)}>
          {t("views.screenTime.periods.month")}
        </button>
        <button type="button" data-help="period" className={period?.kind === "custom" ? "on" : ""} aria-pressed={period?.kind === "custom"}
          onClick={openCustom}>
          {t("views.screenTime.periods.custom")}
        </button>
        <button type="button" data-help="period" className={period === null ? "on" : ""} aria-pressed={period === null}
          onClick={() => onChange(null)}>
          {t("views.location.map.recent")}
        </button>
      </div>

      {period && period.kind !== "custom" && (
        <div className="period-nav">
          {/* Au bout (aujourd'hui, 90 jours), la flèche n'est jamais « disabled » : elle garde le focus du clavier, sans effet. */}
          <button type="button" className="icon-btn" data-help="period" aria-disabled={!canShift(period, -1, today)}
            aria-label={t(`views.location.period.previous.${period.kind}`)} title={t(`views.location.period.previous.${period.kind}`)}
            onClick={() => shift(-1)}>
            <ChevronLeft {...ic} className="flip-rtl" />
          </button>
          <strong className="period-label" aria-live="polite">{label}</strong>
          <button type="button" className="icon-btn" data-help="period" aria-disabled={!canShift(period, 1, today)}
            aria-label={t(`views.location.period.next.${period.kind}`)} title={t(`views.location.period.next.${period.kind}`)}
            onClick={() => shift(1)}>
            <ChevronRight {...ic} className="flip-rtl" />
          </button>
        </div>
      )}

      {period?.kind === "custom" && (
        <div className="period-custom">
          <div className="inline">
            <label className="fld">{t("views.location.period.customFrom")}
              <input type="date" value={draft.from} min={oldestDay(today)} max={today}
                aria-invalid={customError !== null} aria-describedby={customError ? "period-custom-error" : undefined}
                onChange={(e) => editCustom({ from: e.target.value })} />
            </label>
            <label className="fld">{t("views.location.period.customTo")}
              <input type="date" value={draft.to} min={oldestDay(today)} max={today}
                aria-invalid={customError !== null} aria-describedby={customError ? "period-custom-error" : undefined}
                onChange={(e) => editCustom({ to: e.target.value })} />
            </label>
          </div>
          {customError && (
            <p id="period-custom-error" className="msg error" role="alert">
              {customError === "too_old"
                ? t("views.location.period.errors.too_old", { date: fmt.date(dayStart(oldestDay(today)), { day: "numeric", month: "long", year: "numeric" }) })
                : t(`views.location.period.errors.${customError}`)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
