import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import { errorMessage } from "../i18n";
import { parseDays, parseTrack, periodBounds, type DayInfo, type Period, type Track } from "./trajets";

/* =============================================================================
   Trajets par période (observation n° 15) — lectures du serveur (migration 0109).

   Les deux fonctions tournent avec les droits du parent connecté (RLS de
   location_fixes) : rien ici n'élargit ce qu'il peut lire. L'application parent
   est publiée à part du serveur : une fonction absente (ou une réponse
   inattendue) n'est pas une panne — la page garde alors son fonctionnement
   d'avant, sans message d'erreur.
   ============================================================================= */

/** Fonction absente du serveur : migration pas encore appliquée, ou API pas encore relue. */
const isMissing = (e: { code?: string } | null) => e?.code === "PGRST202" || e?.code === "42883";

/** Fuseau de l'application parent : les jours listés sont ceux que le parent lit et efface. */
function browserZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; }
}

export interface LocationDays {
  /** unknown : pas encore lu ; absent : le serveur n'a pas la fonction (ou n'a pas répondu). */
  state: "unknown" | "absent" | "ok";
  days: DayInfo[];
  reload: () => Promise<void>;
}

/** Jours qui ont des positions (92 jours au plus), lus par location_days. */
export function useLocationDays(childId: string | null): LocationDays {
  const [read, setRead] = useState<{ childId: string | null; days: DayInfo[] | null }>({ childId: null, days: null });
  const current = useRef(childId);
  current.current = childId;
  const started = useRef(0);
  const reload = useCallback(async () => {
    if (!childId) return;
    const n = ++started.current;
    const { data, error } = await supabase.rpc("location_days", { p_child_id: childId, p_tz: browserZone() });
    // Enfant changé entre-temps, ou lecture plus récente déjà partie : cette réponse ne compte plus.
    if (current.current !== childId || n !== started.current) return;
    setRead({ childId, days: error ? null : parseDays(data) });
  }, [childId]);
  useEffect(() => { void reload(); }, [reload]);
  const mine = read.childId === childId && childId !== null;
  return { state: !mine ? "unknown" : read.days ? "ok" : "absent", days: mine ? read.days ?? [] : [], reload };
}

export interface LocationTrack {
  track: Track | null;
  loading: boolean;
  /** Lecture impossible (réseau, serveur) : message à afficher. */
  error: string | null;
  /** Le serveur n'a pas la fonction : retour au fonctionnement d'avant. */
  absent: boolean;
  retry: () => void;
}

const NOTHING = { key: null as string | null, track: null as Track | null, error: null as string | null, absent: false, done: false };

/**
 * Positions d'une période, allégées par le serveur (location_track). `version` : à faire
 * avancer pour relire la même période (après un effacement).
 */
export function useLocationTrack(childId: string | null, period: Period | null, version = 0): LocationTrack {
  const key = childId && period ? `${childId}|${period.from}|${period.to}` : null;
  const [read, setRead] = useState(NOTHING);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!childId || !period || !key) return;
    let stale = false;
    setRead((cur) => (cur.key === key ? { ...cur, done: false } : cur));
    const { from, to } = periodBounds(period);
    void supabase.rpc("location_track", { p_child_id: childId, p_from: from, p_to: to }).then(({ data, error }) => {
      if (stale) return;   // période ou enfant changés : jamais la carte de l'un sous le nom de l'autre
      if (error) {
        setRead({ key, track: null, error: isMissing(error) ? null : errorMessage(error), absent: isMissing(error), done: true });
        return;
      }
      const track = parseTrack(data);
      setRead({ key, track, error: null, absent: track === null, done: true });
    });
    return () => { stale = true; };
  }, [key, version, tries]);
  const mine = key !== null && read.key === key;
  return {
    track: mine ? read.track : null,
    loading: key !== null && !(mine && read.done),
    error: mine ? read.error : null,
    absent: mine && read.absent,
    retry: useCallback(() => setTries((n) => n + 1), []),
  };
}
