import { useStepValue } from "../../lib/navigationSteps";
import { PeriodPicker } from "../PeriodPicker";
import { periodRange, type Period, PERIODS } from "../../lib/periods";
import { lazy, Suspense, useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  ArrowRight, Battery, BatteryCharging, Check, ChevronRight, Clock3, Database, EyeOff, Globe, KeyRound, LayoutGrid, ShieldCheck, Smartphone, Timer,
} from "lucide-react";
import {
  byApp, byCategory, dailyTotals, totalForDay, type ObservationData,
} from "../../lib/observation";
import { socialVideoDays } from "../../lib/socialVideoApps";
import { serviceOfHost } from "../../lib/knownServices";
import { supabase } from "../../lib/supabase";
import { reportSensitiveView } from "../../lib/family";
import {
  appLabelOf, categoryColor, categoryLabel, dayLabelFor, dayTick, dayTickMin, fmtBytes,
  dayKey, fmtDuration, fmtDurationShort, shiftDay,
} from "../../lib/format";
import { dailyUsage, useDailyLimits } from "../../lib/rules";
import { useReturnFocus } from "../../lib/focus";
import { errorMessage, Trans, useI18n } from "../../i18n";
import { Bars, CategoryList, Donut, type Slice } from "../charts/ChartKit";
import { CardHead, EmptyState, Meter, Tile, ViewSkeleton } from "../Ui";
import { WeekSummaryCard } from "../WeekSummaryCard";
import { OverviewStrictWarning } from "../StrictWhitelist";
import { Modal } from "../Modal";
import { appCategoryIcon, ic, icSm } from "../icons";
import type { Child, DomainEvent } from "../../lib/types";
import type { ChildIdentity } from "../../lib/childIdentityUi";
import type { View } from "../Dashboard";
import type { Glance } from "../../lib/familyState";
import { GlanceState, KidCards } from "./FamilyGlance";

const WhoIsWhere = lazy(() => import("../map/WhoIsWhere").then((m) => ({ default: m.WhoIsWhere })));

export function OverviewView({ obs, child, children = [], identities, allMode = false, focusCardId = null, onCardFocused, viewerId, glance, onNavigate, onOpen, onOpenSos }: {
  obs: ObservationData;
  glance: Glance;
  /** Ouvre une page pour un enfant donné (ou sans en changer). */
  onOpen: (view: View, childId: string | null) => void;
  onOpenSos: (sosId: string) => void;
  child: Child;
  children?: readonly Child[];
  identities?: ReadonlyMap<string, ChildIdentity>;
  /** Accueil court sur « Tous » (à partir de 2 enfants). */
  allMode?: boolean;
  /** Carte enfant à refocaliser au retour sur « Tous ». */
  focusCardId?: string | null;
  onCardFocused?: () => void;
  viewerId?: string;
  onNavigate: (v: View) => void;
}) {
  const { t, fmt } = useI18n();
  const { usage, status, devices, anchorDay } = obs;
  const today = anchorDay;                 // jour de référence issu des données
  const todayMs = totalForDay(usage, today);
  const rulesFor = useDailyLimits(child.id, anchorDay);
  const days = Array.from({ length: 7 }, (_, i) => shiftDay(anchorDay, i - 6));
  const week = days.map((day) => {
    const rules = rulesFor(day);
    return rules && dailyUsage({ ...obs, anchorDay: day }, rules);
  });
  const daily = week[6];

  // --- Tendance « par rapport à hier » (aujourd'hui jusqu'ici, hier en journée
  // entière) : seulement si la veille a des données RÉELLES et si le dernier
  // relevé date de moins de 24 h (sinon l'appareil ne remonte plus rien :
  // comparaison trompeuse).
  const yesterday = shiftDay(anchorDay, -1);
  const hasYesterday = usage.some((u) => u.day === yesterday);
  // Une ligne réduite (signal de transparence, LOT 13d) n'est pas un relevé.
  const lastReading = status.filter((s) => !s.reduced)
    .reduce((max, s) => Math.max(max, new Date(s.captured_at).getTime() || 0), 0);
  const recent = lastReading > 0 && Date.now() - lastReading < 24 * 3_600_000;
  const diffMs = daily && week[5] && hasYesterday && recent ? daily.counted - week[5].counted : null;

  // --- 7 jours + limite quotidienne de chaque jour (si une limite existe).
  const totals = daily ? week.map((d) => d?.counted ?? 0) : dailyTotals(usage, days);
  const limitsMs = week.map((d) => d?.limit == null ? null : d.limit * 60_000);
  const hasLimit = limitsMs.some((l) => l != null);
  const barData: Slice[] = days.map((d, i) => ({
    key: d, label: dayLabelFor(d, 7), value: totals[i], color: "var(--chart-bar)",
    tick: dayTick(d, 7, i), tickMin: dayTickMin(d, 7, i),
  }));
  const daysWithData = totals.filter((v) => v > 0).length;
  const avg = daysWithData > 0 ? totals.reduce((s, v) => s + v, 0) / daysWithData : 0;
  const exceeded = week.filter((d) => d?.exceeded).length;
  const constantLimit = hasLimit && limitsMs.every((l) => l === limitsMs[0]) ? limitsMs[0] : null;

  // --- Catégories du jour.
  const catMap = byCategory(usage, today, today);
  const catSlices: Slice[] = [...catMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([cat, ms]) => ({ key: cat, label: categoryLabel(cat), value: ms, color: categoryColor(cat) }));

  const topApps = byApp(usage, today, today).slice(0, 5);
  const topMax = Math.max(1, ...topApps.map((a) => a.ms));

  // --- État de l'appareil (dernier relevé d'un appareil ACTIF).
  const liveDevices = devices.filter((d) => !d.revoked_at);
  const liveIds = new Set(liveDevices.map((d) => d.id));
  const st = status.find((s) => liveIds.has(s.device_id)) ?? null;
  const storageUsed = st?.storage_total_bytes && st?.storage_free_bytes != null
    ? st.storage_total_bytes - st.storage_free_bytes : null;

  // Accueil court sur « Tous » : ce qui demande l'attention, une carte par enfant, carte « Qui est où ».
  if (allMode && children.length >= 2) {
    return (
      <div className="stack overview overview-short" data-testid="overview-short">
        <GlanceState glance={glance} onOpen={onOpen} onOpenSos={onOpenSos} />
        <KidCards glance={glance} identities={identities} focusChildId={focusCardId} onFocusConsumed={onCardFocused}
          onChoose={(id) => onOpen("overview", id)} />
        {viewerId && (
          <Suspense fallback={<ViewSkeleton compact />}>
            <WhoIsWhere children={[...children]} viewerId={viewerId} identities={identities}
              onOpenChild={(id) => onOpen("location", id)} />
          </Suspense>
        )}
      </div>
    );
  }

  const hasDailyLimit = daily?.limit != null;
  const screenTimeLabel = hasDailyLimit
    ? (today === dayKey() ? t("views.overview.tiles.screenTimeToday") : t("views.overview.tiles.screenTimeDate", { date: fmt.dayFull(today) }))
    : (today === dayKey() ? t("views.overview.tiles.screenTimeNoLimitToday") : t("views.overview.tiles.screenTimeNoLimitDate", { date: fmt.dayFull(today) }));

  return (
    <div className="stack overview">
      <GlanceState glance={glance} onOpen={onOpen} onOpenSos={onOpenSos} />
      <OverviewStrictWarning child={child} refreshed={obs.fetchedAt} />
      {liveDevices.length === 0 ? (
        <section className="card no-device-card" data-testid="no-device-card">
          <div className="empty">
            <span className="empty-ic"><Smartphone {...ic} size={24} /></span>
            <h2 className="empty-title">{t("views.overview.noDeviceCard.title", { name: child.display_name })}</h2>
            <p className="empty-hint">{t("views.overview.noDeviceCard.hint")}</p>
            <button type="button" style={{ marginTop: 14 }} onClick={() => onNavigate("family")}>
              <KeyRound {...ic} size={18} />{t("views.overview.noDeviceCard.action")}
            </button>
            <p className="muted small" style={{ marginTop: 12 }}>{t("views.overview.noDeviceCard.reassure")}</p>
          </div>
        </section>
      ) : (
        <>
          <section className={`grid ${hasDailyLimit ? "cols-4" : "cols-3"}`} aria-label={t("views.overview.tilesLabel")}>
            <Tile label={screenTimeLabel} value={daily ? <span className="daily-pair">{daily.label}</span> : t("common.none")} icon={Clock3} tone="accent"
              foot={<>
                {daily && <div className="daily-meter">
                  {daily.limit == null ? t("views.rules.timeLimits.noLimit")
                    : <Meter value={daily.counted / 60000} max={daily.limit}
                        color={daily.exceeded ? "var(--c-danger)" : "var(--c-accent)"} />}
                  {daily.deviceNote && <span>{daily.deviceNote}</span>}
                  {daily.targeted.map(({ pkg, text }) => <span key={pkg}>{text}</span>)}
                  {daily.exempt > 0 && <span>{t("views.overview.tiles.exempt", { duration: fmtDuration(daily.exempt) })}</span>}
                </div>}
                {diffMs != null && (
                <>
                  <span className={`trend ${diffMs < 0 ? "down" : diffMs > 0 ? "up" : "flat"}`}>
                    {diffMs === 0 ? t("views.overview.trend.same")
                      : t(diffMs < 0 ? "views.overview.trend.less" : "views.overview.trend.more", { duration: fmtDuration(Math.abs(diffMs)) })}
                  </span>
                  <span className="trend-caption">{t("views.overview.trend.caption")}</span>
                </>
              )}</>} />
            {hasDailyLimit && (
              <Tile label={t("views.overview.tiles.totalScreenTime")} value={todayMs > 0 || daily ? fmtDuration(todayMs) : t("common.none")} icon={Timer} tone="plum"
                foot={daily && daily.exempt > 0
                  ? t("views.overview.tiles.totalScreenTimeExempt", { duration: fmtDuration(daily.exempt) })
                  : t("views.overview.tiles.totalScreenTimeSame")} />
            )}
            <Tile label={t("views.overview.tiles.battery")} icon={st?.is_charging ? BatteryCharging : Battery} tone="sage"
              value={st?.battery_level != null ? t("views.overview.tiles.batteryValue", { level: fmt.percent(st.battery_level) }) : t("common.none")}
              foot={st?.battery_level != null && (
                <>
                  <Meter value={st.battery_level} max={100} color="var(--c-good)" />
                  {st.is_charging != null && (
                    <span>{st.is_charging ? t("views.overview.tiles.charging") : t("views.overview.tiles.notCharging")}</span>
                  )}
                </>
              )} />
            <Tile label={t("views.overview.tiles.freeStorage")} value={fmtBytes(st?.storage_free_bytes ?? null)} icon={Database} tone="sand"
              foot={st && storageUsed != null && st.storage_total_bytes ? (
                <>
                  <Meter value={storageUsed} max={st.storage_total_bytes} color="var(--c-plum)" />
                  <span>{t("views.overview.storage.used", { used: fmtBytes(storageUsed), total: fmtBytes(st.storage_total_bytes) })}</span>
                </>
              ) : null} />
          </section>

          <div className="grid overview-charts">
            <section className="card stack-card" aria-labelledby="ov-7d">
              <CardHead id="ov-7d" title={t("views.overview.last7Days")}
                sub={avg > 0 ? t("views.overview.averagePerDay", { avg: fmtDuration(avg) }) : undefined}
                action={totals.some((v) => v > 0) && (
                  <div className="legend" style={{ marginTop: 0 }}>
                    <span className="it"><span className="sw" style={{ background: "var(--c-accent)" }} />{t("views.overview.legend.today")}</span>
                    <span className="it"><span className="sw" style={{ background: "var(--chart-bar)" }} />{t("views.overview.legend.previousDays")}</span>
                    {hasLimit && <span className="it"><span className="sw" style={{ background: "var(--chart-bar-over)" }} />{t("views.overview.legend.overLimit")}</span>}
                    {hasLimit && <span className="it"><span className="sw-line" />{t("views.overview.legend.dailyLimit")}</span>}
                  </div>
                )} />
              {daily?.deviceNote && <p className="card-sub">{t("views.overview.mostUsedDaily")}</p>}
              {totals.some((v) => v > 0) ? (
                <>
                  <Bars data={barData} fmt={fmtDuration} valueFmt={fmtDurationShort} highlightKey={today}
                    limits={hasLimit ? limitsMs : undefined} exceeded={week.map((d) => !!d?.exceeded)}
                    limitLabel={constantLimit != null ? <Trans k="views.overview.limitLabel" params={{ value: fmtDuration(constantLimit) }}
                      tags={{ l: (c) => <span style={{ display: "block" }}>{c}</span> }} /> : undefined} />
                  {hasLimit && (
                    <p className="card-sub card-foot">
                      {exceeded > 0 ? t("views.overview.limitExceeded", { count: exceeded }) : t("views.overview.limitNeverExceeded")}
                    </p>
                  )}
                </>
              ) : <EmptyState icon={Clock3} title={t("views.overview.noScreenTimeTitle")}
                    hint={t("views.overview.noScreenTimeHint")} />}
            </section>

            <section className="card" aria-labelledby="ov-cat">
              <CardHead id="ov-cat" title={t("views.overview.todayByCategory")}
                sub={daily && daily.exempt > 0
                  ? t("views.overview.categorySubtitleBreakdown", { counted: fmtDuration(daily.counted), exempt: fmtDuration(daily.exempt) })
                  : t("views.overview.categorySubtitle")} />
              {catSlices.length > 0 ? (
                <>
                  <Donut size={144} thickness={18} data={catSlices} fmt={fmtDuration}
                    center={{ primary: fmtDuration(todayMs), secondary: t("views.overview.donutTotal") }} />
                  <CategoryList items={catSlices} fmt={fmtDuration} />
                </>
              ) : <EmptyState icon={LayoutGrid} title={t("views.overview.noActivityToday")} />}
            </section>
          </div>

          <WeekSummaryCard child={child} readAt={obs.fetchedAt} />

          <section className="card stack-card" aria-labelledby="ov-apps">
            <CardHead id="ov-apps" title={t("views.overview.topAppsToday")} sub={t("views.overview.topAppsSubtitle")}
              action={<button type="button" className="link" onClick={() => onNavigate("apps")}>
                {t("views.overview.seeAllApps")}<ArrowRight {...icSm} className="flip-rtl" />
              </button>} />
            {topApps.length === 0 ? <EmptyState icon={LayoutGrid} title={t("views.overview.noActivityToday")} /> : (
              <ul className="app-list">
                {topApps.map((a) => {
                  const Icon = appCategoryIcon(a.category);
                  const color = categoryColor(a.category);
                  return (
                    <li key={a.packageName}>
                      <span className="app-ic" style={{ "--ic-color": color } as CSSProperties}><Icon {...ic} /></span>
                      <span className="nm-wrap">
                        <span className="nm">{appLabelOf(a.label, a.packageName)}</span>
                        <span className="meta">{categoryLabel(a.category)}</span>
                      </span>
                      <span className="bar-track" aria-hidden="true">
                        <span style={{ width: `${Math.max((a.ms / topMax) * 100, 3)}%`, background: color }} />
                      </span>
                      <span className="dur">{fmtDuration(a.ms)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <SocialWebOverviewCard obs={obs} child={child} viewerId={viewerId} onNavigate={onNavigate} />
        </>
      )}

      <TransparencyCard name={child.display_name} active={liveDevices.length > 0}
        onPrivacy={() => onNavigate("privacy")} />
    </div>
  );
}

/**
 * Accueil : réseaux sociaux & vidéo (depuis le temps d'écran) + sites internet
 * (chargés à la demande avec trace au journal), classés du plus utilisé au moins utilisé.
 */
function SocialWebOverviewCard({ obs, child, viewerId, onNavigate }: {
  obs: ObservationData;
  child: Child;
  viewerId?: string;
  onNavigate: (view: View) => void;
}) {
  const { t } = useI18n();
  const [period, setPeriod] = useStepValue<Period>("overview.period", "today", "filter");
  const [showSites, setShowSites] = useState(false);
  const [siteEvents, setSiteEvents] = useState<Pick<DomainEvent, "domain" | "action" | "occurred_at">[]>([]);
  const [sitesLoading, setSitesLoading] = useState(false);
  const [sitesErr, setSitesErr] = useState<string | null>(null);

  const { from, to } = periodRange(period, obs.anchorDay);

  // Réseaux sociaux & vidéo cumulés sur la période choisie, triés du plus utilisé au moins utilisé.
  const socialApps = useMemo(() => {
    const byPkg = new Map<string, { packageName: string; label: string | null; kind: "social" | "video"; ms: number }>();
    for (const day of socialVideoDays(obs.usage, from, to)) {
      for (const a of day.apps) {
        const cur = byPkg.get(a.packageName) ?? { packageName: a.packageName, label: a.label, kind: a.kind, ms: 0 };
        cur.ms += a.ms;
        if (!cur.label && a.label) cur.label = a.label;
        byPkg.set(a.packageName, cur);
      }
    }
    return [...byPkg.values()]
      .filter((a) => a.ms > 0)
      .sort((a, b) => b.ms - a.ms || appLabelOf(a.label, a.packageName).localeCompare(appLabelOf(b.label, b.packageName)))
      .slice(0, 8);
  }, [obs.usage, from, to]);
  const socialMax = Math.max(1, ...socialApps.map((a) => a.ms));

  // Changement d'enfant : on referme la liste des sites (page sensible propre à chaque enfant).
  useEffect(() => {
    setShowSites(false);
    setSiteEvents([]);
    setSitesErr(null);
  }, [child.id]);

  // Sites internet chargés uniquement après un clic explicite (journalisé comme page sensible).
  useEffect(() => {
    if (!showSites) return;
    let active = true;
    setSitesLoading(true);
    setSitesErr(null);
    const sinceIso = new Date(`${from}T00:00:00`).toISOString();
    void supabase.from("domain_events")
      .select("domain,action,occurred_at")
      .eq("child_id", child.id)
      .gte("occurred_at", sinceIso)
      .lt("occurred_at", new Date(`${shiftDay(to, 1)}T00:00:00`).toISOString())
      .order("occurred_at", { ascending: false })
      .limit(2000)
      .then(({ data, error }) => {
        if (!active) return;
        setSitesLoading(false);
        if (error) { setSitesErr(errorMessage(error)); return; }
        setSiteEvents((data ?? []) as Pick<DomainEvent, "domain" | "action" | "occurred_at">[]);
      });
    return () => { active = false; };
  }, [showSites, child.id, from, to]);

  const topSites = useMemo(() => {
    const acc = new Map<string, { site: string; label: string; count: number; blocked: number; isSocial: boolean }>();
    for (const ev of siteEvents) {
      const clean = ev.domain.trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
      if (!clean) continue;
      const svc = serviceOfHost(clean);
      const key = svc ? `svc:${svc.key}` : clean;
      const cur = acc.get(key) ?? { site: clean, label: svc ? svc.label : clean, count: 0, blocked: 0, isSocial: Boolean(svc) };
      cur.count += 1;
      if (ev.action === "blocked") cur.blocked += 1;
      acc.set(key, cur);
    }
    return [...acc.values()]
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 8);
  }, [siteEvents]);
  const siteMax = Math.max(1, ...topSites.map((s) => s.count));

  const openSites = () => {
    if (viewerId) reportSensitiveView("filter", child.id, viewerId);
    setShowSites(true);
  };

  return (
    <section className="card stack-card" aria-labelledby="ov-social-web" data-testid="overview-social-web">
      <CardHead id="ov-social-web" title={t("views.overview.socialWeb.title")} sub={t("views.overview.socialWeb.subtitle")}
        action={
          <PeriodPicker value={period} options={PERIODS} onChange={setPeriod} />
        } />

      <div className="ov-sw-block">
        <div className="ov-sw-sub">
          <h3>{t("views.overview.socialWeb.socialTitle")}</h3>
          <button type="button" className="link" onClick={() => onNavigate("apps")}>
            {t("views.overview.socialWeb.socialLink")}<ArrowRight {...icSm} className="flip-rtl" />
          </button>
        </div>
        {socialApps.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>{t("views.overview.socialWeb.socialEmpty")}</p>
        ) : (
          <ul className="app-list">
            {socialApps.map((a) => {
              const Icon = appCategoryIcon(a.kind);
              const color = categoryColor(a.kind);
              const dur = a.ms < 60_000 ? t("views.applications.socialVideo.lessThanMinute") : fmtDuration(a.ms);
              return (
                <li key={a.packageName}>
                  <span className="app-ic" style={{ "--ic-color": color } as CSSProperties}><Icon {...ic} /></span>
                  <span className="nm-wrap">
                    <span className="nm">{appLabelOf(a.label, a.packageName)}</span>
                    <span className="meta">{categoryLabel(a.kind)}</span>
                  </span>
                  <span className="bar-track" aria-hidden="true">
                    <span style={{ width: `${Math.max((a.ms / socialMax) * 100, 3)}%`, background: color }} />
                  </span>
                  <span className="dur">{dur}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="ov-sw-block ov-sw-sites">
        <div className="ov-sw-sub">
          <h3>{t("views.overview.socialWeb.sitesTitle")}</h3>
          <button type="button" className="link" onClick={() => onNavigate("filter")}>
            {t("views.overview.socialWeb.sitesLink")}<ArrowRight {...icSm} className="flip-rtl" />
          </button>
        </div>
        {!showSites ? (
          <div className="ov-web-gate">
            <p className="muted small" style={{ margin: 0 }}>{t("views.overview.socialWeb.sitesGateHint")}</p>
            <button type="button" className="soft" onClick={openSites}>
              <Globe {...icSm} />{t("views.overview.socialWeb.sitesShow")}
            </button>
          </div>
        ) : sitesLoading ? (
          <p className="muted small" style={{ margin: 0 }}>{t("app.loading")}</p>
        ) : sitesErr ? (
          <p className="msg error" style={{ margin: 0 }}>{sitesErr}</p>
        ) : topSites.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>{t("views.overview.socialWeb.sitesEmpty")}</p>
        ) : (
          <ul className="app-list">
            {topSites.map((s) => {
              const color = s.blocked === s.count ? "var(--c-danger)" : s.isSocial ? categoryColor("social") : "var(--c-accent)";
              return (
                <li key={s.site + s.label}>
                  <span className="app-ic" style={{ "--ic-color": color } as CSSProperties}><Globe {...ic} /></span>
                  <span className="nm-wrap">
                    <span className="nm">{s.label}</span>
                    {s.blocked > 0 && (
                      <span className="meta">
                        {s.blocked === s.count
                          ? t("views.overview.socialWeb.sitesBlocked")
                          : t("views.overview.socialWeb.sitesPartialBlocked", { count: s.blocked })}
                      </span>
                    )}
                  </span>
                  <span className="bar-track" aria-hidden="true">
                    <span style={{ width: `${Math.max((s.count / siteMax) * 100, 3)}%`, background: color }} />
                  </span>
                  <span className="dur">{t("views.overview.socialWeb.sitesCount", { count: s.count })}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/**
 * Carte de transparence : ce que le parent voit / ne voit JAMAIS. MÊME liste, dans
 * le même ordre, que « Mes données » côté enfant (app enfant, strings.xml : une
 * ligne shared_* par clé see.*, never_shared pour never.*). Côté enfant, chaque
 * ligne suit les réglages réels. Pleine largeur. Décision du parent (25/12/2026,
 * LOT 33) : seul le titre est affiché ; un appui dessus ouvre TOUTE la liste dans
 * une fenêtre qui défile.
 */
function TransparencyCard({ name, active, onPrivacy }: { name: string; active: boolean; onPrivacy: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useStepValue("overview.transparency", false, "dialog");
  const opener = useReturnFocus<HTMLButtonElement>(open, { preventScroll: true });
  const title = active ? t("views.overview.transparency.title", { name }) : t("views.overview.transparency.titleNoDevice", { name });
  const see = [
    "usage", "inventory", "device", "location", "sos", "zones", "calls", "filter", "safety",
    "requests", "messages", "alerts", "export", "retention",
  ] as const;
  const never = ["content", "contacts", "notifications", "pages", "passwords", "media"] as const;
  return (
    <section className="transparency" aria-labelledby="ov-transparency">
      <h2 id="ov-transparency">
        <button type="button" className="t-open" ref={opener} aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <span className="t-ic"><ShieldCheck {...ic} size={22} /></span>
          <span className="t-title">{title}</span>
          <ChevronRight {...ic} className="flip-rtl" />
        </button>
      </h2>
      {open && (
        <Modal title={title} opener={opener} onClose={() => setOpen(false)} tone="sage">
          <div className="transparency t-text">
            <p className="t-sub">{t("views.overview.transparency.subtitle", { name })}</p>
            <div className="t-cols">
              <div>
                <p className="t-kicker yes">{t("views.overview.transparency.youSee")}</p>
                <ul>
                  {see.map((k) => (
                    <li key={k} className="yes"><Check {...icSm} size={18} />{t(`views.overview.transparency.see.${k}`)}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="t-kicker no">{t("views.overview.transparency.youNeverSee")}</p>
                <ul>
                  {never.map((k) => (
                    <li key={k} className="no"><EyeOff {...icSm} size={18} />{t(`views.overview.transparency.never.${k}`)}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="t-foot">
              <p className="t-same">{t("views.overview.transparency.sameList", { name })}</p>
              <button type="button" className="link" onClick={onPrivacy}>
                {t("views.overview.transparency.link")}<ArrowRight {...icSm} className="flip-rtl" />
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
