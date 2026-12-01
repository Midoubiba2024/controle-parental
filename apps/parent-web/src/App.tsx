import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
// IMPORTANT : avant lib/supabase (lit l'adresse avant que le client ne l'efface).
import {
  clearAuthCallbackFromUrl, INITIAL_AUTH_CALLBACK, recoveryPending, setRecoveryPending,
} from "./lib/authCallback";
import { supabase } from "./lib/supabase";
import { Login } from "./components/Login";
import { Dashboard } from "./components/Dashboard";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { MfaChallenge } from "./components/auth/MfaChallenge";
import { MfaOffer } from "./components/auth/MfaOffer";
import { ResetPassword } from "./components/auth/ResetPassword";
import { useI18n } from "./i18n";
import { useAccountAppearanceSync } from "./lib/appearanceSync";
import { loadMfaState, markMfaOfferSeen, mfaOfferSeen, type MfaState } from "./lib/account";

/* =============================================================================
   Enchaînement de la console (LOT 15) :
     pas de session ............................. connexion
     retour d'un lien « mot de passe oublié » .... nouveau mot de passe
     double authentification active, pas saisie .. code à 6 chiffres
     première connexion sans double auth. ........ proposition (reportable)
     sinon ....................................... console (+ rappel discret)
   Le serveur applique la même règle (migration 0045) : cet écran n'est pas la
   protection, seulement son interface.
   ============================================================================= */
export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const { t } = useI18n();
  const [recovery, setRecovery] = useState(recoveryPending);
  // undefined : lecture en cours ; null : lecture impossible (réseau).
  const [mfa, setMfa] = useState<MfaState | null | undefined>(undefined);
  const [setupOpen, setSetupOpen] = useState(false);
  // Proposition de première connexion : décidée UNE fois par compte connecté (à
  // la première lecture de l'état), jamais réévaluée en cours de session — une
  // mise à jour des préférences du compte ne doit pas la faire réapparaître.
  const [offer, setOffer] = useState<{ userId: string; show: boolean } | null>(null);
  const [linkError] = useState(() => INITIAL_AUTH_CALLBACK.kind === "error");

  useEffect(() => {
    if (INITIAL_AUTH_CALLBACK.kind === "error") clearAuthCallbackFromUrl();
    if (INITIAL_AUTH_CALLBACK.kind === "recovery") setRecoveryPending(true);
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "PASSWORD_RECOVERY") { setRecoveryPending(true); setRecovery(true); }
      if (event === "SIGNED_OUT") { setRecoveryPending(false); setRecovery(false); setSetupOpen(false); setOffer(null); }
      setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Palette et mode : la valeur du compte prime à la connexion (entre appareils).
  useAccountAppearanceSync(session, ready);

  // État de la double authentification : relu à chaque nouveau jeton (connexion,
  // code vérifié, facteur ajouté ou retiré).
  const userId = session?.user.id ?? null;
  const token = session?.access_token ?? null;
  const reloadMfa = useCallback(async () => { setMfa(await loadMfaState()); }, []);
  useEffect(() => {
    if (!userId) { setMfa(undefined); return; }
    let active = true;
    void loadMfaState().then((s) => { if (active) setMfa(s); });
    return () => { active = false; };
  }, [userId, token]);
  const metadata = session?.user.user_metadata;
  useEffect(() => {
    if (!userId || !mfa || offer?.userId === userId) return;
    setOffer({ userId, show: !mfa.enabled && !mfaOfferSeen(metadata) });
  }, [userId, mfa, metadata, offer]);

  if (!ready) return <div className="center muted">{t("app.loading")}</div>;
  if (!session) return <div className="app"><Login notice={linkError ? t("login.linkExpired") : null} /></div>;
  if (mfa === undefined || (mfa && offer?.userId !== userId)) return <div className="center muted">{t("app.loading")}</div>;
  if (mfa === null) {
    return (
      <div className="center">
        <div className="card" style={{ width: "min(400px, 100%)" }}>
          <h2>{t("dashboard.loadFailed")}</h2>
          <p className="msg error" style={{ marginBottom: 16 }}>{t("errors.network")}</p>
          <div className="row" style={{ gap: 8 }}>
            <button onClick={() => { setMfa(undefined); void reloadMfa(); }}>{t("dashboard.retry")}</button>
            <button className="ghost" onClick={() => { void supabase.auth.signOut(); }}>{t("auth.signOut")}</button>
          </div>
        </div>
      </div>
    );
  }

  const endRecovery = () => { setRecoveryPending(false); setRecovery(false); };
  let screen: JSX.Element;
  if (recovery) {
    screen = <ResetPassword mfa={mfa} email={session.user.email ?? null} onMfaDone={reloadMfa} onDone={endRecovery} />;
  } else if (mfa.needsChallenge && mfa.factorId) {
    screen = <MfaChallenge factorId={mfa.factorId} onDone={reloadMfa} />;
  } else if (mfa.required && !mfa.enabled) {
    // Mode « obligatoire » (app.security_settings) : le serveur ne renvoie plus rien
    // tant qu'aucun facteur n'est activé ; inscription imposée, sans « Plus tard ».
    screen = <MfaOffer required onDone={() => { void markMfaOfferSeen(); void reloadMfa(); }} onLater={() => undefined} />;
  } else if (setupOpen || (offer?.userId === userId && offer.show)) {
    // PAS de condition sur mfa.enabled : dès le code vérifié, le jeton passe en aal2
    // et l'état est relu (enabled = vrai) ; l'écran doit pourtant rester affiché
    // jusqu'à « Terminer », sinon les codes de secours ne seraient jamais montrés.
    const close = () => { setSetupOpen(false); setOffer({ userId: userId!, show: false }); void markMfaOfferSeen(); };
    screen = <MfaOffer direct={setupOpen} onDone={() => { close(); void reloadMfa(); }} onLater={close} />;
  } else {
    screen = (
      <ErrorBoundary>
        <Dashboard session={session} onEnableMfa={mfa.enabled ? undefined : () => setSetupOpen(true)} />
      </ErrorBoundary>
    );
  }
  return <div className="app">{screen}</div>;
}
