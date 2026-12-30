import { episodeDuration, filterExplanation } from "./filterHistory";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import { errorMessage, t } from "../i18n";
import { fmtAgo } from "./format";
import { minutesToHHMM } from "./rules";
import type { View } from "../components/Dashboard";
import type { Child } from "./types";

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

/**
 * Lue par le parent connecté : sa marque de lecture est postérieure à la dernière
 * répétition (même règle que le compteur serveur alerts_unread_count). Une
 * alerte répétée après lecture (nouveau message de l'enfant…) redevient non lue.
 */
export const isRead = (a: ParentAlert): boolean => {
  const last = Date.parse(a.last_occurred_at);
  return (a.parent_alert_reads ?? []).some((r) => {
    const at = Date.parse(r.read_at);
    return Number.isNaN(last) || Number.isNaN(at) || at >= last;
  });
};

/** Lecture enregistrée par le serveur : montrée sans attendre la relecture. */
const withRead = (a: ParentAlert, read_at: string): ParentAlert =>
  ({ ...a, parent_alert_reads: [...(a.parent_alert_reads ?? []), { read_at }] });

/** Page de la console concernée par une alerte. */
export function alertView(type: AlertType): View {
  switch (type) {
    case "sos": case "sos_ended": case "low_battery": return "security";
    case "message": return "messages";
    case "zone_enter": case "zone_exit": case "not_arrived": return "location";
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

/**
 * Alertes de la famille + compteur de non lues, tenus à jour en direct.
 * Realtime est une accélération : une relecture a lieu aussi au retour au
 * premier plan et chaque minute (socle de repli si le flux est coupé).
 */
export function useAlerts(familyId: string | null): AlertsData {
  const [alerts, setAlerts] = useState<ParentAlert[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [token, setToken] = useState(0);
  const familyRef = useRef(familyId);
  const reload = useCallback(() => setToken((v) => v + 1), []);

  useEffect(() => {
    let active = true;
    familyRef.current = familyId;
    if (!familyId) { setAlerts([]); setUnread(0); setLoading(false); return; }
    void (async () => {
      const [list, count] = await Promise.all([
        supabase.from("parent_alerts").select(SELECT).eq("family_id", familyId)
          .order("created_at", { ascending: false }).limit(ALERT_LIMIT),
        supabase.rpc("alerts_unread_count", { p_family: familyId }),
      ]);
      if (!active) return;
      if (list.error) setError(errorMessage(list.error));
      else { setAlerts((list.data ?? []) as ParentAlert[]); setError(null); }
      if (!count.error && typeof count.data === "number") setUnread(count.data);
      setLoading(false);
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
    const wake = () => { if (document.visibilityState === "visible") reload(); };
    document.addEventListener("visibilitychange", wake);
    return () => {
      void supabase.removeChannel(channel);
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [familyId, reload]);

  // La lecture porte sur ce que le parent a VU (horodatages serveur de l'alerte
  // affichée) : une répétition arrivée entre l'affichage et le clic reste non lue.
  const markRead = useCallback(async (alert: ParentAlert) => {
    const { error: e } = await supabase.rpc("alerts_mark_read", {
      p_ids: [alert.id], p_seen_last: alert.last_occurred_at,
    });
    if (e) return { error: errorMessage(e) };
    setAlerts((cur) => cur.map((a) => (a.id === alert.id ? withRead(a, alert.last_occurred_at) : a)));
    reload();
    return { error: null };
  }, [reload]);

  const markAllRead = useCallback(async () => {
    const seenUntil = latestOccurrence(alerts);
    if (!familyId || !seenUntil) return { error: null };   // rien d'affiché : rien à marquer
    const { error: e } = await supabase.rpc("alerts_mark_all_read", { p_family: familyId, p_seen_until: seenUntil });
    if (e) return { error: errorMessage(e) };
    setAlerts((cur) => cur.map((a) => withRead(a, seenUntil)));
    reload();
    return { error: null };
  }, [familyId, alerts, reload]);

  return { alerts, unread, loading, error, live, reload, markRead, markAllRead };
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
