import { test } from "node:test";
import assert from "node:assert/strict";
import { Telephone, APPLI } from "../lib/telephone.mjs";

function telephone(lire) {
  const tel = Object.create(Telephone.prototype);
  const journal = [], touches = [];
  let lectures = 0;
  tel.touche = async (code) => touches.push(code);
  tel.premierPlan = async () => lire(++lectures);
  tel.journal = (ligne) => journal.push(ligne);
  tel.lancerAppli = tel.relancerAppli = () => assert.fail("Aucune relance automatique");
  return { tel, journal, touches, lectures: () => lectures };
}

test("Accueil attend le lanceur au premier plan, même à la troisième lecture", async () => {
  const { tel, journal, touches, lectures } = telephone((n) => n < 3 ? APPLI : "com.google.android.apps.nexuslauncher");
  await tel.accueil({ pas: 1 });
  assert.equal(lectures(), 3);
  assert.deepEqual(touches, ["KEYCODE_HOME"]);
  assert.deepEqual(journal, []);
});

test("Accueil continue après le délai si un autre écran reste devant, sans relancer", async () => {
  const { tel, journal, touches, lectures } = telephone(() => "com.android.settings");
  await tel.accueil({ delai: 80, pas: 5 });
  assert.ok(lectures() > 1);
  assert.deepEqual(touches, ["KEYCODE_HOME"]);
  assert.equal(journal.length, 1);
  assert.match(journal[0], /lanceur non vu.*com\.android\.settings/);
});

test("Accueil reste borné même si adb ne répond plus", { timeout: 2_000 }, async () => {
  const { tel, journal } = telephone(() => new Promise(() => {}));
  await tel.accueil({ delai: 30 });
  assert.equal(journal.length, 1);
  assert.match(journal[0], /illisible/);
});
