import { useAlertSubjects } from "../../lib/alertSubjects";
import { useStepValue, useAlertSource } from "../../lib/navigationSteps";
import { PeriodPicker } from "../PeriodPicker";
import { periodRange, type Period, PERIODS, daysBetween } from "../../lib/periods";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Blocks, LayoutGrid, Search } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { byApp, dailyTotals, totalInRange, type ObservationData } from "../../lib/observation";
import { uniqueActiveApps } from "../../lib/newApps";
import { holdPage } from "../../lib/pageActions";
import { steadyOrder } from "../../lib/pageLogic";
import { KNOWN_SERVICES_REVISED } from "../../lib/knownServices";
import { socialVideoDays, socialVideoSummary, type SocialVideoDay } from "../../lib/socialVideoApps";
import {
  appInitials, appLabelOf, categoryColor, categoryLabel, fmtDateTime,
  fmtDuration, fmtDurationShort, shiftDay,
} from "../../lib/format";
import { Trans, useI18n } from "../../i18n";
import { EmptyState, Tile, useShowMore } from "../Ui";
import { SocialVideoHelp } from "../SocialVideoHelp";
import { icSm } from "../icons";
import type { AppInventory } from "../../lib/types";

export function ApplicationsView({ obs, childId = null }: { obs: ObservationData; childId?: string | null }) {
  const { t, fmt } = useI18n();
  const { watch } = useAlertSubjects();
  const { inventory, devices, usage, anchorDay } = obs;
  const [socialAlertMinutes, setSocialAlertMinutes] = useState<number | null>(60);
  useEffect(() => {
    let active = true;
    if (!childId) { setSocialAlertMinutes(60); return; }
    void (async () => {
      const { data, error } = await supabase.from("access_policies")
        .select("social_video_alert_minutes").eq("child_id", childId).maybeSingle();
      if (!active || error) return;
      const v = (data as { social_video_alert_minutes?: number | null } | null)?.social_video_alert_minutes;
      setSocialAlertMinutes(v === undefined ? 60 : v);
    })();
    return () => { active = false; };
  }, [childId]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useStepValue<string | null>("apps.package", null);
  const detailRef = useRef<HTMLDivElement | null>(null);
  const pageRef = useRef<HTMLDivElement | null>(null);
  // Sur mobile (détail SOUS la liste), choisir une application amène son détail à l'écran.
  function select(pkg: string) {
    setSelected(pkg);
    if (!window.matchMedia("(max-width: 900px)").matches) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" }));
  }
  // Période PARTAGÉE par la liste et le détail (mêmes chiffres des deux côtés).
  const [period, setPeriod] = useState<Period>("today");
  const [picked, setPicked] = useStepValue<string | null>("apps.day", null);
  const range = periodRange(period, anchorDay);
  const span = daysBetween(range.from, range.to);
  const days = Array.from({ length: span }, (_, i) => shiftDay(range.from, i));
  const totals = dailyTotals(usage, days);
  const peak = Math.max(1, ...totals);
  const day = picked && days.includes(picked) ? picked : null;
  const from = day ?? range.from;
  const to = day ?? range.to;
  const count = day ? 1 : span;

  const usageByPkg = useMemo(() => new Map(byApp(usage, from, to).map((u) => [u.packageName, u])), [usage, from, to]);

  // Relue à chaque relevé pendant que le parent la lit : l'ordre ne change que par son geste (recherche,
  // période), ou une fois si les durées arrivent après la liste. Dédoublonnée par paquet (un enfant
  // avec plusieurs appareils ou un appareil ré-appairé ne voit chaque application qu'une seule fois).
  const activeApps = useMemo(() => uniqueActiveApps(inventory, devices), [inventory, devices]);
  const lastInstalled = useMemo(() => activeApps
    .filter((a) => a.installed_at && !a.is_system)
    .sort((a, b) => (b.installed_at ?? "").localeCompare(a.installed_at ?? ""))[0] ?? null, [activeApps]);
  const [steady] = useState(steadyOrder);
  const apps = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...activeApps]
      .filter((a) => !q || appLabelOf(a.app_label, a.package_name).toLowerCase().includes(q)
        || a.package_name.toLowerCase().includes(q))
      .sort((a, b) => (usageByPkg.get(b.package_name)?.ms ?? 0) - (usageByPkg.get(a.package_name)?.ms ?? 0)
        || appLabelOf(a.app_label, a.package_name).localeCompare(appLabelOf(b.app_label, b.package_name)));
    return steady(`${period} ${day} ${usageByPkg.size > 0} ${q}`, sorted, (a) => a.package_name);
  }, [activeApps, query, usageByPkg, period, day, steady]);

  const { visible, button, truncated } = useShowMore(apps);
  // La fiche suit une application, jamais un rang : la première à l'ouverture, puis celle que le parent choisit.
  const source = useAlertSource("app_inventory");
  const first = useRef<string | null>(null);
  if (!first.current && apps.length) first.current = (apps.find((app) => app.id === source.id) ?? apps[0]).package_name;
  const current = apps.find((a) => a.package_name === (selected ?? first.current)) ?? apps[0] ?? null;

  if (activeApps.length === 0) {
    return <div className="card"><EmptyState icon={Blocks}
      title={t("views.applications.emptyTitle")}
      hint={t("views.applications.emptyHint")} /></div>;
  }

  return (
    <div className="stack" ref={pageRef} style={{ gap: 20 }}>
      <div className="apps-top-bar">
        <div className="apps-installed-tile" data-testid="installed-apps-summary">
          <Tile
            label={t("views.overview.tiles.installedApps")}
            value={activeApps.length}
            icon={LayoutGrid}
            tone="plum"
            foot={lastInstalled && t("views.overview.tiles.lastInstalled", {
              app: appLabelOf(lastInstalled.app_label, lastInstalled.package_name),
              date: fmt.date(lastInstalled.installed_at!, { day: "numeric", month: "short" }),
            })}
          />
        </div>
        <PeriodPicker value={period} options={PERIODS} onChange={(next) => { setPicked(null); setPeriod(next); }} />
      </div>

      {span > 1 && <div className="card">
        <h3>{day ? fmt.dayFull(day) : t("views.applications.socialVideo.pickDayHint")}</h3>
        <div className="app-days" role="group" aria-label={t("views.screenTime.dailyTrend")}>
          {days.map((d, i) => (
            <button type="button" className="ghost" key={d} data-help="period" aria-pressed={day === d}
              aria-label={t("views.applications.day", { day: fmt.dayFull(d), duration: fmtDuration(totals[i]) })}
              onClick={() => setPicked(day === d ? null : d)}>
              <span style={{ height: Math.max(2, 60 * totals[i] / peak) }} />
              {fmt.date(new Date(d + "T12:00:00"), { day: "numeric", month: "numeric" })}
            </button>
          ))}
        </div>
      </div>}
      <div className="grid dash">
        <div className="card">
          <h2 style={{ marginBottom: 2 }}><Trans k="views.applications.listTitle" params={{ count: apps.length }}
            tags={{ muted: (c) => <span className="muted small">{c}</span> }} /></h2>
          <p className="card-sub" style={{ margin: "0 0 12px" }}>{count === 1 ? fmt.dayFull(to) : t("views.applications.listPeriod", { count })}</p>
          <div style={{ position: "relative", marginBottom: 10 }}>
            <Search {...icSm} size={18} style={{ position: "absolute", insetInlineStart: 14, insetBlockStart: 14, color: "var(--c-muted)" }} />
            <input type="search" aria-label={t("views.applications.searchPlaceholder")} placeholder={t("views.applications.searchPlaceholder")} value={query}
              onChange={(e) => { holdPage(pageRef.current); setQuery(e.target.value); }} style={{ width: "100%", paddingInlineStart: 42 }} />
          </div>
          <div className={truncated ? "truncated" : undefined}>
            {visible.map((a) => {
              const ms = usageByPkg.get(a.package_name)?.ms ?? 0;
              const active = current?.package_name === a.package_name;
              return (
                <button key={a.id} type="button" ref={active && source.id === a.id ? source.reveal : undefined}
                  className={`app-row${active ? " active" : ""}${active && source.id === a.id ? " step-source" : ""}`}
                  aria-pressed={active} onClick={() => select(a.package_name)}>
                  <span className="app-ic sm" aria-hidden="true" style={{ "--ic-color": categoryColor(a.category) } as CSSProperties}>
                    {appInitials(a.app_label, a.package_name)}
                  </span>
                  <span style={{ minWidth: 0 }}>
                    <div ref={watch({ kind: "new_app", child: a.child_id, id: a.id, at: a.first_seen_at, device: a.device_id })} className="nm" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {appLabelOf(a.app_label, a.package_name)}
                    </div>
                    <div className="meta">
                      {a.is_system
                        ? t("views.applications.categorySystem", { category: categoryLabel(a.category) })
                        : categoryLabel(a.category)}
                      {" · "}{t("views.applications.socialVideo.launches", { count: usageByPkg.get(a.package_name)?.launches ?? 0 })}
                    </div>
                  </span>
                  <span className="dur">{ms > 0 ? fmtDuration(ms) : t("common.none")}</span>
                </button>
              );
            })}
          </div>
          {button}
          {apps.length === 0 && <EmptyState title={t("views.applications.noMatch")} />}
        </div>

        <div ref={detailRef} className="scroll-anchor">
          {current && <AppDetail app={current} usage={usage} anchorDay={to} period={count} />}
        </div>
      </div>

      <SocialVideoCard childId={childId} usage={usage} from={from} to={to} period={count} key={from + to}
        alertMinutes={socialAlertMinutes} />
    </div>
  );
}

/* ------------------- Réseaux sociaux et vidéo, jour par jour (Lot A5) ------------------- */
/** Durée lisible pour A5 : « moins d'une minute » entre 1 ms et 59 s (au lieu de « 24 s »). */
function fmtSocialDuration(ms: number, t: ReturnType<typeof useI18n>["t"], zero = ""): string {
  if (ms <= 0) return zero || t("common.none");
  if (ms < 60_000) return t("views.applications.socialVideo.lessThanMinute");
  return fmtDuration(ms);
}

/**
 * Lot A5 — Applications de réseaux sociaux et de vidéo, jour par jour :
 *  - phrase de bilan en tête (totaux réseaux sociaux / vidéo + jour le plus chargé) ;
 *  - graphique 2 couleurs (7 jours ou période choisie) + même information en texte ;
 *  - toucher un jour ouvre son détail : UNE seule ligne par application ;
 *  - jours vides non listés dans les détails ; « moins d'une minute » sous 60 s ;
 *  - encadré « Jamais ce qui a été regardé » et guides officiels conservés.
 */
function SocialVideoCard({ childId, usage, from, to, period, alertMinutes }: {
  childId: string | null; usage: ObservationData["usage"]; from: string; to: string; period: number;
  alertMinutes: number | null;
}) {
  const { t, fmt } = useI18n();
  const { watch } = useAlertSubjects();
  const days = useMemo(() => socialVideoDays(usage, from, to), [usage, from, to]);
  const byDay = useMemo(() => new Map(days.map((d) => [d.day, d])), [days]);
  const summary = useMemo(() => socialVideoSummary(days), [days]);
  const chartDays = useMemo(() => Array.from({ length: period }, (_, i) => {
    const day = shiftDay(from, i);
    const d = byDay.get(day);
    return { day, socialMs: d?.socialMs ?? 0, videoMs: d?.videoMs ?? 0, ms: d?.ms ?? 0, hasData: !!d };
  }), [period, from, byDay]);
  const alertMs = alertMinutes != null && alertMinutes > 0 ? alertMinutes * 60_000 : 0;
  const chartMax = Math.max(1, alertMs, ...chartDays.map((d) => d.ms));
  const alertPct = alertMs > 0 ? Math.min(100, Math.round((alertMs / chartMax) * 100)) : 0;

  const [picked, setPicked] = useStepValue<string | null>(`apps.social.${from}.${to}`, null);
  const activeDay = picked ? byDay.get(picked) : null;
  const aggregate = useMemo(() => {
    const apps = new Map<string, SocialVideoDay["apps"][number]>();
    for (const d of days) for (const a of d.apps) {
      const row = apps.get(a.packageName);
      if (row) {
        row.ms += a.ms;
        row.launches += a.launches;
        row.lastUsedAt ??= a.lastUsedAt;
      } else apps.set(a.packageName, { ...a });
    }
    return [...apps.values()].sort((a, b) => b.ms - a.ms || b.launches - a.launches);
  }, [days]);

  const zero = t("views.applications.socialVideo.zeroMinutes");
  const summaryHead = period === 7
    ? t("views.applications.socialVideo.summaryWeek", {
        social: fmtSocialDuration(summary.socialMs, t, zero),
        video: fmtSocialDuration(summary.videoMs, t, zero),
      })
    : t("views.applications.socialVideo.summaryPeriod", {
        social: fmtSocialDuration(summary.socialMs, t, zero),
        video: fmtSocialDuration(summary.videoMs, t, zero),
      });
  const busiestWeekday = summary.busiestDay
    ? fmt.date(new Date(`${summary.busiestDay.day}T12:00:00`), period === 7 ? { weekday: "long" } : { weekday: "long", day: "numeric", month: "long" })
    : null;

  return (
    <div className="card" data-testid="social-video-apps">
      <h2 style={{ marginBottom: 2 }}>{t("views.applications.socialVideo.title")}</h2>
      <p className="card-sub" style={{ margin: "0 0 12px" }}>{t("views.applications.socialVideo.sub", { count: period })}</p>

      {days.length === 0 ? <EmptyState icon={Blocks} title={t("views.applications.socialVideo.empty")} /> : (
        <>
          <p ref={childId && period === 1 ? watch({ kind: "social_video_limit", child: childId, day: from, ms: days[0].ms }) : undefined} className="sv-summary" data-testid="social-video-summary">
            <strong>{summaryHead}</strong>
            {period > 1 && summary.busiestDay && busiestWeekday && (
              <>{" "}<span>{t("views.applications.socialVideo.summaryBusiest", {
                day: busiestWeekday, duration: fmtSocialDuration(summary.busiestDay.ms, t, zero),
              })}</span></>
            )}
          </p>

          <SocialVideoDayDetail apps={activeDay?.apps ?? aggregate} day={activeDay} />
          {period > 1 && <div className="sv-chart-wrap" data-testid="social-video-chart">
            <div className="legend" style={{ marginTop: 0 }}>
              <span className="it"><span className="sw" style={{ background: categoryColor("social") }} />{categoryLabel("social")}</span>
              <span className="it"><span className="sw" style={{ background: categoryColor("video") }} />{categoryLabel("video")}</span>
              {alertMinutes != null && alertMinutes > 0 && (
                <span className="it" data-testid="social-video-threshold">
                  <span className="sv-sw-line" aria-hidden="true" />
                  {t("views.applications.socialVideo.alertLine", { minutes: alertMinutes })}
                </span>
              )}
            </div>
            <div className="sv-bars" role="group" aria-label={t("views.applications.socialVideo.chartAria")}>
              {chartDays.map((c) => {
                const isSelected = activeDay?.day === c.day;
                const totalPct = c.ms > 0 ? Math.max(8, Math.round((c.ms / chartMax) * 100)) : 0;
                const socialPct = c.ms > 0 ? Math.round((c.socialMs / c.ms) * 100) : 0;
                const videoPct = c.ms > 0 ? 100 - socialPct : 0;
                const aria = c.hasData
                  ? t("views.applications.socialVideo.chartDayAria", {
                      day: fmt.dayFull(c.day),
                      social: fmtSocialDuration(c.socialMs, t, zero),
                      video: fmtSocialDuration(c.videoMs, t, zero),
                      total: fmtSocialDuration(c.ms, t, zero),
                    })
                  : t("views.applications.socialVideo.chartEmptyDayAria", { day: fmt.dayFull(c.day) });
                return (
                  <button key={c.day} ref={childId && c.hasData ? watch({ kind: "social_video_limit", child: childId, day: c.day, ms: c.ms }) : undefined} data-help="period" data-testid={`social-video-day-${c.day}`} type="button" className={`sv-bar-btn${isSelected ? " active" : ""}`}
                    disabled={!c.hasData} aria-pressed={isSelected} aria-label={aria}
                    onClick={() => c.hasData && setPicked(isSelected ? null : c.day)}>
                    <span className="sv-bar-val" aria-hidden="true">{c.ms > 0 ? fmtDurationShort(c.ms) : ""}</span>
                    <span className="sv-bar-track" aria-hidden="true">
                      {alertPct > 0 && <span className="sv-threshold-line" style={{ bottom: `${alertPct}%` }} />}
                      {totalPct > 0 && (
                        <span className="sv-bar-stack" style={{ height: `${totalPct}%` }}>
                          {videoPct > 0 && <span className="sv-seg" style={{ height: `${videoPct}%`, background: categoryColor("video") }} />}
                          {socialPct > 0 && <span className="sv-seg" style={{ height: `${socialPct}%`, background: categoryColor("social") }} />}
                        </span>
                      )}
                    </span>
                    <span className="sv-bar-x" aria-hidden="true">
                      {fmt.date(new Date(c.day + "T12:00:00"), { day: "numeric", month: "numeric" })}
                    </span>
                  </button>
                );
              })}
            </div>
            <details className="sv-text-fallback">
              <summary>{t("views.applications.socialVideo.textSummaryToggle")}</summary>
              <ul>
                {chartDays.filter((c) => c.hasData).map((c) => (
                  <li key={c.day}>
                    {t("views.applications.socialVideo.chartDayAria", {
                      day: fmt.dayFull(c.day),
                      social: fmtSocialDuration(c.socialMs, t, zero),
                      video: fmtSocialDuration(c.videoMs, t, zero),
                      total: fmtSocialDuration(c.ms, t, zero),
                    })}
                  </li>
                ))}
              </ul>
            </details>
          </div>}
        </>
      )}
      <p className="muted small" style={{ marginTop: 12 }}>
        {t("views.applications.socialVideo.listNote", {
          date: fmt.date(new Date(`${KNOWN_SERVICES_REVISED}T00:00:00`), { day: "numeric", month: "long", year: "numeric" }),
        })}
      </p>
      <SocialVideoHelp />
    </div>
  );
}

function SocialVideoDayDetail({ apps, day }: { apps: SocialVideoDay["apps"]; day?: SocialVideoDay | null }) {
  const { t, fmt } = useI18n();
  return (
    <section className="sv-detail" data-testid="social-video-detail">
      <h3>{day ? <>
        {fmt.dayFull(day.day)}{" "}
        <span className="muted small">{t("views.applications.socialVideo.dayTotal", { duration: fmtSocialDuration(day.ms, t) })}</span>
      </> : t("views.applications.totals")}</h3>
      <ul className="sv-app-list">
        {apps.map((a) => (
          <li key={a.packageName} className="sv-app-row" data-testid={`social-video-app-${a.packageName}`}>
            <span className="sv-app-main">
              <span className="sw" style={{ background: categoryColor(a.kind) }} aria-hidden="true" />
              <span className="sv-app-name">{appLabelOf(a.label, a.packageName)}</span>
              <span className="badge sv-app-kind">{categoryLabel(a.kind)}</span>
            </span>
            <span className="sv-app-meta">
              <strong className="sv-app-dur">{fmtSocialDuration(a.ms, t)}</strong>
              {a.launches > 0 && (
                <span className="muted small">{t("views.applications.socialVideo.launches", { count: a.launches })}</span>
              )}
              {a.lastUsedAt && (
                <span className="muted small">{t("views.applications.socialVideo.lastUsedShort", { when: day ? fmt.time(a.lastUsedAt) : fmtDateTime(a.lastUsedAt) })}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AppDetail({ app, usage, anchorDay, period }: {
  app: AppInventory; usage: ObservationData["usage"]; anchorDay: string; period: number;
}) {
  const { t, fmt } = useI18n();
  const to = anchorDay;
  const from = shiftDay(anchorDay, -(period - 1));
  const pkgUsage = useMemo(() => usage.filter((u) => u.package_name === app.package_name), [usage, app.package_name]);
  const total = totalInRange(pkgUsage, from, to);
  const launches = pkgUsage.filter((u) => u.day >= from && u.day <= to).reduce((s, u) => s + u.launch_count, 0);
  const lastUsedList = pkgUsage.filter((u) => u.day >= from && u.day <= to).map((u) => u.last_used_at).filter(Boolean).sort();
  const lastUsed = lastUsedList.length ? lastUsedList[lastUsedList.length - 1] : null;

  return (
    <div className="card">
      <div className="row" style={{ gap: 14, flexWrap: "nowrap" }}>
        <span className="app-ic lg" aria-hidden="true" style={{ "--ic-color": categoryColor(app.category) } as CSSProperties}>
          {appInitials(app.app_label, app.package_name)}
        </span>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ marginBottom: 2, overflowWrap: "anywhere" }}>{appLabelOf(app.app_label, app.package_name)}</h2>
          <div className="muted small" style={{ overflowWrap: "anywhere" }}>{app.package_name}</div>
        </div>
      </div>

      <div className="row" style={{ gap: 8, margin: "14px 0 4px" }}>
        <span className="badge"><span className="sw" style={{ background: categoryColor(app.category) }} />{categoryLabel(app.category)}</span>
        {app.is_system && <span className="badge">{t("views.applications.detail.systemApp")}</span>}
        {app.installed_at && <span className="badge">{t("views.applications.detail.installedOn", {
          date: fmt.date(app.installed_at, { day: "numeric", month: "long", year: "numeric" }),
        })}</span>}
      </div>

      <div className="grid cols-2" style={{ margin: "14px 0" }}>
        <div className="panel"><div className="tile-label">{t("views.applications.detail.time", { count: period })}</div><div className="tile-value" style={{ fontSize: 26 }}>{fmtDuration(total)}</div></div>
        <div className="panel"><div className="tile-label">{t("views.applications.detail.launches", { count: period })}</div><div className="tile-value" style={{ fontSize: 26 }}>{launches ? fmt.number(launches) : t("common.none")}</div></div>
      </div>

      {total === 0 && <EmptyState title={t("views.applications.detail.noUsage")} />}

      {lastUsed && <p className="muted small" style={{ marginTop: 12 }}>
        {t("views.applications.detail.lastUsed", { date: fmtDateTime(lastUsed) })}
      </p>}
    </div>
  );
}
