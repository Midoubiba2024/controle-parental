import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, MapPin } from "lucide-react";
import { useI18n } from "../../i18n";
import { ADRESSE_MIN, chercherAdresses, type Adresse } from "../../lib/adresses";
import { ic } from "../icons";

const ATTENTE_MS = 300;

/**
 * Adresse d'une zone : des propositions pendant la frappe, puis « Valider » place la zone.
 * Rien ne bouge sur la carte avant « Valider ». Le texte n'est jamais gardé (data-no-draft).
 */
export function AdresseField({ onValider, onEnAttente, rappel = 0 }: {
  onValider: (a: Adresse) => void;
  /** Une adresse est tapée ou choisie, mais « Valider » ne l'a pas encore placée sur la carte. */
  onEnAttente?: (enAttente: boolean) => void;
  /** Change de valeur quand la zone allait être enregistrée avec une adresse non placée : le champ le dit. */
  rappel?: number;
}) {
  const { t } = useI18n();
  const id = useId();
  const champ = useRef<HTMLInputElement | null>(null);
  const [texte, setTexte] = useState("");
  const [propositions, setPropositions] = useState<Adresse[]>([]);
  /** Les propositions affichées répondent à un texte plus ancien : celles du nouveau ne sont pas arrivées. */
  const [perimees, setPerimees] = useState(false);
  const [choisie, setChoisie] = useState<Adresse | null>(null);
  const [visee, setVisee] = useState(-1);
  const [etat, setEtat] = useState<"repos" | "cherche" | "rien" | "panne" | "placee">("repos");
  const [rappelPour, setRappelPour] = useState<string | null>(null);
  const ouverte = propositions.length > 0 && choisie === null;
  const enAttente = texte.trim() !== "" && etat !== "placee";

  const dire = useRef(onEnAttente);
  dire.current = onEnAttente;
  useEffect(() => { dire.current?.(enAttente); }, [enAttente]);

  const dernierRappel = useRef(rappel);
  useEffect(() => {
    if (rappel === dernierRappel.current) return;
    dernierRappel.current = rappel;
    setRappelPour(texte);
    champ.current?.focus();
  }, [rappel, texte]);

  useEffect(() => {
    if (choisie) return;
    if (texte.trim().length < ADRESSE_MIN) { setPropositions([]); setPerimees(false); return; }
    const stop = new AbortController();
    const minuteur = window.setTimeout(() => {
      setEtat("cherche");
      void chercherAdresses(texte, stop.signal).then((liste) => {
        if (stop.signal.aborted) return;       // le parent a continué à taper
        setPropositions(liste ?? []);
        setPerimees(false);
        setVisee(-1);
        setEtat(liste == null ? "panne" : liste.length === 0 ? "rien" : "repos");
      });
    }, ATTENTE_MS);
    return () => { window.clearTimeout(minuteur); stop.abort(); };
  }, [texte, choisie]);

  function taper(valeur: string) {
    setTexte(valeur);
    setChoisie(null);
    setPerimees(true);       // la liste encore affichée ne répond plus à ce texte
    setVisee(-1);
    setEtat("repos");
  }
  const choisir = (a: Adresse) => { setChoisie(a); setTexte(a.label); setPropositions([]); setPerimees(false); setEtat("repos"); };
  function valider() {
    // Sans choix du parent, la première proposition — jamais celle d'une recherche dépassée.
    const a = choisie ?? (perimees ? undefined : propositions[Math.max(0, visee)]);
    if (!a) return;
    choisir(a);
    onValider(a);
    setEtat("placee");
  }
  function clavier(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();                      // le formulaire de la zone n'est pas envoyé
      if (ouverte && visee >= 0) choisir(propositions[visee]); else valider();
    } else if (ouverte && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setVisee((v) => (v + (e.key === "ArrowDown" ? 1 : -1) + propositions.length + (v < 0 && e.key === "ArrowUp" ? 1 : 0)) % propositions.length);
    } else if (e.key === "Escape" && ouverte) { e.preventDefault(); setPropositions([]); setPerimees(false); }
  }

  const rappele = rappelPour !== null && rappelPour === texte && enAttente;
  // Dit aussi au lecteur d'écran que des propositions sont arrivées (la liste, elle, se voit).
  const annonce = etat === "rien" || etat === "panne" || etat === "placee" ? t(`views.security.address.state.${etat}`)
    : ouverte && !perimees ? t("views.security.address.found", { count: propositions.length }) : "";

  return (
    <div className="adresse">
      <label className="fld" htmlFor={id}>{t("views.security.address.label")}</label>
      <div className="adresse-ligne">
        <input id={id} ref={champ} type="search" role="combobox" autoComplete="off" data-no-draft value={texte}
          placeholder={t("views.security.address.placeholder")}
          aria-expanded={ouverte} aria-controls={`${id}-liste`} aria-autocomplete="list" aria-describedby={`${id}-aide`}
          aria-activedescendant={ouverte && visee >= 0 ? `${id}-${visee}` : undefined}
          onChange={(e) => taper(e.target.value)} onKeyDown={clavier} />
        <button type="button" disabled={!choisie && (propositions.length === 0 || perimees)} onClick={valider}>
          <Check {...ic} size={18} />{t("views.security.address.validate")}
        </button>
      </div>
      <ul id={`${id}-liste`} role="listbox" aria-label={t("views.security.address.list")} className="adresse-liste" hidden={!ouverte}>
        {propositions.map((a, i) => (
          <li key={a.label} id={`${id}-${i}`} role="option" aria-selected={i === visee} className={i === visee ? "visee" : undefined}
            onPointerDown={(e) => e.preventDefault()} onClick={() => choisir(a)}>
            <MapPin {...ic} size={16} /><span>{a.label}</span>
          </li>
        ))}
      </ul>
      {rappele && <p className="msg error" role="alert" style={{ margin: 0 }}>{t("views.security.address.pending")}</p>}
      <p className={etat === "panne" ? "msg error" : ouverte ? "visually-hidden" : "muted small"} role="status" style={{ margin: 0 }}>
        {annonce}
      </p>
      <p id={`${id}-aide`} className="muted small" style={{ margin: 0 }}>{t("views.security.address.hint")}</p>
    </div>
  );
}
