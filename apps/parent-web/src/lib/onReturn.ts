import { useEffect, useRef } from "react";

/**
 * Appelle `run` quand la page revient au premier plan : onglet ou application rouverts,
 * téléphone sorti de veille, page restaurée du cache du navigateur (iPhone).
 */
export function useOnReturn(run: () => void): void {
  const latest = useRef(run);
  useEffect(() => { latest.current = run; });
  useEffect(() => {
    const wake = () => { if (document.visibilityState === "visible") latest.current(); };
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) wake(); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);
}
