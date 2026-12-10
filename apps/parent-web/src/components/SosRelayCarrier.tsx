import { useState } from "react";
import { KeyRound, RefreshCw, Send, Trash2 } from "lucide-react";
import { useI18n } from "../i18n";
import {
  CARRIERS, clearFreeCredentials, formatPhone, isCarrier, resendCode, sendRelayTest, setFreeCredentials, setPhoneCarrier,
  type Carrier, type ParentPhone, type RelayOverview, type RelayTestResult,
} from "../lib/sosRelay";
import { ic } from "./icons";

/* =============================================================================
   LOT 26 — Opérateur d'un numéro et SMS GRATUITS par Free Mobile.

   Vérité affichée, sans promettre l'impossible :
   - Free Mobile offre à ses abonnés l'option gratuite « Notifications par SMS » :
     un identifiant et une clé qui envoient un SMS UNIQUEMENT vers la ligne Free
     titulaire. Le parent les saisit ici, une fois, en ÉCRITURE SEULE : la clé n'est
     jamais réaffichée (ni par la console, ni par le serveur) ; on montre seulement
     « clé enregistrée le … », « remplacer » et « retirer ».
   - Orange, SFR, Bouygues Telecom et les autres n'ont pas de passerelle personnelle
     gratuite : leurs SMS passent par le service SMS payant du serveur s'il est
     configuré ; sinon, notification et bouton « Appeler » seulement.
   ============================================================================= */

type Notice = { tone: "ok" | "error"; text: string } | null;

// Codes d'erreur des RPC du LOT 26 ; tout autre code : « Échec, réessayez ».
const FREE_ERRORS = ["invalid_free_user", "invalid_free_key", "invalid_carrier", "not_found", "forbidden"] as const;
type FreeError = (typeof FREE_ERRORS)[number] | "failed";
const freeError = (code: string | undefined): FreeError =>
  (FREE_ERRORS as readonly string[]).includes(code ?? "") ? (code as FreeError) : "failed";

/** Liste déroulante de l'opérateur (ajout d'un numéro, ou numéro existant). */
export function CarrierSelect({ value, onChange, disabled, testId }: {
  value: Carrier; onChange: (c: Carrier) => void; disabled?: boolean; testId: string;
}) {
  const { t } = useI18n();
  return (
    <label className="fld">
      {t("views.settings.sosRelay.carrier.label")}
      <select value={value} disabled={disabled} data-testid={testId}
        onChange={(e) => { if (isCarrier(e.target.value)) onChange(e.target.value); }}>
        {CARRIERS.map((c) => <option key={c} value={c}>{t(`views.settings.sosRelay.carrier.names.${c}`)}</option>)}
      </select>
    </label>
  );
}

/** Aide pas à pas : où trouver l'identifiant et la clé dans l'Espace abonné Free. */
export function FreeHelp({ phone }: { phone?: string }) {
  const { t } = useI18n();
  return (
    <details className="free-help" data-testid="free-help">
      <summary>{t("views.settings.sosRelay.free.helpTitle")}</summary>
      <ol>
        <li>{phone
          ? t("views.settings.sosRelay.free.step1For", { phone: formatPhone(phone) })
          : t("views.settings.sosRelay.free.step1")}</li>
        <li>{t("views.settings.sosRelay.free.step2")}</li>
        <li>{t("views.settings.sosRelay.free.step3")}</li>
        <li>{t("views.settings.sosRelay.free.step4")}</li>
      </ol>
      <p className="pref-hint">{t("views.settings.sosRelay.free.sameLine")}</p>
    </details>
  );
}

/** Les deux champs Free. La clé : champ masqué, jamais pré-rempli ni relu. */
export function FreeCredentialsFields({ user, setUser, secret, setSecret, idPrefix }: {
  user: string; setUser: (v: string) => void; secret: string; setSecret: (v: string) => void; idPrefix: string;
}) {
  const { t } = useI18n();
  return (
    <div className="row free-fields">
      <label className="fld">
        {t("views.settings.sosRelay.free.userLabel")}
        <input type="text" inputMode="numeric" autoComplete="off" spellCheck={false} maxLength={12} value={user}
          data-testid={`${idPrefix}-free-user`} onChange={(e) => setUser(e.target.value.replace(/\D/g, ""))}
          placeholder={t("views.settings.sosRelay.free.userPlaceholder")} />
      </label>
      <label className="fld">
        {t("views.settings.sosRelay.free.keyLabel")}
        <input type="password" autoComplete="new-password" spellCheck={false} maxLength={128} value={secret}
          data-testid={`${idPrefix}-free-key`} onChange={(e) => setSecret(e.target.value)} />
      </label>
    </div>
  );
}

/** Notice d'un essai d'envoi (mêmes résultats que « Envoyer un test »). */
export function testNotice(t: ReturnType<typeof useI18n>["t"], result: RelayTestResult, channel: string): Notice {
  const text: Record<RelayTestResult, string> = {
    sent: t("views.settings.sosRelay.testSent", { channel }),
    pending: t("views.settings.sosRelay.testPending", { channel }),
    failed: t("views.settings.sosRelay.testFailed", { channel }),
    not_configured: t("views.settings.sosRelay.notConfiguredLong", { channel }),
    not_verified: t("views.settings.sosRelay.testNotVerified"),
    rate_limited: t("views.settings.sosRelay.testRateLimited"),
  };
  return { tone: result === "sent" ? "ok" : "error", text: text[result] };
}

/**
 * Bloc « Opérateur » d'un numéro existant : choix de l'opérateur ; pour Free, les
 * identifiants (écriture seule), l'aide et l'essai ; pour les autres, ce qui se passe
 * vraiment.
 */
export function PhoneCarrier({ p, o, busy, setBusy, setNotice, refresh }: {
  p: ParentPhone; o: RelayOverview; busy: string | null;
  setBusy: (b: string | null) => void; setNotice: (n: Notice) => void; refresh: () => Promise<void>;
}) {
  const { t, fmt } = useI18n();
  const carrier: Carrier = p.carrier ?? "other";
  const [editing, setEditing] = useState(false);
  const [user, setUser] = useState("");
  const [secret, setSecret] = useState("");
  const sms = t("views.settings.sosRelay.channel.sms");

  // Serveur antérieur au LOT 26 : rien à régler ici.
  if (p.carrier === undefined) return null;

  async function changeCarrier(c: Carrier) {
    setBusy(`carrier-${p.id}`); setNotice(null);
    const r = await setPhoneCarrier(p.id, c);
    setBusy(null);
    if (r.error !== null || r.data.error) {
      setNotice({ tone: "error", text: r.error ?? t(`views.settings.sosRelay.free.errors.${freeError(r.data?.error)}`) });
    }
    setEditing(false);
    await refresh();
  }

  async function save() {
    setBusy(`free-${p.id}`); setNotice(null);
    const r = await setFreeCredentials(p.id, user.trim(), secret.trim());
    // La clé quitte la mémoire de la page dès l'envoi, réussi ou non.
    setSecret("");
    if (r.error !== null || !r.data.ok) {
      setBusy(null);
      setNotice({ tone: "error", text: r.error ?? t(`views.settings.sosRelay.free.errors.${freeError(r.data?.error)}`) });
      return;
    }
    setUser(""); setEditing(false);
    // Numéro pas encore vérifié : le code part tout de suite, gratuitement, par Free.
    if (!p.verified) {
      const c = await resendCode(p.id);
      setBusy(null);
      setNotice(c.error === null && c.data.code_sent
        ? { tone: "ok", text: t("views.settings.sosRelay.free.savedCodeSent") }
        : { tone: "ok", text: t("views.settings.sosRelay.free.saved") });
    } else {
      setBusy(null);
      setNotice({ tone: "ok", text: t("views.settings.sosRelay.free.saved") });
    }
    await refresh();
  }

  async function remove() {
    setBusy(`free-${p.id}`); setNotice(null);
    const r = await clearFreeCredentials(p.id);
    setBusy(null);
    setNotice(r.error !== null ? { tone: "error", text: r.error } : { tone: "ok", text: t("views.settings.sosRelay.free.removed") });
    await refresh();
  }

  async function test() {
    setBusy(`free-test-${p.id}`); setNotice(null);
    const r = await sendRelayTest(p.id, "sms");
    setBusy(null);
    setNotice(testNotice(t, r.result, sms));
    await refresh();
  }

  const stored = p.free ?? null;
  const date = (iso: string) => fmt.date(iso, { day: "numeric", month: "long", year: "numeric" });

  return (
    <div className="relay-carrier" data-testid="relay-carrier">
      <CarrierSelect value={carrier} disabled={busy !== null} testId={`relay-carrier-${p.id}`}
        onChange={(c) => { void changeCarrier(c); }} />

      {carrier === "free" ? (
        <div className="free-block" data-testid="free-block">
          <h4 className="settings-h4">{t("views.settings.sosRelay.free.title")}</h4>
          {!o.free_available && (
            <p className="pref-hint" role="status" data-testid="free-unavailable">{t("views.settings.sosRelay.free.unavailable")}</p>
          )}
          {stored && !editing ? (
            <>
              <p className="pref-hint" data-testid="free-stored">
                <KeyRound {...ic} size={14} /> {t("views.settings.sosRelay.free.storedOn", { date: date(stored.stored_at) })}{" "}
                {stored.auth_failed_at
                  ? <span className="badge warn" data-testid="free-refused">{t("views.settings.sosRelay.free.refused", { date: date(stored.auth_failed_at) })}</span>
                  : stored.last_ok_at
                    ? <span className="badge good">{t("views.settings.sosRelay.free.confirmed")}</span>
                    : null}
              </p>
              <div className="row free-actions">
                <button type="button" className="ghost" disabled={busy !== null || !o.free_available} onClick={() => { void test(); }}
                  data-testid="free-test">
                  <Send {...ic} size={16} />{busy === `free-test-${p.id}` ? t("views.settings.sosRelay.testSending") : t("views.settings.sosRelay.free.test")}
                </button>
                <button type="button" className="ghost" disabled={busy !== null} onClick={() => setEditing(true)} data-testid="free-replace">
                  <RefreshCw {...ic} size={16} />{t("views.settings.sosRelay.free.replace")}
                </button>
                <button type="button" className="ghost" disabled={busy !== null} onClick={() => { void remove(); }} data-testid="free-remove">
                  <Trash2 {...ic} size={16} />{t("views.settings.sosRelay.free.remove")}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="pref-hint">{t("views.settings.sosRelay.free.intro")}</p>
              <FreeHelp phone={p.phone} />
              <FreeCredentialsFields user={user} setUser={setUser} secret={secret} setSecret={setSecret} idPrefix={`relay-${p.id}`} />
              <p className="pref-hint">{t("views.settings.sosRelay.free.writeOnly")}</p>
              <div className="row free-actions">
                <button type="button" disabled={busy !== null || user.length < 6 || secret.trim().length < 6}
                  onClick={() => { void save(); }} data-testid="free-save">
                  <KeyRound {...ic} size={16} />{t("views.settings.sosRelay.free.save")}
                </button>
                {editing && (
                  <button type="button" className="ghost" disabled={busy !== null}
                    onClick={() => { setEditing(false); setUser(""); setSecret(""); }}>
                    {t("views.settings.sosRelay.free.cancel")}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        <p className="pref-hint" data-testid="carrier-paid-hint">
          {carrier === "other"
            ? t("views.settings.sosRelay.carrier.otherHint")
            : t("views.settings.sosRelay.carrier.noFreeGateway", { carrier: t(`views.settings.sosRelay.carrier.names.${carrier}`) })}{" "}
          {o.sms_ready ? t("views.settings.sosRelay.carrier.paidReady") : t("views.settings.sosRelay.carrier.paidNotReady")}
        </p>
      )}
    </div>
  );
}
