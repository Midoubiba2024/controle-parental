import { Fragment, useEffect, useState } from "react";
import { useFocusOnMount, useReturnFocus } from "../../lib/focus";
import { useReloadHold } from "../../lib/reloadHold";
import {
  useLocation, saveGeofence, deleteGeofence, enableGeofence,
  ackSos, resolveSos, acknowledgeAlert, EXPECTED_DAYS_DEFAULT, GEOFENCE_TYPE_LABEL, geofenceColor,
} from "../../lib/location";
import { useActions, useErased } from "../../lib/pageActions";
import { atMost, newId } from "../../lib/pageLogic";
import { fmtAgo, fmtDateTime, fmtDuration } from "../../lib/format";
import { SOS_FOLLOW_MAX_MS, sosNoLongerFollowed } from "../../lib/sosWatch";
import { isSosFixOf, sosPositionState } from "../../lib/commands";
import type { CSSProperties, ReactNode } from "react";
import { BatteryLow, Check, House, LifeBuoy, MapPin, Plus, School, Siren, Trash2 } from "lucide-react";
import { EmptyState, ViewSkeleton, useClockTick } from "../Ui";
import { ActionError } from "../ActionError";
import { SettingCheck } from "../SettingCheck";
import { ic } from "../icons";
import { Trans, useI18n, t as tr } from "../../i18n";
import { MapCanvas, type MapCircle, type MapMarker } from "../map/MapCanvas";
import { SosDetails } from "../SosDetails";
import { EraseBar, RowCheck } from "../EraseBar";
import { useEraseSelection } from "../../lib/historyErase";
import type { Child, Geofence, GeofenceType, LocationMode, LocationSettings, SosEvent } from "../../lib/types";
import { CadencePicker } from "../CadencePicker";
import { LOCATION_BATTERY_WARN_SEC, LOCATION_DEFAULT_SEC, LOCATION_MAX_SEC, LOCATION_MIN_SEC, locationCadenceApplication, minutesToSec, secToMinutes } from "../../lib/reports";
import { DOW_LABELS, DOW_ORDER, dowBit, dowMaskHas, dowMaskLabel, hhmmToMinutes, minutesToHHMM } from "../../lib/rules";
import { useDeviceReportState } from "../../lib/refreshReport";

/* =============================================================================
   LOT 3 — Vue « Sécurité / SOS » : épisodes SOS (position live, accusé « aide en
   route » E6), alertes de sécurité (batterie faible D7), édition des zones de
   sécurité (geofences D4/D5) et réglage du partage de position (graduation âge).
   ============================================================================= */

export function SecurityView({ familyId, child, focusSos }: { familyId: string; child: Child; focusSos?: string | null }) {
  const { t, fmt } = useI18n();
  const loc = useLocation(familyId, child.id);
  // LOT 20 — fiche d'un SOS de l'historique ouverte (lien d'un SMS / WhatsApp : ?sos=…).
  const [detailsId, setDetailsId] = useState<string | null>(focusSos ?? null);
  useEffect(() => { if (focusSos) setDetailsId(focusSos); }, [focusSos]);

  // LOT 25 — sélection de l'historique SOS (seuls les épisodes clos sont effaçables).
  const closedSosIds = loc.sos.filter((s) => s.status === "resolved").map((s) => s.id);
  const sosSel = useEraseSelection(closedSosIds);
  const { erased, onErased, page: history } = useErased(loc.reload);

  if (loc.loading) return <ViewSkeleton compact />;

  const openSos = loc.sos.filter((s) => s.status !== "resolved");

  return (
    <div className="stack" style={{ gap: 20 }}>
      {loc.error && <p className="msg error">{loc.error}</p>}

      {openSos.map((s) => <SosBanner key={s.id} sos={s} loc={loc} childName={child.display_name} />)}

      <SettingsCard child={child} loc={loc} />

      <ZonesCard familyId={familyId} child={child} loc={loc} />

      <AlertsCard familyId={familyId} child={child} loc={loc} />

      <div className="card" id="sos-history" {...history}>
        <h2>{t("views.security.history.title")}</h2>
        {(loc.sos.length > 0 || erased) && (
          <EraseBar kind="sos" familyId={familyId} child={child} sel={sosSel} onErased={onErased} />
        )}
        {loc.sos.length === 0 ? (
          <EmptyState icon={LifeBuoy} title={t("views.security.history.emptyTitle")}
            hint={t("views.security.history.emptyHint")} />
        ) : (
          <div className="tbl-wrap"><table className="tbl compact">
            <thead><tr><th className="col-check"><span className="visually-hidden">{t("erase.selectAll")}</span></th><th>{t("views.security.history.colStatus")}</th><th>{t("views.security.history.colPeriod")}</th><th>{t("views.security.history.colDetails")}</th></tr></thead>
            <tbody>
              {loc.sos.map((s) => (
                <Fragment key={s.id}>
                <tr>
                  <td className="col-check"><RowCheck sel={sosSel} id={s.id}
                    label={fmtDateTime(s.started_at)}
                    protectedReason={s.status === "resolved" ? null : t("erase.protectedSos")} /></td>
                  <td><span className={`pill ${s.status === "resolved" ? "" : "blocked"}`}>{sosStatusLabel(s)}</span></td>
                  <td className="muted" data-label={t("common.cellLabel", { label: t("views.security.history.colPeriod") })}>
                    {s.ended_at
                      ? t("views.security.history.range", { start: fmtDateTime(s.started_at), end: sameDay(s.started_at, s.ended_at) ? fmt.time(s.ended_at) : fmtDateTime(s.ended_at) })
                      : t("views.security.history.ongoing", { start: fmtDateTime(s.started_at) })}
                  </td>
                  <td>
                    <button type="button" className="ghost" aria-expanded={detailsId === s.id}
                      onClick={() => setDetailsId(detailsId === s.id ? null : s.id)}>
                      {t(detailsId === s.id ? "views.security.history.hideDetails" : "views.security.history.showDetails")}
                    </button>
                  </td>
                </tr>
                {detailsId === s.id && (
                  <tr><td colSpan={4}>
                    <SosDetails sosId={s.id} open={s.status !== "resolved"} childId={child.id} familyId={familyId} childName={child.display_name} />
                  </td></tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
    </div>
  );
}

function sosStatusLabel(s: SosEvent): string {
  return tr(`views.security.sosStatus.${s.status}`);
}

/* ------------------------------ Bandeau SOS actif ----------------------- */
/** Relecture du SOS après une réponse : au-delà, la page dit ce qu'elle sait déjà. */
const REREAD_MAX_MS = 5_000;

type SosButton = "ackButton" | "resolveButton";

function SosBanner({ sos, loc, childName }: {
  sos: SosEvent;
  loc: ReturnType<typeof useLocation>;
  childName: string;
}) {
  const { t, fmt } = useI18n();
  // Propre à ce SOS, un suivi par bouton : « Appeler », l'autre bouton et les autres SOS restent utilisables.
  const sending = useActions();
  const [notReread, setNotReread] = useState<SosButton | null>(null);   // envoi accepté, relecture en échec
  /**
   * « Envoi… » s'arrête dès la réponse à l'écriture, ou après 10 s. L'état affiché vient toujours
   * d'une relecture, jamais du bouton. Refusé : déjà fait (`done`) par quelqu'un d'autre n'est pas une erreur.
   */
  function send(button: SosButton, write: typeof ackSos, done: (status: SosEvent["status"]) => boolean) {
    const reread = () => atMost(loc.refresh(), REREAD_MAX_MS, null);
    let accepted = false;
    void sending.run(button, async () => {
      const { error } = await write(sos.id);
      accepted = !error;
      if (accepted) return { error: null };
      const now = (await reread())?.find((s) => s.id === sos.id);
      return { error: now && done(now.status) ? null : error };
    }, () => { void reread().then((read) => setNotReread(accepted && !read ? button : null)); });   // sans retenir « Envoi… »
  }
  // Un échec part avec son bouton : « Aide en route » n'est plus proposé une fois l'accusé relu.
  const buttons: SosButton[] = sos.status === "active" ? ["ackButton", "resolveButton"] : ["resolveButton"];
  const failed = buttons.flatMap((button) => {
    const message = sending.errorOf(button) ?? (notReread === button ? t("views.security.banner.notReread") : null);
    return message ? [t("common.failedFor", { what: t(`views.security.banner.${button}`), message })] : [];
  });
  // L'heure avance (« aucune position depuis … ») même sans nouvelle donnée.
  useClockTick(15_000, true);
  // Positions diffusées pendant CET épisode (source sos, même appareil, après son démarrage).
  const liveFixes = loc.fixes
    .filter((f) => isSosFixOf(sos, f))
    .slice().sort((a, b) => a.captured_at.localeCompare(b.captured_at));
  // Plus aucune position depuis 2 min (ou diffusion terminée) : on le dit, au lieu
  // d'annoncer une « diffusion en direct ».
  const pos = sosPositionState(sos, loc.fixes, Date.now());
  // Vraie position SOS si disponible ; sinon on affiche, EN NEUTRE, la dernière
  // position connue AVANT le SOS (ne jamais la faire passer pour une position SOS).
  const liveHead = liveFixes[liveFixes.length - 1] ?? null;
  const head = liveHead ?? loc.fixes[0] ?? null;
  const isLive = liveHead != null;

  const markers: MapMarker[] = head
    ? [{
        id: `sos-${head.id}`, lat: head.latitude, lng: head.longitude,
        color: isLive ? "var(--danger)" : "var(--muted)",
        kind: isLive ? "sos" : "position",
        label: isLive
          ? t("views.security.banner.sosPositionLabel", { date: fmtDateTime(head.captured_at) })
          : t("views.security.banner.lastKnownBeforeSosLabel", { date: fmtDateTime(head.captured_at) }),
      }]
    : [];
  const path = liveFixes.map((f) => ({ lat: f.latitude, lng: f.longitude }));

  return (
    <div className="card sos-banner" role="alert">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div><Siren {...ic} style={{ color: "var(--c-danger)", verticalAlign: "middle", marginInlineEnd: 8 }} /><span className="dot-pulse" /><strong style={{ fontSize: "1.05rem" }}>{t("views.security.banner.title", { status: sosStatusLabel(sos) })}</strong>
          <div className="muted small">{sos.message
            ? t("views.security.banner.triggeredWithMessage", { ago: fmtAgo(sos.started_at), date: fmtDateTime(sos.started_at), message: sos.message })
            : t("views.security.banner.triggered", { ago: fmtAgo(sos.started_at), date: fmtDateTime(sos.started_at) })}</div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {buttons.includes("ackButton") && (
            <button aria-busy={sending.busy("ackButton")} title={t("views.security.banner.ackTitle")}
              onClick={() => send("ackButton", ackSos, (status) => status !== "active")}>
              <Check {...ic} size={18} />{t("views.security.banner.ackButton")}
            </button>
          )}
          <button className="ghost" aria-busy={sending.busy("resolveButton")}
            onClick={() => send("resolveButton", resolveSos, (status) => status === "resolved")}>{t("views.security.banner.resolveButton")}</button>
          {/* Place gardée : rien ne se décale sous le doigt pendant l'envoi. */}
          <span className="muted small" aria-live="off"
            style={{ visibility: buttons.some(sending.busy) ? undefined : "hidden" }}>
            {t("views.security.extras.status.sending")}
          </span>
        </div>
      </div>
      {failed.map((text) => <p key={text} className="msg error action-error">{text}</p>)}
      {/* LOT 14 — état RÉEL : notification partie ? « Aide en route » apparu sur l'écran
          allumé de l'enfant ? Sinon, conseil d'appeler (SOS de plus de 2 h : plus suivi). */}
      <p className="muted small" style={{ margin: "10px 0 0" }}>
        {sos.notified_at ? t("views.security.banner.notifiedAt", { time: fmt.time(sos.notified_at) }) : t("views.security.banner.notNotified")}
        {sos.status === "acked" && sos.ack_shown_at
          ? <> {t("views.security.banner.ackShown", { name: childName, time: fmt.time(sos.ack_shown_at) })}</>
          : sosNoLongerFollowed(sos.started_at)
            ? <> {t("views.security.banner.notFollowed", { name: childName, duration: fmt.duration(SOS_FOLLOW_MAX_MS) })}</>
            : sos.status === "acked" && <> {t("views.security.banner.ackPending", { name: childName })}</>}
      </p>
      {(sos.repress_count ?? 0) > 0 && (
        <p className="tone-warn" data-testid="sos-repress" style={{ margin: "6px 0 0" }}>
          <strong>{t("views.security.banner.repressed", {
            name: childName, count: sos.repress_count ?? 0,
            time: sos.last_repress_at ? fmt.time(sos.last_repress_at) : t("common.none"),
          })}</strong>
        </p>
      )}
      {head ? (
        <div style={{ marginTop: 12 }}>
          <div className="map-frame"><MapCanvas markers={markers} path={path} height={300} /></div>
          <p className="muted small" style={{ marginBottom: 0 }}>
            {isLive
              ? t(loc.live && pos.state === "receiving" ? "views.security.banner.liveCaptionStreaming" : "views.security.banner.liveCaption",
                { ago: fmtAgo(head.captured_at), accuracy: Math.round(head.accuracy_m ?? 0) })
              : t("views.security.banner.noSosPositionCaption",
                { ago: fmtAgo(head.captured_at), accuracy: Math.round(head.accuracy_m ?? 0) })}
          </p>
        </div>
      ) : (
        <p className="muted small" style={{ marginBottom: 0 }}>{t("views.security.banner.waitingFirstPosition")}</p>
      )}
      {pos.state === "silent" && (
        <p className="msg error" style={{ marginBottom: 0 }}>
          {t("views.location.sos.silent", { duration: fmtDuration(pos.silentMs) })}
        </p>
      )}
      {pos.state === "window_over" && (
        <p className="muted small" style={{ marginBottom: 0 }}>{t("views.location.sos.windowOver")}</p>
      )}
      {/* LOT 20 — messages de l'enfant, SMS / WhatsApp envoyés, « Appeler <prénom> ». */}
      <div style={{ marginTop: 14 }}>
        <SosDetails sosId={sos.id} open childId={sos.child_id} familyId={sos.family_id} childName={childName} />
      </div>
    </div>
  );
}

/* ------------------------------ Réglage du partage ---------------------- */
function SettingsCard({ child, loc }: { child: Child; loc: ReturnType<typeof useLocation> }) {
  const { t } = useI18n();
  const s = loc.settings;
  // LOT 15 (W2) : sans réglage, la position est désactivée (défaut serveur, 0052).
  const mode: LocationMode = s?.mode ?? "off";
  // Repère par âge : jeune enfant → périodique OK ; (pré)ado → privilégier le
  // check-in à la demande (CNIL : autonomie croissante, moins intrusif).
  const suggestPeriodic = child.age_profile === "young_child";
  // Revue N5 : « appliqué » seulement sur accusé de chaque téléphone actif (0061).
  const requestedSec = s?.periodic_interval_sec ?? LOCATION_DEFAULT_SEC;
  const [tick, setTick] = useState(0);
  const states = useDeviceReportState(mode === "periodic" ? child.id : null, `${tick}:${requestedSec}`);
  const application = mode !== "periodic" ? null
    : locationCadenceApplication(requestedSec, loc.devices.filter((d) => !d.revoked_at).map((d) => d.id), states);
  // En attente : relecture toutes les 5 s pendant une minute.
  useEffect(() => {
    if (application !== "pending") return;
    let n = 0;
    const id = window.setInterval(() => { n += 1; setTick((x) => x + 1); if (n >= 12) window.clearInterval(id); }, 5_000);
    return () => window.clearInterval(id);
  }, [application, requestedSec]);

  return (
    <div className="card">
      <h2>{t("views.security.settings.title")} <span className="muted small">{t("views.security.settings.titleHint")}</span></h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        {suggestPeriodic
          ? t("views.security.settings.youngChildAdvice")
          : t("views.security.settings.teenAdvice")}
      </p>
      <div className="row settings-row" style={{ gap: 18, flexWrap: "wrap" }}>
        <SettingSelect loc={loc} column="mode" label={t("views.security.settings.modeLabel")} value={mode}
          patch={(v) => ({ mode: v as LocationMode })}>
          <option value="off">{t("views.security.settings.modeOff")}</option>
          <option value="on_demand">{t(!suggestPeriodic ? "views.security.settings.modeOnDemandRecommended" : "views.security.settings.modeOnDemand")}</option>
          <option value="periodic">{t(suggestPeriodic ? "views.security.settings.modePeriodicRecommended" : "views.security.settings.modePeriodic")}</option>
        </SettingSelect>

        {mode === "periodic" && (
          // LOT 17 : mêmes choix que les relevés (1 à 60 min, personnalisé jusqu'à 6 h) ;
          // plancher serveur 60 s (0057), avertissement batterie sous 5 min.
          <div className="stack" style={{ gap: 8 }}>
            <CadencePicker label={t("views.security.settings.frequencyLabel")}
              minutes={secToMinutes(s?.periodic_interval_sec ?? LOCATION_DEFAULT_SEC)}
              min={secToMinutes(LOCATION_MIN_SEC)} max={secToMinutes(LOCATION_MAX_SEC)}
              batteryWarnBelow={secToMinutes(LOCATION_BATTERY_WARN_SEC)}
              busy={loc.busy("periodic_interval_sec")}
              onSave={(m, field) => loc.save("periodic_interval_sec", { periodic_interval_sec: minutesToSec(m) }, field)} />
            <ActionError text={loc.errorOf("periodic_interval_sec")} />
          </div>
        )}
        {application === "applied" && (
          <p className="msg ok" style={{ margin: 0, alignSelf: "center" }}>{t("views.security.settings.frequencyApplied")}</p>
        )}
        {application === "pending" && (
          <p className="muted small" role="status" style={{ margin: 0, alignSelf: "center" }}>{t("views.security.settings.frequencyPending")}</p>
        )}

        <SettingSelect loc={loc} column="retention_days" label={t("views.security.settings.retentionLabel")} value={s?.retention_days ?? 30}
          patch={(v) => ({ retention_days: Number(v) })}>
          <option value={7}>{t("views.security.settings.retentionDays", { days: 7 })}</option>
          <option value={30}>{t("views.security.settings.retentionDays", { days: 30 })}</option>
          <option value={90}>{t("views.security.settings.retentionDays", { days: 90 })}</option>
        </SettingSelect>

        <SettingSelect loc={loc} column="high_accuracy" label={t("views.security.settings.accuracyLabel")} value={s?.high_accuracy ? "high" : "balanced"}
          patch={(v) => ({ high_accuracy: v === "high" })}>
          <option value="balanced">{t("views.security.settings.accuracyBalanced")}</option>
          <option value="high">{t("views.security.settings.accuracyHigh")}</option>
        </SettingSelect>
      </div>
    </div>
  );
}

/** Liste d'un réglage de position : change tout de suite, s'enregistre seule, échec juste dessous. */
function SettingSelect({ loc, column, label, value, patch, children }: {
  loc: ReturnType<typeof useLocation>;
  column: keyof LocationSettings;
  label: string;
  value: string | number;
  patch: (value: string) => Partial<LocationSettings>;
  children: ReactNode;
}) {
  return (
    <div className="fld">
      <label className="fld">
        {label}
        <select value={value} aria-busy={loc.busy(column)} onChange={(e) => loc.save(column, patch(e.target.value), e.target)}>
          {children}
        </select>
      </label>
      <ActionError text={loc.errorOf(column)} />
    </div>
  );
}

/* ------------------------------ Zones de sécurité ----------------------- */
function ZonesCard({ familyId, child, loc }: {
  familyId: string; child: Child;
  loc: ReturnType<typeof useLocation>;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState<{ zone: Geofence | null } | null>(null);   // zone nulle : nouvelle zone
  const zones = useActions();
  // Formulaire fermé : le focus et l'écran reviennent en haut de la carte.
  const opener = useReturnFocus<HTMLButtonElement>(editing !== null);
  // Réglage « Alertes de zones » : indisponible tant que la colonne n'existe pas (ligne lue SANS le champ).
  const s = loc.settings;
  const columnMissing = s != null && !("geofence_alerts_enabled" in s);
  const alertsOn = s?.geofence_alerts_enabled ?? true;

  return (
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>{t("views.security.zones.title")} <span className="muted small">{t("views.security.zones.titleHint")}</span></h2>
        {editing === null && <button ref={opener} onClick={() => setEditing({ zone: null })}><Plus {...ic} size={18} strokeWidth={2} />{t("views.security.zones.addButton")}</button>}
      </div>

      <SettingCheck saving={loc} column="geofence_alerts_enabled" checked={alertsOn} disabled={columnMissing} describedBy="zone-alerts-help">
        <Trans k="views.security.zones.alertsToggle" tags={{ b: (c) => <b>{c}</b> }} />
      </SettingCheck>
      <p id="zone-alerts-help" className="muted small" style={{ marginTop: -2 }}>
        {columnMissing
          ? t("views.security.zones.alertsUnavailable")
          : t("views.security.zones.alertsHint", { name: child.display_name })}
      </p>

      {editing !== null ? (
        <ZoneForm
          familyId={familyId} child={child} loc={loc}
          zone={editing.zone}
          // Réponse tardive : un formulaire ouvert depuis reste ouvert.
          onDone={() => { setEditing((now) => (now === editing ? null : now)); void loc.reload(); }}
          onCancel={() => setEditing(null)}
        />
      ) : loc.geofences.length === 0 ? (
        <EmptyState icon={House} title={t("views.security.zones.emptyTitle")}
          hint={t("views.security.zones.emptyHint")} />
      ) : (
        <div>
          {loc.geofences.map((g) => (
            <div className="list-row zone-row" key={g.id}>
              <span className="zone-ic" aria-hidden="true" style={{ "--ic-color": geofenceColor(g.type) } as CSSProperties}>
                {g.type === "home" ? <House {...ic} size={18} /> : g.type === "school" ? <School {...ic} size={18} /> : <MapPin {...ic} size={18} />}
              </span>
              <div style={{ flex: "1 1 180px", minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{g.name}</div>
                {/* Type en légende seulement s'il apporte une information (≠ du nom). */}
                {GEOFENCE_TYPE_LABEL[g.type].toLocaleLowerCase() !== g.name.trim().toLocaleLowerCase() && (
                  <div className="muted small">{GEOFENCE_TYPE_LABEL[g.type]}</div>
                )}
                <div className="muted small">
                  {t(g.enabled ? "views.security.zones.summary" : "views.security.zones.summaryDisabled", {
                    radius: g.radius_m,
                    alerts: g.notify_enter && g.notify_exit ? t("views.security.zones.notifyBoth")
                      : g.notify_enter ? t("views.security.zones.notifyEnter")
                      : g.notify_exit ? t("views.security.zones.notifyExit") : "",
                  })}
                </div>
                {g.expected_minute != null && g.notify_enter && (
                  <div className="muted small">{t("views.security.zones.expected", {
                    time: minutesToHHMM(g.expected_minute), days: dowMaskLabel(g.expected_days ?? EXPECTED_DAYS_DEFAULT) })}</div>
                )}
              </div>
              <div className="zone-actions">
              <button className="soft" aria-busy={zones.busy(`on ${g.id}`)}
                onClick={() => zones.run(`on ${g.id}`, () => enableGeofence(g.id, !g.enabled), loc.reload)}>
                {g.enabled ? t("views.security.zones.disable") : t("views.security.zones.enable")}
              </button>
              <button className="soft" onClick={() => setEditing({ zone: g })}>{t("views.security.zones.edit")}</button>
              <button className="link zone-delete" aria-label={t("views.security.zones.delete")} aria-busy={zones.busy(`delete ${g.id}`)}
                onClick={() => { if (confirm(t("views.security.zones.confirmDelete", { name: g.name }))) void zones.run(`delete ${g.id}`, () => deleteGeofence(g.id), loc.reload); }}>
                <Trash2 {...ic} size={18} /><span className="lbl" aria-hidden="true">{t("views.security.zones.delete")}</span>
              </button>
              </div>
              <ActionError text={zones.errorOf(`on ${g.id}`)} />
              <ActionError text={zones.errorOf(`delete ${g.id}`)} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ZoneForm({ familyId, child, loc, zone, onDone, onCancel }: {
  familyId: string; child: Child;
  loc: ReturnType<typeof useLocation>;
  zone: Geofence | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const last = loc.fixes[0];
  const [name, setName] = useState(zone?.name ?? "");
  const [type, setType] = useState<GeofenceType>(zone?.type ?? "home");
  const [lat, setLat] = useState<number>(zone?.center_lat ?? last?.latitude ?? 48.8566);
  const [lng, setLng] = useState<number>(zone?.center_lng ?? last?.longitude ?? 2.3522);
  const [radius, setRadius] = useState<number>(zone?.radius_m ?? 150);
  const [notifyEnter, setNotifyEnter] = useState(zone?.notify_enter ?? true);
  const [notifyExit, setNotifyExit] = useState(zone?.notify_exit ?? false);
  const [expected, setExpected] = useState(zone?.expected_minute != null);
  const [time, setTime] = useState(minutesToHHMM(zone?.expected_minute ?? 8 * 60 + 30));
  const [days, setDays] = useState(zone?.expected_days ?? EXPECTED_DAYS_DEFAULT);
  const [id] = useState(() => zone?.id ?? newId());   // le même si l'envoi est refait : jamais deux zones
  const saving = useActions();
  const start = useFocusOnMount<HTMLParagraphElement>();   // « Modifier » touché en bas de liste : le formulaire s'ouvre au-dessus
  // LOT 18 : zone modifiée (y compris le centre choisi sur la carte, que la garde de
  // saisie ne voit pas) → aucune mise à jour automatique de la console avant
  // « Enregistrer » ou « Annuler ».
  const [initial] = useState(() => ({ name, type, lat, lng, radius, notifyEnter, notifyExit, expected, time, days }));
  useReloadHold(zone === null || name !== initial.name || type !== initial.type || lat !== initial.lat
    || lng !== initial.lng || radius !== initial.radius || notifyEnter !== initial.notifyEnter || notifyExit !== initial.notifyExit
    || expected !== initial.expected || time !== initial.time || days !== initial.days);

  const circles: MapCircle[] = [{ id: "edit", lat, lng, radiusM: radius, color: geofenceColor(type) }];
  const markers: MapMarker[] = [{ id: "center", lat, lng, color: geofenceColor(type), kind: "position", label: t("views.security.zoneForm.centerMarker") }];

  function submit(e: React.FormEvent) {
    e.preventDefault();
    void saving.run("zone", async () => {
      const res = await saveGeofence(familyId, child.id, {
        id, name: name.trim(), type, center_lat: lat, center_lng: lng,
        radius_m: radius, notify_enter: notifyEnter, notify_exit: notifyExit,
        expected_minute: expected ? hhmmToMinutes(time) : null, expected_days: days,
      });
      if (!res.error) onDone();
      return res;
    });
  }

  return (
    <form onSubmit={submit}>
      <p ref={start} tabIndex={-1} className="muted small" style={{ marginTop: 0 }}>
        {t("views.security.zoneForm.mapHint")}
      </p>
      <div className="map-frame"><MapCanvas markers={markers} circles={circles} height={300}
        onClick={(la, ln) => { setLat(Number(la.toFixed(6))); setLng(Number(ln.toFixed(6))); }} /></div>
      <div className="row" style={{ gap: 14, marginTop: 14, alignItems: "flex-end" }}>
        <label className="fld" style={{ flex: 1, minWidth: 160 }}>
          {t("views.security.zoneForm.nameLabel")}
          <input value={name} required placeholder={t("views.security.zoneForm.namePlaceholder")} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="fld">
          {t("views.security.zoneForm.typeLabel")}
          <select value={type} onChange={(e) => setType(e.target.value as GeofenceType)}>
            <option value="home">{t("views.security.zoneForm.typeHome")}</option>
            <option value="school">{t("views.security.zoneForm.typeSchool")}</option>
            <option value="custom">{t("views.security.zoneForm.typeCustom")}</option>
          </select>
        </label>
        <label className="fld">
          {t("views.security.zoneForm.radiusLabel", { radius })}
          <input type="range" min={80} max={2000} step={10} value={radius}
            onChange={(e) => setRadius(Number(e.target.value))} />
        </label>
      </div>
      <div className="row" style={{ gap: 18, marginTop: 10 }}>
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={notifyEnter} onChange={(e) => {
            setNotifyEnter(e.target.checked);
            if (!e.target.checked) setExpected(false);   // sans arrivées signalées, rien à attendre
          }} />
          {t("views.security.zoneForm.notifyEnter")}
        </label>
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={notifyExit} onChange={(e) => setNotifyExit(e.target.checked)} />
          {t("views.security.zoneForm.notifyExit")}
        </label>
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={expected} aria-describedby={expected ? "zone-expected-help" : undefined} onChange={(e) => {
            setExpected(e.target.checked);
            if (e.target.checked) setNotifyEnter(true);   // le téléphone doit signaler les arrivées
          }} />
          {t("views.security.zoneForm.expected")}
        </label>
      </div>
      {expected && (
        <div className="stack" style={{ gap: 10, marginTop: 12 }}>
          <label className="fld">{t("views.security.zoneForm.expectedTime")}
            <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
          <div className="dow-grid" role="group" aria-label={t("views.security.zoneForm.expectedDays")}>
            {DOW_ORDER.map((d) => (
              <button key={d} type="button" className={dowMaskHas(days, d) ? "soft on" : "soft"} aria-pressed={dowMaskHas(days, d)}
                style={{ padding: 0, fontSize: 13 }}
                // Au moins un jour : le dernier ne se retire pas.
                onClick={() => setDays((m) => (m ^ dowBit(d)) || m)}>{DOW_LABELS[d]}</button>
            ))}
          </div>
          <p id="zone-expected-help" className="muted small" style={{ margin: 0 }}>{t("views.security.zoneForm.expectedHint")}</p>
        </div>
      )}
      <div className="muted small" style={{ marginTop: 8 }}>
        {t("views.security.zoneForm.center", { lat: lat.toFixed(5), lng: lng.toFixed(5) })}
      </div>
      <ActionError text={saving.errorOf("zone")} />
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button type="submit" disabled={!name.trim()} aria-busy={saving.busy("zone")}>{saving.busy("zone") ? t("common.busy") : zone ? t("views.security.zoneForm.save") : t("views.security.zoneForm.create")}</button>
        <button type="button" className="ghost" onClick={onCancel}>{t("views.security.zoneForm.cancel")}</button>
      </div>
    </form>
  );
}

/* ------------------------------ Alertes de sécurité --------------------- */
function AlertsCard({ familyId, child, loc }: {
  familyId: string;
  child: Child;
  loc: ReturnType<typeof useLocation>;
}) {
  const { t, fmt } = useI18n();
  const unseen = loc.alerts.filter((a) => !a.acknowledged_at);
  const shown = loc.alerts.slice(0, 20);
  const sel = useEraseSelection(shown.map((a) => a.id));
  const marking = useActions();
  const { erased, onErased, page } = useErased(loc.reload);
  if (loc.alerts.length === 0 && !erased) return null;
  return (
    <div className="card" {...page}>
      <h2>{t("views.security.alerts.title")}{unseen.length > 0 && <> <span className="muted small">{t("views.security.alerts.unseen", { count: unseen.length })}</span></>}</h2>
      <EraseBar kind="battery" familyId={familyId} child={child} sel={sel} onErased={onErased} />
      <div className="tbl-wrap"><table className="tbl compact">
        <thead><tr><th className="col-check"><span className="visually-hidden">{t("erase.selectAll")}</span></th><th>{t("views.security.alerts.colAlert")}</th><th>{t("views.security.alerts.colWhen")}</th><th>{t("views.security.alerts.colState")}</th></tr></thead>
        <tbody>
          {shown.map((a) => (
            <tr key={a.id}>
              <td className="col-check"><RowCheck sel={sel} id={a.id} label={fmtDateTime(a.created_at)} /></td>
              <td><BatteryLow {...ic} size={18} style={{ verticalAlign: "middle", marginInlineEnd: 8, color: "var(--c-warning)" }} />{a.battery_level != null ? t("views.security.alerts.lowBatteryLevel", { level: fmt.percent(a.battery_level) }) : t("views.security.alerts.lowBattery")}</td>
              <td className="muted" data-label={t("common.cellLabel", { label: t("views.security.alerts.colWhen") })}>{fmtDateTime(a.created_at)}</td>
              <td className="t-badge" data-label={t("common.cellLabel", { label: t("views.security.alerts.colState") })}>{a.acknowledged_at
                ? <span className="badge good">{t("views.security.alerts.seen")}</span>
                : <button className="link" aria-busy={marking.busy(a.id)}
                    onClick={() => marking.run(a.id, () => acknowledgeAlert(a.id), loc.reload)}>{t("views.security.alerts.markSeen")}</button>}
                <ActionError text={marking.errorOf(a.id)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </div>
  );
}

/** Deux horodatages le même jour (local) : la fin s'affiche alors en heure seule. */
function sameDay(a: string, b: string): boolean {
  const x = new Date(a), y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}
