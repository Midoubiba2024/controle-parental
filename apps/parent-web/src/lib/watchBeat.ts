// LOT 30 — Battement de la console ouverte (parent_watch_beat, 0093).
//
// Tant que la page est VISIBLE, la console dit au serveur toutes les 30 s qu'un parent
// regarde l'enfant choisi dans l'en-tête, quelle que soit la page. Le téléphone, qui relit
// ce signal toutes les 15 s, envoie alors son relevé environ chaque minute. Console fermée,
// cachée ou plantée : plus de battement, et il revient seul à la fréquence choisie (validité
// de 90 s fixée par le serveur). Après 10 minutes sans geste du parent, le battement
// s'arrête aussi ; il reprend au premier geste.
//
// Chaque réponse porte le dernier relevé de chaque téléphone : dès qu'il est plus récent que
// les données affichées, la console les relit (relecture légère, lib/observation.ts). Si la
// dernière lecture complète a échoué, elle est refaite au battement suivant.
//
// Serveur sans la fonction (migration pas encore appliquée) ou réponse vide : le battement
// s'arrête en silence jusqu'au prochain chargement de la page, et rien ne change à l'écran.
// Toute autre erreur (réseau) : nouvel essai au battement suivant, en silence aussi.
import { useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import type { ObservationData } from "./observation";
import {
  afterBeat, BEAT_MS, DIRECT_IDLE_MS, DIRECT_OFF, DIRECT_PAUSED, expireDirect, hasNewReport, parseBeat, type DirectState,
} from "./reports";

/** Sans réponse au bout de ce temps (Wi-Fi sans Internet), l'appel est abandonné ; le suivant est fait à son heure. */
const BEAT_TIMEOUT_MS = 15_000;
/** « click » : seul évènement reçu de certains lecteurs d'écran. */
const GESTURES = ["pointerdown", "pointermove", "keydown", "wheel", "click"] as const;

/**
 * [fast] : page « Règles d'accès » affichée, les commandes sont relevées plus vite. Un
 * battement part tout de suite à l'ouverture, au changement d'enfant ou de [fast], et au
 * retour au premier plan.
 */
export function useWatchBeat(
  childId: string | null, fast: boolean, obs: Pick<ObservationData, "reportReadAt" | "reloadReport">,
): DirectState {
  const [shown, setShown] = useState<{ childId: string | null; direct: DirectState }>({ childId: null, direct: DIRECT_OFF });
  const unavailable = useRef(false);
  const obsRef = useRef(obs);
  obsRef.current = obs;

  useEffect(() => {
    if (!childId || unavailable.current) return;
    let active = true;
    let paused = false;
    let timer = 0;
    let sent = 0;
    let answered = 0;
    let lastGesture = Date.now();
    const update = (next: (d: DirectState) => DirectState) =>
      setShown((s) => ({ childId, direct: next(s.childId === childId ? s.direct : DIRECT_OFF) }));

    const beat = async () => {
      window.clearTimeout(timer);
      // Page cachée : la suite reprend au retour au premier plan.
      if (!active || unavailable.current || document.visibilityState !== "visible") return;
      paused = Date.now() - lastGesture >= DIRECT_IDLE_MS;
      if (paused) { update(() => DIRECT_PAUSED); return; }
      timer = window.setTimeout(beat, BEAT_MS);
      // Dernière réponse trop vieille (erreurs, ou aucune réponse du tout) : plus rien n'est affirmé.
      update((d) => expireDirect(d, Date.now()));
      const n = ++sent;
      const call = new AbortController();
      const limit = window.setTimeout(() => call.abort(), BEAT_TIMEOUT_MS);
      const { data, error } = await supabase.rpc("parent_watch_beat", { p_child: childId, p_fast: fast }).abortSignal(call.signal);
      window.clearTimeout(limit);
      // Autre enfant, pause, ou réponse plus récente déjà reçue : celle-ci ne compte plus.
      if (!active || paused || n < answered) return;
      answered = n;
      const receivedAt = Date.now();
      const reply = error ? null : parseBeat(data);
      if (reply) {
        update((d) => afterBeat(d, reply, receivedAt));
        const { reportReadAt, reloadReport } = obsRef.current;
        if (hasNewReport(reply, reportReadAt, receivedAt)) void reloadReport();
        return;
      }
      if (!error || error.code === "PGRST202" || error.code === "42883") {
        unavailable.current = true;
        window.clearTimeout(timer);
        update(() => DIRECT_OFF);
      }
    };

    const wake = () => {
      if (document.visibilityState !== "visible") return;
      lastGesture = Date.now();
      void beat();
    };
    // pageshow : page restaurée du cache du navigateur (iPhone), sans visibilitychange.
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) wake(); };
    const onGesture = (e: Event) => {
      // La page qui bouge sous une souris immobile n'est pas un geste du parent.
      if (e.type === "pointermove" && !(e as PointerEvent).movementX && !(e as PointerEvent).movementY) return;
      lastGesture = Date.now();
      if (paused) void beat();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("pageshow", onPageShow);
    for (const g of GESTURES) window.addEventListener(g, onGesture, { capture: true, passive: true });
    void beat();
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("pageshow", onPageShow);
      for (const g of GESTURES) window.removeEventListener(g, onGesture, { capture: true });
    };
  }, [childId, fast]);

  return shown.childId === childId ? shown.direct : DIRECT_OFF;
}
