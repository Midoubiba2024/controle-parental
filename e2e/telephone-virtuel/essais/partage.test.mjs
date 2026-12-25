// Lecture des applis affichées côte à côte (S34), sans émulateur :
//   node --test e2e/telephone-virtuel/essais/partage.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { coteACote, taches, tachesVisibles } from "../lib/telephone.mjs";

const LISTE = `RootTask id=4 bounds=[0,0][2560,1600] displayId=0 userId=0
 configuration={1.0 ...}
  taskId=31: fr.controleparental.essais.jeufictif/fr.controleparental.essais.jeufictif.JeuFictifActivity bounds=[0,0][1268,1600] userId=0 visible=true topActivity=ComponentInfo{x/y}
  taskId=32: fr.controleparental.essais.jeufictif.video/fr.controleparental.essais.jeufictif.JeuFictifActivity bounds=[1292,0][2560,1600] userId=0 visible=true topActivity=ComponentInfo{x/y}

RootTask id=1 bounds=[0,0][2560,1600] displayId=0 userId=0
  taskId=7: com.google.android.apps.nexuslauncher/.NexusLauncherActivity bounds=[0,0][2560,1600] userId=0 visible=false topActivity=ComponentInfo{x/y}
`;

test("les deux moitiés de l'écran sont lues, l'accueil caché ne compte pas", () => {
  assert.deepEqual(tachesVisibles(LISTE).map((t) => [t.id, t.paquet]), [[31, "fr.controleparental.essais.jeufictif"], [32, "fr.controleparental.essais.jeufictif.video"]]);
  assert.equal(taches(LISTE).length, 3);
});

test("réponse vide ou illisible : aucune appli", () => {
  assert.deepEqual(taches(""), []);
  assert.deepEqual(tachesVisibles("Error: unknown command 'stack'"), []);
});

const JEU = "fr.controleparental.essais.jeufictif";
const VIDEO = `${JEU}.video`;
test("côte à côte : chacune sa moitié, en large comme en haut", () => {
  assert.equal(coteACote(LISTE, [JEU, VIDEO]), true);
  const enHaut = LISTE.replace("[0,0][1268,1600]", "[0,0][1080,1180]").replace("[1292,0][2560,1600]", "[0,1220][1080,2400]");
  assert.equal(coteACote(enHaut, [JEU, VIDEO]), true);
});

test("passage de l'une à l'autre : toutes deux visibles, mais en plein écran, ce n'est pas un partage", () => {
  const transition = LISTE.replace("[0,0][1268,1600]", "[0,0][2560,1600]").replace("[1292,0][2560,1600]", "[0,0][2560,1600]");
  assert.equal(tachesVisibles(transition).length, 2);
  assert.equal(coteACote(transition, [JEU, VIDEO]), false);
  assert.equal(coteACote(LISTE, [JEU, "com.exemple.composeur"]), false);
  assert.equal(coteACote("", [JEU, VIDEO]), false);
});
