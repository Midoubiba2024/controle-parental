import { useMemo, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  BatteryLow, BellRing, Blocks, CheckCheck, CircleCheck, Inbox, MapPin, MapPinOff, MessageCircle, ShieldOff, Siren, SmartphoneNfc, Unplug, UserRoundCheck,
} from "lucide-react";
import { useI18n } from "../../i18n";
import { fmtAgo, fmtDateTime } from "../../lib/format";
import {
  ALERT_LIMIT, ALERT_TYPES, alertPushLabel, alertText, alertView, isAlertType, isRead,
  type AlertsData, type AlertType, type ParentAlert,
} from "../../lib/alerts";
import type { Child } from "../../lib/types";
import type { View } from "../Dashboard";
import { useActions, useErased } from "../../lib/pageActions";
import { EmptyState, useShowMore, ViewSkeleton } from "../Ui";
import { ActionError } from "../ActionError";
import { ic } from "../icons";
import { EraseBar, RowCheck } from "../EraseBar";
import { useEraseSelection } from "../../lib/historyErase";

/* =============================================================================
   LOT 14 — Page « Alertes » : centre d'alertes de la famille. Lu / non lu par
   parent, filtres (état, type, enfant), lien vers la page concernée, état
   d'envoi de la notification. Mise à jour en direct (lib/alerts.ts).
   ============================================================================= */

const ICONS: Record<AlertType, LucideIcon> = {
  sos: Siren, sos_ended: CircleCheck, message: MessageCircle, zone_enter: MapPin, zone_exit: MapPin, request: Inbox, low_battery: BatteryLow,
  protection_off: ShieldOff, wellbeing: UserRoundCheck, new_app: Blocks,
  device_silent: SmartphoneNfc, device_removed: Unplug, not_arrived: MapPinOff,
};
const TONE: Record<ParentAlert["severity"], string> = { info: "tone-plum", warning: "tone-sand", critical: "tone-danger" };

export function AlertsView({ data, children, familyId, onNavigate }: {
  data: AlertsData;
  familyId: string;
  children: Child[];
  onNavigate: (view: View, childId: string | null) => void;
}) {
  const { t } = useI18n();
  const [status, setStatus] = useState<"all" | "unread">("all");
  const [type, setType] = useState<AlertType | "">("");
  const [child, setChild] = useState("");

  const filtered = useMemo(() => data.alerts.filter((a) =>
    (status === "all" || !isRead(a)) && (!type || a.type === type) && (!child || a.child_id === child)),
  [data.alerts, status, type, child]);
  const more = useShowMore(filtered, 20);
  // LOT 25 — « Tout sélectionner (sur ce filtre) » : toutes les alertes du filtre.
  const sel = useEraseSelection(useMemo(() => filtered.map((a) => a.id), [filtered]));
  const marking = useActions();
  const { erased, onErased, page } = useErased(data.reload);
  const eraseChild = child ? children.find((c) => c.id === child) ?? null : children.length === 1 ? children[0] : null;

  if (data.loading) return <ViewSkeleton compact />;
  const isFiltered = status !== "all" || type !== "" || child !== "";

  return (
    <div className="stack" style={{ gap: 20 }}>
      {data.error && <p className="msg error">{data.error}</p>}
      <section className="card" aria-labelledby="alerts-title" {...page}>
        <div className="card-head">
          <div>
            <h2 id="alerts-title">{t("views.alerts.title")}</h2>
            <p className="card-sub">{t("views.alerts.sub")}</p>
          </div>
          <button type="button" className="ghost" disabled={data.unread === 0} aria-busy={marking.busy("all")}
            onClick={() => marking.run("all", data.markAllRead)}>
            <CheckCheck {...ic} size={18} />{t("views.alerts.markAllRead")}
          </button>
        </div>
        <ActionError text={marking.errorOf("all")} />

        <div className="row alerts-filters" style={{ gap: 14, flexWrap: "wrap" }}>
          <label className="fld">
            {t("views.alerts.filterStatus")}
            <select value={status} onChange={(e) => setStatus(e.target.value === "unread" ? "unread" : "all")}>
              <option value="all">{t("views.alerts.filterAll")}</option>
              <option value="unread">{t("views.alerts.filterUnread")}</option>
            </select>
          </label>
          <label className="fld">
            {t("views.alerts.filterType")}
            <select value={type} onChange={(e) => setType(isAlertType(e.target.value) ? e.target.value : "")}>
              <option value="">{t("views.alerts.filterAllTypes")}</option>
              {ALERT_TYPES.map((k) => <option key={k} value={k}>{t(`enums.alertType.${k}`)}</option>)}
            </select>
          </label>
          {children.length > 1 && (
            <label className="fld">
              {t("views.alerts.filterChild")}
              <select value={child} onChange={(e) => setChild(e.target.value)}>
                <option value="">{t("views.alerts.filterAllChildren")}</option>
                {children.map((c) => <option key={c.id} value={c.id}>{c.display_name}</option>)}
              </select>
            </label>
          )}
          {data.live && <span className="badge good alerts-live"><span className="sw" style={{ background: "currentColor" }} />{t("views.alerts.live")}</span>}
        </div>

        {(data.alerts.length > 0 || erased) && (
          <EraseBar kind="alerts" familyId={familyId} child={eraseChild} sel={sel} onErased={onErased} filtered={status !== "all" || type !== ""} />
        )}
        {filtered.length === 0 ? (
          <EmptyState icon={BellRing}
            title={t(isFiltered ? "views.alerts.emptyFilteredTitle" : "views.alerts.emptyTitle")}
            hint={t(isFiltered ? "views.alerts.emptyFilteredHint" : "views.alerts.emptyHint")} />
        ) : (
          <>
            <ul className="alert-list">
              {more.visible.map((a) => {
                const Icon = ICONS[a.type];
                const read = isRead(a);
                const push = alertPushLabel(a);
                return (
                  <li key={a.id} className={`alert-item${read ? "" : " unread"}`}>
                    <RowCheck sel={sel} id={a.id} label={`${t(`enums.alertType.${a.type}`)} — ${fmtDateTime(a.occurred_at)}`} />
                    <span className={`tile-ic ${TONE[a.severity]}`} aria-hidden="true"><Icon {...ic} size={18} /></span>
                    <div className="alert-body">
                      <p className="alert-head">
                        <span className="alert-type">{t(`enums.alertType.${a.type}`)}</span>
                        {!read && <span className="badge accent">{t("views.alerts.unread")}</span>}
                        {a.severity === "critical" && <span className="badge danger">{t("views.alerts.severity.critical")}</span>}
                        {a.repeat_count > 1 && <span className="badge">{t("views.alerts.repeated", { count: a.repeat_count })}</span>}
                      </p>
                      <p className="alert-text">{alertText(a, children)}</p>
                      <p className="alert-meta">
                        <time dateTime={a.occurred_at} title={fmtDateTime(a.occurred_at)}>{fmtAgo(a.last_occurred_at)}</time>
                        {push && <span>{push}</span>}
                      </p>
                    </div>
                    <div className="alert-actions">
                      <button type="button" className="ghost"
                        onClick={() => { if (!read) void data.markRead(a); onNavigate(alertView(a.type), a.child_id); }}>
                        {t("views.alerts.open")}
                      </button>
                      {!read && (
                        <button type="button" className="link" aria-busy={marking.busy(a.id)}
                          onClick={() => marking.run(a.id, () => data.markRead(a))}>
                          {t("views.alerts.markRead")}
                        </button>
                      )}
                      <ActionError text={marking.errorOf(a.id)} />
                    </div>
                  </li>
                );
              })}
            </ul>
            {more.button}
            {data.alerts.length >= ALERT_LIMIT && (
              <p className="settings-hint">{t("views.alerts.limited", { count: ALERT_LIMIT })}</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
