import { RefreshCw } from "lucide-react";
import { useI18n } from "../i18n";
import type { RefreshState, useRefreshReport } from "../lib/refreshReport";
import { ic } from "./icons";

export type RefreshHandle = ReturnType<typeof useRefreshReport>;

/**
 * LOT 17 — Bouton « Actualiser maintenant » : demande au téléphone un relevé
 * complet immédiat (commande refresh_report, relevée en ~15 s).
 */
export function RefreshReportButton({ refresh }: { refresh: RefreshHandle }) {
  const { t } = useI18n();
  return (
    <button type="button" className="ghost" disabled={refresh.busy} onClick={() => { void refresh.start(); }}
      title={t("dashboard.refresh.button")} aria-label={t("dashboard.refresh.button")}>
      <RefreshCw {...ic} size={18} />
      <span>{refresh.busy ? t("common.busy") : t("dashboard.refresh.buttonShort")}</span>
    </button>
  );
}

/** Où en est la dernière demande d'actualisation (annoncé aux lecteurs d'écran). */
export function RefreshReportStatus({ state }: { state: RefreshState }) {
  const { t } = useI18n();
  if (state.phase === "idle") return null;
  let text: string;
  let cls = "msg";
  switch (state.phase) {
    case "sending": text = t("dashboard.refresh.sending"); break;
    case "waiting": text = t("dashboard.refresh.waiting"); break;
    default:
      if (state.ok) { text = t("dashboard.refresh.done"); cls = "msg ok"; }
      else if (state.reason === "timeout") text = t("dashboard.refresh.timeout");
      else if (state.reason === "send_failed") { text = t("dashboard.refresh.sendFailed"); cls = "msg error"; }
      else if (state.reason === "supervision_not_visible" || state.reason === "supervision_stopped") {
        text = t(`dashboard.refresh.${state.reason}`); cls = "msg error";
      }
      else if (state.reason) { text = t(`views.rules.instantControl.result.${state.reason}`); cls = "msg error"; }
      else { text = t("dashboard.refresh.failed"); cls = "msg error"; }
  }
  return <p className={cls} role="status" aria-live="polite" style={{ margin: "0 0 12px" }}>{text}</p>;
}
