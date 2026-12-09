import { useEffect, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { useI18n } from "../i18n";
import { consumeUpdatedNotice, onPendingUpdate, shortVersion, type PendingUpdate } from "../lib/appUpdate";
import { ic } from "./icons";

/** Durée d'affichage du message « Console mise à jour ». */
const UPDATED_VISIBLE_MS = 8_000;

/**
 * LOT 18 (#42) — Petits messages de la mise à jour automatique de la console :
 *   * juste après le rechargement : « Console mise à jour (version …) » (8 s) ;
 *   * nouvelle version prête mais en attente (saisie en cours, SOS affiché) : une
 *     ligne discrète, retirée dès que la console a pu se mettre à jour.
 * Zone `role="status"` : annoncée poliment par les lecteurs d'écran.
 */
export function UpdateNotice() {
  const { t } = useI18n();
  const [updated, setUpdated] = useState<string | null>(() => consumeUpdatedNotice());
  const [waiting, setWaiting] = useState<PendingUpdate | null>(null);

  useEffect(() => onPendingUpdate(setWaiting), []);
  useEffect(() => {
    if (!updated) return;
    const id = window.setTimeout(() => setUpdated(null), UPDATED_VISIBLE_MS);
    return () => window.clearTimeout(id);
  }, [updated]);

  const text = updated
    ? t("appUpdate.updated", { version: shortVersion(updated) })
    : waiting ? t(waiting.blockers.includes("storage") ? "appUpdate.pendingManual"
      : waiting.blockers.includes("sos") ? "appUpdate.pendingSos" : "appUpdate.pendingInput") : null;

  return (
    <div className="update-notice-zone" role="status" aria-live="polite">
      {text && (
        <div className="update-notice">
          <RefreshCw {...ic} size={18} aria-hidden="true" />
          <span>{text}</span>
          {updated && (
            <button type="button" className="icon-btn sm" aria-label={t("appUpdate.dismiss")} onClick={() => setUpdated(null)}>
              <X {...ic} size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
