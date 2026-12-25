/* Message éphémère de la console (zone « dashboard-flash », fixe sous le bandeau du haut), émis
   depuis n'importe quelle vue. LOT 25 : le résultat d'un effacement doit rester visible même
   quand la liste effacée disparaît de la page (plus aucune ligne → carte retirée). */
export const FLASH_EVENT = "cp:flash";

/** `ok` : une réussite, qui s'efface seule. `info` et `error` restent jusqu'à « Fermer ». */
export type FlashTone = "ok" | "info" | "error";
export interface Flash { tone: FlashTone; text: string }

/** Annonce une RÉUSSITE. L'erreur d'une action, elle, s'affiche à côté du contrôle touché. */
export function showFlash(message: string): void {
  window.dispatchEvent(new CustomEvent<string>(FLASH_EVENT, { detail: message }));
}
