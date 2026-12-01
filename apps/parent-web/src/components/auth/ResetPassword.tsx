import { useState } from "react";
import { useI18n } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { updatePassword, type MfaState } from "../../lib/account";
import { passwordIssue, PASSWORD_MIN } from "../../lib/accountLogic";
import { AuthCard, Feedback, PasswordField } from "./AuthParts";
import { MfaChallenge } from "./MfaChallenge";

/**
 * Saisie du nouveau mot de passe, après ouverture du lien reçu par e-mail.
 * Si le compte a une double authentification, le code à 6 chiffres est demandé
 * d'abord (Supabase Auth refuse sinon le changement de mot de passe).
 */
export function ResetPassword({ mfa, email, onMfaDone, onDone }: {
  mfa: MfaState; email: string | null; onMfaDone: (via: "totp" | "recovery") => void; onDone: () => void;
}) {
  const { t } = useI18n();
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (mfa.needsChallenge && mfa.factorId) {
    return <MfaChallenge factorId={mfa.factorId} onDone={onMfaDone} intro={t("auth.reset.mfaFirst")} />;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const issue = passwordIssue(pw, confirm, email);
    if (issue) { setErr(t(`login.passwordIssue.${issue}`, { min: PASSWORD_MIN })); return; }
    setBusy(true); setErr(null);
    const error = await updatePassword(pw);
    setBusy(false);
    if (error) { setErr(error); return; }
    onDone();
  }

  return (
    <AuthCard title={t("auth.reset.title")}>
      <form onSubmit={submit} className="stack" style={{ gap: 14 }}>
        <p className="card-sub" style={{ margin: 0 }}>{t("auth.reset.intro")}</p>
        <PasswordField id="reset-pw" label={t("auth.reset.newLabel")} value={pw} onChange={setPw} hint />
        <PasswordField id="reset-pw2" label={t("login.confirmPassword")} value={confirm} onChange={setConfirm} />
        <button type="submit" className="block" disabled={busy}>{busy ? t("common.busy") : t("auth.reset.submit")}</button>
        <Feedback error={err} />
      </form>
      <button type="button" className="ghost" onClick={() => { onDone(); void supabase.auth.signOut({ scope: "local" }); }}>{t("auth.reset.cancel")}</button>
    </AuthCard>
  );
}
