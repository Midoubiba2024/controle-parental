#!/usr/bin/env node
/* =============================================================================
   Jauge de la base (migration 0111) — logique PURE de l'application parent :
   src/lib/databaseUsage.ts (lecture de la réponse, Mo, seuils 70 % et 85 %) et la
   ligne d'état de « À propos » (src/lib/reglagesEtat.ts). Lancé par npm run test:logic.
   ============================================================================= */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const depot = join(root, "..", "..");

/** Transpile un module .ts PUR (aucun import à l'exécution) et l'importe. */
async function charger(rel) {
  const js = ts.transpileModule(readFileSync(join(root, rel), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  assert.doesNotMatch(js, /^\s*import\s/m, `${rel} doit rester sans import`);
  return import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
}
const J = await charger("src/lib/databaseUsage.ts");
const E = await charger("src/lib/reglagesEtat.ts");
const fr = (await charger("src/i18n/locales/fr.ts")).default;
const textes = fr.views.settings.database;

const MO = 1024 * 1024;
const LIMITE = 500 * MO;
/** Réponse du serveur : base de `mo` Mo, parts de la famille en Mo. */
const reponse = (mo, famille = { locations: 12, sos_photos: 3, web: 0.4, messages: 0 }) => ({
  database_bytes: Math.round(mo * MO), limit_bytes: LIMITE, measured_at: "2026-12-27T10:00:00+00:00",
  family: Object.fromEntries(Object.entries(famille).map(([k, v]) => [k, Math.round(v * MO)])),
});
const mesure = (mo, famille) => J.parseDatabaseUsage(reponse(mo, famille));
/** Phrase du catalogue avec ses valeurs ; les espaces insécables (« 82 Mo ») sont lus comme des espaces. */
const ecrire = (modele, valeurs) => modele.replace(/\{(\w+)\}/g, (_, nom) => String(valeurs[nom])).replace(/\u00A0/g, " ");

test("la ligne du parent : « Place utilisée sur le serveur : 82 Mo sur 500 Mo »", () => {
  const u = mesure(82.9);
  assert.equal(ecrire(textes.line, { used: J.megabytes(u.usedBytes), limit: J.megabytes(u.limitBytes) }),
    "Place utilisée sur le serveur : 82 Mo sur 500 Mo");
  assert.equal(J.usageLevel(u), "ok");
  assert.equal(J.usagePercent(u), 16);
});

test("la limite est celle du serveur : 500 Mo, la constante de la migration 0111", () => {
  const sql = readFileSync(join(depot, "supabase/migrations/0111_jauge_de_la_base.sql"), "utf8");
  const [, octets] = /select\s+(\d+)::bigint/.exec(sql) ?? [];
  assert.equal(Number(octets), LIMITE, "app.database_limit_bytes() ne rend plus 500 Mo");
  assert.equal(J.megabytes(Number(octets)), 500);
});

test("seuils : attention à 70 % de la limite, alerte à 85 %", () => {
  assert.equal(J.DATABASE_ATTENTION, 0.7);
  assert.equal(J.DATABASE_ALERT, 0.85);
  const cas = [
    [0, "ok", 0], [349.99, "ok", 69], [350, "attention", 70], [424.99, "attention", 84],
    [425, "alert", 85], [500, "alert", 100], [512.5, "alert", 102],
  ];
  for (const [mo, niveau, pourcent] of cas) {
    const u = mesure(mo);
    assert.equal(J.usageLevel(u), niveau, `${mo} Mo`);
    assert.equal(J.usagePercent(u), pourcent, `${mo} Mo`);
  }
});

test("l'écran n'annonce jamais un seuil qui n'est pas atteint (ni l'inverse)", () => {
  for (let octets = 340 * MO; octets <= 440 * MO; octets += 37_813) {
    const u = J.parseDatabaseUsage({ database_bytes: octets, limit_bytes: LIMITE, family: {} });
    const [niveau, pourcent] = [J.usageLevel(u), J.usagePercent(u)];
    assert.equal(niveau !== "ok", pourcent >= 70, `${octets} octets : ${niveau} à ${pourcent} %`);
    assert.equal(niveau === "alert", pourcent >= 85, `${octets} octets : ${niveau} à ${pourcent} %`);
    assert.ok(J.megabytes(octets) * MO <= octets, "les Mo affichés ne dépassent jamais la mesure");
  }
});

test("la barre ne sort jamais de son cadre", () => {
  assert.equal(J.usageBar(mesure(0)), 0);
  assert.equal(J.usageBar(mesure(250)), 50);
  assert.equal(J.usageBar(mesure(500)), 100);
  assert.equal(J.usageBar(mesure(640)), 100);
});

test("une réponse qui n'est pas une mesure ne donne aucun chiffre", () => {
  // Serveur sans la fonction (réponse vide), réponse d'un autre format, champs manquants ou faux.
  for (const brut of [null, undefined, "", 82, [], {}, { database_bytes: 82 * MO },
    { limit_bytes: LIMITE }, { database_bytes: "82", limit_bytes: LIMITE }, { database_bytes: -1, limit_bytes: LIMITE },
    { database_bytes: 82 * MO, limit_bytes: 0 }, { database_bytes: Number.NaN, limit_bytes: LIMITE },
    { database_bytes: 82 * MO, limit_bytes: Number.POSITIVE_INFINITY }]) {
    assert.equal(J.parseDatabaseUsage(brut), null, JSON.stringify(brut) ?? String(brut));
  }
});

test("parts de la famille : rien, moins de 1 Mo, ou des Mo entiers ; une part non donnée ne s'invente pas", () => {
  assert.deepEqual(J.familyParts(mesure(82)), [
    { part: "locations", size: { kind: "size", megabytes: 12 } },
    { part: "sos_photos", size: { kind: "size", megabytes: 3 } },
    { part: "web", size: { kind: "under" } },
    { part: "messages", size: { kind: "none" } },
  ]);
  // Serveur plus ancien ou réponse partielle : seules les parts données sont montrées.
  const partielle = J.parseDatabaseUsage({ database_bytes: 82 * MO, limit_bytes: LIMITE, family: { messages: 2 * MO, web: "3", inconnue: 9 } });
  assert.deepEqual(J.familyParts(partielle), [{ part: "messages", size: { kind: "size", megabytes: 2 } }]);
  assert.deepEqual(J.familyParts(J.parseDatabaseUsage({ database_bytes: 82 * MO, limit_bytes: LIMITE })), []);
});

test("en-tête de « À propos » : rien tant qu'il reste de la place, une ligne à 70 %, une alerte à 85 %", () => {
  assert.deepEqual(E.etatBase(null, 0), []);
  assert.deepEqual(E.etatBase("ok", 16), []);
  const attention = E.etatBase("attention", 72);
  assert.deepEqual(attention.map((l) => [l.code, l.ton, l.count]), [["db_attention", "attention", 72]]);
  const alerte = E.etatBase("alert", 91);
  assert.deepEqual(alerte.map((l) => [l.code, l.ton, l.count]), [["db_alert", "alerte", 91]]);
  // Limite dépassée : on ne dit plus « presque plein ».
  assert.deepEqual(E.etatBase("alert", 99).map((l) => l.code), ["db_alert"]);
  assert.deepEqual(E.etatBase("alert", 100).map((l) => [l.code, l.ton, l.count]), [["db_full", "alerte", 100]]);
  assert.deepEqual(E.etatBase("alert", 102).map((l) => l.code), ["db_full"]);
});

test("catalogue : une phrase par niveau, par part et par ligne d'état ; la phrase dit quoi faire", () => {
  assert.deepEqual(Object.keys(textes.level).sort(), ["alert", "attention", "full", "ok"]);
  assert.deepEqual(Object.keys(textes.parts), [...J.DATABASE_PARTS]);
  for (const code of ["db_attention", "db_alert", "db_full"]) assert.match(fr.views.settings.etat[code], /\{count\}\u00A0%/);
  for (const niveau of ["attention", "alert", "full"]) assert.match(textes.level[niveau], /\{percent\}\u00A0%/);
  assert.equal(ecrire(fr.views.settings.etat.db_attention, { count: 72 }), "Place sur le serveur : 72 % utilisés, à surveiller");
  assert.match(textes.advice, /conservation des positions/);
  assert.match(textes.advice, /effacez un historique/);
  assert.match(textes.note, /\{limit\}\u00A0Mo/);
  assert.match(textes.note, /pas une garantie/);
  // Après un effacement, la base garde la place libérée (51_jauge_test.sql, D) : la note ne promet pas une baisse.
  assert.match(textes.note, /ne baissent pas toujours/);
  assert.match(textes.note, /cessent de monter/);
  assert.doesNotMatch(textes.note, /tout de suite/);
});
