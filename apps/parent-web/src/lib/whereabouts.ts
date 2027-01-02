// n° 29 — « Qui est où » : la dernière position DÉJÀ reçue de chaque enfant. Des lectures seulement :
// aucune demande de position n'est envoyée au téléphone.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { latestStatusPerDevice, locateAvailability } from "./commands";
import { completeStatus, statusRowsOf } from "./familyState";
import type { Child, Device, DeviceStatus, LocationFix, LocationSettings } from "./types";

const MAX_ROWS = 1000;
const REFRESH_MS = 60_000;
/** En dessous, une position n'est jamais dite « ancienne ». */
const OLD_MIN_MS = 30 * 60_000;

export type NoPoint = "noDevice" | "sharingOff" | "noPermission" | "paused" | "noFix";

export type Whereabout = { child: Child } & (
  | { why: NoPoint }
  | { why: null; fix: LocationFix; old: boolean; battery: number | null }
);

interface Read {
  key: string;
  settings: LocationSettings[];
  devices: Device[];
  status: DeviceStatus[];
  fixes: LocationFix[];
  readAt: number;
}

async function readAll(ids: string[]): Promise<Omit<Read, "key"> | null> {
  const readAt = Date.now();
  const [se, dv, st] = await Promise.all([
    supabase.from("location_settings").select("*").in("child_id", ids),
    supabase.from("devices").select("*").in("child_id", ids).order("created_at"),
    statusRowsOf(ids),
  ]);
  if (se.error || dv.error || st.error) return null;
  const devices = dv.data as Device[];
  const status = await completeStatus(st.data as DeviceStatus[], devices);
  if (!status) return null;
  // Téléphones reliés aujourd'hui seulement : rien d'un appareil retiré ni d'un ancien appairage.
  const live = devices.filter((d) => !d.revoked_at);
  let fixes: LocationFix[] = [];
  if (live.length) {
    const fixesOf = () => supabase.from("location_fixes").select("*").order("captured_at", { ascending: false });
    const fx = await fixesOf().in("device_id", live.map((d) => d.id)).limit(MAX_ROWS);
    if (fx.error) return null;
    fixes = fx.data as LocationFix[];
    if (fixes.length === MAX_ROWS) {
      for (const d of live.filter((x) => !fixes.some((f) => f.device_id === x.id))) {
        const one = await fixesOf().eq("device_id", d.id).limit(1);
        if (one.error) return null;
        fixes = [...fixes, ...one.data as LocationFix[]];
      }
    }
  }
  return { settings: se.data as LocationSettings[], devices, status, fixes, readAt };
}

function locate(child: Child, read: Read): Whereabout {
  const live = read.devices.filter((d) => d.child_id === child.id && !d.revoked_at);
  if (!live.length) return { child, why: "noDevice" };
  const settings = read.settings.find((s) => s.child_id === child.id) ?? null;
  if (locateAvailability(settings) !== "ok") return { child, why: "sharingOff" };
  const ids = new Set(live.map((d) => d.id));
  const fix = read.fixes.filter((f) => f.device_id && ids.has(f.device_id))
    .sort((a, b) => b.captured_at.localeCompare(a.captured_at))[0] ?? null;
  const states = latestStatusPerDevice(read.status.filter((s) => s.child_id === child.id)).filter((s) => ids.has(s.device_id));
  const st = states.find((s) => s.device_id === fix?.device_id) ?? states[0] ?? null;
  // Le téléphone ne partage rien sans autorisation, ni sans notification de supervision visible.
  if (st?.perm_location === false) return { child, why: "noPermission" };
  if (st && (st.perm_notifications === false || (st.supervision_state != null && st.supervision_state !== "active"))) {
    return { child, why: "paused" };
  }
  if (!fix) return { child, why: "noFix" };
  const expected = settings?.mode === "periodic" ? 2 * settings.periodic_interval_sec * 1000 + 3 * 60_000 : 0;
  return {
    child, why: null, fix, battery: st?.battery_level ?? fix.battery_level ?? null,
    old: read.readAt - Date.parse(fix.captured_at) > Math.max(OLD_MIN_MS, expected),
  };
}

export function useWhereabouts(children: Child[]) {
  const ids = children.map((c) => c.id);
  const key = ids.join(",");
  const [read, setRead] = useState<Read | null>(null);
  const [failed, setFailed] = useState(false);
  const [token, setToken] = useState(0);
  const retry = useCallback(() => { setFailed(false); setToken((n) => n + 1); }, []);
  useEffect(() => {
    let active = true;
    void readAll(ids).catch(() => null).then((r) => {
      if (!active) return;
      setFailed(!r);
      if (r) setRead({ ...r, key });
    });
    return () => { active = false; };
  }, [key, token]);
  useEffect(() => {
    const again = () => { if (document.visibilityState === "visible") setToken((n) => n + 1); };
    const id = window.setInterval(again, REFRESH_MS);
    document.addEventListener("visibilitychange", again);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", again); };
  }, []);
  // Lecture en échec : les anciens points ne sont pas montrés comme s'ils étaient à jour
  // (le partage a pu être coupé entre-temps).
  const places = !failed && read && read.key === key ? children.map((c) => locate(c, read)) : null;
  return { places, failed, retry };
}
