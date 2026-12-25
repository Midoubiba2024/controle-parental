// Le lanceur reconnaît un émulateur sans réseau AVANT d'accuser l'appli (vu le 25 décembre 2026).
//   node --test e2e/telephone-virtuel/essais/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Telephone } from "../lib/telephone.mjs";

/** Téléphone dont `adb shell` est remplacé : `sonde` répond à la sonde, selon le Wi-Fi relancé ou non. */
function telephone(sonde) {
  const tel = new Telephone({ dossier: mkdtempSync(join(tmpdir(), "reseau-")) });
  tel.relances = 0;
  tel.shell = async (commande) => {
    if (commande.startsWith("svc wifi")) { tel.relances++; return ""; }
    return sonde(tel.relances);
  };
  return tel;
}
const vite = { delai: 30, pas: 5 };

test("réseau en ordre : aucune relance du Wi-Fi", async () => {
  const tel = telephone(() => "sonde=0\n");
  assert.equal(await tel.reseauDuTelephone(vite), "joignable");
  assert.equal(tel.relances, 0);
});

test("serveur qui garde la connexion ouverte : joignable quand même", async () => {
  assert.equal(await telephone(() => "sonde=124").reseauDuTelephone(vite), "joignable");
});

test("Wi-Fi encore en train de se connecter : on attend, sans le relancer", async () => {
  let essais = 0;
  const tel = telephone(() => (++essais < 3 ? "nc: connect: Network is unreachable\nsonde=1" : "sonde=0"));
  assert.equal(await tel.reseauDuTelephone(vite), "joignable");
  assert.equal(tel.relances, 0);
});

test("panne levée par une relance du Wi-Fi : c'est dit", async () => {
  const etat = await telephone((relances) => (relances ? "sonde=0" : "nc: Timeout\nsonde=1")).reseauDuTelephone(vite);
  assert.match(etat, /^joignable, après avoir relancé/);
});

test("panne qui dure : injoignable, après une seule relance", async () => {
  const tel = telephone(() => "nc: Timeout\nsonde=1");
  assert.equal(await tel.reseauDuTelephone(vite), "injoignable");
  assert.equal(tel.relances, 1);
});

test("outil absent ou réponse inconnue : jamais pris pour une panne du réseau", async () => {
  for (const brut of ["sh: toybox: not found\nsonde=127", "nc: Unknown option 'w'\nsonde=1", ""]) {
    assert.match(await telephone(() => brut).reseauDuTelephone(vite), /^état illisible/);
  }
});
