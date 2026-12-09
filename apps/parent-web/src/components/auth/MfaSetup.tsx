import { useEffect, useRef, useState } from "react";
import { Check, Copy, Download, ShieldCheck } from "lucide-react";
import { useI18n } from "../../i18n";
import { cancelEnrollment, generateRecoveryCodes, recordMfaChange, startEnrollment, verifyTotp, type Enrollment } from "../../lib/account";
import { isTotp } from "../../lib/accountLogic";
import { useFocusOnMount } from "../../lib/focus";
import { useReloadHold } from "../../lib/reloadHold";
import { ic } from "../icons";
import { Feedback, TotpField } from "./AuthParts";

/**
 * Inscription guidée de la double authentification (application de codes,
 * TOTP) : installer, scanner, vérifier — puis noter les codes de secours, qui ne
 * sont affichés qu'ici. Utilisé à la première connexion et dans Réglages.
 */
export function MfaSetup({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const { t } = useI18n();
  const [enroll, setEnroll] = useState<Enrollment | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // null : étape de vérification ; tableau : codes de secours à noter (vide = création échouée).
  const [codes, setCodes] = useState<string[] | null>(null);
  const verified = useRef(false);
  const factor = useRef<string | null>(null);
  // LOT 18 : pas de mise à jour automatique (rechargement) pendant l'inscription —
  // elle annulerait le facteur en cours — ni avant « J'ai noté mes codes ».
  useReloadHold(true);

  useEffect(() => {
    let active = true;
    void (async () => {
      const r = await startEnrollment();
      if (!active) { if (r.data) void cancelEnrollment(r.data.factorId); return; }
      if (r.error || !r.data) { setErr(r.error ?? t("errors.generic")); return; }
      factor.current = r.data.factorId;
      setEnroll(r.data);
    })();
    // Abandon en cours de route : le facteur non vérifié est retiré.
    return () => { active = false; if (factor.current && !verified.current) void cancelEnrollment(factor.current); };
  }, [t]);

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (!enroll || !isTotp(code)) return;
    setBusy(true); setErr(null);
    const error = await verifyTotp(enroll.factorId, code);
    if (error) { setBusy(false); setErr(error); setCode(""); return; }
    verified.current = true;
    void recordMfaChange();
    const rec = await generateRecoveryCodes();
    setBusy(false);
    setCodes(rec.codes ?? []);
  }

  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />;

  return (
    <form onSubmit={verify} className="stack" style={{ gap: 16 }}>
      <div>
        <h3 style={{ margin: "0 0 4px" }}>{t("auth.setup.step1Title")}</h3>
        <p className="card-sub" style={{ margin: 0 }}>{t("auth.setup.step1Body")}</p>
      </div>
      <div>
        <h3 style={{ margin: "0 0 4px" }}>{t("auth.setup.step2Title")}</h3>
        <p className="card-sub" style={{ margin: "0 0 10px" }}>{t("auth.setup.step2Body")}</p>
        {enroll ? (
          <>
            {/* Fond blanc imposé : un QR code doit rester lisible en mode sombre. */}
            <img src={enroll.qr} alt={t("auth.setup.qrAlt")} width={184} height={184}
              style={{ background: "#fff", padding: 8, borderRadius: 12, display: "block" }} />
            {/* Sur le téléphone lui-même, on ne peut pas scanner son propre écran : le
                lien otpauth:// ouvre directement l'application de codes. */}
            <p style={{ margin: "10px 0 0" }}><a href={enroll.uri} className="link">{t("auth.setup.openApp")}</a></p>
            <p className="card-sub" style={{ margin: "10px 0 4px" }}>{t("auth.setup.manualLabel")}</p>
            <div className="row" style={{ gap: 8, alignItems: "center" }}>
              <code translate="no" style={{ overflowWrap: "anywhere", fontSize: 14, userSelect: "all" }} data-testid="mfa-secret">{enroll.secret}</code>
              <CopyButton text={enroll.secret} label={t("auth.setup.copyKey")} />
            </div>
          </>
        ) : !err && <p className="muted">{t("auth.setup.preparing")}</p>}
      </div>
      <div className="stack" style={{ gap: 10 }}>
        <h3 style={{ margin: 0 }}>{t("auth.setup.step3Title")}</h3>
        <TotpField id="mfa-setup-code" value={code} onChange={setCode} autoFocus={false} />
      </div>
      <Feedback error={err} />
      <div className="row" style={{ gap: 8 }}>
        <button type="submit" disabled={busy || !enroll || !isTotp(code)}>
          <ShieldCheck {...ic} size={18} />{busy ? t("common.busy") : t("auth.setup.verify")}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>{t("auth.setup.cancel")}</button>
      </div>
    </form>
  );
}

/** Bouton « Copier » avec retour annoncé (« Copié »). */
function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopied(true); window.setTimeout(() => setCopied(false), 2200); }
    catch { /* presse-papiers refusé : le texte reste sélectionnable */ }
  }
  return (
    <button type="button" className="ghost" onClick={copy} aria-live="polite">
      {copied ? <Check {...ic} size={18} /> : <Copy {...ic} size={18} />}{copied ? t("auth.setup.copied") : label}
    </button>
  );
}

/** Date locale AAAA-MM-JJ (nom de fichier). */
function localDay(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Codes de secours : affichés UNE fois ; copie, téléchargement, puis confirmation. */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const { t } = useI18n();
  const [saved, setSaved] = useState(false);
  // Codes affichés UNE seule fois : aucun rechargement automatique avant « Terminer ».
  useReloadHold(true);
  // Le titre reçoit le focus à l'affichage : un lecteur d'écran annonce le nouvel
  // écran au lieu de rester sur le bouton « Activer », qui a disparu.
  const titleRef = useFocusOnMount<HTMLHeadingElement>();
  const text = [t("auth.setup.fileTitle"), "", ...codes, "", t("auth.setup.fileNote")].join("\n");

  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = t("auth.setup.fileName", { date: localDay() });
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  }

  if (codes.length === 0) {
    return (
      <div className="stack" style={{ gap: 14 }}>
        <p className="msg error" role="alert" tabIndex={-1} ref={titleRef as unknown as React.Ref<HTMLParagraphElement>}>{t("auth.setup.codesUnavailable")}</p>
        <button type="button" onClick={onDone}>{t("auth.setup.finish")}</button>
      </div>
    );
  }
  return (
    <div className="stack" style={{ gap: 14 }}>
      <h3 style={{ margin: 0 }} tabIndex={-1} ref={titleRef}>{t("auth.setup.codesTitle")}</h3>
      <p className="card-sub" style={{ margin: 0 }}>{t("auth.setup.codesIntro")}</p>
      <ul translate="no" data-testid="recovery-codes" style={{
        listStyle: "none", margin: 0, padding: 14, display: "grid", gap: "8px 20px",
        gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", border: "1px solid var(--c-border)", borderRadius: 12,
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 16, userSelect: "all",
      }}>
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <div className="row" style={{ gap: 8 }}>
        <CopyButton text={codes.join("\n")} label={t("auth.setup.copy")} />
        <button type="button" className="ghost" onClick={download}><Download {...ic} size={18} />{t("auth.setup.download")}</button>
      </div>
      <label className="row" style={{ gap: 10, fontWeight: 600, alignItems: "flex-start" }}>
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} style={{ width: "auto", marginTop: 3 }} />
        <span>{t("auth.setup.confirmSaved")}</span>
      </label>
      <button type="button" disabled={!saved} onClick={onDone}>{t("auth.setup.finish")}</button>
    </div>
  );
}
