import { useCallback, useEffect, useId, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { supabase } from "../../lib/supabase";
import { useReloadHold } from "../../lib/reloadHold";
import { useRules, AGE_PRESETS, DEFAULT_QUOTA_MINUTES, DOW_LABELS, DOW_ORDER, SCHEDULE_KIND_LABEL,
  dowBit, dowMaskHas, dowMaskLabel, dailyUsage, globalBonus, grantTargets, hhmmToMinutes,
  isVacationActive, matchingAgePreset, minutesToHHMM, presetDays, saveCategoryLimits, savePolicy, saveQuota,
  saveRule, saveRuleNote, saveTimeLimit, timeLimitState, validateNewApp, type RuleScope } from "../../lib/rules";
import { settleInput, type FieldRules } from "../../lib/settingsForm";
import { inventoryBaselines, installedAfterBaseline, uniqueActiveApps } from "../../lib/newApps";
import { byApp, byCategory, type ObservationData } from "../../lib/observation";
import { appInitials, appLabelOf, categoryColor, categoryLabel, dayKey, fmtDuration, shiftDay } from "../../lib/format";
import { SCHOOL_ZONES, keepZone, nextHolidays, readZone } from "../../lib/schoolHolidays";
import type { CSSProperties } from "react";
import { CalendarDays, Check, CircleCheck, Clock, Gift, LayoutGrid, Palmtree, Plus, Smartphone, Trash2, X } from "lucide-react";
import { Meter, EmptyState, ViewSkeleton, useShowMore } from "../Ui";
import { SettingsFileCard } from "../rules/SettingsFileCard";
import { InstantControlCard } from "../rules/InstantControlCard";
import { GrantBonus } from "../rules/GrantBonus";
import { CommandsHistory } from "../rules/CommandsHistory";
import { PartieRegles, RulesAccordionProvider } from "../rules/PartieRegles";
import { SavedField, useEmptiedField } from "../rules/SavedField";
import { SettingNotes } from "../rules/SettingNotes";
import { usePendingValue, useSettingsWriter, type SettingsWriter, type WriteResult } from "../rules/useSettingsWriter";
import { ic, icSm } from "../icons";
import { ConfirmBox } from "../ConfirmBox";
import { useReturnFocus } from "../../lib/focus";
import { errorMessage, Trans, useI18n } from "../../i18n";
import type { AgeProfile, AppRule, Child, RuleAction, Schedule, ScheduleKind } from "../../lib/types";
import { steadyOrder } from "../../lib/pageLogic";

const CATEGORIES = ["social", "messaging", "game", "video", "audio", "productivity", "maps", "news", "image"];

// Champ vidé : la limite d'un jour (ou une date) s'efface ; un quota ou un délai de grâce
// revient à la valeur enregistrée (vide, il valait 0 minute : tout était bloqué).
const DAY_LIMIT: FieldRules = { type: "number", empty: "clear", max: 1440 };
const QUOTA: FieldRules = { type: "number", empty: "restore" };
const GRACE_MINUTES: FieldRules = { type: "number", empty: "restore", max: 15 };
const SOCIAL_VIDEO_ALERT: FieldRules = { type: "number", empty: "restore", max: 480 };
const DATE: FieldRules = { type: "date", empty: "clear" };

/** Texte d'un champ nombre → minutes, ou null s'il est vide. */
const minutesOf = (text: string) => (text === "" ? null : Number(text));

/** Erreur Supabase → message traduit (jamais le message brut). */
function toResult(error: unknown): WriteResult {
  return { error: error ? errorMessage(error) : null };
}

export function RulesView({ familyId, child, children = [], obs }: {
  familyId: string;
  child: Child;
  children?: readonly Child[];
  obs: ObservationData;
}) {
  const { t } = useI18n();
  const childId = child.id;
  const r = useRules(familyId, childId, obs.loading ? null : obs.anchorDay);
  const w = useSettingsWriter(r.reload);

  const anchorDay = obs.anchorDay;
  const usageTodayByPkg = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of byApp(obs.usage, anchorDay, anchorDay)) m.set(a.packageName, a.ms);
    return m;
  }, [obs.usage, anchorDay]);
  const usageTodayByCat = useMemo(() => byCategory(obs.usage, anchorDay, anchorDay), [obs.usage, anchorDay]);

  if (r.loading) return <ViewSkeleton compact />;

  const card = { r, w, familyId, childId };
  const { bonuses, targeted } = grantTargets(r.grantsToday, obs.inventory);
  const global = globalBonus(r.grantsToday);
  const offered = anchorDay !== dayKey() && (global > 0 || targeted.length > 0) ? (
    <div className="bonus-today-bar small">
      <div>
        <strong>{t("views.rules.timeLimits.alreadyToday")}</strong>{" "}
        {global > 0 && t("views.rules.timeLimits.globalBonus", { minutes: global })}
        {targeted.map(({ pkg, text }) => <div key={pkg}>{text}</div>)}
      </div>
    </div>
  ) : null;
  return (
    <RulesAccordionProvider>
      {/* Premier chargement en échec : les cartes montrent des valeurs par défaut, il faut le dire. */}
      {r.error && (
        <div className="row" style={{ marginBottom: 12 }}>
          <p className="msg error" role="alert">{r.error}</p>
          <button type="button" className="link" onClick={() => void r.reload()}>{t("common.retry")}</button>
        </div>
      )}

      {/* Lot A2 : 9 parties repliées à l'arrivée, une seule ouverte à la fois, dans l'ordre retenu. */}
      <div className="rules-cols">
        <InstantControlCard child={child} children={children} obs={obs} familyId={familyId}
          commands={r.commands} commandsFetchedAt={r.commandsFetchedAt} refreshCommands={r.refreshCommands} />
        <TimeLimitsCard {...card} advised={child.age_profile} today={dailyUsage(obs, r)} offered={offered} />
        <PartieRegles id="bonus" groupe={t("views.rules.groups.apps")} titre={t("views.rules.bonusTitle")}
          icone={Gift} tone="sage" resume={t("views.rules.bonusSummary")}>
          {offered}
          {r.grantsLoaded
            ? <GrantBonus familyId={familyId} children={[child]} onDone={r.refreshGrants} />
            : <p role="status">{t("dashboard.loadingView")}</p>}
        </PartieRegles>
        <SchedulesCard {...card} childName={child.display_name} />
        <AppRulesCard {...card} bonuses={bonuses} inventory={obs.inventory} devices={obs.devices} usageByPkg={usageTodayByPkg} anchorDay={obs.anchorDay} />
        <CategoryRulesCard {...card} usageByCat={usageTodayByCat} />
        <GuardsCard {...card} />
        <SettingsFileCard child={child} reload={r.reload} />
        <CommandsHistory familyId={familyId} child={child} commands={r.commands} fetchedAt={r.commandsFetchedAt}
          onErased={() => void r.refreshCommands()} />
      </div>
    </RulesAccordionProvider>
  );
}

interface CardBase {
  r: ReturnType<typeof useRules>;
  /** Enregistre les réglages un par un, et garde les messages de chaque carte. */
  w: SettingsWriter;
  familyId: string;
  childId: string;
}

/** Case d'un réglage : elle suit le doigt aussitôt, puis le serveur ; jamais désactivée. */
function SettingCheck({ w, spot, saved, save, children, className, style }: {
  w: SettingsWriter; spot: string; saved: boolean; save: (on: boolean) => Promise<WriteResult>;
  children: ReactNode; className?: string; style?: CSSProperties;
}) {
  const [on, setOn] = usePendingValue(saved, w.reads, (next: boolean) => w.save({ spot }, () => save(next)));
  return (
    <label className={["check", className].filter(Boolean).join(" ")} style={style}>
      <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
      {children}
    </label>
  );
}

/* ------------------------- Limites de temps + préréglages ---------------- */
function TimeLimitsCard({ r, w, familyId, childId, advised, today, offered }: CardBase & {
  offered: ReactNode;
  /** Tranche d'âge de l'enfant : son repère porte « Conseillé ». */
  advised: AgeProfile;
  today: ReturnType<typeof dailyUsage>;
}) {
  const { t, fmt } = useI18n();
  const date = today.day === dayKey() ? t("views.rules.timeLimits.today") : fmt.dayFull(today.day);
  const policy = r.policy;

  // Une seule des deux limites s'applique (0108). Le bouton de celle qui s'applique est grisé tant
  // que ses champs montrent ce qui est enregistré ; toucher un champ, ou enregistrer l'autre, le rend.
  const limit = timeLimitState(policy, r.limits);
  const saveDaily = useRef<(() => void) | null>(null);
  const [dayReaders] = useState<Record<number, MutableRefObject<(() => string) | null>>>(() =>
    Object.fromEntries(DOW_ORDER.map((d) => [d, { current: null }])));
  const savedDaily = limit.daily?.toString() ?? "";
  // Réglage d'avant 0108 (« les deux ») : un jour sans ligne suit la quotidienne. Le champ le montre,
  // pour qu'« Enregistrer » garde sur le téléphone ce qui s'y applique déjà.
  const savedDay = (d: number) => (limit.days[String(d)] ?? (limit.inForce === "both" ? limit.daily : null))?.toString() ?? "";
  const [texts, setTexts] = useState<Readonly<Record<string, string>>>({});
  const showing = useCallback((key: string, text: string) =>
    setTexts((all) => (all[key] === text ? all : { ...all, [key]: text })), []);
  const dailyDone = limit.inForce === "daily" && (texts.daily ?? savedDaily) === savedDaily;
  // Champ vide alors que les limites par jour s'appliquent : « Enregistrer » retirerait TOUTE limite.
  const [removingAll, setRemovingAll] = useState(false);
  const dailySaver = useRef<HTMLButtonElement | null>(null);
  const noLimitAtAll = limit.inForce === "daily" && limit.daily == null;
  function pressDaily() {
    if (limit.inForce !== "daily" && (texts.daily ?? savedDaily) === "") { setRemovingAll(true); return; }
    saveDaily.current?.();
  }
  const daysDone = limit.inForce === "weekday" && DOW_ORDER.every((d) => (texts[d] ?? savedDay(d)) === savedDay(d));

  // Un jour retouché : ce qui était dit du dernier essai (refus, « remplissez un jour ») ne vaut plus.
  const dayTexts = DOW_ORDER.map((d) => texts[d] ?? savedDay(d)).join("|");
  const { forget } = w;
  useEffect(() => { forget("limites-par-jour"); }, [forget, dayTexts]);

  function saveDays() {
    const typed = DOW_ORDER.map((d) => [String(d), dayReaders[d].current?.() ?? savedDay(d)] as const).filter(([, text]) => text !== "");
    if (typed.length === 0) { w.unsaved("time:weekday", "limites-par-jour", t("views.rules.timeLimits.noDay")); return; }
    // Comme un champ : en cas d'échec, les jours tapés ne sont nulle part ailleurs, le message reste.
    void w.save({ spot: "time:weekday", control: "limites-par-jour", field: true },
      () => saveTimeLimit(childId, { days: Object.fromEntries(typed.map(([d, text]) => [d, Number(text)])) }));
  }

  const { counted: usageTodayTotal, exempt: usageTodayExempt, limit: effLimit, label: usage } = today;
  const referenceBonus = globalBonus(r.grantsForDay);
  const baseLimit = effLimit != null ? Math.max(0, effLimit - referenceBonus) : null;

  const [grace, setGrace] = usePendingValue(policy?.grace_enabled ?? true, w.reads, (on: boolean) =>
    w.save({ spot: "time:grace", control: "delai-de-grace" }, () => savePolicy(familyId, childId, { grace_enabled: on })));

  // Lot B5 : alerte réseaux sociaux et vidéo (60 min par défaut, null = désactivée, sans blocage).
  const savedSvMinutes = policy?.social_video_alert_minutes === undefined ? 60 : policy.social_video_alert_minutes;
  const [svAlertOn, setSvAlertOn] = usePendingValue(savedSvMinutes !== null, w.reads, (on: boolean) =>
    w.save({ spot: "time:socialVideo", control: "alerte-reseaux-video" }, () =>
      savePolicy(familyId, childId, { social_video_alert_minutes: on ? (savedSvMinutes ?? 60) : null })));

  const inForce = matchingAgePreset(policy, r.limits, r.appRules);

  /** Deux écritures : la première qui échoue arrête tout, et la carte dit ce qui est resté. */
  async function applyPreset(profile: AgeProfile): Promise<WriteResult> {
    const p = AGE_PRESETS[profile];
    const steps = [
      // Semaine et week-end différents : ce sont des limites par jour, sur les sept jours.
      () => saveTimeLimit(childId, { days: presetDays(p) }),
      // Catégories conseillées (action 'limit').
      () => saveCategoryLimits(familyId, childId, p.categoryLimits),
    ];
    for (const [done, step] of steps.entries()) {
      const { error } = await step();
      if (error) return { error: done === 0 ? error : t("views.rules.timeLimits.presetPartial", { error }) };
    }
    return { error: null };
  }

  const badge = (applied: boolean, none = false) => (
    <span className={applied && !none ? "badge good" : "badge"}>
      {t(none ? "views.rules.timeLimits.noLimit" : applied ? "views.rules.timeLimits.applied" : "views.rules.timeLimits.notApplied")}
    </span>
  );

  return (
    <PartieRegles id="time" groupe={t("views.rules.groups.time")} titre={t("views.rules.timeLimits.title")} icone={Clock} tone="accent"
      aVerifier={w.notedIn("time") || (texts.daily ?? savedDaily) !== savedDaily || DOW_ORDER.some((d) => (texts[d] ?? savedDay(d)) !== savedDay(d))}
      resume={!r.grantsLoaded ? t("dashboard.loadingView") : <>{t(effLimit != null ? "views.rules.timeLimits.resume" : "views.rules.timeLimits.resumeNone", { usage, date })}
        {today.deviceNote && <span className="block">{today.deviceNote}</span>}</>}>

      {r.grantsLoaded && <div className="time-today-line">
        <span className="muted small">{date}</span>
        <span className="time-today-value">{usage}</span>
        <Meter value={usageTodayTotal / 60000} max={effLimit ?? Math.max(1, usageTodayTotal / 60000)}
          color={today.exceeded ? "var(--c-danger)" : "var(--c-accent)"} />
      </div>}
      {referenceBonus > 0 && (
        <div className="bonus-today-bar" data-testid="time-bonus-today">
          <span className="small">
            {baseLimit != null
              ? t(today.day === dayKey() ? "views.rules.timeLimits.bonusTodayDetail" : "views.rules.timeLimits.bonusDetail", { base: fmtDuration(baseLimit * 60_000), minutes: referenceBonus })
              : t(today.day === dayKey() ? "views.rules.timeLimits.bonusToday" : "views.rules.timeLimits.bonus", { minutes: referenceBonus })}
          </span>
        </div>
      )}
      {today.deviceNote && <p className="muted small">{today.deviceNote}</p>}
      {today.targeted.map(({ pkg, text }) => <p key={pkg} className="muted small">{text}</p>)}
      {usageTodayExempt > 0 && <p className="muted small" style={{ marginTop: 6 }}>{t("views.rules.timeLimits.exemptToday", { duration: fmtDuration(usageTodayExempt) })}</p>}

      {offered}

      <h3 style={{ marginTop: 18 }}>{t("views.rules.timeLimits.presetsTitle")}</h3>
      <div className="row presets" style={{ gap: 8 }}>
        {(Object.keys(AGE_PRESETS) as AgeProfile[]).map((k) => (
          <button key={k} type="button" className={inForce === k ? "" : "ghost"} aria-pressed={inForce === k} aria-busy={w.saving("time:preset")}
            onClick={() => { if (!w.saving("time:preset")) void w.save({ spot: "time:preset", resets: true }, () => applyPreset(k)); }}>
            {AGE_PRESETS[k].label}
            {k === advised && <span className="preset-advised">{t("views.filtering.status.presetAdvised")}</span>}
          </button>
        ))}
        {!inForce && (
          <span className="preset-current" data-testid="time-preset-current">
            <CircleCheck {...icSm} size={16} />{t("views.filtering.status.presetCustomName")}
          </span>
        )}
      </div>
      <SettingNotes w={w} spot="time:preset" />
      <p className="muted small" style={{ marginTop: 6 }}>
        {t("views.rules.timeLimits.presetsHint")}
      </p>

      <h3 style={{ marginTop: 18 }}>{t("views.rules.timeLimits.choiceTitle")}</h3>
      <p className="muted small" style={{ marginTop: -6 }}>
        {t(limit.inForce === "both" ? "views.rules.timeLimits.choiceBoth" : "views.rules.timeLimits.choiceHint")}
      </p>
      <div className="limit-choice">
        <section className={limit.inForce !== "weekday" ? "limit-panel on" : "limit-panel"} data-testid="limit-daily">
          <div className="limit-head"><h4>{t("views.rules.timeLimits.dailyLimitTitle")}</h4>{badge(limit.inForce !== "weekday", noLimitAtAll)}</div>
          <span className="unit-field">
            <SavedField w={w} spot="time:daily" name={`limite-quotidienne-${childId}`} rules={DAY_LIMIT}
              saved={savedDaily} submit={saveDaily} onText={(text) => showing("daily", text)}
              write={(text) => saveTimeLimit(childId, { daily: minutesOf(text) })}
              inputMode="numeric" aria-label={t("views.rules.timeLimits.dailyLimitTitle")}
              placeholder={t("views.rules.timeLimits.dailyLimitPlaceholder")} style={{ width: 120 }} />
            <span aria-hidden="true">{t("views.rules.timeLimits.minutesPerDay")}</span>
          </span>
          <SaveLimit done={dailyDone} busy={w.saving(`limite-quotidienne-${childId}`)} label={t("views.rules.timeLimits.saveDailyAria")}
            onPress={pressDaily} button={dailySaver} expanded={removingAll} />
          {removingAll && (
            <ConfirmBox question={t("views.rules.timeLimits.removeAllQuestion")}
              actions={<>
                <button type="button" className="btn-danger solid"
                  onClick={() => { setRemovingAll(false); saveDaily.current?.(); dailySaver.current?.focus(); }}>{t("views.rules.timeLimits.removeAllConfirm")}</button>
                <button type="button" className="ghost"
                  onClick={() => { setRemovingAll(false); dailySaver.current?.focus(); }}>{t("views.rules.timeLimits.removeAllCancel")}</button>
              </>}>
              <p style={{ margin: 0 }}>{t("views.rules.timeLimits.removeAllHint")}</p>
            </ConfirmBox>
          )}
          {noLimitAtAll && (
            <p className="muted small" style={{ margin: 0 }}>
              {t(Object.keys(limit.days).length > 0 ? "views.rules.timeLimits.noLimitDaysAside" : "views.rules.timeLimits.noLimitHint")}
            </p>
          )}
          <SettingNotes w={w} spot="time:daily" />
        </section>
        <section className={limit.inForce !== "daily" ? "limit-panel on" : "limit-panel"} data-testid="limit-weekday">
          <div className="limit-head"><h4>{t("views.rules.timeLimits.weekdayTitle")}</h4>{badge(limit.inForce !== "daily")}</div>
          <div className="weekday-grid">
            {DOW_ORDER.map((d) => (
              <label key={d} style={{ alignItems: "center", gap: 4, fontWeight: 500, color: "var(--c-muted)" }}>
                <span>{DOW_LABELS[d]}</span>
                <SavedField w={w} spot="time:weekday" name={`limite-jour-${childId}-${d}`} rules={DAY_LIMIT}
                  saved={savedDay(d)} read={dayReaders[d]} onText={(text) => showing(String(d), text)}
                  inputMode="numeric" placeholder={t("common.none")}
                  style={{ width: "100%", textAlign: "center", padding: "0 4px" }} />
              </label>
            ))}
          </div>
          <p className="muted small" style={{ margin: 0 }}>{t("views.rules.timeLimits.weekdayHint")}</p>
          <SaveLimit done={daysDone} busy={w.saving("limites-par-jour")} label={t("views.rules.timeLimits.saveDaysAria")} onPress={saveDays} />
          <SettingNotes w={w} spot="time:weekday" />
        </section>
      </div>

      <h3 style={{ marginTop: 18 }}>{t("views.rules.timeLimits.sharedTitle")}</h3>
      <SettingCheck w={w} spot="time:shared" saved={policy?.shared_limit ?? true}
        save={(on) => savePolicy(familyId, childId, { shared_limit: on })}>
        <span>{t("views.rules.timeLimits.sharedToggle")}</span>
      </SettingCheck>
      <p className="muted small">{t("views.rules.timeLimits.sharedHint")}</p>
      <SettingNotes w={w} spot="time:shared" />

      <h3 style={{ marginTop: 18 }}>{t("views.rules.timeLimits.praiseTitle")}</h3>
      <SettingCheck w={w} spot="time:praise" saved={policy?.finish_praise ?? true}
        save={(on) => savePolicy(familyId, childId, { finish_praise: on })}>
        <span>{t("views.rules.timeLimits.praiseToggle")}</span>
      </SettingCheck>
      <p className="muted small">{t("views.rules.timeLimits.praiseHint")}</p>
      <SettingNotes w={w} spot="time:praise" />

      <h3 style={{ marginTop: 18 }}>{t("views.rules.timeLimits.graceTitle")}</h3>
      <label className="check">
        <input type="checkbox" checked={grace} onChange={(e) => setGrace(e.target.checked)} />
        <span>{t("views.rules.timeLimits.graceToggle")}</span>
      </label>
      <p className="muted small">{t("views.rules.timeLimits.graceHint")}</p>
      {grace && (
        <div className="inline" style={{ marginTop: 8 }}>
          <label className="fld">{t("views.rules.timeLimits.graceDuration")}
            <SavedField w={w} spot="time:grace" name={`grace-duree-${childId}`} rules={GRACE_MINUTES}
              saved={String(policy?.grace_minutes ?? 1)}
              write={(text) => savePolicy(familyId, childId, { grace_minutes: Number(text) })}
              inputMode="numeric" style={{ width: 80 }} />
          </label>
          <label className="fld">{t("views.rules.timeLimits.graceUsesPerDay")}
            <SavedField w={w} spot="time:grace" name={`grace-fois-${childId}`} rules={QUOTA}
              saved={String(policy?.grace_uses_per_day ?? 1)}
              write={(text) => savePolicy(familyId, childId, { grace_uses_per_day: Number(text) })}
              inputMode="numeric" style={{ width: 80 }} />
          </label>
        </div>
      )}
      <SettingNotes w={w} spot="time:grace" />

      <h3 style={{ marginTop: 18 }}>{t("views.rules.timeLimits.socialVideoAlertTitle")}</h3>
      <label className="check">
        <input type="checkbox" checked={svAlertOn} onChange={(e) => setSvAlertOn(e.target.checked)} />
        <span>{t("views.rules.timeLimits.socialVideoAlertToggle")}</span>
      </label>
      <p className="muted small">{t("views.rules.timeLimits.socialVideoAlertHint")}</p>
      {svAlertOn && (
        <div className="inline" style={{ marginTop: 8 }}>
          <label className="fld">{t("views.rules.timeLimits.socialVideoAlertMinutes")}
            <span className="unit-field">
              <SavedField w={w} spot="time:socialVideo" name={`alerte-reseaux-video-${childId}`} rules={SOCIAL_VIDEO_ALERT}
                saved={String(savedSvMinutes ?? 60)}
                write={(text) => savePolicy(familyId, childId, { social_video_alert_minutes: Math.max(15, Math.min(480, Number(text))) })}
                inputMode="numeric" style={{ width: 92 }} />
              <span aria-hidden="true">{t("views.rules.timeLimits.minutesPerDay")}</span>
            </span>
          </label>
        </div>
      )}
      <SettingNotes w={w} spot="time:socialVideo" />
    </PartieRegles>
  );
}

/** « Enregistrer » d'une limite : grisé quand elle s'applique déjà telle quelle (il garde le focus). */
function SaveLimit({ done, busy, label, onPress, button, expanded }: {
  done: boolean; busy: boolean; label: string; onPress: () => void;
  /** Le bouton ouvre une confirmation : elle lui rend le focus, et il dit qu'elle est ouverte. */
  button?: MutableRefObject<HTMLButtonElement | null>; expanded?: boolean;
}) {
  const { t } = useI18n();
  return (
    <button ref={button} type="button" className="limit-save" aria-label={label} aria-disabled={done} aria-busy={busy} aria-expanded={expanded}
      onClick={() => { if (!done && !busy) onPress(); }}>{t("views.rules.timeLimits.save")}</button>
  );
}

/* ------------------------- Vacances & verrous système -------------------- */
type VacationDates = { vacation_from: string; vacation_until: string };

function GuardsCard({ r, w, familyId, childId }: CardBase) {
  const { t, fmt } = useI18n();
  const policy = r.policy;
  const vac = isVacationActive(policy);
  const [zone, setZone] = useState(readZone);
  const holidays = zone ? nextHolidays(zone, dayKey(0)) : [];

  // La base refuse une fin avant le début. Une date tapée la première attend donc l'autre
  // (`waiting`) : les deux partent ensemble dès qu'elles vont dans le bon ordre.
  const saved = useRef<VacationDates>({ vacation_from: "", vacation_until: "" });
  const waiting = useRef<Partial<VacationDates>>({});
  useEffect(() => {
    saved.current = { vacation_from: policy?.vacation_from ?? "", vacation_until: policy?.vacation_until ?? "" };
  }, [policy]);

  function saveTyped(typed: Partial<VacationDates>): Promise<WriteResult> {
    waiting.current = { ...waiting.current, ...typed };
    return saveDates(waiting.current);
  }
  async function saveDates(changed: Partial<VacationDates>): Promise<WriteResult> {
    const next = { ...saved.current, ...changed };
    if (next.vacation_from && next.vacation_until && next.vacation_until < next.vacation_from) {
      return { error: t("views.rules.guards.datesOrder") };
    }
    const patch: { vacation_from?: string | null; vacation_until?: string | null } = {};
    for (const key of Object.keys(changed) as (keyof VacationDates)[]) patch[key] = next[key] || null;
    const result = await savePolicy(familyId, childId, patch);
    if (!result.error) { saved.current = next; waiting.current = {}; }
    return result;
  }

  const locks = [policy?.block_new_apps, policy?.lock_system_settings].filter(Boolean).length;
  return (
    <PartieRegles id="guards" groupe={t("views.rules.groups.exceptions")} titre={t("views.rules.guards.title")} icone={Palmtree} tone="sand" aVerifier={w.notedIn("guards")}
      resume={<>{t(vac ? "views.rules.guards.vacationActive" : "views.rules.guards.resumeNoVacation")}{" · "}
        {t("views.rules.guards.resumeLocks", { count: locks })}</>}>

      <h3>{t("views.rules.guards.vacationTitle")}</h3>
      <p className="muted small" style={{ marginTop: -6 }}>
        {t("views.rules.guards.vacationHint")}
        {vac && <b style={{ color: "var(--warning)" }}>{" · "}{t("views.rules.guards.vacationActive")}</b>}
      </p>
      <div className="inline">
        <label className="fld">{t("views.rules.guards.from")}
          <SavedField w={w} spot="guards:dates" name={`vacances-du-${childId}`} rules={DATE}
            saved={policy?.vacation_from ?? ""} write={(text) => saveTyped({ vacation_from: text })}
            onRestored={() => { delete waiting.current.vacation_from; }} />
        </label>
        <label className="fld">{t("views.rules.guards.until")}
          <SavedField w={w} spot="guards:dates" name={`vacances-au-${childId}`} rules={DATE}
            saved={policy?.vacation_until ?? ""} write={(text) => saveTyped({ vacation_until: text })}
            onRestored={() => { delete waiting.current.vacation_until; }} />
        </label>
        {(policy?.vacation_from || policy?.vacation_until) && (
          <button type="button" className="link" aria-busy={w.saving("effacer-dates")}
            onClick={() => void (w.saving("effacer-dates") || w.save({ spot: "guards:dates", control: "effacer-dates", resets: true },
              () => saveDates({ vacation_from: "", vacation_until: "" })))}>{t("views.rules.guards.clear")}</button>
        )}
      </div>
      <SettingNotes w={w} spot="guards:dates" />
      <div className="inline" style={{ marginTop: 8, alignItems: "flex-end" }}>
        <label className="fld">{t("views.rules.guards.schoolZone")}
          <select value={zone} onChange={(e) => {
            const next = SCHOOL_ZONES.find((z) => z === e.target.value) ?? "";
            setZone(next); keepZone(next);
          }}>
            <option value="">{t("views.rules.guards.schoolZoneNone")}</option>
            {SCHOOL_ZONES.map((z) => <option key={z} value={z}>{t(`views.rules.guards.schoolZones.${z}`)}</option>)}
          </select>
        </label>
        {holidays.map((h) => {
          const chosen = policy?.vacation_from === h.from && policy?.vacation_until === h.until;
          return (
            <button key={h.from} type="button" className={chosen ? "" : "ghost"} aria-pressed={chosen} aria-busy={w.saving(`vacances-${h.from}`)}
              onClick={() => void (w.saving(`vacances-${h.from}`) || w.save({ spot: "guards:dates", control: `vacances-${h.from}`, resets: true },
                () => saveDates({ vacation_from: h.from, vacation_until: h.until })))}>
              {t("views.rules.guards.holiday", { name: t(`views.rules.guards.holidays.${h.name}`),
                from: fmt.date(`${h.from}T12:00:00`, { day: "numeric", month: "short" }), until: fmt.date(`${h.until}T12:00:00`, { day: "numeric", month: "short" }) })}
            </button>
          );
        })}
      </div>
      <SettingCheck w={w} spot="guards:bedtime" saved={policy?.vacation_keep_bedtime ?? true} style={{ marginTop: 10 }}
        save={(on) => savePolicy(familyId, childId, { vacation_keep_bedtime: on })}>
        <span>{t("views.rules.guards.keepBedtime")}</span>
      </SettingCheck>
      <SettingNotes w={w} spot="guards:bedtime" />

      <h3 style={{ marginTop: 16 }}>{t("views.rules.guards.installTitle")}</h3>
      <SettingCheck w={w} spot="guards:install" saved={policy?.block_new_apps ?? false}
        save={(on) => savePolicy(familyId, childId, { block_new_apps: on })}>
        <span><Trans k="views.rules.guards.blockNewApps" tags={{ b: (c) => <b>{c}</b> }} /></span>
      </SettingCheck>
      <SettingNotes w={w} spot="guards:install" />
      <p className="muted small">{t("views.rules.guards.blockNewAppsHint")}</p>

      <h3 style={{ marginTop: 16 }}>{t("views.rules.guards.systemLockTitle")}</h3>
      <SettingCheck w={w} spot="guards:system" saved={policy?.lock_system_settings ?? false}
        save={(on) => savePolicy(familyId, childId, { lock_system_settings: on })}>
        <span>{t("views.rules.guards.systemLockToggle")}</span>
      </SettingCheck>
      <SettingNotes w={w} spot="guards:system" />
      <p className="muted small"><Trans k="views.rules.guards.systemLockHint" tags={{ b: (c) => <b>{c}</b> }} /></p>
    </PartieRegles>
  );
}

/* ------------------------- Règle d'une catégorie ou d'une application ---- */
/** Même file d’écriture que le quota. Un échec laisse la saisie dans la ligne. */
function RuleNote({ rule, w, spot, label }: {
  rule: AppRule; w: SettingsWriter; spot: string; label: string;
}) {
  const { t } = useI18n();
  const control = `note-${rule.child_id}-${rule.id}`;
  const saved = rule.parent_note ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const turn = useRef(0);
  const forget = w.forget;
  useEffect(() => () => forget(control), [control, forget]);

  async function leave(field: HTMLTextAreaElement) {
    const text = field.value.trim();
    const mine = ++turn.current;
    if (text === saved && !w.saving(control)) {
      forget(control);
      setDraft(null);
      settleInput(field);
      return;
    }
    const result = await w.save({ spot, control, field: true }, () => saveRuleNote(rule, text));
    if (turn.current !== mine || !field.isConnected || field.value.trim() !== text) return;
    if (result === "saved" || result === "gone") setDraft(null);
    if (result === "saved" || result === "unread") settleInput(field);
  }

  return (
    <label className="rule-note small">
      {t("views.rules.noteLabel")}
      <textarea rows={2} maxLength={160} name={control} value={draft ?? saved}
        aria-label={t("views.rules.noteFor", { label })} aria-invalid={w.failed(control) || undefined}
        placeholder={t("views.rules.noteHint")}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={(event) => void leave(event.currentTarget)} />
    </label>
  );
}

/** Liste de la règle, et quota quand elle limite : chacun s'enregistre seul. */
function RuleControls({ w, spot, scope, rule, label, options }: {
  w: SettingsWriter; spot: string; scope: RuleScope; rule: AppRule | null;
  /** Nom de la catégorie ou de l'application (nom accessible de la liste). */
  label: string;
  options: readonly RuleAction[];
}) {
  const { t } = useI18n();
  const key = `${scope.type === "category" ? "categorie" : "appli"}-${scope.childId}-${scope.value}`;
  const control = `regle-${key}`;
  const description = useId();
  const [action, setAction] = usePendingValue<RuleAction | "">(rule?.action ?? "", w.reads, (next) =>
    w.save({ spot, control }, () => saveRule(scope, next || null)));
  return (
    <>
      <select aria-label={label} aria-describedby={description} value={action}
        onChange={(e) => setAction(e.target.value as RuleAction | "")}>
        <option value="">{t("views.rules.ruleAction.free")}</option>
        {options.map((o) => <option key={o} value={o}>{t(`views.rules.ruleAction.${RULE_ACTION_LABEL[o]}`)}</option>)}
      </select>
      {/* Le quota n'apparaît qu'une fois la règle « Limiter » enregistrée. */}
      {action === "limit" && rule?.action === "limit" && (
        <span className="unit-field">
          <SavedField w={w} spot={spot} name={`quota-${key}`} rules={QUOTA}
            saved={String(rule.daily_limit_minutes ?? DEFAULT_QUOTA_MINUTES)}
            write={(text) => saveQuota(scope, Number(text))}
            inputMode="numeric" aria-label={t("views.rules.categoryRules.colQuota")} />
          <span aria-hidden="true">{t("views.rules.categoryRules.quotaUnit")}</span>
        </span>
      )}
      <span className="rule-description muted small" id={description}>
        {t(`views.rules.explain.${scope.type}.${action || "free"}`)}
      </span>
      {rule && rule.action === action && (
        <RuleNote key={rule.id} rule={rule} w={w} spot={spot} label={label} />
      )}
    </>
  );
}

function RuleGuide({ category = false }: { category?: boolean }) {
  const { t } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(false);
  const scope = category ? "category" : "package";
  const choices = ["free", ...(category ? CATEGORY_ACTIONS : APP_ACTIONS)] as const;
  return (
    <div className="rule-guide">
      <button type="button" className="soft" aria-expanded={open} aria-controls={id} data-help="rule_guide"
        onClick={() => setOpen(!open)}>{t("views.rules.explain.title")}</button>
      <div id={id} hidden={!open}>
        <table>
          <thead><tr><th>{t("views.rules.categoryRules.colRule")}</th><th>{t("views.rules.explain.effect")}</th></tr></thead>
          <tbody>{choices.map((choice) => (
            <tr key={choice}>
              <th scope="row">{t(`views.rules.ruleAction.${choice === "free" ? choice : RULE_ACTION_LABEL[choice]}`)}</th>
              <td>{t(`views.rules.explain.${scope}.${choice}`)}</td>
            </tr>
          ))}</tbody>
        </table>
        <p className="small">{t("views.rules.explain.exceptions")}</p>
      </div>
    </div>
  );
}

const RULE_ACTION_LABEL = { limit: "limit", block: "block", allow: "allow", always_allow: "alwaysAllow" } as const;
const CATEGORY_ACTIONS: readonly RuleAction[] = ["limit", "block", "always_allow"];
const APP_ACTIONS: readonly RuleAction[] = ["limit", "block", "allow", "always_allow"];

/* ------------------------- Règles par catégorie -------------------------- */
function CategoryRulesCard({ r, w, familyId, childId, usageByCat }: CardBase & {
  usageByCat: Map<string, number>;
}) {
  const { t } = useI18n();
  const count = r.appRules.filter((x) => x.target_type === "category" && CATEGORIES.includes(x.target_value)).length;
  return (
    <PartieRegles id="categories" groupe={t("views.rules.groups.apps")} titre={t("views.rules.categoryRules.title")} icone={LayoutGrid} tone="plum" aVerifier={w.notedIn("category")}
      resume={t("views.rules.resumeRules", { count })}>
      <p className="muted small" style={{ marginTop: 0 }}>{t("views.rules.categoryRules.messagingNote")}</p>
      <RuleGuide category />
      <div className="tbl-wrap"><table className="tbl rules-cat">
        <thead><tr>
          <th>{t("views.rules.categoryRules.colCategory")}</th><th>{t("views.rules.categoryRules.colToday")}</th>
          <th>{t("views.rules.categoryRules.colRule")}</th>
        </tr></thead>
        <tbody>
          {CATEGORIES.map((cat) => {
            const rule = r.appRules.find((x) => x.target_type === "category" && x.target_value === cat) ?? null;
            const ms = usageByCat.get(cat) ?? 0;
            const spot = `category:${cat}`;
            return (
              <tr key={cat}>
                <td><span className="badge"><span className="sw" style={{ background: categoryColor(cat) }} />{categoryLabel(cat)}</span></td>
                <td className="muted small" data-label={t("common.cellLabel", { label: t("views.rules.categoryRules.colToday") })}>
                  {ms > 0 ? fmtDuration(ms) : t("common.none")}</td>
                <td data-label={t("common.cellLabel", { label: t("views.rules.categoryRules.colRule") })}>
                  <span className="rule-cell">
                    <RuleControls w={w} spot={spot} scope={{ familyId, childId, type: "category", value: cat }} rule={rule}
                      label={categoryLabel(cat)} options={CATEGORY_ACTIONS} />
                    <SettingNotes w={w} spot={spot} />
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table></div>
    </PartieRegles>
  );
}

/* ------------------------- Règles par application ------------------------ */
function AppRulesCard({ r, w, familyId, childId, inventory, devices, usageByPkg, anchorDay, bonuses }: CardBase & {
  bonuses: ReadonlyMap<string, number>;
  inventory: ObservationData["inventory"]; devices: ObservationData["devices"]; usageByPkg: Map<string, number>; anchorDay: string;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const filters = ["all", "free", "allow", "always_allow", "limit", "block", "new"] as const;
  type Filter = typeof filters[number];
  const [filter, setFilter] = useState<Filter>("new");
  const recentCut = shiftDay(anchorDay, -2); // apps vues pour la 1re fois dans les 3 derniers jours

  const rules = new Map(r.appRules.filter((x) => x.target_type === "package").map((x) => [x.target_value, x]));
  const ruleFor = (pkg: string) => rules.get(pkg) ?? null;
  // Ignore les appareils révoqués, garde la base propre à chaque appareil actif, puis regroupe
  // l'affichage par nom de paquet (une seule ligne par application même sur plusieurs appareils).
  const nonRevoked = useMemo(() => {
    const revoked = new Set(devices.filter((d) => d.revoked_at).map((d) => d.id));
    return inventory.filter((a) => !revoked.has(a.device_id));
  }, [inventory, devices]);
  const activeRaw = useMemo(() => nonRevoked.filter((a) => !a.removed_at), [nonRevoked]);
  const uniqueApps = useMemo(() => uniqueActiveApps(inventory, devices), [inventory, devices]);
  // Base de chaque appareil (≈ sa première synchro), comme celle que le téléphone
  // fige pour repérer les nouvelles applications (K10).
  const baselines = useMemo(() => inventoryBaselines(nonRevoked), [nonRevoked]);
  const blockNewApps = r.policy?.block_new_apps ?? false;
  // Nouvelle application que le TÉLÉPHONE met en attente (B2, K10) : blocage des nouvelles applis
  // actif, application non système, sans règle, vue après la base d'au moins un appareil actif.
  const awaits = (a: ObservationData["inventory"][number]) =>
    blockNewApps && ruleFor(a.package_name) == null
    && activeRaw.some((x) => x.package_name === a.package_name && installedAfterBaseline(x, baselines));
  // « Nouvelles apps » : vues depuis 3 jours, ET celles qui attendent encore « Valider », même plus
  // anciennes (sinon la case, cochée d'office, cacherait une application bloquée sur le téléphone).
  // Une application validée pendant cette visite reste à sa place, avec « Validée ».
  const [justValidated, setJustValidated] = useState<ReadonlySet<string>>(new Set());
  const isNew = (a: ObservationData["inventory"][number]) =>
    activeRaw.some((x) => x.package_name === a.package_name && Boolean(x.first_seen_at && x.first_seen_at.slice(0, 10) >= recentCut))
    || (awaits(a) && (!r.validatedApps.has(a.package_name) || justValidated.has(a.package_name)));

  // Relue à chaque relevé : la ligne visée ne doit pas bouger sous le doigt, sinon la règle part sur une
  // autre application. L'ordre ne change que par un geste du parent, ou une fois quand les durées arrivent.
  const [steady] = useState(steadyOrder);
  const q = query.trim().toLowerCase();
  const recent = new Set(uniqueApps.filter(isNew).map((a) => a.package_name));
  const newCount = recent.size;
  const matching = uniqueApps.filter((a) => !q || appLabelOf(a.app_label, a.package_name).toLowerCase().includes(q)
    || a.package_name.toLowerCase().includes(q));
  const matches = (pkg: string, f: Filter) => f === "all" || (f === "new" ? recent.has(pkg) : (ruleFor(pkg)?.action ?? "free") === f);
  const sorted = matching.filter((a) => matches(a.package_name, filter))
    .sort((a, b) => (usageByPkg.get(b.package_name) ?? 0) - (usageByPkg.get(a.package_name) ?? 0)
      || appLabelOf(a.app_label, a.package_name).localeCompare(appLabelOf(b.app_label, b.package_name)));
  const apps = steady(`${filter} ${usageByPkg.size > 0} ${q}`, sorted, (a) => a.package_name);
  const { visible, button, truncated } = useShowMore(apps);

  const count = r.appRules.filter((x) => x.target_type === "package").length;
  return (
    <PartieRegles id="apps" groupe={t("views.rules.groups.apps")} titre={t("views.rules.appRules.title")} icone={Smartphone} tone="sage" aVerifier={w.notedIn("app")}
      resume={<>{t("views.rules.resumeRules", { count })}{newCount > 0 && <>{" · "}{t("views.rules.appRules.resumeNew", { count: newCount })}</>}</>}>
      <div className="inline" style={{ marginBottom: 10 }}>
        <input type="search" aria-label={t("views.rules.appRules.searchPlaceholder")} placeholder={t("views.rules.appRules.searchPlaceholder")} value={query}
          onChange={(e) => setQuery(e.target.value)} style={{ flex: "1 1 200px" }} />
      </div>
      <RuleGuide />
      <div className="seg rule-filters" role="group" aria-label={t("views.rules.appRules.filter")}>
        {filters.map((f) => (
          <button type="button" key={f} data-help="rule_filter" aria-pressed={filter === f}
            className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>
            {t(`views.rules.appRules.filters.${f}`, { count: matching.filter((a) => matches(a.package_name, f)).length })}
          </button>
        ))}
      </div>
      {apps.length === 0 && filter === "new" && !query.trim() && inventory.length > 0 ? (
        <div className="stack" style={{ gap: 8, alignItems: "flex-start" }}>
          <p className="muted small" style={{ margin: 0 }}>{t("views.rules.appRules.noNew")}</p>
          <button type="button" className="ghost" onClick={() => setFilter("all")}>{t("views.rules.appRules.showAll")}</button>
        </div>
      ) : apps.length === 0 && uniqueApps.length > 0 ? (
        <p role="status">{t("views.rules.appRules.noMatch")}</p>
      ) : apps.length === 0 ? <EmptyState icon={Smartphone} title={t("views.rules.appRules.emptyTitle")}
        hint={t("views.rules.appRules.emptyHint")} /> : (
        <>
        <div className={`app-rule-list${truncated ? " truncated" : ""}`}>
          {visible.map((a) => {
            const rule = ruleFor(a.package_name);
            const ms = usageByPkg.get(a.package_name) ?? 0;
            const bonus = bonuses.get(a.package_name) ?? 0;
            // « Valider » sort l'application de l'attente SANS la dispenser des limites.
            const awaitsValidation = awaits(a);
            const isValidated = r.validatedApps.has(a.package_name);
            const canValidate = awaitsValidation && !isValidated;
            const label = appLabelOf(a.app_label, a.package_name);
            const spot = `app:${a.package_name}`;
            const stateClass = rule?.action === "block" ? " is-block"
              : rule?.action === "limit" ? " is-limit"
                : rule?.action === "always_allow" ? " is-allow" : "";
            return (
              <div key={a.id} className={`app-rule-row${stateClass}`}>
                <div className="app-rule-main">
                  <span className="app-ic sm" aria-hidden="true" style={{ "--ic-color": categoryColor(a.category) } as CSSProperties}>
                    {appInitials(a.app_label, a.package_name)}
                  </span>
                  <div className="app-rule-info">
                    <div className="app-rule-title-row">
                      <span className="nm">{label}</span>
                      {bonus > 0 && <span className="badge sage">{t("views.rules.timeLimits.bonusToday", { minutes: bonus })}</span>}
                      {awaitsValidation && isValidated && (
                        <span className="badge sage">{t("views.rules.appRules.validated")}</span>
                      )}
                    </div>
                    <div className="muted small">{ms >= 1000
                      ? t("views.rules.appRules.categoryWithUsage", { category: categoryLabel(a.category), duration: fmtDuration(ms) })
                      : categoryLabel(a.category)}</div>
                  </div>
                </div>
                <span className="rule-cell app-rule-ctrl">
                  {canValidate && (
                    <button type="button" className="soft" aria-busy={w.saving(`valider-${a.package_name}`)}
                      aria-label={t("views.rules.appRules.validateAria", { app: label })}
                      onClick={() => {      // un double appui n'écrit pas deux validations
                        const control = `valider-${a.package_name}`;
                        if (w.saving(control)) return;
                        setJustValidated((kept) => new Set(kept).add(a.package_name));
                        void w.save({ spot, control }, () => validateNewApp({ familyId, childId, packageName: a.package_name }));
                      }}>
                      <Check {...ic} size={16} />{t("views.rules.appRules.validate")}
                    </button>
                  )}
                  <RuleControls w={w} spot={spot} scope={{ familyId, childId, type: "package", value: a.package_name }}
                    rule={rule} label={label} options={APP_ACTIONS} />
                </span>
                <SettingNotes w={w} spot={spot} />
              </div>
            );
          })}
        </div>
        {button}
        </>
      )}
    </PartieRegles>
  );
}

/* ------------------------- Plannings réutilisables ----------------------- */
function SchedulesCard({ r, w, familyId, childId, childName }: CardBase & { childName: string }) {
  const { t } = useI18n();
  const title = useRef<HTMLHeadingElement>(null);
  const [name, setName] = useState("");
  const nameField = useEmptiedField();
  const [kind, setKind] = useState<ScheduleKind>("downtime");

  const assignedIds = new Set(r.childSchedules.filter((cs) => cs.enabled).map((cs) => cs.schedule_id));

  async function createSchedule(): Promise<WriteResult> {
    const { error } = await supabase.from("schedules")
      .insert({ family_id: familyId, name: name.trim(), kind });
    if (!error) {
      // Le parent a pu commencer un autre nom pendant l'envoi : il le garde.
      setName((now) => (now === name ? "" : now));
      nameField.markEmptied();
    }
    return toResult(error);
  }
  /** Les créneaux et l'attribution partent avec lui (base : on delete cascade) ; le journal garde son nom. */
  async function removeSchedule(schedule: Schedule): Promise<void> {
    const outcome = await w.save({ spot: `schedules:${schedule.id}` },
      async () => toResult((await supabase.from("schedules").delete().eq("id", schedule.id)).error));
    // Le planning n'est plus là : le clavier repart du titre de la carte, sans bouger la page.
    if (outcome === "saved") title.current?.focus({ preventScroll: true });
  }
  async function toggleAssign(scheduleId: string, on: boolean): Promise<WriteResult> {
    if (on) {
      const { error } = await supabase.from("child_schedules").upsert(
        { family_id: familyId, child_id: childId, schedule_id: scheduleId, enabled: true },
        { onConflict: "child_id,schedule_id" });
      return toResult(error);
    }
    const { error } = await supabase.from("child_schedules")
      .delete().eq("child_id", childId).eq("schedule_id", scheduleId);
    return toResult(error);
  }

  return (
    <PartieRegles id="schedules" groupe={t("views.rules.groups.time")} titre={t("views.rules.schedules.title")} icone={CalendarDays} tone="neutral" refTitre={title} aVerifier={w.notedIn("schedules")}
      resume={t("views.rules.schedules.resume", { count: r.schedules.filter((s) => assignedIds.has(s.id)).length })}>
      <p className="muted small" style={{ marginTop: 0 }}>
        {t("views.rules.schedules.intro")}
      </p>
      <form className="inline" style={{ marginBottom: 12 }} onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && !w.saving("schedules:new")) void w.save({ spot: "schedules:new" }, createSchedule);
      }}>
        <div className="fld field-with-hint">
          <input key={nameField.key} {...nameField.props} aria-label={t("views.rules.schedules.namePlaceholder")} aria-describedby="schedule-name-hint"
            placeholder={t("views.rules.schedules.namePlaceholder")} value={name} onChange={(e) => setName(e.target.value)} />
          <span id="schedule-name-hint" className="field-hint">{t("views.rules.schedules.nameHint")}</span>
        </div>
        <select aria-label={t("views.rules.schedules.kindLabel")} value={kind} onChange={(e) => setKind(e.target.value as ScheduleKind)}>
          {(Object.keys(SCHEDULE_KIND_LABEL) as ScheduleKind[]).map((k) =>
            <option key={k} value={k}>{SCHEDULE_KIND_LABEL[k]}</option>)}
        </select>
        <button disabled={!name.trim()} aria-busy={w.saving("schedules:new")} type="submit"><Plus {...ic} size={18} strokeWidth={2} />{t("views.rules.schedules.addSchedule")}</button>
      </form>
      <SettingNotes w={w} spot="schedules:new" />

      {r.schedules.length === 0 ? <EmptyState icon={CalendarDays} title={t("views.rules.schedules.emptyTitle")}
        hint={t("views.rules.schedules.emptyHint")} /> : (
        r.schedules.map((s) => (
          <ScheduleRow key={s.id} w={w} schedule={s} windows={r.windows.filter((x) => x.schedule_id === s.id)}
            assigned={assignedIds.has(s.id)} onToggle={(on) => toggleAssign(s.id, on)}
            childName={childName} uses={r.scheduleUses.get(s.id) ?? 0} onRemove={() => removeSchedule(s)} />
        ))
      )}
    </PartieRegles>
  );
}

const WINDOW_START = "21:00";
const WINDOW_END = "07:00";

function ScheduleRow({ w, schedule, windows, assigned, onToggle, childName, uses, onRemove }: {
  w: SettingsWriter; schedule: Schedule; windows: ReturnType<typeof useRules>["windows"];
  assigned: boolean; onToggle: (on: boolean) => Promise<WriteResult>;
  childName: string;
  /** Nombre d'enfants de la famille à qui ce planning est appliqué, celui-ci compris. */
  uses: number;
  onRemove: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [removing, setRemoving] = useState(false);
  const remover = useReturnFocus<HTMLButtonElement>(removing);
  // Créneau dont la suppression est à confirmer, et son bouton, qui reprend le focus ensuite.
  const [removingWindow, setRemovingWindow] = useState<string | null>(null);
  const windowButton = useRef<HTMLButtonElement | null>(null);
  const asked = windows.find((x) => x.id === removingWindow);
  const windowLabel = (x: (typeof windows)[number]) => t("views.rules.schedules.window", {
    days: dowMaskLabel(x.dow_mask), start: minutesToHHMM(x.start_minute), end: minutesToHHMM(x.end_minute),
  });
  const closeWindowQuestion = () => { setRemovingWindow(null); windowButton.current?.focus({ preventScroll: true }); };
  const spot = `schedules:${schedule.id}`;
  const [start, setStart] = useState(WINDOW_START);
  const [end, setEnd] = useState(WINDOW_END);
  const [mask, setMask] = useState(127);
  // LOT 18 : jours choisis (boutons, invisibles pour la garde de saisie) → pas de
  // mise à jour automatique de la console tant qu'ils diffèrent du réglage de départ.
  useReloadHold(mask !== 127);

  // Ce que le formulaire montre maintenant, relu à la fin d'un envoi.
  const shown = useRef({ mask, start, end });
  shown.current = { mask, start, end };
  // Créneau ajouté : ses heures sont enregistrées, ce n'est plus une saisie en cours.
  const times = useRef<HTMLDivElement>(null);
  const [added, setAdded] = useState(0);
  useEffect(() => { if (added > 0) times.current?.querySelectorAll("input").forEach(settleInput); }, [added]);

  async function addWindow(): Promise<WriteResult> {
    const { error } = await supabase.from("schedule_windows").insert({
      schedule_id: schedule.id, dow_mask: mask,
      start_minute: hhmmToMinutes(start), end_minute: hhmmToMinutes(end),
    });
    const now = shown.current;
    // Le parent prépare déjà le créneau suivant : ses choix restent.
    if (now.mask !== mask || now.start !== start || now.end !== end) return toResult(error);
    if (!error) setMask(127);   // plage ajoutée : jours remis par défaut (retenue levée)
    if (!error) { setStart(WINDOW_START); setEnd(WINDOW_END); setAdded((n) => n + 1); }
    return toResult(error);
  }
  async function delWindow(id: string): Promise<WriteResult> {
    const { error } = await supabase.from("schedule_windows").delete().eq("id", id);
    return toResult(error);
  }

  return (
    <div style={{ borderTop: "1px solid var(--c-divider)", padding: "14px 0" }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <strong>{schedule.name}</strong>{" "}
          <span className="badge">{SCHEDULE_KIND_LABEL[schedule.kind]}</span>
        </div>
        <div className="row" style={{ gap: 14 }}>
          <SettingCheck w={w} spot={spot} saved={assigned} save={onToggle} style={{ paddingBlock: 0, alignItems: "center" }}>
            <span className="small">{t("views.rules.schedules.assigned")}</span>
          </SettingCheck>
          <button ref={remover} type="button" className="link zone-delete" aria-label={t("views.rules.schedules.removeLabel", { name: schedule.name })}
            aria-expanded={removing} onClick={() => setRemoving(true)}>
            <Trash2 {...ic} size={18} /><span aria-hidden="true">{t("views.rules.schedules.remove")}</span>
          </button>
        </div>
      </div>
      {removing && (
        <ConfirmBox question={t("views.rules.schedules.removeQuestion", { name: schedule.name })} style={{ marginTop: 10 }}
          actions={<>
            <button type="button" className="btn-danger solid"
              onClick={() => { setRemoving(false); void onRemove(); }}>{t("views.rules.schedules.removeConfirm")}</button>
            <button type="button" className="ghost" onClick={() => setRemoving(false)}>{t("views.rules.schedules.removeCancel")}</button>
          </>}>
          <p style={{ margin: 0 }}>{uses === 0 ? t("views.rules.schedules.removeUnused")
            : uses === 1 && assigned ? t("views.rules.schedules.removeChild", { child: childName })
              : t("views.rules.schedules.removeShared", { count: uses })}</p>
        </ConfirmBox>
      )}

      <SettingNotes w={w} spot={spot} />

      <div className="add-window">
        <h4 className="sub-title">{t("views.rules.schedules.addWindowTitle")}</h4>
        <div className="dow-grid">
          {DOW_ORDER.map((d) => (
            <button key={d} type="button" className={dowMaskHas(mask, d) ? "soft on" : "soft"}
              aria-pressed={dowMaskHas(mask, d)}
              style={{ padding: 0, fontSize: 13 }}
              onClick={() => setMask((m) => m ^ dowBit(d))}>{DOW_LABELS[d]}</button>
          ))}
        </div>
        <div className="window-times" ref={times}>
          <label className="fld">{t("views.rules.schedules.fromLabel")}
            <input type="time" aria-label={t("views.rules.schedules.startLabel")} value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label className="fld">{t("views.rules.schedules.toLabel")}
            <input type="time" aria-label={t("views.rules.schedules.endLabel")} value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
        <div className="inline">
          <button type="button" className="ghost" disabled={mask === 0} aria-busy={w.saving(`${spot}:new`)}
            onClick={() => { if (!w.saving(`${spot}:new`)) void w.save({ spot: `${spot}:new` }, addWindow); }}><Plus {...ic} size={18} strokeWidth={2} />{t("views.rules.schedules.addWindow")}</button>
        </div>
        <SettingNotes w={w} spot={`${spot}:new`} />
      </div>

      {/* Sous le formulaire (demande du parent du 25/12/2026) : un créneau ajouté ne pousse plus
          vers le bas les boutons que le parent est en train d'utiliser. */}
      <div className="row" style={{ gap: 6, marginTop: 12 }} data-testid="schedule-windows">
        {windows.length === 0 && <span className="muted small">{t("views.rules.schedules.noWindows")}</span>}
        {windows.map((x) => (
          <span key={x.id} className="badge sand" style={{ paddingInlineEnd: 2 }}>
            {windowLabel(x)}
            <button type="button" className="icon-btn sm" aria-busy={w.saving(`creneau-${x.id}`)} aria-expanded={removingWindow === x.id}
              aria-label={t("views.rules.schedules.removeWindow")} title={t("views.rules.schedules.removeWindow")}
              onClick={(e) => { if (w.saving(`creneau-${x.id}`)) return; windowButton.current = e.currentTarget; setRemovingWindow(x.id); }}><X {...ic} size={16} /></button>
          </span>
        ))}
      </div>
      {asked && (
        // « key » : un autre créneau reprend la question depuis le début, avec le focus.
        <ConfirmBox key={asked.id} style={{ marginTop: 10 }}
          question={t("views.rules.schedules.removeWindowQuestion", { window: windowLabel(asked), name: schedule.name })}
          actions={<>
            <button type="button" className="btn-danger solid" onClick={() => {
              closeWindowQuestion();
              void w.save({ spot: `${spot}:windows`, control: `creneau-${asked.id}` }, () => delWindow(asked.id));
            }}>{t("views.rules.schedules.removeWindowConfirm")}</button>
            <button type="button" className="ghost" onClick={closeWindowQuestion}>{t("views.rules.schedules.removeCancel")}</button>
          </>}>
          {uses > 1 && <p style={{ margin: 0 }}>{t("views.rules.schedules.removeWindowShared", { count: uses })}</p>}
        </ConfirmBox>
      )}
      {windows.length > 0 && <p className="muted small" style={{ margin: "6px 0 0" }}>{t(`views.rules.schedules.effect.${schedule.kind}`)}</p>}
      <SettingNotes w={w} spot={`${spot}:windows`} />
    </div>
  );
}
