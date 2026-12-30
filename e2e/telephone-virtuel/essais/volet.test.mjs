// Détection de l'ouverture du volet des notifications et réessai d'ouvrirVolet() (S35.1 Android 16) :
//   node --test e2e/telephone-virtuel/essais/volet.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { Telephone, voletOuvert } from "../lib/telephone.mjs";

const VOLET_FERME_A16 = `
  Window #4 Window{41e85ec u0 NotificationShade}:
    mOwnerUid=10185 showForAllUsers=true package=com.android.systemui appop=NONE
    mAttrs={(0,0)(fillxfill) gr=TOP CENTER_VERTICAL ty=NOTIFICATION_SHADE fmt=TRANSLUCENT
      fl=NOT_FOCUSABLE TOUCHABLE_WHEN_WAKING WATCH_OUTSIDE_TOUCH HARDWARE_ACCELERATED}
    isOnScreen=false
    isVisible=false
  Window #5 Window{ca05f1b u0 StatusBar}:
    isOnScreen=true
    isVisible=true
`;

const BANDEAU_SEUL = `
  Window #4 Window{41e85ec u0 NotificationShade}:
    mOwnerUid=10185 showForAllUsers=true package=com.android.systemui appop=NONE
    mAttrs={(0,0)(fillxfill) gr=TOP CENTER_VERTICAL ty=NOTIFICATION_SHADE fmt=TRANSLUCENT
      fl=NOT_FOCUSABLE TOUCHABLE_WHEN_WAKING WATCH_OUTSIDE_TOUCH HARDWARE_ACCELERATED}
    isOnScreen=true
    isVisible=true
`;

const VOLET_OUVERT_A16 = `
  Window #4 Window{41e85ec u0 NotificationShade}:
    mOwnerUid=10185 showForAllUsers=true package=com.android.systemui appop=NONE
    mAttrs={(0,0)(fillxfill) gr=TOP CENTER_VERTICAL ty=NOTIFICATION_SHADE fmt=TRANSLUCENT
      fl=TOUCHABLE_WHEN_WAKING WATCH_OUTSIDE_TOUCH HARDWARE_ACCELERATED}
    isOnScreen=true
    isVisible=true
`;

const VOLET_OUVERT_A14 = `
  Window #5 Window{6339842 u0 NotificationShade}:
    mOwnerUid=10167 showForAllUsers=true package=com.android.systemui appop=NONE
    mAttrs={(0,0)(fillxfill) gr=TOP CENTER_VERTICAL ty=2040 fmt=TRANSLUCENT
      fl=TOUCHABLE_WHEN_WAKING WATCH_OUTSIDE_TOUCH SPLIT_TOUCH HARDWARE_ACCELERATED}
    isOnScreen=true
    isVisible=true
`;

test("voletOuvert distingue volet fermé, bandeau furtif (NOT_FOCUSABLE) et volet déroulé (Android 14-16)", () => {
  assert.equal(voletOuvert(""), false);
  assert.equal(voletOuvert(VOLET_FERME_A16), false);
  assert.equal(voletOuvert(BANDEAU_SEUL), false);
  assert.equal(voletOuvert(VOLET_OUVERT_A16), true);
  assert.equal(voletOuvert(VOLET_OUVERT_A14), true);
});

test("ouvrirVolet ne recommence pas quand le volet s'ouvre dès le premier appel", async () => {
  const commandes = [];
  const journaux = [];
  const tel = Object.create(Telephone.prototype);
  tel.journal = (m) => journaux.push(m);
  tel.shell = async (cmd) => {
    commandes.push(cmd);
    return cmd === "dumpsys window windows" ? VOLET_OUVERT_A16 : "";
  };

  await tel.ouvrirVolet({ pauseMs: 1, reessaiMs: 1 });
  assert.deepEqual(commandes, ["cmd statusbar expand-notifications", "dumpsys window windows"]);
  assert.equal(journaux.length, 0);
});

test("ouvrirVolet recommence une fois si le premier appel laisse le volet fermé (cas Android 16 S35.1)", async () => {
  const commandes = [];
  const journaux = [];
  let lectures = 0;
  const tel = Object.create(Telephone.prototype);
  tel.journal = (m) => journaux.push(m);
  tel.shell = async (cmd) => {
    commandes.push(cmd);
    if (cmd === "dumpsys window windows") {
      lectures += 1;
      return lectures === 1 ? VOLET_FERME_A16 : VOLET_OUVERT_A16;
    }
    return "";
  };

  await tel.ouvrirVolet({ pauseMs: 1, reessaiMs: 1 });
  assert.deepEqual(commandes, [
    "cmd statusbar expand-notifications",
    "dumpsys window windows",
    "cmd statusbar expand-notifications",
    "dumpsys window windows",
  ]);
  assert.equal(journaux.length, 1);
  assert.match(journaux[0], /ne s'est pas ouvert/);
});
