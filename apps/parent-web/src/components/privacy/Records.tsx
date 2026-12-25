import { useCallback, useEffect, useState } from "react";
import { ClipboardCheck, Inbox } from "lucide-react";
import { useI18n } from "../../i18n";
import { handleDataRequest, listConsents, listDataRequests } from "../../lib/family";
import { fmtDateTime } from "../../lib/format";
import { legalVersionOk } from "../../lib/legal";
import type { Child, Consent, DataRequest } from "../../lib/types";
import { CardHead, EmptyState, useShowMore } from "../Ui";
import { ConfirmBox } from "../ConfirmBox";
import { useReturnFocus } from "../../lib/focus";

const PURPOSES = ["parental_authority", "child_informed", "supervision", "wellbeing_analysis", "full_web_history", "location_tracking", "call_details"] as const;
type Purpose = (typeof PURPOSES)[number];

/** Accords enregistrés (K4) : attestation du parent, réponse de l'enfant, fonctions sensibles. */
export function ConsentsCard({ child }: { child: Child }) {
  const { t, fmt } = useI18n();
  // Version des textes : une date (« 2026-12-01 ») est affichée en toutes lettres.
  const version = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? fmt.date(`${v}T12:00:00`, { day: "numeric", month: "long", year: "numeric" }) : v);
  const [rows, setRows] = useState<Consent[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void listConsents(child.id).then((r) => { if (active) { setRows(r.data ?? []); setErr(r.error ?? null); } });
    return () => { active = false; };
  }, [child.id]);
  const list = rows ?? [];
  const { visible, button } = useShowMore(list);
  // Même règle que la page Famille et le serveur (app.has_parental_attestation) : une
  // attestation sur la version de base des textes ou plus récente (LOT 26).
  const attested = PURPOSES.slice(0, 2).every((p) => list.some((c) =>
    c.purpose === p && c.granted && c.basis === "parental_authority" && legalVersionOk(c.version)));
  const childAnswered = list.some((c) => c.purpose === "supervision");
  const purpose = (p: string) => (PURPOSES as readonly string[]).includes(p)
    ? t(`views.privacy.consents.purposes.${p as Purpose}`) : t("views.privacy.consents.purposes.other");
  const who = (c: Consent) => c.basis === "parental_authority"
    ? (c.granted_by ? t("views.privacy.consents.who.parent") : t("views.privacy.consents.who.system"))
    : t(`views.privacy.consents.who.${c.basis}`);
  // Origine de l'inscription (0048) : attestation ou réponse (rpc), activation ou
  // coupure d'une fonction sensible dans sa page, reprise d'un réglage antérieur.
  const origin = (c: Consent) => {
    const k = c.source === "activation" || c.source === "deactivation" || c.source === "legacy" ? c.source
      : c.basis === "parental_authority" ? "attestation" : "answer";
    return t(`views.privacy.consents.origin.${k}`);
  };
  // « Refus » : l'enfant a dit non ; « Retrait » : ce qui était accordé est coupé, par lui (appels, LOT 38) ou par un parent.
  const state = (c: Consent) => c.granted ? t("views.privacy.consents.granted")
    : c.basis === "parental_authority" || c.source === "deactivation" ? t("views.privacy.consents.withdrawn") : t("views.privacy.consents.refused");

  return (
    <section className="card stack" style={{ gap: 12 }} aria-labelledby="consents-title" data-testid="consents-card">
      <CardHead id="consents-title" icon={ClipboardCheck} title={t("views.privacy.consents.title", { name: child.display_name })}
        sub={t("views.privacy.consents.intro")} />
      {err && <p className="msg error" role="alert">{err}</p>}
      {rows && !attested && <p className="note" style={{ margin: 0 }}>{t("views.privacy.consents.attestMissing", { name: child.display_name })}</p>}
      {rows && attested && !childAnswered && <p className="note" style={{ margin: 0 }}>{t("views.privacy.consents.childPending", { name: child.display_name })}</p>}
      {rows && list.length === 0 ? <EmptyState title={t("views.privacy.consents.none")} /> : (
        <ul className="stack" style={{ listStyle: "none", margin: 0, padding: 0, gap: 8 }}>
          {visible.map((c) => (
            <li key={c.id} className="device-item">
              <span className={`badge ${c.granted ? "sage" : "sand"}`}>{state(c)}</span>
              <span style={{ flex: "1 1 200px", minWidth: 0 }}>
                <span style={{ fontWeight: 600 }}>{purpose(c.purpose)}</span>
                <span className="small muted" style={{ display: "block" }}>{c.version === "legacy"
                  ? t("views.privacy.consents.metaLegacy", { who: who(c), origin: origin(c) })
                  : t("views.privacy.consents.meta", { who: who(c), origin: origin(c), version: version(c.version) })}</span>
              </span>
              <time className="small muted" dateTime={c.created_at}>{fmtDateTime(c.created_at)}</time>
            </li>
          ))}
        </ul>
      )}
      {button}
    </section>
  );
}

/** Demandes de l'enfant sur ses données (K10) : copie ou effacement, à traiter sous un mois. */
export function DataRequestsCard({ child }: { child: Child }) {
  const { t, fmt } = useI18n();
  const [rows, setRows] = useState<DataRequest[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [declining, setDeclining] = useState<string | null>(null);
  // Bouton « Refuser… » qui a ouvert le motif : il reprend le focus à l'annulation.
  const [lastOpener, setLastOpener] = useState<string | null>(null);
  const declineBtn = useReturnFocus<HTMLButtonElement>(declining !== null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const r = await listDataRequests(child.id);
    if (r.error) setErr(r.error); else setRows(r.data ?? []);
  }, [child.id]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function answer(id: string, status: "done" | "declined") {
    setBusy(true); setErr(null);
    const error = await handleDataRequest(id, status, status === "declined" ? note : undefined);
    setBusy(false);
    if (error) { setErr(error); return; }
    setDeclining(null); setNote("");
    void refresh();
  }
  const status = (s: DataRequest["status"]) => t(s === "pending" ? "views.privacy.dataRequests.statusPending"
    : s === "done" ? "views.privacy.dataRequests.statusDone" : s === "declined" ? "views.privacy.dataRequests.statusDeclined"
    : "views.privacy.dataRequests.statusCancelled");
  // Un mois plus tard, borné au dernier jour du mois (31 janvier → 28 ou 29 février).
  const due = (iso: string) => {
    const d = new Date(iso);
    const day = d.getDate();
    d.setDate(1); d.setMonth(d.getMonth() + 1);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    return fmt.date(d, { day: "numeric", month: "long", year: "numeric" });
  };

  return (
    <section className="card stack" style={{ gap: 12 }} aria-labelledby="dr-title" data-testid="data-requests">
      <CardHead id="dr-title" icon={Inbox} title={t("views.privacy.dataRequests.title", { name: child.display_name })}
        sub={t("views.privacy.dataRequests.intro")} />
      {err && <p className="msg error" role="alert">{err}</p>}
      {rows.length === 0 ? <EmptyState title={t("views.privacy.dataRequests.none")} /> : rows.map((q) => (
        <div key={q.id} className="panel stack" style={{ gap: 8 }}>
          <div className="row between" style={{ gap: 10 }}>
            <strong>{q.kind === "access" ? t("views.privacy.dataRequests.kindAccess") : t("views.privacy.dataRequests.kindErasure")}</strong>
            <span className={`badge ${q.status === "pending" ? "accent" : "sand"}`}>{status(q.status)}</span>
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            <time dateTime={q.created_at}>{fmtDateTime(q.created_at)}</time>
            {q.status === "pending" && <> · {t("views.privacy.dataRequests.due", { date: due(q.created_at) })}</>}
          </p>
          {q.child_note && <p style={{ margin: 0, overflowWrap: "anywhere", unicodeBidi: "isolate" }}>{t("views.privacy.dataRequests.childNote", { note: q.child_note })}</p>}
          {q.response_note && <p style={{ margin: 0, overflowWrap: "anywhere" }}>{t("views.privacy.dataRequests.yourAnswer", { note: q.response_note })}</p>}
          {q.status === "pending" && (
            <>
              <p className="card-sub" style={{ margin: 0 }}>{q.kind === "access" ? t("views.privacy.dataRequests.accessHint") : t("views.privacy.dataRequests.erasureHint")}</p>
              <div className="row" style={{ gap: 8 }}>
                <button type="button" disabled={busy || declining === q.id} onClick={() => void answer(q.id, "done")}>{t("views.privacy.dataRequests.markDone")}</button>
                <button type="button" className="ghost" disabled={busy} aria-expanded={declining === q.id}
                  ref={lastOpener === q.id ? declineBtn : undefined}
                  onClick={() => { setLastOpener(q.id); setDeclining(declining === q.id ? null : q.id); setNote(""); }}>
                  {t("views.privacy.dataRequests.decline")}
                </button>
              </div>
              {declining === q.id && (
                <ConfirmBox question={t("views.privacy.dataRequests.declineQuestion")} actions={<>
                  <button type="button" className="btn-danger solid" disabled={busy || !note.trim()} onClick={() => void answer(q.id, "declined")}>
                    {busy ? t("common.busy") : t("views.privacy.dataRequests.declineSubmit")}
                  </button>
                  <button type="button" className="ghost" disabled={busy} onClick={() => { setDeclining(null); setNote(""); }}>{t("views.privacy.dataRequests.cancel")}</button>
                </>}>
                  <label htmlFor={`decline-${q.id}`}>{t("views.privacy.dataRequests.declineLabel")}
                    <textarea id={`decline-${q.id}`} value={note} maxLength={500} rows={3} onChange={(e) => setNote(e.target.value)} />
                  </label>
                </ConfirmBox>
              )}
            </>
          )}
        </div>
      ))}
    </section>
  );
}
