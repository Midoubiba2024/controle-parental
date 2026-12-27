import { useCallback, useEffect, useRef, useState } from "react";
import { fmt, t } from "../i18n";
import { commandPollDelay, commandView, isOpenCommand, reportArrivalMs, type CommandView } from "./commands";
import { readLocateCommand, requestLocate, type LocateCommand } from "./location";
import { supabase } from "./supabase";
import { locateAnswer, locateSince, placeOf, roundDistance, zoneRefs, type ZoneRef } from "./trajets";
import type { Geofence, LocationFix, LocationSettings } from "./types";

/* =============================================================================
   « Demander la position » : la demande (commande « locate ») est suivie jusqu'au
   compte rendu du téléphone, puis son résultat est écrit en clair — heure,
   précision, et où est ce point par rapport aux zones du parent. Partagé par la
   page Localisation et la Vue d'ensemble. L'enfant est prévenu sur son téléphone
   à chaque demande (application enfant, inchangée).
   ============================================================================= */

// Demande relue jusqu'à un statut final ou la date limite : toutes les 2 s pendant ses 2 premières
// minutes, comme les autres commandes, puis toutes les 5 s. Jamais plus lentement que ces 5 s :
// l'âge de la demande se compte avec l'horloge de l'ordinateur du parent, qui peut avancer sur
// celle du serveur. Page cachée : nouvel essai 5 s plus tard.
const LOCATE_POLL_MS = 5_000;

interface Tracked { childId: string; cmd: LocateCommand; fetchedAt: number }

export interface LocateRequest {
  /** La demande part, ou attend le téléphone : le bouton garde sa place (aria-busy), sans effet. */
  busy: boolean;
  /** La demande n'a pas pu partir. */
  error: string | null;
  /** Statut réel de la dernière demande pour CET enfant ; null si aucune. */
  view: CommandView | null;
  /** Heure de la demande (serveur) : la réponse est une position relevée depuis. */
  requestedAt: string | null;
  /** Date limite de la demande : au-delà, le téléphone ne la prend plus. */
  expiresAt: string | null;
  /** Heure à laquelle le compte rendu du téléphone est arrivé ; null tant qu'il n'a pas répondu. */
  answeredAtMs: number | null;
  request: () => Promise<void>;
}

/** `deviceId` : appareil actif de l'enfant ; `allowed` : partage de position activé. */
export function useLocateRequest(familyId: string, childId: string, deviceId: string | null, allowed: boolean): LocateRequest {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locate, setLocate] = useState<Tracked | null>(null);
  const [tick, setTick] = useState(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Une demande suivie n'est jamais affichée sous le prénom d'un autre enfant.
  const tracked = locate && locate.childId === childId ? locate : null;
  const view = tracked ? commandView(tracked.cmd, Date.now(), tracked.fetchedAt) : null;
  const open = view != null && isOpenCommand(view.status);
  useEffect(() => {
    if (!tracked || !open) return;
    const hidden = document.visibilityState !== "visible";
    const delay = hidden ? LOCATE_POLL_MS
      : Math.min(LOCATE_POLL_MS, commandPollDelay([tracked.cmd], Date.now(), tracked.fetchedAt) ?? LOCATE_POLL_MS);
    const id = window.setTimeout(() => {
      // Page cachée : on attend (nouvel essai 5 s plus tard).
      if (document.visibilityState !== "visible") { setTick((n) => n + 1); return; }
      const startedAt = Date.now();
      void readLocateCommand(tracked.cmd.id).then((row) => {
        if (!mounted.current) return;
        if (row) setLocate((cur) => (cur && cur.cmd.id === row.id ? { ...cur, cmd: row, fetchedAt: startedAt } : cur));
        setTick((n) => n + 1);
      });
    }, delay);
    return () => window.clearTimeout(id);
  }, [tracked, open, tick]);

  const busy = sending || open;
  const request = useCallback(async () => {
    if (!deviceId || !allowed || busy) return;
    setSending(true); setError(null);
    // Début de la requête : la ligne renvoyée est au moins aussi récente.
    const startedAt = Date.now();
    const { error: e, command } = await requestLocate(familyId, childId, deviceId);
    if (!mounted.current) return;
    setSending(false);
    if (e || !command) { setError(e); setLocate(null); return; }
    setLocate({ childId, cmd: command, fetchedAt: startedAt });
  }, [familyId, childId, deviceId, allowed, busy]);

  return {
    busy, error, view, request,
    requestedAt: tracked?.cmd.created_at ?? null,
    expiresAt: tracked?.cmd.expires_at ?? null,
    answeredAtMs: tracked && view?.status === "acked" ? reportArrivalMs(tracked.cmd, tracked.fetchedAt) : null,
  };
}

/** « 120 m », « 1,2 km ». */
function distanceText(m: number): string {
  const d = roundDistance(m);
  return d.unit === "m"
    ? t("views.location.answer.meters", { value: fmt.number(d.value) })
    : t("views.location.answer.kilometers", { value: fmt.number(d.value, { maximumFractionDigits: 1 }) });
}

/** Précision au-delà de laquelle on dit que la position est peu précise. */
export const COARSE_ACCURACY_M = 50;

/**
 * La position reçue, en une phrase : « Léa était à 120 m de « Maison » à 14:32 (précision ±8 m). »
 * Les lieux viennent des zones du parent : aucune adresse n'est cherchée.
 */
export function locateSentence(
  name: string, fix: Pick<LocationFix, "captured_at" | "latitude" | "longitude" | "accuracy_m">, zones: readonly ZoneRef[],
): string {
  const when = fmt.at(fix.captured_at);
  const accuracy = fix.accuracy_m != null
    ? t("views.location.tiles.accuracyValue", { accuracy: Math.round(fix.accuracy_m) })
    : t("views.location.answer.accuracyUnknown");
  const place = placeOf({ lat: fix.latitude, lng: fix.longitude }, zones);
  if (!place) return t("views.location.answer.alone", { name, when, accuracy });
  if (place.kind === "inside") return t("views.location.answer.inside", { name, zone: place.zone.name, when, accuracy });
  return t("views.location.answer.near", { name, zone: place.zone.name, distance: distanceText(place.distanceM), when, accuracy });
}

/* --- Vue d'ensemble : rien n'est lu sur les positions tant que le parent n'a rien demandé --- */

/** Réglage de partage de l'enfant : dit seulement si une demande peut aboutir. Aucune position. */
export async function readSharing(childId: string): Promise<Pick<LocationSettings, "enabled" | "mode" | "high_accuracy"> | null> {
  const { data } = await supabase.from("location_settings").select("enabled, mode, high_accuracy").eq("child_id", childId).maybeSingle();
  return (data as Pick<LocationSettings, "enabled" | "mode" | "high_accuracy"> | null) ?? null;
}

/**
 * La position envoyée en réponse à CETTE demande, et les zones du parent pour la situer.
 * Lecture bornée : les positions relevées depuis la demande, 50 au plus.
 */
export async function readLocateAnswer(childId: string, requestedAt: string): Promise<{ fix: LocationFix; zones: ZoneRef[] } | null> {
  const since = locateSince(requestedAt);
  if (!since) return null;
  const { data } = await supabase.from("location_fixes").select("*").eq("child_id", childId)
    .gte("captured_at", since).order("captured_at", { ascending: false }).limit(50);
  const fix = locateAnswer((data as LocationFix[] | null) ?? [], requestedAt);
  if (!fix) return null;
  const zones = await supabase.from("geofences").select("*").eq("child_id", childId);
  return { fix, zones: zoneRefs((zones.data as Geofence[] | null) ?? []) };
}
