import { useCallback, useEffect, useRef, useState } from "react";
import { Handshake } from "lucide-react";
import { errorMessage, useI18n } from "../../i18n";
import { summarizeCallConsent, type CallConsentState } from "../../lib/callConsent";
import { fmtAt } from "../../lib/format";
import { useReturnFocus } from "../../lib/focus";
import { supabase } from "../../lib/supabase";
import type { Child } from "../../lib/types";
import { ConfirmBox } from "../ConfirmBox";
import { AttestBox } from "../family/ChildExtras";
import { CardHead } from "../Ui";

/** Une réponse de l'enfant, ou l'autorisation Android, peut arriver d'un instant à l'autre. */
const WAITING_MS = 15_000;

/**
 * LOT 38 — Page « Appels » : où en est l'accord de l'enfant, « Demander l'accord », et
 * l'arrêt par un parent. Le parent ne peut jamais accepter à la place de l'enfant : le
 * serveur (0097) n'a aucune fonction pour cela. `refreshKey` change à chaque relecture.
 */
export function CallConsentCard({ child, refreshKey }: { child: Child; refreshKey: number | null }) {
  const { t } = useI18n();
  const name = child.display_name;
  const [state, setState] = useState<CallConsentState | null>(null);
  const [absent, setAbsent] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const stopButton = useReturnFocus<HTMLButtonElement>(confirming);
  const status = useRef<HTMLDivElement>(null);
  // Seule la dernière lecture lancée écrit l'état ; aucune ne part pendant une action.
  const last = useRef(0);
  const acting = useRef(false);

  const call = useCallback(async (fn: "calls_consent_view" | "calls_consent_request" | "calls_consent_stop") => {
    const mine = ++last.current;
    const { data, error: e } = await supabase.rpc(fn, { p_child_id: child.id });
    if (mine !== last.current) return null;
    if (e) return e;
    setState(data as CallConsentState | null);
    // Pas de réponse utile : serveur plus ancien que la console, la page reste comme avant.
    setAbsent(data === null);
    return null;
  }, [child.id]);

  const refresh = useCallback(async () => {
    if (acting.current) return;
    const e = await call("calls_consent_view");
    if (!e) return;
    if (e.code === "PGRST202" || e.code === "42883") setAbsent(true);
    else setReadError(errorMessage(e));
  }, [call]);
  useEffect(() => { void refresh(); }, [refresh, refreshKey]);

  async function act(fn: "calls_consent_request" | "calls_consent_stop") {
    acting.current = true;
    setBusy(true); setActionError(null);
    const e = await call(fn);
    acting.current = false;
    setBusy(false); setConfirming(false);
    // Le bouton utilisé a disparu : le clavier et le lecteur d'écran reprennent au nouvel état.
    if (!e) { status.current?.focus({ preventScroll: true }); return; }
    // Refusé : l'autre parent ou l'enfant a pu agir entre-temps, l'état est relu.
    setActionError(errorMessage(e));
    await refresh();
  }

  const s = state && summarizeCallConsent(state);
  const waiting = s !== null && (s.pending !== null || s.badge === "waiting");
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, WAITING_MS);
    return () => window.clearInterval(id);
  }, [waiting, refresh]);

  if (absent || child.supervision_ended_at) return null;
  const request = s?.pending;
  const error = s ? actionError : readError;

  return (
    <section className="card stack" style={{ gap: 12 }} aria-labelledby="calls-consent-title" aria-busy={!s && !error} data-testid="calls-consent">
      <CardHead id="calls-consent-title" icon={Handshake} title={t("views.calls.consent.title", { name })}
        sub={t("views.calls.consent.sub", { name })}
        action={s && <span className={`badge ${{ on: "good", waiting: "warn", off: "sand" }[s.badge]}`} data-testid="calls-consent-badge">
          {t(`views.calls.consent.badge.${s.badge}`)}</span>} />
      {s && state && (
        <>
          <div className="stack" style={{ gap: 6 }} role="status" tabIndex={-1} ref={status} data-testid="calls-consent-status">
            <p style={{ margin: 0, fontWeight: 600 }}>
              {t(`views.calls.consent.status.${s.status}`, { name, when: s.at ? fmtAt(s.at) : "", on: s.on, total: s.total })}</p>
            {request && <p style={{ margin: 0 }}>
              {t("views.calls.consent.requested", { when: fmtAt(request.requested_at) })}{" "}
              {request.received_at ? t("views.calls.consent.received", { when: fmtAt(request.received_at) })
                : !s.unreachable && t("views.calls.consent.notReceived")}</p>}
            {s.unreachable && <p style={{ margin: 0 }}>{t("views.calls.consent.unreachable", { name })}</p>}
            {s.ask === "later" && state.next_request_at &&
              <p style={{ margin: 0 }}>{t("views.calls.consent.nextRequest", { when: fmtAt(state.next_request_at) })}</p>}
            {s.childCanEnable && <p className="muted" style={{ margin: 0 }}>{t("views.calls.consent.childCanEnable", { name })}</p>}
          </div>

          {s.ask === "terms" && <>
            <p style={{ margin: 0 }}>{t("views.calls.consent.termsFirst")}</p>
            <AttestBox child={child} refresh onDone={() => { void refresh(); }} />
          </>}
          <div className="row" style={{ gap: 8 }}>
            {(s.ask === "now" || s.ask === "later") && (
              <button type="button" disabled={busy || s.ask === "later"} onClick={() => { void act("calls_consent_request"); }}>
                {t("views.calls.consent.ask", { name })}</button>
            )}
            {s.stop === "sharing" && (
              <button type="button" className="ghost" ref={stopButton} aria-expanded={confirming} disabled={busy}
                onClick={() => setConfirming(true)}>{t("views.calls.consent.stop")}</button>
            )}
            {s.stop === "request" && (
              <button type="button" className="ghost" disabled={busy} onClick={() => { void act("calls_consent_stop"); }}>
                {t("views.calls.consent.cancelRequest")}</button>
            )}
          </div>
          {confirming && s.stop === "sharing" && (
            <ConfirmBox question={<strong>{t("views.calls.consent.stopQuestion", { name })}</strong>} style={{ marginTop: 0 }} actions={<>
              <button type="button" className="btn-danger solid" disabled={busy} onClick={() => { void act("calls_consent_stop"); }}>
                {t("views.calls.consent.stopConfirm")}</button>
              <button type="button" className="ghost" disabled={busy} onClick={() => setConfirming(false)}>
                {t("views.calls.consent.stopCancel")}</button>
            </>}>
              <p className="small" style={{ margin: 0 }}>{t("views.calls.consent.stopHint", { name })}</p>
            </ConfirmBox>
          )}
        </>
      )}
      {error && <p className="msg error" role="alert" style={{ margin: 0 }}>{error}</p>}
      <details className="free-help">
        <summary>{t("views.calls.consent.details")}</summary>
        <ul style={{ margin: "6px 0", paddingInlineStart: 20 }}>
          <li>{t("views.calls.consent.detailsShown")}</li>
          <li>{t("views.calls.consent.detailsHidden")}</li>
          <li>{t("views.calls.consent.detailsHelp")}</li>
          <li>{t("views.calls.consent.detailsChoice", { name })}</li>
        </ul>
      </details>
    </section>
  );
}
