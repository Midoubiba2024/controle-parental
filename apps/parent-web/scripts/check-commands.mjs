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
const { commandView, pausePayload, deviceSignal, signalAgeMs, latestStatusPerDevice, isReducedStatus,
  COMMAND_RESULT_CODES, PAUSE_DURATIONS, SILENT_AFTER_MS, DEVICES_REFRESH_MS } = m;
const { commandPollDelay, isOpenCommand, messagePayload, deviceReportBadge, deviceModeState,
  locateAvailability, sosPositionState, COMMAND_POLL_FAST_MS, COMMAND_POLL_SLOW_MS,
  REPORT_FRESH_MS, SOS_LIVE_WINDOW_MS } = m;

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
// Nouveaux codes de l'appareil (contrat du tour 1) : connus, donc expliqués en clair.
for (const c of ["location_needs_app_open", "lock_supervision_stopped", "ring_in_call", "ring_supervision_stopped", "lock_in_call"]) {
  assert.ok(COMMAND_RESULT_CODES.includes(c), `code connu : ${c}`);
}
assert.deepEqual(commandView(cmd({ status: "failed", result_code: "lock_supervision_stopped" }), now),
  { status: "failed", reason: "lock_supervision_stopped", tone: "warn" }, "verrouillage refusé : rien n'a été posé");
assert.deepEqual(commandView(cmd({ status: "failed", result_code: "lock_in_call" }), now),
  { status: "failed", reason: "lock_in_call", tone: "warn" }, "verrouillage pendant un appel : échec expliqué (tour 3)");
// Compte rendu tardif (S9) : une commande expirée devenue exécutée s'affiche exécutée.
assert.deepEqual(commandView(cmd({ status: "acked", result_code: "ringing", expires_at: "2026-12-01T09:00:00Z" }), now),
  { status: "acked", reason: "ringing", tone: "ok" }, "compte rendu tardif : exécutée");

// --- Ligne PÉRIMÉE (S1) : la console compare à l'heure de LECTURE ------------------
// Lue à 10:00 (envoyée, date limite 10:10) ; la page reste ouverte jusqu'à 10:20 sans
// relecture. Le téléphone a peut-être exécuté en quelques secondes : on ne sait pas.
const readAt = Date.parse("2026-12-01T10:00:00Z");
const later = Date.parse("2026-12-01T10:20:00Z");
assert.deepEqual(commandView(cmd(), later, readAt),
  { status: "awaiting_report", reason: null, tone: "wait" }, "échue APRÈS la lecture : en attente de confirmation, jamais « expirée »");
assert.deepEqual(commandView(cmd({ status: "delivered" }), later, readAt),
  { status: "awaiting_report", reason: null, tone: "wait" }, "reçue, échue après la lecture : en attente de confirmation");
assert.deepEqual(commandView(cmd(), later, Date.parse("2026-12-01T10:10:00Z")),
  { status: "expired", reason: "expired_before_delivery", tone: "warn" }, "encore « envoyée » à la lecture faite après la date limite : expirée (limite incluse)");
assert.deepEqual(commandView(cmd({ status: "delivered" }), later, Date.parse("2026-12-01T10:15:00Z")),
  { status: "expired", reason: "expired_before_execution", tone: "warn" }, "reçue, sans compte rendu à la lecture d'après la limite : expirée");
assert.deepEqual(commandView(cmd({ status: "acked", result_code: "screen_locked" }), later, readAt),
  { status: "acked", reason: "screen_locked", tone: "ok" }, "une commande close reste close, quelle que soit l'heure de lecture");
assert.deepEqual(commandView(cmd(), now, readAt), { status: "pending", reason: null, tone: "wait" }, "lue à l'instant, encore valable");
assert.equal(isOpenCommand("awaiting_report"), true);
assert.equal(isOpenCommand("pending"), true);
assert.equal(isOpenCommand("delivered"), true);
assert.equal(isOpenCommand("expired"), false);
assert.equal(isOpenCommand("acked"), false);

// --- Relève des commandes ouvertes (S1) -------------------------------------------
const created = (o) => cmd({ created_at: "2026-12-01T09:59:30Z", ...o });
assert.equal(commandPollDelay([], now, now), null, "aucune commande : pas de relève");
assert.equal(commandPollDelay([created({ status: "acked", result_code: "ringing" })], now, now), null, "tout est clos : pas de relève");
assert.equal(commandPollDelay([created()], now, now), COMMAND_POLL_FAST_MS, "commande récente : relève rapide");
assert.equal(commandPollDelay([cmd({ created_at: "2026-12-01T09:40:00Z" })], now, now), COMMAND_POLL_SLOW_MS, "commande ancienne : relève plus lente");
assert.ok(commandPollDelay([created({ expires_at: "2026-12-01T10:00:02Z" })], now, now) <= 2_500, "relève forcée juste après la date limite");
assert.equal(commandPollDelay([created()], later, readAt), COMMAND_POLL_FAST_MS, "en attente de confirmation : relève rapide");
// Serveur sans pg_cron : la ligne reste « envoyée » en base, mais elle est échue à la
// dernière lecture → expirée à l'affichage, plus de relève (pas de boucle infinie).
assert.equal(commandPollDelay([created({ expires_at: "2026-12-01T09:59:50Z" })], now, now), null, "échue à la lecture : relève arrêtée");
assert.equal(commandPollDelay([created()], now, null), null, "jamais lue : le chargement initial s'en charge");

// --- Pause avec durée -----------------------------------------------------------
assert.deepEqual(PAUSE_DURATIONS, [null, 15, 30, 60], "jusqu'à reprise, 15, 30, 60 minutes");
assert.deepEqual(pausePayload(null), {}, "jusqu'à reprise");
assert.deepEqual(pausePayload(30), { duration_minutes: 30 });
// S3 : le message ne voyage plus dans la pause / le verrouillage (rien ne l'y affichait).
assert.deepEqual(pausePayload(30, "À table !"), { duration_minutes: 30 }, "aucun message joint à la pause");
// LOT 19 : le niveau voyage avec le message ; Important par défaut.
assert.deepEqual(messagePayload("  À table !  "), { message: "À table !", level: "important" }, "message séparé, nettoyé, Important par défaut");
assert.deepEqual(messagePayload("À table !", "normal"), { message: "À table !", level: "normal" }, "message Normal (notification)");
assert.equal(messagePayload("   "), null, "message vide : pas de commande message");
assert.equal(messagePayload("a".repeat(900)).message.length, 500, "message borné à 500 caractères");

// --- Silence d'un appareil (par rapport à l'heure de LECTURE des appareils) ---------
assert.equal(deviceSignal(null, now), "unknown");
assert.equal(deviceSignal("2026-12-01T09:50:00Z", now), "recent");
assert.equal(deviceSignal(new Date(now - SILENT_AFTER_MS - 1).toISOString(), now), "silent");
assert.equal(deviceSignal("n'importe quoi", now), "unknown");
assert.equal(deviceSignal("2026-12-01T09:50:00Z", null), "unknown", "appareils pas encore lus : on ne conclut rien");
// Lu à 10:00 (dernier signal 09:50) puis page ouverte une heure : toujours « récent »
// à la lecture — jamais « silencieux » parce que la console n'a pas relu.
assert.equal(deviceSignal("2026-12-01T09:50:00Z", readAt), "recent", "le silence se mesure à la lecture, pas à l'horloge qui avance");
// Tour 3, T1 — « Dernier signal : il y a … » : âge mesuré à l'heure de LECTURE des
// appareils, jamais à l'horloge de la page qui avance (sinon « il y a 2 h » alors que
// le téléphone relève toutes les 15 s).
assert.equal(signalAgeMs("2026-12-01T09:59:45Z", Date.parse("2026-12-01T10:00:00Z")), 15_000, "âge à la lecture");
assert.equal(signalAgeMs("2026-12-01T10:00:05Z", Date.parse("2026-12-01T10:00:00Z")), 0, "horloges décalées : jamais d'âge négatif");
assert.equal(signalAgeMs(null, Date.parse("2026-12-01T10:00:00Z")), null);
assert.equal(signalAgeMs("2026-12-01T09:59:45Z", null), null, "appareils pas encore lus");
assert.equal(signalAgeMs("illisible", Date.parse("2026-12-01T10:00:00Z")), null);
assert.equal(DEVICES_REFRESH_MS, 60_000, "appareils relus chaque minute tant que la page est visible");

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

// --- Pastille « relevé il y a … » (S13) : jamais une ligne réduite ------------------
const fresh = deviceReportBadge(st, Date.parse("2026-12-01T08:10:00Z"));
assert.deepEqual(fresh, { kind: "report", at: "2026-12-01T08:00:00Z", fresh: true }, "relevé complet récent");
assert.equal(deviceReportBadge(st, Date.parse("2026-12-01T08:00:00Z") + REPORT_FRESH_MS + 1).fresh, false, "relevé ancien : ton neutre");
assert.deepEqual(deviceReportBadge(only, Date.parse("2026-12-01T09:31:00Z")),
  { kind: "signal_only", at: "2026-12-01T09:30:00Z", fresh: false }, "seule une ligne réduite : « aucun relevé, dernier signal », jamais en vert");

// --- Administrateur de l'appareil retiré (S4) : TRANSITION vrai → faux ---------------
const admin = (v, at, o = {}) => row({ id: `a-${at}`, perm_device_admin: v, captured_at: `2026-12-01T${at}:00Z`, ...o });
assert.equal(latestStatusPerDevice([admin(false, "09:00"), admin(true, "08:00")])[0].device_admin_removed, true, "activé puis retiré : signalé");
assert.equal(latestStatusPerDevice([admin(false, "09:00"), admin(false, "08:00")])[0].device_admin_removed, false, "jamais activé : aucune alerte");
assert.equal(latestStatusPerDevice([admin(false, "09:00")])[0].device_admin_removed, false, "une seule ligne « non » : aucune alerte");
assert.equal(latestStatusPerDevice([admin(true, "09:00"), admin(false, "08:00"), admin(true, "07:00")])[0].device_admin_removed, false, "réactivé : plus d'alerte");
assert.equal(latestStatusPerDevice([admin(null, "09:00"), admin(true, "08:00")])[0].device_admin_removed, false, "ancien client (inconnu) : aucune alerte");
assert.equal(latestStatusPerDevice([admin(false, "09:00"), admin(true, "08:00", { device_id: "D2" })])[0].device_admin_removed, false, "l'activation d'un AUTRE appareil ne compte pas");
assert.equal(latestStatusPerDevice([fullRow])[0].device_admin_removed, false, "colonne absente : aucune alerte");

// --- Propriétaire de l'appareil (S2h) : la pastille de mode dit la réalité ----------
const owner = (v, at) => row({ id: `o-${at}`, is_device_owner: v, captured_at: `2026-12-01T${at}:00Z` });
assert.equal(latestStatusPerDevice([owner(false, "09:00"), owner(true, "08:00")])[0].is_device_owner, false, "ligne la plus récente");
assert.equal(latestStatusPerDevice([owner(null, "09:00"), owner(true, "08:00")])[0].is_device_owner, true, "ligne récente sans la colonne : dernière valeur connue");
assert.equal(latestStatusPerDevice([fullRow])[0].is_device_owner, null, "ancien client : inconnu (null)");
assert.equal(deviceModeState("reinforced", false), "reinforced_inactive", "Renforcé demandé mais non actif sur le téléphone");
assert.equal(deviceModeState("reinforced", true), "reinforced");
assert.equal(deviceModeState("reinforced", null), "reinforced", "inconnu : libellé inchangé");
assert.equal(deviceModeState("reinforced", undefined), "reinforced");
assert.equal(deviceModeState("standard", false), "standard");

// --- Demander la position (S6) : bouton coupé quand le partage l'est ----------------
assert.equal(locateAvailability(null), "sharing_off", "aucun réglage : partage désactivé (défaut serveur du LOT 15, W2)");
assert.equal(locateAvailability({ enabled: true, mode: "on_demand" }), "ok");
assert.equal(locateAvailability({ enabled: true, mode: "periodic" }), "ok");
assert.equal(locateAvailability({ enabled: false, mode: "on_demand" }), "sharing_off");
assert.equal(locateAvailability({ enabled: true, mode: "off" }), "sharing_off");

// --- SOS sans position -------------------------------------------------------------
const sos = { started_at: "2026-12-01T10:00:00Z", device_id: "D1" };
const fix = (at, o = {}) => ({ source: "sos", device_id: "D1", captured_at: `2026-12-01T${at}Z`, ...o });
const at = (hms) => Date.parse(`2026-12-01T${hms}Z`);
assert.deepEqual(sosPositionState(sos, [fix("10:03:00"), fix("10:02:48")], at("10:03:30")),
  { lastAt: "2026-12-01T10:03:00Z", state: "receiving", silentMs: 30_000 }, "positions reçues");
assert.deepEqual(sosPositionState(sos, [fix("10:01:00")], at("10:04:00")),
  { lastAt: "2026-12-01T10:01:00Z", state: "silent", silentMs: 180_000 }, "plus rien depuis 3 min : avertissement");
assert.deepEqual(sosPositionState(sos, [], at("10:01:30")),
  { lastAt: null, state: "receiving", silentMs: 90_000 }, "début du SOS : on attend encore la première position");
assert.deepEqual(sosPositionState(sos, [], at("10:02:01")),
  { lastAt: null, state: "silent", silentMs: 121_000 }, "aucune position depuis le début du SOS (plus de 2 min)");
assert.equal(sosPositionState(sos, [fix("09:50:00", { source: "periodic" }), fix("09:40:00")], at("10:03:00")).lastAt, null,
  "positions d'avant le SOS ou non SOS : jamais comptées");
assert.equal(sosPositionState(sos, [fix("10:01:00", { device_id: "D2" })], at("10:01:30")).lastAt, null, "position d'un autre appareil : ignorée");
const endAt = Date.parse(sos.started_at) + SOS_LIVE_WINDOW_MS;
assert.equal(sosPositionState(sos, [fix(new Date(endAt - 5_000).toISOString().slice(11, 19))], endAt + 10 * 60_000).state,
  "window_over", "diffusion arrivée au bout de ses 15 minutes : pas d'avertissement trompeur");
assert.equal(sosPositionState(sos, [fix("10:03:00")], endAt + 60_000).state, "silent", "arrêtée bien avant la fin : avertissement");
assert.equal(sosPositionState({ ...sos, started_at: "?" }, [], at("10:05:00")).state, "unknown");

// --- LOT 19 : niveau du message, « Lu à … », état de la sonnerie, arrêt -------------
{
  const { messageLevelOf, messageReadView, receiptOf, ringView, ringToStop, receiptPollDelay,
    MESSAGE_LEVELS, DEFAULT_MESSAGE_LEVEL, RING_MAX_MS, RING_POLL_MS, READ_POLL_MS } = m;
  assert.deepEqual(MESSAGE_LEVELS, ["important", "normal"]);
  assert.equal(DEFAULT_MESSAGE_LEVEL, "important", "Important par défaut");
  const msg = (o = {}) => ({ type: "message", payload: { message: "Viens dîner", level: "important" }, status: "acked",
    result_code: "message_fullscreen", acked_at: "2026-12-01T09:59:00Z", command_receipts: null, ...o });
  assert.equal(messageLevelOf(msg({ payload: { message: "x" } })), "normal", "sans niveau : Normal (console d'avant)");
  assert.equal(messageLevelOf(msg()), "important");
  assert.equal(messageLevelOf({ type: "ring", payload: {} }), null, "pas un message");
  assert.deepEqual(messageReadView(msg()), { state: "unread" }, "Important affiché, pas encore lu");
  assert.deepEqual(messageReadView(msg({ result_code: "message_waiting" })), { state: "unread" }, "en attente (appel) : pas encore lu");
  assert.deepEqual(messageReadView(msg({ command_receipts: { read_at: "2026-12-01T09:59:30Z", ring_ended_at: null, ring_end_reason: null } })),
    { state: "read", at: "2026-12-01T09:59:30Z" }, "Lu à …");
  assert.deepEqual(messageReadView(msg({ command_receipts: [{ read_at: "2026-12-01T09:59:30Z" }] })),
    { state: "read", at: "2026-12-01T09:59:30Z" }, "accusé rendu en tableau par PostgREST");
  // Appli enfant d'avant le LOT 19 : simple notification, jamais d'accusé — pas « Pas encore lu » sans fin.
  assert.deepEqual(messageReadView(msg({ result_code: "message_shown" })), { state: "legacy" }, "appli à mettre à jour");
  assert.deepEqual(messageReadView(msg({ result_code: "message_notification_fallback" })), { state: "fallback" },
    "stockage sécurisé indisponible : jamais « appli à mettre à jour », jamais « Pas encore lu »");
  assert.equal(receiptPollDelay([msg({ result_code: "message_shown" })], now), null, "appli d'avant le LOT 19 : on ne relit pas");
  assert.equal(messageReadView(msg({ status: "delivered" })), null, "pas encore affiché : rien sur la lecture");
  assert.equal(messageReadView(msg({ payload: { message: "x", level: "normal" } })), null, "Normal : pas de « J'ai lu »");
  assert.equal(receiptOf({ command_receipts: [] }), null);
  assert.equal(receiptOf({}), null, "console publiée avant la migration 0066 : aucun accusé");

  const ring = (o = {}) => ({ type: "ring", device_id: "TEL-A", status: "acked", result_code: "ringing", acked_at: "2026-12-01T09:59:40Z",
    created_at: "2026-12-01T09:59:30Z", expires_at: "2026-12-01T10:09:30Z", command_receipts: null, ...o });
  const end = (reason) => ({ command_receipts: { read_at: null, ring_ended_at: "2026-12-01T09:59:50Z", ring_end_reason: reason } });
  assert.deepEqual(ringView(ring(), now), { state: "ringing" }, "sonne (lancée il y a 20 s)");
  for (const reason of ["child_button", "child_key", "parent", "timeout", "other"]) {
    assert.deepEqual(ringView(ring(end(reason)), now), { state: "stopped", reason }, `arrêtée : ${reason}`);
  }
  assert.ok(!m.RING_END_REASONS.includes("call"), "aucune raison de fin ne nomme un appel (confidentialité)");
  assert.deepEqual(ringView(ring(end("call")), now), { state: "stopped", reason: "other" },
    "une ancienne valeur « call » s'affiche de façon neutre (« arrêtée »)");
  assert.deepEqual(ringView(ring(end("raison_future")), now), { state: "stopped", reason: "other" }, "raison inconnue : « arrêtée »");
  assert.deepEqual(ringView(ring({ acked_at: "2026-12-01T09:58:00Z" }), now), { state: "ended" },
    "plus d'une minute sans accusé : terminée (elle s'arrête toujours seule)");
  assert.equal(ringView(ring({ status: "failed", result_code: "ring_in_call" }), now), null, "refusée : pas d'état de sonnerie");
  assert.equal(ringView(ring({ status: "delivered", result_code: null }), now), null, "pas encore lancée");
  assert.equal(RING_MAX_MS, 60_000);

  assert.equal(ringToStop([ring()], now), "TEL-A", "le téléphone sonne : bouton « Arrêter »");
  assert.equal(ringToStop([ring({ status: "pending", result_code: null, acked_at: null })], now), "TEL-A", "sonnerie tout juste demandée");
  assert.equal(ringToStop([ring(end("child_button"))], now), null, "déjà arrêtée par l'enfant");
  assert.equal(ringToStop([{ ...ring(), type: "ring_stop", created_at: "2026-12-01T09:59:50Z", status: "pending" }, ring()], now), null,
    "arrêt déjà en route : pas de second bouton");
  assert.equal(ringToStop([ring({ status: "pending", result_code: null, acked_at: null, created_at: "2026-12-01T09:50:00Z" })], now), null,
    "sonnerie demandée il y a 10 min sans réponse : plus de bouton");
  assert.equal(ringToStop([], now), null);
  // Deux téléphones : l'arrêt vise celui QUI SONNE, même si l'autre a reçu un arrêt plus récent.
  assert.equal(ringToStop([
    ring({ device_id: "TEL-B", created_at: "2026-12-01T09:59:35Z" }),
    { ...ring(), type: "ring_stop", device_id: "TEL-A", created_at: "2026-12-01T09:59:50Z", status: "acked" },
    ring({ device_id: "TEL-A" }),
  ], now), "TEL-B", "arrêt envoyé au téléphone qui sonne, pas à celui sélectionné");

  assert.equal(receiptPollDelay([ring()], now), RING_POLL_MS, "relecture rapide pendant la sonnerie");
  assert.equal(receiptPollDelay([msg()], now), READ_POLL_MS, "relecture tant que le message Important n'est pas lu");
  assert.equal(receiptPollDelay([msg({ acked_at: "2026-12-01T08:00:00Z" })], now), null, "message ancien : on n'attend plus activement");
  assert.equal(receiptPollDelay([ring(end("timeout")), msg({ command_receipts: { read_at: "2026-12-01T09:59:59Z" } })], now), null,
    "tout est arrivé : aucune relecture");
  // Nouveaux codes de résultat connus (traduits).
  for (const code of ["message_fullscreen", "message_waiting", "message_priority_notification", "ring_stopped", "ring_not_ringing"]) {
    assert.ok(COMMAND_RESULT_CODES.includes(code), `code ${code} connu`);
  }
  assert.equal(commandView({ status: "acked", expires_at: "2026-12-01T10:10:00Z", result_code: "message_priority_notification" }, now).tone,
    "warn", "message rabattu en notification : signalé au parent");
}

console.log("check-commands : OK");

// --- Changement d'enfant : aucune donnée de l'enfant précédent (revue 13a × 13d) ---
// Les vues par enfant gardent leur état tant qu'elles restent montées : la limite
// d'erreur qui les entoure doit avoir une clé qui contient l'enfant affiché.
{
  const dash = readFileSync(new URL("../src/components/Dashboard.tsx", import.meta.url), "utf8");
  const key = dash.match(/<ViewErrorBoundary\s+key=\{(.+?)\}\s+onRetry=/)?.[1];
  assert.ok(key, "ViewErrorBoundary avec une clé introuvable dans Dashboard.tsx");
  assert.ok(key.includes("view") && key.includes("childId"),
    `la clé de la vue doit contenir la vue ET l'enfant (trouvé : ${key})`);
}
console.log("check-commands : changement d'enfant → vue remontée (clé vue + enfant)");

