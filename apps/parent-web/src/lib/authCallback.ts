// LOT 15 — Ce que l'adresse contenait AU CHARGEMENT de la page (retour d'un lien
// reçu par e-mail). Évalué à l'import, avant que le client Supabase ne consomme
// puis efface le fragment : ce module doit être importé AVANT lib/supabase.
import { parseAuthCallback, type AuthCallback } from "./accountLogic";

export const INITIAL_AUTH_CALLBACK: AuthCallback =
  typeof window === "undefined" ? { kind: "none" } : parseAuthCallback(window.location.hash, window.location.search);

const FLAG = "cp.recovery";

/** Une réinitialisation de mot de passe est-elle en cours dans cet onglet ? */
export function recoveryPending(): boolean {
  if (INITIAL_AUTH_CALLBACK.kind === "recovery") return true;
  try { return sessionStorage.getItem(FLAG) === "1"; } catch { return false; }
}
export function setRecoveryPending(on: boolean): void {
  try { if (on) sessionStorage.setItem(FLAG, "1"); else sessionStorage.removeItem(FLAG); } catch { /* ignore */ }
}

/** Retire de l'adresse le fragment d'erreur laissé par un lien expiré. */
export function clearAuthCallbackFromUrl(): void {
  try { window.history.replaceState(null, "", window.location.pathname); } catch { /* ignore */ }
}
