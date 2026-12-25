#!/usr/bin/env node
/* =============================================================================
   LOT 34 — Essais de src/lib/pageLogic.ts : écritures en série, relectures
   périmées, réglages affichés avant leur relecture, identifiant d'une nouvelle
   ligne, pages du journal, fenêtre des messages, jour choisi, SOS qui ne recule
   pas. Lancé par npm run test:logic.
   ============================================================================= */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "logic-pages-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

/** Transpile un module .ts PUR (imports de types seulement) et l'importe (comme test-logic.mjs). */
async function load(rel) {
  const src = readFileSync(join(root, rel), "utf8");
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  if (/^\s*import\s(?!type)/m.test(out)) throw new Error(`${rel} n'est pas pur (import à l'exécution)`);
  const file = join(work, rel.replace(/[\\/]/g, "_").replace(/\.tsx?$/, ".mjs"));
  writeFileSync(file, out);
  return import(pathToFileURL(file).href);
}

const L = await load("src/lib/pageLogic.ts");
/** Réponse du serveur, donnée quand l'essai le décide. */
function reponse() {
  let donner, refuser;
  const promesse = new Promise((ok, non) => { donner = ok; refuser = non; });
  return { promesse, donner, refuser };
}
const tour = () => new Promise((r) => setTimeout(r, 0));

test("écritures : une à la fois, dans l'ordre des gestes", async () => {
  const file = L.oneByOne();
  const [a, b] = [reponse(), reponse()];
  const parties = [];
  const pa = file(() => { parties.push("a"); return a.promesse; });
  const pb = file(() => { parties.push("b"); return b.promesse; });
  await tour();
  assert.deepEqual(parties, ["a"], "la seconde attend la première");
  a.donner(1);
  assert.equal(await pa, 1);
  await tour();
  assert.deepEqual(parties, ["a", "b"]);
  b.donner(2);
  assert.equal(await pb, 2);
});

test("écritures : un échec n'arrête pas la suivante", async () => {
  const file = L.oneByOne();
  const perdue = file(() => Promise.reject(new Error("réseau")));
  const suivante = file(async () => "écrite");
  await assert.rejects(perdue, /réseau/);
  assert.equal(await suivante, "écrite");
});

test("délai maximal : la réponse si elle arrive à temps, sinon la valeur prévue", async () => {
  assert.equal(await L.atMost(Promise.resolve("réponse"), 1_000, "tard"), "réponse");
  assert.equal(await L.atMost(new Promise(() => {}), 10, "tard"), "tard");
  await assert.rejects(L.atMost(Promise.reject(new Error("refus")), 1_000, "tard"), /refus/);
});

test("identifiant d'une nouvelle ligne : un UUID au hasard (version 4)", () => {
  const ids = Array.from({ length: 200 }, L.newId);
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(new Set(ids).size, ids.length);
});

test("lectures : seule la dernière commencée est affichée", async () => {
  const lectures = L.latestReads();
  const [ancienne, recente] = [reponse(), reponse()];
  const affichees = [];
  const p1 = lectures.run(() => ancienne.promesse, (v, n) => { affichees.push([v, n]); return true; });
  const p2 = lectures.run(() => recente.promesse, (v, n) => { affichees.push([v, n]); return true; });
  assert.equal(lectures.started, 2);
  ancienne.donner("avant le geste");
  await tour();
  assert.deepEqual(affichees, [], "la réponse périmée est ignorée");
  recente.donner("après le geste");
  assert.deepEqual(await Promise.all([p1, p2]), [true, true], "la lecture dépassée attend la plus récente");
  assert.deepEqual(affichees, [["après le geste", 2]]);
});

test("lectures : la réponse périmée qui arrive en dernier est ignorée aussi", async () => {
  const lectures = L.latestReads();
  const [ancienne, recente] = [reponse(), reponse()];
  let affiche = null;
  const p1 = lectures.run(() => ancienne.promesse, (v) => { affiche = v; return true; });
  const p2 = lectures.run(() => recente.promesse, (v) => { affiche = v; return false; });
  recente.donner("nouvelle");
  assert.equal(await p2, false, "réponse en erreur : la page n'est pas à jour");
  ancienne.donner("ancienne");
  assert.equal(await p1, false);
  assert.equal(affiche, "nouvelle");
});

const DEFAUTS = { analyse: false, mutuelle: true };

test("réglages : un choix s'affiche tout de suite, une lecture partie avant ne le défait pas", () => {
  const choix = L.chosenColumns();
  const lu = { analyse: true, mutuelle: true };
  assert.equal(choix.over(lu, DEFAUTS), lu, "rien de touché : la lecture telle quelle");
  assert.equal(choix.over(null, DEFAUTS), null, "sans ligne ni choix : toujours pas de ligne");
  const n = choix.choose({ analyse: false });
  assert.deepEqual(choix.over(lu, DEFAUTS), { analyse: false, mutuelle: true });
  assert.deepEqual(choix.over(null, DEFAUTS), { analyse: false, mutuelle: true }, "sans ligne : les valeurs par défaut");
  choix.saved({ analyse: false }, n, 3);          // enregistré alors que 3 lectures étaient parties
  choix.read(3);
  assert.deepEqual(choix.over(lu, DEFAUTS), { analyse: false, mutuelle: true }, "lecture partie avant l'enregistrement");
  choix.read(4);
  assert.equal(choix.over(lu, DEFAUTS), lu, "lecture partie après : le serveur fait foi (l'autre parent a pu changer)");
});

test("réglages : refus → valeur du serveur, sauf si un choix plus récent l'a remplacé", () => {
  const choix = L.chosenColumns();
  const lu = { analyse: true, mutuelle: true };
  const a = choix.choose({ analyse: false });
  const b = choix.choose({ analyse: true });
  assert.equal(choix.refused({ analyse: false }, a), false, "remplacé : rien à signaler");
  assert.deepEqual(choix.over({ ...lu, analyse: false }, DEFAUTS), { analyse: true, mutuelle: true }, "le dernier choix reste affiché");
  assert.equal(choix.refused({ analyse: true }, b), true);
  assert.equal(choix.over(lu, DEFAUTS), lu);
});

test("réglages : un refus revient au dernier choix ENREGISTRÉ, pas à la vieille lecture", () => {
  const choix = L.chosenColumns();
  const lu = { jours: 30 };
  const a = choix.choose({ jours: 45 });
  const b = choix.choose({ jours: 60 });
  choix.saved({ jours: 45 }, a, 1);
  assert.deepEqual(choix.over(lu, lu), { jours: 60 }, "l'enregistrement du premier ne défait pas le second");
  assert.equal(choix.refused({ jours: 60 }, b), true);
  assert.deepEqual(choix.over(lu, lu), { jours: 45 });
});

test("réglages : chaque colonne suit sa propre vie", () => {
  const choix = L.chosenColumns();
  const lu = { analyse: true, mutuelle: true };
  const a = choix.choose({ analyse: false });
  choix.choose({ mutuelle: false });
  choix.saved({ analyse: false }, a, 1);
  choix.read(2);
  assert.deepEqual(choix.over({ ...lu, analyse: false }, DEFAUTS), { analyse: false, mutuelle: false }, "le second choix attend encore");
});

/** Journal fictif de `n` lignes, servi par pages de 5. */
function journal(n) {
  const lignes = Array.from({ length: n }, (_, i) => i);
  const lues = [];
  return {
    lues,
    readPage: async (apres) => {
      lues.push(apres);
      const page = lignes.slice(apres === null ? 0 : apres + 1).slice(0, 5);
      return { page, more: page.length === 5, error: null };
    },
    merge: (a, b) => [...a, ...b],
  };
}

test("journal : relit autant de lignes qu'il y en avait, page par page", async () => {
  const j = journal(23);
  const lu = await L.readPages({ rows: [], target: () => 10, readPage: j.readPage, merge: j.merge, current: () => true });
  assert.deepEqual([lu.rows.length, lu.more, lu.error], [10, true, null]);
  assert.deepEqual(j.lues, [null, 4], "la deuxième page repart de la dernière ligne lue");
  const suite = await L.readPages({ rows: lu.rows, target: () => 11, readPage: j.readPage, merge: j.merge, current: () => true });
  assert.equal(suite.rows.length, 15, "« charger plus » : une page de plus");
});

test("journal : s'arrête quand il n'y a plus de ligne, garde les pages lues avant une erreur", async () => {
  const j = journal(7);
  const lu = await L.readPages({ rows: [], target: () => 100, readPage: j.readPage, merge: j.merge, current: () => true });
  assert.deepEqual([lu.rows.length, lu.more], [7, false]);
  let page = 0;
  const coupe = await L.readPages({ rows: [], target: () => 100, merge: j.merge, current: () => true,
    readPage: async () => (++page === 1 ? { page: [0, 1, 2, 3, 4], more: true, error: null } : { page: [], more: true, error: "réseau" }) });
  assert.deepEqual([coupe.rows.length, coupe.more, coupe.error], [5, true, "réseau"]);
});

test("journal : « charger plus » pendant une relecture l'allonge ; une autre lecture l'arrête", async () => {
  const j = journal(23);
  let cible = 5;
  const lu = await L.readPages({ rows: [], target: () => cible, merge: j.merge, current: () => true,
    readPage: async (apres) => { if (apres === null) cible = 10; return j.readPage(apres); } });
  assert.equal(lu.rows.length, 10);
  assert.equal(await L.readPages({ rows: [], target: () => 5, readPage: j.readPage, merge: j.merge, current: () => false }), null);
});

test("messages : les 300 plus récents, du plus ancien au plus récent, quel que soit l'ordre reçu", () => {
  const m = (i) => ({ id: `m-${String(i).padStart(4, "0")}`, created_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() });
  const recus = Array.from({ length: 320 }, (_, i) => m(i)).reverse();
  const gardes = L.latestMessages(recus, 300);
  assert.deepEqual([gardes.length, gardes[0].id, gardes[299].id], [300, "m-0020", "m-0319"]);
  assert.equal(recus[0].id, "m-0319", "la liste reçue n'est pas modifiée");
  const memeHeure = ["b", "a"].map((id) => ({ id, created_at: "2026-01-01T00:00:00Z" }));
  assert.deepEqual(L.latestMessages(memeHeure).map((x) => x.id), ["a", "b"], "même heure : ordre toujours identique");
});

test("liste relue : ordre figé, sauf si la recherche ou la période change", () => {
  const ordre = L.steadyOrder();
  const ranger = (voulu, tri) => ordre(voulu, [...tri], (x) => x).join("");
  assert.equal(ranger("7", "ABC"), "ABC", "premier affichage : l'ordre du tri");
  assert.equal(ranger("7", "CBA"), "ABC", "relevé suivant : rien ne bouge");
  assert.equal(ranger("7", "ECBA"), "ABCE", "ligne nouvelle : à la fin");
  assert.equal(ranger("7", "FECA"), "ACEF", "ligne partie : les autres gardent leur ordre");
  assert.equal(ranger("7", "FECBA"), "ABCEF", "ligne revenue : à sa place");
  assert.equal(ranger("30", "FECBA"), "FECBA", "période changée : de nouveau l'ordre du tri");
  assert.equal(ranger("7", "CAB"), "CAB", "retour à une période déjà vue : tri du moment");
  assert.equal(ranger("7", ""), "", "liste vide");
});

test("jour choisi : gardé tant qu'il existe, sinon « Récent »", () => {
  const jours = ["2026-01-02", "2026-01-01"];
  assert.equal(L.dayStillThere("2026-01-01", jours), "2026-01-01");
  assert.equal(L.dayStillThere("2025-12-31", jours), null);
  assert.equal(L.dayStillThere("2026-01-01", []), null);
  assert.equal(L.dayStillThere(null, jours), null);
});

test("SOS : une réponse partie avant ne fait jamais revenir en arrière", () => {
  const sos = (id, status, h) => ({ id, status, started_at: `2026-01-01T${h}:00:00Z` });
  const connus = [sos("b", "acked", "11"), sos("a", "resolved", "10")];
  const apres = L.mergeSos(connus, [sos("b", "active", "11"), sos("a", "acked", "10"), sos("c", "active", "12")]);
  assert.deepEqual(apres.map((s) => [s.id, s.status]), [["c", "active"], ["b", "acked"], ["a", "resolved"]]);
  const lu = { ...sos("b", "acked", "11"), ack_shown_at: "2026-01-01T11:05:00Z" };
  assert.equal(L.mergeSos(connus, [lu]).find((s) => s.id === "b").ack_shown_at, "2026-01-01T11:05:00Z", "même état : la lecture la plus récente");
  assert.equal(L.mergeSos(connus, [sos("b", "resolved", "11")]).find((s) => s.id === "b").status, "resolved");
});
