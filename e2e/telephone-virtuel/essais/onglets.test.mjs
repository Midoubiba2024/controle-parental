// S20.1 et S30.6 : un onglet n'est jugé qu'une fois l'écran immobile, et une ligne de version mal
// placée pour de bon reste un échec.
//   node --test e2e/telephone-virtuel/essais/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { lectureStable } from "../lib/outils.mjs";
import { APPLI } from "../lib/telephone.mjs";
import { texteAppli as T } from "../lib/textes.mjs";
import { verifierOnglet } from "../scenarios/s20-sos-onglets.mjs";

const rapide = { delai: 200, pas: 1 };
const suite = (...valeurs) => async () => (valeurs.length > 1 ? valeurs.shift() : valeurs[0]);

test("lecture stable : la première qui se répète, pas la première lue", async () => {
  assert.deepEqual(await lectureStable(suite(1, 2, 3, 3, 4), String, rapide), { lecture: 3, stable: true });
});

test("lecture stable : un écran qui bouge toujours est signalé", async () => {
  let n = 0;
  assert.equal((await lectureStable(async () => n++, String, rapide)).stable, false);
});

/** Téléphone fictif : l'accueil est lu une fois avec chaque position de la ligne de version, puis avec la dernière. */
function telephone(...gauches) {
  return telephoneAvec([], ...gauches);
}

/** Pareil, avec d'autres éléments posés sur l'accueil : [repère, haut]. */
function telephoneAvec(poses, ...gauches) {
  const lire = suite(...gauches);
  const element = (texte, identifiant, gauche, haut, cliquable = false) => ({
    texte, identifiant: `${APPLI}:id/${identifiant}`, paquet: APPLI, cliquable, actif: true,
    gauche, droite: gauche + 200, haut, bas: haut + 40, x: gauche + 100, y: haut + 20,
  });
  return {
    taille: async () => ({ largeur: 720, hauteur: 1280 }),
    lireEcran: async () => [
      element(T("app_version_named", 100), "version-appli", await lire(), 120),
      element(T("sos_button_spoken", T("sos_button_big"), T("sos_button")), "sos-bouton", 60, 1090, true),
      element(T("sos_call_emergency", "112"), "urgence-bouton", 420, 1090, true),
      ...poses.map(([repere, haut]) => element("", repere, 60, haut, true)),
      element(T("nav_home"), "nav_home", 0, 1200, true),
      element(T("nav_rules"), "nav_rules", 200, 1200, true),
    ],
    toucherPoint: async () => {}, capture: async () => {}, ecranPause: async () => false,
    textesAffiches: () => [], textesComplets: () => "",
  };
}

test("écran lu trop tôt : la bonne place, relue, est acceptée", async () => {
  assert.match(await verifierOnglet(telephone(35, 35, 247, 35, 35), "nav_home", 100, "essai"), /Appli enfant v100/);
});

test("ligne de version durablement mal placée : échec", async () => {
  await assert.rejects(verifierOnglet(telephone(247), "nav_home", 100, "essai"), /n'est pas à gauche \(247 px sur 720\)/);
});

test("bouton annoncé « SOS » sans dire ce qu'il fait : échec", async () => {
  const tel = telephone(35);
  const lire = tel.lireEcran;
  tel.lireEcran = async () => (await lire()).map((e) => e.identifiant.endsWith("sos-bouton") ? { ...e, texte: T("sos_button_big") } : e);
  await assert.rejects(verifierOnglet(tel, "nav_home", 100, "essai"), /SOS/);
});

test("SOS et 112 en double sur l'accueil : échec", async () => {
  const tel = telephoneAvec([["barre-sos-bouton", 90], ["urgence-bouton", 90]], 35);
  await assert.rejects(verifierOnglet(tel, "nav_home", 100, "essai"), /4 bouton\(s\) SOS ou 112 à l'écran \(attendu : un de chaque\)/);
});

test("SOS ou 112 sur un autre onglet que l'accueil : échec", async () => {
  await assert.rejects(verifierOnglet(telephone(35), "nav_rules", 100, "essai"), /attendu : aucun, ils sont sur l'accueil/);
});
