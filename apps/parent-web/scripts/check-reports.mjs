// Test unitaire (sans dépendance de test) de src/lib/reports.ts — LOT 17 (#40, #37).
// Fréquence des relevés (choix, personnalisé, bornes du serveur), consommation,
// « dernier relevé · prochain vers … », âge de l'état affiché, autorisation
// « pas encore accordée » vs « retirée ». Données fictives.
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
const r = await load("../src/lib/reports.ts");
const { latestStatusPerDevice, COMMAND_RESULT_CODES } = await load("../src/lib/commands.ts");

// --- Choix et bornes (mêmes que le serveur : 0057) ---------------------------------
assert.deepEqual([...r.CADENCE_CHOICES], [1, 5, 15, 30, 45, 60], "choix proposés au parent");
assert.equal(r.REPORT_DEFAULT_MINUTES, 15, "défaut : 15 min");
assert.equal(r.REPORT_MIN_MINUTES, 1);
assert.equal(r.REPORT_MAX_MINUTES, 240);
assert.equal(r.LOCATION_MIN_SEC, 60, "position : plancher 60 s");
assert.equal(r.LOCATION_MAX_SEC, 21_600, "position : plafond 6 h");
for (const m of r.CADENCE_CHOICES) assert.ok(r.isValidMinutes(m, 1, 240), `choix ${m} valide`);
assert.equal(r.parseCustomMinutes("90", 1, 240), 90, "personnalisé 90 min");
assert.equal(r.parseCustomMinutes(" 240 ", 1, 240), 240, "personnalisé 240 min");
assert.equal(r.parseCustomMinutes("0", 1, 240), null, "0 refusé");
assert.equal(r.parseCustomMinutes("241", 1, 240), null, "241 refusé");
assert.equal(r.parseCustomMinutes("2.5", 1, 240), null, "décimal refusé");
assert.equal(r.parseCustomMinutes("", 1, 240), null, "vide refusé");
assert.equal(r.parseCustomMinutes("12a", 1, 240), null, "texte refusé");
assert.equal(r.reportIntervalOf(null), 15, "sans ligne : 15 min");
assert.equal(r.reportIntervalOf({ interval_min: 5 }), 5);
assert.equal(r.reportIntervalOf({ interval_min: 999 }), 15, "valeur hors bornes ignorée");
assert.equal(r.secToMinutes(900), 15);
assert.equal(r.secToMinutes(60), 1);
assert.equal(r.secToMinutes(21_600), 360);
assert.equal(r.minutesToSec(5), 300);

// --- Consommation : faible / moyenne / élevée ---------------------------------------
assert.equal(r.consumptionOf(1), "high");
assert.equal(r.consumptionOf(4), "high");
assert.equal(r.consumptionOf(5), "medium");
assert.equal(r.consumptionOf(14), "medium");
for (const m of [15, 30, 45, 60, 240]) assert.equal(r.consumptionOf(m), "low", `${m} min : faible`);

// --- « Dernier relevé il y a 2 min · prochain vers 14:35 » ---------------------------
const read = Date.parse("2026-12-01T14:22:00Z");
let tm = r.reportTiming("2026-12-01T14:20:00Z", 15, read);
assert.equal(tm.nextAtMs, Date.parse("2026-12-01T14:35:00Z"), "prochain = dernier + fréquence");
assert.equal(tm.late, false);
tm = r.reportTiming("2026-12-01T13:30:00Z", 15, read);
assert.equal(tm.late, true, "attendu à 13:45 (+3 min de marge) : en retard");
assert.equal(tm.nextAtMs, null, "en retard : pas d'heure inventée");
tm = r.reportTiming("2026-12-01T13:30:00Z", 60, read);
assert.equal(tm.late, false, "à 60 min, un relevé de 52 min n'est pas en retard");
assert.deepEqual(r.reportTiming(null, 15, read), { lastAt: null, nextAtMs: null, late: false });
assert.deepEqual(r.reportTiming("2026-12-01T14:20:00Z", 15, null), { lastAt: null, nextAtMs: null, late: false }, "données pas encore lues");

// --- Âge de l'état affiché (« état d'il y a 47 min — Actualiser ») --------------------
assert.deepEqual(r.statusAge("2026-12-01T13:35:00Z", read), { ageMs: 47 * 60_000, stale: true });
assert.deepEqual(r.statusAge("2026-12-01T14:20:00Z", read), { ageMs: 2 * 60_000, stale: false });
assert.deepEqual(r.statusAge("2026-12-01T14:30:00Z", read), { ageMs: 0, stale: false }, "horloges décalées : jamais négatif");
assert.deepEqual(r.statusAge(null, read), { ageMs: null, stale: false });

// --- #37 : « pas encore accordée » (installation) vs « retirée » ----------------------
const row = (at, o = {}) => ({
  id: at, device_id: "D1", battery_level: 80, is_charging: false, storage_total_bytes: 1, storage_free_bytes: 1,
  perm_usage_access: false, perm_overlay: false, perm_notifications: true, perm_location: false, captured_at: at, ...o,
});
// Lignes triées captured_at décroissant (comme la console les lit).
let [st] = latestStatusPerDevice([row("2026-12-01T10:05:00Z"), row("2026-12-01T10:00:00Z")]);
assert.equal(r.permissionLoss("perm_usage_access", st.perm_ever_granted), "not_yet", "jamais accordée : installation en cours");
[st] = latestStatusPerDevice([row("2026-12-01T10:05:00Z"), row("2026-12-01T10:00:00Z", { perm_usage_access: true })]);
assert.equal(r.permissionLoss("perm_usage_access", st.perm_ever_granted), "removed", "accordée puis retirée");
assert.equal(r.permissionLoss("perm_overlay", st.perm_ever_granted), "not_yet", "autre autorisation : toujours pas accordée");
assert.equal(r.permissionLoss("perm_notifications", st.perm_ever_granted), "removed", "notifications accordées (ligne la plus récente)");
assert.equal(r.permissionLoss("perm_usage_access", undefined), "not_yet", "ancien calcul : prudence");

// --- Commande « Actualiser maintenant » : comptes rendus connus de la console ------
for (const c of ["report_sent", "report_failed", "supervision_not_visible", "supervision_stopped"]) {
  assert.ok(COMMAND_RESULT_CODES.includes(c), `code connu : ${c}`);
}
assert.ok(r.REFRESH_GIVE_UP_MS >= 60_000, "la console attend au moins une minute (relève ~15 s + relevé)");

// --- Revue B2 : « déjà accordée » décidé par le serveur (0060), pas par la fenêtre lue ---
const serveur = { granted_usage_access: true, granted_overlay: false, granted_notifications: true, granted_location: false };
// 200 lignes à 1 min : plus aucune ligne lue ne dit « accordée »… le serveur, si.
assert.equal(r.permissionLoss("perm_usage_access", r.grantedEver([], serveur)), "removed", "retirée, même hors de la fenêtre lue");
assert.equal(r.permissionLoss("perm_overlay", r.grantedEver([], serveur)), "not_yet", "jamais accordée");
assert.deepEqual(r.grantedEver(["perm_location"], null), ["perm_location"], "serveur sans 0060 : lignes lues");
assert.deepEqual(r.grantedEver(["perm_location"], serveur), ["perm_location", "perm_notifications", "perm_usage_access"]);

// --- Revue N2 : « appliqué » sur accusé ; retard jugé sur la fréquence appliquée ------
assert.deepEqual(r.cadenceApplication(5, 5), { state: "applied", effective: 5 });
assert.deepEqual(r.cadenceApplication(5, 15), { state: "pending", effective: 15 }, "pas encore pris en compte : ancienne fréquence");
assert.deepEqual(r.cadenceApplication(5, null), { state: "pending", effective: 60 }, "appli d'avant le LOT 17 : horaire");

// --- Revue N5 : fréquence de POSITION « appliquée » seulement sur accusé ---------------
const A = "00000000-0000-4000-8000-0000000000a1", B = "00000000-0000-4000-8000-0000000000b2";
assert.equal(r.locationCadenceApplication(60, [A], [{ device_id: A, applied_location_interval_sec: 60 }]), "applied");
assert.equal(r.locationCadenceApplication(60, [A], [{ device_id: A, applied_location_interval_sec: null }]), "pending",
  "appli plus ancienne (applique au moins 5 min, sans accusé) : jamais « 1 min » appliqué");
assert.equal(r.locationCadenceApplication(60, [A], [{ device_id: A, applied_location_interval_sec: 300 }]), "pending");
assert.equal(r.locationCadenceApplication(60, [A], []), "pending", "aucun état : en attente");
assert.equal(r.locationCadenceApplication(60, [A, B], [{ device_id: A, applied_location_interval_sec: 60 }]), "pending",
  "chaque appareil actif doit avoir accusé");
assert.equal(r.locationCadenceApplication(60, [], []), null, "aucun appareil actif : rien à afficher");
assert.equal(r.locationCadenceApplication(60, [A], null), null, "états illisibles : rien à affirmer");
// Relevé sans changement (pas de nouvelle ligne) : l'accusé fait foi.
assert.equal(r.lastReportAt("2026-12-01T10:00:00Z", "2026-12-01T10:05:00Z"), "2026-12-01T10:05:00Z");
assert.equal(r.lastReportAt("2026-12-01T10:06:00Z", "2026-12-01T10:05:00Z"), "2026-12-01T10:06:00Z");
assert.equal(r.lastReportAt(null, null), null);
assert.equal(r.reportTiming(r.lastReportAt("2026-12-01T13:00:00Z", "2026-12-01T14:20:00Z"), 15, read).late, false, "relevé inchangé : pas « en retard »");

console.log("check-reports : OK");
