import { test } from "node:test";
import assert from "node:assert/strict";
import { perduParLeModem } from "../lib/telephone.mjs";

const SONNE = `10:53:31.763 - START_CONNECTION (tel:********34 via:com.android.phone):SBC.oSC(cap)@CZQ
        10:53:31.918 - SET_RINGING (successful incoming call):NCSSF.aC@CZY`;
const ACCEPTE = `        10:53:37.284 - REQUEST_ACCEPT:ICA.aC(cgad)@CbY
        10:53:37.314 - SET_ANSWERED (answered):ICA.aC(cgad)@CbY`;
const coupe = (heure, raison = "INCOMING_MISSED") =>
  `        ${heure} - SET_DISCONNECTED (disconnected set explicitly> DisconnectCause [ Code: (MISSED) Reason: (${raison}) ]):CSW.sDc(cap)@Cbg`;
const suite = (...lignes) => lignes.join("\n");

test("appel accepté par Android puis perdu aussitôt par le modem simulé (vu sous Android 16)", () => {
  assert.equal(perduParLeModem(suite(SONNE, ACCEPTE, coupe("10:53:37.450"))), true);
});

test("« Répondre » jamais accepté (bouton recouvert ou manqué) : ce n'est pas le modem", () => {
  assert.equal(perduParLeModem(suite(SONNE, coupe("10:53:49.450"))), false);
  assert.equal(perduParLeModem(suite(SONNE)), false);
  assert.equal(perduParLeModem(""), false);
});

test("appel commencé, raccroché ou coupé plus tard : ce n'est pas le modem", () => {
  assert.equal(perduParLeModem(suite(SONNE, ACCEPTE, "        10:53:37.400 - SET_ACTIVE (active):CSW.sA(cap)@Cbf", coupe("10:53:37.450"))), false);
  assert.equal(perduParLeModem(suite(SONNE, ACCEPTE, "        10:53:37.400 - REQUEST_DISCONNECT:ICA.dC(cap)@Cbf", coupe("10:53:37.450"))), false);
  assert.equal(perduParLeModem(suite(SONNE, ACCEPTE, coupe("10:53:39.450"))), false);
  assert.equal(perduParLeModem(suite(SONNE, ACCEPTE, coupe("10:53:37.450", "REMOTE"))), false);
});

test("seul le dernier appel compte", () => {
  assert.equal(perduParLeModem(suite(SONNE, ACCEPTE, coupe("10:53:37.450"), SONNE)), false);
});
