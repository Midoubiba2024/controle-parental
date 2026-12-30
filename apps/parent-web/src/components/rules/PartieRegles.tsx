import { useStepValue } from "../../lib/navigationSteps";
// Une partie repliable de « Règles d'accès » (Lot A2).
// Tout est replié à l'arrivée ; une seule partie ouverte à la fois.
// Sur PC : tuiles en grille (3 ou 4 par ligne) avec groupe, icône, titre et état ;
// un clic ouvre la partie en pleine largeur dessous.
// Sur téléphone : en-têtes compacts sur une ligne ; les 8 parties repliées tiennent
// sur un écran d'iPhone ; l'en-tête de la partie ouverte reste visible.
// Le contenu reste toujours monté : aucune saisie non enregistrée n'est jamais perdue.
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { LucideIcon } from "lucide-react";
import { useI18n } from "../../i18n";
import { ic } from "../icons";
import { Depliant } from "../settings/PartieReglages";
import type { Tone } from "../Ui";

export type IdRegle = "instant" | "bonus" | "time" | "schedules" | "apps" | "categories" | "guards" | "file" | "history";

interface RulesAccordionCtx {
  openId: IdRegle | null;
  setOpenId: (id: IdRegle | null) => void;
}

const AccordionCtx = createContext<RulesAccordionCtx | null>(null);

/** État partagé de la page « Règles d'accès » : tout replié à l'arrivée, une seule partie ouverte à la fois. */
export function RulesAccordionProvider({ children }: { children: ReactNode }) {
  const [openId, setOpenId] = useStepValue<IdRegle | null>("rules.card", null);
  return <AccordionCtx.Provider value={{ openId, setOpenId }}>{children}</AccordionCtx.Provider>;
}

export function PartieRegles({ id, titre, groupe, icone: Icone, tone, resume, aVerifier = false, refTitre, children }: {
  id: IdRegle; titre: string; groupe?: string; icone: LucideIcon; tone: Tone;
  /** Où en est cette partie, en une ligne. */
  resume: ReactNode;
  /** Un refus ou une saisie non enregistrée attend dans cette partie : dit dans l'en-tête, même repliée. */
  aVerifier?: boolean;
  refTitre?: RefObject<HTMLHeadingElement>;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const ctx = useContext(AccordionCtx);
  const [localOpen, setLocalOpen] = useState(false);
  const ouverte = ctx ? ctx.openId === id : localOpen;
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ouverte) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const node = panel.current;
        if (!node || node.getBoundingClientRect().top < window.innerHeight - 120) return;
        node.previousElementSibling?.scrollIntoView({
          block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
        });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [ouverte]);
  const setOuverte = (next: boolean) => {
    if (ctx) ctx.setOpenId(next ? id : null);
    else setLocalOpen(next);
  };

  return (
    <Depliant className="card reglages-partie regles-partie" data-testid={`regles-${id}`} ouvert={ouverte} onOuvert={setOuverte} panneau={`panneau-${id}`}
      tete={<>
        <span className={`tile-ic tone-${tone}`}><Icone {...ic} /></span>
        <span className="regles-tete-txt">
          {groupe && <span className="regles-groupe">{groupe}</span>}
          <h2 ref={refTitre} tabIndex={refTitre ? -1 : undefined}>{titre}</h2>
        </span>
        <span className="regles-resume">
          {aVerifier && <><span className="badge warn" data-testid={`regles-${id}-a-verifier`}>{t("views.rules.toCheck")}</span>{" "}</>}
          {resume}
        </span>
      </>}>
      <div ref={panel} id={`panneau-${id}`} className="reglages-corps">{children}</div>
    </Depliant>
  );
}
