import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import { Login } from "./components/Login";
import { Dashboard } from "./components/Dashboard";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { useI18n } from "./i18n";
import { useAccountAppearanceSync } from "./lib/appearanceSync";
import { UpdateNotice } from "./components/UpdateNotice";

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const { t } = useI18n();

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  // Palette et mode : la valeur du compte prime à la connexion (entre appareils).
  useAccountAppearanceSync(session, ready);

  if (!ready) return <div className="center muted">{t("app.loading")}</div>;

  return (
    <div className="app">
      {session ? <ErrorBoundary><Dashboard session={session} /></ErrorBoundary> : <Login />}
      {/* LOT 18 : « Console mise à jour » / nouvelle version en attente. */}
      <UpdateNotice />
    </div>
  );
}
