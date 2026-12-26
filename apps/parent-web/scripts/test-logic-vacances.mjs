#!/usr/bin/env node
/* =============================================================================
   Vacances scolaires (src/lib/schoolHolidays.ts) : dates dans l'ordre, samedi →
   veille de reprise, et prochaines vacances de chaque zone. npm run test:logic.
   ============================================================================= */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const js = ts.transpileModule(readFileSync(join(root, "src/lib/schoolHolidays.ts"), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { SCHOOL_ZONES, nextHolidays } = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
const jour = (d) => new Date(`${d}T12:00:00Z`).getUTCDay();

test("chaque zone : périodes dans l'ordre, jamais superposées, départ un samedi", () => {
  for (const zone of SCHOOL_ZONES) {
    const toutes = nextHolidays(zone, "2026-12-01", 99);
    assert.equal(toutes.length, 8, zone);
    toutes.forEach((h, i) => {
      assert.ok(h.from < h.until, `${zone} ${h.name}`);
      assert.equal(jour(h.from), 6, `${zone} ${h.from} : départ un samedi`);
      if (i > 0) assert.ok(toutes[i - 1].until < h.from, `${zone} ${h.name} après la précédente`);
    });
  }
});
test("vacances en cours comprises jusqu'à la veille de la reprise, puis les suivantes", () => {
  assert.equal(nextHolidays("C", "2027-01-03")[0].name, "christmas");
  assert.deepEqual(nextHolidays("C", "2027-01-04")[0], { name: "winter", from: "2027-02-06", until: "2027-02-21" });
  assert.equal(nextHolidays("B", "2027-01-04")[0].from, "2027-02-20");
  assert.equal(nextHolidays("A", "2026-12-26").length, 3);
});
test("liste épuisée : plus aucune proposition", () => assert.deepEqual(nextHolidays("A", "2030-01-01"), []));
