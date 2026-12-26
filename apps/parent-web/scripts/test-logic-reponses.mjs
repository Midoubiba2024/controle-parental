#!/usr/bin/env node
/* =============================================================================
   Réponses aux demandes de l'enfant : logique PURE (src/lib/requestAnswer.ts) et
   accord avec le serveur (0099). Lancé par npm run test:logic. Données fictives.
   ============================================================================= */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const js = ts.transpileModule(readFileSync(join(root, "src/lib/requestAnswer.ts"), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const m = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);

test("ce que le parent peut nuancer dépend de la demande", () => {
  assert.equal(m.answerScope({ kind: "extra_time", payload: { minutes: 15 } }), "minutes");
  assert.equal(m.answerScope({ kind: "reward", payload: {} }), "minutes");
  assert.equal(m.answerScope({ kind: "unblock_app", payload: { reason: "blocked" } }), "duration");
  assert.equal(m.answerScope({ kind: "unblock_app", payload: { reason: "new_app" } }), "once");
  assert.equal(m.answerScope({ kind: "browse", payload: { domain: "exemple.fr" } }), "duration");
});

test("minutes : celles demandées sont proposées et choisies d'avance, une valeur absurde devient 15", () => {
  assert.equal(m.answerMinuteChoices(15).asked, 15);
  const vingtCinq = m.answerMinuteChoices(25);
  assert.equal(vingtCinq.asked, 25);
  assert.deepEqual(vingtCinq.values, [...vingtCinq.values].sort((a, b) => a - b));
  assert.ok(vingtCinq.values.includes(25));
  for (const x of [undefined, "abc", 0, -5, 9999, 2.5]) assert.equal(m.answerMinuteChoices(x).asked, 15, String(x));
});

test("« Retirer » : seulement un accord du jour, le jour même, pas déjà retiré", () => {
  const r = { status: "approved", answer: { today: true } };
  assert.ok(m.isActiveToday(r, "2026-12-26", "2026-12-26"));
  assert.ok(!m.isActiveToday(r, "2026-12-25", "2026-12-26"));
  assert.ok(!m.isActiveToday({ ...r, answer: { today: true, withdrawn: true } }, "2026-12-26", "2026-12-26"));
  assert.ok(!m.isActiveToday({ ...r, answer: { minutes: 15 } }, "2026-12-26", "2026-12-26"));
  assert.ok(!m.isActiveToday({ status: "denied", answer: null }, "2026-12-26", "2026-12-26"));
});

test("historique : rien d'inventé pour une demande tranchée avant 0099", () => {
  assert.deepEqual(m.answerDetail({ status: "approved" }), { kind: "none" });
  assert.deepEqual(m.answerDetail({ status: "approved", answer: {} }), { kind: "none" });
  assert.deepEqual(m.answerDetail({ status: "approved", answer: { minutes: 30 } }), { kind: "minutes", minutes: 30 });
  assert.deepEqual(m.answerDetail({ status: "denied", answer: { minutes: 30 } }), { kind: "none" });
});

test("longueur de la raison : la même que sur le serveur", () => {
  const sql = readFileSync(join(root, "../../supabase/migrations/0099_reponses_demandes.sql"), "utf8");
  assert.equal(Number(sql.match(/char_length\(v_note\) > (\d+)/)[1]), m.ANSWER_NOTE_MAX);
});
