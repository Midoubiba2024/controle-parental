#!/usr/bin/env node
/* =============================================================================
   LOT 29 — Page « Règles d'accès » : décisions PURES des champs enregistrés à la
   sortie et messages des cartes (src/lib/settingsForm.ts). Lancé avec les autres
   essais de logique : npm run test:logic. Compatible Node 20.
   ============================================================================= */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "logic-regles-"));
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

const F = await load("src/lib/settingsForm.ts");

const JOUR = { type: "number", empty: "clear" };
const QUOTA = { type: "number", empty: "restore" };
const GRACE = { type: "number", empty: "restore", max: 15 };
const DATE = { type: "date", empty: "clear" };

/* ------------------------------- Champs ---------------------------------- */

test("sortie de champ sans changement : rien à enregistrer", () => {
  assert.deepEqual(F.decideField("30", false, "30", JOUR), { kind: "keep" });
  assert.deepEqual(F.decideField("", false, "", JOUR), { kind: "keep" });
  assert.deepEqual(F.decideField("", false, "", QUOTA), { kind: "keep" });
  assert.deepEqual(F.decideField("2026-07-01", false, "2026-07-01", DATE), { kind: "keep" });
});

test("valeur changée : le texte enregistré est celui que le serveur gardera", () => {
  assert.deepEqual(F.decideField("45", false, "30", JOUR), { kind: "save", text: "45" });
  assert.deepEqual(F.decideField(" 045 ", false, "30", JOUR), { kind: "save", text: "45" });
  assert.deepEqual(F.decideField("12.9", false, "30", JOUR), { kind: "save", text: "12" });
  assert.deepEqual(F.decideField("-5", false, "30", JOUR), { kind: "save", text: "0" });
  assert.deepEqual(F.decideField("1e2", false, "30", JOUR), { kind: "save", text: "100" });
  assert.deepEqual(F.decideField("99", false, "1", GRACE), { kind: "save", text: "15" });
  assert.deepEqual(F.decideField("2026-07-14", false, "2026-07-01", DATE), { kind: "save", text: "2026-07-14" });
});

test("écriture différente de la même valeur : remise au propre, sans enregistrement", () => {
  assert.deepEqual(F.decideField("030", false, "30", JOUR), { kind: "restore" });
  assert.deepEqual(F.decideField("20", false, "15", GRACE), { kind: "restore" }, "borné à 15, déjà enregistré");
});

test("champ vidé : la limite d'un jour ou une date s'efface, un quota ou un délai revient", () => {
  assert.deepEqual(F.decideField("", false, "60", JOUR), { kind: "save", text: "" });
  assert.deepEqual(F.decideField("", false, "2026-07-01", DATE), { kind: "save", text: "" });
  assert.deepEqual(F.decideField("", false, "30", QUOTA), { kind: "restore" }, "jamais 0 minute par accident");
  assert.deepEqual(F.decideField("  ", false, "5", GRACE), { kind: "restore" });
});

test("saisie illisible : la valeur enregistrée revient, jamais une suppression", () => {
  // Un champ « nombre » illisible rend un texte VIDE : sans ce drapeau, « 3- » effacerait la limite.
  assert.deepEqual(F.decideField("", true, "60", JOUR), { kind: "restore" });
  assert.deepEqual(F.decideField("abc", false, "60", JOUR), { kind: "restore" });
  assert.deepEqual(F.decideField("0002-07-01", false, "2026-07-01", DATE), { kind: "restore" }, "année à peine commencée");
  assert.deepEqual(F.decideField("20267-07-01", false, "", DATE), { kind: "restore" });
});

test("enregistrement signalé à la garde de saisie : événement qui remonte, au nom convenu (contrat C8)", () => {
  const seen = [];
  F.settleInput({ dispatchEvent: (e) => { seen.push([e.type, e.bubbles]); return true; } });
  F.settleInput(null);
  assert.deepEqual(seen, [["cp:saisie-enregistree", true]]);
});

/* -------------------------- Messages des cartes -------------------------- */

/** Rejoue des gestes sur la liste des messages, avec un seul compteur (comme useCardNotes). */
function carte() {
  let clock = 0, notes = [];
  return {
    begin: (spot, control, field = false) => ({ spot, control, field, start: ++clock }),
    written: (g, error, resets = false) => { notes = F.afterWrite(notes, g, error, ++clock, resets); },
    read: (g, error) => { notes = F.afterRead(notes, g, error, ++clock); },
    forget: (control) => { notes = F.forgetField(notes, control); },
    at: (spot) => F.notesAt(notes, spot),
    failed: (control) => F.hasFailed(notes, control),
  };
}

test("échec : le message reste à l'endroit touché, jusqu'à la réussite", () => {
  const c = carte();
  const g1 = c.begin("guards:install", "nouvelles-applis");
  c.written(g1, "Connexion impossible.");
  c.read(g1, null);
  assert.deepEqual(c.at("guards:install"), ["Connexion impossible."]);
  assert.deepEqual(c.at("guards:dates"), [], "pas dans un autre endroit de la carte");
  const g2 = c.begin("guards:install", "nouvelles-applis");
  assert.deepEqual(c.at("guards:install"), ["Connexion impossible."], "encore là pendant le nouvel essai (rien ne bouge sous le doigt)");
  c.written(g2, null);
  assert.deepEqual(c.at("guards:install"), []);
});

test("geste suivant dans la même carte : l'ancien message s'en va ; dans une autre carte : il reste", () => {
  const c = carte();
  c.written(c.begin("app:jeu", "liste-jeu"), "Refusé.");
  c.written(c.begin("time:grace", "grace"), null);
  assert.deepEqual(c.at("app:jeu"), ["Refusé."]);
  c.written(c.begin("app:video", "liste-video"), null);
  assert.deepEqual(c.at("app:jeu"), []);
});

test("un geste commencé AVANT l'échec ne fait pas disparaître un message que personne n'a lu", () => {
  const c = carte();
  const lent = c.begin("time:grace", "grace");
  c.written(c.begin("time:preset", "ado"), "Refusé.");
  c.written(lent, null);
  assert.deepEqual(c.at("time:preset"), ["Refusé."]);
});

test("saisie refusée : son message reste tant que le champ montre une valeur que le serveur n'a pas", () => {
  const c = carte();
  c.written(c.begin("time:weekday", "limite-jour-1", true), "Connexion impossible.");
  c.written(c.begin("time:weekday", "limite-jour-2", true), null);
  assert.deepEqual(c.at("time:weekday"), ["Connexion impossible."], "« Mar » enregistré ne dit rien de « Lun »");
  assert.ok(c.failed("limite-jour-1"));
  assert.ok(!c.failed("limite-jour-2"));
  c.forget("limite-jour-1");                       // valeur enregistrée remise dans le champ
  assert.deepEqual(c.at("time:weekday"), []);
  c.written(c.begin("time:weekday", "limite-jour-1", true), "Refusé.");
  c.written(c.begin("time:preset", "ado"), null, true);   // préréglage : tous les champs suivent le serveur
  assert.deepEqual(c.at("time:weekday"), []);
});

test("deux champs refusés pour la même raison : la phrase n'est écrite qu'une fois", () => {
  const c = carte();
  c.written(c.begin("time:weekday", "limite-jour-1", true), "Connexion impossible.");
  c.written(c.begin("time:weekday", "limite-jour-2", true), "Connexion impossible.");
  assert.deepEqual(c.at("time:weekday"), ["Connexion impossible."]);
});

test("enregistré mais page pas relue : dit à l'endroit touché, effacé dès qu'une relecture réussit", () => {
  const c = carte();
  const g1 = c.begin("guards:lock", "verrou");
  c.written(g1, null);
  c.read(g1, "Enregistré, mais page non relue.");
  assert.deepEqual(c.at("guards:lock"), ["Enregistré, mais page non relue."]);
  assert.ok(!c.failed("verrou"), "ce n'est pas un échec d'enregistrement");
  const g2 = c.begin("time:grace", "grace");       // une autre carte
  c.written(g2, null);
  assert.deepEqual(c.at("guards:lock"), ["Enregistré, mais page non relue."]);
  c.read(g2, null);
  assert.deepEqual(c.at("guards:lock"), []);
});

test("échec d'écriture ET de relecture : seule l'écriture ratée est dite", () => {
  const c = carte();
  const g = c.begin("guards:lock", "verrou");
  c.written(g, "Connexion impossible.");
  c.read(g, "Enregistré, mais page non relue.");
  assert.deepEqual(c.at("guards:lock"), ["Connexion impossible."]);
});
