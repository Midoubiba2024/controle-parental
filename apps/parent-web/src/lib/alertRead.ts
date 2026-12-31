import type { ParentAlert } from "./alerts";

// Le serveur conserve les microsecondes. Deux répétitions dans la même
// milliseconde ne doivent pas se confondre, même avec des fuseaux différents.
function instant(value: string) {
  const ms = Date.parse(value);
  const fraction = value.match(/\.(\d+)/)?.[1] ?? "";
  return ms * 1000 + Number(fraction.padEnd(6, "0").slice(3, 6));
}

export function isRead(a: ParentAlert): boolean {
  return !!a.parent_alert_reads?.some(r => instant(r.read_at) >= instant(a.last_occurred_at));
}

export type Subject =
  | { kind: "notification"; id: string; family: string; child: string | null }
  | { kind: "request" | "answered"; child: string; id: string }
  | { kind: "message" | "zone_enter" | "zone_exit" | "new_app"; child: string; id: string; at?: string; device?: string }
  | { kind: "not_arrived"; child: string; id: string; minute: number }
  | { kind: "social_video_limit"; child: string; day: string; ms: number }
  | { kind: "detail"; child: string; table: "sos_events" | "safety_signals" | "safety_alerts"; id: string };

/** Un sujet précis, jamais le simple nom de la page ouverte. */
export function concerns(a: ParentAlert, item: Subject, visible: boolean): boolean {
  if (!visible || isRead(a)) return false;
  if (item.kind === "notification")
    return a.id === item.id && a.family_id === item.family && (!item.child || a.child_id === item.child);
  if (!item.child || item.child !== a.child_id) return false;
  switch (item.kind) {
    case "answered": case "request":
      return a.type === "request" && a.source_table === "requests" && a.source_id === item.id;
    case "message": case "zone_enter": case "zone_exit": case "new_app": {
      const table = item.kind === "message" ? "messages" : item.kind === "new_app" ? "app_inventory" : "geofence_events";
      if (a.type !== item.kind || a.source_table !== table || !a.source_id) return false;
      if (item.device && a.device_id && item.device !== a.device_id) return false;
      // 0041 conserve l'id initial lors du regroupement. Le nouvel élément et
      // l'alerte partagent le now() serveur de la transaction d'insertion.
      return a.repeat_count > 1
        ? !!item.at && instant(item.at) === instant(a.last_occurred_at)
        : a.source_id === item.id;
    }
    case "not_arrived":
      return a.type === item.kind && a.source_table === "geofences" && a.source_id === item.id &&
        a.detail.expected_minute === item.minute;
    case "social_video_limit":
      return a.type === item.kind && a.source_table === "usage_daily" && a.detail.day === item.day &&
        item.ms >= Number(a.detail.threshold_minutes) * 60_000;
    case "detail":
      return a.source_table === item.table && a.source_id === item.id &&
        (item.table === "sos_events" ? a.type === "sos" || a.type === "sos_ended"
          : item.table === "safety_signals" ? a.type === "wellbeing" : a.type === "low_battery");
  }
}

export const occurrence = (a: ParentAlert) => a.id + "/" + a.last_occurred_at;

export function notificationTag(a: ParentAlert) {
  return (a.type === "sos" || a.type === "sos_ended") && a.source_id
    ? "cp-sos-" + a.source_id : "cp-alert-" + a.id;
}

export function withReads(rows: ParentAlert[], pending: ReadonlySet<string>) {
  let deducted = 0;
  const alerts = rows.map(a => {
    if (!pending.has(occurrence(a)) || isRead(a)) return a;
    deducted++;
    return { ...a, parent_alert_reads: [{ read_at: a.last_occurred_at }] };
  });
  return { alerts, deducted };
}

/** Lecture manuelle : aucune projection avant la réponse du serveur. Lecture automatique : projection immédiate. */
export function projectPending(prev: ReadonlySet<string>, keys: ReadonlySet<string>, manual: boolean): ReadonlySet<string> {
  return manual ? prev : new Set([...prev, ...keys]);
}
