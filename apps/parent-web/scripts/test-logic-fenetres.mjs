#!/usr/bin/env node
/* =============================================================================
   LOT 33 — Logique pure des fenêtres de la console (npm run test:logic).
     * « Ouvertures d'apps » : ce que la fenêtre liste, dans quel ordre, et le
       total, qui est aussi le chiffre de la tuile (src/lib/appLaunches.ts) ;
     * erreur de l'aperçu d'un effacement : « fonction introuvable » a son propre
       message (src/i18n/errors.ts, lu comme un texte : le module n'est pas pur).
   Même chargeur que test-logic.mjs. Données fictives.
   ============================================================================= */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "logic-fenetres-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

/** Transpile un module .ts PUR (imports de types seulement) et l'importe. */
async function load(rel) {
  const src = readFileSync(join(root, rel), "utf8");
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  if (/^\s*import\s(?!type)/m.test(out)) throw new Error(`${rel} n'est pas pur (import à l'exécution)`);
  const file = join(work, rel.replace(/[\\/]/g, "_").replace(/\.tsx?$/, ".mjs"));
  writeFileSync(file, out);
  return import(pathToFileURL(file).href);
}

const { appLaunches } = await load("src/lib/appLaunches.ts");
const fr = (await load("src/i18n/locales/fr.ts")).default;

const app = (label, launches, minutes, packageName = `com.exemple.${label.toLowerCase()}`) =>
  ({ packageName, label, category: null, ms: minutes * 60_000, launches });
const nom = (a) => a.label;
const noms = (apps) => appLaunches(apps, nom).rows.map(nom);

test("ouvertures d'apps : la plus ouverte d'abord, même si une autre a duré plus longtemps", () => {
  assert.deepEqual(noms([app("Films", 2, 300), app("Dessin", 9, 5), app("Puzzle", 5, 40)]), ["Dessin", "Puzzle", "Films"]);
});

test("ouvertures d'apps : à égalité, la plus longue, puis l'ordre alphabétique", () => {
  assert.deepEqual(noms([app("Radio", 4, 10), app("Calcul", 4, 10), app("Films", 4, 25)]), ["Films", "Calcul", "Radio"]);
  assert.deepEqual(noms([app("Zoo", 1, 1), app("Écoute", 1, 1), app("Dessin", 1, 1)]), ["Dessin", "Écoute", "Zoo"], "accents");
  // Deux applis de même nom : l'ordre ne change pas d'un affichage à l'autre.
  const a = app("Jeu", 3, 7, "com.exemple.jeu.a"), b = app("Jeu", 3, 7, "com.exemple.jeu.b");
  for (const liste of [[a, b], [b, a]]) {
    assert.deepEqual(appLaunches(liste, nom).rows.map((x) => x.packageName), ["com.exemple.jeu.a", "com.exemple.jeu.b"]);
  }
});

test("ouvertures d'apps : une appli jamais ouverte n'est pas listée, le total est celui des lignes", () => {
  const r = appLaunches([app("Horloge", 0, 12), app("Dessin", 7, 30), app("Puzzle", 5, 40)], nom);
  assert.deepEqual(r.rows.map(nom), ["Dessin", "Puzzle"]);
  assert.equal(r.total, 12);
  assert.equal(r.total, r.rows.reduce((s, a) => s + a.launches, 0));
});

test("ouvertures d'apps : aucune ouverture, aucune ligne et un total nul", () => {
  assert.deepEqual(appLaunches([], nom), { rows: [], total: 0 });
  assert.deepEqual(appLaunches([app("Horloge", 0, 12)], nom), { rows: [], total: 0 });
});

test("ouvertures d'apps : la liste reçue garde son ordre (elle sert aussi au « Top applications »)", () => {
  const recue = [app("Films", 2, 300), app("Dessin", 9, 5)];
  appLaunches(recue, nom);
  assert.deepEqual(recue.map(nom), ["Films", "Dessin"]);
});

test("aperçu d'un effacement : « fonction introuvable » a un message précis", () => {
  const errors = readFileSync(join(root, "src/i18n/errors.ts"), "utf8");
  // PostgREST (PGRST202) et PostgreSQL (42883) disent la même chose : même message.
  const cle = (code) => errors.match(new RegExp(`(?:\\b|")${code}"?: "errors\\.([A-Za-z0-9]+)"`))?.[1];
  assert.ok(cle("PGRST202"), "PGRST202 n'est pas traduit");
  assert.equal(cle("42883"), cle("PGRST202"));
  const texte = fr.errors[cle("PGRST202")];
  assert.ok(texte, `errors.${cle("PGRST202")} absent du catalogue`);
  assert.notEqual(texte, fr.errors.generic);
  assert.doesNotMatch(texte, /PGRST|42883|fonction|RPC|migration/i, "aucun mot technique à l'écran");
});
