// LOT 29 — Enregistrement des réglages de la page « Règles d'accès ».
//
//   * les écritures partent UNE À LA FOIS, dans l'ordre des gestes : le dernier geste
//     est toujours celui qui reste ;
//   * chaque écriture est suivie d'une relecture, même après un échec : l'écran montre
//     ce que le serveur a vraiment ;
//   * un message d'échec s'affiche à l'endroit touché, jamais en tête de page ;
//   * pendant l'enregistrement d'un bouton, d'une case ou d'une liste (relecture comprise),
//     les autres boutons et listes attendent. Quitter un CHAMP ne désactive rien : sinon le
//     bouton touché juste après serait désactivé sous le doigt, et l'appui perdu.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorMessage, useI18n } from "../../i18n";
import { afterRead, afterWrite, forgetField, hasFailed, notesAt, type CardNote, type Gesture } from "../../lib/settingsForm";

/** Résultat d'une écriture. `gone` : le réglage n'existe plus sur le serveur (changé ailleurs). */
export interface WriteResult { error: string | null; gone?: boolean }

/** saved = enregistré et relu ; unread = enregistré, page pas relue ; failed / gone = rien d'enregistré. */
export type SaveOutcome = "saved" | "unread" | "failed" | "gone";

export interface SaveOptions {
  /** Endroit où s'affiche un message : « carte:endroit ». */
  spot: string;
  /** Réglage touché ; par défaut, `spot`. */
  control?: string;
  /** Champ de saisie : en cas d'échec, il garde le texte tapé. */
  field?: boolean;
  /** Sortie d'un champ : ne fait attendre aucun bouton ni aucune liste. */
  quiet?: boolean;
  /** Ce geste remplace les autres réglages de la carte (préréglage) : ses champs suivent le serveur. */
  resets?: boolean;
}

/** Messages des cartes, avec le compteur commun aux gestes et aux messages (lib/settingsForm). */
export function useCardNotes() {
  const [notes, setNotes] = useState<readonly CardNote[]>([]);
  const clock = useRef(0);
  const begin = useCallback((spot: string, control: string, field = false): Gesture =>
    ({ spot, control, field, start: ++clock.current }), []);
  const written = useCallback((gesture: Gesture, error: string | null, resets = false) => {
    const shown = ++clock.current;
    setNotes((list) => afterWrite(list, gesture, error, shown, resets));
  }, []);
  const read = useCallback((gesture: Gesture, error: string | null) => {
    const shown = ++clock.current;
    setNotes((list) => afterRead(list, gesture, error, shown));
  }, []);
  const forget = useCallback((control: string) => {
    setNotes((list) => (hasFailed(list, control) ? forgetField(list, control) : list));
  }, []);
  /** Phrases à afficher à un endroit. */
  const messagesAt = useCallback((spot: string) => notesAt(notes, spot), [notes]);
  /** Le dernier enregistrement de ce réglage a échoué. */
  const failed = useCallback((control: string) => hasFailed(notes, control), [notes]);
  return { begin, written, read, forget, messagesAt, failed };
}

/**
 * Un bouton désactivé perd le focus : il lui est rendu quand il redevient actif, si rien
 * d'autre ne l'a pris (clavier, lecteur d'écran), sans faire défiler la page. Rend la
 * fonction à appeler au moment de l'appui.
 */
export function useFocusBack(busy: boolean): () => void {
  const pressed = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (busy) return;
    const button = pressed.current;
    pressed.current = null;
    if (button?.isConnected && document.activeElement === document.body) button.focus({ preventScroll: true });
  }, [busy]);
  return useCallback(() => {
    if (document.activeElement instanceof HTMLButtonElement) pressed.current = document.activeElement;
  }, []);
}

export interface SettingsWriter {
  /** Un bouton, une case ou une liste est en cours d'enregistrement (relecture comprise). */
  busy: boolean;
  /** Une liste attend-elle ? Pas celle qu'on vient de toucher : la désactiver lui ferait perdre le focus. */
  blocked: (control: string) => boolean;
  /** Phrases à afficher à un endroit. */
  messagesAt: (spot: string) => string[];
  /** Le dernier enregistrement de ce réglage a échoué. */
  failed: (control: string) => boolean;
  /** Le champ montre de nouveau la valeur enregistrée : son message s'en va. */
  forget: (control: string) => void;
  /** Le champ montre un texte que la page n'a pas enregistré : `message` le dit, comme après un refus. */
  unsaved: (spot: string, control: string, message: string) => void;
  /** Change quand les champs d'une carte doivent revenir aux valeurs du serveur. */
  round: (card: string) => number;
  /** Nombre de relectures réussies. */
  reads: number;
  save: (options: SaveOptions, write: () => Promise<WriteResult>) => Promise<SaveOutcome>;
}

export function useSettingsWriter(reload: () => Promise<string | null>): SettingsWriter {
  const { t } = useI18n();
  const { begin, written, read, forget, messagesAt, failed } = useCardNotes();
  const unsaved = useCallback((spot: string, control: string, message: string) =>
    written(begin(spot, control, true), message), [begin, written]);
  const [running, setRunning] = useState<readonly { id: number; control: string }[]>([]);
  const [rounds, setRounds] = useState<Readonly<Record<string, number>>>({});
  const [reads, setReads] = useState(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const busy = running.length > 0;
  const rememberFocus = useFocusBack(busy);

  const save = useCallback(async (options: SaveOptions, write: () => Promise<WriteResult>): Promise<SaveOutcome> => {
    const { spot, control = options.spot, field = false, quiet = false, resets = false } = options;
    const gesture = begin(spot, control, field);
    if (!quiet) {
      rememberFocus();
      setRunning((list) => [...list, { id: gesture.start, control }]);
    }
    const writing = queue.current.then(write).catch((e: unknown): WriteResult => ({ error: errorMessage(e) }));
    queue.current = writing;
    const { error, gone } = await writing;
    // Réglage disparu : son champ va disparaître aussi, le message ne dépend pas de lui.
    written(gone ? { ...gesture, field: false } : gesture, error, resets);

    const unread = await reload();
    read(gesture, unread == null ? null : t("views.rules.savedNotReread", { error: unread }));
    if (unread == null) setReads((n) => n + 1);
    if (resets && error == null) {
      const card = spot.split(":")[0];
      setRounds((all) => ({ ...all, [card]: (all[card] ?? 0) + 1 }));
    }
    if (!quiet) setRunning((list) => list.filter((g) => g.id !== gesture.start));
    if (error != null) return gone ? "gone" : "failed";
    return unread == null ? "saved" : "unread";
  }, [begin, written, read, reload, rememberFocus, t]);

  return useMemo(() => ({
    busy,
    blocked: (control) => busy && !running.some((g) => g.control === control),
    messagesAt,
    failed,
    forget,
    unsaved,
    round: (card) => rounds[card] ?? 0,
    reads,
    save,
  }), [busy, running, messagesAt, failed, forget, unsaved, rounds, reads, save]);
}

/**
 * Valeur affichée d'une case ou d'une liste : le geste du parent aussitôt (le dernier
 * gagne), puis ce que dit le serveur. Un enregistrement refusé fait donc revenir l'ancienne
 * valeur ; un enregistrement pas encore relu garde la nouvelle.
 */
export function usePendingValue<T>(
  saved: T, reads: number, save: (value: T) => Promise<SaveOutcome>,
): [T, (value: T) => void] {
  // readsAt : nombre de relectures au moment où la page n'a pas pu être relue.
  const [pending, setPending] = useState<{ value: T; readsAt: number | null } | null>(null);
  const turn = useRef(0);
  const readsRef = useRef(reads);
  readsRef.current = reads;
  const change = (value: T) => {
    const mine = ++turn.current;
    setPending({ value, readsAt: null });
    void save(value).then((outcome) => {
      if (mine !== turn.current) return;      // un geste plus récent décide
      setPending(outcome === "unread" ? { value, readsAt: readsRef.current } : null);
    });
  };
  const current = pending != null && (pending.readsAt == null || pending.readsAt === reads);
  return [current ? pending.value : saved, change];
}
