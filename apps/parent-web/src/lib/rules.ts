import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import { dayKey } from "./format";
import { errorMessage, labelMap, t } from "../i18n";
import type {
  AccessPolicy, AccessRequest, AgeProfile, AppRule, ChildSchedule, Command,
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
  grantsToday: TimeGrant[];        // bonus du jour
  validatedApps: Set<string>;      // nouvelles applications déjà validées (B2)
  commands: Command[];             // dernières commandes (statut)
  // Heure (ms) de la dernière LECTURE réussie des commandes (début de la requête) :
  // le statut affiché se calcule par rapport à elle (lib/commands.ts commandView).
  commandsFetchedAt: number | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
  /** Relecture LÉGÈRE des seules commandes (sans squelette) ; rien si l'enfant a changé. */
  refreshCommands: () => Promise<void>;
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

export function useRules(familyId: string | null, childId: string | null): RulesData {
  const [policy, setPolicy] = useState<AccessPolicy | null>(null);
  const [limits, setLimits] = useState<ScreenTimeLimit[]>([]);
  const [appRules, setAppRules] = useState<AppRule[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [windows, setWindows] = useState<ScheduleWindow[]>([]);
  const [childSchedules, setChildSchedules] = useState<ChildSchedule[]>([]);
  const [grantsToday, setGrantsToday] = useState<TimeGrant[]>([]);
  const [validatedApps, setValidatedApps] = useState<Set<string>>(new Set());
  const [commands, setCommands] = useState<Command[]>([]);
  const [commandsFetchedAt, setCommandsFetchedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Garde des lectures de commandes : seule la PLUS RÉCENTE est appliquée, et
  // jamais pour un enfant qui n'est plus affiché (vie privée).
  const commandsSeq = useRef(0);
  const childRef = useRef(childId);
  childRef.current = childId;

  const load = useCallback(async () => {
    if (!familyId || !childId) { setLoading(false); return; }
    setLoading(true);
    setError(null);
    const today = dayKey(0);
    const seq = ++commandsSeq.current;
    const startedAt = Date.now();

    const [pol, lim, ar, sch, cs, gr, cmd, val] = await Promise.all([
      supabase.from("access_policies").select("*").eq("child_id", childId).maybeSingle(),
      supabase.from("screen_time_limits").select("*").eq("child_id", childId),
      supabase.from("app_rules").select("*").eq("child_id", childId).order("created_at"),
      supabase.from("schedules").select("*").eq("family_id", familyId).order("created_at"),
      supabase.from("child_schedules").select("*").eq("child_id", childId),
      supabase.from("time_grants").select("*").eq("child_id", childId).eq("grant_date", today),
      commandsQuery(childId),
      supabase.from("requests").select("payload").eq("child_id", childId)
        .eq("kind", "unblock_app").eq("status", "approved").eq("payload->>reason", NEW_APP_REASON)
        .order("created_at", { ascending: false }).limit(500),
    ]);

    if (pol.error) setError(errorMessage(pol.error)); else setPolicy((pol.data as AccessPolicy) ?? null);
    if (!lim.error) setLimits(lim.data as ScreenTimeLimit[]);
    if (!ar.error) setAppRules(ar.data as AppRule[]);
    if (!cs.error) setChildSchedules(cs.data as ChildSchedule[]);
    if (!gr.error) setGrantsToday(gr.data as TimeGrant[]);
    if (!cmd.error && seq === commandsSeq.current && childRef.current === childId) {
      setCommands(cmd.data as unknown as Command[]);
      setCommandsFetchedAt(startedAt);
    }
    if (!val.error && childRef.current === childId) {
      setValidatedApps(new Set((val.data as { payload: AccessRequest["payload"] }[])
        .map((v) => v.payload?.package_name).filter((x): x is string => typeof x === "string")));
    }

    const scheduleList = (sch.error ? [] : (sch.data as Schedule[]));
    setSchedules(scheduleList);
    // Fenêtres de tous les plannings de la famille (une seule requête).
    if (scheduleList.length > 0) {
      const ids = scheduleList.map((s) => s.id);
      const w = await supabase.from("schedule_windows").select("*").in("schedule_id", ids);
      if (!w.error) setWindows(w.data as ScheduleWindow[]);
    } else {
      setWindows([]);
    }

    setLoading(false);
  }, [familyId, childId]);

  useEffect(() => { void load(); }, [load]);

  const refreshCommands = useCallback(async () => {
    if (!childId) return;
    const seq = ++commandsSeq.current;
    const startedAt = Date.now();
    const { data, error: e } = await commandsQuery(childId);
    if (e || seq !== commandsSeq.current || childRef.current !== childId) return;
    setCommands(data as unknown as Command[]);
    setCommandsFetchedAt(startedAt);
  }, [childId]);

  return {
    policy, limits, appRules, schedules, windows, childSchedules, grantsToday,
    validatedApps, commands, commandsFetchedAt, loading, error, reload: load, refreshCommands,
  };
}

/* --------------------------- Limites quotidiennes (lecture seule) -------- */
// LOT 10 — lecture STRICTEMENT nécessaire à l'histogramme de la Vue d'ensemble
// (ligne de limite) : mêmes tables/RLS que useRules, deux colonnes seulement.
// Renvoie la limite DE BASE d'un jour (limite du jour de semaine, sinon défaut
// global), en minutes, ou null s'il n'y a aucune limite. Les bonus ne sont pas
// inclus (ils ne sont connus que pour aujourd'hui).
export function useDailyLimits(childId: string | null): { limitFor: (day: string) => number | null; ready: boolean } {
  const [global, setGlobal] = useState<number | null>(null);
  const [perDay, setPerDay] = useState<Map<number, number>>(new Map());
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    setReady(false); setGlobal(null); setPerDay(new Map());
    if (!childId) return;
    void (async () => {
      const [pol, lim] = await Promise.all([
        supabase.from("access_policies").select("daily_limit_minutes").eq("child_id", childId).maybeSingle(),
        supabase.from("screen_time_limits").select("day_of_week,limit_minutes").eq("child_id", childId),
      ]);
      if (!active) return;   // sélection changée → on jette ce résultat
      if (!pol.error) setGlobal((pol.data as { daily_limit_minutes: number | null } | null)?.daily_limit_minutes ?? null);
      if (!lim.error) {
        setPerDay(new Map((lim.data as { day_of_week: number; limit_minutes: number }[])
          .map((l) => [l.day_of_week, l.limit_minutes])));
      }
      setReady(true);
    })();
    return () => { active = false; };
  }, [childId]);

  const limitFor = useCallback((day: string) => {
    const dow = new Date(day + "T00:00:00").getDay();
    return perDay.get(dow) ?? global;
  }, [perDay, global]);

  return { limitFor, ready };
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

/* --------------------------- Limite effective du jour -------------------- */
// Limite du jour = (limite du jour de semaine, sinon défaut global) + bonus
// « pour tout » du jour. null = aucune limite globale. (Un bonus accordé sur
// UNE application repousse les limites pour cette application seulement.)
export function effectiveDailyLimit(
  policy: AccessPolicy | null,
  limits: ScreenTimeLimit[],
  grantsToday: TimeGrant[],
  date = new Date(),
): number | null {
  const dow = date.getDay();
  const perDay = limits.find((l) => l.day_of_week === dow);
  const base = perDay
    ? perDay.limit_minutes
    : (policy?.daily_limit_minutes ?? null);
  if (base == null) return null;
  const bonus = grantsToday
    .filter((g) => g.scope_package == null)
    .reduce((s, g) => s + g.bonus_minutes, 0);
  return base + bonus;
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

/* --------------------------- Décision GARDÉE d'une demande (K16) --------- */
// Le parent ne tranche que la demande TELLE QU'AFFICHÉE : toujours en attente,
// même type, mêmes champs du payload. L'effet (bonus, règle, domaine) n'est créé
// qu'ENSUITE, et seulement si la décision a porté sur une ligne. Côté serveur,
// la migration 0032 interdit déjà à l'appareil de réécrire une demande en attente.
const GUARDED_PAYLOAD_KEYS = ["package_name", "minutes", "scope", "reason", "domain"] as const;

export async function decidePendingRequest(
  req: Pick<AccessRequest, "id" | "kind" | "payload">,
  decision: { status: "approved" | "denied"; decidedBy: string | null; parentNote?: string | null },
): Promise<{ decided: boolean; error: string | null }> {
  let update = supabase.from("requests")
    .update({
      status: decision.status, decided_by: decision.decidedBy, decided_at: new Date().toISOString(),
      ...(decision.parentNote !== undefined ? { parent_note: decision.parentNote } : {}),
    })
    .eq("id", req.id).eq("status", "pending").eq("kind", req.kind);
  // Champ absent de la demande affichée → il doit l'être encore (aucun ajout).
  for (const key of GUARDED_PAYLOAD_KEYS) {
    const value = req.payload?.[key];
    update = value == null
      ? update.is(`payload->>${key}`, null)
      : update.eq(`payload->>${key}`, String(value));
  }
  const { data, error } = await update.select("id");
  if (error) return { decided: false, error: errorMessage(error) };
  return { decided: (data ?? []).length > 0, error: null };
}

/**
 * L'effet d'un accord n'a pas pu être créé : la demande repasse en attente (comme
 * avant, quand l'effet était créé d'abord), pour que le parent puisse réessayer.
 * Erreur aussi si aucune ligne n'a été remise en attente : la demande reste alors
 * « acceptée » sans effet, l'appelant doit le dire (approvalStuckMessage).
 */
export async function reopenApprovedRequest(id: string): Promise<{ error: string | null }> {
  const { data, error } = await supabase.from("requests")
    .update({ status: "pending", decided_by: null, decided_at: null, parent_note: null })
    .eq("id", id).eq("status", "approved")
    .select("id");
  if (error) return { error: errorMessage(error) };
  if ((data ?? []).length === 0) return { error: t("views.requests.reopenNotApplied") };
  return { error: null };
}

/**
 * Accord enregistré, mais ni l'effet ({effectError}) ni la remise en attente
 * n'ont abouti : message honnête selon l'effet manquant (bonus, règle, site).
 */
export function approvalStuckMessage(req: Pick<AccessRequest, "kind">, effectError: string): string {
  if (req.kind === "browse") return t("views.requests.approvalStuck.site", { error: effectError });
  if (req.kind === "unblock_app") return t("views.requests.approvalStuck.app", { error: effectError });
  return t("views.requests.approvalStuck.bonus", { error: effectError });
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
  const { error } = await supabase.from("commands").insert({
    family_id: args.familyId, child_id: args.childId, device_id: args.deviceId,
    type: args.type, payload: args.payload ?? {},
  });
  // Pas de réveil par push : le téléphone relève ses commandes toutes les ~15 s
  // (LOT 14 : l'Edge Function dispatch-push, qui ne pouvait rien envoyer, est retirée).
  return { error: error ? errorMessage(error) : null };
}

export const SCHEDULE_KIND_LABEL: Readonly<Record<Schedule["kind"], string>> = labelMap(
  ["downtime", "allowed", "blocked", "school"], (k) => t(`enums.scheduleKind.${k}`));

export const REQUEST_KIND_LABEL: Readonly<Record<AccessRequest["kind"], string>> = labelMap(
  ["extra_time", "unblock_app", "reward", "browse"], (k) => t(`enums.requestKind.${k}`));
