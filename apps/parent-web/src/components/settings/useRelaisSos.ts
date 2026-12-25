import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { loadRelayOverview, type ParentPhone, type RelayOverview } from "../../lib/sosRelay";
import { accepter, CALQUE_VIDE, poser, refuser, relu, type Calque, type Champ, type Valeur } from "./choixNumero";

/**
 * Message après une action du relais SOS. `numero` : il s'affiche dans la carte de
 * CE numéro ; sans numéro (ou s'il n'est plus dans la liste), sous le formulaire d'ajout.
 */
export interface Avis { tone: "ok" | "error"; text: string; numero?: string }

/**
 * LOT 32 — données du relais SOS de Réglages : ce que dit le serveur (`o`), les choix
 * en cours posés par-dessus (`calque`, cf. choixNumero.ts) et le message affiché.
 *
 * Deux règles évitent qu'un choix « saute » à l'écran :
 *   - une relecture commencée AVANT un geste plus récent est ignorée (`refreshSeq`,
 *     comme dans NotificationSettings) ;
 *   - les envois d'un même numéro partent l'un APRÈS l'autre : deux appuis rapides ne
 *     peuvent pas arriver au serveur dans le désordre.
 */
export function useRelaisSos(tour: number) {
  const { t } = useI18n();
  const [o, setO] = useState<RelayOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [avis, setAvis] = useState<Avis | null>(null);
  const [calque, setCalque] = useState<Calque>(CALQUE_VIDE);
  const refreshSeq = useRef(0);
  const gestes = useRef(0);
  const dernierGeste = useRef(new Map<string, number>());   // par numéro et par champ
  const files = useRef(new Map<string, Promise<void>>());

  const refresh = useCallback(async () => {
    const seq = ++refreshSeq.current;
    const r = await loadRelayOverview();
    if (seq !== refreshSeq.current) return;
    if (r.error !== null) { setLoadError(r.error); return; }
    if (r.data.error) { setLoadError(t("views.settings.sosRelay.forbidden")); return; }
    setLoadError(null);
    setO(r.data);
    setCalque(relu);
  }, [t]);
  useEffect(() => { void refresh(); }, [refresh, tour]);

  /**
   * Un choix du parent sur un numéro : affiché tout de suite, puis envoyé. `envoyer`
   * rend null si le serveur a accepté, sinon le message d'erreur à afficher.
   */
  const choisir = useCallback((p: ParentPhone, champ: Champ, valeur: Valeur, envoyer: () => Promise<string | null>) => {
    const geste = ++gestes.current;
    const cle = `${p.id}/${champ}`;
    dernierGeste.current.set(cle, geste);
    refreshSeq.current += 1;
    setAvis(null);
    setCalque((c) => poser(c, p.id, champ, valeur, geste));
    const suite = (files.current.get(p.id) ?? Promise.resolve()).then(async () => {
      const erreur = await envoyer().catch(() => t("views.settings.sosRelay.saveFailed"));
      if (erreur === null) {
        setCalque((c) => accepter(c, p.id, champ, valeur, geste));
      } else {
        setCalque((c) => refuser(c, p.id, champ, geste));
        // Déjà remplacé par un choix plus récent : c'est la réponse à celui-là qui compte.
        if (dernierGeste.current.get(cle) === geste) setAvis({ tone: "error", text: erreur, numero: p.id });
      }
      void refresh();
    });
    files.current.set(p.id, suite);
  }, [refresh, t]);

  return { o, loadError, avis, setAvis, calque, choisir, refresh };
}
