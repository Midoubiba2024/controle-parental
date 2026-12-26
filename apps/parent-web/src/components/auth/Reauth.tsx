import { useCallback, useState } from "react";
import { useI18n } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { loadMfaState, reauthenticate, type MfaState } from "../../lib/account";
import { PasswordField, TotpField } from "./AuthParts";

/* =============================================================================
   LOT 15 — Confirmation d'identité juste avant une action irréversible
   (suppression du compte, d'un enfant, de la famille). Le serveur exige une
   authentification de moins de 10 minutes (app.recent_auth) : on redemande le
   mot de passe, ou le code à 6 chiffres quand la double authentification est
   active (un nouveau code suffit, pas besoin du mot de passe).
   ============================================================================= */

export interface Reauth {
  /** À appeler à l'ouverture de la confirmation (charge l'état du compte). */
  prepare: () => Promise<void>;
  /** Vide les champs. */
  reset: () => void;
  /** Champs remplis et état du compte connu. */
  ready: boolean;
  /** Erreur de chargement (état du compte introuvable) : l'action est impossible. */
  loadError: boolean;
  /** Vérifie l'identité ; renvoie un message d'erreur ou null. */
  confirm: () => Promise<string | null>;
  withCode: boolean;
  password: string; setPassword: (v: string) => void;
  code: string; setCode: (v: string) => void;
}

export function useReauth(): Reauth {
  const { t } = useI18n();
  const [mfa, setMfa] = useState<MfaState | null | undefined>(undefined);
  const [email, setEmail] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");

  const prepare = useCallback(async () => {
    setPassword(""); setCode(""); setMfa(undefined);
    const [m, s] = await Promise.all([loadMfaState(), supabase.auth.getSession()]);
    setEmail(s.data.session?.user.email ?? null);
    setMfa(m);
  }, []);
  const reset = useCallback(() => { setPassword(""); setCode(""); }, []);

  const withCode = !!mfa?.enabled && !!mfa.factorId;
  const loadError = mfa === null || (mfa !== undefined && !withCode && !email);
  const ready = !!mfa && (withCode ? code.length === 6 : password.length > 0 && !!email);

  const confirm = useCallback(async () => {
    if (!mfa) return t("errors.generic");
    const r = await reauthenticate({ email: email ?? "", password, factorId: withCode ? mfa.factorId : null, code });
    if (r) setCode("");
    return r;
  }, [mfa, email, password, withCode, code, t]);

  return { prepare, reset, ready, loadError, confirm, withCode, password, setPassword, code, setCode };
}

/** Champs de confirmation d'identité (avec leur phrase d'introduction ; `intro` : autre action qu'une suppression). */
export function ReauthFields({ r, idPrefix, intro }: { r: Reauth; idPrefix: string; intro?: { code: string; password: string } }) {
  const { t } = useI18n();
  if (r.loadError) return <p className="msg error" role="alert" style={{ margin: 0 }}>{t("auth.reauth.unavailable")}</p>;
  return (
    <>
      <p className="small" style={{ margin: 0 }}>{r.withCode ? intro?.code ?? t("auth.reauth.introCode") : intro?.password ?? t("auth.reauth.introPassword")}</p>
      {r.withCode
        ? <TotpField id={`${idPrefix}-code`} value={r.code} onChange={r.setCode} autoFocus={false} />
        : <PasswordField id={`${idPrefix}-pw`} label={t("auth.reauth.password")} value={r.password}
            onChange={r.setPassword} autoComplete="current-password" />}
    </>
  );
}
