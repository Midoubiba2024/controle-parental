import { useId, type ReactNode } from "react";
import { ExternalLink, EyeOff } from "lucide-react";
import { Trans, useI18n } from "../i18n";
import { OFFICIAL_TOOLS, type OfficialTool } from "../lib/officialTools";
import { icSm } from "./icons";
import { Repli } from "./settings/PartieReglages";

/* =============================================================================
   Observation n° 14 — « historique des pages de réseaux sociaux et des vidéos ».
   Ce détail n'est PAS relevé : il faudrait lire l'écran ou le contenu, ce que
   l'application enfant ne fait jamais (règle n° 1). Cet encadré le dit tel quel,
   puis renvoie vers les deux outils officiels qui le montrent, à lire sur le
   téléphone ou avec le compte de l'enfant, avec lui. Le guide de YouTube donne l'adresse à
   taper SUR LE TÉLÉPHONE DE L'ENFANT ; le bouton, lui, ouvre la page sur l'appareil du parent,
   où il montrerait l'historique du parent : c'est écrit juste au-dessus du bouton.

   Montré sous la vue « Réseaux sociaux et vidéo » du journal (Filtrage) et sous le
   tableau par jour de la page Applications. Rien n'est lu ni envoyé : du texte et
   quatre liens vers des pages publiques de Google (lib/officialTools.ts), ouverts
   dans un nouvel onglet, sans dire d'où l'on vient.
   ============================================================================= */

const bold = { b: (c: ReactNode) => <b>{c}</b> };

function OfficialLink({ tool, primary = false, children }: { tool: OfficialTool; primary?: boolean; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <a className={primary ? "btn" : "link"} href={OFFICIAL_TOOLS[tool]} target="_blank" rel="noopener noreferrer"
      data-testid={`official-${tool}`}>
      {children}
      <ExternalLink {...icSm} size={16} className="flip-rtl" />
      <span className="visually-hidden"> {t("views.filtering.socialVideoHelp.official.newTab")}</span>
    </a>
  );
}

export function SocialVideoHelp() {
  const { t } = useI18n();
  const titleId = useId();
  return (
    <div className="social-video-help" data-testid="social-video-help">
      <div className="note" role="note" aria-labelledby={titleId} data-testid="social-video-unseen">
        <EyeOff {...icSm} size={16} />
        <div className="social-video-unseen">
          <strong id={titleId}>{t("views.filtering.socialVideoHelp.unseen.title")}</strong>
          <p><Trans k="views.filtering.socialVideoHelp.unseen.seen" tags={bold} /></p>
          <p><Trans k="views.filtering.socialVideoHelp.unseen.hidden" tags={bold} /></p>
          <p><Trans k="views.filtering.socialVideoHelp.unseen.why" tags={bold} /></p>
          <p>{t("views.filtering.socialVideoHelp.unseen.browser")}</p>
        </div>
      </div>

      <h3>{t("views.filtering.socialVideoHelp.official.title")}</h3>
      <p className="muted small"><Trans k="views.filtering.socialVideoHelp.official.intro" tags={bold} /></p>

      <Repli titre={t("views.filtering.socialVideoHelp.official.youtube.title")} data-testid="guide-youtube">
        <ol className="guide-steps">
          <li>{t("views.filtering.socialVideoHelp.official.youtube.step1")}</li>
          {/* L'adresse se tape sur le téléphone de l'enfant : le bouton, lui, ouvre la page sur l'appareil du parent. */}
          <li>{t("views.filtering.socialVideoHelp.official.youtube.step2", { address: new URL(OFFICIAL_TOOLS.youtubeHistory).host })}</li>
          <li>{t("views.filtering.socialVideoHelp.official.youtube.step3")}</li>
          <li>{t("views.filtering.socialVideoHelp.official.youtube.step4")}</li>
        </ol>
        <p className="muted small" data-testid="official-youtubeHistory-here">{t("views.filtering.socialVideoHelp.official.youtube.here")}</p>
        <p><OfficialLink tool="youtubeHistory" primary>{t("views.filtering.socialVideoHelp.official.youtube.open")}</OfficialLink></p>
        <p className="muted small">{t("views.filtering.socialVideoHelp.official.youtube.limits")}</p>
        <p className="small"><OfficialLink tool="youtubeParentHelp">{t("views.filtering.socialVideoHelp.official.youtube.help")}</OfficialLink></p>
      </Repli>

      <Repli titre={t("views.filtering.socialVideoHelp.official.time.title")} data-testid="guide-time">
        <ol className="guide-steps">
          <li>{t("views.filtering.socialVideoHelp.official.time.step1")}</li>
          <li>{t("views.filtering.socialVideoHelp.official.time.step2")}</li>
          <li>{t("views.filtering.socialVideoHelp.official.time.step3")}</li>
        </ol>
        <p className="muted small">{t("views.filtering.socialVideoHelp.official.time.note")}</p>
        <p className="small"><OfficialLink tool="digitalWellbeingHelp">{t("views.filtering.socialVideoHelp.official.time.help")}</OfficialLink></p>
        <p className="small"><OfficialLink tool="familyLinkWellbeingHelp">{t("views.filtering.socialVideoHelp.official.time.familyLink")}</OfficialLink></p>
      </Repli>

      <p className="muted small">{t("views.filtering.socialVideoHelp.official.changes")}</p>
    </div>
  );
}
