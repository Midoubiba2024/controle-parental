import test from "node:test";
import assert from "node:assert/strict";
import { restrictionsEnVigueur } from "../lib/restrictions.mjs";

const sortie = (enVigueur) => `Current user: 0
Users:
  UserInfo{0:Propriétaire:4c13} serialNo=0 isPrimary=true
    Type: android.os.usertype.full.SYSTEM
    Restrictions:
      none
    Device policy restrictions:
      no_config_vpn
    Effective restrictions:
${enVigueur.map((r) => `      ${r}`).join("\n")}
    Ignore errors preparing storage: false
  UserInfo{10:Invité:404} serialNo=10
    Effective restrictions:
      no_outgoing_calls

  User types (3 types):
    android.os.usertype.full.GUEST:
        mDefaultRestrictions:
            no_sms
            no_factory_reset
`;

test("seules les restrictions en vigueur du propriétaire comptent, pas celles des autres types d'utilisateur", () => {
  assert.deepEqual(restrictionsEnVigueur(sortie(["no_modify_accounts", "no_config_vpn"])), ["no_modify_accounts", "no_config_vpn"]);
  assert.deepEqual(restrictionsEnVigueur(sortie(["none"])), []);
});

test("une vraie restriction interdite reste visible", () => {
  assert.ok(restrictionsEnVigueur(sortie(["no_outgoing_calls"])).includes("no_outgoing_calls"));
});

test("sortie d'Android illisible : échec, jamais « aucune restriction »", () => {
  assert.throws(() => restrictionsEnVigueur("DUMP TIMEOUT"), /illisibles/);
});
