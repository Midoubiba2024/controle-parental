import { episodeDuration, filterExplanation } from "./filterHistory";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./supabase";
import { errorMessage, t } from "../i18n";
import { fmtAgo } from "./format";
import { minutesToHHMM } from "./rules";
import type { View } from "../components/Dashboard";
import { concerns, isRead, notificationTag, occurrence, withReads, projectPending, type Subject } from "./alertRead";
import { useSubjectObserver } from "./alertSubjects";
import type { Child } from "./types";
export { isRead } from "./alertRead";

/* =============================================================================
   LOT 14 — Centre d'alertes des parents. La base est la source de vérité
   (public.parent_alerts, alimentée par déclencheurs — migrations 0040/0041) ;
   la console lit, s'abonne en direct (Realtime) et marque lu / non lu PAR
   PARENT (RPC alerts_mark_read / alerts_mark_all_read).
   ============================================================================= */

export const ALERT_TYPES = [
  "sos", "sos_ended", "zone_enter", "zone_exit", "request", "message", "low_battery",
  "protection_off", "wellbeing", "new_app", "device_silent", "device_removed", "not_arrived",
  "social_video_limit", "storage_warning", "storage_pruned",
] as const;
/** Types que le parent ne peut pas couper (SOS et sa fin). */
export const LOCKED_TYPES: readonly AlertType[] = ["sos", "sos_ended"];
export type AlertType = (typeof ALERT_TYPES)[number];
export type AlertSeverity = "info" | "warning" | "critical";
export type AlertPushState = "none" | "pending" | "sent" | "failed" | "skipped";

export interface ParentAlert {
  id: string;
  family_id: string;
  child_id: string | null;
  device_id: string | null;
  type: AlertType;
  severity: AlertSeverity;
  source_table: string | null;
  source_id: string | null;
  detail: Record<string, unknown>;
  repeat_count: number;
  occurred_at: string;
  last_occurred_at: string;
  created_at: string;
  push_state: AlertPushState;
  push_skip_reason: "no_subscriber" | "muted" | "throttled" | "deferred" | "sos_not_notified" | null;
  push_targets: number;
  push_sent: number;
  first_notified_at: string | null;
  // Marque de lecture du parent connecté (RLS : il ne voit que les siennes).
  parent_alert_reads?: { read_at: string }[];
}

export const isAlertType = (v: unknown): v is AlertType =>
  typeof v === "string" && (ALERT_TYPES as readonly string[]).includes(v);

/** Page de la console concernée par une alerte. */
export function alertView(type: AlertType): View {
  switch (type) {
    case "sos": case "sos_ended": case "low_battery": return "security";
    case "message": return "messages";
    case "zone_enter": case "zone_exit": return "location";
    case "not_arrived": return "security";
    case "request": return "requests";
    case "wellbeing": return "wellbeing";
    case "new_app": case "social_video_limit": return "apps";
    case "protection_off": return "overview";
    case "device_silent": case "device_removed": return "family";
    case "storage_warning": case "storage_pruned": return "settings";
    default: return "alerts";
  }
}

/** Nombre maximal d'alertes chargées dans la page (les plus récentes). */
export const ALERT_LIMIT = 150;
const SELECT = "*,parent_alert_reads(read_at)";

export interface AlertsData {
  alerts: ParentAlert[];
  unread: number;
  loading: boolean;
  /** Les alertes affichées sont bien celles de la famille choisie, déjà lues. */
  ready: boolean;
  error: string | null;
  live: boolean;
  reload: () => void;
  /** Marque lue l'alerte TELLE QU'AFFICHÉE (jusqu'à sa dernière occurrence vue). */
  markRead: (alert: ParentAlert) => Promise<{ error: string | null }>;
  /** Marque lues les alertes vues : dernière occurrence <= la plus récente chargée. */
  markAllRead: () => Promise<{ error: string | null }>;
}

/**
 * Plus grand last_occurred_at des alertes chargées, tel que renvoyé par le serveur
 * (chaîne transmise telle quelle : un passage par Date perdrait les microsecondes).
 * Comparaison par Date.parse, puis par la chaîne à milliseconde égale (même format).
 */
export function latestOccurrence(alerts: readonly ParentAlert[]): string | null {
  let best: string | null = null;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const a of alerts) {
    const ms = Date.parse(a.last_occurred_at);
    if (Number.isNaN(ms)) continue;
    if (ms > bestMs || (ms === bestMs && best !== null && a.last_occurred_at > best)) {
      best = a.last_occurred_at;
      bestMs = ms;
    }
  }
  return best;
}

/** Une notification SOS terminée partage son tag avec le SOS initial.
 * Ne jamais fermer celle qui l'a remplacée ni une répétition plus récente. */
async function dismiss(rows: ParentAlert[], before: number) {
  if (!rows.length) return;
  const reg = await navigator.serviceWorker?.getRegistration();
  if (!reg?.getNotifications) return;
  const tags = new Map(rows.map(a => [a.id, notificationTag(a)]));
  for (const n of await reg.getNotifications()) {
    const time = (n as Notification & { timestamp?: number }).timestamp;
    if (tags.get(n.data?.alert_id) === n.tag && (!time || time <= before)) n.close();
  }
}

export function useAlerts(familyId: string | null, obscured: boolean) {
  const [snapshot, setSnapshot] = useState<{ family: string | null; rows: ParentAlert[]; count: number }>({
    family: null, rows: [], count: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [token, setToken] = useState(0);
  const familyRef = useRef(familyId);
  const reload = useCallback(() => setToken((v) => v + 1), []);
  const [pending, setPending] = useState(new Set<string>());
  const [target, setTarget] = useState<(Extract<Subject, { kind: "notification" | "detail" }> & { family: string }) | null>(null);
  const locks = useMemo(() => ({ active: new Set<string>(), attempted: new Set<string>() }), [familyId]);

  useEffect(() => {
    let active = true;
    familyRef.current = familyId;
    if (!familyId) return;
    void (async () => {
      const started = Date.now();
      const page = (offset: number) => supabase.from("parent_alerts").select(SELECT).eq("family_id", familyId)
        .order("created_at", { ascending: false }).order("id").range(offset, offset + ALERT_LIMIT - 1);
      const [list, count] = await Promise.all([page(0), supabase.rpc("alerts_unread_count", { p_family: familyId })]);
      if (!active) return;
      if (list.error) { setError(errorMessage(list.error)); setLoading(false); return; }
      const rows = (list.data ?? []) as ParentAlert[];
      const seen = new Set(rows.map(a => a.id));
      let missing = Number(count.data) - rows.filter(a => !isRead(a)).length;
      // Le compteur inclut les anciennes demandes, même hors de la page des 150.
      for (let offset = ALERT_LIMIT; missing > 0 && rows.length === offset; offset += ALERT_LIMIT) {
        const more = await page(offset);
        if (!active) return;
        if (more.error) break;
        for (const a of more.data as ParentAlert[]) {
          if (seen.has(a.id)) continue;
          seen.add(a.id);
          rows.push(a);
          if (!isRead(a)) missing--;
        }
      }
      setSnapshot({ family: familyId, rows, count: typeof count.data === "number" ? count.data : rows.filter(a => !isRead(a)).length });
      setError(null);
      setLoading(false);
      void dismiss(rows.filter(isRead), started).catch(() => {});
    })();
    return () => { active = false; };
  }, [familyId, token]);

  useEffect(() => {
    if (!familyId) return;
    setLive(false);
    const channel = supabase
      .channel(`alerts:${familyId}`)
      .on("postgres_changes",
        { event: "*", schema: "public", table: "parent_alerts", filter: `family_id=eq.${familyId}` },
        () => { if (familyRef.current === familyId) reload(); })
      .subscribe((status) => setLive(status === "SUBSCRIBED"));
    const id = window.setInterval(reload, 60_000);
    const wake = () => {
      if (document.visibilityState === "visible") { locks.attempted.clear(); reload(); }
    };
    document.addEventListener("visibilitychange", wake);
    return () => {
      void supabase.removeChannel(channel);
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [familyId, reload, locks]);

  const rows = useMemo(() => snapshot.family === familyId ? snapshot.rows : [], [snapshot, familyId]);
  const { alerts, deducted } = useMemo(() => {
    const result = withReads(rows, pending);
    return { alerts: result.alerts.slice(0, ALERT_LIMIT), deducted: result.deducted };
  }, [rows, pending]);
  const unread = familyId === snapshot.family ? Math.max(0, snapshot.count - deducted) : 0;

  // Une seule voie d'écriture. La projection locale n'affecte que l'occurrence
  // vue, même si une relecture arrive avant la réponse de la RPC.
  const mark = useCallback(async (items: ParentAlert[], allUntil?: string, manual = false) => {
    if (!familyId || familyId !== familyRef.current || document.visibilityState !== "visible") return { error: null };
    const batch = items.filter(a => a.family_id === familyId && !isRead(a) && !locks.active.has(occurrence(a)));
    if (!batch.length && !allUntil) return { error: null };
    const keys = new Set(batch.map(occurrence));
    keys.forEach(key => { locks.active.add(key); locks.attempted.add(key); });
    setPending(prev => new Set(projectPending(prev, keys, manual)));
    const before = Date.now();
    try {
      const { data, error: failure } = allUntil
        ? await supabase.rpc("alerts_mark_all_read", { p_family: familyId, p_seen_until: allUntil })
        : await supabase.rpc("alerts_mark_read", { p_ids: [batch[0].id], p_seen_last: batch[0].last_occurred_at });
      if (failure) return { error: errorMessage(failure) };
      if (data !== 0 && familyRef.current === familyId) {
        setSnapshot(cur => {
          if (cur.family !== familyId) return cur;
          const result = withReads(cur.rows, keys);
          return { ...cur, rows: result.alerts, count: Math.max(0, cur.count - result.deducted) };
        });
        void dismiss(batch, before).catch(() => {});
      }
      return { error: null };
    } catch (e) {
      return { error: errorMessage(e) };
    } finally {
      keys.forEach(key => locks.active.delete(key));
      setPending(prev => new Set([...prev].filter(key => !keys.has(key))));
      if (!locks.active.size && familyRef.current === familyId) reload();
    }
  }, [familyId, locks, reload]);

  const read = useCallback((item: Subject) => {
    if (snapshot.family !== familyId) return;
    for (const a of snapshot.rows) {
      if (!concerns(a, item, document.visibilityState === "visible")) continue;
      if (!locks.attempted.has(occurrence(a)) || item.kind === "answered" || item.kind === "notification" || item.kind === "detail")
        void mark([a]);
    }
  }, [snapshot, familyId, locks, mark]);
  const subjects = useSubjectObserver(read, obscured);

  useEffect(() => {
    if (!target || target.family !== familyId || snapshot.family !== familyId) return;
    const consume = () => {
      if (document.visibilityState !== "visible") return;
      setTarget(null);
      if (target.kind === "detail" || snapshot.rows.some(a => a.id === target.id && !isRead(a))) {
        read(target);
        return;
      }
      // Le push peut précéder Realtime, même pour une répétition déjà lue.
      void supabase.from("parent_alerts").select(SELECT).eq("family_id", familyId).eq("id", target.id)
        .limit(1).then(({ data }) => {
          const a = data?.[0] as ParentAlert | undefined;
          if (a && concerns(a, target, document.visibilityState === "visible")) void mark([a]);
        });
    };
    consume();
    document.addEventListener("visibilitychange", consume);
    return () => document.removeEventListener("visibilitychange", consume);
  }, [target, familyId, snapshot, read, mark]);

  useEffect(() => {
    if (!familyId || familyId !== snapshot.family || document.visibilityState !== "visible") return;
    const ids = snapshot.rows.filter(a => a.type === "request" && a.source_table === "requests" && a.source_id &&
      !isRead(a) && !locks.attempted.has(occurrence(a))).map(a => a.source_id!);
    let active = true;
    void (async () => {
      for (let start = 0; start < ids.length; start += 80) {
        const { data, error } = await supabase.from("requests").select("id,child_id,status")
          .eq("family_id", familyId).in("id", ids.slice(start, start + 80));
        if (!active || error || document.visibilityState !== "visible") break;
        for (const req of data) {
          if (["approved", "denied", "cancelled"].includes(req.status))
            read({ kind: "answered", child: req.child_id, id: req.id });
        }
      }
    })();
    return () => { active = false; };
  }, [snapshot, familyId, locks, read]);

  const markRead = (alert: ParentAlert) => mark([alert], undefined, true);
  const markAllRead = async () => {
    const until = latestOccurrence(alerts);
    return until ? mark(rows.filter(a => a.last_occurred_at <= until), until, true) : { error: null };
  };

  return { alerts, unread, loading, ready: familyId !== null && snapshot.family === familyId, error, live, reload, markRead, markAllRead, subjects, setTarget };
}

/* ------------------------------ Texte d'une alerte ------------------------ */

const PERM_KEYS = ["perm_usage_access", "perm_overlay", "perm_notifications", "perm_location"] as const;
const EXTRA_PROTECTIONS = ["filter_vpn", "wellbeing_analysis", "app_update"] as const;
const SAFETY_CATEGORIES = ["harassment", "grooming", "sexual_content", "self_harm", "drugs"] as const;
const SEVERITIES = ["low", "medium", "high"] as const;
const inList = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === "string" && (list as readonly string[]).includes(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function protectionLabel(key: string): string {
  if (inList(PERM_KEYS, key)) return t(`enums.protection.${key}`);
  if (inList(EXTRA_PROTECTIONS, key)) return t(`views.alerts.protections.${key}`);
  return key;
}

/** Phrase lisible d'une alerte (console uniquement — jamais dans la notification). */
export function alertText(a: ParentAlert, children: Child[]): string {
  const name = children.find((c) => c.id === a.child_id)?.display_name ?? t("views.alerts.unknownChild");
  const d = a.detail ?? {};
  const sep = t("views.alerts.listSeparator");
  switch (a.type) {
    case "zone_enter":
    case "zone_exit": {
      const zone = typeof d.zone === "string" ? d.zone.trim() : "";
      return zone ? t(`views.alerts.text.${a.type}`, { name, zone }) : t(`views.alerts.text.${a.type}_unnamed`, { name });
    }
    case "not_arrived": {
      const params = { name, zone: typeof d.zone === "string" ? d.zone.trim() : "",
        time: typeof d.expected_minute === "number" ? minutesToHHMM(d.expected_minute) : t("common.none") };
      return t(d.silent === true ? "views.alerts.text.not_arrived_silent" : "views.alerts.text.not_arrived", params);
    }
    case "low_battery":
      return typeof d.battery_level === "number"
        ? t("views.alerts.text.low_battery", { name, level: d.battery_level })
        : t("views.alerts.text.low_battery_unknown", { name });
    case "protection_off":
      if (a.source_table === "filter_state_events" && typeof d.duration_seconds === "number") {
        const duration = episodeDuration(d.duration_seconds);
        const explanation = filterExplanation(d.reason, !!d.restored || !!d.paused);
        const result = t(d.paused ? "views.filtering.history.return.paused" : d.recovery === "automatic" ? "views.filtering.history.return.automatic"
          : d.recovery === "manual" ? "views.filtering.history.return.manual" : "views.filtering.history.return.unknown");
        return t(d.restored || d.paused ? "views.filtering.history.closed" : "views.filtering.history.alert",
          { name, duration, result, ...explanation });
      }
      return t("views.alerts.text.protection_off", { name, labels: strings(d.protections).map(protectionLabel).join(sep) });
    case "wellbeing":
      return t("views.alerts.text.wellbeing", {
        name,
        category: inList(SAFETY_CATEGORIES, d.category) ? t(`enums.safetyCategory.${d.category}.label`) : t("enums.safetyCategory.other"),
        severity: inList(SEVERITIES, d.severity) ? t(`enums.severity.${d.severity}`) : t("common.none"),
      });
    case "sos":
      // LOT 24 — relance : l'enfant a appuyé de nouveau sur SOS pendant le même épisode.
      if (typeof d.repress === "number" && d.repress > 0) {
        return t(d.after_help === true ? "views.alerts.text.sos_repress_after_help" : "views.alerts.text.sos_repress",
          { name, count: d.repress });
      }
      return t("views.alerts.text.sos", { name });
    case "new_app":
      return t("views.alerts.text.new_app", { name, apps: strings(d.apps).join(sep) });
    case "device_silent":
      return t("views.alerts.text.device_silent", {
        name, since: typeof d.last_sign_at === "string" ? fmtAgo(d.last_sign_at) : t("common.none"),
      });
    case "social_video_limit":
      return t("views.alerts.text.social_video_limit", {
        name,
        minutes: typeof d.minutes === "number" ? d.minutes : (typeof d.threshold_minutes === "number" ? d.threshold_minutes : 60),
        threshold: typeof d.threshold_minutes === "number" ? d.threshold_minutes : 60,
      });
    case "storage_warning":
      return t(
        d.space === "attachments" ? "views.alerts.text.storage_warning_attachments" : "views.alerts.text.storage_warning",
        { percent: typeof d.percent === "number" ? d.percent : 70 },
      );
    case "storage_pruned": {
      if (d.space === "attachments") {
        return t("views.alerts.text.storage_pruned_attachments", {
          week: typeof d.week_start === "string" ? d.week_start : t("common.none"),
        });
      }
      const cat = typeof d.category === "string" ? d.category : "";
      const catLabel = (["attachments", "locations", "web", "messages", "calls", "zones"] as const).includes(cat as never)
        ? t(`views.alerts.storageCategory.${cat as "attachments" | "locations" | "web" | "messages" | "calls" | "zones"}`)
        : cat;
      return t("views.alerts.text.storage_pruned", {
        category: catLabel,
        week: typeof d.week_start === "string" ? d.week_start : t("common.none"),
      });
    }
    default:
      return isAlertType(a.type) ? t(`views.alerts.text.${a.type}`, { name }) : t("views.alerts.title");
  }
}

/** État d'envoi de la notification, en clair (null = rien à dire). */
export function alertPushLabel(a: ParentAlert): string | null {
  if (a.push_state === "sent") return t("views.alerts.push.sent", { count: a.push_sent, sent: a.push_sent, targets: a.push_targets });
  if (a.push_state === "pending") return t("views.alerts.push.pending");
  if (a.push_state === "failed") return t("views.alerts.push.failed");
  if (a.push_state === "none" && a.push_skip_reason === "deferred") return t("views.alerts.push.deferred");
  if (a.push_state === "skipped" && a.push_skip_reason) return t(`views.alerts.push.${a.push_skip_reason}`);
  return null;
}

/* ------------------------------ Préférences -------------------------------- */

export interface AlertPreference { alert_type: AlertType; push_enabled: boolean; email_enabled: boolean }

export async function loadAlertPreferences(userId: string): Promise<{ data: AlertPreference[]; error: string | null }> {
  const { data, error } = await supabase.from("alert_preferences")
    .select("alert_type,push_enabled,email_enabled").eq("user_id", userId);
  return { data: (data ?? []) as AlertPreference[], error: error ? errorMessage(error) : null };
}

export async function saveAlertPreference(
  userId: string, type: AlertType, patch: { push_enabled?: boolean; email_enabled?: boolean },
): Promise<{ error: string | null }> {
  const { error } = await supabase.from("alert_preferences")
    .upsert({ user_id: userId, alert_type: type, ...patch }, { onConflict: "user_id,alert_type" });
  return { error: error ? errorMessage(error) : null };
}

/** Ce que le serveur sait réellement faire (l'interface n'affiche rien de plus). */
export interface AlertCapabilities {
  push_ready: boolean; vapid_public_key: string | null; email_available: boolean;
  /** LOT 32 : la lecture a échoué. « Je ne sais pas » n'est pas « le serveur ne sait pas faire ». */
  failed: boolean;
}

export async function loadCapabilities(): Promise<AlertCapabilities> {
  const { data, error } = await supabase.rpc("alerts_capabilities");
  const failed = !!error || !data || typeof data !== "object";
  const c = (failed ? {} : data) as Partial<AlertCapabilities>;
  return {
    failed,
    push_ready: c.push_ready === true && typeof c.vapid_public_key === "string",
    vapid_public_key: typeof c.vapid_public_key === "string" ? c.vapid_public_key : null,
    email_available: c.email_available === true,
  };
}
