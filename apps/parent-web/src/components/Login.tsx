import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, FileText, LogIn, Mail, ShieldCheck, UserPlus, Waypoints } from "lucide-react";
import { supabase } from "../lib/supabase";
import { errorMessage, useI18n } from "../i18n";
import { emailRedirectUrl, requestPasswordReset } from "../lib/account";
import { passwordIssue, PASSWORD_MIN } from "../lib/accountLogic";
import { pendingInvite } from "../lib/inviteLink";
import { ConsoleVersionShort } from "./ConsoleVersion";
import { ic, Logo } from "./icons";

type Mode = "signin" | "signup" | "forgot";

/** `notice` : message à afficher d'emblée (lien de réinitialisation expiré…). */
export function Login({ notice }: { notice?: string | null }) {
  const { t } = useI18n();
  // Ouvert par un lien d'invitation : création de compte, avec l'adresse invitée.
  const [invite] = useState(pendingInvite);
  const [mode, setMode] = useState<Mode>(invite && !notice ? "signup" : "signin");
  const [email, setEmail] = useState(invite?.email ?? "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  // Message affiché dans une région TOUJOURS montée (annoncée à coup sûr) :
  // info (compte créé) en role=status, erreur en role=alert.
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(notice ? { text: notice, error: true } : null);
  const [busy, setBusy] = useState(false);
  // Focus (accessibilité) : sur l'adresse en passant à « mot de passe oublié » ;
  // après une erreur, de retour dans le champ à corriger (le bouton, désactivé
  // pendant l'envoi, perdait le focus).
  const emailRef = useRef<HTMLInputElement | null>(null);
  const pwRef = useRef<HTMLInputElement | null>(null);
  const firstMode = useRef(true);
  useEffect(() => {
    if (firstMode.current) { firstMode.current = false; return; }
    if (mode === "forgot") emailRef.current?.focus();
  }, [mode]);
  const refocus = () => window.requestAnimationFrame(() => (mode === "forgot" ? emailRef : pwRef).current?.focus());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      if (mode === "forgot") {
        const error = await requestPasswordReset(email);
        // Même message que le compte existe ou non ; seule une vraie panne est signalée.
        setMsg(error ? { text: error, error: true } : { text: t("login.forgotSent"), error: false });
        if (error) refocus();
      } else if (mode === "signup") {
        const issue = passwordIssue(password, confirm, email);
        if (issue) { setMsg({ text: t(`login.passwordIssue.${issue}`, { min: PASSWORD_MIN }), error: true }); refocus(); return; }
        const { error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: emailRedirectUrl() } });
        if (error) throw error;
        setMsg({ text: t("login.accountCreated"), error: false });
        setMode("signin"); setConfirm("");
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        // La session est captée par onAuthStateChange dans App.
      }
    } catch (err) {
      setMsg({ text: errorMessage(err), error: true });
      refocus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <section className="auth-brand" aria-labelledby="auth-headline">
        <span className="auth-deco" aria-hidden="true"><Logo size={240} /></span>
        <div className="brand">
          <span className="brand-logo"><Logo size={26} /></span>
          <span className="brand-text">
            {/* Sous-titre « Console parent » omis : c'est déjà le titre du formulaire. */}
            <span className="brand-name">{t("dashboard.brand")}</span>
            {/* LOT 31 — « Console v312 » : le numéro se lit aussi avant de se connecter. */}
            <ConsoleVersionShort className="brand-sub" />
          </span>
        </div>
        <p id="auth-headline" className="auth-headline">{t("login.headline")}</p>
        <p className="auth-lead">{t("login.lead")}</p>
        <ul className="auth-points">
          <li><span className="pt-ic"><ShieldCheck {...ic} size={18} /></span><span className="pt-long">{t("login.points.visible")}</span><span className="pt-short">{t("login.pointsShort.visible")}</span></li>
          <li><span className="pt-ic"><Waypoints {...ic} size={18} /></span><span className="pt-long">{t("login.points.metadata")}</span><span className="pt-short">{t("login.pointsShort.metadata")}</span></li>
          <li><span className="pt-ic"><FileText {...ic} size={18} /></span><span className="pt-long">{t("login.points.audit")}</span><span className="pt-short">{t("login.pointsShort.audit")}</span></li>
        </ul>
      </section>

      <main className="auth-main">
        <div className="card auth-card">
          <h1>{t("login.title")}</h1>
          <p className="card-sub">{mode === "signin" ? t("login.signInSubtitle") : mode === "signup" ? t("login.signUpSubtitle") : t("login.forgotSubtitle")}</p>
          {invite && <p className="note" style={{ margin: "0 0 14px" }} data-testid="login-invited">{t("login.invited")}</p>}
          <form onSubmit={submit}>
            <label htmlFor="login-email">{t("login.email")}
              <input id="login-email" ref={emailRef} type="email" value={email} required inputMode="email"
                autoCapitalize="none" autoCorrect="off" spellCheck={false}
                onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            </label>
            {/* Le label ne contient QUE le champ : le bouton afficher/masquer a son propre nom. */}
            {mode !== "forgot" && <div className="fld">
              <label htmlFor="login-password">{t("login.password")}</label>
              <span className="pw-field">
                {/* Longueur minimale des NOUVEAUX mots de passe : vérifiée par passwordIssue (message clair). */}
                <input id="login-password" ref={pwRef} style={{ width: "100%" }} type={showPw ? "text" : "password"} value={password} required
                  aria-describedby={mode === "signup" ? "login-password-hint" : undefined}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === "signup" ? "new-password" : "current-password"} />
                <button type="button" className="pw-toggle" onClick={() => setShowPw((v) => !v)}
                  aria-pressed={showPw} aria-controls="login-password"
                  aria-label={showPw ? t("login.hidePassword") : t("login.showPassword")}>
                  {showPw ? <EyeOff {...ic} /> : <Eye {...ic} />}
                </button>
              </span>
              {mode === "signup" && <p id="login-password-hint" className="card-sub" style={{ margin: 0, fontWeight: 400 }}>{t("login.passwordHint", { min: PASSWORD_MIN })}</p>}
            </div>}
            {mode === "signup" && (
              <label htmlFor="login-confirm">{t("login.confirmPassword")}
                <input id="login-confirm" type={showPw ? "text" : "password"} value={confirm} required
                  onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
              </label>
            )}
            <button disabled={busy} type="submit" className="block" style={{ minHeight: 48, marginTop: 4 }}>
              {mode === "signin" ? <LogIn {...ic} size={18} className="flip-rtl" /> : mode === "signup" ? <UserPlus {...ic} size={18} /> : <Mail {...ic} size={18} />}
              {busy ? t("common.busy") : mode === "signin" ? t("login.signIn") : mode === "signup" ? t("login.signUp") : t("login.forgotSubmit")}
            </button>
            {mode === "signup" && <p id="login-invite-only" data-testid="signup-invite-only" className="card-sub" style={{ margin: 0, fontWeight: 400 }}>{t("login.signUpInviteOnly")}</p>}
            {mode === "signin" && (
              <button type="button" className="link" style={{ alignSelf: "center" }}
                onClick={() => { setMode("forgot"); setMsg(null); }}>{t("login.forgotLink")}</button>
            )}
          </form>
          <p className="msg" role="status" aria-live="polite" style={{ marginTop: msg && !msg.error ? 14 : 0 }}>
            {msg && !msg.error ? msg.text : ""}
          </p>
          <p className="msg error" role="alert" style={{ marginTop: msg?.error ? 14 : 0 }}>
            {msg?.error ? msg.text : ""}
          </p>
          <div className="auth-switch">
            <button type="button" className="link" onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setMsg(null); }}>
              {mode === "signin" ? t("login.switchToSignUp") : mode === "signup" ? t("login.switchToSignIn") : t("login.backToSignIn")}
            </button>
          </div>
          <p className="auth-foot">
            <ShieldCheck {...ic} size={18} />
            {/* Phrase de transparence complète (le panneau de marque en donne la version courte). */}
            <span>{t("dashboard.footerPrivacy")}</span>
          </p>
        </div>
      </main>
    </div>
  );
}
