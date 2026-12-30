// Défilement de « Appareil » sans émulateur, en passant par le vrai lecteur XML du robot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Telephone, APPLI } from "../lib/telephone.mjs";
import { texteAppli as T } from "../lib/textes.mjs";

const bouton = T("permission_filter_action");
function telephone(carte) {
  const tel = Object.create(Telephone.prototype);
  const journal = [], gestes = [];
  let position = 0;
  tel.journal = (ligne) => journal.push(ligne);
  tel.taille = async () => ({ largeur: 500, hauteur: 1000 });
  tel.lectureDuRobot = async () => {
    const texte = ["En haut", carte, "Au milieu", "Plus bas", "En bas"][position];
    return { xml: `<node package="${APPLI}" bounds="[10,400][490,500]" text="${texte}" />` };
  };
  tel.glisserPage = async (debut, fin, duree) => {
    gestes.push({ debut, fin, duree, position });
    const pas = Math.round((debut - fin) / 0.2);
    position = Math.max(0, Math.min(4, position + pas));
    assert.ok(gestes.length <= 20, "pas de boucle au bord de la page");
  };
  return { tel, journal, gestes };
}

test("carte sautée au premier passage : retour tout en haut, glissements plus courts et plus lents", async () => {
  const { tel, journal, gestes } = telephone(bouton);
  const vu = await tel.defilerJusqua(bouton, { paquet: APPLI });
  assert.equal(vu.texte, bouton);
  assert.equal(vu.y, 450);
  assert.equal(journal.filter((l) => l.includes("seconde lecture")).length, 1);
  assert.ok(gestes.some((g) => g.fin > g.debut && g.position === 4));
  const dernier = gestes.at(-1);
  assert.equal(dernier.position, 0);
  assert.ok(dernier.debut - dernier.fin < gestes[0].debut - gestes[0].fin);
  assert.ok(dernier.duree > gestes[0].duree);
});

test("bouton absent : échec après deux lectures, toutes les vues figurent au journal", async () => {
  const { tel, journal } = telephone("Autre carte");
  await assert.rejects(tel.defilerJusqua(bouton, { paquet: APPLI }), /introuvable en faisant défiler/);
  assert.equal(journal.filter((l) => l.includes("seconde lecture")).length, 1);
  const trace = journal.join("\n");
  assert.match(trace, /descente 1 .*En haut.*Au milieu.*En bas.*remontée .*En haut.*descente 2 .*En haut.*Autre carte.*Au milieu.*Plus bas.*En bas/s);
});

test("bouton déjà visible : ni déplacement ni journal de rattrapage", async () => {
  const { tel, journal, gestes } = telephone(bouton);
  await tel.defilerJusqua("En haut", { paquet: APPLI });
  assert.deepEqual(gestes, []);
  assert.deepEqual(journal, []);
});
