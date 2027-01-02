import { requestAnswered } from "./alertSubjects";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./supabase";
import { byApp, type ObservationData } from "./observation";
import { appLabelOf, dayKey, fmtDuration, shiftDay } from "./format";
import { errorMessage, labelMap, t } from "../i18n";
import { PAUSE_RESULT_CODES } from "./commands";
import { noteSend } from "./sendSignal";
import type { RequestAnswerChoice } from "./requestAnswer";
import type {
  AccessPolicy, AccessRequest, AgeProfile, AppRule, ChildSchedule, Command, RuleAction,
  Schedule, ScheduleWindow, ScreenTimeLimit, TimeGrant,
} from "./types";

/* =============================================================================
   LOT 2 — Chargement + agrégation des RÈGLES D'ACCÈS pour un enfant.
   Tout est lu sous RLS (le parent écrit/lit sa famille ; l'enfant lit ses
   règles côté app → transparence). Aucune donnée de contenu ici : uniquement
   des réglages (limites, blocages, plannings, bonus).
   ============================================================================= */

export interface RulesData {
  policy: AccessPolicy | null;
  limits: ScreenTimeLimit[];
  appRules: AppRule[];
  schedules: Schedule[];           // plannings de la famille (réutilisables)
  windows: ScheduleWindow[];       // fenêtres de ces plannings
  childSchedules: ChildSchedule[]; // assignations pour cet enfant
  /** Enfants de la famille à qui chaque planning est appliqué (clé : id du planning). */
  scheduleUses: ReadonlyMap<string, number>;
  grantsForDay: TimeGrant[];       // pour le calcul de la limite du relevé
  grantsToday: TimeGrant[];        // offerts pour le jour civil du parent
  grantsLoaded: boolean;
  refreshGrants: () => Promise<string | null>;
  validatedApps: Set<string>;      // nouvelles applications déjà validées (B2)
  commands: Command[];             // dernières commandes (statut)
  // Heure (ms) de la dernière LECTURE réussie des commandes (début de la requête) :
  // le statut affiché se calcule par rapport à elle (lib/commands.ts commandView).
  commandsFetchedAt: number | null;
  loading: boolean;                // PREMIER chargement d'un enfant seulement (squelette)
  error: string | null;            // échec de ce premier chargement
  /**
   * Relecture complète, en arrière-plan : la page garde ce qu'elle affiche. Rend le
   * message d'erreur (null = relue), une fois l'écran à jour.
   */
  reload: () => Promise<string | null>;
  /** Relecture LÉGÈRE des seules commandes ; rend false si elle a échoué. */
  refreshCommands: () => Promise<boolean>;
}

/**
 * Les 20 dernières commandes de l'enfant (statut + compte rendu), avec l'accusé de
 * l'appareil (LOT 19 : « Lu à … », fin de la sonnerie). Repli sans accusé si la
 * base n'a pas encore la migration 0066 (console publiée avant la migration) :
 * la liste des commandes ne doit jamais disparaître pour autant.
 */
async function commandsQuery(childId: string) {
  const query = (select: string) => supabase.from("commands").select(select).eq("child_id", childId)
    .order("created_at", { ascending: false }).limit(20);
  const withReceipts = await query("*, command_receipts(read_at, ring_ended_at, ring_end_reason)");
  if (!withReceipts.error) return withReceipts;
  return query("*");
}

export function useRules(familyId: string | null, childId: string | null, anchorDay: string | null = dayKey()): RulesData {
  const today = dayKey();
  const [policy, setPolicy] = useState<AccessPolicy | null>(null);
  const [limits, setLimits] = useState<ScreenTimeLimit[]>([]);
  const [appRules, setAppRules] = useState<AppRule[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [windows, setWindows] = useState<ScheduleWindow[]>([]);
  const [familySchedules, setFamilySchedules] = useState<ChildSchedule[]>([]);
  const childSchedules = useMemo(() => familySchedules.filter((cs) => cs.child_id === childId), [familySchedules, childId]);
  const scheduleUses = useMemo(() => {
    const uses = new Map<string, number>();
    for (const cs of familySchedules) if (cs.enabled) uses.set(cs.schedule_id, (uses.get(cs.schedule_id) ?? 0) + 1);
    return uses;
  }, [familySchedules]);
  const [grants, setGrants] = useState<TimeGrant[] | null>(null);
  const [grantsError, setGrantsError] = useState<string | null>(null);
  const grantsSeq = useRef(0);
  const [validatedApps, setValidatedApps] = useState<Set<string>>(new Set());
  const [commands, setCommands] = useState<Command[]>([]);
  const [commandsFetchedAt, setCommandsFetchedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // LOT 29 — Squelette au PREMIER chargement d'un enfant seulement. Une relecture après
  // un réglage le remettait : la page raccourcissait et l'écran remontait tout en haut.
  const loadedFor = useRef<string | null>(null);
  // Relectures qui se croisent : seule la PLUS RÉCENTE est appliquée, jamais pour un
  // enfant qui n'est plus affiché (vie privée). Une lecture dépassée rend le résultat de
  // la plus récente : qui l'attend sait ainsi que l'écran est à jour.
  const rulesSeq = useRef(0);
  const latestRules = useRef<Promise<string | null>>(Promise.resolve(null));
  const commandsSeq = useRef(0);
  const latestCommands = useRef<Promise<boolean>>(Promise.resolve(true));
  const childRef = useRef(childId);
  childRef.current = childId;

  const readCommands = useCallback(async (): Promise<boolean> => {
    if (!childId) return true;
    const seq = ++commandsSeq.current;
    const startedAt = Date.now();
    const { data, error: e } = await commandsQuery(childId);
    if (childRef.current !== childId) return true;
    if (seq !== commandsSeq.current) return latestCommands.current;
    if (e) return false;
    setCommands(data as unknown as Command[]);
    setCommandsFetchedAt(startedAt);
    return true;
  }, [childId]);

  const refreshCommands = useCallback(() => {
    const reading = readCommands();
    latestCommands.current = reading;
    return reading;
  }, [readCommands]);

  // Seuls les bonus attendent le jour du relevé. Les commandes et les autres
  // réglages doivent rester accessibles même si la liste des appareils tarde.
  const refreshGrants = useCallback(async () => {
    const seq = ++grantsSeq.current;
    if (!familyId || !childId || !anchorDay) return null;
    const { data, error } = await supabase.from("time_grants").select("*").eq("child_id", childId)
      .in("grant_date", anchorDay === today ? [today] : [anchorDay, today]);
    if (seq !== grantsSeq.current || childRef.current !== childId) return null;
    const message = error ? errorMessage(error) : null;
    setGrantsError(message);
    if (!error) setGrants(data as TimeGrant[]);
    return message;
  }, [familyId, childId, anchorDay, today]);

  const readRules = useCallback(async (): Promise<string | null> => {
    if (!familyId || !childId) { setLoading(false); return null; }
    const first = loadedFor.current !== childId;
    if (first) { setLoading(true); setError(null); }
    const seq = ++rulesSeq.current;
    const [pol, lim, ar, sch, cs, val] = await Promise.all([
      supabase.from("access_policies").select("*").eq("child_id", childId).maybeSingle(),
      supabase.from("screen_time_limits").select("*").eq("child_id", childId),
      supabase.from("app_rules").select("*").eq("child_id", childId).order("created_at"),
      supabase.from("schedules").select("*").eq("family_id", familyId).order("created_at"),
      supabase.from("child_schedules").select("*").eq("family_id", familyId),
      supabase.from("requests").select("payload").eq("child_id", childId)
        .eq("kind", "unblock_app").eq("status", "approved").eq("payload->>reason", NEW_APP_REASON)
        .order("created_at", { ascending: false }).limit(500),
      refreshCommands(),
    ]);
    // Fenêtres de tous les plannings de la famille (une seule requête).
    const scheduleIds = ((sch.data ?? []) as Schedule[]).map((s) => s.id);
    const win = scheduleIds.length > 0
      ? await supabase.from("schedule_windows").select("*").in("schedule_id", scheduleIds)
        .order("created_at") : null;   // le dernier créneau ajouté reste le dernier affiché

    if (childRef.current !== childId) return null;
    if (seq !== rulesSeq.current) return latestRules.current;

    // Tout est appliqué d'un coup. Une lecture en échec GARDE ce qui est affiché : la vider
    // ferait croire que le réglage n'existe plus.
    if (!pol.error) setPolicy((pol.data as AccessPolicy) ?? null);
    if (!lim.error) setLimits(lim.data as ScreenTimeLimit[]);
    if (!ar.error) setAppRules(ar.data as AppRule[]);
    if (!cs.error) setFamilySchedules(cs.data as ChildSchedule[]);
    if (!sch.error && !win?.error) {
      setSchedules(sch.data as Schedule[]);
      setWindows((win?.data ?? []) as ScheduleWindow[]);
    }
    if (!val.error) {
      setValidatedApps(new Set((val.data as { payload: AccessRequest["payload"] }[])
        .map((v) => v.payload?.package_name).filter((x): x is string => typeof x === "string")));
    }

    const failure = [pol, lim, ar, sch, win, cs, val].find((res) => res?.error)?.error;
    const message = failure ? errorMessage(failure) : null;
    // En tête de page au premier chargement seulement. Ensuite, c'est la carte touchée qui
    // le dit (useSettingsWriter) : un message en tête décalerait la page, hors de l'écran.
    if (first || message == null) setError(message);
    loadedFor.current = childId;
    setLoading(false);
    return message;
  }, [familyId, childId, refreshCommands]);

  const refreshRules = useCallback(() => {
    const reading = readRules();
    latestRules.current = reading;
    return reading;
  }, [readRules]);

  useEffect(() => { void refreshRules(); }, [refreshRules]);
  useEffect(() => { void refreshGrants(); }, [refreshGrants]);

  const reload = useCallback(async () => {
    const [rulesError, bonusError] = await Promise.all([refreshRules(), refreshGrants()]);
    return rulesError ?? bonusError;
  }, [refreshRules, refreshGrants]);

  return {
    policy, limits, appRules, schedules, windows, childSchedules, scheduleUses,
    grantsForDay: grants?.filter((g) => g.grant_date === anchorDay) ?? [],
    grantsToday: grants?.filter((g) => g.grant_date === today) ?? [],
    grantsLoaded: grants !== null || grantsError !== null, refreshGrants,
    validatedApps, commands, commandsFetchedAt, loading, error: error ?? grantsError, reload, refreshCommands,
  };
}

/* --------------------------- Enregistrement d'un réglage ----------------- */
/**
 * LOT 29 — N'écrit QUE les colonnes modifiées. Avant, chaque réglage récrivait toute la
 * ligne telle que la page l'avait lue : il annulait ce qu'un autre parent, ou un autre
 * champ, venait d'enregistrer. Première ligne d'un enfant : les autres colonnes prennent
 * les valeurs par défaut de la base (migration 0007), les mêmes que celles affichées.
 */
export async function savePolicy(
  familyId: string, childId: string,
  patch: Partial<Omit<AccessPolicy, "id" | "family_id" | "child_id">>,
): Promise<{ error: string | null }> {
  const { error } = await supabase.from("access_policies")
    .upsert({ family_id: familyId, child_id: childId, ...patch }, { onConflict: "child_id" });
  return { error: error ? errorMessage(error) : null };
}

/** Limites par jour : jour (0 = dimanche … 6 = samedi) → minutes. */
export type DayLimits = Readonly<Record<string, number>>;

/** LA limite de temps de l'enfant : quotidienne (null = aucune) ou par jour. L'autre est mise de côté (0108). */
export async function saveTimeLimit(
  childId: string, limit: { daily: number | null } | { days: DayLimits },
): Promise<{ error: string | null }> {
  const { error } = await supabase.rpc("time_limits_save", "days" in limit
    ? { p_child: childId, p_mode: "weekday", p_days: limit.days }
    : { p_child: childId, p_mode: "daily", p_daily: limit.daily });
  return { error: error ? errorMessage(error) : null };
}

/**
 * Laquelle des deux limites s'applique, et ce que chaque champ montre. `both` : réglage d'avant
 * le 27/12/2026, où les limites par jour remplaçaient la quotidienne ces jours-là seulement.
 */
export function timeLimitState(
  policy: Pick<AccessPolicy, "daily_limit_minutes" | "limit_set_aside"> | null,
  limits: readonly { day_of_week: number | null; limit_minutes: number }[],
): { inForce: "daily" | "weekday" | "both"; daily: number | null; days: DayLimits } {
  const days = Object.fromEntries(limits.filter((l) => l.day_of_week != null).map((l) => [String(l.day_of_week), l.limit_minutes]));
  const daily = policy?.daily_limit_minutes ?? null;
  if (Object.keys(days).length === 0) return { inForce: "daily", daily, days: policy?.limit_set_aside?.days ?? {} };
  return daily == null
    ? { inForce: "weekday", daily: policy?.limit_set_aside?.daily ?? null, days }
    : { inForce: "both", daily, days };
}

/** Une catégorie ou une application de l'enfant. */
export interface RuleScope {
  familyId: string; childId: string;
  type: AppRule["target_type"]; value: string;
}

/** Quota proposé quand une règle devient « Limiter ». */
export const DEFAULT_QUOTA_MINUTES = 30;

/** Règle d'une catégorie ou d'une application ; null = « Libre » (plus de règle). */
export async function saveRule(target: RuleScope, action: RuleAction | null): Promise<{ error: string | null }> {
  const { error } = action == null
    ? await supabase.from("app_rules").delete().eq("child_id", target.childId)
      .eq("target_type", target.type).eq("target_value", target.value)
    : await supabase.from("app_rules").upsert(
      { family_id: target.familyId, child_id: target.childId, target_type: target.type, target_value: target.value,
        action, daily_limit_minutes: action === "limit" ? DEFAULT_QUOTA_MINUTES : null },
      { onConflict: "child_id,target_type,target_value" });
  return { error: error ? errorMessage(error) : null };
}

/** Une note ne réécrit ni l’action ni le quota, et ne recrée pas une règle supprimée. */
export async function saveRuleNote(rule: AppRule, text: string) {
  const { data, error } = await supabase.from("app_rules").update({ parent_note: text.trim() || null })
    .eq("id", rule.id).eq("child_id", rule.child_id).eq("action", rule.action).select("id");
  if (error) return { error: errorMessage(error) };
  return data?.length ? { error: null } : { error: t("views.rules.noteChanged"), gone: true };
}

/** Quotas conseillés de plusieurs catégories (préréglage), en une seule écriture. */
export async function saveCategoryLimits(
  familyId: string, childId: string, limits: readonly { category: string; minutes: number }[],
): Promise<{ error: string | null }> {
  const { error } = await supabase.from("app_rules").upsert(
    limits.map((l) => ({
      family_id: familyId, child_id: childId, target_type: "category", target_value: l.category,
      action: "limit", daily_limit_minutes: l.minutes,
    })),
    { onConflict: "child_id,target_type,target_value" });
  return { error: error ? errorMessage(error) : null };
}

/**
 * Quota d'une règle « Limiter », et de lui seul. `gone` : la règle n'est plus « Limiter »
 * sur le serveur (changée ailleurs) ; l'enregistrer quand même annulerait ce changement.
 */
export async function saveQuota(target: RuleScope, minutes: number): Promise<{ error: string | null; gone?: boolean }> {
  const { data, error } = await supabase.from("app_rules").update({ daily_limit_minutes: minutes })
    .eq("child_id", target.childId).eq("target_type", target.type).eq("target_value", target.value)
    .eq("action", "limit").select("id");
  if (error) return { error: errorMessage(error) };
  return (data ?? []).length > 0 ? { error: null } : { error: t("views.rules.ruleChanged"), gone: true };
}

/* --------------------------- Limites quotidiennes (lecture seule) -------- */
type DailyRules = Pick<RulesData, "policy" | "limits" | "appRules" | "grantsForDay">;

/** La jauge et les sept colonnes utilisent les bonus de leur propre jour. */
export function useDailyLimits(childId: string, day: string) {
  const [rules, setRules] = useState<(Omit<DailyRules, "grantsForDay"> & { grants: TimeGrant[]; day: string }) | null>(null);
  useEffect(() => {
    let active = true;
    setRules(null);
    void (async () => {
      const [pol, lim, apps, grants] = await Promise.all([
        supabase.from("access_policies").select("daily_limit_minutes,shared_limit").eq("child_id", childId).maybeSingle(),
        supabase.from("screen_time_limits").select("day_of_week,limit_minutes").eq("child_id", childId),
        supabase.from("app_rules").select("target_type,target_value,action").eq("child_id", childId),
        supabase.from("time_grants").select("grant_date,scope_package,bonus_minutes").eq("child_id", childId)
          .gte("grant_date", shiftDay(day, -6)).lte("grant_date", day),
      ]);
      if (!active || pol.error || lim.error || apps.error || grants.error) return;
      setRules({ policy: pol.data as AccessPolicy | null, limits: lim.data as ScreenTimeLimit[],
        appRules: apps.data as AppRule[], grants: grants.data as TimeGrant[], day });
    })();
    return () => { active = false; };
  }, [childId, day]);
  return (date: string): DailyRules | null => rules?.day === day
    ? { ...rules, grantsForDay: rules.grants.filter((g) => g.grant_date === date) } : null;
}

/** Même approximation des exemptions fixes que le téléphone, sans ses composants résolus dynamiquement. */
/** Ce que le calcul du jour lit d'un enfant (la page détaillée et les cartes de l'accueil). */
export type DailyObs = Pick<ObservationData, "usage" | "devices" | "inventory" | "anchorDay">;

export function dailyUsage(obs: DailyObs, rules: DailyRules) {
  const separate = rules.policy?.shared_limit === false;
  const groups = new Map<string, ObservationData["usage"]>();
  for (const row of obs.usage) {
    if (row.day !== obs.anchorDay) continue;
    const key = separate ? row.device_id : "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  const scores = Array.from(groups, ([id, rows]) => ({ id, ...scoreUsage(obs, rules, rows) }));
  const best = scores.sort((a, b) => b.counted - a.counted)[0];
  const device = separate && best ? obs.devices.find((d) => d.id === best.id) : null;
  const deviceNote = separate ? t("views.rules.timeLimits.mostUsed", {
    device: device?.label || device?.model || t("common.none"),
  }) : null;
  return { ...(best ?? scoreUsage(obs, rules, [])), deviceNote, day: obs.anchorDay };
}

/** Même cumul par application pour les bonus du relevé et ceux déjà offerts ce matin. */
export function grantTargets(grants: TimeGrant[], inventory: ObservationData["inventory"], apps: ReturnType<typeof byApp> = []) {
  const bonuses = new Map<string, number>();
  for (const { scope_package: pkg, bonus_minutes: minutes } of grants) {
    if (pkg && minutes > 0) bonuses.set(pkg, (bonuses.get(pkg) ?? 0) + minutes);
  }
  const targeted = Array.from(bonuses, ([pkg, minutes]) => {
    const name = inventory.find((a) => a.package_name === pkg)?.app_label
      ?? apps.find((a) => a.packageName === pkg)?.label ?? null;
    return { pkg, text: t("views.rules.timeLimits.targetBonus", { minutes, app: appLabelOf(name, pkg) }) };
  });
  return { bonuses, targeted };
}

function scoreUsage(obs: DailyObs, rules: DailyRules, rows: ObservationData["usage"]) {
  const apps = byApp(rows, obs.anchorDay, obs.anchorDay);
  const limit = effectiveDailyLimit(rules.policy, rules.limits, rules.grantsForDay, new Date(obs.anchorDay + "T12:00:00"));
  const { bonuses, targeted } = grantTargets(rules.grantsForDay, obs.inventory, apps);

  // Comme quotasFor, chaque application compare le temps TOTAL à son propre plafond.
  // L'ordre réel est inconnu. Même en utilisant d'abord les applications les moins
  // bonifiées, un dépassement de leur plafond cumulé est impossible à éviter.
  const bonus = (pkg: string) => bonuses.get(pkg) ?? 0;
  let counted = 0, exempt = 0, exceeded = false;
  for (const a of apps.sort((a, b) => bonus(a.packageName) - bonus(b.packageName))) {
    if (isNotCountedToday(a.packageName, a.category ?? null, rules.appRules)) {
      exempt += a.ms;
      continue;
    }
    counted += a.ms;
    if (limit != null && counted > (limit + bonus(a.packageName)) * 60_000) exceeded = true;
  }
  const used = fmtDuration(counted);
  const label = limit == null ? used : t("views.rules.timeLimits.usageOfLimit", { used, limit: fmtDuration(limit * 60_000) });
  return { counted, exempt, limit, label, exceeded, targeted };
}

/* --------------------------- Jours de la semaine ------------------------- */
// Ordre d'affichage lundi→dimanche, mais indices 0=dimanche … 6=samedi (aligné
// JS Date.getDay() et sur le bitmask dow_mask de schedule_windows). Libellés
// traduits (enums.dowShort.d0…d6), relus à chaque accès.
const DOW_INDEXES = [0, 1, 2, 3, 4, 5, 6] as const;
export const DOW_LABELS: Readonly<Record<number, string>> = labelMap(
  DOW_INDEXES.map(String) as `${(typeof DOW_INDEXES)[number]}`[],
  (d) => t(`enums.dowShort.d${d}`),
);
export const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0]; // affichage semaine FR (lundi d'abord)

export function dowBit(day: number): number { return 1 << day; }
export function dowMaskHas(mask: number, day: number): boolean { return (mask & dowBit(day)) !== 0; }

export function dowMaskLabel(mask: number): string {
  if (mask === 127) return t("enums.dowMask.everyDay");
  if (mask === 0b0111110) return t("enums.dowMask.weekdays");   // lun→ven
  if (mask === 0b1000001) return t("enums.dowMask.weekend");    // sam+dim
  return DOW_ORDER.filter((d) => dowMaskHas(mask, d)).map((d) => DOW_LABELS[d]).join(t("enums.dowMask.separator"));
}

/* --------------------------- Minutes ↔ HH:MM ----------------------------- */
export function minutesToHHMM(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((x) => parseInt(x, 10) || 0);
  return (h * 60 + m) % 1440;
}

/* --------------------------- Préréglages par âge (V6) -------------------- */
// Repères indicatifs d'aide à la décision (A11) — ajustables par le parent.
export interface AgePreset {
  readonly label: string;    // traduit (getter : relu dans la langue active)
  dailyMinutes: number;      // limite quotidienne globale conseillée
  weekendMinutes: number;    // samedi & dimanche
  bedtime: { start: string; end: string }; // Downtime conseillé
  categoryLimits: { category: string; minutes: number }[];
}

export const AGE_PRESETS: Record<AgeProfile, AgePreset> = {
  young_child: {
    get label() { return t("enums.ageProfilePreset.young_child"); },
    dailyMinutes: 45,
    weekendMinutes: 60,
    bedtime: { start: "19:30", end: "07:00" },
    categoryLimits: [
      { category: "game", minutes: 20 },
      { category: "video", minutes: 20 },
    ],
  },
  preteen: {
    get label() { return t("enums.ageProfilePreset.preteen"); },
    dailyMinutes: 90,
    weekendMinutes: 150,
    bedtime: { start: "21:00", end: "07:00" },
    categoryLimits: [
      { category: "game", minutes: 45 },
      { category: "social", minutes: 30 },
      { category: "video", minutes: 45 },
    ],
  },
  teen: {
    get label() { return t("enums.ageProfilePreset.teen"); },
    dailyMinutes: 150,
    weekendMinutes: 240,
    bedtime: { start: "22:30", end: "06:45" },
    categoryLimits: [
      { category: "social", minutes: 60 },
      { category: "game", minutes: 60 },
    ],
  },
};

/**
 * Repère d'âge dont TOUTES les valeurs sont celles enregistrées, sinon null. L'heure de coucher
 * conseillée n'est pas comparée : appliquer un repère ne l'enregistre pas (elle se règle au planning).
 */
export function matchingAgePreset(
  policy: { daily_limit_minutes: number | null } | null,
  limits: readonly { day_of_week: number | null; limit_minutes: number }[],
  appRules: readonly { target_type: string; target_value: string; action: string; daily_limit_minutes: number | null }[],
): AgeProfile | null {
  // Ce qui s'applique vraiment chaque jour : sa limite, sinon la quotidienne (réglages d'avant 0108).
  const inForce = (day: number) => limits.find((l) => l.day_of_week === day)?.limit_minutes ?? policy?.daily_limit_minutes ?? null;
  return (Object.keys(AGE_PRESETS) as AgeProfile[]).find((k) => {
    const p = AGE_PRESETS[k];
    return Object.entries(presetDays(p)).every(([day, minutes]) => inForce(Number(day)) === minutes)
      && p.categoryLimits.every((c) => appRules.some((r) => r.target_type === "category" && r.target_value === c.category
        && r.action === "limit" && r.daily_limit_minutes === c.minutes));
  }) ?? null;
}

/** Un repère par âge a deux durées, semaine et week-end : ce sont des limites par jour. */
export function presetDays(p: Pick<AgePreset, "dailyMinutes" | "weekendMinutes">): DayLimits {
  return Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), d === 0 || d === 6 ? p.weekendMinutes : p.dailyMinutes]));
}

/* --------------------------- Limite effective du jour -------------------- */
// Limite du jour = (limite du jour de semaine, sinon défaut global) + bonus
// « pour tout » du jour. null = aucune limite globale. (Un bonus accordé sur
// UNE application repousse les limites pour cette application seulement.)
export function effectiveDailyLimit(
  policy: AccessPolicy | null,
  limits: ScreenTimeLimit[],
  grantsForDay: TimeGrant[],
  date: Date,
): number | null {
  const dow = date.getDay();
  const perDay = limits.find((l) => l.day_of_week === dow);
  const base = perDay
    ? perDay.limit_minutes
    : (policy?.daily_limit_minutes ?? null);
  if (base == null) return null;
  return base + globalBonus(grantsForDay);
}

export function globalBonus(grants: TimeGrant[]) {
  return grants.filter((g) => g.scope_package == null)
    .reduce((s, g) => s + g.bonus_minutes, 0);
}

/* --------------------------- Ce qui compte dans la limite du jour -------- */
// Miroir de la règle appliquée sur le téléphone (QuotaUsage / PolicyEngine,
// LOT 13a) : une application « toujours autorisée » — par sa propre règle, ou par
// celle de sa catégorie si elle n'a pas elle-même une règle « Bloquer » ou
// « Limiter » — ne consomme pas la limite du jour.
export function isAlwaysAllowed(pkg: string, category: string | null, appRules: AppRule[]): boolean {
  const app = appRules.find((r) => r.target_type === "package" && r.target_value === pkg);
  if (app?.action === "always_allow") return true;
  if (app?.action === "block" || app?.action === "limit") return false;
  return category != null
    && appRules.some((r) => r.target_type === "category" && r.target_value === category && r.action === "always_allow");
}

// Approximation : la jauge reprend les exclusions FIXES de SystemExemptions.kt
// (téléphonie, aide d'urgence, interface système) + notre appli ; le téléphone
// exclut en plus des paquets résolus sur l'appareil (composeur par défaut et du
// système, lanceur par défaut et lanceurs du système, gestionnaires d'urgence du
// système). Côté exclusions, la jauge peut donc compter un peu plus que le
// téléphone, jamais moins. Les Réglages (com.android.settings) ne sont exclus
// nulle part : ils sont comptés. Écart vérifié en CI : scripts/check-exemptions.mjs.
export const NOT_COUNTED_SYSTEM_PACKAGES: readonly string[] = [
  "fr.controleparental.child",
  "fr.coconfamilial.enfant",
  "android",
  "com.android.systemui",
  "com.android.packageinstaller",
  "com.google.android.packageinstaller",
  "com.android.permissioncontroller",
  "com.google.android.permissioncontroller",
  "com.android.dialer",
  "com.google.android.dialer",
  "com.samsung.android.dialer",
  "com.android.phone",
  "com.android.server.telecom",
  "com.android.emergency",
  "com.android.incallui",
  "com.samsung.android.incallui",
  "com.google.android.apps.safetyhub",
];
const NOT_COUNTED = new Set(NOT_COUNTED_SYSTEM_PACKAGES);

/** Temps hors limite du jour : fonction du téléphone ou application toujours autorisée. */
export function isNotCountedToday(pkg: string, category: string | null, appRules: AppRule[]): boolean {
  return NOT_COUNTED.has(pkg) || isAlwaysAllowed(pkg, category, appRules);
}

/* --------------------------- Validation d'une nouvelle application ------- */
// Valeur de payload.reason d'une demande de validation (kind = unblock_app). Une
// demande ACCEPTÉE de ce type vaut validation : le téléphone la lit et sort
// l'application de l'attente, SANS règle « Autoriser » — elle reste donc soumise
// à toutes les limites (LOT 13a).
export const NEW_APP_REASON = "new_app";

export function isNewAppRequest(req: Pick<AccessRequest, "kind" | "payload">): boolean {
  return req.kind === "unblock_app" && req.payload?.reason === NEW_APP_REASON;
}

/** Le parent valide lui-même une nouvelle application (trace visible de l'enfant). */
export async function validateNewApp(
  args: { familyId: string; childId: string; packageName: string },
): Promise<{ error: string | null }> {
  const { data: auth } = await supabase.auth.getUser();
  const { error } = await supabase.from("requests").insert({
    family_id: args.familyId, child_id: args.childId, kind: "unblock_app",
    payload: { package_name: args.packageName, reason: NEW_APP_REASON },
    status: "approved", decided_by: auth.user?.id ?? null, decided_at: new Date().toISOString(),
  });
  return { error: error ? errorMessage(error) : null };
}

/* --------------------------- Répondre à une demande ---------------------- */
/** Ce que l'enfant demande, dans des mots pour lui (message de réponse). */
function askedInChildWords(req: Pick<AccessRequest, "kind" | "payload">, app: string | null): string {
  if (req.kind === "reward") return t("requestAnswer.told.what.reward");
  if (req.kind === "browse") return t("requestAnswer.told.what.site", { site: String(req.payload?.domain ?? "") });
  if (req.kind === "extra_time") {
    return req.payload?.scope === "app" && app ? t("requestAnswer.told.what.timeApp", { app }) : t("requestAnswer.told.what.time");
  }
  return app ? t("requestAnswer.told.what.app", { app }) : t("requestAnswer.told.what.anyApp");
}

/** La phrase complète que l'enfant lira (notification et onglet « Messages »). */
export function answerMessage(req: Pick<AccessRequest, "kind" | "payload">, choice: RequestAnswerChoice, app: string | null): string {
  const what = askedInChildWords(req, app);
  const answer = !choice.approve ? t("requestAnswer.told.no", { what })
    : choice.minutes != null ? t("requestAnswer.told.yesMinutes", { what, minutes: choice.minutes })
    : choice.today ? t("requestAnswer.told.yesToday", { what })
    : t("requestAnswer.told.yes", { what });
  return choice.note ? t("requestAnswer.told.withReason", { answer, note: choice.note }) : answer;
}

/**
 * Répond à une demande : décision, effet (bonus, règle, site) et message à l'enfant, en UNE
 * transaction du serveur (0099) — jamais de demande « acceptée » sans effet. Seule une demande
 * encore en attente est tranchée ; l'appareil ne peut pas en réécrire le contenu (0032).
 * [unblock] : règles « Bloquer » du site à retirer d'abord (accord durable, confirmé).
 */
export async function answerRequest(
  req: Pick<AccessRequest, "id" | "child_id" | "kind" | "payload">, choice: RequestAnswerChoice,
  options: { app?: string | null; unblock?: string[] } = {},
): Promise<{ decided: boolean; error: string | null }> {
  const { data, error } = await supabase.rpc("request_answer", {
    p_request: req.id, p_approve: choice.approve, p_minutes: choice.minutes ?? null, p_today: choice.today ?? false,
    p_note: choice.note || null, p_message: answerMessage(req, choice, options.app ?? null),
    // Jour LOCAL : le jour du serveur (UTC) daterait de la veille un bonus donné peu après minuit.
    p_day: dayKey(0), p_unblock: options.unblock ?? [],
  });
  if (error) return { decided: false, error: errorMessage(error) };
  const decided = (data as { decided?: boolean } | null)?.decided === true;
  if (decided) requestAnswered(req.child_id, req.id);
  return { decided, error: null };
}

/** Retire un accord donné pour la journée. */
export async function withdrawTodayAnswer(id: string): Promise<{ error: string | null }> {
  const { error } = await supabase.rpc("request_withdraw_today", { p_request: id });
  return { error: error ? errorMessage(error) : null };
}

export function isVacationActive(policy: AccessPolicy | null): boolean {
  if (!policy?.vacation_from || !policy?.vacation_until) return false;
  const today = dayKey(0);
  return policy.vacation_from <= today && today <= policy.vacation_until;
}

/* --------------------------- Envoi d'une commande ------------------------ */
export async function sendCommand(
  args: {
    familyId: string; childId: string; deviceId: string;
    type: Command["type"]; payload?: Record<string, unknown>;
  },
): Promise<{ error: string | null }> {
  // Pas de réveil par push : le téléphone vient chercher ses commandes, toutes les 15 s, ou
  // toutes les 3 s tant que le battement de l'application le demande. Il part donc maintenant.
  noteSend();
  const { error } = await supabase.from("commands").insert({
    family_id: args.familyId, child_id: args.childId, device_id: args.deviceId,
    type: args.type, payload: args.payload ?? {},
  });
  return { error: error ? errorMessage(error) : null };
}

/**
 * LOT 29 — Dernière commande exécutée qui dit si CE téléphone est en pause, au-delà des 20
 * dernières commandes affichées. `error` : rien n'a pu être lu (à ne pas confondre avec
 * « aucune », commandes effacées ou purgées).
 */
export async function lastPauseReport(
  childId: string, deviceId: string,
): Promise<{ command: Command | null; error: boolean }> {
  const { data, error } = await supabase.from("commands").select("*")
    .eq("child_id", childId).eq("device_id", deviceId).eq("status", "acked")
    .in("result_code", [...PAUSE_RESULT_CODES])
    .order("created_at", { ascending: false }).limit(1);
  return { command: ((data ?? []) as Command[])[0] ?? null, error: error != null };
}

/**
 * Annule une commande que le téléphone n'a pas encore reçue. `tooLate` : il l'a relevée
 * (ou elle a expiré) entre-temps, elle ne peut plus être annulée.
 */
export async function cancelCommand(id: string): Promise<{ error: string | null; tooLate: boolean }> {
  const { data, error } = await supabase.from("commands")
    .update({ status: "cancelled" }).eq("id", id).eq("status", "pending").select("id");
  if (error) return { error: errorMessage(error), tooLate: false };
  return { error: null, tooLate: (data ?? []).length === 0 };
}

export const SCHEDULE_KIND_LABEL: Readonly<Record<Schedule["kind"], string>> = labelMap(
  ["downtime", "allowed", "blocked", "school"], (k) => t(`enums.scheduleKind.${k}`));

export const REQUEST_KIND_LABEL: Readonly<Record<AccessRequest["kind"], string>> = labelMap(
  ["extra_time", "unblock_app", "reward", "browse"], (k) => t(`enums.requestKind.${k}`));
