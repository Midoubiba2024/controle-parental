import { ChevronRight, CircleCheck, CircleHelp, Siren, TriangleAlert } from "lucide-react";
import { useI18n } from "../../i18n";
import { fmtAgo } from "../../lib/format";
import type { Glance } from "../../lib/familyState";
import type { View } from "../Dashboard";
import { ic, icSm } from "../icons";

/**
 * Haut de l'accueil : « Tout va bien » ou la liste des choses à regarder, chacune avec son lien.
 * Un SOS en cours passe avant tout. Lecture pas finie ou en échec : l'état n'est pas connu.
 */
export function GlanceState({ glance, onOpen, onOpenSos }: {
  glance: Glance;
  onOpen: (view: View, childId: string | null) => void;
  onOpenSos: (sosId: string) => void;
}) {
  const { t } = useI18n();
  const { state, sos, things } = glance;
  const count = things.length + sos.length;
  const calm = state === "ok" && count === 0;
  const tone = sos.length ? "danger" : calm ? "ok" : state !== "ok" ? "unknown" : "warn";
  const Icon = sos.length ? Siren : calm ? CircleCheck : state !== "ok" ? CircleHelp : TriangleAlert;
  const hint = sos.length ? (state === "ok" ? "sosHint" : "partial")
    : state === "loading" ? "checkingHint" : state === "failed" ? "unknownHint" : calm ? "allGoodHint" : "toCheckHint";
  const title = sos.length
    ? t("views.overview.state.sosTitle", { names: sos.map((s) => s.children?.display_name ?? t("sosAlarm.unknownChild")).join(t("dashboard.protection.separator")) })
    : state === "loading" ? t("views.overview.state.checking")
      : state === "failed" ? t("views.overview.state.unknown")
        : calm ? t("views.overview.state.allGood") : t("views.overview.state.toCheck", { count });
  return (
    <section className={`card glance ${tone}`} aria-labelledby="glance-title" data-testid="glance">
      <div className="glance-head">
        <span className="glance-ic" aria-hidden="true"><Icon {...ic} size={24} /></span>
        {/* Toujours un titre et UNE courte phrase : une lecture qui échoue change les mots sans
            rien déplacer dans la page. */}
        <div role="status">
          <h2 id="glance-title">{title}</h2>
          <p className="card-sub">{t(`views.overview.state.${hint}`)}</p>
        </div>
      </div>
      {count > 0 && (
        <ul className="glance-list">
          {sos.map((s) => (
            <li key={s.id} className="danger">
              <button type="button" onClick={() => onOpenSos(s.id)}>
                <span className="dot" aria-hidden="true" />
                <span className="txt">{t("views.overview.state.sos", {
                  name: s.children?.display_name ?? t("sosAlarm.unknownChild"), ago: fmtAgo(s.started_at),
                })}</span>
                <ChevronRight {...icSm} className="flip-rtl" />
              </button>
            </li>
          ))}
          {things.map((x) => (
            <li key={x.key} className={x.tone}>
              <button type="button" onClick={() => onOpen(x.view, x.childId)}>
                <span className="dot" aria-hidden="true" />
                <span className="txt">{x.text}</span>
                <ChevronRight {...icSm} className="flip-rtl" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
