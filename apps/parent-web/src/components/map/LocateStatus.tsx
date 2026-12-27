import { useI18n } from "../../i18n";
import type { LocateRequest } from "../../lib/locateRequest";

/**
 * Suivi honnête d'une demande de position : statut réel de la commande et, le cas
 * échéant, la raison. Quand le téléphone a répondu et que sa position est arrivée,
 * `answer` la dit en clair (heure, précision, lieu par rapport aux zones du parent).
 */
export function LocateStatus({ locate, answer }: { locate: LocateRequest; answer: string | null }) {
  const { t, fmt } = useI18n();
  const { view } = locate;
  const answered = view?.status === "acked" && (view.reason === null || view.reason === "position_sent") && answer !== null;
  return (
    <>
      {locate.error && <p className="msg error" role="alert" style={{ marginTop: 0 }}>{locate.error}</p>}
      {view && (
        <p className={`msg${view.tone === "warn" ? " error" : ""}`} role="status" style={{ marginTop: 0 }}
          data-testid={answered ? "locate-answer" : undefined}>
          <span className="badge">{t(`views.rules.instantControl.commandStatus.${view.status}`)}</span>{" "}
          {answered ? answer
            : view.reason ? t(`views.rules.instantControl.result.${view.reason}`)
              : view.status === "pending"
                ? t("views.location.checkInRequested", { time: fmt.time(locate.expiresAt ?? Date.now()) })
                : t(`views.location.locateStatus.${view.status}`)}
          {/* Le téléphone a répondu, sa position n'est pas encore lue : l'heure de sa réponse. */}
          {!answered && view.status === "acked" && locate.answeredAtMs != null && (
            <>{" "}{t("views.location.locateAnsweredAt", { time: fmt.time(locate.answeredAtMs) })}</>
          )}
        </p>
      )}
    </>
  );
}
