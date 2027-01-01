// Question d'Android « envoyer des notifications ? » à la première ouverture (S01.7).
//   node --test e2e/telephone-virtuel/essais/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { autoriserNotificationsAuDepart } from "../scenarios/commun.mjs";

const QUESTION = { paquet: "com.google.android.permissioncontroller", identifiant: "x:id/permission_allow_button", texte: "Allow", x: 1, y: 2 };

/** Téléphone fictif : `questions[n]` dit si la question est à l'écran après la n-ième ouverture. */
function telephone(questions, accordee = false) {
  const faits = [];
  let ouverture = 0;
  return {
    faits,
    lireEcran: async () => (questions[ouverture] && !accordee ? [QUESTION] : []),
    toucherPoint: async () => { accordee = true; faits.push("autoriser"); },
    shell: async () => `android.permission.POST_NOTIFICATIONS: granted=${accordee}`,
    arreterAppli: async () => { faits.push("fermer"); },
    lancerAppli: async () => { ouverture++; faits.push("rouvrir"); },
  };
}
const vite = { delai: 20 };

test("question à l'écran : une réponse, rien d'autre", async () => {
  const tel = telephone([true]);
  await autoriserNotificationsAuDepart(tel, vite);
  assert.deepEqual(tel.faits, ["autoriser"]);
});

test("question retirée par Android : l'appli est rouverte une fois, et la réponse donnée", async () => {
  const tel = telephone([false, true]);
  await autoriserNotificationsAuDepart(tel, vite);
  assert.deepEqual(tel.faits, ["fermer", "rouvrir", "autoriser"]);
});

test("déjà autorisées : l'appli n'est pas rouverte", async () => {
  const tel = telephone([false], true);
  await autoriserNotificationsAuDepart(tel, vite);
  assert.deepEqual(tel.faits, []);
});
