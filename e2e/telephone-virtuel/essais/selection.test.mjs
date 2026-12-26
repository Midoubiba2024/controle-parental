// Essais du choix des scénarios (parcours complet ou partiel), sans émulateur :
//   node --test e2e/telephone-virtuel/essais/selection.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { choisirEtapes, horsDemande } from "../lib/selection.mjs";
import { PARCOURS, PREALABLES } from "../parcours.mjs";

const noms = (etapes) => etapes.map((e) => (e.phase ? `${e.scenario.id}:${e.phase}` : e.scenario.id));
const choisir = (demande) => choisirEtapes(PARCOURS, PREALABLES, demande);

test("sans demande : tout le parcours, dans son ordre", () => {
  const c = choisir("");
  assert.equal(c.etapes.length, PARCOURS.length);
  assert.equal(c.partiel, null);
  assert.deepEqual(c.inconnus, []);
});

test("« lea,S10 » : l'installation, l'appairage et l'accord de Léa, puis S10 et S09, qui lui donne la position", () => {
  const c = choisir("lea,S10");
  assert.deepEqual(noms(c.etapes), ["S00", "S01", "S25:accord", "S09", "S10"]);
  assert.equal(c.partiel, "lea,S10");
});

test("« hugo,S20 » : jusqu'au téléphone de Hugo, dans l'ordre du parcours même si la demande est en désordre", () => {
  assert.deepEqual(noms(choisir("S20, hugo").etapes), ["S00", "S01", "S25:accord", "S02", "S15", "S25:droits", "S20"]);
});

test("un scénario en plusieurs temps : en entier, ou un seul temps, avec ou sans accent", () => {
  assert.equal(noms(choisir("S25").etapes).length, 3);
  assert.deepEqual(noms(choisir("s11:preado").etapes), ["S11:préado"]);
  assert.deepEqual(noms(choisir("S11:jeune enfant").etapes), ["S11:jeune enfant"]);
});

test("un nom inconnu est signalé, jamais ignoré", () => {
  assert.deepEqual(choisir("lea,S99").inconnus, ["s99"]);
  assert.ok(choisir("").possibles.includes("hugo"));
});

test("chaque préalable existe dans le parcours", () => {
  for (const nom of Object.keys(PREALABLES)) assert.deepEqual(choisir(nom).inconnus, [], nom);
});

test("temps non demandé : écarté du verdict ; scénario interrompu ou jamais joué : toujours rapporté", () => {
  const c = choisir("lea,S10");
  const r = (id, scenario, statut) => ({ id, scenario, statut });
  const resultats = [r("S25.1", "S25", "reussi"), r("S25.5", "S25", "non_execute"), r("S10.1", "S10", "non_execute")];
  const joues = new Set(["S00", "S01", "S25", "S10"]);
  assert.deepEqual(horsDemande(resultats, c, joues, new Map()).map((x) => x.id), ["S25.5"]);
  assert.deepEqual(horsDemande(resultats, c, joues, new Map([["S25", new Error("panne")]])), []);
  assert.deepEqual(horsDemande(resultats, c, new Set(["S00"]), new Map()), []);
  assert.deepEqual(horsDemande([r("S25.5", "S25", "non_execute")], choisir(""), joues, new Map()), []);
});
