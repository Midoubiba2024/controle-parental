import { useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  byApp, byCategory, dailyTotals, pctDelta, totalInRange, type ObservationData,
} from "../../lib/observation";
import {
  appLabelOf, categoryColor, categoryLabel, dayLabelFor, dayTick, dayTickMin, fmtDuration, fmtDurationShort, shiftDay,
} from "../../lib/format";
import { appLaunches } from "../../lib/appLaunches";
import { supabase } from "../../lib/supabase";
import { useReturnFocus } from "../../lib/focus";
import { errorMessage, useI18n } from "../../i18n";
import { CalendarDays, ChartColumn, ChartPie, MousePointerClick, Timer } from "lucide-react";
import { Bars, CategoryList, Donut, HBars, type Slice } from "../charts/ChartKit";
import { EmptyState, Tile } from "../Ui";
import { Modal } from "../Modal";
import { appCategoryIcon, ic } from "../icons";
import type { UsageDaily } from "../../lib/types";

type ScreenPeriod = "today" | "yesterday" | "7d" | "15d" | "month" | "30d" | "custom";
const PERIODS: readonly ScreenPeriod[] = ["today", "yesterday", "7d", "15d", "month", "30d", "custom"];

/** Nombre de jours inclus entre deux dates YYYY-MM-DD (au moins 1). */
function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T12:00:00Z`);
  const b = Date.parse(`${to}T12:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return 1;
  return Math.round((b - a) / 86_400_000) + 1;
}

export function ScreenTimeView({ obs }: { obs: ObservationData }) {
  const { t, fmt } = useI18n();
  const { usage, anchorDay } = obs;
  const [period, setPeriod] = useState<ScreenPeriod>("7d");
  const [customFrom, setCustomFrom] = useState(() => shiftDay(anchorDay, -6));
  const [customTo, setCustomTo] = useState(() => anchorDay);
  const [extraUsage, setExtraUsage] = useState<UsageDaily[] | null>(null);
  const [extraErr, setExtraErr] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const opener = useReturnFocus<HTMLButtonElement>(listOpen, { preventScroll: true });

  // Bornes [from, to] dérivées du jour de référence (données), pas du fuseau navigateur.
  const { from, to } = useMemo(() => {
    switch (period) {
      case "today": return { from: anchorDay, to: anchorDay };
      case "yesterday": {
        const y = shiftDay(anchorDay, -1);
        return { from: y, to: y };
      }
      case "7d": return { from: shiftDay(anchorDay, -6), to: anchorDay };
      case "15d": return { from: shiftDay(anchorDay, -14), to: anchorDay };
      case "month": return { from: `${anchorDay.slice(0, 8)}01`, to: anchorDay };
      case "30d": return { from: shiftDay(anchorDay, -29), to: anchorDay };
      case "custom": {
        const a = customFrom <= anchorDay ? customFrom : anchorDay;
        const b = customTo <= anchorDay ? customTo : anchorDay;
        return a <= b ? { from: a, to: b } : { from: b, to: a };
      }
    }
  }, [period, anchorDay, customFrom, customTo]);

  const span = daysBetween(from, to);
  const prevTo = shiftDay(from, -1);
  const prevFrom = shiftDay(from, -span);

  // Si la période personnalisée remonte au-delà des 60 jours déjà chargés, lecture à la demande.
  const childId = usage[0]?.child_id ?? obs.devices[0]?.child_id ?? null;
  const loadedSince = shiftDay(anchorDay, -60);
  const needsExtra = period === "custom" && prevFrom < loadedSince && childId != null;

  useEffect(() => {
    if (!needsExtra || !childId) { setExtraUsage(null); setExtraErr(null); return; }
    let active = true;
    setExtraErr(null);
    void supabase.from("usage_daily").select("*")
      .eq("child_id", childId).gte("day", prevFrom).lte("day", to)
      .order("day", { ascending: false })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) { setExtraErr(errorMessage(error)); return; }
        setExtraUsage((data ?? []) as UsageDaily[]);
      });
    return () => { active = false; };
  }, [needsExtra, childId, prevFrom, to]);

  const activeUsage = extraUsage ?? usage;

  const total = totalInRange(activeUsage, from, to);
  const prevTotal = totalInRange(activeUsage, prevFrom, prevTo);
  const delta = pctDelta(total, prevTotal);
  const avgPerDay = Math.round(total / span);

  // Graphique borné à 60 barres max pour rester lisible même sur une longue période personnalisée.
  const chartSpan = Math.min(span, 60);
  const days = Array.from({ length: chartSpan }, (_, i) => shiftDay(to, -(chartSpan - 1 - i)));
  const totals = dailyTotals(activeUsage, days);
  const barData: Slice[] = days.map((d, i) => ({
    // Libellé complet (aria-label, infobulle) + graduation courte de l'axe.
    key: d, label: dayLabelFor(d, chartSpan), tick: dayTick(d, chartSpan, i), tickMin: dayTickMin(d, chartSpan, i),
    value: totals[i], color: "var(--chart-bar)",
  }));

  const catMap = byCategory(activeUsage, from, to);
  const catSlices: Slice[] = [...catMap.entries()].sort((a, b) => b[1] - a[1])
    .map(([cat, ms]) => ({ key: cat, label: categoryLabel(cat), value: ms, color: categoryColor(cat) }));

  const apps = byApp(activeUsage, from, to);
  const appSlices: Slice[] = apps.slice(0, 10).map((a) => ({
    key: a.packageName, label: appLabelOf(a.label, a.packageName), value: a.ms, color: categoryColor(a.category),
  }));
  // La tuile et sa fenêtre : mêmes lignes, même total, écrit de la même façon.
  const launches = appLaunches(apps, (a) => appLabelOf(a.label, a.packageName));
  const launchesTotal = fmt.number(launches.total);

  const hasData = total > 0;

  const periodBtnLabel = (p: ScreenPeriod) => {
    switch (p) {
      case "today": return t("views.screenTime.periods.today");
      case "yesterday": return t("views.screenTime.periods.yesterday");
      case "7d": return t("views.screenTime.periodDays", { count: 7 });
      case "15d": return t("views.screenTime.periodDays", { count: 15 });
      case "month": return t("views.screenTime.periods.month");
      case "30d": return t("views.screenTime.periods.sinceMonth");
      case "custom": return t("views.screenTime.periods.custom");
    }
  };

  const fmtShortDate = (day: string) => fmt.date(new Date(`${day}T12:00:00`), { day: "numeric", month: "short" });
  const rangeSummary = period === "today" ? t("views.screenTime.periods.today").toLowerCase()
    : period === "yesterday" ? t("views.screenTime.periods.yesterday").toLowerCase()
      : period === "month" ? t("views.screenTime.periods.month").toLowerCase()
        : period === "30d" ? t("views.screenTime.periods.sinceMonth").toLowerCase()
          : period === "custom" ? t("views.screenTime.periods.customRange", { from: fmtShortDate(from), to: fmtShortDate(to) })
            : t("views.screenTime.periodDays", { count: span });

  const totalLabel = period === "7d" || period === "15d"
    ? t("views.screenTime.tiles.total", { days: span })
    : t("views.screenTime.tiles.totalPeriod", { period: rangeSummary });

  const modalPeriodLabel = period === "7d" || period === "15d" || period === "30d"
    ? t("views.screenTime.launches.period", { days: span })
    : t("views.screenTime.launches.periodRange", { period: rangeSummary });

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="stack" style={{ gap: 10 }}>
        <div className="seg screen-periods" role="group" aria-label={t("views.screenTime.dailyTrend")}>
          {PERIODS.map((p) => (
            <button key={p} type="button" className={period === p ? "on" : ""} aria-pressed={period === p}
              onClick={() => setPeriod(p)}>{periodBtnLabel(p)}</button>
          ))}
        </div>
        {period === "custom" && (
          <div className="screen-custom-range" data-testid="screen-custom-range">
            <label className="fld">
              <span>{t("views.screenTime.periods.from")}</span>
              <input type="date" value={customFrom} max={anchorDay}
                onChange={(e) => e.target.value && setCustomFrom(e.target.value)} />
            </label>
            <label className="fld">
              <span>{t("views.screenTime.periods.to")}</span>
              <input type="date" value={customTo} max={anchorDay}
                onChange={(e) => e.target.value && setCustomTo(e.target.value)} />
            </label>
          </div>
        )}
        {extraErr && <p className="msg error" style={{ margin: 0 }}>{extraErr}</p>}
      </div>

      <div className="grid cols-3 time-totals">
        <Tile label={totalLabel} value={fmtDuration(total)} icon={Timer}
          tone="accent" delta={{ pct: delta }} />
        <Tile label={t("views.screenTime.tiles.averagePerDay")} value={fmtDuration(avgPerDay)} icon={CalendarDays}
          tone="plum" />
        <Tile label={t("views.screenTime.tiles.appLaunches")} value={launches.total > 0 ? launchesTotal : t("common.none")}
          icon={MousePointerClick} tone="sand"
          open={launches.total > 0 ? { label: t("views.screenTime.launches.open"), onOpen: () => setListOpen(true), ref: opener } : undefined} />
      </div>
      {listOpen && (
        <Modal title={t("views.screenTime.tiles.appLaunches")} opener={opener} onClose={() => setListOpen(false)}>
          <p className="launches-period">{modalPeriodLabel}</p>
          <ul className="launches">
            {launches.rows.map((a) => {
              const Icon = appCategoryIcon(a.category);
              return (
                <li key={a.packageName}>
                  <span className="app-ic" style={{ "--ic-color": categoryColor(a.category) } as CSSProperties}><Icon {...ic} /></span>
                  <span className="l-app"><b>{appLabelOf(a.label, a.packageName)}</b><span>{categoryLabel(a.category)}</span></span>
                  <span className="l-use">
                    <b>{t("views.screenTime.launches.opened", { count: a.launches, n: fmt.number(a.launches) })}</b>
                    <span>{fmtDuration(a.ms)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="launches-total"><span>{t("views.screenTime.launches.total")}</span><b>{launchesTotal}</b></p>
        </Modal>
      )}

      <div className="card">
        <h2>{t("views.screenTime.dailyTrend")}</h2>
        {hasData ? <Bars data={barData} fmt={fmtDuration} valueFmt={fmtDurationShort} highlightKey={to} />
          : <EmptyState icon={ChartColumn} title={t("views.screenTime.noDataInPeriod")} />}
      </div>

      <div className="grid dash">
        <div className="card">
          <h2>{t("views.screenTime.byCategory")}</h2>
          {catSlices.length > 0 ? (
            <>
              <Donut data={catSlices} fmt={fmtDuration}
                center={{ primary: fmtDuration(total), secondary: rangeSummary }} />
              <CategoryList items={catSlices} fmt={fmtDuration} />
            </>
          ) : <EmptyState icon={ChartPie} title={t("views.screenTime.noActivity")} />}
        </div>
        <div className="card">
          <h2>{t("views.screenTime.topApps")}</h2>
          <HBars data={appSlices} fmt={fmtDuration} maxRows={10} />
        </div>
      </div>
    </div>
  );
}
