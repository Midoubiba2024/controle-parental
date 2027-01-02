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
const MIN = 60_000;
const H = 60 * MIN;

test("Lot 2 (Page 1 Famille) — réveil instantané sans secrets : Actif, En cours, En attente", () => {
  assert.equal(DL.deviceWakeState("active", { device_id: "d1", provider: "webpush", updated_at: "2027-01-02T10:00:00Z" }), "active");
  assert.equal(DL.deviceWakeState("silent", { device_id: "d1", provider: "webpush", updated_at: "2027-01-02T10:00:00Z" }), "active");
  assert.equal(DL.deviceWakeState("active", null), "in_progress");
  assert.equal(DL.deviceWakeState("silent", null), "pending");
});

test("Lot 2 (Page 1 Famille) — seuil de silence aux limites (> 3 h ET > 2 × fréquence)", () => {
  const now = Date.parse("2027-01-02T12:00:00Z");
  const mkRow = (ageMs) => {
    const dev = {
      id: "d1", family_id: "f", child_id: "c", platform: "android", mode: "standard",
      label: "Tel", model: null, enrolled_at: new Date(now - 30 * 24 * H).toISOString(),
      last_seen_at: new Date(now - ageMs).toISOString(), revoked_at: null,
    };
    return DL.deviceRows([dev], new Map(), now, (d) => d.label)[0];
  };

  // Fréquence 15 min → 2 × 15 min = 30 min, plancher 3 h → seuil = 3 h.
  assert.equal(DL.silenceAttentionThresholdMs(15), 3 * H);
  assert.equal(DL.deviceSignalState(mkRow(29 * MIN), now, 15), "online");
  assert.equal(DL.deviceSignalState(mkRow(70 * MIN), now, 15), "idle", "veille normale 1 h 10 → neutre");
  assert.equal(DL.deviceNeedsAttention(mkRow(70 * MIN), null, "active", now, 15), false, "1 h 10 : pas à vérifier");
  assert.equal(DL.deviceSignalState(mkRow(3 * H - MIN), now, 15), "idle", "2 h 59 → neutre");
  assert.equal(DL.deviceSignalState(mkRow(3 * H), now, 15), "idle", "exactement 3 h → neutre");
  assert.equal(DL.deviceSignalState(mkRow(3 * H + MIN), now, 15), "silent", "3 h 01 → à vérifier");
  assert.equal(DL.deviceNeedsAttention(mkRow(3 * H + MIN), null, "active", now, 15), true, "3 h 01 : à vérifier");

  // Fréquence 180 min (3 h) → 2 × 3 h = 6 h → seuil = 6 h.
  assert.equal(DL.silenceAttentionThresholdMs(180), 6 * H);
  assert.equal(DL.deviceSignalState(mkRow(4 * H), now, 180), "idle", "4 h avec fréquence 3 h → neutre");
  assert.equal(DL.deviceNeedsAttention(mkRow(4 * H), null, "active", now, 180), false, "4 h / 3 h : pas à vérifier");
  assert.equal(DL.deviceSignalState(mkRow(6 * H), now, 180), "idle", "exactement 6 h → neutre");
  assert.equal(DL.deviceSignalState(mkRow(6 * H + MIN), now, 180), "silent", "6 h 01 → à vérifier");
  assert.equal(DL.deviceNeedsAttention(mkRow(6 * H + MIN), null, "active", now, 180), true, "6 h 01 : à vérifier");
});

test("Lot 2 (Page 1 Famille) — filtre éteint par choix du parent (paused) jamais signalé", () => {
  const now = Date.parse("2027-01-02T12:00:00Z");
  const dev = {
    id: "d1", family_id: "f", child_id: "c", platform: "android", mode: "standard",
    label: "Tel", model: null, enrolled_at: new Date(now - 24 * H).toISOString(),
    last_seen_at: new Date(now - 3 * MIN).toISOString(), revoked_at: null,
  };
  const row = DL.deviceRows([dev], new Map(), now, (d) => d.label)[0];
  assert.equal(DL.deviceNeedsAttention(row, null, "paused", now, 15), false, "filtre en pause par choix : sain");
  assert.equal(DL.deviceNeedsAttention(row, null, "active", now, 15), false, "filtre actif : sain");
  assert.equal(DL.deviceNeedsAttention(row, null, "quiet", now, 15), false, "filtre calme : sain");
  assert.equal(DL.deviceNeedsAttention(row, null, null, now, 15), false, "aucun état de filtre : sain");
  assert.equal(DL.deviceNeedsAttention(row, null, "off", now, 15), true, "filtre coupé sans accord : à vérifier");
  assert.equal(DL.deviceNeedsAttention(row, null, "stale", now, 15), true, "filtre non confirmé : à vérifier");
  assert.equal(DL.deviceNeedsAttention(row, null, "otherVpn", now, 15), true, "autre VPN : à vérifier");
});

test("Lot 2 (Page 1 Famille) — ordre stable (enfant puis liaison), seuls les « à vérifier » passent devant", () => {
  const now = Date.parse("2027-01-02T12:00:00Z");
  const dev = (id, childId, enrolled, seen, revoked = null) => ({
    id, family_id: "f", child_id: childId, platform: "android", mode: "standard",
    label: id, model: null, enrolled_at: enrolled, last_seen_at: seen, revoked_at: revoked,
  });
  // Léa (ordre 0) a un téléphone plus ancien relevé il y a 20 min, Hugo (ordre 1) a un relevé tout neuf (1 min).
  // Les appareils en forme ne doivent JAMAIS bouger selon le dernier relevé !
  const leaTel = dev("tel-lea", "lea", "2026-11-01T10:00:00Z", new Date(now - 20 * MIN).toISOString());
  const leaTabMuette = dev("tab-lea", "lea", "2026-11-10T10:00:00Z", new Date(now - 10 * H).toISOString());
  const inesTel = dev("tel-ines", "ines", "2026-11-15T10:00:00Z", new Date(now - 10 * MIN).toISOString());
  const hugoTel = dev("tel-hugo", "hugo", "2026-12-01T10:00:00Z", new Date(now - 1 * MIN).toISOString());
  const hugoRetire = dev("old-hugo", "hugo", "2026-10-01T10:00:00Z", new Date(now - 20 * 24 * H).toISOString(), "2026-10-15T10:00:00Z");

  const orderOf = { lea: 0, ines: 1, hugo: 2 };
  const rows = DL.deviceRows([hugoTel, inesTel, leaTel, leaTabMuette, hugoRetire], new Map(), now, (d) => d.label);
  const items = rows.map((row) => ({
    row,
    childOrder: orderOf[row.device.child_id],
    attention: DL.deviceNeedsAttention(row, null, "active", now, 15),
  }));
  const sorted = DL.sortDevicesAttentionFirst(items);
  assert.deepEqual(
    sorted.map((x) => x.row.device.id),
    ["tab-lea", "tel-lea", "tel-ines", "tel-hugo", "old-hugo"],
    "à vérifier d'abord, puis ordre stable enfants/liaison malgré des relevés plus récents, puis retirés",
  );
});
