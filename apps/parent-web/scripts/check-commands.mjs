// Test unitaire (sans dépendance de test) de src/lib/commands.ts — LOT 13d.
// Statut affiché d'une commande (expiration déduite, raison d'échec), durée de
// pause, silence d'un appareil, et « dernier relevé » insensible aux lignes
// réduites de device_status. Données fictives.
import { readFileSync } from "node:fs";
import ts from "typescript";
import assert from "node:assert/strict";

const src = readFileSync(new URL("../src/lib/commands.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(src, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
});
const m = await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));
const { commandView, pausePayload, deviceSignal, latestStatusPerDevice, isReducedStatus,
  COMMAND_RESULT_CODES, PAUSE_DURATIONS, SILENT_AFTER_MS } = m;

const now = Date.parse("2026-12-01T10:00:00Z");
const cmd = (o = {}) => ({ status: "pending", expires_at: "2026-12-01T10:10:00Z", result_code: null, ...o });

// --- Statut affiché -----------------------------------------------------------
assert.deepEqual(commandView(cmd(), now), { status: "pending", reason: null, tone: "wait" }, "envoyée, encore valable");
assert.deepEqual(commandView(cmd({ status: "delivered" }), now), { status: "delivered", reason: null, tone: "wait" }, "reçue");
// Téléphone éteint : la date limite est passée, le serveur n'est pas encore passé.
assert.deepEqual(commandView(cmd({ expires_at: "2026-12-01T09:59:00Z" }), now),
  { status: "expired", reason: "expired_before_delivery", tone: "warn" }, "en attente mais échue → affichée expirée");
assert.deepEqual(commandView(cmd({ status: "delivered", expires_at: "2026-12-01T10:00:00Z" }), now),
  { status: "expired", reason: "expired_before_execution", tone: "warn" }, "reçue mais échue → expirée (limite incluse)");
// Une commande close garde son statut même après sa date limite.
assert.deepEqual(commandView(cmd({ status: "acked", result_code: "screen_locked", expires_at: "2026-12-01T09:00:00Z" }), now),
  { status: "acked", reason: "screen_locked", tone: "ok" }, "exécutée : écran verrouillé");
assert.deepEqual(commandView(cmd({ status: "acked", result_code: "paused_no_device_admin" }), now),
  { status: "acked", reason: "paused_no_device_admin", tone: "warn" }, "verrouillage rabattu en simple pause → signalé");
assert.deepEqual(commandView(cmd({ status: "failed", result_code: "location_sharing_off" }), now),
  { status: "failed", reason: "location_sharing_off", tone: "warn" }, "échec avec raison");
assert.deepEqual(commandView(cmd({ status: "failed", result_code: "code_inconnu_futur" }), now),
  { status: "failed", reason: null, tone: "warn" }, "raison inconnue : statut seul, jamais le code brut");
assert.deepEqual(commandView(cmd({ status: "expired", result_code: "expired_on_device" }), now),
  { status: "expired", reason: "expired_on_device", tone: "warn" }, "expirée par l'appareil");
assert.deepEqual(commandView(cmd({ status: "cancelled", expires_at: "2026-12-01T09:00:00Z" }), now),
  { status: "cancelled", reason: null, tone: "muted" }, "annulée");
assert.deepEqual(commandView(cmd({ status: "acked", result_code: null }), now),
  { status: "acked", reason: null, tone: "ok" }, "ancien client sans résultat");
assert.equal(commandView(cmd({ expires_at: "pas une date" }), now).status, "pending", "date illisible : pas d'expiration inventée");
assert.equal(new Set(COMMAND_RESULT_CODES).size, COMMAND_RESULT_CODES.length, "codes de résultat uniques");
for (const c of COMMAND_RESULT_CODES) assert.match(c, /^[a-z][a-z0-9_]{0,63}$/, `code conforme au serveur : ${c}`);

// --- Pause avec durée -----------------------------------------------------------
assert.deepEqual(PAUSE_DURATIONS, [null, 15, 30, 60], "jusqu'à reprise, 15, 30, 60 minutes");
assert.deepEqual(pausePayload(null, ""), {}, "jusqu'à reprise, sans message");
assert.deepEqual(pausePayload(30, "  À table !  "), { duration_minutes: 30, message: "À table !" });
assert.equal(pausePayload(null, "a".repeat(900)).message.length, 500, "message borné à 500 caractères");

// --- Silence d'un appareil -------------------------------------------------------
assert.equal(deviceSignal(null, now), "unknown");
assert.equal(deviceSignal("2026-12-01T09:50:00Z", now), "recent");
assert.equal(deviceSignal(new Date(now - SILENT_AFTER_MS - 1).toISOString(), now), "silent");
assert.equal(deviceSignal("n'importe quoi", now), "unknown");

// --- Dernier relevé : une ligne réduite ne rafraîchit pas sa date -----------------
const row = (o) => ({
  id: "s", device_id: "D1", battery_level: null, is_charging: null, storage_total_bytes: null,
  storage_free_bytes: null, perm_usage_access: true, perm_overlay: true, perm_notifications: true,
  perm_location: true, captured_at: "2026-12-01T08:00:00Z", ...o,
});
const fullRow = row({ id: "plein", battery_level: 80, storage_total_bytes: 1000, storage_free_bytes: 400, captured_at: "2026-12-01T08:00:00Z" });
const reducedRow = row({ id: "réduit", perm_notifications: false, supervision_state: "start_refused", perm_device_admin: false, captured_at: "2026-12-01T09:30:00Z" });
assert.equal(isReducedStatus(reducedRow), true);
assert.equal(isReducedStatus(fullRow), false);
// Lignes triées captured_at décroissant, comme la requête.
const [st] = latestStatusPerDevice([reducedRow, fullRow]);
assert.equal(st.captured_at, "2026-12-01T08:00:00Z", "la date du dernier relevé reste celle du relevé complet");
assert.equal(st.battery_level, 80, "batterie du dernier relevé complet");
assert.equal(st.perm_notifications, false, "protections de la ligne la plus récente");
assert.equal(st.supervision_state, "start_refused", "état de la supervision de la ligne la plus récente");
assert.equal(st.perm_device_admin, false);
assert.equal(st.signal_at, "2026-12-01T09:30:00Z");
assert.equal(st.reduced, false);
// Aucun relevé complet : la ligne est marquée réduite (pas un « dernier relevé »).
const [only] = latestStatusPerDevice([reducedRow]);
assert.equal(only.reduced, true);
// Ancien client (colonnes absentes) : valeurs nulles, jamais undefined.
const [old] = latestStatusPerDevice([fullRow]);
assert.equal(old.supervision_state, null);
assert.equal(old.perm_device_admin, null);
// Deux appareils : un état chacun.
assert.equal(latestStatusPerDevice([reducedRow, row({ device_id: "D2", battery_level: 50, storage_total_bytes: 1 }), fullRow]).length, 2);

console.log("check-commands : OK");
