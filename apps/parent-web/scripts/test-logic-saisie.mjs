#!/usr/bin/env node
/* =============================================================================
   LOT 35 — Tests de la logique PURE qui protège la saisie et le choix de l'enfant
   quand la console se met à jour toute seule (npm run test:logic) :
     * src/lib/inputDrafts.ts : quels champs comptent comme une saisie en cours, quels
       textes sont gardés en brouillon, et sous quel nom (page + famille + enfant) ;
     * src/lib/selectionMemory.ts : famille et enfant gardés d'un rechargement à l'autre.
   Le comportement dans un vrai navigateur est essayé par e2e/mise-a-jour.mjs.
   ============================================================================= */
import { readFileSync, writeFileSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "logic-saisie-"));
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

const D = await load("src/lib/inputDrafts.ts");
const S = await load("src/lib/selectionMemory.ts");

const champ = (o) => ({ tag: "INPUT", type: "text", inForm: false, autocomplete: "", inputmode: "", code: false, ...o });
const liste = (inForm) => champ({ tag: "SELECT", type: "", inForm });
const zone = champ({ tag: "TEXTAREA", type: "" });
const FAM = "f0a1b2c3-0000-4000-8000-000000000001";
const LEA = "c0a1b2c3-0000-4000-8000-000000000002";
const HUGO = "c0a1b2c3-0000-4000-8000-000000000012";

test("saisie en cours : une liste ne compte que dans un formulaire", () => {
  assert.equal(D.countsAsInput(liste(false)), false, "choisir un enfant dans l'en-tête ne retient rien");
  assert.equal(D.countsAsInput(liste(true)), true, "une liste d'un formulaire attend son bouton");
});

test("saisie en cours : un texte compte toujours, une case ou un curseur dans un formulaire seulement", () => {
  for (const type of ["text", "email", "tel", "number", "date", "time", "password", "search", ""]) {
    assert.equal(D.countsAsInput(champ({ type })), true, type);
  }
  assert.equal(D.countsAsInput(zone), true);
  for (const type of ["checkbox", "radio", "range", "color"]) {
    assert.equal(D.countsAsInput(champ({ type })), false, `${type} hors formulaire`);
    assert.equal(D.countsAsInput(champ({ type, inForm: true })), true, `${type} dans un formulaire`);
  }
  for (const type of ["submit", "button", "file", "hidden"]) assert.equal(D.countsAsInput(champ({ type, inForm: true })), false, type);
});

test("brouillon : du texte seulement, jamais un mot de passe ni un code", () => {
  assert.equal(D.canDraft(zone), true);
  assert.equal(D.canDraft(champ({ type: "tel" })), true);
  assert.equal(D.canDraft(liste(true)), false, "plus de brouillon pour une liste");
  assert.equal(D.canDraft(champ({ type: "checkbox", inForm: true })), false);
  assert.equal(D.canDraft(champ({ type: "password" })), false);
  assert.equal(D.canDraft(champ({ type: "text", autocomplete: "current-password" })), false, "mot de passe affiché en clair");
  assert.equal(D.canDraft(champ({ type: "text", autocomplete: "new-password" })), false, "clé affichée en clair");
  assert.equal(D.canDraft(champ({ autocomplete: "one-time-code" })), false, "code à 6 chiffres");
  assert.equal(D.canDraft(champ({ code: true })), false, "code de secours ou d'invitation");
  assert.equal(D.canDraft(champ({ inputmode: "numeric" })), false, "code reçu par SMS, identifiant d'opérateur : du texte fait de chiffres");
  assert.equal(D.canDraft(champ({ type: "number", inputmode: "numeric" })), true, "une durée : gardée");
  assert.equal(D.canDraft(champ({ type: "tel", inputmode: "tel" })), true, "un numéro de téléphone : gardé");
  assert.equal(D.canDraft(champ({ autocomplete: "off" })), true, "un nom, une adresse : gardés");
});

/** Champs de saisie écrits dans les vues : attributs en texte, ou code de l'expression. */
function champsDesVues() {
  const dossier = join(root, "src", "components");
  return readdirSync(dossier, { recursive: true }).filter((f) => f.endsWith(".tsx")).flatMap((f) => {
    const source = ts.createSourceFile(f, readFileSync(join(dossier, f), "utf8"), ts.ScriptTarget.ES2020, true, ts.ScriptKind.TSX);
    const champs = [];
    const lire = (n) => {
      if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && ["input", "textarea", "PasswordField"].includes(n.tagName.getText())) {
        const attributs = Object.fromEntries(n.attributes.properties.filter(ts.isJsxAttribute).map((a) =>
          [a.name.getText(), !a.initializer ? "true" : ts.isStringLiteral(a.initializer) ? a.initializer.text : a.initializer.getText().slice(1, -1)]));
        champs.push({ ou: `${f}:${source.getLineAndCharacterOfPosition(n.getStart()).line + 1}`, balise: n.tagName.getText(), attributs });
      }
      ts.forEachChild(n, lire);
    };
    lire(source);
    return champs;
  });
}

test("brouillon : aucun champ secret de la console n'en a un (codes, mots de passe, clés, jetons)", () => {
  // PasswordField : « new-password » quand la vue ne dit rien.
  assert.match(readFileSync(join(root, "src/components/auth/AuthParts.tsx"), "utf8"), /autoComplete = "new-password"/);
  const SECRET = /code|nonce|token|secret|passw|\bpw\b|\bkey\b|recovery|^user$/i;
  const secrets = champsDesVues().filter(({ balise, attributs: a }) => a.autoComplete !== "autoComplete"
    && (balise === "PasswordField" || a.type?.includes("password") || [a.value, a.id, a["data-testid"]].some((v) => SECRET.test(v ?? ""))));
  const gardes = secrets.filter(({ balise, attributs: a }) => D.canDraft(champ({
    // Mot de passe affiché en clair : son type devient « text », l'autocomplete doit suffire.
    type: balise === "PasswordField" || a.type?.includes("?") ? "text" : a.type ?? "text",
    autocomplete: a.autoComplete ?? (balise === "PasswordField" ? "new-password" : ""),
    inputmode: a.inputMode ?? "", code: a.translate === "no",
  })));
  assert.ok(secrets.length >= 15, `champs secrets trouvés : ${secrets.map((c) => c.ou).join(", ")}`);
  assert.deepEqual(gardes.map((c) => c.ou), [], "champs secrets qui seraient gardés en brouillon");
});

test("brouillon : la confirmation d'une suppression ne revient jamais toute remplie", () => {
  assert.equal(D.isConfirmation("Léa", "Léa"), true);
  assert.equal(D.isConfirmation(" Parent@Exemple.fr ", "parent@exemple.fr"), true);
  assert.equal(D.isConfirmation("Lé", "Léa"), false);
  assert.equal(D.isConfirmation("Coucou", "Écrire un message…"), false);
  assert.equal(D.isConfirmation("", ""), false);
  assert.equal(D.isConfirmation("Coucou", null), false);
});

test("brouillon : la page, la famille et l'enfant font partie de son nom", () => {
  const noms = [null, "", "Écrire un message…"];
  const pourLea = D.draftKey(D.draftScope("messages", FAM, LEA), "INPUT", noms);
  const pourHugo = D.draftKey(D.draftScope("messages", FAM, HUGO), "INPUT", noms);
  assert.notEqual(pourLea, pourHugo, "un message écrit pour Léa ne revient jamais chez Hugo");
  assert.ok(pourLea.includes(LEA) && pourLea.includes("Écrire un message…"));
  assert.notEqual(pourLea, D.draftKey(D.draftScope("location", FAM, LEA), "INPUT", noms), "ni sur une autre page");
  for (const page of ["family", "requests", "settings", "alerts"]) {
    assert.equal(D.draftScope(page, FAM, LEA), D.draftScope(page, FAM, null), `${page} : commune à la famille`);
    assert.notEqual(D.draftScope(page, FAM, null), D.draftScope(page, "autre-famille", null));
  }
  assert.equal(D.draftScope("messages", null, null), "", "hors de la console (connexion)");
});

test("brouillon : seulement sous un nom stable, porté par un seul champ", () => {
  assert.equal(D.draftKey("p", "INPUT", [null, "", undefined, "  "]), null);
  assert.equal(D.draftKey("p", "INPUT", ["", ":r1a:", "Nom de domaine"]), "p|INPUT|Nom de domaine", "identifiant fabriqué par React : ignoré");
  assert.equal(D.draftKey("p", "INPUT", ["", "invite-email", "autre"]), "p|INPUT|invite-email");
  assert.deepEqual([...D.uniqueKeys(["a", "jour", "b", "jour", "jour"])], ["a", "b"], "les sept champs d'un même nom : aucun brouillon");
});

test("brouillon : deux heures, vingt textes, lecture tolérante", () => {
  const t0 = 1_700_000_000_000;
  let l = D.withDraft([], "a", "un", t0);
  l = D.withDraft(l, "a", "deux", t0 + 1);
  assert.deepEqual(l, [{ k: "a", v: "deux", at: t0 + 1 }], "le dernier texte remplace le précédent");
  for (let i = 0; i < 30; i++) l = D.withDraft(l, `k${i}`, "x", t0 + 2);
  assert.equal(l.length, 20);
  assert.ok(!l.some((d) => d.k === "a"), "les plus anciens partent d'abord");
  assert.equal(D.withDraft([], "a", "x".repeat(9_000), t0)[0].v.length, 5_000);
  assert.deepEqual(D.withoutDraft([{ k: "a", v: "1", at: t0 }, { k: "b", v: "2", at: t0 }], "a").map((d) => d.k), ["b"]);
  const raw = JSON.stringify([{ k: "a", v: "un", at: t0 }, { k: "b", v: 3, at: t0 }, null, { k: "c", v: "sans date" }]);
  assert.deepEqual(D.parseDrafts(raw, t0 + 60_000).map((d) => d.k), ["a"]);
  assert.deepEqual(D.parseDrafts(raw, t0 + 2 * 60 * 60_000), [], "deux heures plus tard : oublié");
  for (const illisible of [null, "", "{", "{}", "3"]) assert.deepEqual(D.parseDrafts(illisible, t0), []);
});

test("enfant gardé : lecture tolérante", () => {
  assert.deepEqual(S.parseSelection(JSON.stringify({ family: FAM, child: HUGO })), { family: FAM, child: HUGO });
  assert.deepEqual(S.parseSelection(JSON.stringify({ family: FAM })), { family: FAM, child: null });
  for (const illisible of [null, "", "{", "[]", "3", "null", JSON.stringify({ child: HUGO }), JSON.stringify({ family: 3 })]) {
    assert.equal(S.parseSelection(illisible), null, String(illisible));
  }
});

test("enfant gardé : jamais effacé par une liste pas encore lue, jamais repris d'une autre famille", () => {
  const avant = { family: FAM, child: HUGO };
  assert.deepEqual(S.nextSelection(avant, null, null), avant, "au démarrage, rien n'est encore choisi");
  assert.deepEqual(S.nextSelection(avant, FAM, null), avant, "enfants de la même famille pas encore lus");
  assert.deepEqual(S.nextSelection(avant, FAM, LEA), { family: FAM, child: LEA });
  assert.deepEqual(S.nextSelection(avant, "autre", null), { family: "autre", child: null });
  assert.equal(S.nextSelection(null, null, null), null);
});

test("enfant affiché : celui qui est demandé, sinon celui qui était gardé, sinon le premier", () => {
  const enfants = [{ id: LEA }, { id: HUGO }];
  assert.equal(S.pickId(null, null, enfants), LEA);
  assert.equal(S.pickId(null, HUGO, enfants), HUGO, "gardé avant le rechargement");
  assert.equal(S.pickId(LEA, HUGO, enfants), LEA, "désigné par une notification ou un SOS : passe avant la mémoire");
  assert.equal(S.pickId(null, "parti", enfants), LEA, "enfant devenu inaccessible : retour au premier");
  assert.equal(S.pickId("parti", HUGO, enfants), HUGO);
  assert.equal(S.pickId(HUGO, HUGO, []), null, "aucun enfant");
});
