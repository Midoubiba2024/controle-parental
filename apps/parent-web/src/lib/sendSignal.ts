// Observation n° 2 du 27/12/2026 — « quelque chose part vers le téléphone ».
//
// Appelé par tout ce qui envoie une commande (« Actualiser », pause, verrouillage, sonnerie,
// message, « Où es-tu ? », « À table ! »…), AU MOMENT de l'envoi. Le battement de l'application
// parent (lib/watchBeat.ts) l'écoute : il part tout de suite et demande la relève rapide, pour
// que le téléphone de l'enfant affiché prenne la commande, puis les suivantes, le plus tôt
// possible. Rien ne passe par ici : ni contenu, ni destinataire.
// Module PUR (aucune dépendance) : testé par scripts/test-logic-direct.mjs.

const listeners = new Set<() => void>();

/** À appeler juste avant d'écrire l'envoi. Sans écouteur (page sans battement), ne fait rien. */
export function noteSend(): void {
  for (const listener of [...listeners]) listener();
}

/** Écoute les envois ; rend la fonction qui arrête l'écoute. */
export function onSend(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
