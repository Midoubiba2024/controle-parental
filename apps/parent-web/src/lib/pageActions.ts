import { useCallback, useRef, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { errorMessage, t } from "../i18n";
import { atMost, oneByOne, type ChosenColumns, type Reads } from "./pageLogic";

/* =============================================================================
   LOT 34 — Suite donnée aux gestes d'une page : réglages affichés tout de suite et
   écrits l'un après l'autre, second appui ignoré pendant l'envoi, échec gardé à
   côté du contrôle jusqu'au prochain essai.
   Un contrôle dont l'envoi est en cours porte `aria-busy`, jamais `disabled` :
   désactivé, il perdrait le focus et le geste suivant serait perdu.
   ============================================================================= */

/** Au-delà, l'envoi est dit « pas confirmé » (le client Supabase attendrait sans fin). */
const ANSWER_MAX_MS = 10_000;
const LATE = Symbol("sans réponse");

export interface Follow {
  /** Envoi en cours pour ce contrôle : valeur de `aria-busy`. */
  busy: (key: string) => true | undefined;
  /** Échec du dernier envoi de ce contrôle, à afficher à côté de lui (ActionError). */
  errorOf: (key: string) => string | null;
}

/** Dernier envoi de chaque contrôle. Clé libre : colonne, identifiant de la ligne… */
function useFollow() {
  const [sent, setSent] = useState<Readonly<Record<string, { n: number; busy: boolean; error: string | null }>>>({});
  const count = useRef(0);
  const begin = useCallback((key: string) => {
    const n = ++count.current;
    setSent((cur) => ({ ...cur, [key]: { n, busy: true, error: null } }));
    return n;
  }, []);
  /** Sans effet si le même contrôle a refait un envoi : le plus récent a le dernier mot. */
  const end = useCallback((key: string, n: number, error: string | null) => {
    setSent((cur) => (cur[key]?.n === n ? { ...cur, [key]: { n, busy: false, error } } : cur));
  }, []);
  const follow: Follow = {
    busy: (key) => sent[key]?.busy || undefined,
    errorOf: (key) => sent[key]?.error ?? null,
  };
  const failed = () => Object.entries(sent).flatMap(([key, { error }]) => (error ? [[key, error] as const] : []));
  return { begin, end, follow, failed };
}

/** Actions d'un appui (« Marquer vue », « Supprimer »…), chacune suivie par sa clé. */
export function useActions() {
  const { begin, end, follow, failed } = useFollow();
  const running = useRef(new Set<string>());
  /**
   * Écrit, puis relit (même après un échec : l'écriture a pu passer en partie). Écriture
   * réussie : « en cours » dure jusqu'à la fin de la relecture, si `reread` rend sa promesse.
   */
  const run = useCallback(async (
    key: string, write: () => Promise<{ error: string | null }>, reread?: () => unknown,
  ) => {
    if (running.current.has(key)) return;
    running.current.add(key);
    const n = begin(key);
    const answer = write().then((r) => r.error, errorMessage);
    const error = await atMost(answer, ANSWER_MAX_MS, LATE);
    const read = Promise.resolve(reread?.());
    if (error === null) await atMost(read, ANSWER_MAX_MS, undefined);
    running.current.delete(key);
    end(key, n, error === LATE ? t("errors.noAnswer") : error);
    if (error === LATE) {
      end(key, n, await answer);   // réponse tardive : elle a le dernier mot
      void reread?.();
    }
  }, [begin, end]);
  /** Échecs dont la ligne n'est plus affichée (`shown` : clés encore à l'écran). */
  const lost = (shown: readonly string[]) => failed().filter(([key]) => !shown.includes(key)).map(([, error]) => error);
  return { run, lost, ...follow };
}

export interface Saving<Row extends object> extends Follow {
  /**
   * Enregistre SEULEMENT ces colonnes. Affiché tout de suite ; un geste fait pendant un
   * enregistrement part après lui ; un refus revient à la valeur du serveur.
   * `field` : liste déroulante ou champ de texte de ce réglage, `shown` : ce qu'il montre
   * une fois enregistré (voir markSaved).
   */
  save: (key: string, patch: Partial<Row>, field?: Field, shown?: string) => void;
}

/** Réglages d'une page enregistrés d'eux-mêmes, avec les lectures (`reads`, `reread`) de cette page. */
export function useSaving<Row extends object>(
  chosen: ChosenColumns<Row>, reads: Reads,
  write: (patch: Partial<Row>) => Promise<{ error: string | null }>, reread: () => Promise<unknown>,
): Saving<Row> {
  const { begin, end, follow } = useFollow();
  const [inTurn] = useState(oneByOne);
  const save = useCallback<Saving<Row>["save"]>((key, patch, field, shown = field?.value) => {
    const choice = chosen.choose(patch);
    const n = begin(key);
    void inTurn(async () => {
      const answer = write(patch).then((r) => r.error, errorMessage);
      const error = await atMost(answer, ANSWER_MAX_MS, LATE);
      if (error === null) {
        chosen.saved(patch, choice, reads.started);
        end(key, n, null);
        if (field && shown !== undefined) markSaved(field, shown);
      } else {
        // Déjà remplacé par un choix plus récent : c'est lui qui dira s'il a échoué.
        const back = chosen.refused(patch, choice);
        end(key, n, !back ? null : error === LATE ? t("errors.noAnswer") : error);
        if (error === LATE) void answer.then((late) => { end(key, n, late); void reread(); });
      }
      void reread();
    });
  }, [chosen, reads, write, reread, begin, end, inTurn]);
  return { save, ...follow };
}

type Field = HTMLInputElement | HTMLSelectElement;

/**
 * Ce champ garde une valeur ENREGISTRÉE : la mise à jour automatique de la console n'a plus
 * à l'attendre (LOT 18). Rien si autre chose y a été saisi entre-temps.
 */
export function markSaved(field: Field, value: string): void {
  if (field.value === value) field.dispatchEvent(new Event("cp:saisie-enregistree", { bubbles: true }));
}

/**
 * Vide un champ dont le texte est ENVOYÉ, puis le signale une fois vide à l'écran : son
 * brouillon, gardé 2 h (LOT 18), reviendrait sinon après un rechargement et repartirait.
 */
export function clearSent(field: Field | null, clear: () => void): void {
  flushSync(clear);
  if (field) markSaved(field, "");
}

/**
 * Après un effacement, la barre reste affichée avec son message même si la liste est vide
 * (`erased`), et rien ne bouge sous le doigt : `page` (à étaler sur la racine de la vue ou
 * sur la carte de la liste) garde de quoi remplir l'écran, `kept` (bloc voisin qui se
 * viderait) garde sa hauteur.
 */
export function useErased(reload: () => unknown) {
  const [erased, setErased] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const kept = useRef<HTMLDivElement>(null);
  // Dès l’appui final : le libellé « … », plus court, raccourcit déjà la barre.
  const onClickCapture = useCallback((e: MouseEvent) => {
    if ((e.target as Element).closest(".erase-bar .btn-danger.solid")) holdPage(ref.current);
  }, []);
  const onErased = useCallback(() => {
    // Hauteur exacte : arrondie au pixel du dessus (offsetHeight), elle déplaçait déjà la suite de la page.
    if (kept.current) kept.current.style.minHeight = `${kept.current.getBoundingClientRect().height}px`;
    holdPage(ref.current);
    setErased(true);
    void reload();
  }, [reload]);
  return { erased, onErased, page: { ref, onClickCapture }, kept };
}

/** La page ne devient pas plus courte que l'écran affiché : le navigateur ne la fait pas remonter. */
export function holdPage(page: HTMLElement | null): void {
  if (!page) return;
  const { top, height } = page.getBoundingClientRect();
  page.style.alignContent = "start";      // grille : la place gardée reste en bas
  page.style.minHeight = `${Math.min(height, window.innerHeight - top)}px`;
}
