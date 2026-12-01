// Valeurs à ne JAMAIS laisser dans les artefacts publiés (dépôt public) : codes d'appairage
// générés pendant l'essai. Elles sont notées dans un fichier HORS du dossier publié
// (SECRETS_ESSAI), puis caviardées par caviarder.mjs avant la publication.
import { appendFileSync } from "node:fs";

export function retenir(...valeurs) {
  const fichier = process.env.SECRETS_ESSAI;
  if (!fichier) return;
  for (const v of valeurs) {
    if (typeof v === "string" && v.length >= 6) appendFileSync(fichier, `${v}\n`);
  }
}
