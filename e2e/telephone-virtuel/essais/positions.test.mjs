// S09.2 : la position reçue par le parent est comparée à celle que connaît Android.
//   node --test e2e/telephone-virtuel/essais/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { positionsDuSysteme } from "../lib/outils.mjs";

test("positions du GPS et position fusionnée lues, les autres lignes ignorées", () => {
  const dumpsys = [
    "      last location=Location[gps 39.237255,-123.150032 hAcc=5.0 et=+31m37s60ms alt=0.0]",
    "      last location=null",
    "      last location=Location[fused 48.865600,2.321200 hAcc=5.0 et=+30m12s125ms]",
    "      last location=Location[network 10.000000,20.000000 hAcc=5.0]",
  ].join("\n");
  assert.deepEqual(positionsDuSysteme(dumpsys), [
    { latitude: 39.237255, longitude: -123.150032 },
    { latitude: 48.8656, longitude: 2.3212 },
  ]);
});

test("aucune position connue : liste vide", () => {
  assert.deepEqual(positionsDuSysteme("last location=null"), []);
});
