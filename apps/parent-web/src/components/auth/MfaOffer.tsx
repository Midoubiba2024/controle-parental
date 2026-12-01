import { useState } from "react";
import { LogOut, ShieldCheck } from "lucide-react";
import { useI18n } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { ic } from "../icons";
import { AuthCard } from "./AuthParts";
import { MfaSetup } from "./MfaSetup";

/**
 * Proposition d'activer la double authentification. Affichée à la première
 * connexion (une fois par compte) ; « Plus tard » reste toujours possible : un
 * parent ne doit jamais être empêché d'accéder à la supervision de son enfant.
 * `direct` : ouvre l'inscription tout de suite (depuis le rappel de la console).
 */
export function MfaOffer({ onDone, onLater, direct = false, required = false }: {
  onDone: () => void; onLater: () => void; direct?: boolean;
  /** Mode « obligatoire » du service : pas de « Plus tard » (déconnexion seulement). */
  required?: boolean;
}) {
  const { t } = useI18n();
  const [setup, setSetup] = useState(direct);
  if (setup) {
    return (
      <AuthCard title={t("auth.setup.title")} wide>
        <MfaSetup onDone={onDone} onCancel={() => (direct && !required ? onLater() : setSetup(false))} />
      </AuthCard>
    );
  }
  if (required) {
    return (
      <AuthCard title={t("auth.offer.title")}>
        <p className="card-sub" style={{ margin: 0 }}>{t("auth.offer.requiredIntro")}</p>
        <ul style={{ margin: 0, paddingInlineStart: 20, display: "grid", gap: 6 }}>
          <li>{t("auth.offer.point1")}</li>
          <li>{t("auth.offer.point2")}</li>
        </ul>
        <button type="button" className="block" onClick={() => setSetup(true)}>
          <ShieldCheck {...ic} size={18} />{t("auth.offer.start")}
        </button>
        <button type="button" className="ghost" onClick={() => { void supabase.auth.signOut({ scope: "local" }); }}>
          <LogOut {...ic} size={18} className="flip-rtl" />{t("auth.signOut")}
        </button>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={t("auth.offer.title")}>
      <p className="card-sub" style={{ margin: 0 }}>{t("auth.offer.intro")}</p>
      <ul style={{ margin: 0, paddingInlineStart: 20, display: "grid", gap: 6 }}>
        <li>{t("auth.offer.point1")}</li>
        <li>{t("auth.offer.point2")}</li>
        <li>{t("auth.offer.point3")}</li>
      </ul>
      <button type="button" className="block" onClick={() => setSetup(true)}>
        <ShieldCheck {...ic} size={18} />{t("auth.offer.start")}
      </button>
      <button type="button" className="ghost" onClick={onLater}>{t("auth.offer.later")}</button>
      <p className="card-sub" style={{ margin: 0 }}>{t("auth.offer.laterHint")}</p>
    </AuthCard>
  );
}
