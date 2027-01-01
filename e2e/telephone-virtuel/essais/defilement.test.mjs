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

test("ligne qui dépasse à peine au-dessus des onglets : on défile encore avant de la rendre", async () => {
  const tel = Object.create(Telephone.prototype);
  let glissements = 0;
  tel.journal = () => {};
  tel.taille = async () => ({ largeur: 720, hauteur: 1600 });
  // Les bornes relevées sous Android 14 : 2 px visibles, puis la ligne entière.
  tel.lectureDuRobot = async () => ({
    xml: `<node package="${APPLI}" bounds="${glissements ? "[126,273][327,314]" : "[126,1414][327,1416]"}" text="${T("rights_requests_title")}" />`
      + `<node package="${APPLI}" resource-id="onglet-accueil" bounds="[0,1418][132,1558]" text="" />`,
  });
  tel.glisserPage = async () => { glissements += 1; };
  const vu = await tel.defilerJusqua(T("rights_requests_title"), { paquet: APPLI });
  assert.equal(glissements, 1);
  assert.equal(vu.haut, 273);
});

test("bouton posé DANS la barre des secours : rendu sans défiler", async () => {
  const tel = Object.create(Telephone.prototype);
  tel.journal = () => {};
  tel.taille = async () => ({ largeur: 720, hauteur: 1600 });
  tel.lectureDuRobot = async () => ({
    xml: `<node package="${APPLI}" resource-id="barre-secours" bounds="[0,1276][720,1416]" text="" />`
      + `<node package="${APPLI}" bounds="[34,1310][364,1375]" text="${T("sos_button")}" />`
      + `<node package="${APPLI}" resource-id="onglet-accueil" bounds="[0,1418][132,1558]" text="" />`,
  });
  tel.glisserPage = async () => assert.fail("rien à faire défiler");
  assert.equal((await tel.defilerJusqua(T("sos_button"), { paquet: APPLI })).haut, 1310);
});
