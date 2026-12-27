// Les scénarios retrouvent un texte de la console par le NOM de sa clé (lib/textes.mjs) : ce nom doit
// donc désigner un seul texte du catalogue. Vu le 27 décembre 2026 : une seconde clé « stop » ajoutée
// à la console a fait échouer S33.6 au bout d'une heure de parcours. Cet essai le dit en une seconde.
//   node --test e2e/telephone-virtuel/essais/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { texteConsole } from "../lib/textes.mjs";

const RACINE = join(dirname(fileURLToPath(import.meta.url)), "..");
// Clé écrite en clair, ou passée à un raccourci du scénario : bouton(carte, "stop").
const MOTIFS = [/texteConsole\(\s*"([^"]+)"/g, /\bbouton\(\s*\w+\s*,\s*"([^"]+)"/g];

function clesLues() {
  const cles = new Map();
  for (const dossier of ["scenarios", "lib"]) {
    for (const fichier of readdirSync(join(RACINE, dossier)).filter((n) => n.endsWith(".mjs"))) {
      const source = readFileSync(join(RACINE, dossier, fichier), "utf8");
      for (const motif of MOTIFS) for (const m of source.matchAll(motif)) cles.set(m[1], `${dossier}/${fichier}`);
    }
  }
  return cles;
}

test("chaque texte de la console lu par un scénario désigne une seule clé du catalogue", () => {
  const cles = clesLues();
  assert.ok(cles.size >= 5, `trop peu de clés trouvées (${cles.size}) : le motif de recherche ne lit plus les scénarios`);
  assert.ok(cles.has("stop"), "la clé « stop » de S33 n'est plus trouvée : le motif de recherche est à revoir");
  for (const [cle, fichier] of cles) {
    assert.doesNotThrow(() => texteConsole(cle), `clé « ${cle} » (${fichier})`);
  }
});
