import { useI18n } from "../i18n";

/**
 * LOT 35 — Enfants de la famille pas encore lus, ou lecture en échec : jamais confondus
 * avec « aucun enfant » (« Ajoutez un enfant… » s'affichait à tort sur un réseau lent).
 */
export function ChildrenLoad({ failure, onRetry }: {
  /** Motif de l'échec ; null : lecture en cours. */
  failure: string | null;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  if (failure === null) return <p className="empty" role="status">{t("app.loading")}</p>;
  return (
    <div className="state-card" role="alert">
      <h2>{t("dashboard.loadFailed")}</h2>
      <p className="msg error" style={{ marginBottom: 8 }}>{failure}</p>
      <p className="muted small" style={{ margin: "0 0 16px" }}>{t("dashboard.offlineReassure")}</p>
      <button type="button" onClick={onRetry}>{t("dashboard.retry")}</button>
    </div>
  );
}
