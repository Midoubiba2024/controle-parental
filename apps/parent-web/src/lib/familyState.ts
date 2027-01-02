// Accueil : « Tout va bien » ou « N choses à regarder », et les enfants côte à côte. Rien de nouveau
// n'est calculé ici : cloche, SOS, demandes, état des appareils et temps d'écran viennent des mêmes
// fonctions que les pages détaillées. Les lectures sont groupées (`in`), jamais une par case.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { t } from "../i18n";
import { alertText, isRead, type AlertsData, type AlertType } from "./alerts";
import { deviceReportBadge, latestStatusPerDevice } from "./commands";
import { lastSign, SILENT_SUGGEST_AFTER_MS } from "./deviceList";
import { dayKey, fmtAgo } from "./format";
import type { ObservationData } from "./observation";
import { protectionState, type ProtectionKey } from "./protection";
import { dailyUsage } from "./rules";
import type { SosWatch, OpenSos } from "./sosWatch";
import type {
  AccessPolicy, AppRule, Child, Device, DeviceReportState, DeviceStatus, LocationSettings,
  ScreenTimeLimit, TimeGrant, UsageDaily,
} from "./types";
import type { View } from "../components/Dashboard";

/** Même seuil que l'alerte « batterie faible » envoyée par le téléphone (Android : 15 %). */
export const LOW_BATTERY_PERCENT = 15;
/** Fenêtre de temps d'écran des pages détaillées (lib/observation.ts). */
const USAGE_DAYS = 65;
const MAX_ROWS = 1000;
/**
 * Relecture de fond : les téléphones des autres enfants envoient un relevé tous les quarts d'heure
 * environ. SOS, alertes et demandes ont leur propre rythme, plus rapide. Après un échec : chaque minute.
 */
const REFRESH_MS = 5 * 60_000;
const RETRY_MS = 60_000;

interface FamilyRead {
  key: string;
  devices: Device[];
  statusRows: DeviceStatus[];
  usage: UsageDaily[];
  policies: (AccessPolicy & { child_id: string })[];
  limits: (ScreenTimeLimit & { child_id: string })[];
  appRules: (AppRule & { child_id: string })[];
  grants: (TimeGrant & { child_id: string })[];
  location: Pick<LocationSettings, "child_id" | "enabled" | "mode">[];
  requests: { child_id: string }[];
  reportStates: DeviceReportState[];
  notices: { kind: string; child_id: string }[];
  readAt: number;
}

const URGENT_NOTICES = ["location_review", "majority_soon", "majority_reached", "settings_reconciled"];

const statusQuery = () => supabase.from("device_status").select("*").order("created_at", { ascending: false }).limit(MAX_ROWS);
/** États des téléphones de plusieurs enfants, en une lecture. */
export const statusRowsOf = (childIds: string[]) => statusQuery().in("child_id", childIds);

/**
 * Réponse pleine : un téléphone bavard a pu pousser les lignes d'un autre hors de la réponse.
 * Ceux-là seulement sont relus, un par un. `null` : une lecture a échoué.
 */
export async function completeStatus(rows: DeviceStatus[], devices: readonly Device[]): Promise<DeviceStatus[] | null> {
  if (rows.length < MAX_ROWS) return rows;
  let all = rows;
  for (const d of devices.filter((x) => !x.revoked_at && !rows.some((s) => s.device_id === x.id))) {
    const more = await statusQuery().eq("device_id", d.id).limit(200);
    if (more.error) return null;
    all = [...all, ...more.data as DeviceStatus[]];
  }
  return all;
}

async function readFamily(familyId: string, ids: string[], cards: boolean): Promise<Omit<FamilyRead, "key"> | null> {
  const readAt = Date.now();
  const since = dayKey(USAGE_DAYS);
  const none = Promise.resolve({ data: [], error: null });
  const usageOf = () => supabase.from("usage_daily").select("*").gte("day", since).order("day", { ascending: false }).limit(MAX_ROWS);
  const [dv, st, us, pol, lim, apps, grants, loc, req, rep, notes] = await Promise.all([
    supabase.from("devices").select("*").in("child_id", ids).order("created_at"),
    statusRowsOf(ids),
    cards ? usageOf().in("child_id", ids) : none,
    cards ? supabase.from("access_policies").select("child_id,daily_limit_minutes,shared_limit").in("child_id", ids) : none,
    cards ? supabase.from("screen_time_limits").select("child_id,day_of_week,limit_minutes").in("child_id", ids) : none,
    cards ? supabase.from("app_rules").select("child_id,target_type,target_value,action").in("child_id", ids) : none,
    cards ? supabase.from("time_grants").select("child_id,grant_date,scope_package,bonus_minutes").in("child_id", ids)
      .gte("grant_date", since) : none,
    supabase.from("location_settings").select("child_id,enabled,mode").in("child_id", ids),
    supabase.from("requests").select("child_id").eq("family_id", familyId).eq("status", "pending"),
    supabase.from("device_report_state").select("*").in("child_id", ids),
    supabase.from("child_notices").select("kind,child_id").eq("family_id", familyId).is("dismissed_at", null),
  ]);
  // `device_report_state` en échec : comme sur les autres pages, les seuls relevés font foi.
  if ([dv, st, us, pol, lim, apps, grants, loc, req, notes].some((r) => r.error)) return null;

  const devices = dv.data as Device[];
  const statusRows = await completeStatus(st.data as DeviceStatus[], devices);
  if (!statusRows) return null;
  let usage = us.data as UsageDaily[];
  if (cards && usage.length === MAX_ROWS) {
    const oldest = usage[usage.length - 1].day;
    // Dernier jour d'un enfant absent ou peut-être coupé : sa lecture est refaite en entier.
    const partial = ids.filter((id) => !usage.some((u) => u.child_id === id && u.day > oldest));
    for (const id of partial) {
      const more = await usageOf().eq("child_id", id);
      if (more.error) return null;
      usage = [...usage.filter((u) => u.child_id !== id), ...more.data as UsageDaily[]];
    }
  }
  return {
    devices, statusRows, usage,
    policies: pol.data as FamilyRead["policies"], limits: lim.data as FamilyRead["limits"],
    appRules: apps.data as FamilyRead["appRules"], grants: grants.data as FamilyRead["grants"],
    location: loc.data as FamilyRead["location"], requests: req.data as FamilyRead["requests"],
    reportStates: rep.error ? [] : rep.data as DeviceReportState[],
    notices: notes.data as FamilyRead["notices"], readAt,
  };
}

export interface GlanceThing {
  key: string;
  tone: "danger" | "warn" | "info";
  childId: string | null;
  text: string;
  view: View;
}

export interface GlanceCard {
  child: Child;
  /** Absent tant que la lecture n'a pas réussi : rien n'est inventé. */
  data: null | {
    anchorDay: string;
    daily: ReturnType<typeof dailyUsage>;
    report: ReturnType<typeof deviceReportBadge> | null;
    battery: number | null;
    charging: boolean;
    hasDevice: boolean;
  };
  things: number;
}

export interface Glance {
  /** « ok » seulement quand TOUT a été lu avec succès : sans cela, jamais « Tout va bien ». */
  state: "loading" | "failed" | "ok";
  sos: OpenSos[];
  things: GlanceThing[];
  /** Vide avec un seul enfant. */
  cards: GlanceCard[];
  /** Appareils lus pour toute la famille (permet à « Actualiser » sur « Tous » d'interroger chaque enfant). */
  devices: readonly Device[];
  /** Relit les données familiales de l'accueil. */
  reload: () => void;
}

export function useFamilyGlance({ enabled, familyId, children, childId, obs, alerts, sos, pending }: {
  /** Accueil affiché, enfants lus. */
  enabled: boolean;
  familyId: string | null;
  children: Child[];
  /** Enfant affiché : ses chiffres sont EXACTEMENT ceux des tuiles de la page (`obs`). */
  childId: string | null;
  obs: ObservationData;
  alerts: AlertsData;
  sos: SosWatch;
  /** Nombre de demandes en attente affiché par la navigation : s'il change, tout est relu. */
  pending: number;
}): Glance {
  const ids = children.map((c) => c.id);
  const cards = children.length >= 2;
  const key = enabled && familyId && ids.length ? `${familyId}|${ids.join(",")}` : null;
  const [read, setRead] = useState<FamilyRead | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [token, setToken] = useState(0);
  const reload = useCallback(() => setToken((n) => n + 1), []);
  useEffect(() => {
    if (!key || !familyId) { setRead(null); setFailed(null); return; }
    let active = true;
    void readFamily(familyId, ids, cards).catch(() => null).then((r) => {
      if (!active) return;
      setFailed(r ? null : key);
      if (r) setRead({ ...r, key });
    });
    return () => { active = false; };
  }, [key, token]);

  const broken = key !== null && failed === key;
  useEffect(() => {
    if (!key) return;
    const again = () => { if (document.visibilityState === "visible") setToken((n) => n + 1); };
    const id = window.setInterval(again, broken ? RETRY_MS : REFRESH_MS);
    document.addEventListener("visibilitychange", again);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", again); };
  }, [key, broken]);
  // Une demande arrivée ou tranchée : la liste ne dit pas autre chose que la pastille du menu.
  useEffect(() => {
    if (read && read.key === key && read.requests.length !== pending) setToken((n) => n + 1);
  }, [pending]);

  const data = read && read.key === key ? read : null;
  // Au rendu qui suit un changement d'enfant, `obs` porte encore le précédent : rien n'en est lu.
  const obsReady = !obs.loading && obs.childId === childId;
  const bad = broken || !!alerts.error || sos.read === "error" || !!obs.error;
  const waiting = !data || !alerts.ready || sos.read === "loading" || !obsReady;
  const state: Glance["state"] = bad ? "failed" : waiting ? "loading" : "ok";

  const things: GlanceThing[] = [];
  const built: GlanceCard[] = [];
  const openSos = sos.open;
  for (const child of children) {
    const name = child.display_name;
    const mine: GlanceThing[] = [];
    const add = (kind: string, tone: GlanceThing["tone"], view: View, text: string) =>
      mine.push({ key: `${kind}-${child.id}`, tone, view, text, childId: child.id });
    const covered = new Set<AlertType>();
    let card: GlanceCard["data"] = null;

    if (data && obsReady) {
      const own = child.id === childId;
      const devices = own ? obs.devices : data.devices.filter((d) => d.child_id === child.id);
      const status = own ? obs.status
        : latestStatusPerDevice(data.statusRows.filter((s) => s.child_id === child.id));
      const live = devices.filter((d) => !d.revoked_at);
      const readAt = (own ? obs.fetchedAt : null) ?? data.readAt;
      const states = data.reportStates.filter((r) => live.some((d) => d.id === r.device_id));

      if (live.length === 0) {
        add("nodevice", "warn", "family", t("views.overview.state.noDevice", { name }));
        covered.add("device_removed");
      }
      // Muet : même seuil et mêmes signes de vie que la page « Famille ».
      const signs = live.map((d) => lastSign(d, states.find((r) => r.device_id === d.id)?.last_report_at));
      const silent = signs.filter((s): s is string => !!s && readAt - Date.parse(s) >= SILENT_SUGGEST_AFTER_MS)
        .sort()[0];
      if (silent) {
        add("silent", "warn", "family", t("views.overview.state.silent", { name, ago: fmtAgo(silent) }));
        covered.add("device_silent");
      }
      const location = data.location.find((l) => l.child_id === child.id);
      const { removed, pending } = protectionState(status, devices,
        !!location && location.enabled === true && location.mode !== "off", states);
      const names = (keys: Set<ProtectionKey>) =>
        [...keys].map((k) => t(`enums.protection.${k}`)).join(t("dashboard.protection.separator"));
      if (removed.size) {
        add("removed", "danger", "family", t("views.overview.state.protectionOff", { name, labels: names(removed) }));
        covered.add("protection_off");
      }
      if (pending.size) {
        add("pending", "warn", "family", t("views.overview.state.permissionMissing", { name, labels: names(pending) }));
        covered.add("protection_off");
      }
      const st = status.find((s) => live.some((d) => d.id === s.device_id)) ?? null;
      const level = st?.battery_level ?? null;
      // Une batterie lue il y a plus d'un jour ne dit plus rien : « muet » le signale.
      if (!silent && st && level != null && level <= LOW_BATTERY_PERCENT && !st.is_charging
        && readAt - Date.parse(st.captured_at) < SILENT_SUGGEST_AFTER_MS) {
        add("battery", "warn", "security", t("views.overview.state.lowBattery", { name, level }));
        covered.add("low_battery");
      }
      if (cards) {
        const usage = own ? obs.usage : data.usage.filter((u) => u.child_id === child.id);
        const anchorDay = own ? obs.anchorDay
          : usage.reduce((max, u) => (u.day > max ? u.day : max), "") || dayKey();
        const of = <T extends { child_id: string }>(rows: T[]) => rows.filter((r) => r.child_id === child.id);
        const daily = dailyUsage({ usage, devices, inventory: own ? obs.inventory : [], anchorDay }, {
          policy: of(data.policies)[0] ?? null, limits: of(data.limits), appRules: of(data.appRules),
          grantsForDay: of(data.grants).filter((g) => g.grant_date === anchorDay),
        });
        card = {
          anchorDay, daily, report: st ? deviceReportBadge(st, Date.now()) : null,
          battery: level, charging: !!st?.is_charging, hasDevice: live.length > 0,
        };
      }
    }

    if (data) {
      const requests = data.requests.filter((r) => r.child_id === child.id).length;
      if (requests) add("requests", "info", "requests", t("views.overview.state.requests", { count: requests, name }));
      if (data.notices.some((n) => n.child_id === child.id && URGENT_NOTICES.includes(n.kind))) {
        add("notice", "info", "family", t("views.overview.state.notice", { name }));
      }
    }
    built.push({ child, data: card, things: 0 });
    things.push(...mine);
    const unread = alerts.ready ? alerts.alerts.filter((a) => a.child_id === child.id && important(a, covered, openSos)) : [];
    if (unread.length) {
      things.push({
        key: `alerts-${child.id}`, tone: unread.some((a) => a.severity === "critical") ? "danger" : "warn",
        view: "alerts", childId: child.id,
        text: unread.length === 1
          ? t("views.overview.state.oneAlert", { text: alertText(unread[0], children) })
          : t("views.overview.state.alerts", { count: unread.length, name }),
      });
    }
  }
  // Alertes de la famille entière (stockage…).
  const family = alerts.ready ? alerts.alerts.filter((a) => !a.child_id && important(a, new Set(), openSos)) : [];
  if (family.length) {
    things.push({
      key: "alerts-family", tone: "warn", view: "alerts", childId: null,
      text: family.length === 1 ? t("views.overview.state.oneAlert", { text: alertText(family[0], children) })
        : t("views.overview.state.familyAlerts", { count: family.length }),
    });
  }
  const rank = { danger: 0, warn: 1, info: 2 };
  things.sort((a, b) => rank[a.tone] - rank[b.tone]);
  for (const c of built) {
    c.things = things.filter((x) => x.childId === c.child.id).length + openSos.filter((s) => s.child_id === c.child.id).length;
  }
  return { state, sos: openSos, things, cards: cards ? built : [], devices: data?.devices ?? obs.devices, reload };
}

/**
 * Alerte non lue à montrer : « importante » (pas une simple information), et pas déjà dite par l'état
 * actuel (batterie, protection, téléphone muet, SOS en cours). Les demandes sont comptées à part.
 */
function important(a: AlertsData["alerts"][number], covered: ReadonlySet<AlertType>, sos: readonly OpenSos[]): boolean {
  if (isRead(a) || a.severity === "info" || a.type === "request" || covered.has(a.type)) return false;
  return !(a.type === "sos" && sos.some((s) => s.id === a.source_id));
}

