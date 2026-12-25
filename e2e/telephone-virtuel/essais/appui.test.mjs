// Le doigt attend qu'un bouton ne bouge plus, et n'appuie qu'une fois (S24.4, vu le 25 décembre 2026).
//   node --test e2e/telephone-virtuel/essais/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Telephone } from "../lib/telephone.mjs";

const APPLI = "fr.controleparental.child";

/** Téléphone dont l'écran montre « Ajouter un message » à chacune des hauteurs données, lecture après lecture. */
function telephone(hauteurs) {
  const tel = new Telephone({ dossier: mkdtempSync(join(tmpdir(), "appui-")) });
  tel.tailleEcran = { largeur: 1080, hauteur: 2400 };
  tel.appuis = [];
  let lecture = 0;
  tel.lireEcran = async () => {
    const y = hauteurs[Math.min(lecture++, hauteurs.length - 1)];
    return y === null ? [] : [{ texte: "Ajouter un message", description: "", identifiant: "", paquet: APPLI, x: 540, y }];
  };
  tel.shell = async (commande) => {
    const m = /^input tap (\d+) (\d+)$/.exec(commande);
    if (m) tel.appuis.push([Number(m[1]), Number(m[2])]);
    return "";
  };
  return tel;
}

test("bouton immobile : un appui, au bon endroit", async () => {
  const tel = telephone([1200]);
  await tel.toucherImmobile("Ajouter un message", { paquet: APPLI });
  assert.deepEqual(tel.appuis, [[540, 1200]]);
});

test("bouton poussé vers le bas par une ligne ajoutée au-dessus : le doigt touche sa place définitive, une seule fois", async () => {
  const tel = telephone([1200, 1460, 1460]);
  await tel.toucherImmobile("Ajouter un message", { paquet: APPLI });
  assert.deepEqual(tel.appuis, [[540, 1460]]);
});

test("bouton sous la barre du bas : on fait défiler avant de toucher", async () => {
  const tel = telephone([2350, 1300, 1300]);
  await tel.toucherImmobile("Ajouter un message", { paquet: APPLI });
  assert.deepEqual(tel.appuis, [[540, 1300]]);
});
