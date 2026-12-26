/* =============================================================================
   LOT 38 — Ce que la page Appels montre d'un correspondant : les 4 derniers
   chiffres que le serveur garde du numéro (0096), jamais plus (docs/26 §3).
   PUR (aucun import à l'exécution) : essayé par scripts/test-logic-appels-accord.mjs.
   ============================================================================= */
import type { CommEvent } from "./types";

type Caller = Pick<CommEvent, "counterparty_hash" | "counterparty_last4">;

export interface CallerShown {
  /** « hidden » : l'appelant cache son numéro. « special » : numéro court, en 08 ou appel par Internet. */
  kind: "number" | "special" | "hidden";
  /** « 00 01 », seulement pour « number ». */
  end: string | null;
  /** Début du code, seulement si un autre correspondant de la liste s'afficherait pareil. */
  mark: string | null;
}

export function describeCallers(calls: readonly Caller[]): (call: Caller) => CallerShown {
  const codes = new Map<string | null, Set<string>>();
  for (const c of calls) {
    if (!c.counterparty_hash) continue;
    const end = c.counterparty_last4 ?? null;
    codes.set(end, (codes.get(end) ?? new Set()).add(c.counterparty_hash));
  }
  return ({ counterparty_hash: code, counterparty_last4 }) => {
    if (!code) return { kind: "hidden", end: null, mark: null };
    const end = counterparty_last4 ?? null;
    return {
      kind: end ? "number" : "special",
      end: end && `${end.slice(0, 2)}\u00a0${end.slice(2)}`,
      mark: (codes.get(end)?.size ?? 0) > 1 ? code.slice(0, 4) : null,
    };
  };
}
