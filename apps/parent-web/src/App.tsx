import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
// IMPORTANT : avant lib/supabase (lit l'adresse avant que le client ne l'efface).
import {
  CALLBACK_TOKENS, clearAuthCallbackFromUrl, INITIAL_AUTH_CALLBACK, recoveryPending, setRecoveryPending,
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
import type { Flash } from "./lib/flash";
import { UpdateNotice } from "./components/UpdateNotice";
import { clearSelection } from "./lib/selectionMemory";
import { clearDrafts } from "./lib/inputGuard";
import { loadMfaState, markMfaOfferSeen, mfaOfferSeen, recordMfaChange, type MfaState } from "./lib/account";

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

// Jetons d'un lien e-mail remis UNE fois au client (StrictMode rejoue les effets).
let callbackSession: Promise<boolean> | null = null;
function consumeCallbackTokens(): Promise<boolean> {
  if (!CALLBACK_TOKENS) return Promise.resolve(true);
  callbackSession ??= supabase.auth.setSession(CALLBACK_TOKENS).then(({ error }) => !error, () => false);
  return callbackSession;
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const { t } = useI18n();
  const [recovery, setRecovery] = useState(recoveryPending);
  // undefined : lecture en cours ; null : lecture impossible (réseau).
  const [mfa, setMfa] = useState<MfaState | null | undefined>(undefined);
  const [setupOpen, setSetupOpen] = useState(false);
  // Mode obligatoire : l'écran d'inscription reste affiché jusqu'à « Terminer »
  // (codes de secours), même une fois le facteur activé.
  const [enrolling, setEnrolling] = useState(false);
  // Proposition de première connexion : décidée UNE fois par compte connecté (à
  // la première lecture de l'état), jamais réévaluée en cours de session — une
  // mise à jour des préférences du compte ne doit pas la faire réapparaître.
  const [offer, setOffer] = useState<{ userId: string; show: boolean } | null>(null);
  const [linkError, setLinkError] = useState(() => INITIAL_AUTH_CALLBACK.kind === "error");
  // Message affiché en haut de la console à l'arrivée (mot de passe changé, code
  // de secours utilisé). LOT 31 : seul un message `ok` s'efface sans « Fermer ».
  const [notice, setNotice] = useState<Flash | null>(null);

  useEffect(() => {
    if (INITIAL_AUTH_CALLBACK.kind === "error" || INITIAL_AUTH_CALLBACK.kind === "email_change_partial") clearAuthCallbackFromUrl();
    if (INITIAL_AUTH_CALLBACK.kind === "recovery") setRecoveryPending(true);
    let active = true;
    void (async () => {
      const ok = await consumeCallbackTokens();
      const { data } = await supabase.auth.getSession();
      if (!active) return;
      // Lien de réinitialisation dont la session n'a pas pu être ouverte (jeton
      // refusé, déjà utilisé) : retour à la connexion, avec l'explication.
      if (INITIAL_AUTH_CALLBACK.kind === "recovery" && (!ok || !data.session)) {
        setRecoveryPending(false); setRecovery(false); setLinkError(true);
      }
      // Retour d'un lien reçu par e-mail, console déjà connectée : un retour clair
      // plutôt que rien (changement d'adresse terminé, à moitié fait, lien périmé).
      if (data.session) {
        const cb = INITIAL_AUTH_CALLBACK;
        if (cb.kind === "error") setNotice({ tone: "error", text: t("auth.callback.linkInvalid") });
        else if (cb.kind === "email_change_partial") setNotice({ tone: "info", text: t("auth.callback.emailChangePartial") });
        else if (cb.kind === "email_change") setNotice({ tone: "ok", text: t("auth.callback.emailChanged", { email: data.session.user.email ?? "" }) });
      }
      setSession(data.session);
      setReady(true);
    })();
    // PASSWORD_RECOVERY n'est plus écouté : les jetons sont remis au client par
    // setSession (ci-dessus), et un autre onglet qui diffuserait cet événement ne
    // doit pas faire basculer celui-ci sur « nouveau mot de passe ».
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "SIGNED_OUT") {
        setRecoveryPending(false); setRecovery(false); setSetupOpen(false); setEnrolling(false); setOffer(null); setNotice(null);
        // LOT 35 — seul point commun à toutes les déconnexions : rien de ce que ce compte
        // affichait ou écrivait ne reste pour le suivant.
        clearSelection(); clearDrafts();
      }
      setSession(s);
    });
    return () => { active = false; sub.subscription.unsubscribe(); };
  }, []);

  // Le message « lien expiré » ne concerne que l'arrivée par ce lien : effacé dès
  // qu'une session existe, il ne réapparaît pas à la déconnexion suivante.
  useEffect(() => { if (session) setLinkError(false); }, [session]);

  // Palette et mode : la valeur du compte prime à la connexion (entre appareils).
  useAccountAppearanceSync(session, ready);

  // État de la double authentification : relu à chaque nouveau jeton (connexion,
  // code vérifié, facteur ajouté ou retiré).
  const userId = session?.user.id ?? null;
  const token = session?.access_token ?? null;
  // Une relecture qui échoue (réseau, jeton renouvelé pendant une coupure) ne
  // remplace pas un état déjà connu : la console reste affichée. Seule la
  // première lecture d'un compte peut aboutir à l'écran « réessayer ».
  const keep = (s: MfaState | null) => (prev: MfaState | null | undefined) => s ?? prev ?? null;
  const reloadMfa = useCallback(async () => { const s = await loadMfaState(); setMfa(keep(s)); }, []);
  const mfaUser = useRef<string | null>(null);
  useEffect(() => {
    if (!userId) { mfaUser.current = null; setMfa(undefined); return; }
    // Autre compte (déconnexion puis connexion, autre onglet) : rien de l'ancien.
    if (mfaUser.current !== userId) { mfaUser.current = userId; setMfa(undefined); setEnrolling(false); }
    let active = true;
    void loadMfaState().then((s) => { if (active) setMfa(keep(s)); });
    return () => { active = false; };
  }, [userId, token]);
  // Changement de double authentification fait HORS de la console (outils de
  // développement, autre client) : retracé au journal au chargement suivant. Le
  // serveur lit l'état réel et n'écrit rien s'il n'a pas changé.
  const traced = useRef<string | null>(null);
  useEffect(() => {
    if (!userId || !mfa || mfa.needsChallenge || traced.current === userId) return;
    traced.current = userId;
    void recordMfaChange();
  }, [userId, mfa]);
  const mustEnroll = !!mfa && mfa.required && !mfa.enabled;
  useEffect(() => { if (mustEnroll) setEnrolling(true); }, [mustEnroll]);
  const metadata = session?.user.user_metadata;
  useEffect(() => {
    if (!userId || !mfa || offer?.userId === userId) return;
    setOffer({ userId, show: !mfa.enabled && !mfaOfferSeen(metadata) });
  }, [userId, mfa, metadata, offer]);

  if (!ready) return <div className="center muted">{t("app.loading")}</div>;
  if (!session) return <div className="app"><Login notice={linkError ? t("login.linkExpired")
    : INITIAL_AUTH_CALLBACK.kind === "email_change_partial" ? t("auth.callback.emailChangePartial") : null} /><UpdateNotice /></div>;
  if (mfa === undefined || (mfa && offer?.userId !== userId)) return <div className="center muted">{t("app.loading")}</div>;
  if (mfa === null) {
    return (
      <div className="center">
        <div className="card" style={{ width: "min(400px, 100%)" }}>
          <h2>{t("dashboard.loadFailed")}</h2>
          <p className="msg error" style={{ marginBottom: 16 }}>{t("errors.network")}</p>
          <div className="row" style={{ gap: 8 }}>
            <button onClick={() => { setMfa(undefined); void reloadMfa(); }}>{t("dashboard.retry")}</button>
            <button className="ghost" onClick={() => { void supabase.auth.signOut({ scope: "local" }); }}>{t("auth.signOut")}</button>
          </div>
        </div>
      </div>
    );
  }

  const endRecovery = () => { setRecoveryPending(false); setRecovery(false); setNotice({ tone: "ok", text: t("auth.reset.done") }); };
  const challengeDone = (via: "totp" | "recovery") => {
    if (via === "recovery") setNotice({ tone: "info", text: t("auth.recovery.done") });
    void reloadMfa();
  };
  let screen: JSX.Element;
  if (recovery) {
    screen = <ResetPassword mfa={mfa} email={session.user.email ?? null} onMfaDone={challengeDone} onDone={endRecovery} />;
  } else if (mfa.needsChallenge && mfa.factorId) {
    screen = <MfaChallenge factorId={mfa.factorId} onDone={challengeDone} />;
  } else if (mustEnroll || enrolling) {
    // Mode « obligatoire » (app.security_settings) : le serveur ne renvoie plus rien
    // tant qu'aucun facteur n'est activé ; inscription imposée, sans « Plus tard ».
    // Reste affiché après l'activation, jusqu'à « Terminer » (codes de secours).
    screen = <MfaOffer required onLater={() => undefined} onDone={() => {
      setEnrolling(false); setOffer({ userId: userId!, show: false }); void markMfaOfferSeen(); void reloadMfa();
    }} />;
  } else if (setupOpen || (offer?.userId === userId && offer.show)) {
    // PAS de condition sur mfa.enabled : dès le code vérifié, le jeton passe en aal2
    // et l'état est relu (enabled = vrai) ; l'écran doit pourtant rester affiché
    // jusqu'à « Terminer », sinon les codes de secours ne seraient jamais montrés.
    const close = () => { setSetupOpen(false); setOffer({ userId: userId!, show: false }); void markMfaOfferSeen(); };
    screen = <MfaOffer direct={setupOpen} onDone={() => { close(); void reloadMfa(); }} onLater={close} />;
  } else {
    screen = (
      <ErrorBoundary>
        <Dashboard key={session.user.id} session={session} onEnableMfa={mfa.enabled ? undefined : () => setSetupOpen(true)}
          notice={notice} onNoticeShown={() => setNotice(null)} />
      </ErrorBoundary>
    );
  }
  // LOT 18 : « Console mise à jour » / nouvelle version en attente.
  return <div className="app">{screen}<UpdateNotice /></div>;
}
