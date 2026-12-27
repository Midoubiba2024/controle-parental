// Une partie repliable de « Règles d'accès » (demande du parent du 27/12/2026 : page trop dense).
// Le titre et une ligne d'état restent visibles, partie ouverte ou fermée. Plusieurs peuvent être
// ouvertes ; le choix est gardé pour l'onglet du navigateur (la page est remontée quand l'enfant
// choisi change, et rechargée à chaque nouvelle version). Le contenu reste toujours monté : une
// saisie en cours ne se perd pas en repliant.
import { useEffect, useState, type ReactNode, type RefObject } from "react";
import type { LucideIcon } from "lucide-react";
import { ic } from "../icons";
import { Depliant } from "../settings/PartieReglages";
import type { Tone } from "../Ui";

const CLE = "cp.rules.open";
export type IdRegle = "time" | "categories" | "apps" | "guards" | "schedules" | "file" | "history";

function lire(): string[] {
  try { return (sessionStorage.getItem(CLE) ?? "").split(" ").filter(Boolean); } catch { return []; }
}

export function PartieRegles({ id, titre, icone: Icone, tone, resume, refTitre, children }: {
  id: IdRegle; titre: string; icone: LucideIcon; tone: Tone;
  /** Où en est cette partie, en une ligne. */
  resume: ReactNode;
  refTitre?: RefObject<HTMLHeadingElement>;
  children: ReactNode;
}) {
  const [ouverte, setOuverte] = useState(() => lire().includes(id));
  useEffect(() => {
    try {
      const autres = lire().filter((x) => x !== id);
      sessionStorage.setItem(CLE, (ouverte ? [...autres, id] : autres).join(" "));
    } catch { /* vaut pour cette visite */ }
  }, [id, ouverte]);
  return (
    <Depliant className="card reglages-partie regles-partie" data-testid={`regles-${id}`} ouvert={ouverte} onOuvert={setOuverte}
      tete={<>
        <span className={`tile-ic tone-${tone}`}><Icone {...ic} /></span>
        <h2 ref={refTitre} tabIndex={refTitre ? -1 : undefined}>{titre}</h2>
        <span className="regles-resume">{resume}</span>
      </>}>
      <div className="reglages-corps">{children}</div>
    </Depliant>
  );
}
