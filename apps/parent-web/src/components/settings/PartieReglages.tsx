import { useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ChevronDown, CircleAlert, CircleCheck, CircleHelp, CircleMinus, TriangleAlert, type LucideIcon } from "lucide-react";
import { useI18n } from "../../i18n";
import type { Ligne, Ton } from "../../lib/reglagesEtat";
import { ic, icSm } from "../icons";
import type { Tone } from "../Ui";
import { garderEnPlace } from "./garderEnPlace";
import { idTete, type IdPartie } from "./parties";

const ICONE_TON: Record<Ton, LucideIcon> = {
  actif: CircleCheck, neutre: CircleMinus, attention: CircleAlert, alerte: TriangleAlert, inconnu: CircleHelp,
};

/** Une ligne d'état : icône et phrase, jamais la couleur seule. */
export function LigneEtat({ ton, testid, children }: { ton: Ton; testid: string; children: ReactNode }) {
  const Icone = ICONE_TON[ton];
  return <span className={`reglages-ligne ton-${ton}`} data-testid={testid}><Icone {...icSm} /><span>{children}</span></span>;
}

/** Les lignes d'état d'une partie (cf. lib/reglagesEtat.ts). */
export function LignesEtat({ lignes }: { lignes: readonly Ligne[] }) {
  const { t } = useI18n();
  return (
    <span className="reglages-etat">
      {lignes.map(({ code, ton, count, part, noms }) => (
        <LigneEtat key={code} ton={ton} testid={`etat-${code}`}>
          {t(`views.settings.etat.${code}`, { count, part, names: noms.join(t("views.alerts.listSeparator")) })}
        </LigneEtat>
      ))}
    </span>
  );
}

type AttributsDetails = Omit<ComponentPropsWithoutRef<"details">, "open" | "onToggle" | "children">;

/**
 * Un <details> dont l'état React décide seul. L'en-tête touché reste à sa place à l'écran,
 * même quand sa voisine du dessus se referme en même temps (une seule ouverte à la fois).
 */
export function Depliant({ ouvert, onOuvert, panneau, idTete: idEnTete, tete, className = "", children, ...attributs }: AttributsDetails & {
  ouvert: boolean; panneau?: string; onOuvert: (ouvert: boolean) => void; idTete?: string; tete: ReactNode; children: ReactNode;
}) {
  return (
    <details {...attributs} className={`depliant ${className}`} open={ouvert}
      /* Ouvert par le navigateur (recherche dans la page) : l'état suit. Les replis du
         contenu remontent aussi jusqu'ici : seul currentTarget compte. */
      onToggle={(e) => { if (e.currentTarget.open !== ouvert) onOuvert(e.currentTarget.open); }}>
      <summary id={idEnTete} aria-controls={panneau} aria-expanded={panneau ? ouvert : undefined} onClick={(e) => {
        e.preventDefault();   // le geste natif ferait double emploi
        garderEnPlace(e.currentTarget, () => flushSync(() => onOuvert(!ouvert)));
      }}>
        {tete}
        <ChevronDown {...ic} className="reglages-chevron" />
      </summary>
      {children}
    </details>
  );
}

/** Repli à l'intérieur d'une partie : ce qui se lit une fois, ou se règle rarement. */
export function Repli({ titre, children, ...attributs }: AttributsDetails & { titre: ReactNode; children: ReactNode }) {
  const [ouvert, setOuvert] = useState(false);
  return (
    <Depliant {...attributs} className="repli" ouvert={ouvert} onOuvert={setOuvert} tete={titre}>
      <div className="repli-corps">{children}</div>
    </Depliant>
  );
}

/** Une grande partie de Réglages : le titre et `resume` (état et alertes) restent visibles, ouverte ou fermée. */
export function PartieReglages({ id, titre, icone: Icone, tone, ouverte, onOuverte, resume, children }: {
  id: IdPartie; titre: string; icone: LucideIcon; tone: Tone;
  ouverte: boolean; onOuverte: (id: IdPartie | null) => void; resume: ReactNode; children: ReactNode;
}) {
  return (
    <Depliant className="card reglages-partie" data-testid={`reglages-${id}`} idTete={idTete(id)}
      ouvert={ouverte} onOuvert={(o) => onOuverte(o ? id : null)}
      tete={<><span className={`tile-ic tone-${tone}`}><Icone {...ic} /></span><h2>{titre}</h2>{resume}</>}>
      <div className="reglages-corps">{children}</div>
    </Depliant>
  );
}
