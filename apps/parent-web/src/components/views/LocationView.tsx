import { useAlertSubjects } from "../../lib/alertSubjects";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, GEOFENCE_TRANSITION_LABEL, LOCATION_MODE_LABEL,
  geofenceColor, activeSos } from "../../lib/location";
import { GEOFENCE_TYPE_LABEL } from "../../lib/location";
import { isSosFixOf, locateAvailability, sosPositionState } from "../../lib/commands";
import { fmtAgo, fmtDateTime, fmtDuration, localDayKey } from "../../lib/format";
import { Bell, ChevronDown, Clock3, DoorOpen, LocateFixed, Map as MapIcon, MapPin, Maximize2, ShieldCheck, Siren, SlidersHorizontal } from "lucide-react";
import { EmptyState, ViewSkeleton, useClockTick } from "../Ui";
import { intervalShort } from "../CadencePicker";
import { LOCATION_DEFAULT_SEC, secToMinutes } from "../../lib/reports";
import { ic } from "../icons";
import { useI18n, Trans } from "../../i18n";
import { MapCanvas, type MapCircle, type MapFocus, type MapMarker } from "../map/MapCanvas";
import { PositionSharingCard } from "../map/PositionSharingCard";
import { PeriodPicker } from "../map/PeriodPicker";
import { TrackSteps, stepPoints, useStepTexts } from "../map/TrackSteps";
import { LocateStatus } from "../map/LocateStatus";
import { TripsHistoryCard } from "../map/TripsHistoryCard";
import { WhoIsWhere } from "../map/WhoIsWhere";
import { adressePourPosition } from "../../lib/adresses";
import { useStepValue } from "../../lib/navigationSteps";
import { periodRange, type Period as SharedPeriod } from "../../lib/periods";
import type { Child, LocationFix } from "../../lib/types";
import type { ChildIdentity } from "../../lib/childIdentityUi";
import { latestActiveDevice } from "../../lib/devices";
import { EraseBar, RowCheck } from "../EraseBar";
import { localDayPeriod, useEraseSelection } from "../../lib/historyErase";
import { useErased } from "../../lib/pageActions";
import { dayStillThere } from "../../lib/pageLogic";
import { useLocationDays, useLocationTrack } from "../../lib/locationPeriod";
import { COARSE_ACCURACY_M, locateSentence, useLocateRequest } from "../../lib/locateRequest";
import {
  byDevice, dayKeyOf, dayStart, fixesToTrack, gapThresholdMs, liveRereadDelayMs, locateAnswer, periodIsLive, periodOf, placeOf, retentionGap, runsOf,
  STOP_MIN_MS, stepsOf, tripsFromTrack, typicalIntervalMinutes, zoneRefs,
  type DayInfo, type Period, type Step, type TripSummary,
} from "../../lib/trajets";

/* =============================================================================
   LOT 3 — Vue « Localisation » : carte (Leaflet + OpenStreetMap), dernière
   position, zones de sécurité, historique de trajets. Live SOS via Realtime.
   TRANSPARENCE : positions de NOTRE app uniquement, jamais occultes, visibles de
   l'enfant. Le partage dépend du réglage (mode) piloté par le parent (plus bas
   sur cette page) et affiché à l'enfant dans « mes données ».

   Trajets par période (observation n° 15 du 27/12/2026) : un jour, une semaine,
   un mois ou deux dates, lus par location_track (migration 0109). Arrêts, trajets
   et trous sont calculés ici (lib/trajets.ts). Un serveur qui n'a pas encore ces
   fonctions : la page marche comme avant (« Récent » et les jours des 1 000
   dernières positions), sans message d'erreur.
   ============================================================================= */

// Horloge du bandeau SOS : 15 s.
const SOS_TICK_MS = 15_000;
// Position reçue mais pas encore lue (le téléphone répond, puis l'envoie) : relue toutes les 3 s, 5 fois.
const ANSWER_RETRY_MS = 3_000;
const ANSWER_RETRIES = 5;
// Au-delà, on ne dessine plus une pastille par position : le trait, les arrêts et les positions demandées suffisent.
const MAX_DOTS = 400;
// Jours listés d'emblée dans « Historique des positions » ; le reste à la demande.
const FIRST_DAYS = 14;

export function LocationView({ familyId, child, children, identities, viewerId, onOpenChild }: {
  familyId: string; child: Child; children: Child[];
  identities?: ReadonlyMap<string, ChildIdentity>;
  viewerId: string;
  /** Affiche la position de cet enfant seul. */
  onOpenChild: (childId: string) => void;
}) {
  const { t } = useI18n();
  const [everyone, setEveryone] = useStepValue("location.everyone", false, "filter");
  // « Qui est où » n'a de sens qu'à partir de deux enfants.
  if (children.length < 2) return <ChildLocation familyId={familyId} child={child} />;
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="seg who-seg" role="group" aria-label={t("views.location.who.choice")}>
        <button type="button" className={everyone ? "" : "on"} aria-pressed={!everyone} onClick={() => setEveryone(false)}>
          {child.display_name}
        </button>
        <button type="button" className={everyone ? "on" : ""} aria-pressed={everyone} onClick={() => setEveryone(true)}>
          {t("views.location.who.title")}
        </button>
      </div>
      {everyone
        ? <WhoIsWhere children={children} identities={identities} viewerId={viewerId}
            onOpenChild={(id) => { if (id === child.id) setEveryone(false); else onOpenChild(id); }} />
        : <ChildLocation familyId={familyId} child={child} />}
    </div>
  );
}

function ChildLocation({ familyId, child }: { familyId: string; child: Child }) {
  const { t, fmt, locale } = useI18n();
  const loc = useLocation(familyId, child.id);
  const days = useLocationDays(child.id);
  const texts = useStepTexts();
  const today = dayKeyOf(new Date());
  // Serveur d'avant la migration 0109 : jour choisi parmi ceux des positions chargées.
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  // Période choisie, pour CET enfant (P1 : « Aujourd'hui » par défaut, jamais reportée sur un autre).
  const [choice, setChoice] = useState<{ childId: string; period: Period | null }>(() => ({
    childId: child.id, period: periodOf("day", today),
  }));
  const [trackVersion, setTrackVersion] = useState(0);
  const [focus, setFocus] = useState<(MapFocus & { step: Step | null }) | null>(null);
  const [mapMoved, setMapMoved] = useState(false);
  const [recenterSeq, setRecenterSeq] = useState(0);
  const [fitAllSeq, setFitAllSeq] = useState(0);
  // P18 / P2 — Historique des trajets et étapes sur la carte (retour d'étape).
  const [tripsPeriod, setTripsPeriod] = useStepValue<SharedPeriod>("location.tripsPeriod", "today", "filter");
  const [tripsTrackVersion, setTripsTrackVersion] = useState(0);
  const [selectedTripKey, setSelectedTripKey] = useStepValue<string | null>("location.trip", null);
  const [selectedStepKey, setSelectedStepKey] = useStepValue<string | null>("location.step", null);
  // Lot B4 : adresse exacte cherchée UNIQUEMENT sur clic explicite du parent (« Afficher l'adresse exacte »).
  const [addressLookup, setAddressLookup] = useState<{
    key: string; state: "loading" | "ok" | "empty" | "error"; label?: string;
  } | null>(null);
  const addressAbort = useRef<AbortController | null>(null);
  const mapBox = useRef<HTMLDivElement | null>(null);

  const wanted = days.state === "ok"
    ? (choice.childId === child.id ? choice.period : periodOf("day", today))
    : null;
  const track = useLocationTrack(child.id, wanted, trackVersion);
  // Les deux fonctions arrivent ensemble ; si la seconde manque quand même, comme un serveur d'avant.
  const byPeriod = days.state === "ok" && !track.absent;
  const period = byPeriod ? wanted : null;
  const choosePeriod = (p: Period | null) => { setChoice({ childId: child.id, period: p }); setFocus(null); };

  const last = loc.fixes[0] ?? null;
  const sos = activeSos(loc.sos);
  // SOS actif : l'heure avance (« aucune position depuis … ») même sans nouvelle donnée.
  useClockTick(SOS_TICK_MS, sos != null);
  const sosPos = sos ? sosPositionState(sos, loc.fixes, Date.now()) : null;

  // Appareil ACTIF le plus récent (un ancien appareil non retiré ne doit pas
  // capter « Localiser maintenant »).
  const device = latestActiveDevice(loc.devices) ?? loc.devices[0] ?? null;
  // Partage coupé (réglage du parent) : le téléphone répondrait « partage désactivé ».
  const availability = locateAvailability(loc.settings);
  const zones = useMemo(() => zoneRefs(loc.geofences), [loc.geofences]);

  // --- Demande de position suivie jusqu'au compte rendu du téléphone (S6), puis sa réponse en clair ---
  const locate = useLocateRequest(familyId, child.id, device?.id ?? null, availability === "ok");
  const locateStatus = locate.view?.status ?? null;
  const answerFix = locate.requestedAt ? locateAnswer(loc.fixes, locate.requestedAt) : null;
  const answerId = answerFix?.id ?? null;
  const refreshLoc = loc.refresh;
  // Position envoyée : on relit les positions (au cas où le canal Realtime l'a manquée).
  useEffect(() => {
    if (locateStatus !== "acked" || answerId) return;
    void refreshLoc();
    let n = 0;
    const id = window.setInterval(() => { n += 1; void refreshLoc(); if (n >= ANSWER_RETRIES) window.clearInterval(id); }, ANSWER_RETRY_MS);
    return () => window.clearInterval(id);
  }, [locateStatus, answerId, refreshLoc]);
  // La position demandée est arrivée : retour à « Récent », et la carte se place dessus.
  useEffect(() => {
    if (!answerFix) return;
    setChoice({ childId: child.id, period: null });
    setSelectedDay(null);
    setFocus({ key: `answer-${answerFix.id}`, points: [{ lat: answerFix.latitude, lng: answerFix.longitude }], step: null });
  }, [answerId]);
  const answer = answerFix ? locateSentence(child.display_name, answerFix, zones) : null;
  const coarse = answerFix != null && (answerFix.accuracy_m ?? 0) > COARSE_ACCURACY_M && loc.settings?.high_accuracy !== true;

  // Jours des positions chargées (les 1 000 dernières), du plus récent au plus ancien : serveur d'avant.
  const loadedDays = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of loc.fixes) {
      const k = localDayKey(f.captured_at);
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [loc.fixes]);
  const loadedDayKeys = useMemo(() => loadedDays.map(([d]) => d), [loadedDays]);
  // Jour effacé : retour à « Récent » pour de bon (il ne se rouvre pas tout seul si une position arrive).
  const chosenDay = dayStillThere(selectedDay, loadedDayKeys);
  if (chosenDay !== selectedDay) setSelectedDay(chosenDay);
  const dayChips = days.state === "absent" || (days.state === "ok" && !byPeriod);

  // Relevés du jour sélectionné (sinon les 60 plus récents, tous confondus).
  const shown: LocationFix[] = useMemo(() => {
    if (selectedDay) {
      return loc.fixes.filter((f) => localDayKey(f.captured_at) === selectedDay)
        .slice().sort((a, b) => a.captured_at.localeCompare(b.captured_at));
    }
    return loc.fixes.slice(0, 60).slice().reverse();
  }, [loc.fixes, selectedDay]);

  // --- Période : arrêts, trajets et trous de chaque appareil --------------------------------
  const cadence = loc.settings?.mode === "periodic" ? loc.settings.periodic_interval_sec : null;
  const periodView = useMemo(() => {
    if (!period || !track.track) return null;
    const gapMs = gapThresholdMs(track.track.stepSec, cadence);
    const groups = byDevice(track.track).map((g) => ({
      device: g.device, points: g.points, steps: stepsOf(g.points, { gapMs, zones }), runs: runsOf(g.points, gapMs),
    }));
    const steps = groups.flatMap((g) => g.steps);
    return {
      groups, total: track.track.points.length, stepSec: track.track.stepSec, truncated: track.track.truncated,
      stops: steps.filter((s) => s.kind === "stop").length, moves: steps.filter((s) => s.kind === "move").length,
      intervalMin: typicalIntervalMinutes(track.track.points, gapMs, cadence, track.track.stepSec),
    };
  }, [period, track.track, cadence, zones]);
  const retention = loc.settings?.retention_days ?? 90;
  const notKept = period ? retentionGap(period, retention, today) : null;

  // Période qui contient aujourd'hui : une position qui arrive y a sa place. Sans relecture, la
  // journée d'aujourd'hui resterait figée à l'heure où elle a été ouverte, à côté de « Temps
  // réel ». Relue au plus une fois par 30 s, et pas plus souvent que le pas d'allègement.
  const periodKey = period ? `${period.from}|${period.to}` : null;
  const livePeriod = period != null && periodIsLive(period, today);
  const newestId = loc.fixes[0]?.id ?? null;
  const liveStep = track.track ? track.track.stepSec : null;   // null : période pas encore lue
  const live = useRef({ seen: newestId, readAt: 0, timer: 0 });
  useEffect(() => {
    const s = live.current;
    s.readAt = Date.now();   // la période vient d'être demandée
    return () => { window.clearTimeout(s.timer); s.timer = 0; };
  }, [child.id, periodKey]);
  useEffect(() => {
    const s = live.current;
    // Hors d'une période en cours, rien à relire : la position sera dans la prochaine lecture.
    if (!livePeriod) { s.seen = newestId; return; }
    // Lecture en route : on attend sa réponse pour savoir si la position y est.
    if (liveStep === null || newestId === s.seen) return;
    s.seen = newestId;
    if (newestId === null || s.timer) return;
    s.timer = window.setTimeout(() => {
      s.timer = 0;
      s.readAt = Date.now();
      setTrackVersion((n) => n + 1);
    }, liveRereadDelayMs(liveStep, s.readAt, Date.now()));
  }, [livePeriod, liveStep, newestId]);

  const circles: MapCircle[] = useMemo(() => loc.geofences.filter((g) => g.enabled).map((g) => ({
    id: g.id, lat: g.center_lat, lng: g.center_lng, radiusM: g.radius_m,
    color: geofenceColor(g.type),
    label: t("views.location.map.zoneLabel", { type: GEOFENCE_TYPE_LABEL[g.type], name: g.name, radius: g.radius_m }),
  })), [loc.geofences, locale]);

  // P16 — Cadrage de la carte : position actuelle au centre (vue récente et jour), trajet sur plusieurs jours.
  const isMultiDay = period != null && period.from !== period.to;
  const periodLastPoint = useMemo(() => {
    let best: { lat: number; lng: number; ms: number } | null = null;
    for (const g of periodView?.groups ?? []) {
      const p = g.points[g.points.length - 1];
      if (p && (!best || p.ms > best.ms)) best = { lat: p.lat, lng: p.lng, ms: p.ms };
    }
    return best;
  }, [periodView]);
  const currentPos = useMemo(() => (last ? { lat: last.latitude, lng: last.longitude } : null), [last]);
  const followPoint = useMemo(() => {
    if (isMultiDay) return currentPos ?? (periodLastPoint ? { lat: periodLastPoint.lat, lng: periodLastPoint.lng } : null);
    if (period) {
      if (periodIsLive(period, today) && last && localDayKey(last.captured_at) === today) {
        const lastMs = Date.parse(last.captured_at);
        if (!periodLastPoint || lastMs >= periodLastPoint.ms) return currentPos;
      }
      return periodLastPoint ? { lat: periodLastPoint.lat, lng: periodLastPoint.lng } : (periodIsLive(period, today) ? currentPos : null);
    }
    if (selectedDay) {
      const head = shown[shown.length - 1];
      return head ? { lat: head.latitude, lng: head.longitude } : null;
    }
    return currentPos;
  }, [isMultiDay, period, periodLastPoint, currentPos, last, today, selectedDay, shown]);

  const markers: MapMarker[] = useMemo(() => {
    const out: MapMarker[] = [];
    const spot = (date: string, accuracy: number | null) => ({ date: fmtDateTime(date), accuracy: Math.round(accuracy ?? 0) });
    if (period) {
      for (const g of periodView?.groups ?? []) {
        const dots = periodView!.total <= MAX_DOTS;
        g.points.forEach((p, i) => {
          const id = `p-${p.dev}-${p.ms}`;
          if (i === g.points.length - 1) {
            // Dernière position de la période, pour cet appareil.
            out.push({ id, lat: p.lat, lng: p.lng, color: p.src === "sos" ? "var(--danger)" : "var(--primary)",
              kind: p.src === "sos" ? "sos" : "position",
              label: t(p.src === "sos" ? "views.location.map.sosPositionLabel" : "views.location.map.positionLabel", spot(p.at, p.acc)) });
          } else if (p.src === "sos") {
            out.push({ id, lat: p.lat, lng: p.lng, color: "var(--danger)", kind: "dot", label: t("views.location.map.sosPositionLabel", spot(p.at, p.acc)) });
          } else if (p.src === "on_demand") {
            out.push({ id, lat: p.lat, lng: p.lng, color: "var(--series-3)", kind: "dot", label: t("views.location.map.requestedDotLabel", spot(p.at, p.acc)) });
          } else if (dots) {
            out.push({ id, lat: p.lat, lng: p.lng, color: "var(--series-1)", kind: "dot", label: t("views.location.map.traceDotLabel", spot(p.at, p.acc)) });
          }
        });
        for (const s of g.steps) {
          if (s.kind === "stop") out.push({ id: s.key, lat: s.lat, lng: s.lng, color: "var(--series-5)", kind: "stop", label: texts.label(s) });
        }
      }
      // D09 : repère « position actuelle » distinct et daté quand le point visé n'est pas
      // dans le tracé affiché (ex. avant la relecture de 30 s, ou recentrage depuis une période passée),
      // jamais relié au trajet.
      if (last && followPoint === currentPos) {
        const lastMs = Date.parse(last.captured_at);
        const inTrack = (periodView?.groups ?? []).some((g) =>
          g.points.some((p) => Math.abs(p.ms - lastMs) <= 1000
            && Math.abs(p.lat - last.latitude) < 1e-5
            && Math.abs(p.lng - last.longitude) < 1e-5),
        );
        if (!inTrack) {
          const isSos = sos != null && isSosFixOf(sos, last);
          out.push({
            id: `current-${last.id}`,
            lat: last.latitude,
            lng: last.longitude,
            color: isSos ? "var(--danger)" : "var(--c-accent)",
            kind: "current",
            label: t(isSos ? "views.location.map.sosPositionLabel" : "views.location.map.currentPositionLabel", spot(last.captured_at, last.accuracy_m)),
          });
        }
      }
    } else {
      // Trace : points intermédiaires en pastilles discrètes.
      shown.forEach((f, i) => {
        const isLastOfTrace = i === shown.length - 1;
        if (isLastOfTrace) return; // le dernier est rendu comme « position »
        out.push({
          id: f.id, lat: f.latitude, lng: f.longitude, color: "var(--series-1)",
          kind: "dot", label: t("views.location.map.traceDotLabel", spot(f.captured_at, f.accuracy_m)),
        });
      });
      // Dernière position connue (du trajet affiché, ou globale). Marquée « SOS »
      // seulement si c'est vraiment une position diffusée pendant ce SOS.
      const head = selectedDay ? shown[shown.length - 1] : last;
      if (head) {
        const headIsSos = sos != null && isSosFixOf(sos, head);
        out.push({
          id: `pos-${head.id}`, lat: head.latitude, lng: head.longitude,
          color: headIsSos ? "var(--danger)" : "var(--primary)",
          kind: headIsSos ? "sos" : "position",
          label: t(headIsSos ? "views.location.map.sosPositionLabel" : "views.location.map.positionLabel", spot(head.captured_at, head.accuracy_m)),
        });
      }
    }
    // Lieu désigné dans la liste (ou position demandée qui vient d'arriver) : un anneau autour.
    if (focus && focus.points.length === 1) {
      out.push({ id: `focus-${focus.key}`, lat: focus.points[0].lat, lng: focus.points[0].lng, color: "var(--primary)", kind: "focus",
        label: focus.step ? texts.label(focus.step) : answer ?? "" });
    }
    return out;
  }, [shown, last, selectedDay, sos, locale, period, periodView, focus, answer, followPoint, currentPos]);

  // --- P18 : Historique des trajets (positions déjà gardées, sans appel extérieur) ---------
  const tripsRange = useMemo(() => periodRange(tripsPeriod, today), [tripsPeriod, today]);
  const oldestLoadedMs = useMemo(() => {
    const oldest = loc.fixes[loc.fixes.length - 1];
    return oldest ? Date.parse(oldest.captured_at) : NaN;
  }, [loc.fixes]);
  const todayCoveredLocally = tripsPeriod === "today"
    && (loc.fixes.length < 1000 || (!Number.isNaN(oldestLoadedMs) && oldestLoadedMs < dayStart(today).getTime()));
  const sameAsMapPeriod = period != null && period.from === tripsRange.from && period.to === tripsRange.to;
  const tripsRpcPeriod: Period | null = useMemo(() => {
    if (!byPeriod || todayCoveredLocally || sameAsMapPeriod) return null;
    return { kind: "custom", from: tripsRange.from, to: tripsRange.to };
  }, [byPeriod, todayCoveredLocally, sameAsMapPeriod, tripsRange.from, tripsRange.to]);
  const tripsTrackRpc = useLocationTrack(child.id, tripsRpcPeriod, trackVersion + tripsTrackVersion);
  // D11 : l'historique des trajets se rafraîchit selon SA propre période si elle contient
  // aujourd'hui, même quand la carte affiche une période passée ou « Récent » (délai ≥ 30 s).
  const tripsPeriodKey = tripsRpcPeriod ? `${tripsRpcPeriod.from}|${tripsRpcPeriod.to}` : null;
  const tripsLive = tripsRpcPeriod != null && periodIsLive(tripsRpcPeriod, today);
  const tripsLiveStep = tripsTrackRpc.track ? tripsTrackRpc.track.stepSec : null;
  const tripsLiveRef = useRef({ seen: newestId, readAt: 0, timer: 0 });
  useEffect(() => {
    const s = tripsLiveRef.current;
    s.readAt = Date.now();
    return () => { window.clearTimeout(s.timer); s.timer = 0; };
  }, [child.id, tripsPeriodKey]);
  useEffect(() => {
    const s = tripsLiveRef.current;
    if (!tripsLive) { s.seen = newestId; return; }
    if (tripsLiveStep === null || newestId === s.seen) return;
    s.seen = newestId;
    if (newestId === null || s.timer) return;
    s.timer = window.setTimeout(() => {
      s.timer = 0;
      s.readAt = Date.now();
      setTripsTrackVersion((n) => n + 1);
    }, liveRereadDelayMs(tripsLiveStep, s.readAt, Date.now()));
  }, [tripsLive, tripsLiveStep, newestId]);
  const tripsSourceTrack = useMemo(() => {
    if (sameAsMapPeriod && track.track) return track.track;
    if (tripsRpcPeriod && !tripsTrackRpc.absent) return tripsTrackRpc.track;
    return fixesToTrack(loc.fixes, tripsRange.from, tripsRange.to);
  }, [sameAsMapPeriod, track.track, tripsRpcPeriod, tripsTrackRpc.absent, tripsTrackRpc.track, loc.fixes, tripsRange.from, tripsRange.to]);
  const tripsHistory = useMemo(() => (
    tripsSourceTrack ? tripsFromTrack(tripsSourceTrack, { cadenceSec: cadence, zones }) : []
  ), [tripsSourceTrack, cadence, zones]);
  const selectedTrip = useMemo(
    () => (selectedTripKey ? tripsHistory.find((tr) => tr.key === selectedTripKey) ?? null : null),
    [selectedTripKey, tripsHistory],
  );
  const tripShows = useRef(0);
  const showHistoryTrip = (trip: TripSummary) => {
    tripShows.current += 1;
    setSelectedTripKey(trip.key);
    setFocus({ key: `${trip.key}#${tripShows.current}`, points: trip.path, step: null });
    mapBox.current?.scrollIntoView({ block: "nearest" });
  };
  useEffect(() => {
    if (selectedTripKey === null) {
      setFocus((cur) => (cur && cur.key.startsWith("trip-") ? null : cur));
    }
  }, [selectedTripKey]);

  // Un trait par suite de positions : jamais par-dessus un trou, jamais d'un appareil à l'autre.
  const paths = useMemo(() => {
    const base = period
      ? (periodView?.groups ?? []).flatMap((g) => g.runs.filter((r) => r.length > 1).map((r) => r.map(({ lat, lng }) => ({ lat, lng }))))
      : [shown.map((f) => ({ lat: f.latitude, lng: f.longitude }))];
    return selectedTrip ? [...base, selectedTrip.path] : base;
  }, [period, periodView, shown, selectedTrip]);

  // Lot B4 : point ciblé pour « Afficher l'adresse exacte » (point/arrêt choisi, ou dernier point
  // réellement affiché). D07 : jamais la position actuelle quand elle n'est pas dans la période ou
  // le jour affiché — le bouton disparaît s'il n'y a aucun point à viser.
  const addressTarget = useMemo(() => {
    if (focus && focus.points.length === 1) {
      const p = focus.points[0];
      return { key: `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`, lat: p.lat, lng: p.lng };
    }
    let base: { lat: number; lng: number } | null = null;
    if (period) {
      if (!isMultiDay) {
        if (periodLastPoint && followPoint) base = followPoint;
        else if (last && localDayKey(last.captured_at) === period.from) base = currentPos;
      }
    } else if (selectedDay) {
      const head = shown[shown.length - 1];
      base = head ? { lat: head.latitude, lng: head.longitude } : null;
    } else {
      base = currentPos;
    }
    if (base) return { key: `${base.lat.toFixed(5)},${base.lng.toFixed(5)}`, lat: base.lat, lng: base.lng };
    return null;
  }, [focus, period, isMultiDay, periodLastPoint, followPoint, currentPos, last, selectedDay, shown]);

  useEffect(() => () => { addressAbort.current?.abort(); }, []);

  async function lookupExactAddress() {
    if (!addressTarget) return;
    addressAbort.current?.abort();
    const ctrl = new AbortController();
    addressAbort.current = ctrl;
    const key = addressTarget.key;
    setAddressLookup({ key, state: "loading" });
    const result = await adressePourPosition(addressTarget.lat, addressTarget.lng, ctrl.signal);
    if (ctrl.signal.aborted) return;
    if (result === null) setAddressLookup({ key, state: "error" });
    else if (result === "") setAddressLookup({ key, state: "empty" });
    else setAddressLookup({ key, state: "ok", label: result });
  }

  // Chaque appui replace la carte, même sur la ligne déjà désignée (la carte a pu être déplacée).
  const shows = useRef(0);
  const prevSelectedStepRef = useRef<string | null>(selectedStepKey);
  const showStep = (step: Step) => {
    shows.current += 1;
    prevSelectedStepRef.current = step.key;
    setSelectedStepKey(step.key);
    setFocus({ key: `${step.key}#${shows.current}`, points: stepPoints(step), step });
    // Petit écran : la carte est plus haut que la liste.
    mapBox.current?.scrollIntoView({ block: "nearest" });
  };
  // D08 : un recadrage explicite (« Recentrer » / « Tout voir ») retire toute sélection
  // d'arrêt ou de trajet afin qu'une relecture ultérieure ne ramène jamais sur l'ancien arrêt.
  const clearSelection = () => {
    prevSelectedStepRef.current = null;
    setFocus(null);
    setSelectedStepKey(null);
    setSelectedTripKey(null);
  };
  useEffect(() => {
    if (selectedStepKey === null) {
      prevSelectedStepRef.current = null;
      setFocus((cur) => (cur?.step ? null : cur));
      return;
    }
    const found = (periodView?.groups ?? []).flatMap((g) => g.steps).find((s) => s.key === selectedStepKey);
    if (!found) {
      // D06 : la relecture confirme que l'étape n'existe plus (jour effacé) : on vide la
      // sélection, son anneau et la cible d'adresse exacte. Jamais pendant une lecture.
      if (period && !track.loading && track.track !== null && !track.error) {
        prevSelectedStepRef.current = null;
        setSelectedStepKey(null);
        setFocus((cur) => (cur?.step ? null : cur));
      }
      return;
    }
    // D08 : ne recadrer sur une étape que sur un choix explicite du parent (ou navigation d'historique),
    // jamais lors d'une simple relecture alors que la carte a été déplacée ou recadrée.
    if (prevSelectedStepRef.current === selectedStepKey) return;
    prevSelectedStepRef.current = selectedStepKey;
    setFocus((cur) => {
      if (cur?.step?.key === found.key) return cur;
      shows.current += 1;
      return { key: `${found.key}#${shows.current}`, points: stepPoints(found), step: found };
    });
  }, [selectedStepKey, periodView, period, track.loading, track.track, track.error]);

  // LOT 25 — effacement : positions par JOUR (période locale), entrées et sorties par ligne.
  const [allDays, setAllDays] = useState(false);
  // Tant que le serveur n'a pas répondu (ou s'il n'a pas la fonction) : les jours des positions chargées, comme avant.
  const listed: DayInfo[] = useMemo(() => (days.state === "ok" ? days.days
    : loadedDays.map(([day, count]) => ({ day, count, firstAt: null, lastAt: null }))),
  [days.state, days.days, loadedDays]);
  const listedShown = days.state === "ok" && !allDays ? listed.slice(0, FIRST_DAYS) : listed;
  const dayKeys = useMemo(() => listedShown.map((d) => d.day), [listedShown]);
  const daySel = useEraseSelection(dayKeys);
  const { watch } = useAlertSubjects();
  const eventsShown = loc.events.slice(0, 20);
  const zoneSel = useEraseSelection(eventsShown.map((e) => e.id));
  const reloadDays = days.reload;
  const reloadLoc = loc.reload;
  // Les jours et la période affichée sont relus : ce qui est effacé ne reste nulle part à l'écran.
  const positions = useErased(useCallback(() => {
    void reloadDays();
    setTrackVersion((n) => n + 1);
    return reloadLoc();
  }, [reloadDays, reloadLoc]));
  const passages = useErased(loc.reload);
  const settingsDrawerRef = useRef<HTMLDetailsElement>(null);

  if (loc.loading) return <ViewSkeleton compact />;

  const openSettingsAndFocus = (getTarget: () => HTMLElement | null) => {
    if (settingsDrawerRef.current) settingsDrawerRef.current.open = true;
    const target = getTarget();
    target?.focus();
    target?.scrollIntoView({ block: "center" });
  };

  const hasHours = listed.some((d) => d.firstAt && d.lastAt);
  const deviceName = (id: string | null) => {
    const d = loc.devices.find((x) => x.id === id);
    return d ? d.label ?? d.model ?? d.platform : t("views.location.steps.otherDevice");
  };

  const notRead = t("views.location.drawers.notRead");
  const lastPlace = last ? placeOf({ lat: last.latitude, lng: last.longitude }, zones) : null;
  const heroSubtitle = !loc.fixesRead
    ? notRead
    : last
      ? [
        ...(lastPlace?.kind === "inside" ? [lastPlace.zone.name] : []),
        fmtAgo(last.captured_at),
        ...(last.accuracy_m != null ? [t("views.location.drawers.heroAccuracy", { accuracy: Math.round(last.accuracy_m) })] : []),
        ...(last.battery_level != null ? [t("views.location.drawers.heroBattery", { level: last.battery_level })] : []),
      ].join(" · ")
      : t("views.location.locateCardHint", { name: child.display_name });

  const settingsMode = loc.settings?.mode ?? "off";
  const settingsRetention = loc.settings?.retention_days ?? 90;
  const settingsAccuracy = t(loc.settings?.high_accuracy ? "views.location.drawers.accuracyHighShort" : "views.location.drawers.accuracyBalancedShort");
  const settingsSummary = !loc.settingsRead
    ? notRead
    : settingsMode === "periodic"
      ? t("views.location.drawers.settingsSummaryPeriodic", {
        interval: intervalShort(secToMinutes(loc.settings?.periodic_interval_sec ?? LOCATION_DEFAULT_SEC)),
        days: settingsRetention,
        accuracy: settingsAccuracy,
      })
      : settingsMode === "on_demand"
        ? t("views.location.drawers.settingsSummaryOnDemand", { days: settingsRetention, accuracy: settingsAccuracy })
        : t("views.location.drawers.settingsSummaryOff", { days: settingsRetention });

  const firstDay = listed[0] ?? null;
  const historySummary = !loc.fixesRead
    ? notRead
    : firstDay && firstDay.count != null
      ? t("views.location.drawers.historySummaryDay", {
        day: fmt.date(new Date(firstDay.day + "T00:00:00"), { weekday: "long", day: "numeric", month: "short" }),
        count: firstDay.count,
      })
      : t("views.location.drawers.historySummaryEmpty");

  const todayZoneEvents = loc.events.filter((e) => localDayKey(e.occurred_at) === today);
  const zonesBadge = loc.eventsRead && todayZoneEvents.length > 0
    ? t("views.location.drawers.zonesTodayBadge", { count: todayZoneEvents.length })
    : null;
  const zonesSummary = !loc.eventsRead
    ? notRead
    : loc.events.length === 0
      ? t("views.location.drawers.zonesSummaryEmpty")
      : loc.events.slice(0, 2).map((e) => {
        const zName = e.geofence_name ?? loc.geofences.find((g) => g.id === e.geofence_id)?.name ?? t("views.location.events.deletedZone");
        return t("views.location.drawers.zoneEntry", { zone: zName, time: fmt.time(e.occurred_at) });
      }).join(" · ");

  return (
    <div className="stack" style={{ gap: 16 }}>
      {/* Un SOS en cours reste tout en haut, jamais caché. */}
      {sos && (
        <div className="card sos-banner" role="alert">
          <Siren {...ic} style={{ color: "var(--c-danger)", verticalAlign: "middle", marginInlineEnd: 8 }} />
          <span className="dot-pulse" />
          <Trans k="views.location.sos.title" tags={{ strong: (c) => <strong>{c}</strong> }}
            params={{ ago: fmtAgo(sos.started_at) }} />{" "}
          <span className="muted"><Trans k="views.location.sos.hint" tags={{ b: (c) => <b>{c}</b> }} /></span>
          {sosPos && (
            <>
              <p className="small" aria-live="off" style={{ margin: "8px 0 0" }}>
                {sosPos.lastAt
                  ? t("views.location.sos.lastFix", { ago: fmtAgo(sosPos.lastAt), time: fmt.time(sosPos.lastAt) })
                  : t("views.location.sos.noFixYet")}
              </p>
              {sosPos.state === "silent" && (
                <p className="msg error" style={{ margin: "8px 0 0" }}>
                  {t("views.location.sos.silent", { duration: fmtDuration(sosPos.silentMs) })}
                </p>
              )}
              {sosPos.state === "window_over" && (
                <p className="muted small" style={{ margin: "8px 0 0" }}>{t("views.location.sos.windowOver")}</p>
              )}
            </>
          )}
        </div>
      )}

      {loc.error && (
        <div className="msg error row between" style={{ gap: 10 }} role="alert" data-testid="location-read-error">
          <span>{loc.error}</span>
          <button type="button" className="ghost" onClick={() => void loc.reload()}>{t("common.retry")}</button>
        </div>
      )}

      {/* Bloc principal toujours ouvert : « Où est … ? », « Demander la position », carte et adresse exacte (Audit #11, r11). */}
      <section className="card location-hero-card" data-testid="location-locate-card" aria-labelledby="loc-ask-title" ref={positions.kept}>
        <h2 className="visually-hidden">{t("views.location.map.title")}</h2>
        <div className="location-hero-head">
          <div style={{ minWidth: 0 }}>
            <h2 id="loc-ask-title" style={{ margin: 0 }}>{t("views.location.locateCardTitle", { name: child.display_name })}</h2>
            <p className="card-sub" style={{ margin: "4px 0 0" }}>
              {loc.live && <><span className="dot-live" aria-label={t("views.location.map.realtime")} /></>}
              {heroSubtitle}
            </p>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {/* Jamais « disabled » pendant sa propre demande : il garde sa place et le focus. */}
            <button type="button" className="primary location-hero-btn" disabled={!device || availability !== "ok"} aria-busy={locate.busy}
              onClick={() => void locate.request()}
              aria-describedby={availability !== "ok" ? "locate-off-hint" : undefined}
              title={!device ? t("views.location.map.noDevice") : ""}>
              <MapPin {...ic} size={18} />{t("views.location.map.requestCheckIn")}
            </button>
          </div>
        </div>
        {availability !== "ok" && (
          <p id="locate-off-hint" className="card-sub" style={{ margin: "0 0 10px" }}>
            {t("views.location.locateSharingOff", { name: child.display_name })}
          </p>
        )}
        <LocateStatus locate={locate} answer={answer} />
        {coarse && locateStatus === "acked" && <p className="card-sub" style={{ marginTop: 6 }}>{t("views.location.answer.coarse")}</p>}

        {(markers.length > 0 || circles.length > 0) && (
          <div className="map-controls" style={{ justifyContent: "flex-end", marginBottom: 8 }}>
            {!isMultiDay && mapMoved && followPoint && (
              <button type="button" className="ghost" data-testid="map-recenter" data-help="map_recenter"
                onClick={() => { clearSelection(); setRecenterSeq((n) => n + 1); }}>
                <LocateFixed {...ic} size={17} />{t("views.location.map.recenter")}
              </button>
            )}
            {isMultiDay && followPoint && (
              <button type="button" className="ghost" data-testid="map-recenter" data-help="map_recenter_current"
                onClick={() => { clearSelection(); setRecenterSeq((n) => n + 1); }}>
                <LocateFixed {...ic} size={17} />{t("views.location.map.recenterCurrent")}
              </button>
            )}
            <button type="button" className="ghost" data-testid="map-fit-all" data-help="map_fit_all"
              onClick={() => { clearSelection(); setFitAllSeq((n) => n + 1); }}>
              <Maximize2 {...ic} size={17} />{t("views.location.map.fitAll")}
            </button>
          </div>
        )}

        {loc.fixesRead && loc.fixes.length === 0 && circles.length === 0 && !period ? (
          <EmptyState icon={MapIcon} title={t("views.location.map.emptyTitle")}
            hint={t("views.location.map.emptyHint")} />
        ) : (
          <div className="map-frame" ref={mapBox}>
            <MapCanvas markers={markers} circles={circles} paths={paths} focus={focus} height={420}
              framing={isMultiDay ? "fitTrack" : "followPosition"}
              followPoint={followPoint}
              onUserMove={setMapMoved}
              recenterTrigger={recenterSeq}
              fitAllTrigger={fitAllSeq}
              resetKey={`${child.id}|${period ? `${period.from}|${period.to}` : selectedDay ?? "recent"}`} />
          </div>
        )}

        {addressTarget && (
          <div className="address-on-demand" data-testid="exact-address-bar">
            <div className="location-address-bar">
              <button type="button" className="ghost" aria-busy={addressLookup?.key === addressTarget.key && addressLookup.state === "loading"}
                title={t("views.location.exactAddress.hint")}
                onClick={() => void lookupExactAddress()}>
                <MapPin {...ic} size={17} />
                {t("views.location.exactAddress.button")}
              </button>
              <span className="muted small">{t("views.location.drawers.heroTransparent", { name: child.display_name })}</span>
            </div>
            {addressLookup?.key === addressTarget.key && (
              <p className={addressLookup.state === "error" ? "msg error" : "small"} role="status"
                data-testid="exact-address-result" style={{ margin: "8px 0 0" }}>
                {addressLookup.state === "loading" ? t("views.location.exactAddress.loading")
                  : addressLookup.state === "ok" ? t("views.location.exactAddress.found", { address: addressLookup.label ?? "" })
                    : addressLookup.state === "empty" ? t("views.location.exactAddress.notFound")
                      : t("views.location.exactAddress.error")}
              </p>
            )}
          </div>
        )}

        {byPeriod && (days.days.length > 0 || period) && (
          <div style={{ marginTop: 14 }}>
            <PeriodPicker period={period} today={today} onChange={choosePeriod} />
            {!period && <p className="muted small" style={{ marginTop: 8, marginBottom: 0 }}>{t("views.location.period.recentHint")}</p>}
          </div>
        )}
        {period && (
          <div className="period-result" data-testid="period-result">
            {track.error ? (
              <p className="msg error" role="alert">
                {t("views.location.period.failed", { error: track.error })}{" "}
                <button type="button" className="link" onClick={track.retry}>{t("common.retry")}</button>
              </p>
            ) : !periodView ? (
              <p className="muted small" role="status">{t("views.location.period.loading")}</p>
            ) : (
              <p className="muted small" role="status" aria-busy={track.loading}>
                {periodView.total === 0 ? t("views.location.period.empty")
                  : [t("views.location.period.summaryPoints", { count: periodView.total }),
                    t("views.location.period.summaryStops", { count: periodView.stops }),
                    t("views.location.period.summaryMoves", { count: periodView.moves })].join(" · ")}
              </p>
            )}
            {notKept && (
              <div className="note" data-testid="retention-note">
                <div>
                  <p style={{ margin: 0 }}>
                    {t("views.location.period.retention", {
                      count: retention, date: fmt.date(dayStart(notKept.firstKept), { day: "numeric", month: "long", year: "numeric" }),
                    })}{" "}
                    {t("views.location.period.retentionFuture")}
                  </p>
                  <button type="button" className="link"
                    onClick={() => openSettingsAndFocus(() => document.getElementById("location-retention"))}>
                    {t("views.location.period.retentionButton")}
                  </button>
                </div>
              </div>
            )}
            {periodView && periodView.stepSec > 0 && periodView.total > 0 && (
              <p className="muted small">{t("views.location.period.thinned", { minutes: Math.round(periodView.stepSec / 60) })}</p>
            )}
            {periodView?.truncated && <p className="muted small">{t("views.location.period.truncated")}</p>}
            {periodView && periodView.total > 0 && (
              <>
                <h3 className="trip-title">{t("views.location.steps.title")}</h3>
                <p className="muted small" style={{ marginTop: 0 }}>{t("views.location.steps.hint")}</p>
                {periodView.intervalMin != null && periodView.intervalMin > STOP_MIN_MS / 60_000 && (
                  <p className="muted small" data-testid="steps-interval-hint" style={{ marginTop: 0 }}>
                    {t("views.location.steps.intervalHint", { minutes: periodView.intervalMin })}{" "}
                    <button type="button" className="link" data-help="location_frequency"
                      onClick={() => openSettingsAndFocus(() =>
                        document.querySelector<HTMLElement>("#location-frequency select") ?? document.getElementById("location-mode"),
                      )}>
                      {t("views.location.steps.intervalButton")}
                    </button>
                  </p>
                )}
                {periodView.groups.map((g, n) => (
                  <section key={g.device ?? n} aria-label={periodView.groups.length > 1 ? deviceName(g.device) : undefined}>
                    {periodView.groups.length > 1 && <p className="trip-device">{deviceName(g.device)}</p>}
                    <TrackSteps key={periodKey} steps={g.steps} dayHeadings={period.from !== period.to} shownKey={focus?.step?.key ?? null} onShow={showStep} />
                  </section>
                ))}
              </>
            )}
          </div>
        )}

        {dayChips && loadedDays.length > 0 && (
          <>
            <div className="seg" style={{ marginTop: 14, flexWrap: "wrap" }}>
              <button type="button" className={selectedDay === null ? "on" : ""} aria-pressed={selectedDay === null} onClick={() => setSelectedDay(null)}>
                {t("views.location.map.recent")}
              </button>
              {loadedDays.slice(0, 7).map(([d, n]) => (
                <button type="button" key={d} className={selectedDay === d ? "on" : ""} aria-pressed={selectedDay === d} onClick={() => setSelectedDay(d)}>
                  {t("views.location.map.dayChip", {
                    count: n, day: fmt.date(new Date(d + "T00:00:00"), { weekday: "short", day: "numeric", month: "short" }),
                  })}
                </button>
              ))}
            </div>
            <p className="muted small" style={{ marginTop: 8, marginBottom: 0 }}>
              {selectedDay
                ? t("views.location.map.dayTrace", { count: shown.length })
                : t("views.location.map.recentHint")}
            </p>
          </>
        )}
      </section>

      {/* Tiroir 1 : Réglages du partage de position */}
      <details ref={settingsDrawerRef} id="location-settings-drawer" className="card filter-drawer scroll-anchor" data-testid="location-drawer-settings">
        <summary className="filter-drawer-summary">
          <span className="tile-ic tone-accent" aria-hidden="true"><SlidersHorizontal {...ic} /></span>
          <span className="filter-drawer-txt">
            <strong>{t("views.location.drawers.settingsTitle")}</strong>
            <span className="small muted">{settingsSummary}</span>
          </span>
          <ChevronDown {...ic} className="filter-drawer-chev" />
        </summary>
        <div className="filter-drawer-body location-drawer-stack">
          <PositionSharingCard child={child} loc={loc} />
          <div className="banner info">
            <span className="banner-ic"><ShieldCheck {...ic} /></span>
            <div>
              <strong>{t("views.location.transparency.title")}</strong>{" "}
              <span className="muted"><Trans k="views.location.transparency.body"
                tags={{ b: (c) => <b>{c}</b> }}
                params={{
                  mode: loc.settings ? LOCATION_MODE_LABEL[loc.settings.mode] : t("views.location.transparency.defaultMode"),
                  count: loc.settings?.retention_days ?? 90,
                }} /></span>
            </div>
          </div>
        </div>
      </details>

      {/* Tiroir 2 : Historique des positions et trajets */}
      <details id="location-history-drawer" className="card filter-drawer scroll-anchor" data-testid="location-drawer-history">
        <summary className="filter-drawer-summary">
          <span className="tile-ic tone-accent" aria-hidden="true"><Clock3 {...ic} /></span>
          <span className="filter-drawer-txt">
            <strong>{t("views.location.drawers.historyTitle")}</strong>
            <span className="small muted">{historySummary}</span>
          </span>
          <ChevronDown {...ic} className="filter-drawer-chev" />
        </summary>
        <div className="filter-drawer-body location-drawer-stack">
          {(listed.length > 0 || positions.erased) && (
            <div className="card" id="positions-history" {...positions.page}>
              <h2>{t("erase.positionsTitle")} <span className="muted small" style={{ whiteSpace: "normal" }}>{t("erase.positionsSub")}</span></h2>
              <EraseBar kind="locations" familyId={familyId} child={child} sel={daySel} itemLabel="days"
                toScope={(ids) => ({ periods: ids.map(localDayPeriod) })} onErased={positions.onErased} />
              {listed.length > 0 && <div className="tbl-wrap"><table className="tbl compact">
                <thead><tr><th className="col-check"><span className="visually-hidden">{t("erase.selectAll")}</span></th>
                  <th>{t("erase.colDay")}</th>{hasHours && <th>{t("erase.colHours")}</th>}<th>{t("erase.colCount")}</th></tr></thead>
                <tbody>
                  {listedShown.map(({ day: d, count: n, firstAt, lastAt }) => {
                    const label = fmt.date(new Date(d + "T00:00:00"), { weekday: "long", day: "numeric", month: "long" });
                    return (
                      <tr key={d}>
                        <td className="col-check"><RowCheck sel={daySel} id={d}
                          label={n != null ? t("erase.dayRow", { day: label, count: n }) : label} /></td>
                        <td>{label}</td>
                        {hasHours && (
                          <td className="muted" data-label={t("common.cellLabel", { label: t("erase.colHours") })}>
                            {firstAt && lastAt ? t("views.location.steps.span", { from: fmt.time(firstAt), to: fmt.time(lastAt) }) : t("common.none")}
                          </td>
                        )}
                        <td className="muted" data-label={t("common.cellLabel", { label: t("erase.colCount") })}>{n ?? t("common.none")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table></div>}
              {days.state === "ok" && listed.length > FIRST_DAYS && (
                <button type="button" className="link" onClick={() => setAllDays((v) => !v)}>
                  {allDays ? t("common.showLess") : t("common.showMore", { count: listed.length - FIRST_DAYS })}
                </button>
              )}
            </div>
          )}

          <TripsHistoryCard
            period={tripsPeriod}
            onPeriodChange={(next) => { setTripsPeriod(next); }}
            trips={tripsHistory}
            loading={tripsRpcPeriod !== null && tripsTrackRpc.loading}
            error={tripsRpcPeriod !== null ? tripsTrackRpc.error : null}
            onRetry={tripsRpcPeriod !== null ? tripsTrackRpc.retry : undefined}
            selectedKey={selectedTripKey}
            onSelectTrip={showHistoryTrip}
          />
        </div>
      </details>

      {/* Tiroir 3 : Arrivées et départs des zones */}
      <details id="location-zones-drawer" className="card filter-drawer scroll-anchor" data-testid="location-drawer-zones">
        <summary className="filter-drawer-summary">
          <span className="tile-ic tone-accent" aria-hidden="true"><Bell {...ic} /></span>
          <span className="filter-drawer-txt">
            <strong>{t("views.location.drawers.zonesTitle")}</strong>
            <span className="small muted">{zonesSummary}</span>
          </span>
          {zonesBadge && <span className="badge neutral filter-drawer-badge" data-testid="location-zones-badge">{zonesBadge}</span>}
          <ChevronDown {...ic} className="filter-drawer-chev" />
        </summary>
        <div className="filter-drawer-body location-drawer-stack">
          <div className="card" {...passages.page}>
            <h2>{t("views.location.events.title")} <span className="muted small">{t("views.location.events.titleHint")}</span></h2>
            {(loc.events.length > 0 || passages.erased) && (
              <EraseBar kind="zones" familyId={familyId} child={child} sel={zoneSel} onErased={passages.onErased} />
            )}
            {loc.eventsRead && loc.events.length === 0 ? (
              <EmptyState icon={DoorOpen} title={t("views.location.events.emptyTitle")}
                hint={t("views.location.events.emptyHint")} />
            ) : loc.events.length > 0 ? (
              <div className="tbl-wrap"><table className="tbl compact">
                <thead><tr><th className="col-check"><span className="visually-hidden">{t("erase.selectAll")}</span></th><th>{t("views.location.events.colEvent")}</th><th>{t("views.location.events.colZone")}</th><th>{t("views.location.events.colWhen")}</th></tr></thead>
                <tbody>
                  {eventsShown.map((e) => (
                    <tr key={e.id} ref={e.transition === "dwell" ? undefined : watch({ kind: e.transition === "enter" ? "zone_enter" : "zone_exit", child: e.child_id, id: e.id, device: e.device_id, at: e.created_at })}>
                      <td className="col-check"><RowCheck sel={zoneSel} id={e.id} label={fmtDateTime(e.occurred_at)} /></td>
                      <td><span className={`pill ${e.transition === "enter" ? "in" : e.transition === "exit" ? "out" : ""}`}>
                        {GEOFENCE_TRANSITION_LABEL[e.transition]}</span></td>
                      <td data-label={t("common.cellLabel", { label: t("views.location.events.colZone") })}>{e.geofence_name
                        ?? loc.geofences.find((g) => g.id === e.geofence_id)?.name
                        ?? t("views.location.events.deletedZone")}</td>
                      <td className="muted" data-label={t("common.cellLabel", { label: t("views.location.events.colWhen") })}>{fmtDateTime(e.occurred_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            ) : null}
          </div>
        </div>
      </details>
    </div>
  );
}
