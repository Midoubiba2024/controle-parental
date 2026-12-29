import { useMemo, useState } from "react";
import { labelMap, t, Trans, useI18n } from "../../i18n";
import type { ObservationData } from "../../lib/observation";
import { describeCallers, type CallerShown } from "../../lib/callNumbers";
import { dayKey, fmtCallDuration, fmtDatedTime, fmtDuration, localDayKey, shiftDay } from "../../lib/format";
import { Info, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Timer } from "lucide-react";
import { Tile, EmptyState } from "../Ui";
import { CallConsentCard } from "../calls/CallConsentCard";
import { useCallConsent } from "../calls/useCallConsent";
import { ic } from "../icons";
import type { Child, CommDirection, CommEvent } from "../../lib/types";
import { EraseBar, RowCheck } from "../EraseBar";
import { Repli } from "../settings/PartieReglages";
import { useEraseSelection } from "../../lib/historyErase";
import { useErased } from "../../lib/pageActions";

type CallsPeriod = "all" | "today" | "yesterday" | "days7" | "month" | "sinceMonth";
const CALLS_PERIODS: readonly CallsPeriod[] = ["all", "today", "yesterday", "days7", "month", "sinceMonth"];

const DIR_LABEL: Readonly<Record<CommDirection, string>> = labelMap(
  ["incoming", "outgoing", "missed", "rejected", "blocked"] as const,
  (d) => t(`views.calls.direction.${d}`),
);

export function CallsView({ obs, familyId, child }: { obs: ObservationData; familyId: string; child: Child }) {
  const { t } = useI18n();
  const { comms } = obs;
  const [period, setPeriod] = useState<CallsPeriod>("all");
  const [selecting, setSelecting] = useState(false);
  const consent = useCallConsent(child, obs.fetchedAt);
  const { erased, onErased, page } = useErased(obs.reload);

  // Filtrage par période locale (ce jour, hier, 7 jours, ce mois, depuis 1 mois, ou tout).
  const today = dayKey(0);
  const filtered = useMemo(() => {
    if (period === "all") return comms;
    const yesterday = shiftDay(today, -1);
    const from = period === "today" ? today
      : period === "yesterday" ? yesterday
        : period === "days7" ? shiftDay(today, -6)
          : period === "month" ? `${today.slice(0, 8)}01`
            : shiftDay(today, -29);
    const to = period === "yesterday" ? yesterday : today;
    return comms.filter((c) => {
      const d = localDayKey(c.occurred_at);
      return d >= from && d <= to;
    });
  }, [comms, period, today]);

  const sel = useEraseSelection(useMemo(() => filtered.map((c) => c.id), [filtered]));
  const caller = useMemo(() => describeCallers(filtered), [filtered]);
  const mark = filtered.map((c) => caller(c).mark).find(Boolean);

  // « non aboutis » = manqués + rejetés + bloqués (aucune durée). On les regroupe
  // explicitement et on affiche la tuile (plutôt que de les diluer en silence).
  const counts = filtered.reduce((acc, c) => {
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

  const noticeBlock = (
    <Repli data-testid="calls-notice-details" titre={<span className="row" style={{ gap: 8 }}><Info {...ic} size={18} />{t("views.calls.noticeTitle")}</span>}>
      <p style={{ margin: 0 }}>
        <Trans k="views.calls.notice" tags={{
          b: (c) => <strong>{c}</strong>,
          muted: (c) => <span className="muted">{c}</span>,
        }} />
      </p>
    </Repli>
  );

  // Lot A8 : l'historique et les compteurs d'abord ; la carte « Accord » et l'explication repliée en bas.
  // Exception : sans accord de l'enfant et quand un historique ancien existe au-dessus, une ligne courte
  // reste tout en haut pour mener à la carte « Accord ».
  const hasHistory = comms.length > 0 || erased;

  return (
    <div className="stack" style={{ gap: 20 }}>
      {hasHistory && !sharing && !consent.absent && (
        <div className="account-reminder" role="note" data-testid="calls-consent-shortcut">
          <Phone {...ic} size={18} />
          <div className="row between">
            <span>{t("views.calls.shortcutOff", { name: child.display_name })}</span>
            <button type="button" className="link" onClick={() => {
              const el = document.getElementById("calls-consent-section");
              el?.scrollIntoView({ behavior: "smooth", block: "start" });
              el?.querySelector<HTMLElement>("button")?.focus();
            }}>
              {t("views.calls.shortcutAction")}
            </button>
          </div>
        </div>
      )}

      {!hasHistory ? (
        !explained && <div className="card">{emptyState}</div>
      ) : (
        <>
          <div className="seg screen-periods" role="group" aria-label={t("views.calls.periodLabel")}>
            {CALLS_PERIODS.map((p) => (
              <button key={p} type="button" className={period === p ? "on" : ""} aria-pressed={period === p}
                onClick={() => setPeriod(p)}>{t(`views.calls.periods.${p}`)}</button>
            ))}
          </div>

          <div className="grid cols-4">
            <Tile label={t("views.calls.tiles.incoming")} value={counts.in} icon={PhoneIncoming} tone="sage" />
            <Tile label={t("views.calls.tiles.outgoing")} value={counts.out} icon={PhoneOutgoing} tone="plum" />
            <Tile label={t("views.calls.tiles.unanswered")} value={counts.unanswered} icon={PhoneMissed} tone="danger" />
            <Tile label={t("views.calls.tiles.totalDuration")} value={fmtDuration(counts.duration)} icon={Timer} tone="sand" />
          </div>

          <div className="card" {...page}>
            <EraseBar compact kind="calls" familyId={familyId} child={child} sel={sel} onErased={onErased}
              filtered={period !== "all"} selecting={selecting} onSelectingChange={setSelecting}
              heading={
                <h2 style={{ margin: 0 }}><Trans k="views.calls.logTitle" params={{ total: counts.total }}
                  tags={{ muted: (c) => <span className="muted small">{c}</span> }} /></h2>
              } />
            {comms.length === 0 ? emptyState
              : filtered.length === 0 ? <EmptyState icon={Phone} title={t("views.calls.emptyPeriod")} />
              : <div className="tbl-wrap"><table className="tbl compact calls">
              <thead>
                <tr>
                  {selecting && <th className="col-check"><span className="visually-hidden">{t("erase.selectAll")}</span></th>}
                  <th>{t("views.calls.columns.counterparty")}</th>
                  <th>{t("views.calls.columns.direction")}</th>
                  <th>{t("views.calls.columns.duration")}</th>
                  <th>{t("views.calls.columns.date")}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <tr key={c.id}>
                    {selecting && (
                      <td className="col-check"><RowCheck sel={sel} id={c.id} label={`${callerText(caller(c), "spoken")} — ${fmtDatedTime(c.occurred_at)}`} /></td>
                    )}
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

      <div id="calls-consent-section" className="scroll-anchor">
        <CallConsentCard child={child} consent={consent} />
      </div>
      {noticeBlock}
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
