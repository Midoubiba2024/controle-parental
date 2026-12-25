// Test unitaire (sans dépendance de test) de src/lib/reports.ts — LOT 17 (#40, #37).
// Fréquence des relevés (choix, personnalisé, bornes du serveur), consommation,
// « dernier relevé · prochain vers … », âge de l'état affiché, autorisation
// « pas encore accordée » vs « retirée ». LOT 30 : « direct » (console ouverte).
// Données fictives.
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

// --- LOT 30 : « direct » (console ouverte, relevé environ chaque minute) ----------------
assert.equal(r.BEAT_MS, 30_000, "un battement toutes les 30 s (valable 90 s sur le serveur)");
assert.equal(r.DIRECT_IDLE_MS, 600_000, "arrêt après 10 min sans geste");
const T = Date.parse("2026-12-25T10:00:00Z");
const at = (sec) => new Date(T + sec * 1000).toISOString();
/** Battement [sec] secondes après l'ouverture ; relevé, signe de vie et déclaration de l'appareil A en secondes. */
const beat = (sec, { report = null, seen = null, ack = -900 } = {}) => ({
  valid_ms: 90_000, server_now: at(sec),
  devices: [{
    device_id: A, last_report_at: report == null ? null : at(report), last_seen_at: seen == null ? null : at(seen),
    ...(ack === undefined ? {} : { direct_ack_at: ack == null ? null : at(ack) }),
  }],
});

// Réponses inutilisables : fonction absente, réseau simulé, autre forme.
for (const vide of [null, undefined, [], {}, "", 0, { valid_ms: 90_000 }, { valid_ms: 90_000, server_now: "?", devices: [] }]) {
  assert.equal(r.parseBeat(vide), null, `réponse inutilisable : ${JSON.stringify(vide)}`);
}
assert.ok(r.parseBeat(beat(0)));

// L'horloge du navigateur est fausse de 3 h : elle ne change rien à ce que l'on dit.
const NAV = 3 * 3600_000;
let d = r.DIRECT_OFF;
const recu = (sec, o) => { d = r.afterBeat(d, beat(sec, o), T + sec * 1000 + NAV); };
const vue = () => r.directView(d, A);
assert.equal(vue(), "none", "aucun battement : la pastille garde son texte");

// Appli à jour : demandé, puis en direct dès qu'un relevé arrive, puis plus rien n'arrive.
recu(0, { report: -480, seen: -20 });
assert.equal(vue(), "waiting", "à l'ouverture : le relevé d'il y a 8 min n'est pas du direct");
recu(30, { report: -480, seen: -20 });
assert.equal(vue(), "waiting");
recu(60, { report: 41, seen: 41 });
assert.equal(vue(), "live", "premier relevé arrivé depuis l'ouverture");
for (let s = 90; s <= 270; s += 30) recu(s, { report: 41, seen: 41 });
assert.equal(vue(), "live", "3 min 49 s : dans la marge (1 min + 3 min)");
recu(300, { report: 41, seen: 41 });
assert.equal(vue(), "silent", "des relevés arrivaient, plus rien depuis 4 min : jamais « rien reçu », jamais « chaque minute »");
assert.equal(r.directView(d, B), "none", "autre appareil : rien à en dire");

// Appli trop ancienne : rien de déclaré ET signe de vie depuis l'ouverture, vu à un battement précédent.
d = r.DIRECT_OFF;
recu(0, { report: -480, seen: -20, ack: null });
recu(30, { report: -480, seen: -20, ack: null });
assert.equal(vue(), "waiting", "aucun signe de vie depuis l'ouverture : on n'accuse pas l'appli");
recu(60, { report: -480, seen: 55, ack: null });
assert.equal(vue(), "waiting", "signe de vie tout juste vu : l'appli a le temps de se déclarer");
recu(90, { report: -480, seen: 55, ack: null });
assert.equal(vue(), "too_old");
recu(120, { report: 110, seen: 110, ack: null });
assert.equal(vue(), "too_old", "un relevé à la fréquence habituelle n'est pas du direct");
recu(150, { report: 110, seen: 110, ack: 140 });
assert.equal(vue(), "live", "appli mise à jour pendant ce temps : elle s'est déclarée");
recu(180, { report: 110, seen: 110, ack: undefined });
assert.notEqual(vue(), "too_old", "déclaration absente de la réponse : rien sur la version");

// Téléphone appairé console ouverte : il se déclare après son premier relevé, sans être accusé.
d = r.DIRECT_OFF;
recu(0, { ack: null });
recu(30, { report: 25, seen: 22, ack: null });
assert.equal(vue(), "waiting");
recu(60, { report: 25, seen: 22, ack: 38 });
assert.equal(vue(), "live");

// Page cachée plus longtemps que la validité : nouveau direct. Moins longtemps : il continue.
d = r.DIRECT_OFF;
recu(0, { report: -480 }); recu(30, { report: 20 });
recu(100, { report: 20 });
assert.equal(d.since, T, "70 s sans battement : encore valable, le direct continue");
recu(300, { report: 20 });
assert.equal(d.since, T + 300_000, "200 s sans battement : le téléphone est revenu à sa fréquence");
assert.equal(vue(), "waiting");

// Battements qui échouent (réseau du parent) : au-delà de la validité, plus rien n'est affirmé.
const dernier = T + 300_000 + NAV;
assert.equal(r.expireDirect(d, dernier + 90_000), d);
assert.equal(r.expireDirect(d, dernier + 90_001), r.DIRECT_OFF);
assert.equal(r.expireDirect(r.DIRECT_PAUSED, dernier), r.DIRECT_OFF, "reprise après une pause, réseau coupé");
assert.equal(r.directView(r.DIRECT_PAUSED, A), "paused");

// --- Ce que dit la pastille : âge, couleur, seconde ligne ---------------------------------
/** [lu] : lecture des données, [heure] : heure du navigateur (secondes après T) ; relevé d'il y a 8 min, toutes les 15 min. */
const pastille = ({ dernier = -480, toutes = 15, lu = 0, heure = lu } = {}) =>
  r.pillState(d, A, at(dernier), toutes, T + lu * 1000, T + heure * 1000);
d = r.DIRECT_OFF;
assert.deepEqual(pastille(), { reportAtMs: T - 480_000, fresh: true, line: "next", nextAtMs: T + 420_000 });
assert.deepEqual(pastille({ heure: 419 }).nextAtMs, T + 420_000);
assert.deepEqual(pastille({ heure: 420 }), { reportAtMs: T - 480_000, fresh: true, line: "soon", nextAtMs: null },
  "données pas encore relues, heure prévue passée : aucune heure annoncée");
assert.deepEqual([pastille({ heure: 601 }).line, pastille({ heure: 601 }).fresh], ["soon", false],
  "relevé d'il y a 18 min à l'écran, pour 15 : plus vert, sans dire que le téléphone est en retard (pas relu)");
assert.deepEqual(pastille({ dernier: -1081 }), { reportAtMs: T - 1_081_000, fresh: false, line: "late", nextAtMs: null });

// Battement valable : seules comptent SES deux heures, pas les données lues à l'ouverture ni l'horloge du navigateur.
recu(0, { report: -480 });
assert.deepEqual([pastille().line, pastille().fresh], ["waiting", true], "demandé à l'instant, relevé pas en retard");
recu(30, { report: -480 }); recu(60, { report: 41 });
assert.deepEqual(pastille({ dernier: -1200 }), { reportAtMs: T + 41_000 + NAV, fresh: true, line: "live", nextAtMs: null },
  "relevé arrivé il y a 19 s, dit à l'heure du navigateur (fausse de 3 h)");
for (let s = 90; s <= 300; s += 30) recu(s, { report: 41 });
assert.deepEqual([pastille().line, pastille().fresh], ["silent", false], "plus rien ne vient : jamais vert, même si 15 min ne sont pas passées");
// Rien reçu depuis l'ouverture : plus vert au bout de 4 min (1 min demandée, 3 min de marge)…
d = r.DIRECT_OFF;
for (let s = 0; s <= 240; s += 30) recu(s, { report: -480 });
assert.deepEqual([pastille().line, pastille().fresh], ["waiting", true]);
recu(270, { report: -480 });
assert.deepEqual([pastille().line, pastille().fresh], ["waiting", false]);
// … ni quand le relevé était déjà en retard.
d = r.DIRECT_OFF;
recu(0, { report: -1081 });
assert.deepEqual([pastille().line, pastille().fresh], ["waiting", false]);
// Appli trop ancienne : elle garde sa fréquence, la couleur aussi.
d = r.DIRECT_OFF;
recu(0, { report: -480, seen: 0, ack: null }); recu(30, { report: -480, seen: 20, ack: null }); recu(60, { report: -480, seen: 50, ack: null });
assert.deepEqual([pastille().line, pastille().fresh], ["too_old", true]);
for (let s = 90; s <= 630; s += 30) recu(s, { report: -480, seen: 50, ack: null });
assert.deepEqual([pastille().line, pastille().fresh], ["too_old", false], "18 min 30 pour 15 : en retard");
// En pause : plus de battement, l'âge et la couleur viennent des données lues.
d = r.DIRECT_PAUSED;
assert.deepEqual(pastille(), { reportAtMs: T - 480_000, fresh: true, line: "paused", nextAtMs: null });
assert.equal(pastille({ dernier: -1081 }).fresh, false);
assert.equal(pastille({ heure: 7200 }).fresh, false, "en pause depuis 2 h : plus vert");

// Relire les données ? Seulement si un relevé est plus récent que la dernière lecture.
const recuA = T + 60_000 + NAV;
assert.equal(r.hasNewReport(beat(60, { report: 41 }), recuA - 60_000, recuA), true, "relevé d'il y a 19 s, lecture d'il y a 60 s");
assert.equal(r.hasNewReport(beat(60, { report: 41 }), recuA - 10_000, recuA), false, "déjà lu il y a 10 s");
assert.equal(r.hasNewReport(beat(60), recuA - 60_000, recuA), false, "aucun relevé connu");
assert.equal(r.hasNewReport(beat(60), null, recuA), true, "rien de lu, ou lecture en échec : à lire");

// Relecture légère : les jours relus remplacent les mêmes jours, les plus anciens restent.
const jour = (j, ms) => ({ day: j, total_foreground_ms: ms });
assert.deepEqual(
  r.mergeRecentDays([jour("2026-12-25", 1), jour("2026-12-24", 2), jour("2026-12-23", 3), jour("2026-12-22", 4)],
    [jour("2026-12-26", 9), jour("2026-12-25", 8)], "2026-12-23"),
  [jour("2026-12-26", 9), jour("2026-12-25", 8), jour("2026-12-22", 4)]);
// Seules les lignes arrivées après la plus récente déjà lue sont demandées (heures du serveur, précision variable).
assert.equal(r.newestArrival([{ created_at: at(5) }, {}, { created_at: "2026-12-25T10:00:07.12+00:00" }, { created_at: "2026-12-25T10:00:07.123+00:00" }, { created_at: "2026-12-25T10:00:07+00:00" }]),
  "2026-12-25T10:00:07.123+00:00");
assert.equal(r.newestArrival([]), "", "rien de lu : tout est demandé");
assert.deepEqual(r.mergeNewest([{ id: "b", v: 1 }, { id: "a", v: 1 }], [{ id: "c", v: 2 }, { id: "b", v: 2 }], 2),
  [{ id: "c", v: 2 }, { id: "b", v: 2 }], "lignes nouvelles en tête, sans doublon, nombre borné");

console.log("check-reports : OK");
