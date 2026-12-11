/* LOT 25 — Historiques effaçables (liste fermée, identique à app.history_spec, 0086).
   Module PUR (aucun import) : lu aussi par lib/labels.ts et les essais de logique. */
export const HISTORY_KINDS = [
  "alerts", "sos", "battery", "locations", "zones", "web", "requests", "messages", "calls", "wellbeing", "commands",
] as const;
export type HistoryKind = (typeof HISTORY_KINDS)[number];
