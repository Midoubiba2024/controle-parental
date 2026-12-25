#!/usr/bin/env node
// Verdict de la CI à partir de resultats.json : ROUGE si une vérification du SOCLE a
// échoué (ou n'a pas pu tourner). Les défauts connus (defauts-connus.json) sont rappelés
// sans bloquer ; un défaut connu qui se met à réussir est signalé pour être retiré de la liste.
import { readFileSync, existsSync } from "node:fs";

const fichier = process.argv[2];
if (!fichier || !existsSync(fichier)) {
  console.log(`::error title=Téléphone virtuel::Aucun résultat (${fichier}) : l'essai n'a pas tourné jusqu'au bout.`);
  process.exit(1);
}
const { verdict, resultats, contexte } = JSON.parse(readFileSync(fichier, "utf8"));
for (const r of resultats) {
  if (r.statutFinal === "defaut_connu") console.log(`::warning title=Défaut connu ${r.id} (LOT ${r.lot})::${r.fonction} — ${r.detail}`);
  if (r.statutFinal === "corrige") console.log(`::notice title=${r.id} désormais corrigé::Retirer ${r.id} de e2e/telephone-virtuel/defauts-connus.json (LOT ${r.lot}).`);
  if (r.groupe === "socle" && (r.statutFinal === "echoue" || r.statutFinal === "non_execute")) {
    console.log(`::error title=Socle ${r.id} (${contexte.android})::${r.fonction} — ${r.detail}`);
  }
}
if (contexte.partiel) console.log(`::notice title=Essai partiel::Seulement ${contexte.partiel} : ce résultat ne remplace pas le parcours complet.`);
if (!resultats.length) { console.log("::error title=Téléphone virtuel::Aucune vérification exécutée."); process.exit(1); }
console.log(verdict.vert ? `Socle vert (${verdict.reussis}/${verdict.total}).` : `Socle ROUGE : ${verdict.bloquants.join(", ")}`);
process.exit(verdict.vert ? 0 : 1);
