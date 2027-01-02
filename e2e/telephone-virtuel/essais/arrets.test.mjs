import test from "node:test";
import assert from "node:assert/strict";
import { arretsBrutaux } from "../lib/arrets.mjs";

const APPLI = "fr.coconfamilial.enfant";
const plantage = (appli, pid = " 7417") => [
  `01-01 10:23:47.171 E/AndroidRuntime(${pid}): FATAL EXCEPTION: main`,
  `01-01 10:23:47.171 E/AndroidRuntime(${pid}): Process: ${appli}, PID: 7417`,
  `01-01 10:23:47.171 E/AndroidRuntime(${pid}): java.lang.IllegalStateException: Reading a state`,
  `01-01 10:23:47.171 E/AndroidRuntime(${pid}): \tat androidx.compose.runtime.SnapshotMutableStateImpl.getValue(SnapshotState.kt:135)`,
  `01-01 10:23:47.171 E/AndroidRuntime(${pid}): \tat fr.controleparental.child.sync.WakeRegistration.status(WakeRegistration.kt:41)`,
].join("\n");

test("un plantage de l'application enfant est rapporté avec son heure, son erreur et son endroit", () => {
  const arrets = arretsBrutaux(`01-01 10:23:46.000 I/Autre( 1): rien\n${plantage(APPLI)}\n`, APPLI);
  assert.equal(arrets.length, 1);
  assert.match(arrets[0], /^01-01 10:23:47\.171 : java\.lang\.IllegalStateException.*WakeRegistration\.kt:41/);
});

test("un plantage dans du code natif est rapporté aussi", () => {
  assert.equal(arretsBrutaux(`01-01 10:00:00.000 F/DEBUG   ( 99): pid: 1, tid: 1, name: main  >>> ${APPLI} <<<`, APPLI).length, 1);
});

test("les arrêts demandés par l'essai et ceux des autres applications ne comptent pas", () => {
  const journal = `01-01 10:25:56.422 I/ActivityManager(  643): Force stopping ${APPLI} appid=10220 user=0: from pid 9879\n${plantage("com.exemple.autre")}`;
  assert.deepEqual(arretsBrutaux(journal, APPLI), []);
});
