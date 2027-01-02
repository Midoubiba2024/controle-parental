import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import { latestStatusPerDevice } from "./commands";
import { dayKey, shiftDay } from "./format";
import { mergeNewest, mergeRecentDays, newestArrival, REPORT_DAYS } from "./reports";
import { errorMessage } from "../i18n";
import type {
  AppInventory, CommEvent, Device, DeviceStatus, UsageDaily,
} from "./types";

/* =============================================================================
   Récupération + agrégation des données d'observation (LOT 1) pour un enfant.
   Tout est lu sous RLS (le parent ne voit que sa famille). Agrégats/metadonnées
   uniquement — aucun contenu n'existe en base.
   ============================================================================= */

export interface ObservationData {
  /** Enfant dont ce sont les données : au rendu qui suit un changement d'enfant, encore le précédent. */
  childId: string | null;
  usage: UsageDaily[];
  inventory: AppInventory[];
  status: DeviceStatus[];        // derniers relevés par appareil
  comms: CommEvent[];
  devices: Device[];
  // Jour de référence (« aujourd'hui ») dérivé des DONNÉES (dernier jour présent
  // dans usage_daily), écrit dans le fuseau de l'APPAREIL enfant. On ne recalcule
  // pas « aujourd'hui » dans le fuseau du navigateur parent (familles multi-fuseaux).
  anchorDay: string;            // YYYY-MM-DD
  // `loading` : PREMIER chargement d'un enfant (squelette). `refreshing` :
  // relecture COMPLÈTE en arrière-plan (retour au premier plan, « Actualiser
  // maintenant ») — l'affichage reste en place, aucune vue n'est démontée.
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  // Heure (ms) à laquelle les APPAREILS ont été lus avec succès (début de la
  // requête) ; null = pas encore lus. Le silence d'un téléphone se mesure à cette
  // heure-là, jamais à l'horloge de la page qui avance (lib/commands.ts deviceSignal).
  fetchedAt: number | null;
  /**
   * LOT 30 — début (ms) de la dernière lecture réussie de ce que contient un relevé ; null = tout
   * est à lire (rien de lu, ou dernière lecture complète en échec, même en partie).
   */
  reportReadAt: number | null;
  /** Relecture COMPLÈTE (temps d'écran, applications, état, appels, appareils). */
  reload: () => void;
  /** Relecture LÉGÈRE des seuls appareils (dernier signal), sans squelette (tour 3, T1). */
  refreshDevices: () => Promise<void>;
  /**
   * LOT 30 — relecture LÉGÈRE à l'arrivée d'un relevé : ce qu'un relevé réécrit (derniers jours de
   * temps d'écran, applications), les lignes qu'il ajoute (état, appels) et les appareils, sans
   * l'historique. Si la dernière lecture complète a échoué, c'est elle qui est refaite.
   */
  reloadReport: () => Promise<void>;
}

// Fenêtre de récupération du temps d'écran. Doit couvrir DEUX périodes de
// comparaison consécutives pour que le delta « vs période précédente » soit
// correct : la plus longue période affichée est 30 j, et la vue compare les
// 30 derniers jours aux 30 jours d'avant → il faut au moins 60 jours de données
// en base (on prend 65 pour une petite marge). Sinon prevTotal serait quasi vide
// et le delta faux.
const USAGE_WINDOW_DAYS = 65;
/** Lignes d'état lues (la plus récente, plus de quoi savoir ce qui a déjà été accordé). */
const STATUS_ROWS = 200;
/** Appels lus (les plus récents). */
export const CALL_ROWS = 500;

// Lectures communes aux relectures complète et légère.
const readInventory = (childId: string) => supabase.from("app_inventory").select("*")
  .eq("child_id", childId).order("last_seen_at", { ascending: false });
// Ordre d'ARRIVÉE (created_at, heure du serveur) : une heure du téléphone reculée
// daterait le dernier relevé avant les anciens (captured_at) et masquerait son état
// (bandeau « heure changée » compris — relecture du LOT 21, constat 16).
const readStatus = (childId: string) => supabase.from("device_status").select("*")
  .eq("child_id", childId).order("created_at", { ascending: false }).limit(STATUS_ROWS);
const readCalls = (childId: string) => supabase.from("comm_events").select("*")
  .eq("child_id", childId).order("occurred_at", { ascending: false }).limit(CALL_ROWS);

export function useObservation(childId: string | null): ObservationData {
  const [usage, setUsage] = useState<UsageDaily[]>([]);
  const [inventory, setInventory] = useState<AppInventory[]>([]);
  const [status, setStatus] = useState<DeviceStatus[]>([]);
  const [comms, setComms] = useState<CommEvent[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [anchorDay, setAnchorDay] = useState<string>(dayKey(0));
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [reportReadAt, setReportReadAt] = useState<number | null>(null);

  const reload = useCallback(() => setReloadToken((t) => t + 1), []);
  const loadedFor = useRef<string | null>(null);
  // LOT 30 — lignes d'état et appels déjà lus : la relecture légère n'en demande que les nouveaux.
  const statusRows = useRef<DeviceStatus[]>([]);
  const callRows = useRef<CommEvent[]>([]);
  // Lecture complète lancée (numéro) et en cours : elle l'emporte sur une relecture légère.
  const fullRead = useRef({ n: 0, running: false });
  const lightRunning = useRef(false);

  // Relecture légère des appareils : seule la réponse de l'enfant COURANT compte.
  const refreshDevices = useCallback(async () => {
    if (!childId) return;
    const startedAt = Date.now();
    const dv = await supabase.from("devices").select("*").eq("child_id", childId).order("created_at");
    if (dv.error || loadedFor.current !== childId) return;
    setDevices(dv.data as Device[]);
    setFetchedAt(startedAt);
  }, [childId]);

  const reloadReport = useCallback(async () => {
    const full = fullRead.current.n;
    if (!childId || loadedFor.current !== childId || fullRead.current.running || lightRunning.current) return;
    // Lecture complète en échec (réseau pas encore revenu) : la relecture légère laisserait des trous.
    if (reportReadAt == null) { reload(); return; }
    lightRunning.current = true;
    const startedAt = Date.now();
    const since = shiftDay(anchorDay, 1 - REPORT_DAYS);
    const newestStatus = newestArrival(statusRows.current);
    const newestCall = newestArrival(callRows.current);
    const st = readStatus(childId), cm = readCalls(childId);
    try {
      const [u, inv, s, c] = await Promise.all([
        supabase.from("usage_daily").select("*")
          .eq("child_id", childId).gte("day", since).order("day", { ascending: false }),
        readInventory(childId),
        newestStatus ? st.gt("created_at", newestStatus) : st,
        newestCall ? cm.gt("created_at", newestCall) : cm,
        refreshDevices(),
      ]);
      // Autre enfant, ou lecture complète lancée entre-temps : elle fait foi.
      if (loadedFor.current !== childId || fullRead.current.n !== full) return;
      if (!u.error) {
        const rows = u.data as UsageDaily[];
        setUsage((shown) => mergeRecentDays(shown, rows, since));
        if (rows[0]) setAnchorDay(rows[0].day);
      }
      if (!inv.error) setInventory(inv.data as AppInventory[]);
      if (!s.error) {
        statusRows.current = mergeNewest(statusRows.current, s.data as DeviceStatus[], STATUS_ROWS);
        setStatus(latestStatusPerDevice(statusRows.current));
      }
      if (!c.error) {
        callRows.current = mergeNewest(callRows.current, c.data as CommEvent[], CALL_ROWS)
          .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
        setComms(callRows.current);
      }
      // Échec : l'heure de lecture ne bouge pas, le battement suivant redemandera.
      if (![u, inv, s, c].some((r) => r.error)) setReportReadAt(startedAt);
    } finally {
      lightRunning.current = false;
    }
  }, [childId, anchorDay, reportReadAt, reload, refreshDevices]);

  useEffect(() => {
    // Garde anti-réponse-périmée (VIE PRIVÉE) : si l'enfant sélectionné change
    // avant la fin du chargement, on ignore la réponse de l'enfant précédent pour
    // ne JAMAIS afficher ses données sous l'entête d'un autre enfant.
    let active = true;
    // Changement d'enfant : on VIDE d'abord les données de l'enfant précédent
    // (jamais affichées sous le prénom du nouvel enfant pendant le chargement).
    // Un simple rechargement du même enfant garde l'affichage en place.
    const firstLoad = childId !== loadedFor.current;
    if (firstLoad) {
      setUsage([]); setInventory([]); setStatus([]); setComms([]); setDevices([]); setFetchedAt(null); setReportReadAt(null);
      statusRows.current = [];
      callRows.current = [];
      loadedFor.current = childId;
    }
    if (!childId) { setLoading(false); setRefreshing(false); return; }
    // Un message d'erreur reste jusqu'à une lecture réussie : il ne clignote pas à chaque nouvel essai.
    if (firstLoad) { setLoading(true); setError(null); } else setRefreshing(true);
    const since = dayKey(USAGE_WINDOW_DAYS);
    // Début de la requête : les lignes lues sont au moins aussi récentes que cet instant.
    const startedAt = Date.now();
    fullRead.current = { n: fullRead.current.n + 1, running: true };

    void (async () => {
      const [u, inv, st, cm, dv] = await Promise.all([
        supabase.from("usage_daily").select("*")
          .eq("child_id", childId).gte("day", since).order("day", { ascending: false }),
        readInventory(childId),
        readStatus(childId),
        readCalls(childId),
        supabase.from("devices").select("*").eq("child_id", childId).order("created_at"),
      ]);

      if (!active) return;   // sélection changée entre-temps → on jette ce résultat
      fullRead.current.running = false;

      if (u.error) {
        setError(errorMessage(u.error));
      } else {
        const rows = u.data as UsageDaily[];
        setError(null);
        setUsage(rows);
        // Ancre = dernier jour présent (données ordonnées day desc) ; repli sur le
        // jour navigateur si aucune donnée. Jamais recalculé en TZ navigateur.
        setAnchorDay(rows[0]?.day ?? dayKey(0));
      }
      if (!inv.error) setInventory(inv.data as AppInventory[]);
      if (!st.error) {
        statusRows.current = st.data as DeviceStatus[];
        setStatus(latestStatusPerDevice(statusRows.current));
      }
      if (!cm.error) {
        callRows.current = cm.data as CommEvent[];
        setComms(callRows.current);
      }
      if (!dv.error) { setDevices(dv.data as Device[]); setFetchedAt(startedAt); }
      setReportReadAt([u, inv, st, cm, dv].some((r) => r.error) ? null : startedAt);
      setLoading(false);
      setRefreshing(false);
    })();

    return () => { active = false; };
  }, [childId, reloadToken]);

  return { childId: loadedFor.current, usage, inventory, status, comms, devices, anchorDay, loading, refreshing, error, fetchedAt, reportReadAt, reload, refreshDevices, reloadReport };
}

/* --------------------------- Agrégations pures --------------------------- */

export interface AppUsage {
  packageName: string;
  label: string | null;
  category: string | null;
  ms: number;
  launches: number;
}

export function totalForDay(usage: UsageDaily[], day: string): number {
  return usage.filter((u) => u.day === day).reduce((s, u) => s + u.total_foreground_ms, 0);
}

export function totalInRange(usage: UsageDaily[], fromDay: string, toDay: string): number {
  return usage.filter((u) => u.day >= fromDay && u.day <= toDay)
    .reduce((s, u) => s + u.total_foreground_ms, 0);
}

/** Totaux journaliers sur une liste de jours (ordre fourni). */
export function dailyTotals(usage: UsageDaily[], days: string[]): number[] {
  const map = new Map<string, number>();
  for (const u of usage) map.set(u.day, (map.get(u.day) ?? 0) + u.total_foreground_ms);
  return days.map((d) => map.get(d) ?? 0);
}

/** Répartition par catégorie sur un intervalle de jours. */
export function byCategory(usage: UsageDaily[], fromDay: string, toDay: string): Map<string, number> {
  const map = new Map<string, number>();
  for (const u of usage) {
    if (u.day < fromDay || u.day > toDay) continue;
    const cat = u.category ?? "other";
    map.set(cat, (map.get(cat) ?? 0) + u.total_foreground_ms);
  }
  return map;
}

/** Usage agrégé par app (tous appareils) sur un intervalle. Trié décroissant. */
export function byApp(usage: UsageDaily[], fromDay: string, toDay: string): AppUsage[] {
  const map = new Map<string, AppUsage>();
  for (const u of usage) {
    if (u.day < fromDay || u.day > toDay) continue;
    const cur = map.get(u.package_name) ?? {
      packageName: u.package_name, label: u.app_label, category: u.category, ms: 0, launches: 0,
    };
    cur.ms += u.total_foreground_ms;
    cur.launches += u.launch_count;
    if (!cur.label && u.app_label) cur.label = u.app_label;
    if (!cur.category && u.category) cur.category = u.category;
    map.set(u.package_name, cur);
  }
  return [...map.values()].sort((a, b) => b.ms - a.ms);
}

/** Variation en % entre deux valeurs (null si base nulle). */
export function pctDelta(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}
