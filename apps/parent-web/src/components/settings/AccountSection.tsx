import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink, KeyRound, Mail, ShieldCheck, ShieldOff, Trash2 } from "lucide-react";
import { Trans, useI18n } from "../../i18n";
import { supabase } from "../../lib/supabase";
import {
  changePassword, deleteAccount, deletionPreview, disableMfa, generateRecoveryCodes, gmailUrl, loadMfaState, recoveryStatus,
  saveSenderEmail, senderEmail, vaultReveal, vaultSave, vaultStatus,
  updateEmail, type MfaState, type RecoveryStatus,
} from "../../lib/account";
import {
  buildDeletionDecisions, deletionOutcome, passwordIssue, PASSWORD_MIN,
  type DeletionChoice, type DeletionFamily,
} from "../../lib/accountLogic";
import { roleLabel } from "../../lib/labels";
import { etatCompte, type Ligne } from "../../lib/reglagesEtat";
import { ic } from "../icons";
import { Feedback, PasswordField } from "../auth/AuthParts";
import { ReauthFields, useReauth } from "../auth/Reauth";
import { ConfirmBox } from "../ConfirmBox";
import { useReturnFocus } from "../../lib/focus";
import { holdReload } from "../../lib/reloadHold";
import { MfaSetup, RecoveryCodes } from "../auth/MfaSetup";
import { fmtAt } from "../../lib/format";
import { useDonnerEtat } from "./parties";

/* =============================================================================
   LOT 15 — Réglages › Compte et sécurité : double authentification (activer,
   désactiver, codes de secours), mot de passe, adresse e-mail, suppression du
   compte avec ses conséquences famille par famille.
   LOT 32 — contenu de la partie « Mon compte et sécurité » (son titre est celui de
   la partie) ; ce qu'il faut voir sans l'ouvrir remonte par `onEtat`.
   ============================================================================= */
const B = { b: (c: ReactNode) => <b>{c}</b> };

/** Ce que le serveur a dit de la double authentification ; null = pas lu. */
type Protection = { mfa: boolean | null; codes: number | null };

export function AccountSection({ tour, onEtat }: { tour: number; onEtat: (lignes: Ligne[]) => void }) {
  const { t } = useI18n();
  // Adresse EN COURS, tenue à jour : changement confirmé (USER_UPDATED), nouvelle
  // connexion, jeton renouvelé. Un changement en attente (new_email) se termine
  // souvent dans un autre onglet (liens reçus par e-mail) : au retour sur la page,
  // le jeton est renouvelé pour relire le compte.
  const [user, setUser] = useState<{ email: string | null; newEmail: string | null; sender: string }>({ email: null, newEmail: null, sender: "" });
  useEffect(() => {
    const take = (u: { email?: string | null; new_email?: string | null; user_metadata?: Record<string, unknown> } | null | undefined) =>
      setUser({ email: u?.email ?? null, newEmail: u?.new_email ?? null, sender: senderEmail(u?.user_metadata) });
    void supabase.auth.getSession().then(({ data }) => take(data.session?.user));
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "USER_UPDATED" || event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "INITIAL_SESSION") take(s?.user);
    });
    return () => sub.subscription.unsubscribe();
  }, []);
  const pending = user.newEmail;
  useEffect(() => {
    if (!pending) return;
    const wake = () => { if (document.visibilityState === "visible") void supabase.auth.refreshSession(); };
    document.addEventListener("visibilitychange", wake);
    return () => document.removeEventListener("visibilitychange", wake);
  }, [pending]);
  const email = user.email;
  const [protection, setProtection] = useState<Protection>({ mfa: null, codes: null });
  useDonnerEtat(etatCompte({ ...protection, adresseEnAttente: !!pending && pending !== email }), onEtat);

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div>
        <p className="card-sub" style={{ margin: 0 }}>{t("views.settings.account.sub")}</p>
        {email && <p className="small muted" style={{ margin: "6px 0 0", overflowWrap: "anywhere" }}>{t("views.settings.account.signedInAs", { email })}</p>}
      </div>
      <MfaBlock tour={tour} onLu={setProtection} />
      <hr className="divider" />
      <PasswordBlock email={email} />
      <hr className="divider" />
      <EmailBlock email={email} pending={pending} />
      <hr className="divider" />
      <SenderBlock saved={user.sender} />
      <VaultBlock tour={tour} />
      <hr className="divider" />
      <DeleteBlock email={email} />
    </div>
  );
}

function MfaBlock({ tour, onLu }: { tour: number; onLu: (p: Protection) => void }) {
  const { t } = useI18n();
  const [mfa, setMfa] = useState<MfaState | null>(null);
  const [rec, setRec] = useState<RecoveryStatus | null>(null);
  const [mode, setMode] = useState<"idle" | "setup" | "confirmOff" | "confirmRegen" | "codes">("idle");
  // Focus : retour au bouton d'origine à l'annulation ; sur le titre du bloc quand
  // l'écran d'inscription ou de codes se referme (le bouton n'existe plus).
  const offBtn = useReturnFocus<HTMLButtonElement>(mode === "confirmOff");
  const regenBtn = useReturnFocus<HTMLButtonElement>(mode === "confirmRegen");
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const backToTitle = () => window.requestAnimationFrame(() => titleRef.current?.focus());
  const [codes, setCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const [m, r] = await Promise.all([loadMfaState(), recoveryStatus()]);
    setMfa(m); setRec(r);
    onLu({ mfa: m ? m.enabled : null, codes: r ? r.codes_remaining : null });
  }, [onLu]);
  useEffect(() => { void reload(); }, [reload, tour]);

  // La console demande un NOUVEAU code avant de désactiver (comme une suppression).
  // Supabase Auth, lui, n'exige qu'une session aal2 : un retrait fait hors de la
  // console est retracé au chargement suivant (App → recordMfaChange).
  const offReauth = useReauth();
  async function turnOff() {
    if (!mfa?.factorId || !offReauth.ready) return;
    setBusy(true); setErr(null);
    const failed = await offReauth.confirm();
    if (failed) { setBusy(false); setErr(failed); return; }
    const error = await disableMfa(mfa.factorId);
    setBusy(false);
    if (error) { setErr(error); return; }
    setMode("idle"); setInfo(t("views.settings.account.mfa.disabled")); backToTitle();
    void reload();
  }
  async function regenerate() {
    setBusy(true); setErr(null); setInfo(null);
    // LOT 18 : pas de rechargement automatique entre la création des nouveaux codes
    // (les anciens sont alors invalides) et leur affichage (RecoveryCodes prend le relais).
    const release = holdReload();
    const r = await generateRecoveryCodes().finally(() => { window.setTimeout(release, 0); });
    setBusy(false);
    if (r.error || !r.codes) { setErr(r.error ?? t("errors.generic")); return; }
    setCodes(r.codes); setMode("codes");
  }

  const on = !!mfa?.enabled;
  return (
    <div className="stack" style={{ gap: 12 }} data-testid="mfa-block">
      <div className="row between" style={{ gap: 12 }}>
        <h3 style={{ margin: 0 }} tabIndex={-1} ref={titleRef}>{t("views.settings.account.mfa.title")}</h3>
        {mfa && <span className={`badge ${on ? "sage" : "sand"}`}>{on ? t("views.settings.account.mfa.statusOn") : t("views.settings.account.mfa.statusOff")}</span>}
      </div>
      {mode === "setup" ? (
        <MfaSetup onCancel={() => { setMode("idle"); backToTitle(); }}
          onDone={() => { setMode("idle"); setInfo(t("views.settings.account.mfa.enabledDone")); backToTitle(); void reload(); }} />
      ) : mode === "codes" ? (
        <RecoveryCodes codes={codes} onDone={() => { setMode("idle"); setCodes([]); backToTitle(); void reload(); }} />
      ) : (
        <>
          <p className="card-sub" style={{ margin: 0 }}>{on ? t("views.settings.account.mfa.descOn") : t("views.settings.account.mfa.descOff")}</p>
          {on && rec && (
            <p className={rec.codes_remaining === 0 ? "msg error" : "small muted"} style={{ margin: 0 }}>
              {rec.codes_remaining === 0 ? t("views.settings.account.mfa.codesNone") : t("views.settings.account.mfa.codesLeft", { count: rec.codes_remaining })}
            </p>
          )}
          {mfa && (
            <div className="row" style={{ gap: 8 }}>
              {!on && (
                <button type="button" onClick={() => { setMode("setup"); setInfo(null); setErr(null); }}>
                  <ShieldCheck {...ic} size={18} />{t("views.settings.account.mfa.enable")}
                </button>
              )}
              {on && (
                <>
                  <button type="button" className="ghost" disabled={busy} ref={regenBtn} aria-expanded={mode === "confirmRegen"}
                    onClick={() => { setMode(mode === "confirmRegen" ? "idle" : "confirmRegen"); setInfo(null); setErr(null); }}>
                    <KeyRound {...ic} size={18} />{t("views.settings.account.mfa.regenerate")}
                  </button>
                  {!mfa.required && (
                    <button type="button" className="ghost" ref={offBtn} aria-expanded={mode === "confirmOff"}
                      onClick={() => {
                        const opening = mode !== "confirmOff";
                        setMode(opening ? "confirmOff" : "idle"); setInfo(null); setErr(null);
                        if (opening) void offReauth.prepare();
                      }}>
                      <ShieldOff {...ic} size={18} />{t("views.settings.account.mfa.disable")}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {mode === "confirmRegen" && (
            // Créer de nouveaux codes invalide les anciens : on le dit avant.
            <ConfirmBox question={t("views.settings.account.mfa.regenerateConfirm")} actions={<>
              <button type="button" disabled={busy} onClick={regenerate}>
                {busy ? t("common.busy") : t("views.settings.account.mfa.regenerateButton")}
              </button>
              <button type="button" className="ghost" disabled={busy} onClick={() => setMode("idle")}>{t("views.settings.account.mfa.cancel")}</button>
            </>} />
          )}
          {mode === "confirmOff" && (
            <ConfirmBox question={t("views.settings.account.mfa.disableConfirm")} actions={<>
              <button type="button" className="btn-danger solid" disabled={busy || !offReauth.ready} onClick={turnOff}>
                {busy ? t("common.busy") : t("views.settings.account.mfa.disableButton")}
              </button>
              <button type="button" className="ghost" disabled={busy} onClick={() => { setMode("idle"); offReauth.reset(); }}>{t("views.settings.account.mfa.cancel")}</button>
            </>}>
              <ReauthFields r={offReauth} idPrefix="mfa-off-reauth" />
            </ConfirmBox>
          )}
          {on && <p className="small muted" style={{ margin: 0 }}>{t("views.settings.account.mfa.regenerateHint")}</p>}
          {on && mfa?.required && <p className="small muted" style={{ margin: 0 }}>{t("views.settings.account.mfa.requiredNote")}</p>}
        </>
      )}
      <Feedback error={err} info={info} />
    </div>
  );
}

function PasswordBlock({ email }: { email: string | null }) {
  const { t } = useI18n();
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  // Code reçu par e-mail, demandé quand la connexion date de plus de 24 h.
  const [codeSent, setCodeSent] = useState(false);
  const [nonce, setNonce] = useState("");
  const codeRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => { if (codeSent) codeRef.current?.focus(); }, [codeSent]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setInfo(null);
    const issue = passwordIssue(pw, confirm, email);
    if (issue) { setErr(t(`login.passwordIssue.${issue}`, { min: PASSWORD_MIN })); return; }
    if (codeSent && !nonce.trim()) { setErr(t("views.settings.account.password.codeMissing")); return; }
    setBusy(true); setErr(null);
    const r = await changePassword(pw, codeSent ? nonce.trim() : undefined);
    setBusy(false);
    if (r.needsCode) { setCodeSent(true); setInfo(t("views.settings.account.password.codeSent", { email: email ?? "" })); return; }
    if (r.codeInvalid) { setCodeSent(false); setNonce(""); }
    if (r.error) { setErr(r.error); return; }
    setPw(""); setConfirm(""); setNonce(""); setCodeSent(false); setInfo(t("views.settings.account.password.done"));
  }
  return (
    <form onSubmit={submit} className="stack" style={{ gap: 12 }} aria-labelledby="acc-pw-title">
      <h3 id="acc-pw-title" style={{ margin: 0 }}>{t("views.settings.account.password.title")}</h3>
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))", gap: "14px 16px", alignItems: "start" }}>
        <PasswordField id="acc-pw" label={t("auth.reset.newLabel")} value={pw} onChange={setPw} hint />
        <PasswordField id="acc-pw2" label={t("login.confirmPassword")} value={confirm} onChange={setConfirm} />
      </div>
      {codeSent && (
        <label htmlFor="acc-pw-code" style={{ maxWidth: 260 }}>{t("views.settings.account.password.codeLabel")}
          <input id="acc-pw-code" ref={codeRef} value={nonce} inputMode="numeric" autoComplete="one-time-code" translate="no"
            onChange={(e) => setNonce(e.target.value.replace(/\s+/g, ""))} />
        </label>
      )}
      <div><button type="submit" className="ghost" disabled={busy || !pw}>{busy ? t("common.busy") : t("views.settings.account.password.submit")}</button></div>
      <Feedback error={err} info={info} />
    </form>
  );
}

function EmailBlock({ email, pending }: { email: string | null; pending: string | null }) {
  const { t } = useI18n();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null); setInfo(null);
    const target = value.trim();
    const error = await updateEmail(target);
    setBusy(false);
    if (error) { setErr(error); return; }
    setValue(""); setInfo(t("views.settings.account.email.sent", { email: target }));
  }
  return (
    <form onSubmit={submit} className="stack" style={{ gap: 12 }} aria-labelledby="acc-email-title">
      <h3 id="acc-email-title" style={{ margin: 0 }}>{t("views.settings.account.email.title")}</h3>
      {email && (
        <p style={{ margin: 0, overflowWrap: "anywhere" }} data-testid="account-email-current">
          <Trans k="views.settings.account.email.current" params={{ email }} tags={B} />
        </p>
      )}
      {pending && pending !== email && (
        <p className="msg" role="status" style={{ margin: 0, overflowWrap: "anywhere" }} data-testid="account-email-pending">
          <Trans k="views.settings.account.email.pending" params={{ email: pending }} tags={B} />
        </p>
      )}
      <label htmlFor="acc-email" style={{ maxWidth: 420 }}>{t("views.settings.account.email.newLabel")}
        <input id="acc-email" type="email" value={value} required inputMode="email" autoCapitalize="none"
          autoCorrect="off" spellCheck={false} autoComplete="email" onChange={(e) => setValue(e.target.value)} />
      </label>
      <div><button type="submit" className="ghost" disabled={busy || !value.trim()}><Mail {...ic} size={18} />{busy ? t("common.busy") : t("views.settings.account.email.submit")}</button></div>
      <Feedback error={err} info={info} />
    </form>
  );
}

/** Aide-mémoire : l'adresse qui envoie les e-mails de l'application, et le chemin vers sa boîte. */
function SenderBlock({ saved }: { saved: string }) {
  const { t } = useI18n();
  const [value, setValue] = useState<string | null>(null);   // null : pas modifié ici
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const url = gmailUrl(saved);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr(null); setInfo(null);
    const error = await saveSenderEmail((value ?? saved).trim());
    setBusy(false);
    if (error) { setErr(error); return; }
    setValue(null); setInfo(t("views.settings.account.sender.saved"));
  }
  return (
    <form onSubmit={submit} className="stack" style={{ gap: 12 }} aria-labelledby="acc-sender-title" data-testid="account-sender">
      <h3 id="acc-sender-title" style={{ margin: 0 }}>{t("views.settings.account.sender.title")}</h3>
      <p className="small muted" id="acc-sender-hint" style={{ margin: 0 }}>{t("views.settings.account.sender.hint")}</p>
      <label htmlFor="acc-sender" style={{ maxWidth: 420 }}>{t("views.settings.account.sender.label")}
        <input id="acc-sender" type="email" value={value ?? saved} inputMode="email" autoCapitalize="none" autoCorrect="off"
          spellCheck={false} autoComplete="off" aria-describedby="acc-sender-hint" onChange={(e) => setValue(e.target.value)} />
      </label>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="submit" className="ghost" aria-busy={busy} disabled={(value ?? saved).trim() === saved && !busy}>{busy ? t("common.busy") : t("views.settings.account.sender.submit")}</button>
        {url && (
          <a className="btn" href={url} target="_blank" rel="noopener noreferrer" data-testid="account-sender-open">
            {t("views.settings.account.sender.open")}<ExternalLink {...ic} size={16} />
          </a>
        )}
      </div>
      <Feedback error={err} info={info} />
    </form>
  );
}

const SHOWN_MS = 30_000;

/** Coffre : ranger le mot de passe de la boîte d'envoi, le relire après avoir prouvé son identité. */
function VaultBlock({ tour }: { tour: number }) {
  const { t } = useI18n();
  const [storedAt, setStoredAt] = useState<string | null | undefined>(undefined);   // undefined : pas lu
  const [mode, setMode] = useState<"repos" | "saisie" | "identite" | "retrait">("repos");
  const [value, setValue] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const reauth = useReauth();
  const shownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let live = true;
    void vaultStatus().then((r) => { if (live) { if (r.error) setErr(r.error); else { setErr(null); setStoredAt(r.stored_at ?? null); } } });
    return () => { live = false; };
  }, [tour]);
  // Montré 30 s au plus, et jamais laissé derrière soi : page quittée ou téléphone verrouillé → caché.
  useEffect(() => {
    if (secret === null) return;
    shownRef.current?.focus();
    const hide = () => { setSecret(null); setCopied(false); };
    const timer = window.setTimeout(hide, SHOWN_MS);
    const away = () => { if (document.visibilityState !== "visible") hide(); };
    document.addEventListener("visibilitychange", away);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", away); };
  }, [secret]);

  const go = (m: typeof mode) => { setMode(m); setErr(null); setInfo(null); setValue(""); setSecret(null); reauth.reset(); };
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !value) return;
    setBusy(true); setErr(null); setInfo(null);
    const r = await vaultSave(value);
    setBusy(false);
    if (r.error) { setErr(r.error); return; }
    go("repos"); setStoredAt(r.stored_at ?? null); setInfo(t("views.settings.account.vault.saved"));
  }
  async function remove() {
    if (busy) return;
    setBusy(true); setErr(null);
    const r = await vaultSave("");
    setBusy(false);
    if (r.error) { setErr(r.error); return; }
    go("repos"); setStoredAt(null); setInfo(t("views.settings.account.vault.removed"));
  }
  async function show(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !reauth.ready) return;
    setBusy(true); setErr(null);
    const failed = await reauth.confirm();
    const r = failed ? { error: failed } : await vaultReveal();
    setBusy(false);
    if (r.error || typeof r.secret !== "string") { setErr(r.error ?? t("errors.generic")); return; }
    go("repos"); setSecret(r.secret);
  }
  async function copy() {
    if (secret === null) return;
    try { await navigator.clipboard.writeText(secret); setCopied(true); } catch { setErr(t("errors.generic")); }
  }
  const cancel = <button type="button" className="ghost" onClick={() => go("repos")}>{t("views.settings.account.vault.cancel")}</button>;

  return (
    <div className="stack" style={{ gap: 12 }} data-testid="account-vault">
      <h4 style={{ margin: 0 }}>{t("views.settings.account.vault.title")}</h4>
      <p className="small muted" style={{ margin: 0 }}>{t("views.settings.account.vault.hint")}</p>
      {storedAt && <p style={{ margin: 0 }} data-testid="vault-stored">{t("views.settings.account.vault.stored", { when: fmtAt(storedAt) })}</p>}
      {storedAt !== undefined && (mode === "saisie" || (!storedAt && mode === "repos")) && (
        <form onSubmit={save} className="stack" style={{ gap: 12 }}>
          <div style={{ maxWidth: 420 }}>
            <PasswordField id="acc-vault" label={t("views.settings.account.vault.label")} value={value} onChange={setValue} />
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button type="submit" className="ghost" aria-busy={busy} disabled={!value && !busy}>{busy ? t("common.busy") : t("views.settings.account.vault.submit")}</button>
            {storedAt && cancel}
          </div>
        </form>
      )}
      {storedAt && mode === "repos" && secret === null && (
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn" onClick={() => { go("identite"); void reauth.prepare(); }}><KeyRound {...ic} size={18} />{t("views.settings.account.vault.show")}</button>
          <button type="button" className="ghost" onClick={() => go("saisie")}>{t("views.settings.account.vault.change")}</button>
          <button type="button" className="ghost" onClick={() => go("retrait")}>{t("views.settings.account.vault.remove")}</button>
        </div>
      )}
      {mode === "identite" && (
        <form onSubmit={show} className="confirm-box stack" style={{ gap: 12 }}>
          <ReauthFields r={reauth} idPrefix="acc-vault-id"
            intro={{ code: t("views.settings.account.vault.introCode"), password: t("views.settings.account.vault.introPassword") }} />
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button type="submit" className="btn" aria-busy={busy} disabled={!reauth.ready && !busy}>{busy ? t("common.busy") : t("views.settings.account.vault.unlock")}</button>
            {cancel}
          </div>
        </form>
      )}
      {mode === "retrait" && (
        <div className="confirm-box stack" style={{ gap: 12 }}>
          <p style={{ margin: 0 }}>{t("views.settings.account.vault.removeConfirm")}</p>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn-danger" aria-busy={busy} onClick={() => void remove()}>{busy ? t("common.busy") : t("views.settings.account.vault.remove")}</button>
            {cancel}
          </div>
        </div>
      )}
      {secret !== null && (
        <div className="confirm-box stack" style={{ gap: 12 }} tabIndex={-1} ref={shownRef} role="group" aria-label={t("views.settings.account.vault.secret")}>
          <code data-testid="vault-secret" translate="no" style={{ fontSize: "1.25rem", overflowWrap: "anywhere", whiteSpace: "pre-wrap", userSelect: "all" }}>{secret}</code>
          <p className="small muted" style={{ margin: 0 }}>{t("views.settings.account.vault.autoHide")}</p>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn" onClick={() => void copy()}>{t(copied ? "views.settings.account.vault.copied" : "views.settings.account.vault.copy")}</button>
            <button type="button" className="ghost" onClick={() => go("repos")}>{t("views.settings.account.vault.hide")}</button>
          </div>
        </div>
      )}
      <Feedback error={err} info={info} />
    </div>
  );
}

function DeleteBlock({ email }: { email: string | null }) {
  const { t } = useI18n();
  const [families, setFamilies] = useState<DeletionFamily[] | null>(null);
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<Record<string, DeletionChoice | undefined>>({});
  const [confirm, setConfirm] = useState("");
  // Nouvelle authentification juste avant la suppression (exigée par le serveur).
  const reauth = useReauth();
  const [busy, setBusy] = useState(false);
  // Focus : sur la boîte de confirmation quand elle s'affiche, retour au bouton
  // « Supprimer mon compte… » à l'annulation.
  const opener = useReturnFocus<HTMLButtonElement>(open);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function start() {
    setOpen(true); setErr(null); setFamilies(null); setChoices({}); setConfirm("");
    const [r] = await Promise.all([deletionPreview(), reauth.prepare()]);
    if (r.error || !r.families) { setErr(r.error ?? t("errors.generic")); setOpen(false); return; }
    setFamilies(r.families);
  }
  useEffect(() => { if (open && families) boxRef.current?.focus(); }, [open, families]);
  const decisions = families ? buildDeletionDecisions(families, choices) : null;
  const typed = !!email && confirm.trim().toLowerCase() === email.toLowerCase();

  async function doDelete() {
    if (!decisions || !typed || !email || !reauth.ready) return;
    setBusy(true); setErr(null);
    const failed = await reauth.confirm();
    if (failed) { setBusy(false); setErr(failed); return; }
    const error = await deleteAccount(decisions);
    setBusy(false);
    if (error) setErr(error);
    // Succès : la session locale est effacée, l'écran de connexion s'affiche.
  }
  const kids = (n: number) => t("views.settings.account.childrenCount", { count: n });
  const who = (a: DeletionFamily["other_adults"][number]) => a.display_name || a.email || roleLabel(a.role);

  return (
    <div className="stack danger-zone" style={{ gap: 12 }} data-testid="delete-account">
      <h3 style={{ margin: 0 }}>{t("views.settings.account.delete.title")}</h3>
      <p className="muted small" style={{ margin: 0 }}><Trans k="views.settings.account.delete.intro" tags={B} /></p>
      <div>
        <button type="button" className="btn-danger" ref={opener} aria-expanded={open}
          onClick={() => (open ? setOpen(false) : void start())}>
          <Trash2 {...ic} size={18} />{t("views.settings.account.delete.button")}
        </button>
      </div>
      {!open ? null : !families ? (
        <p className="muted" role="status">{t("views.settings.account.delete.loading")}</p>
      ) : (
        <div className="confirm-box stack" style={{ gap: 12 }} tabIndex={-1} ref={boxRef}
          role="group" aria-label={t("views.settings.account.delete.title")}>
          {families.length === 0 && <p style={{ margin: 0 }}>{t("views.settings.account.delete.none")}</p>}
          {families.map((f) => {
            const outcome = deletionOutcome(f);
            if (outcome === "leave") return <p key={f.family_id} style={{ margin: 0 }}><Trans k="views.settings.account.delete.leave" params={{ name: f.name }} tags={B} /></p>;
            if (outcome === "family_deleted") {
              return <p key={f.family_id} style={{ margin: 0 }}><Trans k="views.settings.account.delete.familyDeleted" params={{ name: f.name, children: kids(f.children) }} tags={B} /></p>;
            }
            const c = choices[f.family_id];
            return (
              <fieldset key={f.family_id} style={{ border: 0, padding: 0, margin: 0 }}>
                <legend style={{ padding: 0, marginBottom: 6 }}><Trans k="views.settings.account.delete.decision" params={{ name: f.name, children: kids(f.children) }} tags={B} /></legend>
                {f.other_adults.map((a) => (
                  <label key={a.user_id} className="row" style={{ gap: 10, fontWeight: 500, alignItems: "flex-start" }}>
                    <input type="radio" name={`del-${f.family_id}`} style={{ width: "auto", marginTop: 4 }}
                      checked={c?.action === "transfer" && c.new_owner === a.user_id}
                      onChange={() => setChoices((p) => ({ ...p, [f.family_id]: { action: "transfer", new_owner: a.user_id } }))} />
                    <span style={{ overflowWrap: "anywhere" }}>{t("views.settings.account.delete.transferTo", { who: who(a) })}</span>
                  </label>
                ))}
                <label className="row" style={{ gap: 10, fontWeight: 500, alignItems: "flex-start" }}>
                  <input type="radio" name={`del-${f.family_id}`} style={{ width: "auto", marginTop: 4 }}
                    checked={c?.action === "delete"}
                    onChange={() => setChoices((p) => ({ ...p, [f.family_id]: { action: "delete" } }))} />
                  <span>{t("views.settings.account.delete.deleteFamily")}</span>
                </label>
              </fieldset>
            );
          })}
          {email && (
            <>
              <p className="small" id="del-account-prompt" style={{ margin: 0 }}><Trans k="views.settings.account.delete.confirmPrompt" params={{ email }} tags={B} /></p>
              <input aria-label={t("views.settings.account.delete.confirmLabel")} aria-describedby="del-account-prompt"
                value={confirm} placeholder={email} autoComplete="off" autoCapitalize="none" spellCheck={false}
                onChange={(e) => setConfirm(e.target.value)} />
            </>
          )}
          <ReauthFields r={reauth} idPrefix="del-reauth" />
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn-danger solid" disabled={busy || !decisions || !typed || !reauth.ready} onClick={doDelete}>
              {busy ? t("views.privacy.deleting") : t("views.settings.account.delete.confirmButton")}
            </button>
            <button type="button" className="ghost" disabled={busy} onClick={() => setOpen(false)}>{t("views.settings.account.delete.cancel")}</button>
          </div>
        </div>
      )}
      {err && <p className="msg error" role="alert">{err}</p>}
    </div>
  );
}
