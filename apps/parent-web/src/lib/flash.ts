/* Message éphémère en haut de la console (bandeau « dashboard-flash »), émis depuis
   n'importe quelle vue. LOT 25 : le résultat d'un effacement doit rester visible même
   quand la liste effacée disparaît de la page (plus aucune ligne → carte retirée). */
export const FLASH_EVENT = "cp:flash";

export function showFlash(message: string): void {
  window.dispatchEvent(new CustomEvent<string>(FLASH_EVENT, { detail: message }));
}
