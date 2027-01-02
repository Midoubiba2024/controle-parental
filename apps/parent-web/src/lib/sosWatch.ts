import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import type { SosEvent } from "./types";

/* =============================================================================
   LOT 14 — Veille des SOS OUVERTS, pour toutes les familles du parent (la RLS
   borne la lecture). Alimente le bandeau affiché sur toutes les pages, le son
   et le titre de l'onglet. Realtime + relecture toutes les 20 s (repli).
   ============================================================================= */

/** SOS ouvert, avec le prénom de l'enfant (y compris d'une autre famille du parent). */
export type OpenSos = SosEvent & { children?: { display_name: string } | null };

export interface SosWatch {
  open: OpenSos[];
  /** « error » : la dernière lecture a échoué ; on ne sait pas s'il y a un SOS. */
  read: "loading" | "ok" | "error";
  reload: () => void;
}

export function useOpenSos(): SosWatch {
  const [open, setOpen] = useState<OpenSos[]>([]);
  const [read, setRead] = useState<SosWatch["read"]>("loading");
  const [token, setToken] = useState(0);
  const reload = useCallback(() => setToken((v) => v + 1), []);

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data, error } = await supabase.from("sos_events").select("*, children(display_name)")
        .in("status", ["active", "acked"]).order("started_at", { ascending: false }).limit(20);
      if (!active) return;
      setRead(error ? "error" : "ok");
      // Même contenu : même liste, la console n'est pas redessinée toutes les 20 s.
      const rows = (data ?? []) as OpenSos[];
      if (!error) setOpen((cur) => (JSON.stringify(cur) === JSON.stringify(rows) ? cur : rows));
    })();
    return () => { active = false; };
  }, [token]);

  useEffect(() => {
    const channel = supabase
      .channel("sos-watch")
      .on("postgres_changes", { event: "*", schema: "public", table: "sos_events" }, reload)
      .subscribe();
    const id = window.setInterval(reload, 20_000);
    const wake = () => { if (document.visibilityState === "visible") reload(); };
    document.addEventListener("visibilitychange", wake);
    return () => {
      void supabase.removeChannel(channel);
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [reload]);

  return { open, read, reload };
}

/** Un parent a le SOS sous les yeux (bandeau affiché dans un onglet visible). */
export async function markSosSeen(sosId: string): Promise<void> {
  await supabase.rpc("sos_mark_seen", { p_sos: sosId });
}

/**
 * Durée pendant laquelle l'application de l'enfant suit l'état de SON SOS
 * (« Aide en route » l'atteint) = SosDelivery.FOLLOW_MAX_MS (2 h, app Android).
 * Au-delà, le téléphone ne le suit plus : la console conseille d'appeler.
 * L'app mesure l'âge avec l'heure du serveur, la console avec la sienne : à
 * quelques minutes près autour du seuil.
 */
export const SOS_FOLLOW_MAX_MS = 2 * 60 * 60_000;

/** Le téléphone de l'enfant ne suit plus ce SOS (plus de SOS_FOLLOW_MAX_MS). */
export function sosNoLongerFollowed(startedAt: string, now = Date.now()): boolean {
  return now - new Date(startedAt).getTime() > SOS_FOLLOW_MAX_MS;
}

/* ------------------------------ Signal sonore ------------------------------ */
// Deux notes brèves répétées, synthétisées (aucun fichier son). Les navigateurs
// bloquent le son tant que la page n'a reçu aucun geste — et `resume()` reste
// alors EN ATTENTE sans jamais échouer : on ne l'attend donc jamais. L'état réel
// (`ctx.state`) dit si le son joue ; sinon l'interface l'affiche et le premier
// geste sur la page débloque le son (ce déblocage ne vaut pas « vu » : SosAlarm).

type AudioCtor = typeof AudioContext;

export function useSosSound(playing: boolean): { blocked: boolean; unlock: () => void } {
  const ctxRef = useRef<AudioContext | null>(null);
  const [blocked, setBlocked] = useState(false);

  const context = useCallback((): AudioContext | null => {
    if (ctxRef.current) return ctxRef.current;
    const Ctor: AudioCtor | undefined = window.AudioContext
      ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
    if (!Ctor) return null;
    try { ctxRef.current = new Ctor(); } catch { return null; }
    return ctxRef.current;
  }, []);

  const beep = useCallback(() => {
    const ctx = ctxRef.current;
    if (!ctx || ctx.state !== "running") return;
    const now = ctx.currentTime;
    [0, 0.28].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = i === 0 ? 880 : 660;
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.25, now + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.22);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.25);
    });
  }, []);

  const unlock = useCallback(() => {
    const ctx = context();
    if (!ctx) { setBlocked(true); return; }
    if (ctx.state !== "running") void ctx.resume().catch(() => undefined);   // jamais attendu
  }, [context]);

  useEffect(() => {
    if (!playing) { setBlocked(false); return; }
    const ctx = context();
    if (!ctx) { setBlocked(true); return; }
    const sync = () => setBlocked(ctx.state !== "running");
    ctx.addEventListener("statechange", sync);
    if (ctx.state !== "running") void ctx.resume().catch(() => undefined);
    // Le navigateur ne signale pas toujours le refus : on constate l'état peu après.
    const check = window.setTimeout(sync, 300);
    sync();
    // Tant que l'alarme sonne, le premier geste sur la page débloque le son. Au
    // toucher, l'activation n'a lieu qu'à la FIN du geste (pointerup / touchend /
    // click, spécification HTML et WebKit) : on les écoute tous.
    const GESTURES = ["pointerdown", "pointerup", "touchend", "click", "keydown"] as const;
    const onGesture = () => { if (ctx.state !== "running") void ctx.resume().catch(() => undefined); };
    GESTURES.forEach((g) => document.addEventListener(g, onGesture, true));
    beep();
    const timer = window.setInterval(beep, 2500);
    return () => {
      ctx.removeEventListener("statechange", sync);
      window.clearTimeout(check);
      window.clearInterval(timer);
      GESTURES.forEach((g) => document.removeEventListener(g, onGesture, true));
    };
  }, [playing, context, beep]);

  // Fermeture du contexte audio au démontage.
  useEffect(() => () => { void ctxRef.current?.close().catch(() => undefined); ctxRef.current = null; }, []);

  return { blocked, unlock };
}

/** Titre de l'onglet remplacé tant qu'un SOS est ouvert, puis restauré. */
export function useSosTabTitle(title: string | null): void {
  useEffect(() => {
    if (!title) return;
    const previous = document.title;
    document.title = title;
    // Alternance : attire l'œil dans une barre d'onglets.
    let flip = false;
    const id = window.setInterval(() => { flip = !flip; document.title = flip ? previous : title; }, 1500);
    return () => { window.clearInterval(id); document.title = previous; };
  }, [title]);
}
