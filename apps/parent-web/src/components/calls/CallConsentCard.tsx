import { useRef, useState } from "react";
import { Handshake } from "lucide-react";
import { useI18n } from "../../i18n";
import { fmtAt } from "../../lib/format";
import { useReturnFocus } from "../../lib/focus";
import type { Child } from "../../lib/types";
import { ConfirmBox } from "../ConfirmBox";
import { AttestBox } from "../family/ChildExtras";
import { CardHead } from "../Ui";
import type { CallConsent } from "./useCallConsent";

/**
 * LOT 38 — Page « Appels » : où en est l'accord de l'enfant, « Demander l'accord », et
 * l'arrêt par un parent. Le parent ne peut jamais accepter à la place de l'enfant : le
 * serveur (0097) n'a aucune fonction pour cela.
 */
export function CallConsentCard({ child, consent }: { child: Child; consent: CallConsent }) {
  const { t } = useI18n();
  const name = child.display_name;
  const { state, summary: s, busy } = consent;
  const [confirming, setConfirming] = useState(false);
  const stopButton = useReturnFocus<HTMLButtonElement>(confirming);
  const status = useRef<HTMLDivElement>(null);

  async function act(fn: Parameters<CallConsent["act"]>[0]) {
    const done = await consent.act(fn);
    setConfirming(false);
    // Le bouton utilisé a disparu : le clavier et le lecteur d'écran reprennent au nouvel état.
    if (done) status.current?.focus({ preventScroll: true });
  }

  if (consent.absent) return null;
  const request = s?.pending;
  const error = s ? consent.actionError : consent.readError;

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
            {s.ask === "now" && !s.unreachable && <p style={{ margin: 0 }}>{t("views.calls.consent.askHint", { name })}</p>}
            {s.childCanEnable && <p className="muted" style={{ margin: 0 }}>{t("views.calls.consent.childCanEnable", { name })}</p>}
          </div>

          {s.ask === "terms" && <>
            <p style={{ margin: 0 }}>{t("views.calls.consent.termsFirst")}</p>
            <AttestBox child={child} refresh onDone={() => { void consent.refresh(); }} />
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
          <li>{t("views.calls.consent.detailsNumber")}</li>
          <li>{t("views.calls.consent.detailsHidden")}</li>
          <li>{t("views.calls.consent.detailsHelp")}</li>
          <li>{t("views.calls.consent.detailsChoice", { name })}</li>
        </ul>
      </details>
    </section>
  );
}
