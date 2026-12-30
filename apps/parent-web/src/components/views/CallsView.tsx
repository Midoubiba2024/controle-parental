import { useCallback, useEffect, useMemo, useState } from "react";
import { errorMessage, labelMap, t, Trans, useI18n } from "../../i18n";
import type { ObservationData } from "../../lib/observation";
import { describeCallers, type CallerShown } from "../../lib/callNumbers";
import { dayKey, fmtCallDuration, fmtDatedTime, fmtDuration, localDayKey, shiftDay } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import { Info, Moon, Pencil, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, ShieldAlert, Timer, Users } from "lucide-react";
import { Tile, EmptyState } from "../Ui";
import { CallConsentCard } from "../calls/CallConsentCard";
import { useCallConsent } from "../calls/useCallConsent";
import { ic, icSm } from "../icons";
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

/** Formate un numéro normalisé (+33639980001 → 06 39 98 00 01) pour une lecture claire. */
function formatFullNumber(raw: string): string {
  const s = raw.trim();
  const fr = /^\+33([1-9]\d{8})$/.exec(s);
  if (fr) {
    const local = `0${fr[1]}`;
    return local.replace(/(\d{2})(?=\d)/g, "$1 ").trim();
  }
  return s;
}

/** Appel de nuit : entre 22 h 00 et 6 h 59 (heure locale). */
function isNightCall(iso: string): boolean {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const h = d.getHours();
  return h >= 22 || h < 7;
}

export function CallsView({ obs, familyId, child }: { obs: ObservationData; familyId: string; child: Child }) {
  const { t } = useI18n();
  const [period, setPeriod] = useState<CallsPeriod>("all");
  const [selecting, setSelecting] = useState(false);
  const consent = useCallConsent(child, obs.fetchedAt);

  // Lot B2 + Lot 39 : lecture via calls_list_with_numbers (repli transparent sur obs.comms si serveur antérieur à 0114).
  const [richComms, setRichComms] = useState<CommEvent[] | null>(null);
  const [canName, setCanName] = useState(false);
  const [namingHash, setNamingHash] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [nameBusy, setNameBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  const loadRich = useCallback(async () => {
    const { data, error } = await supabase.rpc("calls_list_with_numbers", { p_child_id: child.id, p_limit: 500 });
    if (error) {
      setRichComms(null);
      setCanName(false);
      return;
    }
    if (Array.isArray(data)) {
      setRichComms(data as CommEvent[]);
      setCanName(true);
    }
  }, [child.id]);

  useEffect(() => {
    void loadRich();
  }, [loadRich, obs.fetchedAt, consent.summary?.badge]);

  const reloadAll = useCallback(async () => {
    await Promise.all([obs.reload(), loadRich()]);
  }, [obs, loadRich]);

  const { erased, onErased, page } = useErased(reloadAll);
  const comms = richComms ?? obs.comms;

  async function saveContactName(hash: string) {
    setNameBusy(true);
    setNameError(null);
    const { error } = await supabase.rpc("call_contact_set", {
      p_child_id: child.id,
      p_counterparty_hash: hash,
      p_display_name: nameDraft.trim() || null,
    });
    setNameBusy(false);
    if (error) {
      setNameError(errorMessage(error));
      return;
    }
    setNamingHash(null);
    setNameDraft("");
    await loadRich();
  }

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

  // « non aboutis » = manqués + rejetés + bloqués (aucune durée). On compte aussi appels de nuit et masqués (Lot 39).
  const counts = filtered.reduce((acc, c) => {
    acc.total++;
    if (c.direction === "incoming") acc.in++;
    else if (c.direction === "outgoing") acc.out++;
    else acc.unanswered++;      // missed | rejected | blocked
    acc.duration += c.duration_ms ?? 0;
    if (isNightCall(c.occurred_at)) acc.night++;
    if (!c.counterparty_hash) acc.masked++;
    return acc;
  }, { total: 0, in: 0, out: 0, unanswered: 0, duration: 0, night: 0, masked: 0 });

  // Lot 39 : correspondants les plus fréquents sur la période.
  const topCallers = useMemo(() => {
    const map = new Map<string, {
      hash: string; sample: CommEvent; count: number; durationMs: number; night: number;
    }>();
    for (const c of filtered) {
      if (!c.counterparty_hash) continue;
      const cur = map.get(c.counterparty_hash);
      if (cur) {
        cur.count++;
        cur.durationMs += c.duration_ms ?? 0;
        if (isNightCall(c.occurred_at)) cur.night++;
        if (!cur.sample.full_number && c.full_number) cur.sample = c;
        if (!cur.sample.contact_name && c.contact_name) cur.sample = c;
      } else {
        map.set(c.counterparty_hash, {
          hash: c.counterparty_hash,
          sample: c,
          count: 1,
          durationMs: c.duration_ms ?? 0,
          night: isNightCall(c.occurred_at) ? 1 : 0,
        });
      }
    }
    return [...map.values()].sort((a, b) => b.count - a.count || b.durationMs - a.durationMs).slice(0, 8);
  }, [filtered]);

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
                      <td className="col-check"><RowCheck sel={sel} id={c.id} label={`${callerText(c, caller(c), "spoken")} — ${fmtDatedTime(c.occurred_at)}`} /></td>
                    )}
                    <td className="who">
                      <CallerName event={c} shown={caller(c)} />
                      {canName && c.counterparty_hash && namingHash !== c.counterparty_hash && (
                        <button type="button" className="link" style={{ marginInlineStart: 8, fontSize: "var(--fs-caption)" }}
                          onClick={() => {
                            setNamingHash(c.counterparty_hash);
                            setNameDraft(c.contact_name ?? "");
                            setNameError(null);
                          }}>
                          {c.contact_name ? t("views.calls.contacts.rename") : t("views.calls.contacts.name")}
                        </button>
                      )}
                      {canName && c.counterparty_hash && namingHash === c.counterparty_hash && (
                        <form className="row" style={{ gap: 6, marginTop: 6 }} onSubmit={(e) => { e.preventDefault(); void saveContactName(c.counterparty_hash!); }}>
                          <input type="text" value={nameDraft} maxLength={60}
                            aria-label={t("views.calls.contacts.inputLabel")}
                            placeholder={t("views.calls.contacts.placeholder")}
                            onChange={(e) => setNameDraft(e.target.value)} style={{ width: 160 }} />
                          <button type="submit" aria-busy={nameBusy}>{t("views.rules.timeLimits.save")}</button>
                          <button type="button" className="ghost" onClick={() => { setNamingHash(null); setNameError(null); }}>
                            {t("views.rules.instantControl.cancel")}
                          </button>
                        </form>
                      )}
                    </td>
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

          {(counts.night > 0 || counts.masked > 0) && (
            <div className="row" style={{ gap: 10, flexWrap: "wrap" }} data-testid="calls-extra-stats">
              {counts.night > 0 && (
                <span className="badge sand">
                  <Moon {...icSm} size={14} style={{ marginInlineEnd: 5 }} />
                  {t("views.calls.stats.night", { count: counts.night })}
                </span>
              )}
              {counts.masked > 0 && (
                <span className="badge">
                  <ShieldAlert {...icSm} size={14} style={{ marginInlineEnd: 5 }} />
                  {t("views.calls.stats.masked", { count: counts.masked })}
                </span>
              )}
            </div>
          )}

          {topCallers.length > 0 && (
            <Repli data-testid="calls-top-callers"
              titre={<span className="row" style={{ gap: 8 }}><Users {...ic} size={18} />{t("views.calls.topCallers.title", { count: topCallers.length })}</span>}>
              <p className="muted small" style={{ marginTop: 0 }}>{t("views.calls.topCallers.hint")}</p>
              <ul className="stack" style={{ listStyle: "none", padding: 0, margin: 0, gap: 8 }}>
                {topCallers.map((tc) => (
                  <li key={tc.hash} className="row between" style={{ gap: 8, flexWrap: "wrap", padding: "6px 0", borderBottom: "1px solid var(--c-divider)" }}>
                    <div>
                      <strong>
                        <CallerName event={tc.sample} shown={caller(tc.sample)} />
                      </strong>
                      <div className="muted small">
                        {t("views.calls.topCallers.meta", {
                          count: tc.count,
                          duration: tc.durationMs > 0 ? fmtDuration(tc.durationMs) : t("common.none"),
                        })}
                        {tc.night > 0 ? ` · ${t("views.calls.stats.night", { count: tc.night })}` : ""}
                      </div>
                    </div>
                    {canName && (
                      namingHash === tc.hash ? (
                        <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); void saveContactName(tc.hash); }}>
                          <input type="text" value={nameDraft} maxLength={60}
                            aria-label={t("views.calls.contacts.inputLabel")}
                            placeholder={t("views.calls.contacts.placeholder")}
                            onChange={(e) => setNameDraft(e.target.value)} style={{ width: 170 }} />
                          <button type="submit" aria-busy={nameBusy}>{t("views.rules.timeLimits.save")}</button>
                          <button type="button" className="ghost" onClick={() => { setNamingHash(null); setNameError(null); }}>
                            {t("views.rules.instantControl.cancel")}
                          </button>
                        </form>
                      ) : (
                        <button type="button" className="ghost" onClick={() => {
                          setNamingHash(tc.hash);
                          setNameDraft(tc.sample.contact_name ?? "");
                          setNameError(null);
                        }}>
                          <Pencil {...icSm} size={14} />
                          {tc.sample.contact_name ? t("views.calls.contacts.rename") : t("views.calls.contacts.name")}
                        </button>
                      )
                    )}
                  </li>
                ))}
              </ul>
              {nameError && <p className="msg error" role="alert" style={{ marginTop: 8 }}>{nameError}</p>}
            </Repli>
          )}
        </>
      )}

      <div id="calls-consent-section" className="scroll-anchor">
        <CallConsentCard child={child} consent={consent} />
      </div>
      {noticeBlock}
    </div>
  );
}

/** Affiche le nom donné par le parent et/ou le numéro complet (Lot B2), ou les 4 derniers chiffres pour l'historique antérieur. */
function callerText(ev: CommEvent, { kind, end, mark }: CallerShown, form: "seen" | "spoken"): string {
  const num = ev.full_number ? formatFullNumber(ev.full_number) : null;
  const base = num ?? (
    kind === "hidden" ? t("views.calls.hiddenNumber")
      : kind === "special" ? t("views.calls.specialNumber")
        : t(form === "seen" ? "views.calls.numberEnd" : "views.calls.numberEndSpoken", { end: end ?? "" })
  );
  const withMark = !num && mark ? t("views.calls.marked", { label: base, mark }) : base;
  return ev.contact_name ? `${ev.contact_name} (${withMark})` : withMark;
}

function CallerName({ event, shown }: { event: CommEvent; shown: CallerShown }) {
  if (event.full_number) {
    const formatted = formatFullNumber(event.full_number);
    return (
      <>
        {event.contact_name && <strong>{event.contact_name} </strong>}
        <bdi dir="ltr">{formatted}</bdi>
      </>
    );
  }
  if (shown.kind !== "number") {
    return (
      <>
        {event.contact_name && <strong>{event.contact_name} </strong>}
        {callerText({ ...event, contact_name: null }, shown, "seen")}
      </>
    );
  }
  return (
    <>
      {event.contact_name && <strong>{event.contact_name} </strong>}
      <bdi dir="ltr" aria-hidden="true">{callerText({ ...event, contact_name: null }, shown, "seen")}</bdi>
      <span className="visually-hidden">{callerText({ ...event, contact_name: null }, shown, "spoken")}</span>
    </>
  );
}
