// Lien d'invitation d'un adulte (demande du parent du 25/12/2026 : « aucun adulte n'a reçu
// l'invitation »). Le parent envoie ce lien lui-même ; depuis la migration 0110, le serveur
// peut aussi l'envoyer par e-mail (même lien, fabriqué par la fonction invite-mail).
// Code et adresse sont dans le FRAGMENT (#invitation=…), que le navigateur n'envoie à aucun
// serveur. À l'ouverture, ils sont retirés de l'adresse et gardés sur l'appareil le temps de
// créer le compte et de confirmer l'e-mail (24 h, durée de l'invitation), puis effacés.
import { parseInviteLink, type InviteLink } from "./accountLogic";

const KEY = "cp.invitation";
const DAY_MS = 86_400_000;

(() => {
  if (typeof window === "undefined") return;
  const link = parseInviteLink(window.location.hash);
  if (!link) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...link, until: Date.now() + DAY_MS }));
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  } catch { /* stockage refusé : le lien reste dans l'adresse, le code se saisit à la main */ }
})();

/** Invitation ouverte sur cet appareil et pas encore utilisée. */
export function pendingInvite(): InviteLink | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as (InviteLink & { until: number }) | null;
    if (!v) return null;
    if (!(v.until > Date.now())) { localStorage.removeItem(KEY); return null; }
    return { code: String(v.code), email: String(v.email) };
  } catch { return null; }
}
export function clearPendingInvite(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
