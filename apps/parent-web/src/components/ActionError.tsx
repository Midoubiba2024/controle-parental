/** LOT 34 — Échec d'une action, affiché à côté du contrôle touché jusqu'au prochain essai. */
export function ActionError({ text }: { text: string | null }) {
  return text ? <p className="msg error action-error" role="alert">{text}</p> : null;
}
