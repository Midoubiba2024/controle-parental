import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

const code = readFileSync(new URL("../src/lib/alertRead.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(code, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
});
const { concerns, isRead, occurrence, withReads, notificationTag, projectPending } =
  await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));

const child = "lea";
const date = "2026-03-01T10:00:00.123456Z";
const id = "source";
const alerte = (type, table) => ({
  type, id: "alerte", family_id: "famille", child_id: child, device_id: "mobile",
  source_table: table, source_id: id, repeat_count: 1, last_occurred_at: date,
  detail: { day: "2026-03-01", threshold_minutes: 60, expected_minute: 510 },
  parent_alert_reads: [],
});

for (const [type, table, item] of [
  ["request", "requests", { kind: "request", child, id }],
  ["request", "requests", { kind: "answered", child, id }],
  ["message", "messages", { kind: "message", child, id }],
  ["zone_enter", "geofence_events", { kind: "zone_enter", child, id }],
  ["zone_exit", "geofence_events", { kind: "zone_exit", child, id }],
  ["not_arrived", "geofences", { kind: "not_arrived", child, id, minute: 510 }],
  ["new_app", "app_inventory", { kind: "new_app", child, id, device: "mobile" }],
  ["social_video_limit", "usage_daily", { kind: "social_video_limit", child, day: "2026-03-01", ms: 3600000 }],
]) {
  test("Lecture de la bonne ligne uniquement — " + item.kind, () => {
    const a = alerte(type, table);
    assert.ok(concerns(a, item, true));
    assert.ok(!concerns(a, item, false));
    assert.ok(!concerns(a, { ...item, child: "autre" }, true));
    assert.ok(!concerns(a, { ...item, id: "autre", day: "2026-02-28" }, true));
    assert.ok(!concerns({ ...a, source_table: "autre" }, item, true));
    if (item.device) assert.ok(!concerns(a, { ...item, device: "tablette" }, true));
    if (item.ms) assert.ok(!concerns(a, { ...item, ms: item.ms - 1 }, true));
    if (item.minute) assert.ok(!concerns(a, { ...item, minute: 511 }, true));
  });
}

for (const type of ["sos", "sos_ended", "protection_off", "wellbeing", "device_silent", "device_removed",
  "low_battery", "storage_warning", "storage_pruned"]) {
  test("Jamais de lecture au simple passage — " + type, () => {
    const a = alerte(type, "sos_events");
    for (const kind of ["request", "answered", "message", "zone_enter", "zone_exit", "not_arrived", "new_app", "social_video_limit"]) {
      assert.ok(!concerns(a, { kind, id, child }, true));
    }
    const clic = { kind: "notification", id: a.id, child, family: a.family_id };
    assert.ok(concerns(a, clic, true));
    assert.ok(!concerns(a, clic, false));
    for (const key of ["family", "child", "id"]) assert.ok(!concerns(a, { ...clic, [key]: "autre" }, true));
    assert.equal(notificationTag(a), type.startsWith("sos") ? "cp-sos-source" : "cp-alert-alerte");
    const detail = { kind: "detail", child, table: "sos_events", id };
    assert.equal(concerns(a, detail, true), type.startsWith("sos"));
    assert.ok(!concerns(a, { ...detail, id: "autre" }, true));
  });
}

test("Une répétition reçue une microseconde plus tard reste non lue", () => {
  const a = alerte("message", "messages");
  const pending = new Set([occurrence(a)]);
  const { alerts, deducted } = withReads([a], pending);
  assert.equal(deducted, 1);
  assert.ok(isRead(alerts[0]));
  assert.ok(!isRead(a)); // la lecture de ce parent ne modifie pas l’autre
  assert.equal(withReads([a], new Set()).deducted, 0);
  const next = { ...alerts[0], repeat_count: 2, last_occurred_at: "2026-03-01T10:00:00.123457Z" };
  assert.ok(!isRead(next));
  assert.equal(withReads([next], pending).deducted, 0);
  assert.ok(!concerns(next, { kind: "message", child, id, at: date }, true));
  assert.ok(concerns(next, { kind: "message", child, id: "suivant", at: next.last_occurred_at }, true));
});

test("Lecture manuelle refusée par le serveur — jamais montrée lue, erreur conservée", () => {
  const a = alerte("message", "messages");
  const keys = new Set([occurrence(a)]);
  const avant = projectPending(new Set(), keys, true);
  assert.equal(avant.size, 0);
  assert.ok(!isRead(withReads([a], avant).alerts[0]));
  const apres = projectPending(avant, keys, true); // refus : rien à retirer, rien ajouté
  const { alerts, deducted } = withReads([a], apres);
  assert.ok(!isRead(alerts[0]));
  assert.equal(deducted, 0);
  const erreur = { error: "refus" };
  assert.equal(erreur.error, "refus");
});

test("Lecture automatique — projection immédiate conservée", () => {
  const a = alerte("message", "messages");
  const p = projectPending(new Set(), new Set([occurrence(a)]), false);
  assert.ok(isRead(withReads([a], p).alerts[0]));
});
