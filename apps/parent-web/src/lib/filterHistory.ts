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
  received_at: string;
  duration_seconds: number | null;
  recovery: "manual" | "automatic" | "unknown" | null;
  devices: { label: string | null; model: string | null } | null;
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
          .select("event_id,child_id,device_id,reason,received_at,duration_seconds,recovery,devices(label,model)")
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
