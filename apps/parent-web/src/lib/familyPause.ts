/* « À table ! » : une pause pour tous les appareils de la famille (0101). */
import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "../i18n";
import { lastCommandOf, pauseView, type PauseView } from "./commands";
import { useOnReturn } from "./onReturn";
import { noteSend } from "./sendSignal";
import { supabase } from "./supabase";
import type { Command, Device } from "./types";

export const FAMILY_PAUSE_MINUTES = [15, 30, 45, 60, 90] as const;
export const FAMILY_PAUSE_DEFAULT = 30;
export const FAMILY_MESSAGE_MAX = 120;
const FAST_MS = 2_000;
const SLOW_MS = 60_000;

export interface FamilyDevice { id: string; childId: string; name: string; pause: PauseView; waiting: boolean; late: boolean }

type DeviceRow = Pick<Device, "id" | "child_id" | "label" | "model" | "platform">;

/** État de chaque appareil actif, d'après ses comptes rendus de commandes (`now` : heure du serveur). */
export function familyDevices(devices: readonly DeviceRow[], commands: readonly Command[], now: number, readAt: number): FamilyDevice[] {
  return devices.map((d) => {
    const last = lastCommandOf(commands, d.id, ["pause", "resume"], now, readAt);
    return {
      id: d.id, childId: d.child_id, name: d.label ?? d.model ?? d.platform,
      pause: pauseView(commands, d.id, now), waiting: last?.waiting ?? false, late: last?.overdue ?? false,
    };
  });
}

/** Un seul bouton : « À table ! », ou « Fin de la pause » dès qu'un appareil est en pause. */
export const familyAction = (all: readonly FamilyDevice[]): "pause" | "resume" =>
  all.some((d) => d.pause.state === "paused") ? "resume" : "pause";

interface Read { devices: DeviceRow[]; commands: Command[]; at: number }

export function useFamilyPause(familyId: string, offset: number) {
  const [read, setRead] = useState<Read | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    // Une pause dure 24 h au plus : au-delà, plus rien ne dit qu'un appareil y est encore.
    const since = new Date(Date.now() + offset - 26 * 3_600_000).toISOString();
    const [d, c] = await Promise.all([
      supabase.from("devices").select("id,child_id,label,model,platform").eq("family_id", familyId).is("revoked_at", null).order("enrolled_at"),
      supabase.from("commands").select("*").eq("family_id", familyId).in("type", ["pause", "resume", "lock_now"])
        .gte("created_at", since).order("created_at", { ascending: false }).limit(200),
    ]);
    // Lecture en échec : le dernier état connu reste affiché, relu au prochain passage.
    if (!d.error && !c.error) setRead({ devices: (d.data ?? []) as DeviceRow[], commands: (c.data ?? []) as Command[], at: Date.now() });
  }, [familyId, offset]);

  const devices = read ? familyDevices(read.devices, read.commands, Date.now() + offset, read.at + offset) : null;
  const waiting = devices?.some((d) => d.waiting) ?? false;

  useEffect(() => { void load(); }, [load]);
  // Rien en cours : aucune relecture périodique (la page relit déjà les appareils de l'enfant affiché).
  const watched = devices?.some((d) => d.late || d.pause.state === "paused") ?? false;
  const every = waiting ? FAST_MS : watched ? SLOW_MS : null;
  useEffect(() => {
    if (every == null) return;
    const id = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, every);
    return () => window.clearInterval(id);
  }, [load, every]);
  useOnReturn(() => { void load(); });

  const send = useCallback(async (rpc: "family_pause" | "family_resume", args: Record<string, unknown>) => {
    setSending(true);
    setError(null);
    // Le battement ne sert que le téléphone de l'enfant affiché (lib/watchBeat.ts) : les autres
    // téléphones de la famille prennent la pause à leur relève habituelle, 15 s au plus.
    noteSend();
    const { error: refused } = await Promise.resolve(supabase.rpc(rpc, { p_family: familyId, ...args }))
      .catch((e: unknown) => ({ error: e }));
    if (refused) setError(errorMessage(refused));
    await load();
    setSending(false);
    return !refused;
  }, [familyId, load]);

  return {
    devices, waiting, sending, error,
    pause: (minutes: number, message: string) => send("family_pause", { p_minutes: minutes, p_message: message.trim() || null }),
    resume: () => send("family_resume", {}),
  };
}
