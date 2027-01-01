// S37.1 compare l'écran au fichier officiel : encore faut-il en lire la bonne ligne.
//   node --test e2e/telephone-virtuel/essais/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ayaOfficielle } from "../scenarios/s37-coran.mjs";

test("aya officielle : la bonne ligne, puis son numéro en chiffres arabes", () => {
  const csv = '"id","sura","aya","uthmani"\n"1","1","1","un"\n"11","1","11","onze"\n"12","11","1","autre"\n';
  assert.equal(ayaOfficielle(1, 1, csv), "un \u0661");
  assert.equal(ayaOfficielle(1, 11, csv), "onze \u0661\u0661");
  assert.throws(() => ayaOfficielle(2, 1, csv), /introuvable/);
});

test("aya officielle : lue dans le fichier livré avec l'appli", () => {
  const csv = readFileSync(new URL("../../../apps/child-android/app/src/main/assets/coran/hafs-texte.csv", import.meta.url), "utf8");
  const [texte, numero] = ayaOfficielle(114, 6).split(/ (?=[^ ]+$)/);
  assert.equal(numero, "\u0666");
  assert.equal(csv.trimEnd().split(/\r?\n/).at(-1), `"6236","114","6","${texte}"`);
});
