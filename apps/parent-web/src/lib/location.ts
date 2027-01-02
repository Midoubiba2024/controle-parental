import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./supabase";
import { errorMessage, labelMap, t } from "../i18n";
import { useSaving, type Saving } from "./pageActions";
import { chosenColumns, latestReads, mergeSos } from "./pageLogic";
import { noteSend } from "./sendSignal";
import type {
  Command, Device, Geofence, GeofenceEvent, LocationFix, LocationSettings,
  SafetyAlert, SosEvent,
} from "./types";

/* =============================================================================
   LOT 3 — Chargement des données de LOCALISATION & SÉCURITÉ pour un enfant.
   Tout est lu sous RLS (le parent ne voit que sa famille ; l'enfant voit SES
   données côté app → transparence). Positions de NOTRE app uniquement, jamais
   occultes. La diffusion SOS en direct (E2) passe par Supabase Realtime : on
   fusionne les nouveaux relevés/épisodes poussés par le canal, le polling restant
   le socle de repli.
   ============================================================================= */

export interface LocationData extends Saving<LocationSettings> {
  settings: LocationSettings | null; // réglages affichés : dernière lecture + choix du parent
  fixes: LocationFix[];            // relevés récents (captured_at desc)
  geofences: Geofence[];
  events: GeofenceEvent[];         // transitions récentes
  sos: SosEvent[];                 // épisodes SOS récents
  alerts: SafetyAlert[];           // alertes (batterie faible…)
  devices: Device[];
  settingsRead: boolean;
  fixesRead: boolean;
  eventsRead: boolean;
  loading: boolean;
  error: string | null;
  live: boolean;                   // le canal Realtime est-il connecté ?
  /** Relit tout ; la promesse dit si la page est à jour. */
  reload: () => Promise<boolean>;
  /** Relecture LÉGÈRE des dernières positions et des SOS (sans squelette) ; rend les SOS lus, null en cas d'échec. */
  refresh: () => Promise<SosEvent[] | null>;
}

// Nombre maximum de relevés chargés (historique + live). Au-delà, la fenêtre de
// rétention (location_settings.retention_days) borne déjà la base ; on plafonne
// l'affichage pour ne pas saturer la carte.
const FIX_LIMIT = 1000;
// Relecture légère (positions + SOS) quand le canal Realtime n'est pas connecté :
// sinon « Mise à jour de la page : Régulière » serait une promesse vide, et un SOS
// paraîtrait « sans position » faute d'avoir relu. Plus serrée pendant un SOS.
const REFRESH_EVERY_MS = 60_000;
const REFRESH_DURING_SOS_MS = 15_000;
const REFRESH_FIXES = 50;
const SOS_LIMIT = 50;

/** Valeurs par défaut de la table (migration 0052), tant que rien n'est enregistré. */
const DEFAULT_SETTINGS: Partial<LocationSettings> = { enabled: false, mode: "off", geofence_alerts_enabled: false };

function mergeFixes(cur: LocationFix[], rows: LocationFix[]): LocationFix[] {
  const known = new Set(cur.map((f) => f.id));
  const fresh = rows.filter((f) => !known.has(f.id));
  if (fresh.length === 0) return cur;
  return [...fresh, ...cur].sort((a, b) => b.captured_at.localeCompare(a.captured_at)).slice(0, FIX_LIMIT);
}

const withSos = (cur: SosEvent[], rows: SosEvent[]) => mergeSos(cur, rows).slice(0, SOS_LIMIT);

export function useLocation(familyId: string, childId: string | null): LocationData {
  const [settings, setSettings] = useState<LocationSettings | null>(null);
  const [fixes, setFixes] = useState<LocationFix[]>([]);
  const [geofences, setGeofences] = useState<Geofence[]>([]);
  const [events, setEvents] = useState<GeofenceEvent[]>([]);
  const [sosRead, setSos] = useState<SosEvent[]>([]);
  // Effacés pendant que la page est ouverte : une réponse partie avant ne les fait pas revenir.
  const [erasedSos, setErasedSos] = useState<readonly string[]>([]);
  const sos = useMemo(() => sosRead.filter((s) => !erasedSos.includes(s.id)), [sosRead, erasedSos]);
  const [alerts, setAlerts] = useState<SafetyAlert[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [settingsRead, setSettingsRead] = useState(false);
  const [fixesRead, setFixesRead] = useState(false);
  const [eventsRead, setEventsRead] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [reads] = useState(latestReads);
  const [chosen] = useState(() => chosenColumns<LocationSettings>());
  // Reçus en direct depuis le début de la relecture : sa réponse peut être partie avant eux.
  const received = useRef<{ fixes: LocationFix[]; sos: SosEvent[] }>({ fixes: [], sos: [] });
  // Évite d'empiler les réponses périmées quand l'enfant sélectionné change.
  const childRef = useRef<string | null>(childId);
  const loadedFor = useRef<string | null>(null);

  const load = useCallback(async () => {
    childRef.current = childId;
    if (!childId) { setLoading(false); return false; }
    // Squelette seulement au premier chargement d'un enfant : une relecture (après
    // un effacement, LOT 25) garde la page et ses messages affichés.
    if (loadedFor.current !== childId) setLoading(true);
    received.current = { fixes: [], sos: [] };

    return reads.run(() => Promise.all([
      supabase.from("location_settings").select("*").eq("child_id", childId).maybeSingle(),
      supabase.from("location_fixes").select("*").eq("child_id", childId)
        .order("captured_at", { ascending: false }).limit(FIX_LIMIT),
      supabase.from("geofences").select("*").eq("child_id", childId).order("created_at"),
      supabase.from("geofence_events").select("*").eq("child_id", childId)
        .order("occurred_at", { ascending: false }).limit(200),
      supabase.from("sos_events").select("*").eq("child_id", childId)
        .order("started_at", { ascending: false }).limit(SOS_LIMIT),
      supabase.from("safety_alerts").select("*").eq("child_id", childId)
        .order("created_at", { ascending: false }).limit(100),
      supabase.from("devices").select("*").eq("child_id", childId).order("created_at"),
    ]), ([se, fx, gf, ev, so, al, dv], n) => {
      if (childRef.current !== childId) return false;   // sélection changée → on jette ce résultat (vie privée)

      // Une erreur réseau ne doit jamais écraser un réglage connu ni afficher un faux zéro.
      const firstErr = se.error ?? fx.error ?? gf.error ?? ev.error ?? so.error ?? dv.error;
      setError(firstErr ? errorMessage(firstErr) : null);
      setSettingsRead(!se.error);
      setFixesRead(!fx.error);
      setEventsRead(!ev.error);
      if (!se.error) { setSettings((se.data as LocationSettings) ?? null); chosen.read(n); }
      if (!fx.error) setFixes(mergeFixes(fx.data as LocationFix[], received.current.fixes));
      if (!gf.error) setGeofences(gf.data as Geofence[]);
      if (!ev.error) setEvents(ev.data as GeofenceEvent[]);
      if (!so.error) setSos(withSos(so.data as SosEvent[], received.current.sos));
      if (!al.error) setAlerts(al.data as SafetyAlert[]);
      if (!dv.error) setDevices(dv.data as Device[]);
      loadedFor.current = childId;
      setLoading(false);
      return ![se, fx, gf, ev, so, al, dv].some((r) => r.error);
    });
  }, [childId, reads, chosen]);

  useEffect(() => { void load(); }, [load]);

  // Seulement les colonnes touchées ; sans ligne, la table met ses valeurs par défaut.
  const write = useCallback(async (patch: Partial<LocationSettings>) => {
    const { error: e } = await supabase.from("location_settings")
      .upsert({ family_id: familyId, child_id: childId, ...patch }, { onConflict: "child_id" });
    // « Alertes de zones » : colonne absente tant que la migration 0030 n'est pas appliquée
    // (42703 côté Postgres, PGRST204 côté PostgREST), dit proprement au lieu d'une erreur brute.
    if (e?.code === "42703" || e?.code === "PGRST204") return { error: t("views.security.zones.alertsUnavailable") };
    return { error: e ? errorMessage(e) : null };
  }, [familyId, childId]);
  const saving = useSaving(chosen, reads, write, load);

  // --- Realtime : diffusion live du SOS (E2) + nouveaux relevés/épisodes --------
  useEffect(() => {
    if (!childId) return;
    setLive(false);
    const channel = supabase
      .channel(`loc:${childId}`)
      .on("postgres_changes",
        { event: "INSERT", schema: "public", table: "location_fixes", filter: `child_id=eq.${childId}` },
        (payload) => {
          if (childRef.current !== childId) return;
          const row = payload.new as LocationFix;
          received.current.fixes.push(row);
          setFixes((cur) => (cur.some((f) => f.id === row.id)
            ? cur
            : [row, ...cur].slice(0, FIX_LIMIT)));
        })
      .on("postgres_changes",
        { event: "*", schema: "public", table: "sos_events", filter: `child_id=eq.${childId}` },
        (payload) => {
          if (childRef.current !== childId) return;
          // Suppression (effacement, durée de conservation) : `new` est vide, seul l'identifiant est connu.
          if (payload.eventType === "DELETE") {
            const { id } = payload.old as Partial<SosEvent>;
            if (id) setErasedSos((cur) => [...cur, id]);
            return;
          }
          const row = payload.new as SosEvent;
          received.current.sos.push(row);
          setSos((cur) => withSos(cur, [row]));
        })
      .on("postgres_changes",
        { event: "INSERT", schema: "public", table: "geofence_events", filter: `child_id=eq.${childId}` },
        (payload) => {
          if (childRef.current !== childId) return;
          const row = payload.new as GeofenceEvent;
          setEvents((cur) => (cur.some((e) => e.id === row.id) ? cur : [row, ...cur].slice(0, 200)));
        })
      .on("postgres_changes",
        { event: "INSERT", schema: "public", table: "safety_alerts", filter: `child_id=eq.${childId}` },
        (payload) => {
          if (childRef.current !== childId) return;
          const row = payload.new as SafetyAlert;
          setAlerts((cur) => (cur.some((a) => a.id === row.id) ? cur : [row, ...cur].slice(0, 100)));
        })
      .subscribe((status) => setLive(status === "SUBSCRIBED"));

    return () => { void supabase.removeChannel(channel); };
  }, [childId]);

  const refresh = useCallback(async () => {
    if (!childId) return null;
    const before = reads.started;
    const [fx, so] = await Promise.all([
      supabase.from("location_fixes").select("*").eq("child_id", childId)
        .order("captured_at", { ascending: false }).limit(REFRESH_FIXES),
      supabase.from("sos_events").select("*").eq("child_id", childId)
        .order("started_at", { ascending: false }).limit(SOS_LIMIT),
    ]);
    if (childRef.current !== childId) return null;   // enfant changé entre-temps (vie privée)
    const rows = so.error ? null : so.data as SosEvent[];
    // Une relecture complète a commencé depuis : elle fera foi (sinon des lignes effacées reviendraient).
    if (reads.started === before) {
      if (!fx.error) setFixes((cur) => mergeFixes(cur, fx.data as LocationFix[]));
      if (rows) {
        // Gardés aussi pour une relecture complète encore en route : elle a pu partir avant eux.
        received.current.sos = withSos(received.current.sos, rows);
        setSos((cur) => withSos(cur, rows));
      }
    }
    return rows;
  }, [childId, reads]);

  // Sans Realtime : relecture régulière, page visible seulement ; et toujours au
  // retour au premier plan (un événement a pu être manqué). Minuteries nettoyées.
  const sosOpen = sos.some((s) => s.status !== "resolved");
  useEffect(() => {
    if (!childId || live) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, sosOpen ? REFRESH_DURING_SOS_MS : REFRESH_EVERY_MS);
    return () => window.clearInterval(id);
  }, [childId, live, sosOpen, refresh]);
  useEffect(() => {
    if (!childId) return;
    const wake = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", wake);
    return () => document.removeEventListener("visibilitychange", wake);
  }, [childId, refresh]);

  return {
    settings: chosen.over(settings, DEFAULT_SETTINGS), fixes, geofences, events, sos, alerts, devices,
    settingsRead, fixesRead, eventsRead,
    loading, error, live, reload: load, refresh, ...saving,
  };
}

/* ----------------------------- Mutations -------------------------------- */

export interface GeofenceInput {
  id: string;
  name: string;
  type: Geofence["type"];
  center_lat: number;
  center_lng: number;
  radius_m: number;
  notify_enter: boolean;
  notify_exit: boolean;
  expected_minute: number | null;
  expected_days: number;
}

/** Jours attendus par défaut : du lundi au vendredi (défaut de la table). */
export const EXPECTED_DAYS_DEFAULT = 62;

/** Crée (identifiant neuf : newId) ou modifie une zone de sécurité. Une zone neuve est active (défaut de la table). */
export async function saveGeofence(
  familyId: string, childId: string, g: GeofenceInput,
): Promise<{ error: string | null }> {
  const row = {
    id: g.id, family_id: familyId, child_id: childId,
    name: g.name, type: g.type,
    center_lat: g.center_lat, center_lng: g.center_lng, radius_m: g.radius_m,
    notify_enter: g.notify_enter, notify_exit: g.notify_exit,
    expected_minute: g.expected_minute, expected_days: g.expected_days,
  };
  const { error } = await supabase.from("geofences").upsert(row);
  return { error: error ? errorMessage(error) : null };
}

/** Active ou désactive une zone : rien d'autre (l'autre parent a pu la modifier entre-temps). */
export async function enableGeofence(id: string, enabled: boolean): Promise<{ error: string | null }> {
  const { error } = await supabase.from("geofences").update({ enabled }).eq("id", id);
  return { error: error ? errorMessage(error) : null };
}

export async function deleteGeofence(id: string): Promise<{ error: string | null }> {
  const { error } = await supabase.from("geofences").delete().eq("id", id);
  return { error: error ? errorMessage(error) : null };
}

/** Ce que la console suit d'une demande de position (commande « locate »). */
export type LocateCommand = Pick<Command, "id" | "status" | "expires_at" | "result_code" | "created_at"> & Partial<Pick<Command, "acked_at">>;
const LOCATE_COLUMNS = "id,status,expires_at,result_code,created_at,acked_at";

/**
 * Demande un check-in de position ponctuel (D2) via une commande 'locate'. Renvoie
 * la ligne créée (date limite fixée par le serveur) : la vue la suit jusqu'au
 * compte rendu du téléphone (S6) au lieu de promettre l'arrivée d'une position.
 */
export async function requestLocate(
  familyId: string, childId: string, deviceId: string,
): Promise<{ error: string | null; command: LocateCommand | null }> {
  noteSend();   // battement tout de suite : le téléphone garde sa relève rapide (lib/watchBeat.ts)
  const { data, error } = await supabase.from("commands").insert({
    family_id: familyId, child_id: childId, device_id: deviceId,
    type: "locate", payload: {},
  }).select(LOCATE_COLUMNS).single();
  if (error) return { error: errorMessage(error), command: null };
  // Pas d'appel à l'Edge Function dispatch-push (tour 3, T7 : elle utilise
  // service_role, n'est pas déployée et sera supprimée par le LOT 14). Le téléphone
  // relève ses commandes toutes les 15 s, ou toutes les 3 s tant que le parent est actif dans
  // l'application : la vue suit la demande jusqu'au compte rendu.
  return { error: null, command: data as LocateCommand };
}

/** Relit l'état d'une demande de position (statut, compte rendu). */
export async function readLocateCommand(id: string): Promise<LocateCommand | null> {
  const { data, error } = await supabase.from("commands").select(LOCATE_COLUMNS).eq("id", id).maybeSingle();
  return error ? null : (data as LocateCommand | null);
}

/** Compte connecté, lu sur l'appareil : un SOS n'attend pas une réponse de plus du serveur. */
const me = async () => (await supabase.auth.getSession()).data.session?.user.id ?? null;

/** Accuse réception d'un SOS (« aide en route », E6). Déjà fait par un autre parent : rien n'est réécrit. */
export async function ackSos(sosId: string): Promise<{ error: string | null }> {
  const { error } = await supabase.from("sos_events")
    .update({ status: "acked", acked_at: new Date().toISOString(), acked_by: await me() })
    .eq("id", sosId).eq("status", "active");
  return { error: error ? errorMessage(error) : null };
}

/** Clôture un épisode SOS (côté parent). */
export async function resolveSos(sosId: string): Promise<{ error: string | null }> {
  const { error } = await supabase.from("sos_events")
    .update({ status: "resolved", ended_at: new Date().toISOString() })
    .eq("id", sosId);
  return { error: error ? errorMessage(error) : null };
}

/** Marque une alerte de sécurité comme vue. */
export async function acknowledgeAlert(alertId: string): Promise<{ error: string | null }> {
  const { error } = await supabase.from("safety_alerts")
    .update({ acknowledged_at: new Date().toISOString(), acknowledged_by: await me() })
    .eq("id", alertId);
  return { error: error ? errorMessage(error) : null };
}

/* ----------------------------- Helpers ---------------------------------- */

export const GEOFENCE_TYPE_LABEL: Readonly<Record<Geofence["type"], string>> = labelMap(
  ["home", "school", "custom"], (k) => t(`enums.geofenceType.${k}`));

export const GEOFENCE_TRANSITION_LABEL: Readonly<Record<GeofenceEvent["transition"], string>> = labelMap(
  ["enter", "exit", "dwell"], (k) => t(`enums.geofenceTransition.${k}`));

export const LOCATION_MODE_LABEL: Readonly<Record<LocationSettings["mode"], string>> = labelMap(
  ["off", "on_demand", "periodic"], (k) => t(`enums.locationMode.${k}`));

/** Marqueur d'un épisode SOS actif (non clos) dans la liste. */
export function activeSos(sos: SosEvent[]): SosEvent | null {
  return sos.find((s) => s.status === "active" || s.status === "acked") ?? null;
}

/** Zone de confiance → couleur de la palette de graphiques Cocon (identité aussi
 *  portée par l'icône + le libellé, jamais par la couleur seule). La maison n'utilise
 *  PAS --series-1 (corail, trop proche de l'accent et du marqueur SOS). */
export function geofenceColor(type: Geofence["type"]): string {
  switch (type) {
    case "home": return "var(--series-2)";    // vert d'eau
    case "school": return "var(--series-5)";  // bleu
    default: return "var(--series-3)";        // prune
  }
}
