import { useState } from "react";
import { KeyRound, RefreshCw, Send, Trash2 } from "lucide-react";
import { useI18n } from "../i18n";
import {
  CARRIERS, clearCallMeBotKey, clearFreeCredentials, formatPhone, isCarrier, resendCode, sendCodeVia, sendRelayTest,
  setCallMeBotKey, setFreeCredentials, setPhoneCarrier,
  type Carrier, type ParentPhone, type RelayChannel, type RelayOverview, type RelayTestResult,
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

/**
 * Clé personnelle (Free, CallMeBot) enregistrée et employée : l'essai se fait à côté d'elle.
 * Refusée et remplacée par le service payant (0085), c'est l'essai de celui-ci qui compte.
 */
export const essaiGratuit = (p: ParentPhone, ch: RelayChannel): boolean =>
  (ch === "sms" ? p.carrier === "free" && !!p.free && p.sms_route !== "twilio" : !!p.callmebot && p.whatsapp_route !== "twilio");

/**
 * Liste déroulante de l'opérateur (ajout d'un numéro, ou numéro existant). `enCours` : le
 * choix s'enregistre ; la liste n'est JAMAIS désactivée pour cela, elle perdrait le focus.
 */
export function CarrierSelect({ value, onChange, disabled, enCours = false, testId }: {
  value: Carrier; onChange: (c: Carrier) => void; disabled?: boolean; enCours?: boolean; testId: string;
}) {
  const { t } = useI18n();
  return (
    <label className="fld">
      {t("views.settings.sosRelay.carrier.label")}
      <select value={value} disabled={disabled} aria-busy={enCours} data-testid={testId}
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

/** Réponse à un message d'essai. */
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
export function PhoneCarrier({ p, o, busy, setBusy, setNotice, refresh, enCours, choisir }: {
  p: ParentPhone; o: RelayOverview; busy: string | null;
  setBusy: (b: string | null) => void; setNotice: (n: Notice) => void; refresh: () => Promise<void>;
  /** LOT 32 : l'opérateur choisi est affiché, mais pas encore enregistré. */
  enCours: boolean;
  choisir: (champ: "carrier", valeur: Carrier, envoyer: () => Promise<string | null>) => void;
}) {
  const { t, fmt } = useI18n();
  const carrier: Carrier = p.carrier ?? "other";
  const [editing, setEditing] = useState(false);
  const [user, setUser] = useState("");
  const [secret, setSecret] = useState("");
  const sms = t("views.settings.sosRelay.channel.sms");

  // Serveur antérieur au LOT 26 : rien à régler ici.
  if (p.carrier === undefined) return null;

  function changeCarrier(c: Carrier) {
    setEditing(false);
    choisir("carrier", c, async () => {
      const r = await setPhoneCarrier(p.id, c);
      if (r.error === null && !r.data.error) return null;
      return r.error ?? t(`views.settings.sosRelay.free.errors.${freeError(r.data?.error)}`);
    });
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
      <CarrierSelect value={carrier} disabled={busy !== null} enCours={enCours} testId={`relay-carrier-${p.id}`}
        onChange={changeCarrier} />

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
                {essaiGratuit(p, "sms") && (
                  <button type="button" className="ghost" disabled={busy !== null || !o.free_available} onClick={() => { void test(); }}
                    data-testid="free-test">
                    <Send {...ic} size={16} />{busy === `free-test-${p.id}` ? t("views.settings.sosRelay.testSending") : t("views.settings.sosRelay.free.test")}
                  </button>
                )}
                <div className="reglages-liens">
                  <button type="button" className="link" disabled={busy !== null} onClick={() => setEditing(true)} data-testid="free-replace">
                    <RefreshCw {...ic} size={16} />{t("views.settings.sosRelay.free.replace")}
                  </button>
                  <button type="button" className="link" disabled={busy !== null} onClick={() => { void remove(); }} data-testid="free-remove">
                    <Trash2 {...ic} size={16} />{t("views.settings.sosRelay.free.remove")}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <p className="pref-hint">{t("views.settings.sosRelay.free.intro")}</p>
              <FreeHelp phone={p.phone} />
              <FreeCredentialsFields user={user} setUser={setUser} secret={secret} setSecret={setSecret} idPrefix={`relay-${p.id}`} />
              <p className="pref-hint">{t("views.settings.sosRelay.free.writeOnly")}</p>
              <div className="row free-actions">
                {/* Quitter Free efface la clé : l'opérateur doit être enregistré avant elle. */}
                <button type="button" disabled={busy !== null || enCours || user.length < 6 || secret.trim().length < 6}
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

/* =============================================================================
   LOT 26 — WhatsApp GRATUIT par CallMeBot : service NON officiel, sur choix explicite
   du parent (déconseillé pour un SOS d'enfant ; WhatsApp officiel reste l'option
   propre). Avertissement toujours visible quand il est actif ; contenu MINIMAL
   (prénom, heure, lien) ; clé en écriture seule ; exige les textes en vigueur.
   L'aide renvoie vers la page officielle de CallMeBot : le numéro du bot change,
   il n'est jamais écrit ici.
   ============================================================================= */
const CALLMEBOT_HELP_URL = "https://www.callmebot.com/blog/free-api-whatsapp-messages/";
const CMB_ERRORS = ["invalid_callmebot_key", "terms_required", "not_found", "forbidden"] as const;
type CmbError = (typeof CMB_ERRORS)[number] | "failed";
const cmbError = (code: string | undefined): CmbError =>
  (CMB_ERRORS as readonly string[]).includes(code ?? "") ? (code as CmbError) : "failed";

export function CallMeBotBlock({ p, o, busy, setBusy, setNotice, refresh }: {
  p: ParentPhone; o: RelayOverview; busy: string | null;
  setBusy: (b: string | null) => void; setNotice: (n: Notice) => void; refresh: () => Promise<void>;
}) {
  const { t, fmt } = useI18n();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [secret, setSecret] = useState("");
  // Serveur antérieur au LOT 26 : rien à régler ici.
  if (p.carrier === undefined) return null;
  const stored = p.callmebot ?? null;
  const termsOk = o.callmebot_terms_ok !== false;
  const date = (iso: string) => fmt.date(iso, { day: "numeric", month: "long", year: "numeric" });
  const wa = t("views.settings.sosRelay.channel.whatsapp");

  async function save() {
    setBusy(`cmb-${p.id}`); setNotice(null);
    const r = await setCallMeBotKey(p.id, secret.trim());
    setSecret("");
    if (r.error !== null || !r.data.ok) {
      setBusy(null);
      setNotice({ tone: "error", text: r.error ?? t(`views.settings.sosRelay.callmebot.errors.${cmbError(r.data?.error)}`) });
      return;
    }
    setEditing(false); setOpen(false);
    if (!p.verified) {
      const c = await sendCodeVia(p.id, "whatsapp");
      setBusy(null);
      setNotice({ tone: "ok", text: c.error === null && c.data.code_sent && c.data.channel === "whatsapp"
        ? t("views.settings.sosRelay.callmebot.savedCodeSent") : t("views.settings.sosRelay.callmebot.saved") });
    } else {
      setBusy(null);
      setNotice({ tone: "ok", text: t("views.settings.sosRelay.callmebot.saved") });
    }
    await refresh();
  }
  async function remove() {
    setBusy(`cmb-${p.id}`); setNotice(null);
    const r = await clearCallMeBotKey(p.id);
    setBusy(null);
    setNotice(r.error !== null ? { tone: "error", text: r.error } : { tone: "ok", text: t("views.settings.sosRelay.callmebot.removed") });
    await refresh();
  }
  async function test() {
    setBusy(`cmb-test-${p.id}`); setNotice(null);
    const r = await sendRelayTest(p.id, "whatsapp");
    setBusy(null);
    setNotice(testNotice(t, r.result, wa));
    await refresh();
  }

  const warning = <p className="cmb-warning" role="note" data-testid="cmb-warning">{t("views.settings.sosRelay.callmebot.warning")}</p>;

  return (
    <div className="free-block cmb-block" data-testid="cmb-block">
      {stored && !editing ? (
        <>
          <h4 className="settings-h4">{t("views.settings.sosRelay.callmebot.title")}</h4>
          {warning}
          <p className="pref-hint" data-testid="cmb-stored">
            <KeyRound {...ic} size={14} /> {t("views.settings.sosRelay.free.storedOn", { date: date(stored.stored_at) })}{" "}
            {stored.auth_failed_at
              ? <span className="badge warn">{t("views.settings.sosRelay.callmebot.refused", { date: date(stored.auth_failed_at) })}</span>
              : stored.last_ok_at ? <span className="badge good">{t("views.settings.sosRelay.callmebot.confirmed")}</span> : null}
          </p>
          <div className="row free-actions">
            {essaiGratuit(p, "whatsapp") && (
              <button type="button" className="ghost" disabled={busy !== null || !o.callmebot_available} onClick={() => { void test(); }} data-testid="cmb-test">
                <Send {...ic} size={16} />{busy === `cmb-test-${p.id}` ? t("views.settings.sosRelay.testSending") : t("views.settings.sosRelay.callmebot.test")}
              </button>
            )}
            <div className="reglages-liens">
              <button type="button" className="link" disabled={busy !== null} onClick={() => setEditing(true)} data-testid="cmb-replace">
                <RefreshCw {...ic} size={16} />{t("views.settings.sosRelay.free.replace")}
              </button>
              <button type="button" className="link" disabled={busy !== null} onClick={() => { void remove(); }} data-testid="cmb-remove">
                <Trash2 {...ic} size={16} />{t("views.settings.sosRelay.free.remove")}
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
          <label className="pref-row">
            <input type="checkbox" checked={open || editing} data-testid="cmb-toggle"
              onChange={(e) => { setOpen(e.target.checked); if (!e.target.checked) { setEditing(false); setSecret(""); } }} />
            <span>
              <span className="pref-name">{t("views.settings.sosRelay.callmebot.toggle")}</span>
              <span className="pref-hint">{t("views.settings.sosRelay.callmebot.toggleHint")}</span>
            </span>
          </label>
          {(open || editing) && (
            <>
              {warning}
              {!o.callmebot_available && <p className="pref-hint" role="status">{t("views.settings.sosRelay.callmebot.unavailable")}</p>}
              {!termsOk && <p className="pref-hint" role="status" data-testid="cmb-terms">{t("views.settings.sosRelay.callmebot.termsRequired")}</p>}
              <details className="free-help" data-testid="cmb-help">
                <summary>{t("views.settings.sosRelay.callmebot.helpTitle")}</summary>
                <ol>
                  <li>
                    {t("views.settings.sosRelay.callmebot.step1")}{" "}
                    <a href={CALLMEBOT_HELP_URL} target="_blank" rel="noopener noreferrer">{t("views.settings.sosRelay.callmebot.officialPage")}</a>
                  </li>
                  <li>{t("views.settings.sosRelay.callmebot.step2", { phone: formatPhone(p.phone) })}</li>
                  <li>{t("views.settings.sosRelay.callmebot.step3")}</li>
                  <li>{t("views.settings.sosRelay.callmebot.step4")}</li>
                </ol>
                <p className="pref-hint" data-testid="cmb-full">{t("views.settings.sosRelay.callmebot.full")}</p>
                <p className="pref-hint">{t("views.settings.sosRelay.callmebot.sameNumber")}</p>
              </details>
              <div className="row free-fields">
                <label className="fld">
                  {t("views.settings.sosRelay.callmebot.keyLabel")}
                  <input type="password" autoComplete="new-password" spellCheck={false} maxLength={64} value={secret}
                    data-testid={`relay-${p.id}-cmb-key`} onChange={(e) => setSecret(e.target.value)} />
                </label>
              </div>
              <p className="pref-hint">{t("views.settings.sosRelay.callmebot.writeOnly")}</p>
              <div className="row free-actions">
                <button type="button" disabled={busy !== null || !termsOk || secret.trim().length < 4}
                  onClick={() => { void save(); }} data-testid="cmb-save">
                  <KeyRound {...ic} size={16} />{t("views.settings.sosRelay.callmebot.save")}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
