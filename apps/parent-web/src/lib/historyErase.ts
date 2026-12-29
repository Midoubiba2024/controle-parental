import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";
import { errorMessage } from "../i18n";

/* =============================================================================
   LOT 25 — Effacer tout ou partie d'un historique. Le serveur (RPC
   public.history_erase, migration 0086) est la seule porte : il vérifie que
   l'appelant est un adulte de la famille, protège ce qui ne s'efface pas (SOS en
   cours, demandes en attente…), efface en cascade et écrit la ligne de
   transparence que l'enfant voit dans « Mon journal ». La console ne fait que
   désigner (sélection, période) et demander confirmation.
   ============================================================================= */

import type { HistoryKind } from "./historyKinds";
export { HISTORY_KINDS, type HistoryKind } from "./historyKinds";

/** Ce qui est désigné : une sélection, des périodes [from, to[, une ancienneté, ou tout. */
export type EraseScope =
  | { ids: string[] }
  | { periods: { from: string; to: string }[] }
  | { olderThanDays: number }
  | { all: true };

/** Choix proposés au parent, « Tout » d'abord : le bouton voisin dit toujours ce qu'il efface. */
export const CLEAR_PERIODS = ["all", "older7", "older30"] as const;
export type ClearPeriod = (typeof CLEAR_PERIODS)[number];
export function clearScope(p: ClearPeriod): EraseScope {
  return p === "older7" ? { olderThanDays: 7 } : p === "older30" ? { olderThanDays: 30 } : { all: true };
}

export const LINKED_KEYS = ["positions", "photos", "notes", "relays", "alerts", "receipts"] as const;
export type LinkedKey = (typeof LINKED_KEYS)[number];

export interface EraseResult {
  count: number;
  kept: number;
  deleted: number;
  /** Lot A7 : validations d'applications retirées de l'historique tout en restant autorisées. */
  hiddenApprovals: number;
  linked: Partial<Record<LinkedKey, number>>;
  /** Refus du serveur : la sélection désigne un élément protégé (rien n'est effacé). */
  refused: "sos_open" | "protected" | null;
}

/** Paramètres de la RPC (exportés pour les essais de logique). */
export function eraseParams(kind: HistoryKind, target: { childId: string | null; familyId: string },
                            scope: EraseScope, dryRun: boolean): Record<string, unknown> {
  const p: Record<string, unknown> = { p_kind: kind, p_child_id: target.childId, p_family_id: target.familyId, p_dry_run: dryRun };
  if ("ids" in scope) p.p_ids = scope.ids;
  else if ("periods" in scope) p.p_periods = scope.periods;
  else if ("olderThanDays" in scope) p.p_older_than_days = scope.olderThanDays;
  else p.p_all = true;
  return p;
}

export function parseEraseResult(data: unknown): EraseResult {
  const d = (data ?? {}) as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0) || 0);
  const linkedIn = (d.linked ?? {}) as Record<string, unknown>;
  const linked: Partial<Record<LinkedKey, number>> = {};
  for (const k of LINKED_KEYS) if (n(linkedIn[k]) > 0) linked[k] = n(linkedIn[k]);
  const err = d.error === "sos_open" || d.error === "protected" ? d.error : null;
  return {
    count: n(d.count), kept: n(d.kept), deleted: n(d.deleted),
    hiddenApprovals: n(d.hidden_approvals), linked, refused: err,
  };
}

export async function eraseHistory(kind: HistoryKind, target: { childId: string | null; familyId: string },
                                   scope: EraseScope, dryRun: boolean): Promise<{ error: string | null; result: EraseResult | null }> {
  const { data, error, status } = await supabase.rpc("history_erase", eraseParams(kind, target, scope, dryRun));
  // Le statut HTTP seul distingue une panne du serveur (5xx) : son corps n'est souvent qu'une page HTML.
  if (error) return { error: errorMessage({ code: error.code, message: error.message, status }), result: null };
  return { error: null, result: parseEraseResult(data) };
}

/** Jour local (AAAA-MM-JJ) → période [minuit, minuit du lendemain[ en heure locale. */
export function localDayPeriod(day: string): { from: string; to: string } {
  const [y, m, d] = day.split("-").map(Number);
  return { from: new Date(y, m - 1, d).toISOString(), to: new Date(y, m - 1, d + 1).toISOString() };
}

/**
 * Sélection de lignes d'un historique. `selectable` : identifiants visibles ET
 * effaçables (sur le filtre en cours). Une ligne qui disparaît de la liste
 * (filtre changé, effacée, rechargée) quitte aussi la sélection : on n'efface
 * jamais ce qu'on ne voit plus.
 */
export function useEraseSelection(selectable: readonly string[]) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const key = selectable.join(",");
  useEffect(() => {
    setSelected((cur) => {
      const keep = new Set(selectable);
      const next = new Set([...cur].filter((id) => keep.has(id)));
      return next.size === cur.size ? cur : next;
    });
  }, [key]);
  const toggle = useCallback((id: string) => setSelected((cur) => {
    const next = new Set(cur);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), []);
  const all = selectable.length > 0 && selectable.every((id) => selected.has(id));
  const toggleAll = useCallback(() => setSelected(all ? new Set() : new Set(selectable)),
    [all, key]);
  const clear = useCallback(() => setSelected(new Set()), []);
  return useMemo(() => ({
    selected, size: selected.size, all, some: selected.size > 0 && !all,
    has: (id: string) => selected.has(id), toggle, toggleAll, clear, selectable,
  }), [selected, all, toggle, toggleAll, clear, selectable]);
}
export type EraseSelection = ReturnType<typeof useEraseSelection>;
