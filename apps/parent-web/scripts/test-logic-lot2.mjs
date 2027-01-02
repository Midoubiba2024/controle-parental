import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
async function load(rel) {
  const src = readFileSync(join(root, rel), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  });
  return import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));
}

const DL = await load("src/lib/deviceList.ts");

test("Lot 2 (Page 1 Famille) — réveil instantané : Actif, En cours, En attente", () => {
  assert.equal(DL.deviceWakeState("active", { device_id: "d1", provider: "webpush", endpoint: "https://fcm.googleapis.com/x" }), "active");
  assert.equal(DL.deviceWakeState("silent", { device_id: "d1", provider: "webpush", endpoint: "https://fcm.googleapis.com/x" }), "active");
  assert.equal(DL.deviceWakeState("active", null), "in_progress");
  assert.equal(DL.deviceWakeState("silent", null), "pending");
  assert.equal(DL.deviceWakeState("active", { device_id: "d1", provider: "webpush", endpoint: null }), "in_progress");
});

test("Lot 2 (Page 1 Famille) — tri « à vérifier en premier » (2a + Audit #5)", () => {
  const now = Date.parse("2027-01-02T10:15:00Z");
  const dev = (id, enrolled, seen, revoked = null) => ({
    id, family_id: "f", child_id: "c", platform: "android", mode: "standard",
    label: id, model: null, enrolled_at: enrolled, last_seen_at: seen, revoked_at: revoked,
  });
  const tabletteMuette = dev("tablette", "2026-11-12T18:40:00Z", "2026-12-15T10:00:00Z");
  const telSain = dev("tel-lea", "2026-11-12T18:40:00Z", "2027-01-02T10:12:00Z");
  const telFiltreCoupe = dev("tel-filtre", "2026-12-01T10:00:00Z", "2027-01-02T10:13:00Z");
  const telRetire = dev("tel-retire", "2026-10-01T10:00:00Z", "2026-10-05T10:00:00Z", "2026-10-10T10:00:00Z");

  const rows = DL.deviceRows([telSain, tabletteMuette, telFiltreCoupe, telRetire], new Map(), now, (d) => d.label ?? d.platform);
  const items = rows.map((row) => ({
    row,
    attention: DL.deviceNeedsAttention(row, null, row.device.id === "tel-filtre" ? false : true),
  }));
  const sorted = DL.sortDevicesAttentionFirst(items);
  assert.deepEqual(sorted.map((x) => x.row.device.id), ["tablette", "tel-filtre", "tel-lea", "tel-retire"],
    "les appareils à vérifier passent en premier, les sains ensuite, les retirés en dernier");
});
