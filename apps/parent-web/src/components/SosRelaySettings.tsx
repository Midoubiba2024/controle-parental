import { useCallback, useEffect, useState } from "react";
import { Phone, Plus, Send, ShieldCheck, Trash2 } from "lucide-react";
import { useI18n } from "../i18n";
import { fmtAgo } from "../lib/format";
import {
  addPhone, deletePhone, formatPhone, loadRelayOverview, normalizePhone, RELAY_CHANNELS, relayReady, resendCode,
  sendRelayTest, updatePhone, verifyPhone, type ParentPhone, type RelayChannel, type RelayOverview, type RelayTestResult,
} from "../lib/sosRelay";
import { ic } from "./icons";

/* =============================================================================
   LOT 20 — Réglages → « Être prévenu d'un SOS » (parent connecté) :
   - numéros au format international, VÉRIFIÉS par un code reçu dessus avant tout
     SMS / WhatsApp (une faute de frappe enverrait le SOS à un inconnu) ;
   - canaux par numéro (SMS, WhatsApp), « montrer à l'enfant » (bouton « Appeler ») ;
   - « Envoyer un test », état de chaque canal (configuré, actif, dernière
     livraison, échec), plafonds et coût indicatif.
   La notification sur cet appareil (Web Push) est réglée juste au-dessus
   (NotificationSettings). L'interface n'affiche que ce que le serveur sait faire.
   ============================================================================= */

type Notice = { tone: "ok" | "error"; text: string } | null;

// Codes d'erreur des RPC du relais (0071) ; tout autre code : « Échec, réessayez ».
const ERRORS = [
  "failed", "invalid_phone", "invalid_label", "too_many", "duplicate", "not_configured", "rate_limited",
  "already_verified", "not_found", "expired", "too_many_attempts", "wrong_code", "not_verified", "forbidden",
  "country_not_allowed", "terms_required",
] as const;
type ErrorCode = (typeof ERRORS)[number];
const errorCode = (code: string | undefined): ErrorCode =>
  (ERRORS as readonly string[]).includes(code ?? "") ? (code as ErrorCode) : "failed";

export function SosRelaySettings() {
  const { t, fmt } = useI18n();
  const [o, setO] = useState<RelayOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [newPhone, setNewPhone] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const r = await loadRelayOverview();
    if (r.error !== null) { setLoadError(r.error); return; }
    if (r.data.error) { setLoadError(t("views.settings.sosRelay.forbidden")); return; }
    setLoadError(null);
    setO(r.data);
  }, [t]);
  useEffect(() => { void refresh(); }, [refresh]);

  const codeNotice = (res: { error?: string; channel?: RelayChannel; code_sent?: boolean }): Notice =>
    res.code_sent
      ? { tone: "ok", text: t("views.settings.sosRelay.codeSent", { channel: t(`views.settings.sosRelay.channel.${res.channel ?? "sms"}`) }) }
      : { tone: "error", text: t(`views.settings.sosRelay.errors.${errorCode(res.error)}`) };

  async function add() {
    const phone = normalizePhone(newPhone);
    if (!phone) { setNotice({ tone: "error", text: t("views.settings.sosRelay.invalidPhone") }); return; }
    if (!newLabel.trim()) { setNotice({ tone: "error", text: t("views.settings.sosRelay.errors.invalid_label") }); return; }
    setBusy("add"); setNotice(null);
    const r = await addPhone(phone, newLabel.trim());
    setBusy(null);
    if (r.error !== null) { setNotice({ tone: "error", text: r.error }); return; }
    if (r.data.id) { setNewPhone(""); setNewLabel(""); }
    setNotice(r.data.id && r.data.error === "not_configured"
      ? { tone: "ok", text: t("views.settings.sosRelay.addedNotVerifiable") }
      : codeNotice(r.data));
    await refresh();
  }

  const smsCost = o ? (o.sms_cost_cents / 100) : 0;
  const waCost = o ? (o.whatsapp_cost_cents / 100) : 0;
  const monthCost = o ? (o.month_sms * smsCost + o.month_whatsapp * waCost) : 0;

  return (
    <section className="card" aria-labelledby="settings-sos-relay" data-testid="sos-relay-settings">
      <div className="card-head">
        <div>
          <h2 id="settings-sos-relay">{t("views.settings.sosRelay.title")}</h2>
          <p className="card-sub">{t("views.settings.sosRelay.sub")}</p>
        </div>
      </div>

      {loadError && <p className="msg error" role="status">{loadError}</p>}

      {/* --- État des canaux ------------------------------------------------------ */}
      <div className="settings-group">
        <h3 className="settings-h3">{t("views.settings.sosRelay.channelsTitle")}</h3>
        {o?.terms_ok === false && (
          <p className="pref-hint" role="status" data-testid="relay-terms-required">{t("views.settings.sosRelay.termsRequired")}</p>
        )}
        <ul className="pref-list">
          <li><span className="pref-name">{t("views.settings.sosRelay.channel.push")}</span>{" "}
            <span className="pref-hint">{t("views.settings.sosRelay.pushHint")}</span></li>
          {RELAY_CHANNELS.map((ch) => (
            <li key={ch} data-testid={`relay-channel-${ch}`}>
              <span className="pref-name">{t(`views.settings.sosRelay.channel.${ch}`)}</span>{" "}
              <span className={`badge ${relayReady(o, ch) ? "good" : "warn"}`}>
                {o === null ? t("common.busy") : relayReady(o, ch) ? t("views.settings.sosRelay.configured") : t("views.settings.sosRelay.notConfigured")}
              </span>
            </li>
          ))}
          <li><span className="pref-name">{t("views.settings.sosRelay.channel.call")}</span>{" "}
            <span className="pref-hint">{t("views.settings.sosRelay.callHint")}</span></li>
        </ul>
        {o && (
          <p className="settings-hint">
            {t("views.settings.sosRelay.caps", { episode: o.episode_cap, daily: o.daily_cap })}{" "}
            {t("views.settings.sosRelay.cost", {
              sms: fmt.number(smsCost, { style: "currency", currency: "EUR" }),
              whatsapp: fmt.number(waCost, { style: "currency", currency: "EUR" }),
            })}{" "}
            {t("views.settings.sosRelay.month", {
              sms: o.month_sms, whatsapp: o.month_whatsapp,
              total: fmt.number(monthCost, { style: "currency", currency: "EUR" }),
            })}
          </p>
        )}
      </div>

      {/* --- Mes numéros ------------------------------------------------------------- */}
      <div className="settings-group">
        <h3 className="settings-h3">{t("views.settings.sosRelay.phonesTitle")}</h3>
        {o && o.phones.length === 0 && <p className="settings-hint" style={{ marginTop: 0 }}>{t("views.settings.sosRelay.phonesEmpty")}</p>}
        <ul className="device-list">
          {o?.phones.map((p) => (
            <PhoneRow key={p.id} p={p} o={o} busy={busy} setBusy={setBusy} setNotice={setNotice} refresh={refresh} codeNotice={codeNotice} />
          ))}
        </ul>
        {(o?.phones.length ?? 0) < 3 && (
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginTop: 10 }}>
            <label className="fld">
              {t("views.settings.sosRelay.phoneLabel")}
              <input type="tel" inputMode="tel" autoComplete="tel" value={newPhone} data-testid="relay-new-phone"
                onChange={(e) => setNewPhone(e.target.value)} placeholder={t("views.settings.sosRelay.phonePlaceholder")} />
            </label>
            <label className="fld">
              {t("views.settings.sosRelay.nameLabel")}
              <input type="text" maxLength={30} value={newLabel} data-testid="relay-new-label"
                onChange={(e) => setNewLabel(e.target.value)} placeholder={t("views.settings.sosRelay.namePlaceholder")} />
            </label>
            <button type="button" disabled={busy !== null} onClick={() => { void add(); }} data-testid="relay-add">
              <Plus {...ic} size={18} />{t("views.settings.sosRelay.add")}
            </button>
          </div>
        )}
        <p className="settings-hint">{t("views.settings.sosRelay.contentHint")}</p>
        {notice && <p className={`msg ${notice.tone}`} role="status" style={{ marginTop: 12 }} data-testid="relay-notice">{notice.text}</p>}
      </div>
    </section>
  );
}

function PhoneRow({ p, o, busy, setBusy, setNotice, refresh, codeNotice }: {
  p: ParentPhone; o: RelayOverview; busy: string | null;
  setBusy: (b: string | null) => void; setNotice: (n: Notice) => void; refresh: () => Promise<void>;
  codeNotice: (r: { error?: string; channel?: RelayChannel; code_sent?: boolean }) => Notice;
}) {
  const { t } = useI18n();
  const [code, setCode] = useState("");

  async function verify() {
    setBusy(`verify-${p.id}`); setNotice(null);
    const r = await verifyPhone(p.id, code.trim());
    setBusy(null);
    if (r.error !== null) { setNotice({ tone: "error", text: r.error }); return; }
    setNotice(r.data.verified
      ? { tone: "ok", text: t("views.settings.sosRelay.verified") }
      : { tone: "error", text: t(`views.settings.sosRelay.errors.${errorCode(r.data.error)}`) });
    setCode("");
    await refresh();
  }
  async function test(ch: RelayChannel) {
    setBusy(`test-${p.id}-${ch}`); setNotice(null);
    const r = await sendRelayTest(p.id, ch);
    setBusy(null);
    const channel = t(`views.settings.sosRelay.channel.${ch}`);
    const text: Record<RelayTestResult, string> = {
      sent: t("views.settings.sosRelay.testSent", { channel }),
      pending: t("views.settings.sosRelay.testPending", { channel }),
      failed: t("views.settings.sosRelay.testFailed", { channel }),
      not_configured: t("views.settings.sosRelay.notConfiguredLong", { channel }),
      not_verified: t("views.settings.sosRelay.testNotVerified"),
      rate_limited: t("views.settings.sosRelay.testRateLimited"),
    };
    setNotice({ tone: r.result === "sent" ? "ok" : "error", text: text[r.result] });
    await refresh();
  }
  async function toggle(patch: { sms?: boolean; whatsapp?: boolean; show_to_child?: boolean }) {
    const r = await updatePhone(p.id, patch);
    if (r.error !== null || r.data.error) {
      // Textes en vigueur non acceptés : le dire précisément (sinon « échec »).
      const code = r.error === null && r.data.error === "terms_required" ? "terms_required" : null;
      setNotice({ tone: "error", text: code ? t(`views.settings.sosRelay.errors.${code}`) : t("views.settings.sosRelay.saveFailed") });
    }
    await refresh();
  }
  const enabled = (ch: RelayChannel) => (ch === "sms" ? p.sms_enabled : p.whatsapp_enabled);

  return (
    <li data-testid="relay-phone" className="relay-phone">
      <div className="relay-phone-body">
        {/* Nom, puis « numéro + pastille » : le numéro n'est JAMAIS coupé (seule la
            pastille peut passer à la ligne) ; isolé et de gauche à droite en RTL. */}
        <div className="relay-phone-head">
          <strong className="relay-phone-name"><Phone {...ic} size={16} /> {p.label}</strong>
          <span className="relay-phone-line">
            <bdi dir="ltr" className="relay-phone-number muted" data-testid="relay-phone-number">{formatPhone(p.phone)}</bdi>
            {p.verified
              ? <span className="badge good"><ShieldCheck {...ic} size={14} /> {t("views.settings.sosRelay.verifiedBadge")}</span>
              : <span className="badge warn">{t("views.settings.sosRelay.unverifiedBadge")}</span>}
          </span>
        </div>

        {!p.verified && (
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end", margin: "8px 0" }}>
            <label className="fld">
              {t("views.settings.sosRelay.codeLabel")}
              <input type="text" inputMode="numeric" pattern="[0-9]*" maxLength={6} value={code} data-testid="relay-code"
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
            </label>
            <button type="button" disabled={busy !== null || code.length !== 6} onClick={() => { void verify(); }} data-testid="relay-verify">
              {t("views.settings.sosRelay.verify")}
            </button>
            <button type="button" className="ghost" disabled={busy !== null}
              onClick={() => { void (async () => { const r = await resendCode(p.id); setNotice(r.error !== null ? { tone: "error", text: r.error } : codeNotice(r.data)); await refresh(); })(); }}>
              {t("views.settings.sosRelay.resend")}
            </button>
          </div>
        )}

        <ul className="pref-list" style={{ marginTop: 6 }}>
          {RELAY_CHANNELS.map((ch) => {
            const s = p.channels?.[ch];
            const failing = !!s?.last_failed_at && (!s.last_sent_at || s.last_failed_at > s.last_sent_at);
            return (
              <li key={ch}>
                <label className="pref-row">
                  <input type="checkbox" checked={enabled(ch)} data-testid={`relay-toggle-${ch}`}
                    onChange={(e) => { void toggle(ch === "sms" ? { sms: e.target.checked } : { whatsapp: e.target.checked }); }} />
                  <span>
                    <span className="pref-name">{t(`views.settings.sosRelay.channel.${ch}`)}</span>
                    <span className="pref-hint">
                      {!relayReady(o, ch) ? t("views.settings.sosRelay.notConfigured")
                        : !p.verified ? t("views.settings.sosRelay.needsVerification")
                        : !enabled(ch) ? t("views.settings.sosRelay.off")
                        : failing ? t("views.settings.sosRelay.lastFailed", { ago: fmtAgo(s!.last_failed_at!), error: s?.last_error ?? "" })
                        : s?.last_sent_at ? t("views.settings.sosRelay.lastSent", { ago: fmtAgo(s.last_sent_at) })
                        : t("views.settings.sosRelay.active")}
                    </span>
                  </span>
                </label>
                {p.verified && relayReady(o, ch) && (
                  <button type="button" className="ghost" disabled={busy !== null} onClick={() => { void test(ch); }}
                    data-testid={`relay-test-${ch}`}>
                    <Send {...ic} size={16} />{busy === `test-${p.id}-${ch}` ? t("views.settings.sosRelay.testSending") : t("views.settings.sosRelay.test")}
                  </button>
                )}
              </li>
            );
          })}
          <li>
            <label className="pref-row">
              <input type="checkbox" checked={p.show_to_child} onChange={(e) => { void toggle({ show_to_child: e.target.checked }); }} />
              <span>
                <span className="pref-name">{t("views.settings.sosRelay.showToChild")}</span>
                <span className="pref-hint">{t("views.settings.sosRelay.showToChildHint", { label: p.label })}</span>
              </span>
            </label>
          </li>
        </ul>
      </div>
      <button type="button" className="ghost relay-remove" aria-label={t("views.settings.sosRelay.removeLabel", { label: p.label })}
        onClick={() => { void (async () => { await deletePhone(p.id); await refresh(); })(); }}>
        <Trash2 {...ic} size={18} />{t("views.settings.sosRelay.remove")}
      </button>
    </li>
  );
}
