import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import type { SosEvent } from "./types";

/* =============================================================================
   LOT 14 — Veille des SOS OUVERTS, pour toutes les familles du parent (la RLS
   borne la lecture). Alimente le bandeau affiché sur toutes les pages, le son
   et le titre de l'onglet. Realtime + relecture toutes les 20 s (repli).
   ============================================================================= */

export function useOpenSos(): { open: SosEvent[]; reload: () => void } {
  const [open, setOpen] = useState<SosEvent[]>([]);
  const [token, setToken] = useState(0);
  const reload = useCallback(() => setToken((v) => v + 1), []);

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data, error } = await supabase.from("sos_events").select("*")
        .in("status", ["active", "acked"]).order("started_at", { ascending: false }).limit(20);
      if (active && !error) setOpen((data ?? []) as SosEvent[]);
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

  return { open, reload };
}

/** Un parent a le SOS sous les yeux (bandeau affiché dans un onglet visible). */
export async function markSosSeen(sosId: string): Promise<void> {
  await supabase.rpc("sos_mark_seen", { p_sos: sosId });
}

/* ------------------------------ Signal sonore ------------------------------ */
// Deux notes brèves répétées, synthétisées (aucun fichier son). Les navigateurs
// bloquent le son tant que la page n'a reçu aucun geste : `blocked` le signale,
// et l'interface propose alors un bouton — jamais de promesse de son non tenue.

type AudioCtor = typeof AudioContext;

export function useSosSound(playing: boolean): { blocked: boolean; unlock: () => void } {
  const ctxRef = useRef<AudioContext | null>(null);
  const [blocked, setBlocked] = useState(false);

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

  const ensure = useCallback(async (): Promise<boolean> => {
    const Ctor: AudioCtor | undefined = window.AudioContext
      ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
    if (!Ctor) return false;
    ctxRef.current ??= new Ctor();
    const ctx = ctxRef.current;
    if (ctx.state === "suspended") await ctx.resume().catch(() => undefined);
    return ctx.state === "running";
  }, []);

  useEffect(() => {
    if (!playing) { setBlocked(false); return; }
    let timer: number | undefined;
    let stopped = false;
    void ensure().then((ok) => {
      if (stopped) return;
      setBlocked(!ok);
      if (!ok) return;
      beep();
      timer = window.setInterval(beep, 2500);
    });
    return () => { stopped = true; if (timer !== undefined) window.clearInterval(timer); };
  }, [playing, ensure, beep, blocked]);

  // Fermeture du contexte audio au démontage.
  useEffect(() => () => { void ctxRef.current?.close().catch(() => undefined); ctxRef.current = null; }, []);

  const unlock = useCallback(() => {
    void ensure().then((ok) => setBlocked(!ok));
  }, [ensure]);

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
