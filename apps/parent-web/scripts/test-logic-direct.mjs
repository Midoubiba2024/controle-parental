#!/usr/bin/env node
/* =============================================================================
   Observation n° 2 du 27/12/2026 — « envois plus rapides, sans nouvel APK ».
   Logique PURE du battement de l'application parent (src/lib/reports.ts : nextBeat)
   et du signal « quelque chose part vers le téléphone » (src/lib/sendSignal.ts).
   Lancé avec les autres essais de logique : npm run test:logic. Compatible Node 20.

   L'horloge est INJECTÉE : aucune attente réelle. La seconde partie fait tourner
   ensemble, seconde par seconde, l'application parent (le vrai nextBeat), le
   serveur et le téléphone (deux modèles, écrits d'après le code : voir plus bas),
   pour calculer en combien de temps une commande est relevée, avant et après ce
   lot, et quand la relève rapide s'arrête. Ce sont des délais CALCULÉS, téléphone
   éveillé et connecté, sans le temps du réseau : aucun téléphone n'est mesuré ici.
   ============================================================================= */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "logic-direct-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

/** Transpile un module .ts PUR (imports de types seulement) et l'importe. */
async function load(rel) {
  const src = readFileSync(join(root, rel), "utf8");
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  if (/^\s*import\s(?!type)/m.test(out)) throw new Error(`${rel} n'est pas pur (import à l'exécution)`);
  const file = join(work, rel.replace(/[\\/]/g, "_").replace(/\.tsx?$/, ".mjs"));
  writeFileSync(file, out);
  return import(pathToFileURL(file).href);
}

const R = await load("src/lib/reports.ts");
const S = await load("src/lib/sendSignal.ts");

const SEC = 1000;
const MIN = 60 * SEC;
const AILLEURS = false;   // une page autre que « Règles d'accès »
const REGLES = true;      // la page « Règles d'accès »

/* ------------------------------ Réglages --------------------------------- */

test("réglages : 2 minutes sans geste pour la relève rapide, 10 minutes pour tout le direct", () => {
  assert.equal(R.FAST_IDLE_MS, 2 * MIN);
  assert.equal(R.DIRECT_IDLE_MS, 10 * MIN);
  assert.equal(R.BEAT_MS, 30 * SEC);
  assert.equal(R.SEND_BEAT_GAP_MS, 5 * SEC);
  assert.ok(R.FAST_IDLE_MS < R.DIRECT_IDLE_MS, "la relève rapide s'arrête bien avant le direct");
});

/* --------------------- Le battement, pas à pas ---------------------------- */

/** Battements de la minuterie (toutes les 30 s) de [de] à [a] inclus, sans aucun geste. */
function laisserTourner(memo, de, a, regles) {
  const vus = [];
  for (let t = de; t <= a; t += R.BEAT_MS) vus.push({ t, plan: R.nextBeat(memo, "timer", t, regles) });
  return vus;
}

test("ouverture : un battement tout de suite, qui demande la relève rapide, sur n'importe quelle page", () => {
  for (const page of [AILLEURS, REGLES]) {
    const memo = R.newBeatMemo(0);
    assert.deepEqual(R.nextBeat(memo, "wake", 0, page), { fast: true });
    assert.deepEqual({ parti: memo.sentAt, rapide: memo.sentFast, pause: memo.paused }, { parti: 0, rapide: true, pause: false });
  }
});

test("hors de « Règles d'accès », sans geste : relève rapide demandée 2 minutes, puis plus", () => {
  const memo = R.newBeatMemo(0);
  R.nextBeat(memo, "wake", 0, AILLEURS);
  const vus = laisserTourner(memo, 30 * SEC, 9 * MIN + 30 * SEC, AILLEURS);
  const rapides = vus.filter((b) => b.plan.fast).map((b) => b.t / SEC);
  assert.deepEqual(rapides, [30, 60, 90], "dernier battement rapide avant les 2 minutes");
  assert.ok(vus.every((b) => b.plan !== "pause" && b.plan != null), "le direct, lui, continue : un battement toutes les 30 s");
  assert.equal(memo.sentFast, false);
});

test("10 minutes sans geste : plus aucun battement, sur toutes les pages", () => {
  for (const page of [AILLEURS, REGLES]) {
    const memo = R.newBeatMemo(0);
    R.nextBeat(memo, "wake", 0, page);
    laisserTourner(memo, 30 * SEC, 9 * MIN + 30 * SEC, page);
    const parti = memo.sentAt;
    assert.equal(R.nextBeat(memo, "timer", 10 * MIN, page), "pause");
    assert.equal(memo.paused, true);
    assert.equal(memo.sentAt, parti, "en pause, rien n'est parti");
  }
});

test("« Règles d'accès » : comme avant ce lot, relève rapide demandée tant que le direct n'est pas en pause", () => {
  const memo = R.newBeatMemo(0);
  R.nextBeat(memo, "wake", 0, REGLES);
  const vus = laisserTourner(memo, 30 * SEC, 9 * MIN + 30 * SEC, REGLES);
  assert.ok(vus.every((b) => b.plan.fast === true));
});

test("un geste alors que la relève rapide est retombée : battement tout de suite, rapide de nouveau", () => {
  const memo = R.newBeatMemo(0);
  R.nextBeat(memo, "wake", 0, AILLEURS);
  laisserTourner(memo, 30 * SEC, 4 * MIN, AILLEURS);
  assert.equal(memo.sentFast, false);
  assert.deepEqual(R.nextBeat(memo, "gesture", 4 * MIN + 7 * SEC, AILLEURS), { fast: true });
  assert.equal(memo.sentAt, 4 * MIN + 7 * SEC);
});

test("les gestes suivants ne font partir aucun battement de plus : ils repoussent seulement l'arrêt", () => {
  const memo = R.newBeatMemo(0);
  R.nextBeat(memo, "wake", 0, AILLEURS);
  for (let t = SEC; t < 100 * SEC; t += SEC) assert.equal(R.nextBeat(memo, "gesture", t, AILLEURS), null, `geste à ${t / SEC} s`);
  assert.equal(memo.sentAt, 0, "un seul battement est parti");
  // Dernier geste à 99 s : le battement de 210 s est encore rapide (moins de 2 minutes), celui de 240 s ne l'est plus.
  assert.deepEqual(R.nextBeat(memo, "timer", 210 * SEC, AILLEURS), { fast: true });
  assert.deepEqual(R.nextBeat(memo, "timer", 240 * SEC, AILLEURS), { fast: false });
});

test("après une pause, le premier geste relance le battement ; le geste arrivé juste avant l'évite", () => {
  const memo = R.newBeatMemo(0);
  R.nextBeat(memo, "wake", 0, REGLES);
  assert.equal(R.nextBeat(memo, "timer", 10 * MIN, REGLES), "pause");
  assert.deepEqual(R.nextBeat(memo, "gesture", 12 * MIN, REGLES), { fast: true });
  assert.equal(memo.paused, false);

  const autre = R.newBeatMemo(0);
  R.nextBeat(autre, "wake", 0, REGLES);
  assert.equal(R.nextBeat(autre, "gesture", 10 * MIN - SEC, REGLES), null);
  assert.deepEqual(R.nextBeat(autre, "timer", 10 * MIN, REGLES), { fast: true }, "geste une seconde avant : pas de pause");
});

test("retour au premier plan : battement tout de suite, toujours", () => {
  const memo = R.newBeatMemo(0);
  R.nextBeat(memo, "wake", 0, AILLEURS);
  assert.deepEqual(R.nextBeat(memo, "wake", 2 * SEC, AILLEURS), { fast: true });
  assert.equal(R.nextBeat(memo, "timer", 13 * MIN, AILLEURS), "pause");
  assert.deepEqual(R.nextBeat(memo, "wake", 14 * MIN, AILLEURS), { fast: true }, "le retour compte comme un geste");
});

test("un envoi fait partir un battement rapide tout de suite, sauf si un battement rapide vient de partir", () => {
  const memo = R.newBeatMemo(0);
  R.nextBeat(memo, "wake", 0, AILLEURS);
  assert.equal(R.nextBeat(memo, "send", 4 * SEC, AILLEURS), null, "battement rapide parti il y a 4 s : il suffit");
  assert.deepEqual(R.nextBeat(memo, "send", 5 * SEC, AILLEURS), { fast: true }, "5 s après : le téléphone garde 90 s de relève rapide à partir de l'envoi");
  assert.equal(R.nextBeat(memo, "send", 7 * SEC, AILLEURS), null, "deux boutons de suite : un seul battement");
  assert.deepEqual(R.nextBeat(memo, "send", 10 * SEC, AILLEURS), { fast: true });
});

test("un envoi après 2 minutes sans geste, ou après une pause : battement rapide tout de suite", () => {
  const memo = R.newBeatMemo(0);
  R.nextBeat(memo, "wake", 0, AILLEURS);
  laisserTourner(memo, 30 * SEC, 3 * MIN, AILLEURS);
  assert.deepEqual(R.nextBeat(memo, "send", 3 * MIN + SEC, AILLEURS), { fast: true }, "1 s après un battement lent");
  assert.equal(R.nextBeat(memo, "timer", 14 * MIN, AILLEURS), "pause");
  assert.deepEqual(R.nextBeat(memo, "send", 15 * MIN, AILLEURS), { fast: true });
});

test("un battement resté sans réponse compte comme parti : les gestes ne s'acharnent pas sur un réseau coupé", () => {
  // nextBeat ne connaît pas la réponse du serveur : seul l'envoi est noté.
  const memo = R.newBeatMemo(0);
  R.nextBeat(memo, "wake", 0, AILLEURS);
  let partis = 0;
  for (let t = SEC; t < 30 * SEC; t += 100) if (R.nextBeat(memo, "gesture", t, AILLEURS) != null) partis++;
  assert.equal(partis, 0);
});

test("le battement ne décide que de deux choses : partir ou non, avec ou sans relève rapide", () => {
  const memo = R.newBeatMemo(0);
  const plans = [R.nextBeat(memo, "wake", 0, AILLEURS), R.nextBeat(memo, "timer", 3 * MIN, AILLEURS)];
  for (const plan of plans) assert.deepEqual(Object.keys(plan), ["fast"], "rien d'autre ne part vers le serveur que p_fast");
});

/* ------------------- Signal « quelque chose part » ------------------------ */

test("signal d'envoi : chaque écouteur est prévenu, sans rien recevoir ; l'écoute s'arrête proprement", () => {
  const recus = [];
  const arreter = S.onSend((...ce) => recus.push(ce));
  const autre = S.onSend((...ce) => recus.push(ce));
  S.noteSend();
  assert.deepEqual(recus, [[], []], "deux écouteurs prévenus ; ni contenu, ni destinataire");
  arreter();
  S.noteSend();
  assert.equal(recus.length, 3, "un seul écouteur après l'arrêt du premier");
  autre();
  assert.doesNotThrow(() => S.noteSend(), "sans écouteur (page sans battement) : rien ne se passe");
  assert.equal(recus.length, 3);
});

/* =============================================================================
   Parent + serveur + téléphone, ensemble
   -----------------------------------------------------------------------------
   Serveur (migrations 0092 et 0093) : un battement rapide ouvre la relève rapide pour 90 s ; un
   battement sans relève rapide ne la raccourcit pas. Le téléphone lit le temps RESTANT.
   Téléphone (apps/child-android : NetworkCadence, SupervisionService, DirectMode) : une boucle
   par seconde ; toutes les 15 s, il relève ses commandes PUIS lit le signal du serveur ; tant
   que le temps restant lu n'est pas écoulé, il relève aussi ses commandes toutes les 3 s.
   Une relève prend les commandes écrites AVANT elle. Pas d'unité plus fine que 250 ms.
   ============================================================================= */
const PAS = 250;
const VALIDITE = 90 * SEC;       // app.parent_watch_validity()
const CYCLE = 15 * SEC;          // NetworkCadence.COMMANDS_MS
const RAPIDE = 3 * SEC;          // NetworkCadence.FAST_PULL_MS
const BOUCLE = 1 * SEC;          // SupervisionService : un passage par seconde

/** Avant ce lot : relève rapide demandée sur « Règles d'accès » seulement, 10 minutes sans geste pour tout arrêter. */
function avantCeLot(memo, pourquoi, t, regles) {
  if (pourquoi !== "timer") {
    const du = pourquoi === "wake" || memo.paused;
    memo.activityAt = t;
    if (!du) return null;
  }
  if (t - memo.activityAt >= R.DIRECT_IDLE_MS) { memo.paused = true; return "pause"; }
  memo.paused = false;
  return { fast: regles };
}

/**
 * Fait tourner l'ensemble de 0 à [duree]. L'application parent s'ouvre à 0.
 * [gestes], [envois] : heures (ms) ; [cachee] : heure où l'onglet est caché ; [phase] : décalage du
 * cycle de 15 s du téléphone. Rend les battements, les relèves du téléphone et, pour chaque envoi,
 * le délai avant la relève qui le prend.
 */
function tourner({ decide = R.nextBeat, regles = AILLEURS, gestes = [], envois = [], cachee = Infinity, phase = 0, duree }) {
  const memo = R.newBeatMemo(0);
  const battements = [];
  const releves = [];
  let minuterie = null;
  let serveurRapideJusqua = -Infinity;
  let telephoneRapideJusqua = -Infinity;
  let derniereRapide = null;
  const enAttente = [];
  const delais = [];

  const battre = (pourquoi, t) => {
    if (t >= cachee) { minuterie = null; return; }
    const plan = decide(memo, pourquoi, t, regles);
    if (plan == null) return;
    minuterie = plan === "pause" ? null : t + R.BEAT_MS;
    if (plan === "pause") return;
    battements.push({ t, rapide: plan.fast });
    if (plan.fast) serveurRapideJusqua = t + VALIDITE;
  };
  const relever = (t, rapide) => {
    releves.push({ t, rapide });
    while (enAttente.length && enAttente[0] < t) delais.push(t - enAttente.shift());
  };

  for (let t = 0; t <= duree; t += PAS) {
    // Téléphone : un passage par seconde.
    if (t >= phase && (t - phase) % BOUCLE === 0) {
      if (t < telephoneRapideJusqua && (derniereRapide == null || t - derniereRapide >= RAPIDE)) { derniereRapide = t; relever(t, true); }
      if ((t - phase) % CYCLE === 0) {
        relever(t, false);
        telephoneRapideJusqua = t + Math.max(0, Math.min(serveurRapideJusqua - t, VALIDITE));
      }
    }
    // Application parent.
    if (t === 0) battre("wake", t);
    if (gestes.includes(t)) battre("gesture", t);
    if (envois.includes(t)) { battre("send", t); enAttente.push(t); }
    if (minuterie === t) battre("timer", t);
  }
  return { battements, releves, delais };
}

const PHASES = Array.from({ length: CYCLE / PAS }, (_, i) => i * PAS);
const moyenne = (liste) => liste.reduce((s, x) => s + x, 0) / liste.length;
const secondes = (ms) => (ms / SEC).toFixed(1).replace(".", ",");
/** Délais de relève d'UN envoi, pour toutes les heures d'envoi données et tous les décalages du téléphone. */
function delaisDe(cas, heures) {
  return heures.flatMap((envoi) => PHASES.map((phase) => tourner({ ...cas(envoi), envois: [envoi], phase, duree: envoi + 20 * SEC }).delais[0]));
}
const heuresEntre = (de, a) => Array.from({ length: (a - de) / PAS }, (_, i) => de + i * PAS);

test("téléphone éveillé, parent actif depuis 15 s : la commande est relevée en 3 s au plus (avant : 15 s)", (t) => {
  // Le parent bouge toutes les 20 s ; il envoie entre 20 s et 50 s après l'ouverture, page « Vue d'ensemble ».
  const gestes = [20 * SEC, 40 * SEC];
  const heures = heuresEntre(20 * SEC, 50 * SEC);
  const avant = delaisDe(() => ({ decide: avantCeLot, gestes }), heures);
  const apres = delaisDe(() => ({ gestes }), heures);
  assert.ok(Math.max(...avant) <= CYCLE && Math.max(...avant) > 14 * SEC, "avant : jusqu'à 15 s");
  assert.ok(Math.max(...apres) <= RAPIDE, `après : ${secondes(Math.max(...apres))} s au plus`);
  assert.ok(Math.abs(moyenne(avant) - 7.5 * SEC) <= PAS && Math.abs(moyenne(apres) - 1.5 * SEC) <= PAS);
  t.diagnostic(`relève d'une commande, parent actif : avant ${secondes(moyenne(avant))} s en moyenne (${secondes(Math.max(...avant))} s au plus) ; `
    + `après ${secondes(moyenne(apres))} s en moyenne (${secondes(Math.max(...apres))} s au plus)`);
});

test("« Règles d'accès » : rien ne change (3 s au plus, avant comme après)", () => {
  const heures = heuresEntre(20 * SEC, 50 * SEC);
  for (const decide of [avantCeLot, R.nextBeat]) {
    assert.ok(Math.max(...delaisDe(() => ({ decide, regles: REGLES }), heures)) <= RAPIDE);
  }
});

test("envoi dans les 15 premières secondes après l'ouverture : 15 s au plus, comme avant (le téléphone ne le sait pas encore)", (t) => {
  const heures = heuresEntre(PAS, 15 * SEC);
  const avant = delaisDe(() => ({ decide: avantCeLot }), heures);
  const apres = delaisDe(() => ({}), heures);
  assert.ok(Math.max(...apres) <= CYCLE);
  assert.ok(moyenne(apres) <= moyenne(avant), "jamais plus lent qu'avant");
  t.diagnostic(`envoi juste après l'ouverture : avant ${secondes(moyenne(avant))} s en moyenne ; après ${secondes(moyenne(apres))} s (${secondes(Math.max(...apres))} s au plus)`);
});

test("envoi après 4 minutes sans geste : 15 s au plus, comme avant ; l'envoi suivant, 20 s plus tard, 3 s au plus", () => {
  const premier = 4 * MIN;
  const second = premier + 20 * SEC;
  for (const phase of PHASES) {
    const { delais, battements } = tourner({ envois: [premier, second], phase, duree: second + 20 * SEC });
    assert.ok(delais[0] <= CYCLE, `premier envoi : ${secondes(delais[0])} s`);
    assert.ok(delais[1] <= RAPIDE, `second envoi : ${secondes(delais[1])} s`);
    assert.deepEqual(battements.find((b) => b.t === premier), { t: premier, rapide: true }, "battement rapide au moment de l'envoi");
  }
});

test("arrêt automatique : plus de relève rapide 3 min 30 après le dernier geste, 90 s après un onglet caché", (t) => {
  const dernierGeste = 60 * SEC;
  let pire = 0;
  let nombre = 0;
  for (const phase of PHASES) {
    const { releves } = tourner({ gestes: [20 * SEC, 40 * SEC, dernierGeste], phase, duree: 20 * MIN });
    const rapides = releves.filter((r) => r.rapide);
    pire = Math.max(pire, rapides.at(-1).t);
    nombre = Math.max(nombre, rapides.length);
  }
  assert.ok(pire < dernierGeste + R.FAST_IDLE_MS + VALIDITE, `dernière relève rapide ${secondes(pire - dernierGeste)} s après le dernier geste`);
  t.diagnostic(`parent actif 1 minute puis immobile : ${nombre} relèves rapides au plus, la dernière ${secondes(pire - dernierGeste)} s après le dernier geste`);

  for (const phase of PHASES) {
    const { releves, battements } = tourner({ gestes: [20 * SEC, 40 * SEC], cachee: 50 * SEC, phase, duree: 20 * MIN });
    assert.ok(battements.every((b) => b.t < 50 * SEC), "onglet caché : plus aucun battement");
    assert.ok(releves.filter((r) => r.rapide).at(-1).t < 50 * SEC + VALIDITE, "onglet caché : relève rapide finie en 90 s");
  }
});

test("onglet oublié ouvert et visible toute une journée : la relève rapide ne dure que les 3 min 30 du début", () => {
  const jour = 24 * 60 * MIN;
  const { releves, battements } = tourner({ phase: 7 * SEC, duree: jour });
  const rapides = releves.filter((r) => r.rapide);
  assert.ok(rapides.at(-1).t < R.FAST_IDLE_MS + VALIDITE);
  assert.ok(battements.at(-1).t < R.DIRECT_IDLE_MS, "et plus aucun battement après 10 minutes");
  assert.ok(rapides.length <= (R.FAST_IDLE_MS + VALIDITE) / RAPIDE);
});
