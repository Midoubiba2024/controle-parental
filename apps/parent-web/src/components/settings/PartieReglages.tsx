import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { ChevronDown, CircleCheck, CircleHelp, CircleMinus, TriangleAlert, type LucideIcon } from "lucide-react";
import { useI18n } from "../../i18n";
import type { Ligne, Ton } from "../../lib/reglagesEtat";
import { ic, icSm } from "../icons";
import type { Tone } from "../Ui";
import type { IdPartie } from "./parties";

const ICONE_TON: Record<Ton, LucideIcon> = {
  actif: CircleCheck, neutre: CircleMinus, alerte: TriangleAlert, inconnu: CircleHelp,
};

/** Lignes d'état : icône et phrase, jamais la couleur seule (cf. lib/reglagesEtat.ts). */
export function LignesEtat({ lignes }: { lignes: readonly Ligne[] }) {
  const { t } = useI18n();
  return (
    <span className="reglages-etat">
      {lignes.map(({ code, ton, count, part, noms }) => {
        const Icone = ICONE_TON[ton];
        return (
          <span key={code} className={`reglages-ligne ton-${ton}`} data-testid={`etat-${code}`}>
            <Icone {...icSm} />
            <span>{t(`views.settings.etat.${code}`, { count, part, names: noms.join(t("views.alerts.listSeparator")) })}</span>
          </span>
        );
      })}
    </span>
  );
}

export interface DefPartie { id: IdPartie; titre: string; icone: LucideIcon; tone: Tone }
const idTete = (id: IdPartie) => `reglages-tete-${id}`;

/**
 * Une grande partie de Réglages. Fermée : le titre et `resume` (lignes d'état et
 * alertes). Ouverte : le détail, et chaque moyen d'alerte montre lui-même son état :
 * rien n'est écrit deux fois.
 */
export function PartieReglages({ id, titre, icone: Icone, tone, ouverte, onOuverte, resume, children }: DefPartie & {
  ouverte: boolean; onOuverte: (id: IdPartie, ouverte: boolean) => void; resume: ReactNode; children: ReactNode;
}) {
  return (
    <details className="card reglages-partie" data-testid={`reglages-${id}`} open={ouverte}
      /* Ouverte par le navigateur (recherche dans la page) : l'état suit. Les aides
         repliables du contenu remontent aussi jusqu'ici : seul currentTarget compte. */
      onToggle={(e) => { if (e.currentTarget.open !== ouverte) onOuverte(id, e.currentTarget.open); }}>
      {/* L'état React décide seul de l'ouverture : le geste natif ferait double emploi. */}
      <summary id={idTete(id)} onClick={(e) => { e.preventDefault(); onOuverte(id, !ouverte); }}>
        <span className={`tile-ic tone-${tone}`}><Icone {...ic} /></span>
        <h2>{titre}</h2>
        {!ouverte && resume}
        <ChevronDown {...ic} className="reglages-chevron" />
      </summary>
      <div className="reglages-corps">{children}</div>
    </details>
  );
}

/**
 * Sommaire du téléphone (masqué sur grand écran) : ouvre la partie, y place le focus
 * et la fait venir en haut. `scrollIntoView` suit la marge de défilement de la page.
 */
export function SommaireReglages({ parties, onOuverte }: {
  parties: readonly DefPartie[]; onOuverte: (id: IdPartie, ouverte: boolean) => void;
}) {
  const { t } = useI18n();
  function aller(id: IdPartie) {
    flushSync(() => onOuverte(id, true));
    const tete = document.getElementById(idTete(id));
    tete?.focus({ preventScroll: true });
    tete?.scrollIntoView({ block: "start" });
  }
  return (
    <nav className="reglages-sommaire" aria-label={t("views.settings.sommaire")} data-testid="reglages-sommaire">
      {parties.map(({ id, titre, icone: Icone }) => (
        <button key={id} type="button" onClick={() => aller(id)}>
          <Icone {...ic} size={18} /><span>{titre}</span>
        </button>
      ))}
    </nav>
  );
}

/** En-tête d'un moyen d'alerte : icône, titre, explication, puis son état. */
export function MoyenTete({ id, titre, icone: Icone, tone, lignes, children }: {
  id: string; titre: string; icone: LucideIcon; tone: Tone; lignes: readonly Ligne[] | null; children: ReactNode;
}) {
  return (
    <div className="reglages-moyen-tete">
      <span className={`tile-ic tone-${tone}`}><Icone {...ic} /></span>
      <div>
        <h3 id={id}>{titre}</h3>
        <p className="card-sub">{children}</p>
        {lignes && <LignesEtat lignes={lignes} />}
      </div>
    </div>
  );
}
