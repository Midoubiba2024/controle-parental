// LOT 30 — Battement de l'application parent ouverte (parent_watch_beat, 0093).
//
// Tant que la page est VISIBLE, l'application dit au serveur toutes les 30 s qu'un parent
// regarde l'enfant choisi dans l'en-tête, quelle que soit la page. Le téléphone, qui relit
// ce signal toutes les 15 s, envoie alors son relevé environ chaque minute. Application fermée,
// cachée ou plantée : plus de battement, et il revient seul à la fréquence choisie (validité
// de 90 s fixée par le serveur). Après 10 minutes sans geste du parent, le battement
// s'arrête aussi ; il reprend au premier geste.
//
// Observation n° 2 du 27/12/2026 — le battement demande aussi la relève RAPIDE des commandes
// (3 s au lieu de 15) sur toutes les pages, tant que le parent est actif : un geste il y a moins
// de 2 minutes (sur « Règles d'accès » : comme avant, tant que le direct n'est pas en pause). Un
// geste après ce délai, ou un envoi vers le téléphone (lib/sendSignal.ts), fait partir un
// battement tout de suite. Ce qui part et quand est décidé par nextBeat (lib/reports.ts).
// Rien d'autre ne change : même fonction du serveur, mêmes deux champs, aucune donnée de plus.
//
// Chaque réponse porte le dernier relevé de chaque téléphone : dès qu'il est plus récent que
// les données affichées, l'application les relit (relecture légère, lib/observation.ts). Si la
// dernière lecture complète a échoué, elle est refaite au battement suivant.
//
// Serveur sans la fonction (migration pas encore appliquée) ou réponse vide : le battement
// s'arrête en silence jusqu'au prochain chargement de la page, et rien ne change à l'écran.
// Toute autre erreur (réseau) : nouvel essai au battement suivant, en silence aussi.
import { useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import type { ObservationData } from "./observation";
import {
  afterBeat, BEAT_MS, DIRECT_OFF, DIRECT_PAUSED, expireDirect, hasNewReport, newBeatMemo, nextBeat, parseBeat,
  type BeatWhy, type DirectState,
} from "./reports";
import { onSend } from "./sendSignal";

/** Sans réponse au bout de ce temps (Wi-Fi sans Internet), l'appel est abandonné ; le suivant est fait à son heure. */
const BEAT_TIMEOUT_MS = 15_000;
/** « click » : seul évènement reçu de certains lecteurs d'écran. */
const GESTURES = ["pointerdown", "pointermove", "keydown", "wheel", "click"] as const;

/**
 * [rulesPage] : page « Règles d'accès » affichée. Un battement part tout de suite à l'ouverture,
 * au changement d'enfant et au retour au premier plan ; et, si la relève rapide n'était plus
 * demandée, au premier geste, à l'entrée dans « Règles d'accès » et à chaque envoi.
 */
export function useWatchBeat(
  childId: string | null, rulesPage: boolean, obs: Pick<ObservationData, "reportReadAt" | "reloadReport">,
): DirectState {
  const [shown, setShown] = useState<{ childId: string | null; direct: DirectState }>({ childId: null, direct: DIRECT_OFF });
  const unavailable = useRef(false);
  const obsRef = useRef(obs);
  obsRef.current = obs;
  const rulesRef = useRef(rulesPage);
  rulesRef.current = rulesPage;
  /** Battement de l'enfant affiché, pour ce qui arrive hors de l'effet (entrée dans « Règles d'accès »). */
  const beatRef = useRef<((why: BeatWhy) => void) | null>(null);

  useEffect(() => {
    if (!childId || unavailable.current) return;
    let active = true;
    let timer = 0;
    let sent = 0;
    let answered = 0;
    const memo = newBeatMemo(Date.now());
    const update = (next: (d: DirectState) => DirectState) =>
      setShown((s) => ({ childId, direct: next(s.childId === childId ? s.direct : DIRECT_OFF) }));

    const beat = async (why: BeatWhy) => {
      // Page cachée : la suite reprend au retour au premier plan.
      if (!active || unavailable.current || document.visibilityState !== "visible") {
        window.clearTimeout(timer);
        return;
      }
      const now = Date.now();
      const plan = nextBeat(memo, why, now, rulesRef.current);
      // Geste ou envoi qui ne change rien pour le téléphone : le battement suivant part à son heure.
      if (plan == null) return;
      window.clearTimeout(timer);
      if (plan === "pause") { update(() => DIRECT_PAUSED); return; }
      timer = window.setTimeout(() => { void beat("timer"); }, BEAT_MS);
      // Dernière réponse trop vieille (erreurs, ou aucune réponse du tout) : plus rien n'est affirmé.
      update((d) => expireDirect(d, now));
      const n = ++sent;
      const call = new AbortController();
      const limit = window.setTimeout(() => call.abort(), BEAT_TIMEOUT_MS);
      const { data, error } = await supabase.rpc("parent_watch_beat", { p_child: childId, p_fast: plan.fast }).abortSignal(call.signal);
      window.clearTimeout(limit);
      // Autre enfant, pause, ou réponse plus récente déjà reçue : celle-ci ne compte plus.
      if (!active || memo.paused || n < answered) return;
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

    const wake = () => { void beat("wake"); };
    // pageshow : page restaurée du cache du navigateur (iPhone), sans visibilitychange.
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) wake(); };
    const onGesture = (e: Event) => {
      // La page qui bouge sous une souris immobile n'est pas un geste du parent.
      if (e.type === "pointermove" && !(e as PointerEvent).movementX && !(e as PointerEvent).movementY) return;
      void beat("gesture");
    };
    const stopListening = onSend(() => { void beat("send"); });
    beatRef.current = (why) => { void beat(why); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("pageshow", onPageShow);
    for (const g of GESTURES) window.addEventListener(g, onGesture, { capture: true, passive: true });
    wake();
    return () => {
      active = false;
      beatRef.current = null;
      stopListening();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("pageshow", onPageShow);
      for (const g of GESTURES) window.removeEventListener(g, onGesture, { capture: true });
    };
  }, [childId]);

  // Entrée dans « Règles d'accès » sans geste (lien d'une alerte) : la relève rapide y est due.
  useEffect(() => { if (rulesPage) beatRef.current?.("gesture"); }, [rulesPage]);

  return shown.childId === childId ? shown.direct : DIRECT_OFF;
}
