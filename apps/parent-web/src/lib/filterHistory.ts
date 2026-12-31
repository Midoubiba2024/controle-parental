import { useEffect, useState } from "react";
import { t } from "../i18n";
import { supabase } from "./supabase";
import { fmtCallDuration } from "./format";

const causes = ["unspecified", "revoked", "other_vpn", "private_dns", "upstream_unreachable",
  "unstable_loop", "parent_pause", "restart", "update"] as const;
type Cause = typeof causes[number];

export function filterExplanation(reason: unknown, resolved = false) {
  const code = causes.find((c) => c === reason) ?? "unspecified";
  return {
    reason: t(`views.filtering.history.reason.${code}`),
    advice: resolved ? t("views.filtering.history.done") : t(`views.filtering.history.advice.${code}`),
  };
}

export interface FilterEpisode {
  event_id: string;
  child_id: string;
  device_id: string;
  reason: Cause;
  observed_at: string | null;
  observed_end_at: string | null;
  received_at: string;
  received_end_at: string | null;
  duration_seconds: number | null;
  recovery: "manual" | "automatic" | "unknown" | null;
  devices: { label: string | null; model: string | null } | null;
}

// Toujours comparer deux heures issues de la même horloge. Une ancienne ligne
// sans fin de réception explicite garde la durée mesurée par le serveur.
export function episodeTimes(e: FilterEpisode, now: number) {
  const received = Date.parse(e.received_at);
  const from = Date.parse(e.observed_at ?? "");
  const to = Date.parse(e.observed_end_at ?? "");
  const closed = e.duration_seconds !== null;
  const receiptEnd = e.received_end_at ? Date.parse(e.received_end_at) : received + (e.duration_seconds ?? 0) * 1000;
  const observed = closed && from <= received && from <= to && to <= receiptEnd && to <= now;
  const start = observed ? from : Math.min(received, now);
  const end = observed ? to : Math.min(receiptEnd, now);
  return {
    start: new Date(start).toISOString(),
    end: closed ? new Date(end).toISOString() : null,
    seconds: closed ? Math.max(0, Math.floor((end - start) / 1000)) : null,
  };
}

export function episodeDuration(seconds: number) {
  return seconds < 1 ? t("views.filtering.history.instant") : fmtCallDuration(seconds * 1000);
}

// La ligne de départ porte aussi la durée et le retour. Le serveur limite
// l'historique à 30 jours. L'absence de 0118 laisse la vue existante intacte.
export function useFilterHistory(familyId: string, childId: string, refresh: unknown) {
  const [history, setHistory] = useState<{ key: string; rows: FilterEpisode[] }>();
  const key = familyId + "/" + childId;
  useEffect(() => {
    let current = true;
    async function read() {
      const rows: FilterEpisode[] = [];
      const size = 500;
      while (current) {
        let q = supabase.from("filter_state_events")
          .select("event_id,child_id,device_id,reason,observed_at,observed_end_at,received_at,received_end_at,duration_seconds,recovery,devices(label,model)")
          .eq("family_id", familyId).neq("state", "active")
          .order("received_at", { ascending: false }).order("event_id");
        if (childId) q = q.eq("child_id", childId);
        const { data, error } = await q.range(rows.length, rows.length + size - 1);
        if (!current || error) return;
        rows.push(...data as unknown as FilterEpisode[]);
        if (data.length < size) break;
      }
      if (current) setHistory({ key, rows });
    }
    void read();
    return () => { current = false; };
  }, [key, familyId, childId, refresh]);
  return history?.key === key ? history.rows : null;
}
