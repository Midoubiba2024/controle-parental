import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { Check, MapPin } from "lucide-react";
import { useI18n } from "../../i18n";
import { ADRESSE_MIN, chercherAdresses, type Adresse } from "../../lib/adresses";
import { ic } from "../icons";

const ATTENTE_MS = 300;

/**
 * Adresse d'une zone : des propositions pendant la frappe, puis « Valider » place la zone.
 * Rien ne bouge sur la carte avant « Valider ».
 */
export function AdresseField({ onValider }: { onValider: (a: Adresse) => void }) {
  const { t } = useI18n();
  const id = useId();
  const [texte, setTexte] = useState("");
  const [propositions, setPropositions] = useState<Adresse[]>([]);
  const [choisie, setChoisie] = useState<Adresse | null>(null);
  const [visee, setVisee] = useState(-1);
  const [etat, setEtat] = useState<"repos" | "cherche" | "rien" | "panne" | "placee">("repos");
  const ouverte = propositions.length > 0 && choisie === null;

  useEffect(() => {
    if (choisie) return;
    if (texte.trim().length < ADRESSE_MIN) { setPropositions([]); setEtat("repos"); return; }
    const stop = new AbortController();
    const minuteur = window.setTimeout(() => {
      setEtat("cherche");
      void chercherAdresses(texte, stop.signal).then((liste) => {
        if (stop.signal.aborted) return;       // le parent a continué à taper
        setPropositions(liste ?? []);
        setVisee(-1);
        setEtat(liste == null ? "panne" : liste.length === 0 ? "rien" : "repos");
      });
    }, ATTENTE_MS);
    return () => { window.clearTimeout(minuteur); stop.abort(); };
  }, [texte, choisie]);

  const choisir = (a: Adresse) => { setChoisie(a); setTexte(a.label); setPropositions([]); setEtat("repos"); };
  function valider() {
    const a = choisie ?? propositions[Math.max(0, visee)];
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
    } else if (e.key === "Escape" && ouverte) { e.preventDefault(); setPropositions([]); }
  }

  return (
    <div className="adresse">
      <label className="fld" htmlFor={id}>{t("views.security.address.label")}</label>
      <div className="adresse-ligne">
        <input id={id} type="search" role="combobox" autoComplete="off" value={texte} placeholder={t("views.security.address.placeholder")}
          aria-expanded={ouverte} aria-controls={`${id}-liste`} aria-autocomplete="list" aria-describedby={`${id}-aide`}
          aria-activedescendant={ouverte && visee >= 0 ? `${id}-${visee}` : undefined}
          onChange={(e) => { setTexte(e.target.value); setChoisie(null); }} onKeyDown={clavier} />
        <button type="button" disabled={!choisie && propositions.length === 0} onClick={valider}>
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
      <p className={etat === "panne" ? "msg error" : "muted small"} role="status" style={{ margin: 0 }}>
        {etat === "repos" || etat === "cherche" ? "" : t(`views.security.address.state.${etat}`)}
      </p>
      <p id={`${id}-aide`} className="muted small" style={{ margin: 0 }}>{t("views.security.address.hint")}</p>
    </div>
  );
}
