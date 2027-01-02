// LOT 17 — « Actualiser maintenant » : commande refresh_report envoyée au téléphone
// par le canal des commandes (relève toutes les 15 s ; toutes les 3 s tant que le parent
// est actif dans l'application, lib/watchBeat.ts), puis suivi de son compte rendu. Le
// relevé complet (usage, applications, état de l'appareil) arrive alors en moins
// de 30 s ; l'application relit ses données dès que le téléphone confirme, et dit à quelle
// heure son compte rendu est arrivé.
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import { commandView, reportArrivalMs, type CommandResultCode } from "./commands";
import { REFRESH_GIVE_UP_MS, REFRESH_POLL_MS, reportIntervalOf } from "./reports";
import { noteSend } from "./sendSignal";
import type { Command, DeviceReportState } from "./types";

export type RefreshState =
  | { phase: "idle" }
  | { phase: "sending" }
  | { phase: "waiting"; commandId: string; sentAt: number }
  /** `at` : heure d'arrivée du compte rendu du téléphone (ms). */
  | { phase: "done"; ok: true; reason: CommandResultCode | null; at: number }
  | { phase: "done"; ok: false; reason: CommandResultCode | "timeout" | "send_failed" | null; error?: string };

export interface RefreshTarget { familyId: string; childId: string; deviceId: string }

export function useRefreshReport(target: RefreshTarget | null, onReport: () => void) {
  const [state, setState] = useState<RefreshState>({ phase: "idle" });
  const key = target ? `${target.childId}:${target.deviceId}` : "";
  const keyRef = useRef(key);
  keyRef.current = key;
  const onReportRef = useRef(onReport);
  onReportRef.current = onReport;

  // Autre enfant / autre appareil : l'état affiché ne le concerne plus.
  useEffect(() => { setState({ phase: "idle" }); }, [key]);

  const start = useCallback(async () => {
    if (!target) return;
    const forKey = keyRef.current;
    setState({ phase: "sending" });
    noteSend();   // battement tout de suite : relève rapide demandée au téléphone
    const { data, error } = await supabase.from("commands").insert({
      family_id: target.familyId, child_id: target.childId, device_id: target.deviceId,
      type: "refresh_report", payload: {},
    }).select("id").single();
    if (keyRef.current !== forKey) return;
    if (error || !data) {
      // Serveur sans la migration 0059 : valeur d'enum inconnue (22P02).
      setState({ phase: "done", ok: false, reason: "send_failed", error: error?.message });
      return;
    }
    setState({ phase: "waiting", commandId: (data as { id: string }).id, sentAt: Date.now() });
  }, [target]);

  // Suivi du compte rendu (borné : REFRESH_GIVE_UP_MS).
  useEffect(() => {
    if (state.phase !== "waiting") return;
    const forKey = keyRef.current;
    let active = true;
    const id = window.setInterval(async () => {
      const readAt = Date.now();
      const { data } = await supabase.from("commands")
        .select("status,result_code,expires_at,created_at,acked_at").eq("id", state.commandId).maybeSingle();
      if (!active || keyRef.current !== forKey) return;
      const row = data as Pick<Command, "status" | "result_code" | "expires_at" | "created_at" | "acked_at"> | null;
      if (row) {
        const v = commandView(row, Date.now(), readAt);
        if (v.status === "acked") {
          setState({ phase: "done", ok: true, reason: v.reason, at: reportArrivalMs(row, readAt) });
          onReportRef.current();
          return;
        }
        if (v.status === "failed" || v.status === "expired" || v.status === "cancelled") {
          setState({ phase: "done", ok: false, reason: v.reason });
          return;
        }
      }
      if (Date.now() - state.sentAt > REFRESH_GIVE_UP_MS) setState({ phase: "done", ok: false, reason: "timeout" });
    }, REFRESH_POLL_MS);
    return () => { active = false; window.clearInterval(id); };
  }, [state]);

  return { state, start, busy: state.phase === "sending" || state.phase === "waiting" };
}

export interface NamedRefreshTarget extends RefreshTarget {
  childName: string;
}

export type ChildRefreshOutcome =
  | { status: "waiting"; commandId: string }
  | { status: "ok"; at: number }
  | { status: "timeout" }
  | { status: "failed"; reason: CommandResultCode | "send_failed" | null };

export interface AllRefreshEntry {
  childId: string;
  childName: string;
  outcome: ChildRefreshOutcome;
}

export type AllRefreshState =
  | { phase: "idle" }
  | { phase: "sending"; count: number }
  | { phase: "waiting"; entries: AllRefreshEntry[]; sentAt: number }
  | { phase: "done"; entries: AllRefreshEntry[] };

/**
 * « Actualiser » sur la vue « Tous » : envoie une commande refresh_report à CHAQUE enfant
 * ayant un téléphone relié, suit chaque réponse indépendamment et nomme chaque enfant
 * dans le compte rendu (l'échec d'un téléphone ne masque jamais la réussite d'un autre).
 */
export function useRefreshAllReports(targets: readonly NamedRefreshTarget[], onAnyReport: () => void) {
  const [state, setState] = useState<AllRefreshState>({ phase: "idle" });
  const key = targets.map((x) => `${x.childId}:${x.deviceId}`).join(",");
  const keyRef = useRef(key);
  keyRef.current = key;
  const onReportRef = useRef(onAnyReport);
  onReportRef.current = onAnyReport;

  useEffect(() => { setState({ phase: "idle" }); }, [key]);

  const start = useCallback(async () => {
    if (targets.length === 0) return;
    const forKey = keyRef.current;
    setState({ phase: "sending", count: targets.length });
    noteSend();
    const sentAt = Date.now();
    const entries: AllRefreshEntry[] = await Promise.all(targets.map(async (target) => {
      try {
        const { data, error } = await supabase.from("commands").insert({
          family_id: target.familyId, child_id: target.childId, device_id: target.deviceId,
          type: "refresh_report", payload: {},
        }).select("id").single();
        if (error || !data) {
          return { childId: target.childId, childName: target.childName, outcome: { status: "failed" as const, reason: "send_failed" as const } };
        }
        return { childId: target.childId, childName: target.childName, outcome: { status: "waiting" as const, commandId: (data as { id: string }).id } };
      } catch {
        return { childId: target.childId, childName: target.childName, outcome: { status: "failed" as const, reason: "send_failed" as const } };
      }
    }));
    if (keyRef.current !== forKey) return;
    if (entries.some((e) => e.outcome.status === "waiting")) {
      setState({ phase: "waiting", entries, sentAt });
    } else {
      setState({ phase: "done", entries });
    }
  }, [targets]);

  useEffect(() => {
    if (state.phase !== "waiting") return;
    const forKey = keyRef.current;
    let active = true;
    const id = window.setInterval(async () => {
      const pending = state.entries.filter((e): e is AllRefreshEntry & { outcome: { status: "waiting"; commandId: string } } =>
        e.outcome.status === "waiting");
      if (pending.length === 0) return;
      const readAt = Date.now();
      const { data } = await supabase.from("commands")
        .select("id,status,result_code,expires_at,created_at,acked_at")
        .in("id", pending.map((p) => p.outcome.commandId));
      if (!active || keyRef.current !== forKey) return;
      const rows = (data ?? []) as Pick<Command, "id" | "status" | "result_code" | "expires_at" | "created_at" | "acked_at">[];
      const byId = new Map(rows.map((r) => [r.id, r]));
      const timedOut = Date.now() - state.sentAt > REFRESH_GIVE_UP_MS;
      let anyAcked = false;
      let changed = false;
      const nextEntries: AllRefreshEntry[] = state.entries.map((entry) => {
        if (entry.outcome.status !== "waiting") return entry;
        const row = byId.get(entry.outcome.commandId);
        if (row) {
          const v = commandView(row, Date.now(), readAt);
          if (v.status === "acked") {
            anyAcked = true;
            changed = true;
            return { ...entry, outcome: { status: "ok" as const, at: reportArrivalMs(row, readAt) } };
          }
          if (v.status === "expired") {
            changed = true;
            return { ...entry, outcome: { status: "timeout" as const } };
          }
          if (v.status === "failed" || v.status === "cancelled") {
            changed = true;
            return { ...entry, outcome: { status: "failed" as const, reason: v.reason } };
          }
        }
        if (timedOut) {
          changed = true;
          return { ...entry, outcome: { status: "timeout" as const } };
        }
        return entry;
      });
      if (!changed) return;
      if (anyAcked) onReportRef.current();
      const stillWaiting = nextEntries.some((e) => e.outcome.status === "waiting");
      setState(stillWaiting ? { phase: "waiting", entries: nextEntries, sentAt: state.sentAt } : { phase: "done", entries: nextEntries });
    }, REFRESH_POLL_MS);
    return () => { active = false; window.clearInterval(id); };
  }, [state]);

  return { state, start, busy: state.phase === "sending" || state.phase === "waiting" };
}

/** Fréquence des relevés de l'enfant (relue à chaque relecture des données). */
export function useReportInterval(childId: string | null, reloadKey: unknown): number {
  const [minutes, setMinutes] = useState<number>(reportIntervalOf(null));
  useEffect(() => {
    let active = true;
    if (!childId) return;
    void (async () => {
      const { data, error } = await supabase.from("report_settings")
        .select("interval_min").eq("child_id", childId).maybeSingle();
      // Table absente (migration 0057 pas encore appliquée) : ancien comportement, horaire.
      if (!active) return;
      setMinutes(error ? 60 : reportIntervalOf(data as { interval_min: number } | null));
    })();
    return () => { active = false; };
  }, [childId, reloadKey]);
  return minutes;
}


/**
 * LOT 17 (revue B2/N2) — état des relevés par appareil tenu par le serveur
 * (0060) : fréquence appliquée (accusé), dernier relevé réussi, autorisations
 * déjà accordées. null = serveur sans la migration (repli sur les lignes lues).
 */
export function useDeviceReportState(childId: string | null, reloadKey: unknown): DeviceReportState[] | null {
  const [rows, setRows] = useState<DeviceReportState[] | null>(null);
  useEffect(() => {
    let active = true;
    if (!childId) { setRows(null); return; }
    void (async () => {
      const { data, error } = await supabase.from("device_report_state").select("*").eq("child_id", childId);
      if (!active) return;
      setRows(error ? null : (data as DeviceReportState[]));
    })();
    return () => { active = false; };
  }, [childId, reloadKey]);
  return rows;
}
