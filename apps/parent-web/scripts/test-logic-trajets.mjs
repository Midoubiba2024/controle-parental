#!/usr/bin/env node
/* =============================================================================
   Trajets par période (observation n° 15 du parent, 27/12/2026) — essais de
   src/lib/trajets.ts : périodes (jour, semaine, mois, « de… à… », 90 jours au
   plus, jamais à venir), réponses du serveur, arrêts, trajets, TROUS jamais
   reliés, lieu d'une position par rapport aux zones du parent.
   Données fictives (famille DURAND, Léa). Lancé par npm run test:logic.
   ============================================================================= */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import ts from "typescript";

// Heure de Paris, quel que soit le réglage de la machine : un jour y dure 23, 24 ou 25 heures.
process.env.TZ = "Europe/Paris";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "logic-trajets-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

/** Transpile un module .ts PUR (imports de types seulement) et l'importe (comme test-logic.mjs). */
async function load(rel) {
  const src = readFileSync(join(root, rel), "utf8");
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  if (/^\s*import\s(?!type)/m.test(out)) throw new Error(`${rel} n'est pas pur (import à l'exécution)`);
  const file = join(work, rel.replace(/[\\/]/g, "_").replace(/\.tsx?$/, ".mjs"));
  writeFileSync(file, out);
  return import(pathToFileURL(file).href);
}

const T = await load("src/lib/trajets.ts");

const AUJOURDHUI = "2026-12-27";               // un dimanche
const MAISON = { id: "z-maison", name: "Maison", lat: 45.7772, lng: 4.8556, radiusM: 150 };
const ECOLE = { id: "z-ecole", name: "École des Tilleuls", lat: 45.7812, lng: 4.8616, radiusM: 200 };
const ZONES = [MAISON, ECOLE];

/** Position de Léa le 21 décembre 2026 à l'heure donnée (heure de Paris, HH:MM ou HH:MM:SS). */
function position(heure, lieu, o = {}) {
  const hms = heure.length === 5 ? `${heure}:00` : heure;
  const at = new Date(`2026-12-21T${hms}+01:00`).toISOString();
  return { at, ms: Date.parse(at), lat: lieu.lat, lng: lieu.lng, acc: 12, src: "periodic", dev: 0, ...o };
}
/** Une position toutes les `pas` minutes, de `de` à `a` compris, au même endroit. */
function surPlace(de, a, lieu, pas = 5) {
  const [h1, m1] = de.split(":").map(Number), [h2, m2] = a.split(":").map(Number);
  const out = [];
  for (let m = h1 * 60 + m1; m <= h2 * 60 + m2; m += pas) {
    out.push(position(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, lieu));
  }
  return out;
}
const entre = (a, b, part) => ({ lat: a.lat + (b.lat - a.lat) * part, lng: a.lng + (b.lng - a.lng) * part });
const heure = (iso) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
/** Une étape en une ligne lisible : « arrêt 07:00-08:00 Maison ». */
const lire = (s) => (s.kind === "point"
  ? `position ${heure(s.at)}${s.to && s.to !== s.at ? `-${heure(s.to)}` : ""}${s.zone ? ` ${s.zone.name}` : ""}`
  : `${{ stop: "arrêt", move: "trajet", gap: "trou" }[s.kind]} ${heure(s.from)}-${heure(s.to)}${s.zone ? ` ${s.zone.name}` : ""}`);

/* ------------------------------- Périodes --------------------------------- */

test("jour, semaine du lundi au dimanche, mois entier", () => {
  assert.deepEqual(T.periodOf("day", AUJOURDHUI), { kind: "day", from: "2026-12-27", to: "2026-12-27" });
  assert.deepEqual(T.periodOf("week", AUJOURDHUI), { kind: "week", from: "2026-12-21", to: "2026-12-27" }, "le dimanche termine la semaine");
  assert.deepEqual(T.periodOf("week", "2026-12-21"), { kind: "week", from: "2026-12-21", to: "2026-12-27" }, "le lundi la commence");
  assert.deepEqual(T.periodOf("week", "2026-12-30"), { kind: "week", from: "2026-12-28", to: "2027-01-03" }, "à cheval sur deux années");
  assert.deepEqual(T.periodOf("month", AUJOURDHUI), { kind: "month", from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(T.periodOf("month", "2028-02-10"), { kind: "month", from: "2028-02-01", to: "2028-02-29" }, "février d'une année bissextile");
});

test("flèches : jour, semaine ou mois précédent et suivant", () => {
  const jour = T.periodOf("day", "2026-11-01");
  assert.deepEqual(T.shiftPeriod(jour, -1), T.periodOf("day", "2026-10-31"));
  assert.deepEqual(T.shiftPeriod(jour, 1), T.periodOf("day", "2026-11-02"));
  assert.deepEqual(T.shiftPeriod(T.periodOf("week", AUJOURDHUI), -1), { kind: "week", from: "2026-12-14", to: "2026-12-20" });
  assert.deepEqual(T.shiftPeriod(T.periodOf("month", "2027-01-15"), -1), T.periodOf("month", "2026-12-01"), "de janvier à décembre");
  assert.deepEqual(T.shiftPeriod(T.periodOf("month", "2027-01-31"), 1), { kind: "month", from: "2027-02-01", to: "2027-02-28" }, "du 31 janvier à février, sans sauter un mois");
});

test("changement d'heure : les jours se comptent au calendrier", () => {
  assert.equal(T.addDays("2026-10-24", 1), "2026-10-25");
  assert.equal(T.addDays("2026-10-25", 1), "2026-10-26", "le jour de 25 heures ne compte que pour un");
  assert.equal(T.addDays("2026-03-29", 1), "2026-03-30", "ni celui de 23 heures pour zéro");
  assert.equal(T.daysInclusive("2026-10-20", "2026-10-30"), 11);
  assert.deepEqual(T.periodBounds(T.periodOf("day", "2026-10-25")),
    { from: "2026-10-24T22:00:00.000Z", to: "2026-10-25T23:00:00.000Z" }, "de minuit à minuit, heure locale : 25 heures ce jour-là");
  assert.deepEqual(T.periodBounds(T.periodOf("week", AUJOURDHUI)),
    { from: "2026-12-20T23:00:00.000Z", to: "2026-12-27T23:00:00.000Z" }, "le dernier jour est compris en entier");
});

test("jamais une période à venir, jamais au-delà de 90 jours", () => {
  assert.equal(T.oldestDay(AUJOURDHUI), "2026-09-29", "90 jours, aujourd'hui compris");
  assert.equal(T.daysInclusive(T.oldestDay(AUJOURDHUI), AUJOURDHUI), 90);
  assert.equal(T.canShift(T.periodOf("day", AUJOURDHUI), 1, AUJOURDHUI), false, "pas de lendemain");
  assert.equal(T.canShift(T.periodOf("day", "2026-12-26"), 1, AUJOURDHUI), true);
  assert.equal(T.canShift(T.periodOf("week", AUJOURDHUI), 1, AUJOURDHUI), false, "pas de semaine prochaine");
  assert.equal(T.canShift(T.periodOf("month", "2026-11-10"), 1, AUJOURDHUI), true, "décembre est commencé");
  assert.equal(T.canShift(T.periodOf("month", AUJOURDHUI), 1, AUJOURDHUI), false, "janvier ne l'est pas");
  assert.equal(T.canShift(T.periodOf("day", "2026-09-29"), -1, AUJOURDHUI), false, "pas plus loin que le 90e jour");
  assert.equal(T.canShift(T.periodOf("day", "2026-09-30"), -1, AUJOURDHUI), true);
  assert.equal(T.canShift(T.periodOf("month", "2026-10-05"), -1, AUJOURDHUI), true, "fin septembre est encore dans les 90 jours");
  assert.equal(T.canShift(T.periodOf("month", "2026-09-30"), -1, AUJOURDHUI), false, "août ne l'est plus");
});

test("« de… à… » : deux jours passés, dans l'ordre, 90 jours au plus", () => {
  assert.equal(T.checkCustom("2026-12-01", "2026-12-27", AUJOURDHUI), null);
  assert.equal(T.checkCustom("2026-09-29", "2026-12-27", AUJOURDHUI), null, "90 jours tout juste");
  assert.equal(T.checkCustom("2026-09-28", "2026-12-27", AUJOURDHUI), "too_old", "91 jours");
  assert.equal(T.checkCustom("2026-12-20", "2026-12-28", AUJOURDHUI), "future", "demain n'a pas eu lieu");
  assert.equal(T.checkCustom("2027-01-02", "2027-01-05", AUJOURDHUI), "future");
  assert.equal(T.checkCustom("2026-12-20", "2026-12-10", AUJOURDHUI), "order");
  assert.equal(T.checkCustom("", "2026-12-10", AUJOURDHUI), "invalid", "champ vide");
  assert.equal(T.checkCustom("2026-02-31", "2026-12-10", AUJOURDHUI), "invalid", "date qui n'existe pas");
  assert.equal(T.isDayKey("2026-12-27"), true);
  assert.equal(T.isDayKey("27/12/2026"), false);
});

test("période plus longue que la conservation : premier jour encore gardé", () => {
  const mois = T.periodOf("month", AUJOURDHUI);
  assert.deepEqual(T.retentionGap(mois, 7, AUJOURDHUI), { firstKept: "2026-12-20" }, "7 jours gardés : rien avant le 20");
  assert.equal(T.retentionGap(mois, 30, AUJOURDHUI), null, "30 jours gardés : tout décembre est là");
  assert.deepEqual(T.retentionGap(T.periodOf("month", "2026-11-15"), 30, AUJOURDHUI), { firstKept: "2026-11-27" });
  assert.equal(T.retentionGap(T.periodOf("day", "2026-12-20"), 7, AUJOURDHUI), null, "le premier jour gardé n'est pas « avant »");
  assert.equal(T.retentionGap(T.periodOf("month", "2026-10-01"), 90, AUJOURDHUI), null);
});

test("période qui contient aujourd'hui : relue quand une position arrive, sans excès", () => {
  assert.equal(T.periodIsLive(T.periodOf("day", AUJOURDHUI), AUJOURDHUI), true, "aujourd'hui");
  assert.equal(T.periodIsLive(T.periodOf("week", AUJOURDHUI), AUJOURDHUI), true, "la semaine en cours");
  assert.equal(T.periodIsLive(T.periodOf("month", AUJOURDHUI), AUJOURDHUI), true, "le mois en cours");
  assert.equal(T.periodIsLive(T.periodOf("day", "2026-12-26"), AUJOURDHUI), false, "hier est terminé : rien n'y arrivera plus");
  assert.equal(T.periodIsLive({ kind: "custom", from: "2026-12-01", to: "2026-12-26" }, AUJOURDHUI), false);
  assert.equal(T.periodIsLive({ kind: "custom", from: "2026-12-01", to: AUJOURDHUI }, AUJOURDHUI), true);

  const lue = Date.parse("2026-12-27T16:00:00+01:00");
  // Un jour (toutes les positions) : jamais plus d'une lecture par 30 secondes.
  assert.equal(T.liveRereadDelayMs(0, lue, lue + 5_000), 25_000, "position arrivée 5 s après la lecture : on attend la fin des 30 s");
  assert.equal(T.liveRereadDelayMs(0, lue, lue + 10 * 60_000), 2_000, "lecture ancienne : relue presque tout de suite");
  assert.equal(T.liveRereadDelayMs(0, lue, lue + 29_500), 2_000, "jamais moins de 2 s : plusieurs positions arrivent souvent ensemble");
  // Une semaine (une position par 5 minutes) ou plus : pas plus souvent que le pas d'allègement.
  assert.equal(T.liveRereadDelayMs(300, lue, lue + 60_000), 4 * 60_000, "semaine : une lecture par 5 minutes au plus");
  assert.equal(T.liveRereadDelayMs(2700, lue, lue + 60_000), 44 * 60_000, "trois mois : une lecture par 45 minutes au plus");
});

/* --------------------------- Réponses du serveur --------------------------- */

test("jours : une réponse inattendue vaut « serveur pas encore à jour »", () => {
  assert.equal(T.parseDays(null), null, "fonction absente : la page garde son fonctionnement d'avant");
  assert.equal(T.parseDays({ code: "PGRST202" }), null);
  assert.equal(T.parseDays("oups"), null);
  assert.deepEqual(T.parseDays([]), [], "aucune position : liste vide, pas une panne");
});

test("jours : du plus récent au plus ancien, nombre parfois absent", () => {
  const jours = T.parseDays([
    { day: "2026-12-20", count: null, first_at: "2026-12-20T07:00:00+00:00", last_at: "2026-12-20T18:00:00+00:00" },
    { day: "2026-12-27", count: 96, first_at: "2026-12-26T23:10:00+00:00", last_at: "2026-12-27T10:00:00+00:00" },
    { day: "pas un jour", count: 3 }, null, 12,
    { day: "2026-12-25", count: "beaucoup", first_at: "?", last_at: null },
  ]);
  assert.deepEqual(jours.map((j) => j.day), ["2026-12-27", "2026-12-25", "2026-12-20"]);
  assert.deepEqual(jours[0], { day: "2026-12-27", count: 96, firstAt: "2026-12-26T23:10:00+00:00", lastAt: "2026-12-27T10:00:00+00:00" });
  assert.deepEqual(jours[1], { day: "2026-12-25", count: null, firstAt: null, lastAt: null }, "valeurs illisibles : jour gardé, sans nombre ni heures");
  assert.equal(jours[2].count, null, "jour ancien : listé, non compté");
});

test("période : points lisibles seulement, dans l'ordre du temps", () => {
  assert.equal(T.parseTrack(null), null);
  assert.equal(T.parseTrack([]), null);
  assert.equal(T.parseTrack({ step_sec: 0 }), null, "sans la liste des points");
  const lu = T.parseTrack({ step_sec: 300, truncated: false, devices: ["d-telephone", "d-tablette"], points: [
    { t: "2026-12-21T08:05:00+00:00", lat: 45.78, lng: 4.86, acc: 12.5, src: "periodic", dev: 1 },
    { t: "2026-12-21T08:00:00+00:00", lat: 45.77, lng: 4.85, acc: null, src: "on_demand", dev: 0 },
    { t: "jamais", lat: 45.77, lng: 4.85 }, { t: "2026-12-21T08:10:00+00:00", lat: 95, lng: 4.85 },
    { t: "2026-12-21T08:10:00+00:00", lat: "45", lng: 4.85 }, null,
    { t: "2026-12-21T08:12:00+00:00", lat: 45.77, lng: 4.85, src: "inconnue", dev: -1 },
  ] });
  assert.equal(lu.stepSec, 300);
  assert.equal(lu.truncated, false);
  assert.deepEqual(lu.points.map((p) => [p.at.slice(11, 16), p.src, p.dev, p.acc]),
    [["08:00", "on_demand", 0, null], ["08:05", "periodic", 1, 12.5], ["08:12", "periodic", 0, null]]);
  assert.equal(lu.points[0].ms, Date.parse("2026-12-21T08:00:00Z"));
  assert.deepEqual(T.byDevice(lu).map((g) => [g.device, g.points.length]), [["d-telephone", 2], ["d-tablette", 1]],
    "deux appareils : deux suites de positions, jamais mêlées");
  assert.equal(T.parseTrack({ points: [], truncated: true }).truncated, true);
});

/* ------------------------------ Lieu d'un point ---------------------------- */

test("distance : 0,001° de latitude font environ 111 m", () => {
  const d = T.distanceM({ lat: 45.777, lng: 4.855 }, { lat: 45.778, lng: 4.855 });
  assert.ok(d > 110 && d < 112, `${d} m`);
  assert.equal(T.distanceM(MAISON, MAISON), 0);
});

test("lieu : dans une zone, sinon à quelle distance de la plus proche", () => {
  assert.deepEqual(T.placeOf({ lat: 45.7775, lng: 4.8558 }, ZONES), { kind: "inside", zone: MAISON });
  const dehors = T.placeOf({ lat: 45.7790, lng: 4.8556 }, ZONES);
  assert.equal(dehors.kind, "near");
  assert.equal(dehors.zone.name, "Maison");
  assert.ok(Math.abs(dehors.distanceM - 200) < 2, `à ${dehors.distanceM} m de Maison`);
  assert.equal(T.placeOf({ lat: 45.7810, lng: 4.8610 }, ZONES).zone.name, "École des Tilleuls");
  assert.equal(T.placeOf(MAISON, []), null, "aucune zone définie : rien à dire");
  // Deux zones qui se recouvrent : celle dont le centre est le plus proche.
  const grande = { id: "z-quartier", name: "Quartier", lat: 45.7780, lng: 4.8560, radiusM: 2000 };
  assert.equal(T.placeOf({ lat: 45.7773, lng: 4.8556 }, [grande, MAISON]).zone.name, "Maison");
  assert.deepEqual(T.roundDistance(123.4), { unit: "m", value: 120 });
  assert.deepEqual(T.roundDistance(3), { unit: "m", value: 10 }, "jamais « à 0 m »");
  assert.deepEqual(T.roundDistance(1234), { unit: "km", value: 1.2 });
  assert.deepEqual(T.roundDistance(997), { unit: "km", value: 1 }, "jamais « 1 000 m »");
});

/* ------------------------- Arrêts, trajets et trous ------------------------- */

test("silence qui fait un trou : selon le rythme du téléphone et l'allègement", () => {
  assert.equal(T.gapThresholdMs(0, 900), 45 * 60_000, "une position par quart d'heure : trou après 45 minutes");
  assert.equal(T.gapThresholdMs(0, 60), 20 * 60_000, "une par minute : 20 minutes au moins");
  assert.equal(T.gapThresholdMs(0, null), 45 * 60_000, "rythme inconnu : comme un quart d'heure");
  assert.equal(T.gapThresholdMs(2700, 900), 90 * 60_000, "trois mois (une position par 45 minutes) : 1 h 30");
  assert.equal(T.gapThresholdMs(300, 21_600), 18 * 3_600_000, "une position toutes les 6 heures : 18 heures");
});

test("une journée d'école : arrêts nommés, trajets, et le trou de midi écrit tel quel", () => {
  const points = [
    ...surPlace("07:00", "08:00", MAISON),
    position("08:05", entre(MAISON, ECOLE, 0.3)), position("08:10", entre(MAISON, ECOLE, 0.7)),
    ...surPlace("08:15", "12:10", ECOLE),
    // Aucune position de 12:10 à 13:30 (téléphone éteint à la cantine).
    ...surPlace("13:30", "16:30", ECOLE),
    position("16:35", entre(ECOLE, MAISON, 0.5)),
    ...surPlace("16:40", "18:00", MAISON),
  ];
  const etapes = T.stepsOf(points, { gapMs: T.gapThresholdMs(0, 300), zones: ZONES });
  assert.deepEqual(etapes.map(lire), [
    "arrêt 07:00-08:00 Maison",
    "trajet 08:00-08:15",
    "arrêt 08:15-12:10 École des Tilleuls",
    "trou 12:10-13:30",
    "arrêt 13:30-16:30 École des Tilleuls",
    "trajet 16:30-16:40",
    "arrêt 16:40-18:00 Maison",
  ]);
  const trou = etapes[3];
  assert.equal(trou.ms, 80 * 60_000, "1 h 20 sans position");
  assert.equal(etapes[0].count, 13);
  assert.equal(etapes[0].ms, 60 * 60_000);
  assert.deepEqual(etapes[1].path.length, 4, "le trajet part de la maison et arrive à l'école : 4 positions");
  // Sur la carte : un trait par suite de positions, jamais par-dessus le trou.
  const traits = T.runsOf(points, T.gapThresholdMs(0, 300));
  assert.equal(traits.length, 2);
  assert.equal(heure(traits[0].at(-1).at), "12:10");
  assert.equal(heure(traits[1][0].at), "13:30");
});

test("un arrêt demande 5 minutes ; hors de toute zone il n'a pas de nom", () => {
  assert.equal(T.STOP_MIN_MS, 5 * 60_000);
  const parc = { lat: 45.7900, lng: 4.8700 };
  const points = [
    ...surPlace("14:00", "14:30", parc),
    position("14:32", entre(parc, MAISON, 0.5)),
    position("14:34", MAISON),
    position("14:38", MAISON),
  ];
  assert.deepEqual(T.stepsOf(points, { gapMs: 20 * 60_000, zones: ZONES }).map(lire), ["arrêt 14:00-14:30", "trajet 14:30-14:38"],
    "4 minutes à la maison : on ne sait pas encore si Léa s'y arrête");
  assert.deepEqual(T.stepsOf([...points, position("14:39", MAISON)], { gapMs: 20 * 60_000, zones: ZONES }).map(lire),
    ["arrêt 14:00-14:30", "trajet 14:30-14:34", "arrêt 14:34-14:39 Maison"], "5 minutes : c'est un arrêt, et le trajet s'arrête à son début");
});

test("P17 — un arrêt de 5 minutes est vu avec des positions toutes les 2 minutes ; aucun arrêt n'est inventé toutes les 15 minutes", () => {
  const parc = { lat: 45.7900, lng: 4.8700 };
  // Positions toutes les 2 minutes : départ du parc, arrêt de 6 min (≥ 5 min) à la maison, puis reprise vers l'école.
  const dense = [
    position("08:00", parc),
    position("08:02", entre(parc, MAISON, 0.5)),
    position("08:04", MAISON),
    position("08:06", MAISON),
    position("08:08", MAISON),
    position("08:09", MAISON),
    position("08:11", entre(MAISON, ECOLE, 0.5)),
    position("08:13", ECOLE),
  ];
  assert.deepEqual(T.stepsOf(dense, { gapMs: T.gapThresholdMs(0, 120), zones: ZONES }).map(lire), [
    "trajet 08:00-08:04",
    "arrêt 08:04-08:09 Maison",
    "trajet 08:09-08:13",
  ], "un arrêt de 5 minutes est vu avec des positions toutes les 2 minutes");
  assert.equal(T.typicalIntervalMinutes(dense, T.gapThresholdMs(0, 120), 120, 0), 2);

  // Positions toutes les 15 minutes : un passage unique à la maison n'invente jamais un arrêt.
  const espace = [
    position("08:00", parc),
    position("08:15", MAISON),
    position("08:30", ECOLE),
  ];
  assert.deepEqual(T.stepsOf(espace, { gapMs: T.gapThresholdMs(0, 900), zones: ZONES }).map(lire), [
    "trajet 08:00-08:30",
  ], "aucun arrêt n'est inventé avec une seule position toutes les 15 minutes");
  assert.equal(T.typicalIntervalMinutes(espace, T.gapThresholdMs(0, 900), 900, 0), 15);
  // Une seule position dans la journée : repli sur le réglage de fréquence.
  assert.equal(T.typicalIntervalMinutes([position("08:00", MAISON)], T.gapThresholdMs(0, 900), 900, 0), 15);
  // Deux appareils entrelacés toutes les 15 min chacun : l'écart habituel reste 15 min, pas 1 min.
  const deuxAppareils = [
    position("08:00", MAISON, { dev: 0 }), position("08:01", ECOLE, { dev: 1 }),
    position("08:15", MAISON, { dev: 0 }), position("08:16", ECOLE, { dev: 1 }),
  ];
  assert.equal(T.typicalIntervalMinutes(deuxAppareils, T.gapThresholdMs(0, 900), 900, 0), 15);
});

test("position isolée, puis plus rien : une position et des trous, jamais un trajet inventé", () => {
  const points = [position("10:02", MAISON, { src: "on_demand", acc: 8 }), position("14:30", ECOLE, { src: "on_demand" }),
    position("14:33", ECOLE, { src: "on_demand" })];
  const etapes = T.stepsOf(points, { gapMs: T.gapThresholdMs(0, null), zones: ZONES });
  assert.deepEqual(etapes.map(lire), ["position 10:02 Maison", "trou 10:02-14:30", "position 14:30-14:33 École des Tilleuls"]);
  assert.equal(etapes[0].src, "on_demand");
  assert.equal(etapes[0].acc, 8);
  assert.equal(etapes[2].kind, "point", "3 minutes sur place n'est pas un arrêt (seuil 5 min)");
  assert.equal(etapes[2].ms, 3 * 60_000);
  assert.deepEqual(T.stepsOf([], { gapMs: 1 }), [], "aucune position : aucune étape");
});

test("D10 — seuil d'arrêt appliqué à toutes les branches : 4 min 59 = position, 5 min 00 = arrêt, aucun trajet inventé", () => {
  const court = T.stepsOf([position("10:00:00", MAISON), position("10:04:59", MAISON)], { gapMs: 20 * 60_000, zones: ZONES });
  assert.equal(court.length, 1);
  assert.equal(court[0].kind, "point", "4 min 59 au même endroit n'est pas un arrêt");
  assert.equal(court[0].ms, 299_000);
  assert.equal(court[0].zone?.name, "Maison");
  assert.equal(court.filter((s) => s.kind === "stop").length, 0);
  assert.equal(court.filter((s) => s.kind === "move").length, 0);

  const pile = T.stepsOf([position("10:00:00", MAISON), position("10:05:00", MAISON)], { gapMs: 20 * 60_000, zones: ZONES });
  assert.equal(pile.length, 1);
  assert.equal(pile[0].kind, "stop", "5 min 00 au même endroit est un arrêt");
  assert.equal(pile[0].ms, 300_000);
  assert.equal(pile[0].zone?.name, "Maison");
});

test("positions imprécises : l'enfant qui ne bouge pas ne fait pas de trajets", () => {
  // Précision « Équilibrée », parfois ±120 m : les positions sautent de 180 m autour de la maison.
  const flou = (h, n) => position(h, { lat: MAISON.lat + (n % 2 ? 0.0016 : 0), lng: MAISON.lng }, { acc: 120 });
  const points = ["20:00", "20:15", "20:30", "20:45", "21:00"].map(flou);
  assert.deepEqual(T.stepsOf(points, { gapMs: 45 * 60_000, zones: ZONES }).map(lire), ["arrêt 20:00-21:00 Maison"]);
  // Les mêmes sauts avec des positions précises (±12 m) sont de vrais déplacements.
  const net = points.map((p) => ({ ...p, acc: 12 }));
  assert.deepEqual(T.stepsOf(net, { gapMs: 45 * 60_000, zones: ZONES }).map((s) => s.kind), ["move"]);
});

test("deux arrêts au même endroit, séparés par un trou, restent deux arrêts", () => {
  const points = [...surPlace("09:00", "09:30", MAISON, 15), ...surPlace("12:00", "12:30", MAISON, 15)];
  assert.deepEqual(T.stepsOf(points, { gapMs: 45 * 60_000, zones: ZONES }).map(lire),
    ["arrêt 09:00-09:30 Maison", "trou 09:30-12:00", "arrêt 12:00-12:30 Maison"]);
});

/* ---------------------------- Position demandée ----------------------------- */

test("réponse à « Demander la position » : la position à la demande relevée depuis", () => {
  const fix = (at, source, id) => ({ id, captured_at: `2026-12-27T${at}Z`, source });
  const fixes = [fix("14:32:10", "on_demand", "reponse"), fix("14:31:00", "periodic", "reguliere"),
    fix("11:00:00", "on_demand", "du matin"), fix("14:33:00", "sos", "sos")];
  assert.equal(T.locateAnswer(fixes, "2026-12-27T14:31:50Z").id, "reponse");
  assert.equal(T.locateAnswer(fixes, "2026-12-27T14:33:30Z").id, "reponse", "horloge du téléphone en retard de moins de 2 minutes");
  assert.equal(T.locateAnswer(fixes, "2026-12-27T14:40:00Z"), null, "pas encore arrivée : jamais celle d'une demande plus ancienne");
  assert.equal(T.locateAnswer([fix("14:32:10", "periodic", "x")], "2026-12-27T14:31:50Z"), null, "une position régulière n'est pas la réponse");
  assert.equal(T.locateAnswer(fixes, "?"), null);
  assert.equal(T.locateAnswer([...fixes, fix("14:32:40", "on_demand", "seconde")], "2026-12-27T14:31:50Z").id, "seconde", "la plus récente");
});

test("réponse à « Demander la position » : la lecture part de deux minutes avant la demande", () => {
  assert.equal(T.locateSince("2026-12-27T14:31:50Z"), "2026-12-27T14:29:50.000Z");
  assert.equal(T.locateSince("?"), null);
});

/* ------------------------ Zones et volume gardé ------------------------------ */

test("zones du parent : seules les zones actives servent à nommer un lieu", () => {
  const zone = (name, enabled) => ({ id: name, name, center_lat: 45.7772, center_lng: 4.8556, radius_m: 150, enabled });
  assert.deepEqual(T.zoneRefs([zone("Maison", true), zone("Ancienne école", false)]),
    [{ id: "Maison", name: "Maison", lat: 45.7772, lng: 4.8556, radiusM: 150 }]);
});

test("positions gardées : fréquence serrée et longue conservation font beaucoup de lignes", () => {
  assert.equal(T.positionsKept(90, 60), 130_000, "une par minute pendant 90 jours (129 600, arrondi au millier)");
  assert.equal(T.positionsKept(90, 300), 26_000);
  assert.equal(T.positionsKept(30, 900), 3_000, "le réglage conseillé : un quart d'heure, 30 jours");
  assert.equal(T.positionsKept(7, 60), 10_000);
  assert.ok(T.positionsKept(90, 300) >= T.VOLUME_WARN, "5 minutes sur 90 jours : annoncé au parent");
  assert.ok(T.positionsKept(90, 900) < T.VOLUME_WARN, "un quart d'heure sur 90 jours : rien à annoncer");
  assert.ok(T.positionsKept(7, 60) < T.VOLUME_WARN);
  assert.equal(T.positionsKept(30, 0), 0, "fréquence illisible : aucun chiffre inventé");
});

/* ----------------------- P18 — Historique des trajets ----------------------- */

test("P18 — tripsFromTrack extrait les trajets avec zones départ/arrivée, durée et distance, du plus récent au plus ancien", () => {
  const points = [
    ...surPlace("07:00", "08:00", MAISON),
    position("08:05", entre(MAISON, ECOLE, 0.3)),
    position("08:10", entre(MAISON, ECOLE, 0.7)),
    ...surPlace("08:15", "12:10", ECOLE),
    // Trou de 12:10 à 13:30 : aucun trajet inventé.
    ...surPlace("13:30", "16:30", ECOLE),
    position("16:35", entre(ECOLE, MAISON, 0.5)),
    ...surPlace("16:40", "18:00", MAISON),
  ];
  const track = { stepSec: 0, truncated: false, devices: ["d-1"], points };
  const trajets = T.tripsFromTrack(track, { cadenceSec: 300, zones: ZONES });
  assert.equal(trajets.length, 2, "deux trajets, aucun inventé sur le trou");
  // Du plus récent au plus ancien : retour (16:30-16:40), puis aller (08:00-08:15).
  assert.equal(heure(trajets[0].from), "16:30");
  assert.equal(heure(trajets[0].to), "16:40");
  assert.equal(trajets[0].ms, 10 * 60_000);
  assert.equal(trajets[0].fromZone?.name, "École des Tilleuls");
  assert.equal(trajets[0].toZone?.name, "Maison");
  assert.ok(trajets[0].distanceM > 600 && trajets[0].distanceM < 700, `distance retour ~640 m (obtenu ${trajets[0].distanceM})`);

  assert.equal(heure(trajets[1].from), "08:00");
  assert.equal(heure(trajets[1].to), "08:15");
  assert.equal(trajets[1].fromZone?.name, "Maison");
  assert.equal(trajets[1].toZone?.name, "École des Tilleuls");
  assert.equal(trajets[1].day, "2026-12-21");
  assert.equal(T.pathDistanceM([MAISON, ECOLE]), T.distanceM(MAISON, ECOLE));
});
