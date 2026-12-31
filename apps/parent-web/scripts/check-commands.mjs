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
// LOT 19 : la taille voyage avec le message, « En grand » (important) par défaut.
// LOT 29 : le choix du son aussi, écrit à CHAQUE message, « Avec son » par défaut.
assert.deepEqual(messagePayload("  À table !  "), { message: "À table !", level: "important", sound: true }, "message séparé, nettoyé, en grand et avec son par défaut");
assert.deepEqual(messagePayload("À table !", "normal"), { message: "À table !", level: "normal", sound: true }, "message en petit (notification)");
assert.deepEqual(messagePayload("À table !", "important", false), { message: "À table !", level: "important", sound: false }, "message en grand, sans son");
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
assert.equal(deviceModeState("reinforced", null), "unknown", "un choix à l’appairage ne confirme pas le mode");
assert.equal(deviceModeState("reinforced", undefined), "unknown");
assert.equal(deviceModeState("standard", true), "reinforced", "le téléphone confirme le mode réel");
assert.equal(deviceModeState("standard", null), "standard", "relevé sans information propriétaire");
assert.equal(deviceModeState("standard", undefined), "standard", "appareil Standard tout juste relié");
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
  // `delivered_at` est écrit par le serveur. `acked_at` vient du téléphone, dont l'horloge
  // retarde ici de 40 s (LOT 29) : aucun calcul ne doit s'en servir.
  const msg = (o = {}) => ({ type: "message", payload: { message: "Viens dîner", level: "important" }, status: "acked",
    result_code: "message_fullscreen", delivered_at: "2026-12-01T09:59:00Z", acked_at: "2026-12-01T09:58:20Z", command_receipts: null, ...o });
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

  const ring = (o = {}) => ({ type: "ring", device_id: "TEL-A", status: "acked", result_code: "ringing",
    delivered_at: "2026-12-01T09:59:40Z", acked_at: "2026-12-01T09:59:01Z",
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
  assert.deepEqual(ringView(ring({ delivered_at: "2026-12-01T09:58:00Z" }), now), { state: "ended" },
    "plus d'une minute sans accusé : terminée (elle s'arrête toujours seule)");
  assert.deepEqual(ringView(ring({ delivered_at: null }), now), { state: "ended" }, "début inconnu : jamais « sonne » sans fin");
  assert.equal(ringView(ring({ status: "failed", result_code: "ring_in_call" }), now), null, "refusée : pas d'état de sonnerie");
  assert.equal(ringView(ring({ status: "delivered", result_code: null }), now), null, "pas encore lancée");
  assert.equal(RING_MAX_MS, 60_000);

  assert.equal(ringToStop([ring()], now), "TEL-A", "le téléphone sonne : bouton « Arrêter »");
  // LOT 29 : le bouton suit l'état RÉEL du téléphone. Une sonnerie seulement demandée ne
  // sonne pas encore : « Faire sonner » attend, désactivé (voir ringButton plus bas).
  assert.equal(ringToStop([ring({ status: "pending", result_code: null, delivered_at: null, acked_at: null })], now), null,
    "sonnerie tout juste demandée : rien à arrêter tant que le téléphone ne sonne pas");
  // Reçue : il sonne aussitôt, son compte rendu suit (ou se perd avec le réseau).
  const recue = { status: "delivered", result_code: null, acked_at: null };
  assert.equal(ringToStop([ring(recue)], now), "TEL-A", "sonnerie reçue par le téléphone, sans compte rendu : on peut déjà l'arrêter");
  assert.equal(ringToStop([ring({ ...recue, delivered_at: "2026-12-01T09:58:30Z" })], now), null, "reçue il y a plus d'une minute : elle s'est arrêtée seule");
  assert.equal(ringToStop([ring({ ...recue, delivered_at: null })], now), null, "heure de réception inconnue : rien à arrêter");
  assert.equal(ringToStop([ring(end("child_button"))], now), null, "déjà arrêtée par l'enfant");
  assert.equal(ringToStop([{ ...ring(), type: "ring_stop", created_at: "2026-12-01T09:59:50Z", status: "pending" }, ring()], now), null,
    "arrêt déjà en route : pas de second bouton");
  assert.equal(ringToStop([ring({ status: "pending", result_code: null, delivered_at: null, acked_at: null, created_at: "2026-12-01T09:50:00Z" })], now), null,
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
  assert.equal(receiptPollDelay([msg({ delivered_at: "2026-12-01T08:00:00Z" })], now), null, "message ancien : on n'attend plus activement");
  assert.equal(receiptPollDelay([ring(end("timeout")), msg({ command_receipts: { read_at: "2026-12-01T09:59:59Z" } })], now), null,
    "tout est arrivé : aucune relecture");
  // Nouveaux codes de résultat connus (traduits).
  for (const code of ["message_fullscreen", "message_waiting", "message_priority_notification", "ring_stopped", "ring_not_ringing"]) {
    assert.ok(COMMAND_RESULT_CODES.includes(code), `code ${code} connu`);
  }
  assert.equal(commandView({ status: "acked", expires_at: "2026-12-01T10:10:00Z", result_code: "message_priority_notification" }, now).tone,
    "warn", "message rabattu en notification : signalé au parent");
}

// --- LOT 29 : son d'un message (contrat C1 avec l'appli enfant) -----------------------
{
  const { splitResult, messageSoundView, messageReadView, receiptPollDelay, READ_POLL_MS } = m;
  const message = (o = {}) => ({ type: "message", payload: { message: "À table !", level: "important", sound: true }, status: "acked",
    result_code: "message_fullscreen_sound_on", expires_at: "2026-12-01T10:10:00Z",
    delivered_at: "2026-12-01T09:59:00Z", acked_at: "2026-12-01T09:58:20Z", command_receipts: null, ...o });
  const SUCCES = ["message_fullscreen", "message_waiting", "message_priority_notification", "message_notification_fallback", "message_shown"];

  for (const code of SUCCES) {
    assert.deepEqual(splitResult(code), { code, sound: null }, `${code} sans suffixe`);
    for (const son of ["on", "off", "limited"]) {
      const suffixe = `${code}_sound_${son}`;
      assert.deepEqual(splitResult(suffixe), { code, sound: son }, `${suffixe} : le suffixe est séparé du code`);
      assert.match(suffixe, /^[a-z][a-z0-9_]{0,63}$/, "code accepté par le serveur tel quel");
      assert.ok(!COMMAND_RESULT_CODES.includes(suffixe), "un code suffixé n'entre jamais dans la liste (ni au catalogue)");
      // Même statut, même raison, même ton que le code sans suffixe.
      assert.deepEqual(commandView(message({ result_code: suffixe }), now), commandView(message({ result_code: code }), now), suffixe);
    }
  }
  assert.equal(commandView(message(), now).reason, "message_fullscreen", "la raison traduite est celle du code, sans suffixe");
  // Seuls les comptes rendus d'un message affiché portent un suffixe.
  assert.deepEqual(splitResult("ringing_sound_on"), { code: "ringing_sound_on", sound: null }, "pas un message : code inconnu, laissé tel quel");
  assert.deepEqual(splitResult("notifications_off"), { code: "notifications_off", sound: null }, "un échec n'a pas de suffixe");
  assert.deepEqual(splitResult("message_fullscreen_sound_futur"), { code: "message_fullscreen_sound_futur", sound: null });
  assert.deepEqual(splitResult(null), { code: null, sound: null });
  assert.deepEqual(splitResult(undefined), { code: null, sound: null });

  assert.equal(messageSoundView(message()), "on");
  assert.equal(messageSoundView(message({ result_code: "message_waiting_sound_limited" })), "limited");
  assert.equal(messageSoundView(message({ payload: { message: "x", level: "normal", sound: false }, result_code: "message_shown_sound_off" })), "off");
  assert.equal(messageSoundView(message({ result_code: "message_fullscreen" })), "unsupported",
    "son choisi, succès sans suffixe : l'appli enfant est trop ancienne, la console ne promet rien");
  assert.equal(messageSoundView(message({ payload: { message: "x", level: "normal", sound: false }, result_code: "message_shown" })), "unsupported",
    "« Sans son » demandé à une ancienne appli : elle a peut-être sonné, on le dit");
  assert.equal(messageSoundView(message({ payload: { message: "x", level: "important" }, result_code: "message_fullscreen" })), null,
    "ancien message, sans choix du son : rien à dire");
  assert.equal(messageSoundView(message({ status: "failed", result_code: "notifications_off" })), null, "échec : rien sur le son");
  assert.equal(messageSoundView(message({ status: "delivered", result_code: null })), null, "pas encore affiché : rien sur le son");
  assert.equal(messageSoundView({ type: "ring", payload: {}, status: "acked", result_code: "ringing" }), null, "pas un message");

  // La lecture (« Lu à … ») et sa relecture ignorent le suffixe.
  assert.deepEqual(messageReadView(message()), { state: "unread" });
  assert.deepEqual(messageReadView(message({ result_code: "message_waiting_sound_limited" })), { state: "unread" });
  assert.deepEqual(messageReadView(message({ result_code: "message_notification_fallback_sound_on" })), { state: "fallback" });
  assert.deepEqual(messageReadView(message({ result_code: "message_shown_sound_on" })), { state: "fallback" },
    "le suffixe prouve une appli à jour : jamais « appli à mettre à jour »");
  assert.equal(receiptPollDelay([message()], now), READ_POLL_MS, "message affiché, pas encore lu : on relit");
}

// --- LOT 29 : horloges fausses (contrat C4) -------------------------------------------
// Une seule horloge fait foi, celle du serveur. Le téléphone peut se tromper (acked_at),
// le parent aussi (Date.now()) : l'état affiché ne doit pas bouger.
{
  const { ringView, ringToStop, receiptPollDelay, clockOffsetMs, RING_POLL_MS, lastCommandOf } = m;
  const at = (hms) => Date.parse(`2026-12-01T${hms}Z`);
  const ring = (ackedAt) => ({ id: "r", type: "ring", device_id: "TEL-A", payload: {}, status: "acked", result_code: "ringing",
    created_at: "2026-12-01T10:00:00Z", delivered_at: "2026-12-01T10:00:05Z", acked_at: ackedAt,
    expires_at: "2026-12-01T10:10:00Z", command_receipts: null });
  // Téléphone en retard de 40 s, à l'heure, en avance de 40 s : même réponse à chaque instant.
  for (const acked of ["2026-12-01T09:59:26Z", "2026-12-01T10:00:06Z", "2026-12-01T10:00:46Z", null]) {
    assert.deepEqual(ringView(ring(acked), at("10:00:20")), { state: "ringing" }, `sonne (heure du téléphone : ${acked})`);
    assert.deepEqual(ringView(ring(acked), at("10:01:20")), { state: "ringing" }, `75 s après la réception (heure du téléphone : ${acked})`);
    assert.deepEqual(ringView(ring(acked), at("10:01:30")), { state: "ended" }, `85 s après la réception (heure du téléphone : ${acked})`);
    assert.equal(ringToStop([ring(acked)], at("10:00:20")), "TEL-A");
    assert.equal(ringToStop([ring(acked)], at("10:01:30")), null);
    assert.equal(receiptPollDelay([ring(acked)], at("10:00:20")), RING_POLL_MS);
  }

  // Écart mesuré avec public.server_now(), au milieu de l'aller-retour.
  assert.equal(clockOffsetMs(at("10:00:00"), at("10:00:00") + 400, "2026-12-01T10:00:00.200+00:00"), 0, "horloge du parent juste");
  assert.equal(clockOffsetMs(at("10:10:00"), at("10:10:00") + 400, "2026-12-01T10:00:00.200+00:00"), -600_000, "parent en avance de 10 min");
  assert.equal(clockOffsetMs(at("09:50:00"), at("09:50:00") + 400, "2026-12-01T10:00:00.200+00:00"), 600_000, "parent en retard de 10 min");
  assert.equal(clockOffsetMs(0, 200, "2026-12-01T10:00:00.123456+00:00"), at("10:00:00") + 123 - 100, "microsecondes de Postgres acceptées");
  // Réponse inutilisable : l'écart reste ce qu'il était (0 au départ, comportement d'avant).
  for (const reponse of [null, undefined, "", "n'importe quoi", 12, {}, []]) {
    assert.equal(clockOffsetMs(1_000, 1_200, reponse), null, `réponse inutilisable : ${JSON.stringify(reponse)}`);
  }
  assert.equal(clockOffsetMs(2_000, 1_000, "2026-12-01T10:00:00Z"), null, "l'horloge du parent a reculé pendant la demande");
  assert.equal(clockOffsetMs(0, 60_000, "2026-12-01T10:00:00Z"), null, "page mise en veille pendant la demande : mesure trop imprécise");

  // Le parent a une horloge fausse de 10 minutes : corrigée, l'état est le même qu'à l'heure juste.
  for (const decalage of [-600_000, -40_000, 0, 40_000, 600_000]) {
    const local = (hms) => at(hms) + decalage;                 // ce que dit l'horloge du parent
    const ecart = clockOffsetMs(local("10:00:00"), local("10:00:00") + 200, new Date(at("10:00:00") + 100).toISOString());
    const corrige = (hms) => local(hms) + ecart;
    assert.deepEqual(ringView(ring(null), corrige("10:00:20")), { state: "ringing" }, `parent décalé de ${decalage} ms : sonne`);
    assert.deepEqual(ringView(ring(null), corrige("10:01:30")), { state: "ended" }, `parent décalé de ${decalage} ms : terminée`);
    const pause = { id: "p", type: "pause", device_id: "TEL-A", payload: {}, status: "pending", result_code: null,
      created_at: "2026-12-01T10:00:00Z", delivered_at: null, expires_at: "2026-12-01T12:00:00Z" };
    assert.equal(lastCommandOf([pause], "TEL-A", ["pause"], corrige("10:01:00"), corrige("10:01:00")).waiting, true, `parent décalé de ${decalage} ms : attend`);
    assert.equal(lastCommandOf([pause], "TEL-A", ["pause"], corrige("10:02:30"), corrige("10:02:30")).waiting, false, `parent décalé de ${decalage} ms : 2 minutes au plus`);
    assert.equal(commandView({ ...pause, expires_at: "2026-12-01T10:05:00Z" }, corrige("10:04:00"), corrige("10:04:00")).status, "pending");
    assert.equal(commandView({ ...pause, expires_at: "2026-12-01T10:05:00Z" }, corrige("10:06:00"), corrige("10:06:00")).status, "expired");
  }
}

// --- LOT 29 : retour à côté des boutons, 2 minutes d'attente au plus --------------------
{
  const { lastCommandOf, samePendingMessage, COMMAND_WAIT_MS, COMMAND_POLL_FAST_FOR_MS } = m;
  assert.equal(COMMAND_WAIT_MS, 120_000, "un bouton attend 2 minutes au plus");
  assert.equal(COMMAND_POLL_FAST_MS, 2_000, "relecture toutes les 2 secondes pendant l'attente");
  assert.equal(COMMAND_POLL_FAST_FOR_MS, COMMAND_WAIT_MS, "relecture rapide aussi longtemps que l'attente");
  assert.equal(COMMAND_POLL_SLOW_MS, 10_000, "puis le rythme habituel");
  let n = 0;
  const c = (type, hms, o = {}) => ({ id: `c${++n}`, type, device_id: "TEL-A", payload: {}, status: "pending", result_code: null,
    created_at: `2026-12-01T${hms}Z`, delivered_at: null, acked_at: null, expires_at: "2026-12-01T12:00:00Z", command_receipts: null, ...o });
  const vue = (cmds, types, a = now) => lastCommandOf(cmds, "TEL-A", types, a, a);

  assert.equal(vue([], ["lock_now"]), null, "aucune commande : rien à dire");
  const lock = c("lock_now", "09:59:30");
  assert.equal(vue([lock], ["pause", "resume"]), null, "« Verrouiller » n'occupe pas le bouton « Pause »");
  assert.deepEqual(vue([lock], ["lock_now"]), { command: lock, view: { status: "pending", reason: null, tone: "wait" }, waiting: true, overdue: false });
  assert.equal(vue([{ ...lock, status: "delivered" }], ["lock_now"]).waiting, true, "reçue, pas encore exécutée : le bouton attend toujours");
  assert.equal(vue([{ ...lock, status: "acked", result_code: "screen_locked" }], ["lock_now"]).waiting, false, "exécutée : bouton rendu");
  assert.equal(vue([{ ...lock, status: "acked", result_code: "screen_locked" }], ["lock_now"]).overdue, false);
  assert.equal(vue([{ ...lock, status: "cancelled" }], ["lock_now"]).waiting, false, "annulée : bouton rendu");
  // Téléphone éteint : la commande vit encore 2 heures (Pause) ou 7 jours (Reprendre), pas le bouton.
  const tard = vue([c("pause", "09:57:59")], ["pause", "resume"]);
  assert.equal(tard.waiting, false, "au-delà de 2 minutes : le bouton est rendu au parent");
  assert.equal(tard.overdue, true, "et on lui dit que le téléphone ne répond pas");
  assert.equal(vue([c("resume", "09:58:00", { expires_at: "2026-12-08T09:58:00Z" })], ["pause", "resume"]).waiting, false, "2 minutes pile : rendu");
  assert.equal(vue([c("resume", "09:58:01", { expires_at: "2026-12-08T09:58:00Z" })], ["pause", "resume"]).waiting, true);
  assert.equal(vue([c("pause", "pas une heure")], ["pause"]).waiting, false, "heure illisible : jamais un bouton bloqué");
  // Échue : ni attente ni « Annuler ».
  assert.deepEqual([vue([c("ring", "09:59:00", { expires_at: "2026-12-01T09:59:30Z" })], ["ring"])].map((v) => [v.waiting, v.overdue, v.view.status])[0],
    [false, false, "expired"]);
  // La dernière commande du bouton fait foi, quel que soit l'ordre de lecture ; l'autre téléphone ne compte pas.
  const ancienne = c("pause", "09:58:30", { status: "acked", result_code: "paused" });
  const recente = c("resume", "09:59:40");
  const ailleurs = c("pause", "09:59:55", { device_id: "TEL-B" });
  for (const cmds of [[ailleurs, recente, ancienne], [ancienne, recente, ailleurs]]) {
    assert.equal(vue(cmds, ["pause", "resume"]).command, recente);
  }
  // Même instant : le plus grand identifiant, comme le serveur (created_at, id).
  assert.equal(vue([{ ...recente, id: "a" }, { ...recente, id: "b" }], ["resume"]).command.id, "b");

  // « Envoyer » : seul un message IDENTIQUE, encore en attente, le bloque.
  const texte = messagePayload("À table !");
  const envoye = c("message", "09:59:30", { payload: { sound: true, level: "important", message: "À table !" } });
  const bloque = (cmds, payload = texte) => samePendingMessage(cmds, "TEL-A", payload, now, now);
  assert.equal(bloque([envoye]), envoye, "même texte, même taille, même son (ordre des champs sans importance)");
  assert.equal(bloque([envoye], messagePayload("Il est l'heure")), null, "autre texte");
  assert.equal(bloque([envoye], messagePayload("À table !", "normal")), null, "autre taille");
  assert.equal(bloque([envoye], messagePayload("À table !", "important", false)), null, "autre choix du son");
  assert.equal(bloque([{ ...envoye, status: "delivered" }]), null, "déjà reçu : le même texte peut repartir");
  assert.equal(bloque([{ ...envoye, status: "acked", result_code: "message_fullscreen_sound_on" }]), null, "déjà affiché");
  assert.equal(bloque([{ ...envoye, expires_at: "2026-12-01T09:59:59Z" }]), null, "échu : le serveur ne le compte plus");
  assert.equal(bloque([{ ...envoye, device_id: "TEL-B" }]), null, "autre téléphone");
  assert.equal(bloque([envoye], null), null, "champ vide : rien à comparer");
  assert.equal(bloque([{ ...envoye, payload: { message: "À table !", level: "important" } }]), null, "ancien message sans choix du son : pas identique");
}

// --- LOT 29 : bouton « Pause » ↔ « Reprendre » ------------------------------------------
// Le téléphone ne dit pas s'il est en pause : l'état se déduit de ses comptes rendus.
{
  const { pauseButton, pauseView, PAUSE_RESULT_CODES } = m;
  assert.deepEqual(PAUSE_RESULT_CODES, ["paused", "paused_supervision_stopped", "paused_no_device_admin", "resumed"]);
  for (const code of PAUSE_RESULT_CODES) assert.ok(COMMAND_RESULT_CODES.includes(code));
  let n = 0;
  const c = (type, hms, o = {}) => ({ id: `p${++n}`, type, device_id: "TEL-A", payload: {}, status: "acked", result_code: null,
    created_at: `2026-12-01T${hms}Z`, delivered_at: `2026-12-01T${hms}Z`, acked_at: null, expires_at: "2026-12-01T12:00:00Z", ...o });
  const etat = (...cmds) => pauseView(cmds, "TEL-A", now);
  const bouton = (...cmds) => pauseButton(cmds, "TEL-A", now, now);

  assert.deepEqual(etat(), { state: "unknown" }, "aucune commande connue (effacées, purgées après 30 jours) : on ne sait pas");
  const pause = c("pause", "08:00:00", { result_code: "paused" });
  assert.deepEqual(etat(pause), { state: "paused", until: null },
    "pause sans durée : en pause jusqu'à « Reprendre » ; expires_at n'est que la limite d'envoi");
  assert.deepEqual(etat({ ...pause, expires_at: "2026-12-01T09:00:00Z" }), { state: "paused", until: null }, "même après la limite d'envoi");
  assert.deepEqual(etat({ ...pause, result_code: "paused_supervision_stopped" }), { state: "paused", until: null }, "pause posée malgré la supervision arrêtée");
  assert.deepEqual(etat(c("lock_now", "08:00:00", { result_code: "paused_no_device_admin" })), { state: "paused", until: null },
    "« Verrouiller » sans l'autorisation du téléphone pose une pause, sans durée");
  // Pause minutée : elle finit seule, à l'heure du serveur.
  const minutee = c("pause", "09:40:00", { result_code: "paused", payload: { duration_minutes: 30 }, expires_at: "2026-12-01T10:10:00Z" });
  assert.deepEqual(etat(minutee), { state: "paused", until: "2026-12-01T10:10:00Z" }, "pause minutée en cours");
  assert.deepEqual(pauseView([minutee], "TEL-A", Date.parse("2026-12-01T10:10:00Z")), { state: "running" }, "pause minutée finie : le bouton redevient « Pause »");
  assert.deepEqual(etat({ ...minutee, expires_at: "pas une heure" }), { state: "unknown" }, "fin illisible : on ne sait pas");

  const reprise = c("resume", "09:00:00", { result_code: "resumed" });
  assert.deepEqual(etat(reprise, pause), { state: "running" });
  assert.deepEqual(etat(pause, reprise), { state: "running" }, "l'ordre de lecture ne compte pas, seulement l'heure d'envoi");
  assert.deepEqual(etat(c("lock_now", "09:30:00", { result_code: "screen_locked" }), pause), { state: "paused", until: null }, "« écran verrouillé » ne change rien");
  assert.deepEqual(etat(c("lock_now", "09:30:00", { result_code: "screen_locked" }), reprise), { state: "running" }, "« écran verrouillé » ne met pas en pause");
  assert.deepEqual(etat(c("pause", "09:30:00", { status: "failed", result_code: "overlay_permission_missing" }), reprise), { state: "running" }, "pause refusée par le téléphone");
  assert.deepEqual(etat(c("pause", "09:30:00", { status: "cancelled" }), reprise), { state: "running" }, "pause annulée avant son arrivée");
  assert.deepEqual(etat(c("pause", "09:30:00", { status: "expired", result_code: "expired_before_delivery" }), reprise), { state: "running" }, "pause jamais arrivée");
  assert.deepEqual(etat({ ...pause, device_id: "TEL-B" }), { state: "unknown" }, "la pause d'un autre téléphone ne dit rien de celui-ci");

  // Reçue par le téléphone, sans compte rendu : elle a peut-être été exécutée.
  const muette = (type, o = {}) => c(type, "09:50:00", { status: "expired", result_code: "expired_before_execution", ...o });
  assert.deepEqual(etat(muette("pause"), reprise), { state: "unknown" }, "pause reçue sans compte rendu : on ne sait plus");
  assert.deepEqual(etat(muette("pause", { status: "delivered", result_code: null }), reprise), { state: "unknown" });
  assert.deepEqual(etat(muette("resume"), pause), { state: "unknown" }, "reprise reçue sans compte rendu : on ne sait plus");
  assert.deepEqual(etat(muette("resume"), reprise), { state: "running" }, "reprise après reprise : l'état ne peut pas avoir changé");
  assert.deepEqual(etat(muette("pause"), pause), { state: "paused", until: null }, "pause après pause : toujours en pause");
  assert.deepEqual(etat(muette("lock_now"), pause), { state: "paused", until: null }, "« Verrouiller » ne libère jamais un téléphone en pause");
  assert.deepEqual(etat(muette("lock_now"), reprise), { state: "unknown" }, "« Verrouiller » a pu poser une pause (autorisation absente)");
  assert.deepEqual(etat(muette("lock_now"), minutee), { state: "unknown" }, "une pause minutée a pu devenir une pause sans fin");
  assert.deepEqual(etat(c("pause", "09:55:00", { result_code: "paused" }), muette("resume"), pause), { state: "paused", until: null },
    "un compte rendu plus récent lève le doute");

  // « Verrouiller » remis à plus tard par un appel : exécuté après un « Reprendre » envoyé après lui.
  const verrou = (fait) => c("lock_now", "09:30:00", { result_code: "paused_no_device_admin", acked_at: `2026-12-01T${fait}Z` });
  const libere = c("resume", "09:35:00", { result_code: "resumed", acked_at: "2026-12-01T09:35:05Z" });
  assert.deepEqual(etat(verrou("09:40:00"), libere), { state: "paused", until: null },
    "« Verrouiller » exécuté après « Reprendre » : le téléphone EST en pause, « Reprendre » doit être proposé");
  assert.deepEqual(etat(verrou("09:30:05"), libere), { state: "running" }, "exécutés dans l'ordre d'envoi : pas de pause");
  assert.deepEqual(etat(verrou("09:40:00"), libere, c("resume", "09:45:00", { result_code: "resumed", acked_at: "2026-12-01T09:45:05Z" })),
    { state: "running" }, "un « Reprendre » exécuté ensuite libère le téléphone");
  assert.deepEqual(etat(verrou("09:40:00"), { ...libere, acked_at: null }), { state: "running" }, "heure d'exécution inconnue : ordre d'envoi");

  // Le bouton : ce que fera le prochain appui.
  const gist = (b) => [b.action, b.last?.waiting ?? false, b.resumeLink];
  assert.deepEqual(gist(bouton()), ["pause", false, true], "état inconnu : « Pause », et « Reprendre » reste accessible");
  assert.deepEqual(gist(bouton(pause)), ["resume", false, false], "en pause : « Reprendre »");
  assert.deepEqual(gist(bouton(reprise, pause)), ["pause", false, false], "plus en pause : « Pause », sans lien superflu");
  assert.deepEqual(gist(pauseButton([minutee], "TEL-A", Date.parse("2026-12-01T10:10:01Z"), now)), ["pause", false, false], "pause minutée finie : « Pause »");
  const attend = (type) => c(type, "09:59:30", { status: "pending", result_code: null, delivered_at: null });
  assert.deepEqual(gist(bouton(attend("pause"), reprise)), ["pause", true, false], "« Pause » demandée : le bouton attend, il ne dit pas encore « Reprendre »");
  assert.deepEqual(gist(bouton(attend("resume"), pause)), ["resume", true, false], "« Reprendre » demandé : le bouton attend, le téléphone est encore en pause");
  assert.deepEqual(gist(bouton(attend("resume"))), ["resume", true, false], "« Reprendre » demandé par le lien : le lien disparaît pendant l'attente");
  assert.deepEqual(gist(bouton({ ...attend("resume"), created_at: "2026-12-01T09:50:00Z" }, pause)), ["resume", false, false], "téléphone éteint : bouton rendu, l'état réel fait foi");
  assert.deepEqual(gist(bouton({ ...attend("pause"), created_at: "2026-12-01T09:50:00Z" }, pause)), ["resume", false, false]);
  assert.deepEqual(gist(bouton({ ...attend("pause"), device_id: "TEL-B" }, pause)), ["resume", false, false], "l'attente d'un autre téléphone ne bloque pas celui-ci");
}

// --- LOT 29 : bouton « Faire sonner » ↔ « Arrêter la sonnerie » ---------------------------
{
  const { ringButton } = m;
  let n = 0;
  const c = (type, hms, o = {}) => ({ id: `s${++n}`, type, device_id: "TEL-A", payload: {}, status: "pending", result_code: null,
    created_at: `2026-12-01T${hms}Z`, delivered_at: null, acked_at: null, expires_at: "2026-12-01T10:10:00Z", command_receipts: null, ...o });
  const sonne = (hms, o = {}) => c("ring", hms, { status: "acked", result_code: "ringing", delivered_at: `2026-12-01T${hms}Z`, ...o });
  const finie = (raison) => ({ command_receipts: { read_at: null, ring_ended_at: "2026-12-01T09:59:59Z", ring_end_reason: raison } });
  const gist = (...cmds) => { const b = ringButton(cmds, "TEL-A", now, now); return [b.action, b.device, b.last?.waiting ?? false]; };

  assert.deepEqual(gist(), ["ring", "TEL-A", false], "au repos : « Faire sonner »");
  assert.deepEqual(gist(c("ring", "09:59:50")), ["ring", "TEL-A", true], "demandée : le bouton attend, il ne dit pas encore « Arrêter »");
  assert.deepEqual(gist(sonne("09:59:50")), ["stop", "TEL-A", false], "le téléphone sonne : « Arrêter la sonnerie »");
  const recue = (hms) => c("ring", hms, { status: "delivered", delivered_at: `2026-12-01T${hms}Z` });
  assert.deepEqual(gist(recue("09:59:50")), ["stop", "TEL-A", false], "reçue, compte rendu attendu : le parent peut déjà l'arrêter");
  assert.deepEqual(gist(c("ring_stop", "09:59:55"), recue("09:59:50")), ["stop", "TEL-A", true], "arrêt demandé avant tout compte rendu : le bouton attend");
  assert.deepEqual(gist(recue("09:58:30")), ["ring", "TEL-A", true], "reçue il y a plus d'une minute : elle ne sonne plus, le compte rendu peut encore venir");
  assert.deepEqual(gist(c("ring_stop", "09:59:55"), sonne("09:59:50")), ["stop", "TEL-A", true], "arrêt demandé : le bouton attend");
  assert.deepEqual(gist(c("ring_stop", "09:59:55", { status: "acked", result_code: "ring_stopped" }), sonne("09:59:50", finie("parent"))),
    ["ring", "TEL-A", false], "arrêtée par le parent : « Faire sonner » revient");
  assert.deepEqual(gist(sonne("09:59:50", finie("child_button"))), ["ring", "TEL-A", false], "arrêtée par l'enfant");
  assert.deepEqual(gist(sonne("09:58:00")), ["ring", "TEL-A", false], "finie d'elle-même, sans accusé : « Faire sonner » revient");
  assert.deepEqual(gist(c("ring", "09:57:00")), ["ring", "TEL-A", false], "téléphone éteint : bouton rendu après 2 minutes");
  assert.deepEqual(gist(c("ring_stop", "09:57:00"), sonne("09:56:50")), ["ring", "TEL-A", false], "arrêt sans réponse : la sonnerie est finie depuis longtemps");
  assert.deepEqual(gist(c("ring_stop", "09:58:40"), sonne("09:58:30")), ["ring", "TEL-A", true],
    "arrêt sans réponse, sonnerie finie d'elle-même : le libellé suit le téléphone, le bouton attend encore");
  // Deux téléphones : l'arrêt part vers celui qui sonne, même s'il n'est pas celui choisi.
  assert.deepEqual(gist(sonne("09:59:50", { device_id: "TEL-B" })), ["stop", "TEL-B", false]);
  assert.deepEqual(gist(c("ring_stop", "09:59:55", { device_id: "TEL-B" }), sonne("09:59:50", { device_id: "TEL-B" })), ["stop", "TEL-B", true]);
  assert.deepEqual(gist(c("ring", "09:59:58"), sonne("09:59:50", { device_id: "TEL-B" })), ["stop", "TEL-B", false],
    "un téléphone qui sonne vraiment passe avant une sonnerie seulement demandée");
  assert.deepEqual(ringButton([], null, now, now), { action: "ring", device: null, last: null }, "aucun téléphone");
}

// --- LOT 29 : heure d'un résultat, pour ne montrer sous un bouton que les récents -----------
{
  const { resultTimeMs } = m;
  const c = { created_at: "2026-12-01T08:00:00Z", expires_at: "2026-12-01T10:00:00Z", delivered_at: null };
  const heure = (o, status) => new Date(resultTimeMs({ ...c, ...o }, { status })).toISOString().slice(11, 16);
  assert.equal(heure({ delivered_at: "2026-12-01T09:40:00Z" }, "acked"), "09:40", "exécutée : l'heure où le téléphone l'a reçue, pas celle de l'envoi");
  assert.equal(heure({}, "expired"), "10:00", "expirée : sa date limite");
  assert.equal(heure({ delivered_at: "2026-12-01T09:40:00Z" }, "expired"), "10:00", "reçue mais jamais exécutée : sa date limite aussi");
  assert.equal(heure({}, "cancelled"), "08:00", "annulée : l'heure n'est pas connue, on garde celle de l'envoi");
}

// --- Observation n° 2 du 27/12/2026 : « Reçu à 14:32 », heure d'ARRIVÉE du compte rendu ------
{
  const { reportArrivalMs } = m;
  const lu = Date.parse("2026-12-01T09:45:10Z");
  const heure = (o) => new Date(reportArrivalMs(o, lu)).toISOString().slice(11, 19);
  assert.equal(heure({ acked_at: "2026-12-01T09:43:57Z" }), "09:43:57", "l'heure où le serveur a reçu le compte rendu, pas celle de sa lecture");
  assert.equal(heure({ acked_at: null }), "09:45:10", "heure d'arrivée inconnue : celle de la lecture");
  assert.equal(heure({}), "09:45:10", "serveur qui ne la rend pas : celle de la lecture");
  assert.equal(heure({ acked_at: "pas une date" }), "09:45:10", "heure illisible : celle de la lecture");
}

// --- LOT 29 : téléphone visé, gardé tant qu'il est actif -----------------------------------
{
  const { pickTarget } = m;
  assert.equal(pickTarget([], null), null, "appareils pas encore lus, ou aucun appareil");
  assert.equal(pickTarget(["A", "B"], null), "A", "le plus récemment en contact");
  assert.equal(pickTarget(["B", "A"], "A"), "A", "les derniers contacts s'inversent sans cesse : la cible ne bouge pas");
  assert.equal(pickTarget(["B"], "A"), "B", "téléphone retiré : on passe au suivant");
  assert.equal(pickTarget([], "A"), null, "plus aucun téléphone actif");
}

// --- 27/12/2026 : durée de pause tapée par le parent -------------------------------------
{
  const { customPauseMinutes } = m;
  assert.equal(customPauseMinutes("45"), 45);
  assert.equal(customPauseMinutes(" 1440 "), 1440, "24 heures au plus");
  for (const refuse of ["", "0", "1441", "-5", "1.5", "1e2", "abc"]) assert.equal(customPauseMinutes(refuse), null, `« ${refuse} » : pas une durée`);
}

// --- LOT 29 : historique des commandes, avec celles qui sont cochées ------------------------
{
  const { shownCommands, COMMANDS_SHOWN } = m;
  assert.equal(COMMANDS_SHOWN, 6);
  const cmds = Array.from({ length: 12 }, (_, i) => ({ id: `k${i}` }));
  const ids = (coches) => shownCommands(cmds, new Set(coches)).map((x) => x.id).join(" ");
  assert.equal(ids([]), "k0 k1 k2 k3 k4 k5", "les 6 dernières");
  assert.equal(ids(["k2"]), "k0 k1 k2 k3 k4 k5", "cochée parmi les 6 : pas de doublon");
  assert.equal(ids(["k9", "k7"]), "k0 k1 k2 k3 k4 k5 k7 k9", "une commande cochée reste visible quand de nouvelles arrivent");
  assert.equal(ids(["effacée"]), "k0 k1 k2 k3 k4 k5", "cochée mais effacée depuis : rien à montrer");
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

