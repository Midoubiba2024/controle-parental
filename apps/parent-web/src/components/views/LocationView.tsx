import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, requestLocate, readLocateCommand, GEOFENCE_TRANSITION_LABEL, LOCATION_MODE_LABEL,
  geofenceColor, activeSos, type LocateCommand } from "../../lib/location";
import { GEOFENCE_TYPE_LABEL } from "../../lib/location";
import { commandPollDelay, commandView, isOpenCommand, isSosFixOf, locateAvailability, reportArrivalMs, sosPositionState } from "../../lib/commands";
import { fmtAgo, fmtDateTime, fmtDuration, localDayKey } from "../../lib/format";
import { Crosshair, DoorOpen, House, Map as MapIcon, MapPin, Radio, ShieldCheck, Siren } from "lucide-react";
import { Tile, EmptyState, ViewSkeleton, useClockTick } from "../Ui";
import { ic } from "../icons";
import { useI18n, Trans } from "../../i18n";
import { MapCanvas, type MapCircle, type MapMarker } from "../map/MapCanvas";
import { PositionSharingCard } from "../map/PositionSharingCard";
import type { Child, LocationFix } from "../../lib/types";
import { latestActiveDevice } from "../../lib/devices";
import { EraseBar, RowCheck } from "../EraseBar";
import { localDayPeriod, useEraseSelection } from "../../lib/historyErase";
import { useErased } from "../../lib/pageActions";
import { dayStillThere } from "../../lib/pageLogic";

/* =============================================================================
   LOT 3 — Vue « Localisation » : carte (Leaflet + OpenStreetMap), dernière
   position, zones de sécurité, historique de trajets. Live SOS via Realtime.
   TRANSPARENCE : positions de NOTRE app uniquement, jamais occultes, visibles de
   l'enfant. Le partage dépend du réglage (mode) piloté par le parent (plus bas
   sur cette page) et affiché à l'enfant dans « mes données ».
   ============================================================================= */

// Suivi d'une demande de position (S6), jusqu'à un statut final ou la date limite : relue toutes
// les 2 s pendant ses 2 premières minutes, comme les autres commandes, puis toutes les 5 s. Jamais
// plus lentement que ces 5 s : l'âge de la demande se compte avec l'horloge de l'ordinateur du
// parent, qui peut avancer sur celle du serveur. Page cachée : nouvel essai 5 s plus tard.
// Horloge du bandeau SOS : 15 s.
const LOCATE_POLL_MS = 5_000;
const SOS_TICK_MS = 15_000;

interface TrackedLocate { childId: string; cmd: LocateCommand; fetchedAt: number }

export function LocationView({ familyId, child }: { familyId: string; child: Child }) {
  const { t, fmt, locale } = useI18n();
  const loc = useLocation(familyId, child.id);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const last = loc.fixes[0] ?? null;
  const sos = activeSos(loc.sos);
  // SOS actif : l'heure avance (« aucune position depuis … ») même sans nouvelle donnée.
  useClockTick(SOS_TICK_MS, sos != null);
  const sosPos = sos ? sosPositionState(sos, loc.fixes, Date.now()) : null;

  // --- Demande de position suivie jusqu'au compte rendu du téléphone (S6) ------
  const [locate, setLocate] = useState<TrackedLocate | null>(null);
  const [locateTick, setLocateTick] = useState(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Une demande suivie n'est jamais affichée sous le prénom d'un autre enfant.
  const tracked = locate && locate.childId === child.id ? locate : null;
  const locateView = tracked ? commandView(tracked.cmd, Date.now(), tracked.fetchedAt) : null;
  const locateOpen = locateView != null && isOpenCommand(locateView.status);
  useEffect(() => {
    if (!tracked || !locateOpen) return;
    const hidden = document.visibilityState !== "visible";
    const delay = hidden ? LOCATE_POLL_MS
      : Math.min(LOCATE_POLL_MS, commandPollDelay([tracked.cmd], Date.now(), tracked.fetchedAt) ?? LOCATE_POLL_MS);
    const id = window.setTimeout(() => {
      // Page cachée : on attend (nouvel essai 5 s plus tard).
      if (document.visibilityState !== "visible") { setLocateTick((n) => n + 1); return; }
      const startedAt = Date.now();
      void readLocateCommand(tracked.cmd.id).then((row) => {
        if (!mounted.current) return;
        if (row) setLocate((cur) => (cur && cur.cmd.id === row.id ? { ...cur, cmd: row, fetchedAt: startedAt } : cur));
        setLocateTick((n) => n + 1);
      });
    }, delay);
    return () => window.clearTimeout(id);
  }, [tracked, locateOpen, locateTick]);
  // Position envoyée : on relit les positions (au cas où le canal Realtime l'a manquée).
  const locateStatus = locateView?.status ?? null;
  const refreshLoc = loc.refresh;
  useEffect(() => {
    if (locateStatus === "acked") void refreshLoc();
  }, [locateStatus, refreshLoc]);
  // Partage coupé (réglage du parent) : le téléphone répondrait « partage désactivé ».
  const availability = locateAvailability(loc.settings);

  // Jours disponibles (trajets), du plus récent au plus ancien.
  const days = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of loc.fixes) {
      const k = localDayKey(f.captured_at);
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [loc.fixes]);
  const dayKeys = useMemo(() => days.map(([d]) => d), [days]);
  // Jour effacé : retour à « Récent » pour de bon (il ne se rouvre pas tout seul si une position arrive).
  const chosenDay = dayStillThere(selectedDay, dayKeys);
  if (chosenDay !== selectedDay) setSelectedDay(chosenDay);

  // Relevés du jour sélectionné (sinon les 60 plus récents, tous confondus).
  const shown: LocationFix[] = useMemo(() => {
    if (selectedDay) {
      return loc.fixes.filter((f) => localDayKey(f.captured_at) === selectedDay)
        .slice().sort((a, b) => a.captured_at.localeCompare(b.captured_at));
    }
    return loc.fixes.slice(0, 60).slice().reverse();
  }, [loc.fixes, selectedDay]);

  const circles: MapCircle[] = useMemo(() => loc.geofences.filter((g) => g.enabled).map((g) => ({
    id: g.id, lat: g.center_lat, lng: g.center_lng, radiusM: g.radius_m,
    color: geofenceColor(g.type),
    label: t("views.location.map.zoneLabel", { type: GEOFENCE_TYPE_LABEL[g.type], name: g.name, radius: g.radius_m }),
  })), [loc.geofences, locale]);

  const markers: MapMarker[] = useMemo(() => {
    const out: MapMarker[] = [];
    // Trace : points intermédiaires en pastilles discrètes.
    shown.forEach((f, i) => {
      const isLastOfTrace = i === shown.length - 1;
      if (isLastOfTrace) return; // le dernier est rendu comme « position »
      out.push({
        id: f.id, lat: f.latitude, lng: f.longitude, color: "var(--series-1)",
        kind: "dot", label: t("views.location.map.traceDotLabel", { date: fmtDateTime(f.captured_at), accuracy: Math.round(f.accuracy_m ?? 0) }),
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
        label: t(headIsSos ? "views.location.map.sosPositionLabel" : "views.location.map.positionLabel",
          { date: fmtDateTime(head.captured_at), accuracy: Math.round(head.accuracy_m ?? 0) }),
      });
    }
    return out;
  }, [shown, last, selectedDay, sos, locale]);

  const path = useMemo(() => shown.map((f) => ({ lat: f.latitude, lng: f.longitude })), [shown]);

  // Appareil ACTIF le plus récent (un ancien appareil non retiré ne doit pas
  // capter « Localiser maintenant »).
  const device = latestActiveDevice(loc.devices) ?? loc.devices[0] ?? null;

  async function doLocate() {
    if (!device || availability !== "ok") return;
    setBusy(true); setMsg(null);
    // Début de la requête : la ligne renvoyée est au moins aussi récente.
    const startedAt = Date.now();
    const { error, command } = await requestLocate(familyId, child.id, device.id);
    setBusy(false);
    if (error || !command) { setMsg(error); setLocate(null); return; }
    setLocate({ childId: child.id, cmd: command, fetchedAt: startedAt });
  }

  // LOT 25 — effacement : positions par JOUR (période locale), entrées et sorties par ligne.
  const daySel = useEraseSelection(dayKeys);
  const eventsShown = loc.events.slice(0, 20);
  const zoneSel = useEraseSelection(eventsShown.map((e) => e.id));
  const positions = useErased(loc.reload);
  const passages = useErased(loc.reload);

  if (loc.loading) return <ViewSkeleton compact />;

  return (
    <div className="stack" style={{ gap: 20 }}>
      {loc.error && <p className="msg error">{loc.error}</p>}

      <div className="banner info">
        <span className="banner-ic"><ShieldCheck {...ic} /></span>
        <div>
        <strong>{t("views.location.transparency.title")}</strong>{" "}
        <span className="muted"><Trans k="views.location.transparency.body"
          tags={{ b: (c) => <b>{c}</b> }}
          params={{
            mode: loc.settings ? LOCATION_MODE_LABEL[loc.settings.mode] : t("views.location.transparency.defaultMode"),
            count: loc.settings?.retention_days ?? 30,
          }} /></span>
        </div>
      </div>

      {sos && (
        <div className="card sos-banner" role="alert">
          <Siren {...ic} style={{ color: "var(--c-danger)", verticalAlign: "middle", marginInlineEnd: 8 }} />
          <span className="dot-pulse" />
          <Trans k="views.location.sos.title" tags={{ strong: (c) => <strong>{c}</strong> }}
            params={{ ago: fmtAgo(sos.started_at) }} />{" "}
          <span className="muted"><Trans k="views.location.sos.hint" tags={{ b: (c) => <b>{c}</b> }} /></span>
          {sosPos && (
            <>
              {/* Heure de la dernière position SOS : mise à jour fréquente, non annoncée. */}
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

      <div className="grid cols-4">
        <Tile label={t("views.location.tiles.lastPosition")} icon={MapPin} tone="accent"
          value={last ? fmtAgo(last.captured_at) : t("common.none")} />
        <Tile label={t("views.location.tiles.accuracy")} icon={Crosshair} tone="plum"
          value={last?.accuracy_m != null ? t("views.location.tiles.accuracyValue", { accuracy: Math.round(last.accuracy_m) }) : t("common.none")} />
        <Tile label={t("views.location.tiles.zones")} icon={House} tone="sand"
          value={loc.geofences.filter((g) => g.enabled).length} />
        <Tile label={t("views.location.tiles.realtime")} icon={Radio} tone={loc.live ? "sage" : "neutral"}
          value={loc.live ? t("views.location.tiles.connected") : t("views.location.tiles.pollingFallback")} />
      </div>

      <div className="card" ref={positions.kept}>
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>{t("views.location.map.title")}</h2>
          <div className="row" style={{ gap: 8 }}>
            {loc.live && <span className="muted small"><span className="dot-live" />{t("views.location.map.realtime")}</span>}
            <button disabled={busy || !device || availability !== "ok" || locateOpen} onClick={doLocate}
              aria-describedby={availability !== "ok" ? "locate-off-hint" : undefined}
              title={!device ? t("views.location.map.noDevice") : ""}>
              <MapPin {...ic} size={18} />{busy ? t("common.busy") : t("views.location.map.requestCheckIn")}
            </button>
          </div>
        </div>
        {availability !== "ok" && (
          <p id="locate-off-hint" className="card-sub" style={{ marginTop: 0 }}>
            {t("views.location.locateSharingOff", { name: child.display_name })}
          </p>
        )}
        {msg && <p className="msg error" style={{ marginTop: 0 }}>{msg}</p>}
        {/* Suivi honnête de la demande : statut réel et, le cas échéant, la raison ; envoyée, ce qui
            va se passer, sans promettre l'instant ; réponse arrivée, son heure. */}
        {tracked && locateView && (
          <p className={`msg${locateView.tone === "warn" ? " error" : ""}`} role="status" style={{ marginTop: 0 }}>
            <span className="badge">{t(`views.rules.instantControl.commandStatus.${locateView.status}`)}</span>{" "}
            {locateView.reason
              ? t(`views.rules.instantControl.result.${locateView.reason}`)
              : locateView.status === "pending"
                ? t("views.location.checkInRequested", { time: fmt.time(tracked.cmd.expires_at) })
                : t(`views.location.locateStatus.${locateView.status}`)}
            {locateView.status === "acked" && (
              <>{" "}{t("views.location.locateAnsweredAt", { time: fmt.time(reportArrivalMs(tracked.cmd, tracked.fetchedAt)) })}</>
            )}
          </p>
        )}

        {loc.fixes.length === 0 && circles.length === 0 ? (
          <EmptyState icon={MapIcon} title={t("views.location.map.emptyTitle")}
            hint={t("views.location.map.emptyHint")} />
        ) : (
          <div className="map-frame"><MapCanvas markers={markers} circles={circles} path={path} height={440} /></div>
        )}

        {days.length > 0 && (
          <>
            <div className="seg" style={{ marginTop: 14, flexWrap: "wrap" }}>
              <button type="button" className={selectedDay === null ? "on" : ""} aria-pressed={selectedDay === null} onClick={() => setSelectedDay(null)}>
                {t("views.location.map.recent")}
              </button>
              {days.slice(0, 7).map(([d, n]) => (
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
      </div>

      <PositionSharingCard child={child} loc={loc} />

      {(days.length > 0 || positions.erased) && (
        <div className="card" id="positions-history" {...positions.page}>
          <h2>{t("erase.positionsTitle")} <span className="muted small" style={{ whiteSpace: "normal" }}>{t("erase.positionsSub")}</span></h2>
          <EraseBar kind="locations" familyId={familyId} child={child} sel={daySel} itemLabel="days"
            toScope={(ids) => ({ periods: ids.map(localDayPeriod) })} onErased={positions.onErased} />
          {days.length > 0 && <div className="tbl-wrap"><table className="tbl compact">
            <thead><tr><th className="col-check"><span className="visually-hidden">{t("erase.selectAll")}</span></th>
              <th>{t("erase.colDay")}</th><th>{t("erase.colCount")}</th></tr></thead>
            <tbody>
              {days.map(([d, n]) => {
                const label = fmt.date(new Date(d + "T00:00:00"), { weekday: "long", day: "numeric", month: "long" });
                return (
                  <tr key={d}>
                    <td className="col-check"><RowCheck sel={daySel} id={d} label={t("erase.dayRow", { day: label, count: n })} /></td>
                    <td>{label}</td>
                    <td className="muted" data-label={t("common.cellLabel", { label: t("erase.colCount") })}>{n}</td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>}
        </div>
      )}

      <div className="card" {...passages.page}>
        <h2>{t("views.location.events.title")} <span className="muted small">{t("views.location.events.titleHint")}</span></h2>
        {(loc.events.length > 0 || passages.erased) && (
          <EraseBar kind="zones" familyId={familyId} child={child} sel={zoneSel} onErased={passages.onErased} />
        )}
        {loc.events.length === 0 ? (
          <EmptyState icon={DoorOpen} title={t("views.location.events.emptyTitle")}
            hint={t("views.location.events.emptyHint")} />
        ) : (
          <div className="tbl-wrap"><table className="tbl compact">
            <thead><tr><th className="col-check"><span className="visually-hidden">{t("erase.selectAll")}</span></th><th>{t("views.location.events.colEvent")}</th><th>{t("views.location.events.colZone")}</th><th>{t("views.location.events.colWhen")}</th></tr></thead>
            <tbody>
              {eventsShown.map((e) => (
                <tr key={e.id}>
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
        )}
      </div>
    </div>
  );
}
