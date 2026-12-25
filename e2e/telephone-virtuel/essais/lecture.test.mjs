// Une lecture de l'écran sans AUCUN élément est une panne du robot, pas un écran vide (S18.2, vu le 25 décembre 2026).
//   node --test e2e/telephone-virtuel/essais/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Telephone } from "../lib/telephone.mjs";

const VIDE = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0" />`;
const BOITE = `<hierarchy rotation="0"><node text="C'est une règle de tes parents" package="com.android.settings" bounds="[0,0][720,200]" /></hierarchy>`;

/** Téléphone dont le robot rend ces lectures, dans l'ordre (`null` : le robot n'a rien rendu du tout). */
function telephone(...lectures) {
  const lignes = [];
  const tel = new Telephone({ dossier: mkdtempSync(join(tmpdir(), "lecture-")), journal: (l) => lignes.push(l) });
  tel.lues = 0;
  tel.lignes = lignes;
  tel.lectureDuRobot = async () => ({ xml: lectures[Math.min(tel.lues++, lectures.length - 1)], sortie: "robot muet" });
  return tel;
}
const vite = { pas: 1 };

test("écran lu du premier coup : une seule lecture", async () => {
  const tel = telephone(BOITE);
  assert.equal((await tel.lireEcran(vite)).length, 1);
  assert.equal(tel.lues, 1);
  assert.deepEqual(tel.lignes, []);
});

test("robot aveugle une fois : l'écran est relu, et c'est écrit au journal", async () => {
  const tel = telephone(VIDE, BOITE);
  assert.equal((await tel.lireEcran(vite))[0]?.texte, "C'est une règle de tes parents");
  assert.equal(tel.lues, 2);
  assert.match(tel.lignes.join("\n"), /aucun élément/);
});

test("robot aveugle trois fois : l'écran vide est rendu, sans boucler", async () => {
  const tel = telephone(VIDE);
  assert.deepEqual(await tel.lireEcran(vite), []);
  assert.equal(tel.lues, 3);
});

test("robot muet trois fois : erreur, comme avant", async () => {
  const tel = telephone(null);
  await assert.rejects(tel.lireEcran(vite), /pas pu lire l'écran : robot muet/);
  assert.equal(tel.lues, 3);
});
