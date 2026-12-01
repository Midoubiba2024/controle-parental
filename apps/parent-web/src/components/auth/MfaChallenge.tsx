import { useRef, useState } from "react";
import { KeyRound, LogOut, ShieldCheck } from "lucide-react";
import { useI18n } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { consumeRecoveryCode, verifyTotp } from "../../lib/account";
import { isCode, isTotp, normalizeCode } from "../../lib/accountLogic";
import { ic } from "../icons";
import { AuthCard, Feedback, TotpField } from "./AuthParts";

/**
 * Vérification en deux étapes à la connexion : code à 6 chiffres, ou code de
 * secours si le téléphone est perdu (la double authentification est alors
 * retirée du compte — RPC mfa_recovery_consume). `onDone` : l'état du compte est
 * à relire.
 */
export function MfaChallenge({ factorId, onDone, intro }: {
  factorId: string; onDone: (via: "totp" | "recovery") => void; intro?: string;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<"totp" | "recovery">("totp");
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Après un code refusé, le focus revient dans le champ (le bouton, désactivé
  // pendant la vérification, l'avait perdu).
  const codeRef = useRef<HTMLInputElement | null>(null);
  const recRef = useRef<HTMLInputElement | null>(null);
  const refocus = (r: React.RefObject<HTMLInputElement | null>) => window.requestAnimationFrame(() => r.current?.focus());

  async function submitTotp(e: React.FormEvent) {
    e.preventDefault();
    if (!isTotp(code)) return;
    setBusy(true); setErr(null);
    const error = await verifyTotp(factorId, code);
    setBusy(false);
    if (error) { setErr(error); setCode(""); refocus(codeRef); return; }
    onDone("totp");
  }

  async function submitRecovery(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    const r = await consumeRecoveryCode(normalizeCode(recovery));
    setBusy(false);
    if (!r.ok) { setErr(r.error ?? t("errors.generic")); refocus(recRef); return; }
    onDone("recovery");
  }

  return (
    <AuthCard title={mode === "totp" ? t("auth.challenge.title") : t("auth.recovery.title")}>
      {mode === "totp" ? (
        <form onSubmit={submitTotp} className="stack" style={{ gap: 14 }}>
          <p className="card-sub" style={{ margin: 0 }}>{intro ?? t("auth.challenge.intro")}</p>
          <TotpField id="mfa-code" value={code} onChange={setCode} inputRef={codeRef} />
          <button type="submit" className="block" disabled={busy || !isTotp(code)}>
            <ShieldCheck {...ic} size={18} />{busy ? t("common.busy") : t("auth.challenge.submit")}
          </button>
          <Feedback error={err} />
          <button type="button" className="link" onClick={() => { setMode("recovery"); setErr(null); }}>
            {t("auth.challenge.lostPhone")}
          </button>
        </form>
      ) : (
        <form onSubmit={submitRecovery} className="stack" style={{ gap: 14 }}>
          <p className="card-sub" style={{ margin: 0 }}>{t("auth.recovery.intro")}</p>
          <p className="note" style={{ margin: 0 }}>{t("auth.recovery.consequence")}</p>
          <label htmlFor="mfa-recovery">{t("auth.recovery.label")}
            <input id="mfa-recovery" ref={recRef} autoFocus value={recovery} required autoComplete="off" autoCapitalize="characters"
              autoCorrect="off" spellCheck={false} translate="no" placeholder={t("auth.recovery.placeholder")} maxLength={24}
              onChange={(e) => setRecovery(e.target.value)} />
          </label>
          <button type="submit" className="block" disabled={busy || !isCode(normalizeCode(recovery))}>
            <KeyRound {...ic} size={18} />{busy ? t("common.busy") : t("auth.recovery.submit")}
          </button>
          <Feedback error={err} />
          <details>
            <summary style={{ cursor: "pointer", fontWeight: 600 }}>{t("auth.recovery.noCodesTitle")}</summary>
            <p className="card-sub" style={{ marginTop: 8 }}>{t("auth.recovery.noCodesBody")}</p>
          </details>
          <button type="button" className="link" onClick={() => { setMode("totp"); setErr(null); }}>
            {t("auth.recovery.back")}
          </button>
        </form>
      )}
      <button type="button" className="ghost" onClick={() => { void supabase.auth.signOut({ scope: "local" }); }}>
        <LogOut {...ic} size={18} className="flip-rtl" />{t("auth.signOut")}
      </button>
    </AuthCard>
  );
}
