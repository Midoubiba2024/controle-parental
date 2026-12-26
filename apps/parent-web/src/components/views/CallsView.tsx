import { useMemo } from "react";
import { labelMap, t, Trans, useI18n } from "../../i18n";
import type { ObservationData } from "../../lib/observation";
import { describeCallers, type CallerShown } from "../../lib/callNumbers";
import { fmtCallDuration, fmtDatedTime, fmtDuration } from "../../lib/format";
import { Info, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Timer } from "lucide-react";
import { Tile, EmptyState } from "../Ui";
import { CallConsentCard } from "../calls/CallConsentCard";
import { useCallConsent } from "../calls/useCallConsent";
import { ic } from "../icons";
import type { Child, CommDirection, CommEvent } from "../../lib/types";
import { EraseBar, RowCheck } from "../EraseBar";
import { useEraseSelection } from "../../lib/historyErase";
import { useErased } from "../../lib/pageActions";

const DIR_LABEL: Readonly<Record<CommDirection, string>> = labelMap(
  ["incoming", "outgoing", "missed", "rejected", "blocked"] as const,
  (d) => t(`views.calls.direction.${d}`),
);

export function CallsView({ obs, familyId, child }: { obs: ObservationData; familyId: string; child: Child }) {
  const { t } = useI18n();
  const { comms } = obs;
  const consent = useCallConsent(child, obs.fetchedAt);
  const sel = useEraseSelection(comms.map((c) => c.id));
  const { erased, onErased, page } = useErased(obs.reload);
  const caller = useMemo(() => describeCallers(comms), [comms]);
  const mark = comms.map((c) => caller(c).mark).find(Boolean);

  // « non aboutis » = manqués + rejetés + bloqués (aucune durée). On les regroupe
  // explicitement et on affiche la tuile (plutôt que de les diluer en silence).
  const counts = comms.reduce((acc, c) => {
    acc.total++;
    if (c.direction === "incoming") acc.in++;
    else if (c.direction === "outgoing") acc.out++;
    else acc.unanswered++;      // missed | rejected | blocked
    acc.duration += c.duration_ms ?? 0;
    return acc;
  }, { total: 0, in: 0, out: 0, unanswered: 0, duration: 0 });

  const sharing = consent.summary?.badge === "on";
  // Rien n'est partagé : la carte d'accord dit déjà pourquoi la liste est vide, avec le bouton pour demander.
  const explained = !consent.absent && (consent.summary ? !sharing : !consent.readError);
  const emptyState = sharing
    ? <EmptyState icon={Phone} title={t("views.calls.waitingTitle")} hint={t("views.calls.waitingHint", { name: child.display_name })} />
    : <EmptyState icon={Phone} title={t("views.calls.emptyTitle")} hint={t("views.calls.emptyHint")} />;
  const connected = (c: CommEvent) => c.direction === "incoming" || c.direction === "outgoing";

  return (
    <div className="stack" style={{ gap: 20 }}>
      <CallConsentCard child={child} consent={consent} />
      <div className="banner info">
        <span className="banner-ic"><Info {...ic} /></span>
        <div style={{ paddingTop: 8 }}>
          <Trans k="views.calls.notice" tags={{
            b: (c) => <strong>{c}</strong>,
            muted: (c) => <span className="muted">{c}</span>,
          }} />
        </div>
      </div>

      {comms.length === 0 && !erased ? (
        !explained && <div className="card">{emptyState}</div>
      ) : (
        <>
          <div className="grid cols-4">
            <Tile label={t("views.calls.tiles.incoming")} value={counts.in} icon={PhoneIncoming} tone="sage" />
            <Tile label={t("views.calls.tiles.outgoing")} value={counts.out} icon={PhoneOutgoing} tone="plum" />
            <Tile label={t("views.calls.tiles.unanswered")} value={counts.unanswered} icon={PhoneMissed} tone="danger" />
            <Tile label={t("views.calls.tiles.totalDuration")} value={fmtDuration(counts.duration)} icon={Timer} tone="sand" />
          </div>

          <div className="card" {...page}>
            <h2><Trans k="views.calls.logTitle" params={{ total: counts.total }}
              tags={{ muted: (c) => <span className="muted small">{c}</span> }} /></h2>
            <EraseBar kind="calls" familyId={familyId} child={child} sel={sel} onErased={onErased} />
            {comms.length === 0 ? emptyState : <div className="tbl-wrap"><table className="tbl compact calls">
              <thead>
                <tr>
                  <th className="col-check"><span className="visually-hidden">{t("erase.selectAll")}</span></th>
                  <th>{t("views.calls.columns.counterparty")}</th>
                  <th>{t("views.calls.columns.direction")}</th>
                  <th>{t("views.calls.columns.duration")}</th>
                  <th>{t("views.calls.columns.date")}</th>
                </tr>
              </thead>
              <tbody>
                {comms.map((c) => (
                  <tr key={c.id}>
                    <td className="col-check"><RowCheck sel={sel} id={c.id} label={`${callerText(caller(c), "spoken")} — ${fmtDatedTime(c.occurred_at)}`} /></td>
                    <td className="who"><CallerName shown={caller(c)} /></td>
                    <td className="t-badge" data-label={t("common.cellLabel", { label: t("views.calls.columns.direction") })}>
                      <span className={`pill ${c.direction}`}>{DIR_LABEL[c.direction]}</span></td>
                    <td className={connected(c) ? undefined : "t-none"}
                      data-label={t("common.cellLabel", { label: t("views.calls.columns.duration") })}>
                      {connected(c) ? fmtCallDuration(c.duration_ms ?? 0) : t("common.none")}</td>
                    <td className="muted" data-label={t("common.cellLabel", { label: t("views.calls.columns.date") })}>
                      {fmtDatedTime(c.occurred_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>}
            {mark && <p className="muted small" style={{ margin: "12px 0 0" }}>{t("views.calls.markHint", { mark })}</p>}
          </div>
        </>
      )}
    </div>
  );
}

/** Jamais le numéro entier : « •• •• 00 01 » à l'écran, « Numéro finissant par 00 01 » à l'oreille. */
function callerText({ kind, end, mark }: CallerShown, form: "seen" | "spoken"): string {
  const label = kind === "hidden" ? t("views.calls.hiddenNumber") : kind === "special" ? t("views.calls.specialNumber")
    : t(form === "seen" ? "views.calls.numberEnd" : "views.calls.numberEndSpoken", { end: end ?? "" });
  return mark ? t("views.calls.marked", { label, mark }) : label;
}

function CallerName({ shown }: { shown: CallerShown }) {
  if (shown.kind !== "number") return <>{callerText(shown, "seen")}</>;
  return (
    <>
      <bdi dir="ltr" aria-hidden="true">{callerText(shown, "seen")}</bdi>
      <span className="visually-hidden">{callerText(shown, "spoken")}</span>
    </>
  );
}
