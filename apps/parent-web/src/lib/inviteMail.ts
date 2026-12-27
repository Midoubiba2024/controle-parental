// 0110 — E-mail d'invitation automatique : ce que le ticket d'une invitation affiche selon
// ce que répond le serveur. Logique PURE (aucun accès réseau), essayée par
// scripts/test-logic-invitation.mjs. La page Famille doit marcher avec un serveur qui n'a
// pas encore la migration 0110 : tout ce qui est absent ou inconnu ramène aux boutons
// de secours (E-mail, WhatsApp, Copier), comme avant.

/**
 *   checking  le serveur a posté l'e-mail ; on attend que la boîte d'envoi le confirme ;
 *   sent      « E-mail envoyé à … » ;
 *   manual    rien ne part tout seul (serveur plus ancien, envoi pas mis en service) : le
 *             parent envoie l'invitation lui-même ;
 *   missed    l'e-mail automatique n'est pas parti cette fois (plafond, boîte d'envoi muette,
 *             confirmation jamais arrivée) : mêmes boutons, dit calmement.
 */
export type InviteMailView = "checking" | "sent" | "manual" | "missed";

/** Après la création. `mail` : champ ajouté à la réponse par le serveur (0110), absent avant. */
export function mailViewAfterCreate(mail: unknown): InviteMailView {
  const status = mail !== null && typeof mail === "object" ? (mail as { status?: unknown }).status : undefined;
  if (status === "queued") return "checking";
  if (status === "sent") return "sent";
  if (status === "capped" || status === "unavailable" || status === "failed") return "missed";
  return "manual";
}

/** Attente avant chaque question au serveur : 16 s en tout (la base attend la fonction 15 s au plus). */
export const MAIL_POLL_DELAYS_MS: readonly number[] = [1500, 2500, 4000, 4000, 4000];

/**
 * Après une question au serveur (family_invite_mail_status). `status` : sa réponse ; null
 * s'il n'a pas répondu (réseau) ; "absent" si le serveur n'a pas cette fonction.
 * `last` : c'était la dernière question.
 */
export function mailViewAfterStatus(status: string | null, last: boolean): InviteMailView {
  if (status === "sent") return "sent";
  if (status === "queued" || status === null) return last ? "missed" : "checking";
  return "missed";
}

/** « Renvoyer » n'a de sens que si le serveur sait envoyer l'e-mail lui-même. */
export function canResendMail(view: InviteMailView): boolean {
  return view === "sent" || view === "missed";
}
