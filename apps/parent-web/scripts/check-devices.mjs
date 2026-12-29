// Test unitaire (sans dépendance de test) de src/lib/devices.ts — LOT 12, revue #9.
// Un téléphone réinitialisé puis ré-appairé laisse un ancien appareil : les vues
// « Localiser » et « Contrôle instantané » doivent viser l'appareil ACTIF le plus
// RÉCENT, jamais le premier créé ni un appareil retiré.
// Transpile le module TypeScript avec le compilateur du projet (Node 20 compatible).
import { readFileSync } from "node:fs";
import ts from "typescript";
import assert from "node:assert/strict";

async function load(rel) {
  const src = readFileSync(new URL(rel, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  });
  return import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));
}
const { activeDevicesNewestFirst, latestActiveDevice } = await load("../src/lib/devices.ts");
const { formatPairingCode, pairingDisplay, pairingGroups } = await load("../src/lib/pairing.ts");

const dev = (id, o = {}) => ({
  id, family_id: "f", child_id: "c", platform: "android", mode: "standard",
  label: null, model: null, enrolled_at: null, last_seen_at: null, revoked_at: null, ...o,
});

// D1 = appareil « fantôme » (créé en premier, plus de contact), D2 = ré-appairé.
const d1 = dev("D1", { enrolled_at: "2026-09-01T10:00:00Z", last_seen_at: "2026-09-20T08:00:00Z" });
const d2 = dev("D2", { enrolled_at: "2026-10-01T10:00:00Z", last_seen_at: "2026-10-04T07:00:00Z" });
const d0 = dev("D0", { enrolled_at: "2026-10-03T10:00:00Z", revoked_at: "2026-10-03T11:00:00Z" });
// Liste triée par created_at croissant, comme la renvoie la base.
const list = [d1, d2, d0];

assert.equal(latestActiveDevice(list)?.id, "D2", "l'appareil actif le plus récent est choisi");
assert.deepEqual(activeDevicesNewestFirst(list).map((d) => d.id), ["D2", "D1"], "actifs, plus récent d'abord, révoqués exclus");
assert.equal(latestActiveDevice([d0]), null, "aucun appareil actif → null");
assert.equal(latestActiveDevice([]), null, "liste vide → null");
// Sans horodatage : le dernier de la liste (créé le plus tard) l'emporte.
assert.equal(latestActiveDevice([dev("A"), dev("B")])?.id, "B", "sans horodatage : le plus récemment créé");
// Un ancien appareil qui a contacté le serveur récemment reste prioritaire (il est vivant).
const d1live = { ...d1, last_seen_at: "2026-10-04T09:00:00Z" };
assert.equal(latestActiveDevice([d1live, d2])?.id, "D1", "dernier contact le plus récent l'emporte");

console.log("✓ devices : sélection de l'appareil actif le plus récent (6 assertions)");

// Code d'appairage (LOT 12) : 10 caractères base32 Crockford, affiché et copié en 5+5.
assert.equal(formatPairingCode("7KQ2MX9D4F"), "7KQ2M-X9D4F", "forme brute → groupée 5+5");
assert.equal(formatPairingCode(" 7kq2m x9d4f "), "7KQ2M-X9D4F", "espaces retirés, majuscules");
assert.equal(formatPairingCode("7KQ2M-X9D4F"), "7KQ2M-X9D4F", "forme déjà groupée inchangée");
assert.equal(formatPairingCode("53381539"), "53381539", "autre longueur : pas de découpage inventé");
assert.equal(pairingDisplay({ code: "7KQ2MX9D4F", code_display: "7KQ2M-X9D4F" }), "7KQ2M-X9D4F", "code_display du serveur prioritaire");
assert.equal(pairingDisplay({ code: "7KQ2MX9D4F" }), "7KQ2M-X9D4F", "sans code_display : calculé");
assert.deepEqual(pairingGroups("7KQ2M-X9D4F"), ["7KQ2M", "X9D4F"], "deux groupes de 5");

console.log("✓ appairage : code groupé 5+5 affiché et copié (7 assertions)");

// Nouvelles applications (LOT 13a, K10) : « Valider » ne vise que ce que le
// TÉLÉPHONE met en attente — application non système, vue après la base de SON
// appareil (première synchro) + 15 min. Instants comparés, pas des jours.
const { inventoryBaselines, installedAfterBaseline, uniqueActiveApps } = await load("../src/lib/newApps.ts");
const inv = (device_id, first_seen_at, is_system = false) => ({ device_id, first_seen_at, is_system });
const inventory = [
  inv("D1", "2026-11-20T08:00:00Z"),                // première synchro de D1 (base)
  inv("D1", "2026-11-20T08:10:00Z"),                // inventaire initial, 2e lot
  inv("D1", "2026-11-21T09:00:00Z"),                // installée le lendemain
  inv("D1", "2026-11-21T09:00:00Z", true),          // application système
  inv("D1", "2026-11-20T09:30:00+01:00"),           // 08:30 UTC : 30 min après la base
  inv("D2", "2026-11-25T10:00:00Z"),                // D2 appairé plus tard
  inv("D2", "2026-11-25T10:05:00Z"),                // inventaire initial de D2
];
const bases = inventoryBaselines(inventory);
assert.equal(bases.get("D1"), Date.parse("2026-11-20T08:00:00Z"), "base de D1 = première application vue");
assert.equal(bases.get("D2"), Date.parse("2026-11-25T10:00:00Z"), "base propre à D2");
assert.equal(installedAfterBaseline(inventory[0], bases), false, "application de la base : jamais « nouvelle »");
assert.equal(installedAfterBaseline(inventory[1], bases), false, "dans la marge de 15 min : inventaire initial");
assert.equal(installedAfterBaseline(inventory[2], bases), true, "installée après la base : peut être validée");
assert.equal(installedAfterBaseline(inventory[3], bases), false, "application système : jamais en attente");
assert.equal(installedAfterBaseline(inventory[4], bases), true, "fuseau explicite : comparé en instants");
assert.equal(installedAfterBaseline(inventory[6], bases), false, "base PAR APPAREIL : l'inventaire initial de D2 n'est pas « nouveau »");
assert.equal(installedAfterBaseline(inv("D9", "2026-11-25T10:05:00Z"), bases), false, "appareil sans base : rien à valider");

// Dédoublonnage par paquet (plusieurs appareils ou téléphone ré-appairé).
const appRow = (id, device_id, package_name, o = {}) => ({
  id, device_id, package_name, app_label: "App", category: "other", removed_at: null,
  last_seen_at: "2026-12-28T10:00:00Z", ...o,
});
const deduped = uniqueActiveApps([
  appRow("1", "D1", "com.cp.child", { app_label: "Contrôle parental", last_seen_at: "2026-12-20T08:00:00Z" }),
  appRow("2", "D2", "com.cp.child", { app_label: "Contrôle parental", last_seen_at: "2026-12-28T12:00:00Z" }),
  appRow("3", "D0", "com.cp.child", { app_label: "Contrôle parental", last_seen_at: "2026-12-29T00:00:00Z" }), // révoqué
  appRow("4", "D0", "com.only.revoked", { app_label: "Ancienne", last_seen_at: "2026-12-28T12:00:00Z" }),
  appRow("5", "D2", "com.removed", { removed_at: "2026-12-27T00:00:00Z" }),
  appRow("6", "D1", "com.chat", { app_label: null, category: "social", last_seen_at: "2026-12-28T14:00:00Z" }),
  appRow("7", "D2", "com.chat", { app_label: "Chat", category: "other", last_seen_at: "2026-12-28T10:00:00Z" }),
], list);
assert.deepEqual(deduped.map((a) => a.package_name), ["com.cp.child", "com.chat"], "un seul paquet par application, révoqués et supprimés exclus");
assert.equal(deduped[0].id, "2", "garde la ligne active la plus récente");
assert.equal(deduped[1].app_label, "Chat", "complète le nom manquant depuis l'autre appareil");
assert.equal(deduped[1].category, "social", "conserve la catégorie non générique");

console.log("✓ nouvelles applications : base par appareil, système exclu, dédoublonnage par paquet (13 assertions)");
