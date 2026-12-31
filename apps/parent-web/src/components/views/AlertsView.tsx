import { FilterHistory } from "../FilterHistory";
import { useFilterHistory } from "../../lib/filterHistory";
import { useStepValue, type AlertSource } from "../../lib/navigationSteps";
import { useMemo, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRight, BatteryLow, BellRing, Blocks, Check, CheckCheck, CircleCheck, Clock, HardDrive, Inbox, Info, MapPin, MapPinOff, MessageCircle, ShieldOff, Siren, SmartphoneNfc, Unplug, UserRoundCheck,
} from "lucide-react";
import { useI18n } from "../../i18n";
import { dayKey, fmtAgo, fmtDateTime, localDayKey } from "../../lib/format";
import {
  ALERT_LIMIT, ALERT_TYPES, alertPushLabel, alertText, alertView, isAlertType, isRead,
  type AlertsData, type AlertType, type ParentAlert,
} from "../../lib/alerts";
import type { Child } from "../../lib/types";
import type { View } from "../Dashboard";
import { useActions, useErased } from "../../lib/pageActions";
import { EmptyState, useShowMore, ViewSkeleton } from "../Ui";
import { ActionError } from "../ActionError";
import { ic, icSm } from "../icons";
import { EraseBar, RowCheck } from "../EraseBar";
import { Repli } from "../settings/PartieReglages";
import { useEraseSelection } from "../../lib/historyErase";

/* =============================================================================
   LOT 14 & Lot A4 — Page « Alertes » (PC et téléphone) :
   - En-tête compact avec indicateur en direct, compteur non lues et menu « Plus »
     sur la même ligne ; barre de filtres propre sur une ligne ;
   - Cartes d'alerte lisibles avec couleur d'icône par type, bordure d'accentuation
     sur les non lues / urgentes, horodatage aligné à droite et actions nettes ;
   - Cases à cocher uniquement en mode « Sélectionner » (ou appui long), avec barre
     de sélection en bas ;
   - Alertes groupées par jour avec séparateur de chronologie ;
   - Un SOS en cours reste épinglé tout en haut, mis en avant et impossible à effacer ;
   - Explications dans « En savoir plus » en bas.
   ============================================================================= */

const ICONS: Record<AlertType, LucideIcon> = {
  sos: Siren, sos_ended: CircleCheck, message: MessageCircle, zone_enter: MapPin, zone_exit: MapPin, request: Inbox, low_battery: BatteryLow,
  protection_off: ShieldOff, wellbeing: UserRoundCheck, new_app: Blocks,
  device_silent: SmartphoneNfc, device_removed: Unplug, not_arrived: MapPinOff,
  social_video_limit: Clock, storage_warning: HardDrive, storage_pruned: HardDrive,
};

/** Couleur sémantique de la pastille d'icône selon la gravité et le type d'alerte. */
function toneOf(a: ParentAlert): string {
  if (a.source_table === "filter_state_events" && a.detail.restored) return "tone-sage";
  if (a.severity === "critical" || a.type === "sos") return "tone-danger";
  if (a.severity === "warning") return "tone-sand";
  switch (a.type) {
    case "sos_ended":
    case "zone_enter":
    case "zone_exit":
      return "tone-sage";
    case "request":
    case "message":
      return "tone-accent";
    case "low_battery":
    case "protection_off":
    case "device_silent":
    case "device_removed":
    case "not_arrived":
    case "storage_warning":
      return "tone-sand";
    case "social_video_limit":
    case "storage_pruned":
      return "tone-plum";
    default:
      return "tone-plum";
  }
}

/** SOS en cours : alerte SOS critique sans alerte « sos_ended » plus récente pour la même source. */
function isPinnedSos(a: ParentAlert, endedSources: ReadonlySet<string>): boolean {
  return a.type === "sos" && a.severity === "critical" && !(a.source_id && endedSources.has(a.source_id));
}

export function AlertsView({ data, children, familyId, onNavigate }: {
  data: AlertsData;
  familyId: string;
  children: Child[];
  onNavigate: (view: View, childId: string | null, source: AlertSource) => void;
}) {
  const { t, fmt } = useI18n();
  const [status, setStatus] = useStepValue<"all" | "unread">("alerts.status", "all", "filter");
  const [type, setType] = useStepValue<AlertType | "">("alerts.type", "", "filter");
  const [child, setChild] = useStepValue("alerts.child", "", "filter");
  const history = useFilterHistory(familyId, child, data.alerts);
  const [selecting, setSelecting] = useState(false);

  const endedSources = useMemo(() => new Set(
    data.alerts.filter((a) => a.type === "sos_ended" && a.source_id).map((a) => a.source_id as string),
  ), [data.alerts]);

  const pinnedSos = useMemo(
    () => data.alerts.filter((a) =>
      isPinnedSos(a, endedSources) && (status === "all" || !isRead(a)) && (!type || a.type === type) && (!child || a.child_id === child)),
    [data.alerts, endedSources, status, type, child],
  );
  const pinnedIds = useMemo(() => new Set(pinnedSos.map((a) => a.id)), [pinnedSos]);

  const filtered = useMemo(() => data.alerts.filter((a) =>
    !pinnedIds.has(a.id) && (status === "all" || !isRead(a)) && (!type || a.type === type) && (!child || a.child_id === child)),
  [data.alerts, pinnedIds, status, type, child]);
  const more = useShowMore(filtered, 20);
  // Les SOS épinglés en cours ne sont jamais sélectionnables ni effaçables.
  const sel = useEraseSelection(useMemo(() => filtered.map((a) => a.id), [filtered]));
  const marking = useActions();
  const { onErased, page } = useErased(data.reload);
  const eraseChild = child ? children.find((c) => c.id === child) ?? null : children.length === 1 ? children[0] : null;
  const childNames = useMemo(() => new Map(children.map((c) => [c.id, c.display_name])), [children]);

  // Groupement par jour (Aujourd'hui, Hier, ou date complète).
  const todayKey = dayKey(0);
  const yesterdayKey = dayKey(1);
  const groups = useMemo(() => {
    const out: { key: string; label: string; items: ParentAlert[] }[] = [];
    const byKey = new Map<string, ParentAlert[]>();
    for (const a of more.visible) {
      const k = localDayKey(a.last_occurred_at);
      let list = byKey.get(k);
      if (!list) {
        list = [];
        byKey.set(k, list);
        const label = k === todayKey
          ? t("views.alerts.dayToday")
          : k === yesterdayKey
            ? t("views.alerts.dayYesterday")
            : fmt.dayFull(k);
        out.push({ key: k, label, items: list });
      }
      list.push(a);
    }
    return out;
  }, [more.visible, todayKey, yesterdayKey, t, fmt]);

  // Appui long sur une alerte : active le mode sélection et coche cette alerte (A10 / A4).
  const pressTimer = useRef<number | null>(null);
  const held = useRef(false);
  const startLongPress = (id: string) => {
    if (pressTimer.current) window.clearTimeout(pressTimer.current);
    pressTimer.current = window.setTimeout(() => {
      pressTimer.current = null;
      held.current = true;
      setSelecting(true);
      sel.toggle(id);
    }, 520);
  };
  const cancelLongPress = () => {
    if (pressTimer.current) { window.clearTimeout(pressTimer.current); pressTimer.current = null; }
  };

  if (data.loading) return <ViewSkeleton compact />;
  const isFiltered = status !== "all" || type !== "" || child !== "";

  const renderAlert = (a: ParentAlert, pinned = false) => {
    const filter = a.source_table === "filter_state_events";
    const Icon = filter && a.detail.restored ? CircleCheck : (ICONS as Record<string, LucideIcon | undefined>)[a.type] ?? BellRing;
    const typeLabel = filter ? t(a.detail.paused ? "views.filtering.history.paused" : a.detail.restored ? "views.filtering.history.restored" : "views.filtering.history.interrupted") : isAlertType(a.type) ? t(`enums.alertType.${a.type}`) : t("views.alerts.title");
    const read = isRead(a);
    const push = alertPushLabel(a);
    const childName = children.length > 1 && a.child_id ? childNames.get(a.child_id) : null;
    const isCritical = a.severity === "critical" || pinned;
    const open = () => {
      if (!read) void data.markRead(a);
      onNavigate(filter ? "filter" : alertView(a.type), a.child_id, { table: a.source_table, id: a.source_id });
    };
    const openClass = pinned
      ? "btn-danger solid alert-open-btn"
      : !read
        ? "soft alert-open-btn"
        : "ghost alert-open-btn";
    return (
      <li key={a.id}
        className={`alert-item${read ? " is-read" : " unread"}${isCritical ? " is-critical" : ""}${pinned ? " alert-pinned" : ""}`}
        onPointerDown={(e) => {
          held.current = false;
          if (!pinned && !selecting && e.button === 0 && !(e.target as Element).closest("button, input")) startLongPress(a.id);
        }}
        onPointerUp={cancelLongPress} onPointerCancel={cancelLongPress} onPointerMove={cancelLongPress}
        onPointerLeave={cancelLongPress}
        onClick={(e) => {
          if (held.current || (e.target as Element).closest("button, input") || window.getSelection()?.toString()) return;
          if (!selecting) open();
          else if (!pinned) sel.toggle(a.id);
        }}>
        {selecting && !pinned && (
          <RowCheck sel={sel} id={a.id} label={`${typeLabel} — ${fmtDateTime(a.occurred_at)}`} />
        )}
        <span className={`tile-ic alert-ic ${toneOf(a)}`} aria-hidden="true"><Icon {...ic} size={18} /></span>
        <div className="alert-body">
          <div className="alert-head">
            <span className="alert-head-left">
              {!read && <span className="unread-dot" aria-label={t("views.alerts.unread")} title={t("views.alerts.unread")} />}
              <span className="alert-type">{typeLabel}</span>
              {a.severity === "critical" && <span className="badge danger">{t("views.alerts.severity.critical")}</span>}
              {a.repeat_count > 1 && <span className="badge">{t("views.alerts.repeated", { count: a.repeat_count })}</span>}
              {childName && <span className="badge alert-child-pill">{childName}</span>}
            </span>
            <time className="alert-time" dateTime={a.occurred_at} title={fmtDateTime(a.occurred_at)}>
              {fmtAgo(a.last_occurred_at)}
            </time>
          </div>
          <p className="alert-text">{alertText(a, children)}</p>
          {push && <p className="alert-meta"><span>{push}</span></p>}
        </div>
        <div className="alert-actions">
          <button type="button" className={openClass}
            onClick={open}>
            <span>{t("views.alerts.open")}</span>
            <ArrowRight {...icSm} className="flip-rtl" />
          </button>
          {!read && (
            <button type="button" className="link alert-read-btn" aria-busy={marking.busy(a.id)}
              onClick={() => marking.run(a.id, () => data.markRead(a))}>
              <Check {...icSm} />
              <span>{t("views.alerts.markRead")}</span>
            </button>
          )}
          <ActionError text={marking.errorOf(a.id)} />
        </div>
      </li>
    );
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      {data.error && <p className="msg error">{data.error}</p>}
      <section className="card alerts-card" aria-labelledby="alerts-title" {...page}>
        {/* En-tête : titre + direct + pastille non lues + menu « Plus » aligné à droite (PC et mobile). */}
        <EraseBar compact kind="alerts" familyId={familyId} child={eraseChild} sel={sel}
          onErased={onErased} filtered={status !== "all" || type !== ""}
          selecting={selecting} onSelectingChange={setSelecting}
          heading={
            <div className="alerts-bar-title">
              <h2 id="alerts-title" style={{ margin: 0 }}>{t("views.alerts.title")}</h2>
              {data.live && (
                <span className="dot-live" data-testid="alerts-live-dot"
                  title={t("views.alerts.live")} aria-label={t("views.alerts.live")} />
              )}
              {data.unread > 0 && (
                <span className="badge accent alerts-unread-pill" aria-hidden="true">{data.unread}</span>
              )}
            </div>
          }
          extraMenuItems={(close) => (
            <button type="button" role="menuitem" className="more-menu-item"
              disabled={data.unread === 0} aria-busy={marking.busy("all")}
              onClick={() => { close(); marking.run("all", data.markAllRead); }}>
              <CheckCheck {...ic} size={16} />{t("views.alerts.markAllRead")}
            </button>
          )} />

        {/* Barre de filtres dédiée, une seule ligne propre sur PC comme sur téléphone. */}
        <div className="alerts-toolbar">
          <div className="seg alerts-seg" role="group" aria-label={t("views.alerts.filterStatus")}>
            <button type="button" className={status === "all" ? "on" : ""} aria-pressed={status === "all"}
              onClick={() => setStatus("all")}>{t("views.alerts.filterAll")}</button>
            <button type="button" className={status === "unread" ? "on" : ""} aria-pressed={status === "unread"}
              onClick={() => setStatus("unread")}>{t("views.alerts.filterUnread")}</button>
          </div>
          <select className="alerts-type-select" aria-label={t("views.alerts.filterType")} value={type}
            onChange={(e) => setType(isAlertType(e.target.value) ? e.target.value : "")}>
            <option value="">{t("views.alerts.filterAllTypes")}</option>
            {ALERT_TYPES.map((k) => <option key={k} value={k}>{t(`enums.alertType.${k}`)}</option>)}
          </select>
          {children.length > 1 && (
            <select className="alerts-child-select" aria-label={t("views.alerts.filterChild")} value={child}
              onChange={(e) => setChild(e.target.value)}>
              <option value="">{t("views.alerts.filterAllChildren")}</option>
              {children.map((c) => <option key={c.id} value={c.id}>{c.display_name}</option>)}
            </select>
          )}
        </div>
        <ActionError text={marking.errorOf("all")} />

        {/* SOS en cours épinglé tout en haut, impossible à effacer. */}
        {pinnedSos.length > 0 && (
          <div className="alerts-pinned-box" data-testid="alerts-pinned-sos" role="region" aria-label={t("views.alerts.pinnedSosTitle")}>
            <div className="alerts-pinned-head">
              <span className="alerts-pinned-pulse" aria-hidden="true" />
              <p className="alerts-day-head danger" style={{ margin: 0 }}>{t("views.alerts.pinnedSosTitle")}</p>
            </div>
            <ul className="alert-list">{pinnedSos.map((a) => renderAlert(a, true))}</ul>
          </div>
        )}

        {filtered.length === 0 && pinnedSos.length === 0 ? (
          <EmptyState icon={BellRing}
            title={t(isFiltered ? "views.alerts.emptyFilteredTitle" : "views.alerts.emptyTitle")}
            hint={t(isFiltered ? "views.alerts.emptyFilteredHint" : "views.alerts.emptyHint")} />
        ) : (
          <>
            {groups.map((g) => (
              <div key={g.key} className="alerts-day-group" data-testid={`alerts-day-${g.key}`}>
                <div className="alerts-day-row">
                  <h3 className="alerts-day-head">{g.label}</h3>
                  <span className="alerts-day-count" aria-hidden="true">{g.items.length}</span>
                  <span className="alerts-day-rule" aria-hidden="true" />
                </div>
                <ul className="alert-list">{g.items.map((a) => renderAlert(a, false))}</ul>
              </div>
            ))}
            {more.button}
            {data.alerts.length >= ALERT_LIMIT && (
              <p className="settings-hint">{t("views.alerts.limited", { count: ALERT_LIMIT })}</p>
            )}
          </>
        )}

        <FilterHistory rows={history} children={children} />
        {/* Lot A4 : les explications passent dans « En savoir plus », tout en bas. */}
        <Repli style={{ marginTop: 18 }} data-testid="alerts-more-info"
          titre={<span className="row" style={{ gap: 8 }}><Info {...ic} size={18} />{t("views.alerts.moreInfoTitle")}</span>}>
          <p style={{ margin: 0 }}>{t("views.alerts.sub")}</p>
          <p className="muted small" style={{ margin: "8px 0 0" }}>{t("erase.keep.alerts")}</p>
        </Repli>
      </section>
    </div>
  );
}
