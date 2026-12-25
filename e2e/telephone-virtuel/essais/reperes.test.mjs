// Essais de la lecture d'une page qui défile (Telephone.reperesVus), sans émulateur :
//   node --test e2e/telephone-virtuel/essais/reperes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { Telephone, APPLI } from "../lib/telephone.mjs";

const APRES_REPONSE = ["accord-resultat", "accord-retour-accueil", "accord-changer"];

/** Faux téléphone : `vues[n]` est ce que le robot voit après n défilements vers le bas. */
function fauxTelephone(vues, paquet = APPLI) {
  const tel = Object.create(Telephone.prototype);
  tel.descentes = 0;
  tel.lireEcran = async () => vues[Math.min(tel.descentes, vues.length - 1)].map((identifiant) => ({ paquet, identifiant }));
  tel.glisserVersLeBas = async () => { tel.descentes++; };
  return tel;
}

test("tout est à l'écran : une seule lecture, la page ne bouge pas", async () => {
  const tel = fauxTelephone([APRES_REPONSE]);
  const vu = await tel.reperesVus(APRES_REPONSE);
  assert.ok(APRES_REPONSE.every(vu));
  assert.equal(tel.descentes, 0);
});

test("le dernier bouton est juste sous le bord de l'écran : trouvé en descendant, sans oublier le haut", async () => {
  const tel = fauxTelephone([["accord-resultat", "accord-retour-accueil"], ["accord-retour-accueil", "accord-changer"]]);
  const vu = await tel.reperesVus(APRES_REPONSE);
  assert.ok(vu("accord-resultat"), "la confirmation, vue avant de descendre, est oubliée");
  assert.ok(vu("accord-changer"), "« Changer ma réponse » n'est pas trouvé");
  assert.equal(tel.descentes, 1);
});

test("un bouton qui n'existe pas reste introuvable, après trois descentes au plus", async () => {
  const tel = fauxTelephone([["accord-resultat", "accord-retour-accueil"]]);
  const vu = await tel.reperesVus(APRES_REPONSE);
  assert.equal(vu("accord-changer"), false);
  assert.equal(tel.descentes, 3);
});

test("un bouton qui ne devrait plus être là est signalé, même vu dans une seule lecture", async () => {
  const tel = fauxTelephone([["accord-oui", "accord-resultat", "accord-retour-accueil"], ["accord-changer"]]);
  const vu = await tel.reperesVus(APRES_REPONSE);
  assert.ok(vu("accord-changer"));
  assert.ok(vu("accord-oui"), "l'ancien bouton, vu avant de descendre, n'est pas signalé");
});

test("le même repère dans une autre appli ne compte pas", async () => {
  const vu = await fauxTelephone([APRES_REPONSE], "fr.exemple.autre").reperesVus(APRES_REPONSE);
  assert.equal(APRES_REPONSE.some(vu), false);
});
