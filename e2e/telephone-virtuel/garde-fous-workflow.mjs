#!/usr/bin/env node
// LOT 13c — Le workflow du téléphone virtuel ne doit utiliser AUCUN secret ni aucune clé de
// service, et ne jamais tourner en « pull_request_target » (code d'une PR externe avec les
// droits du dépôt). Les motifs vivent ici, hors du fichier contrôlé.
//   node garde-fous-workflow.mjs [.github/workflows/telephone-virtuel.yml]
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ici = dirname(fileURLToPath(import.meta.url));
const fichier = resolve(process.argv[2] || resolve(ici, "../../.github/workflows/telephone-virtuel.yml"));
const INTERDITS = [
  { motif: /\$\{\{\s*secrets\./, raison: "lecture d'un secret du dépôt" },
  { motif: /service[_-]?role/i, raison: "clé de service Supabase (contourne la RLS)" },
  { motif: /^\s*pull_request_target\s*:/, raison: "déclencheur pull_request_target" },
];
let ecarts = 0;
readFileSync(fichier, "utf8").split("\n").forEach((ligne, i) => {
  const code = ligne.replace(/(^|\s)#.*$/, "");   // les commentaires ne comptent pas
  for (const { motif, raison } of INTERDITS) {
    if (motif.test(code)) { ecarts += 1; console.log(`::error file=${fichier},line=${i + 1},title=Workflow du téléphone virtuel::${raison}`); }
  }
});
console.log(ecarts ? `${ecarts} écart(s).` : "Aucun secret, aucune clé de service, pas de pull_request_target.");
process.exit(ecarts ? 1 : 0);
