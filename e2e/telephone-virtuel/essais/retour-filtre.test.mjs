// Scénario S28.6 avec le chronomètre du téléphone simulé, sans adb ni émulateur.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mesurerRetour } from "../scenarios/s28-dns-fiabilite.mjs";

function banc(resultat) {
  const traces = [];
  const lectures = ["CONNECTE", "COUPE", "COUPE", "RETOUR 50", resultat];
  const options = {
    cible: { enfantId: "lea" },
    ordre: async (nom) => {
      if (nom === "etat") return "OK phase=RUNNING enService=true";
      return nom === "suivre-retour" ? "OK" : lectures.shift();
    },
    tel: {
      shell: async (commande) => traces.push(commande),
      tunnelVpn: async () => true,
      resoudreCommeAppli: async (nom) => { traces.push(nom); return { resolu: false }; },
    },
    parent: {
      regleSite: async (_, domaine, action) => traces.push(`${action} ${domaine}`),
      supprimer: async (table, filtre) => traces.push(`${table} ${filtre}`),
    },
    journal: (ligne) => traces.push(ligne),
    verifierInternet: async () => traces.push("Internet"),
    verifierUrgence: async () => traces.push("Composeur"),
  };
  return { options, traces };
}

for (const ms of [4_999, 5_000, 5_001, 15_000]) {
  test(`S28.6 : délai simulé de ${ms} ms dans le journal et le compte rendu`, async () => {
    const { options, traces } = banc(`BLOQUE ${ms}`);
    const rapport = await mesurerRetour(options);
    assert.match(traces[1], /^block retour-s28-\d+\.example\.com$/);
    const domaine = traces[1].slice(6);
    assert.deepEqual(traces.slice(0, 5), [
      "svc wifi disable && svc data disable", `block ${domaine}`,
      "svc wifi enable", "svc data enable", `sonde-1.${domaine}`,
    ]);
    assert.ok(rapport.includes(`${ms} ms`));
    assert.equal(rapport.includes("objectif"), ms > 5_000);
    assert.ok(rapport.startsWith(traces[5].trim()));
    assert.deepEqual(traces.slice(-3), [
      `filter_rules child_id=eq.lea&domain=eq.${domaine}`, "Internet", "Composeur",
    ]);
  });
}

for (const resultat of ["BLOQUE 15001", "RETOUR 15001"]) {
  test(`S28.6 : échec après 15 s, même si le nom fictif ne se résout pas (${resultat})`, async () => {
    const { options, traces } = banc(resultat);
    await assert.rejects(mesurerRetour(options), /15001 ms.*Limite de 15 s/);
    assert.ok(traces.some((t) => t.includes("15001 ms")));
    assert.deepEqual(traces.slice(-2), ["Internet", "Composeur"]);
  });
}

test("S28.6 : réseau rétabli et contrôles finaux même si l'écriture échoue", async () => {
  const { options, traces } = banc();
  options.parent.regleSite = async () => { throw new Error("règle refusée"); };
  options.verifierInternet = async () => { throw new Error("pas de réseau"); };
  await assert.rejects(mesurerRetour(options), /règle refusée.*pas de réseau/);
  assert.deepEqual(traces.slice(1, 3), ["svc wifi enable", "svc data enable"]);
  assert.equal(traces.at(-1), "Composeur");
});
