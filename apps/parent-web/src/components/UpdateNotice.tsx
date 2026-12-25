import { useEffect, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { useI18n } from "../i18n";
import {
  APP_BUILD, APP_VERSION, hasUpdatedMessage, onPendingUpdate, shortVersion, updatedMessageRead, updateNow, type PendingUpdate,
} from "../lib/appUpdate";
import { ic } from "./icons";

/** Temps passé à l'écran, page visible, avant de retirer « Console mise à jour ». */
const UPDATED_VISIBLE_MS = 8_000;

/** Ligne d'attente : pourquoi la nouvelle version n'est pas encore installée. */
const WAITING = {
  sos: "appUpdate.pendingSos", hold: "appUpdate.pendingHold", input: "appUpdate.pendingInput",
  storage: "appUpdate.pendingManual", stopped: "appUpdate.stopped",
} as const;

/**
 * LOT 18 (#42), LOT 35 — Petits messages de la mise à jour automatique de la console :
 *   * juste après le rechargement : « Console mise à jour : v313 », gardé (même après un
 *     autre rechargement) jusqu'à être resté 8 secondes sous les yeux du parent ;
 *   * nouvelle version prête mais en attente : une ligne discrète, retirée dès que la
 *     console a pu se mettre à jour. « Mettre à jour maintenant » n'est proposé que si le
 *     parent peut décider seul (jamais pendant un SOS, ni devant un code affiché une fois).
 * Zone `role="status"` : annoncée poliment par les lecteurs d'écran.
 */
export function UpdateNotice() {
  const { t } = useI18n();
  const [updated, setUpdated] = useState(hasUpdatedMessage);
  const [waiting, setWaiting] = useState<PendingUpdate | null>(null);
  const [request, setRequest] = useState<"running" | "failed" | null>(null);

  useEffect(() => onPendingUpdate((p) => { setWaiting(p); setRequest(null); }), []);

  const read = () => { updatedMessageRead(); setUpdated(false); };
  useEffect(() => {
    if (!updated) return;
    let timer: number | undefined;
    const sync = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "visible") timer = window.setTimeout(read, UPDATED_VISIBLE_MS);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", sync); };
  }, [updated]);

  const install = async () => {
    if (request === "running") return;
    setRequest("running");
    await updateNow();
    // Toujours là : la nouvelle version n'a pas répondu, ou un autre motif s'est affiché.
    setRequest((r) => (r === "running" ? "failed" : r));
  };

  const text = updated ? t("appUpdate.updated", { build: APP_BUILD ?? shortVersion(APP_VERSION) })
    : waiting ? t(request === "failed" ? "appUpdate.notReady" : WAITING[waiting.reason]) : null;

  return (
    <div className="update-notice-zone" role="status" aria-live="polite">
      {text && (
        <div className="update-notice">
          <RefreshCw {...ic} size={18} aria-hidden="true" />
          <span>{text}</span>
          {updated ? (
            <button type="button" className="icon-btn sm" aria-label={t("appUpdate.dismiss")} onClick={read}>
              <X {...ic} size={16} aria-hidden="true" />
            </button>
          ) : waiting?.canUpdateNow && (
            <button type="button" className="soft update-now" aria-busy={request === "running"} onClick={() => void install()}>
              {t(request === "running" ? "appUpdate.updating" : "appUpdate.updateNow")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
