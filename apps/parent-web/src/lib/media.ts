import { useCallback, useSyncExternalStore } from "react";

/** Vrai tant que l'écran répond à la requête CSS (`query`) : suit la taille de la fenêtre et la rotation. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback((changed: () => void) => {
    const mq = window.matchMedia(query);
    mq.addEventListener("change", changed);
    return () => mq.removeEventListener("change", changed);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}
