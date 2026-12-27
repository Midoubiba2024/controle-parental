import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useI18n } from "../../i18n";
import {
  addDays, canShift, checkCustom, dayStart, oldestDay, periodOf, shiftPeriod, type CustomError, type Period,
} from "../../lib/trajets";
import { ic } from "../icons";

/**
 * Choix de la période des trajets : « Récent » (comme avant), un jour, une semaine,
 * un mois, ou deux dates. Jamais une date à venir, jamais plus de 90 jours en arrière.
 * `period` null : « Récent ».
 */
export function PeriodPicker({ period, today, onChange }: {
  period: Period | null;
  today: string;
  onChange: (period: Period | null) => void;
}) {
  const { t, fmt, locale } = useI18n();
  // Jour de référence quand on passe d'une sorte de période à l'autre : celui qu'on regardait.
  const anchor = period ? (period.to > today ? today : period.to) : today;
  const [draft, setDraft] = useState({ from: addDays(today, -6), to: today });
  const [customError, setCustomError] = useState<CustomError | null>(null);
  // Les deux dates suivent la période affichée (flèches, autre sorte de période).
  useEffect(() => {
    if (period?.kind === "custom") { setDraft({ from: period.from, to: period.to }); setCustomError(null); }
  }, [period?.kind, period?.from, period?.to]);

  const openCustom = () => {
    const from = period && period.kind !== "custom"
      ? (period.from < oldestDay(today) ? oldestDay(today) : period.from) : draft.from;
    const to = period && period.kind !== "custom" ? anchor : draft.to;
    const error = checkCustom(from, to, today);
    setDraft({ from, to });
    setCustomError(error);
    // Dates d'avant devenues impossibles (jour changé, page restée ouverte) : la semaine écoulée.
    onChange(error ? { kind: "custom", from: addDays(today, -6), to: today } : { kind: "custom", from, to });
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
  const kinds = ["day", "week", "month"] as const;
  return (
    <div className="period-picker">
      <div className="seg" role="group" aria-label={t("views.location.period.label")}>
        <button type="button" className={period === null ? "on" : ""} aria-pressed={period === null} onClick={() => onChange(null)}>
          {t("views.location.map.recent")}
        </button>
        {kinds.map((kind) => (
          <button type="button" key={kind} className={period?.kind === kind ? "on" : ""} aria-pressed={period?.kind === kind}
            onClick={() => onChange(periodOf(kind, anchor))}>
            {t(`views.location.period.${kind}`)}
          </button>
        ))}
        <button type="button" className={period?.kind === "custom" ? "on" : ""} aria-pressed={period?.kind === "custom"} onClick={openCustom}>
          {t("views.location.period.custom")}
        </button>
      </div>

      {period && period.kind !== "custom" && (
        <div className="period-nav">
          {/* Au bout (aujourd'hui, 90 jours), la flèche n'est jamais « disabled » : elle garde le focus du clavier, sans effet. */}
          <button type="button" className="icon-btn" aria-disabled={!canShift(period, -1, today)}
            aria-label={t(`views.location.period.previous.${period.kind}`)} title={t(`views.location.period.previous.${period.kind}`)}
            onClick={() => shift(-1)}>
            <ChevronLeft {...ic} className="flip-rtl" />
          </button>
          <strong className="period-label" aria-live="polite">{label}</strong>
          <button type="button" className="icon-btn" aria-disabled={!canShift(period, 1, today)}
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
