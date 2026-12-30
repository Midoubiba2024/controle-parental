#!/usr/bin/env node
/* =============================================================================
   P21 — Essais de logique pure de la messagerie (src/lib/chatFormat.ts) :
   messages faits uniquement d'émojis, regroupement par jour et par auteur,
   recherche dans la conversation, thème sauvegardé.
   Lancé par npm run test:logic.
   ============================================================================= */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import ts from "typescript";

process.env.TZ = "Europe/Paris";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "logic-chat-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

async function load(rel) {
  const src = readFileSync(join(root, rel), "utf8");
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  if (/^\s*import\s(?!type)/m.test(out)) throw new Error(`${rel} doit rester pur (aucun import à l'exécution)`);
  const file = join(work, rel.replace(/[\\/]/g, "_").replace(/\.tsx?$/, ".mjs"));
  writeFileSync(file, out);
  return import(pathToFileURL(file).href);
}

const C = await load("src/lib/chatFormat.ts");

test("P21 — isEmojiOnlyMessage reconnaît les messages faits uniquement d'émojis (1 à 6)", () => {
  assert.equal(C.isEmojiOnlyMessage("👍"), true);
  assert.equal(C.isEmojiOnlyMessage("❤️ 🎉 👍"), true);
  assert.equal(C.isEmojiOnlyMessage("👨\u200D👩\u200D👧\u200D👦🇫🇷👍🏽"), true);
  assert.equal(C.isEmojiOnlyMessage("Bravo 👍"), false);
  assert.equal(C.isEmojiOnlyMessage("Bonjour"), false);
  assert.equal(C.isEmojiOnlyMessage("   "), false);
  assert.equal(C.isEmojiOnlyMessage("123"), false);
  assert.equal(C.isEmojiOnlyMessage("😀".repeat(12)), false, "une longue suite d'émojis reste en taille normale");
});

test("P21 — decorateMessages regroupe les bulles consécutives du même auteur (≤ 5 min) et sépare les jours", () => {
  const at = (d, h, m) => new Date(2026, 11, d, h, m).toISOString();
  const list = [
    { id: "1", sender: "parent", body: "Coucou", created_at: at(28, 18, 0) },
    { id: "2", sender: "parent", body: "Tu rentres ?", created_at: at(28, 18, 2) },
    { id: "3", sender: "parent", body: "À toute", created_at: at(28, 18, 20) },   // > 5 min : nouveau groupe
    { id: "4", sender: "child", body: "👍", created_at: at(28, 18, 21) },
    { id: "5", sender: "child", body: "Bonjour !", created_at: at(29, 8, 0) },   // autre jour : séparateur
  ];
  const res = C.decorateMessages(list);
  assert.deepEqual(res.map((x) => [x.msg.id, x.daySeparator, x.groupedWithPrev, x.groupedWithNext, x.emojiOnly]), [
    ["1", "2026-12-28", false, true, false],
    ["2", null, true, false, false],
    ["3", null, false, false, false],
    ["4", null, false, false, true],
    ["5", "2026-12-29", false, false, false],
  ]);
});

test("P21 — matchesChatQuery cherche sans sensibilité à la casse ni aux accents", () => {
  assert.equal(C.matchesChatQuery("On mange à 19 h, Léa !", "lea"), true);
  assert.equal(C.matchesChatQuery("On mange à 19 h, Léa !", "MANGE"), true);
  assert.equal(C.matchesChatQuery("On mange à 19 h, Léa !", "devoirs"), false);
  assert.equal(C.matchesChatQuery("Bonjour", "   "), true);
});
