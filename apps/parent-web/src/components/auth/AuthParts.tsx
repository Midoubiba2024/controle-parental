import { useState, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useI18n } from "../../i18n";
import { PASSWORD_MIN } from "../../lib/accountLogic";
import { ic, Logo } from "../icons";

/** Carte centrée des écrans de sécurité du compte (hors console). */
export function AuthCard({ title, children, wide = false }: { title: string; children: ReactNode; wide?: boolean }) {
  return (
    <main className="center" style={{ padding: "24px 16px", justifyContent: "flex-start" }}>
      <div className="card stack" style={{ width: `min(${wide ? 620 : 440}px, 100%)`, gap: 16, marginTop: "min(8vh, 64px)" }}>
        <div className="brand" style={{ padding: 0, color: "var(--c-ink)" }}>
          <span className="brand-logo"><Logo /></span>
          <h1 style={{ fontSize: 24, margin: 0 }}>{title}</h1>
        </div>
        {children}
      </div>
    </main>
  );
}

/** Champ mot de passe avec bouton afficher/masquer (nouveau mot de passe par défaut). */
export function PasswordField({ id, label, value, onChange, autoComplete = "new-password", hint = false }: {
  id: string; label: string; value: string; onChange: (v: string) => void; autoComplete?: string; hint?: boolean;
}) {
  const { t } = useI18n();
  const [show, setShow] = useState(false);
  return (
    <div className="fld">
      <label htmlFor={id}>{label}</label>
      <span className="pw-field">
        {/* Pas de minLength natif : la règle est vérifiée par passwordIssue, avec un
            message en français clair (la bulle du navigateur bloquait l'envoi). */}
        <input id={id} type={show ? "text" : "password"} value={value} required style={{ width: "100%" }}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} />
        <button type="button" className="pw-toggle" onClick={() => setShow((v) => !v)}
          aria-pressed={show} aria-controls={id}
          aria-label={show ? t("login.hidePassword") : t("login.showPassword")}>
          {show ? <EyeOff {...ic} /> : <Eye {...ic} />}
        </button>
      </span>
      {hint && <p id={`${id}-hint`} className="card-sub" style={{ margin: 0, fontWeight: 400 }}>{t("login.passwordHint", { min: PASSWORD_MIN })}</p>}
    </div>
  );
}

/** Champ du code à 6 chiffres (clavier numérique, saisie automatique du code). */
export function TotpField({ id, value, onChange, autoFocus = true, inputRef }: {
  id: string; value: string; onChange: (v: string) => void; autoFocus?: boolean;
  /** Pour remettre le focus dans le champ après un code refusé. */
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  const { t } = useI18n();
  return (
    <label htmlFor={id}>{t("auth.codeLabel")}
      {/* Pas de maxLength : un code collé « 123 456 » serait tronqué ; les chiffres
          sont extraits puis limités à 6 dans onChange. */}
      <input id={id} ref={inputRef} value={value} required inputMode="numeric" pattern="[0-9]{6}"
        autoComplete="one-time-code" autoFocus={autoFocus} translate="no"
        style={{ fontSize: 22, letterSpacing: "0.3em", fontVariantNumeric: "tabular-nums" }}
        onChange={(e) => onChange(e.target.value.replace(/\D+/g, "").slice(0, 6))} />
    </label>
  );
}

/** Message d'erreur (role=alert) ou d'information (role=status), toujours monté. */
export function Feedback({ error, info }: { error?: string | null; info?: string | null }) {
  return (
    <>
      <p className="msg" role="status" aria-live="polite" style={{ margin: info ? undefined : 0 }}>{info ?? ""}</p>
      <p className="msg error" role="alert" style={{ margin: error ? undefined : 0 }}>{error ?? ""}</p>
    </>
  );
}
