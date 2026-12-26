/* =============================================================================
   Données 100 % fictives — n'y ajouter aucune donnée réelle.

   Fixtures RÉALISTES pour les captures visuelles (e2e/visual.mjs) — HORS
   production : ces données ne vivent que dans ce script, servies par
   interception réseau (page.route). Aucun mode démo dans l'application.

   Famille fictive « DURAND », enfant « Léa » (profil jeune enfant), une
   tablette appairée, 30 jours de temps d'écran, inventaire d'apps, appels,
   journal d'audit, règles, zones… Les dates sont relatives à « maintenant ».
   ============================================================================= */

import { readFileSync } from "node:fs";

// Version en vigueur des textes légaux (src/lib/legal.ts) : la famille fictive les a
// acceptés (une attestation d'une version antérieure réafficherait l'encadré).
const LEGAL_VERSION = readFileSync(new URL("../src/lib/legal.ts", import.meta.url), "utf8")
  .match(/LEGAL_VERSION = "(\d{4}-\d{2}-\d{2})"/)[1];

const MIN = 60_000;
const H = 60 * MIN;
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const ago = (ms) => iso(now - ms);
/** Clé de jour LOCALE (même calcul que lib/format.ts) décalée de -offset jours. */
export function dayKey(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() - offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const USER = {
  id: "8d1f5b8e-1d7b-4c3e-9a51-6f0c2b7e4a11",
  aud: "authenticated",
  role: "authenticated",
  email: "parent@exemple.fr",
  email_confirmed_at: ago(90 * 24 * H),
  app_metadata: { provider: "email", providers: ["email"] },
  // LOT 15 : proposition de double authentification déjà vue (sinon elle
  // s'afficherait avant la console à la première ouverture).
  user_metadata: { mfa_offer_seen_at: ago(30 * 24 * H) },
  created_at: ago(90 * 24 * H),
  updated_at: ago(24 * H),
};

const FAM = "f0a1b2c3-0000-4000-8000-000000000001";
const CHILD = "c0a1b2c3-0000-4000-8000-000000000002";
const DEV = "d0a1b2c3-0000-4000-8000-000000000003";

const families = [{ id: FAM, name: "DURAND", created_at: ago(40 * 24 * H) }];

const children = [{
  id: CHILD, family_id: FAM, display_name: "Léa", birth_date: `${new Date().getFullYear() - 6}-03-14`,
  age_profile: "young_child", user_id: null, created_at: ago(39 * 24 * H),
}];

const devices = [{
  id: DEV, family_id: FAM, child_id: CHILD, platform: "android", mode: "standard",
  label: "Tablette Android", model: "Tablette Android", enrolled_at: ago(38 * 24 * H),
  last_seen_at: ago(5 * MIN), revoked_at: null,
}];

const device_status = [{
  id: "s1", device_id: DEV, child_id: CHILD, battery_level: 76, is_charging: false,
  storage_total_bytes: 64 * 1024 ** 3, storage_free_bytes: Math.round(18.4 * 1024 ** 3),
  perm_usage_access: true, perm_overlay: true, perm_notifications: true, perm_location: true,
  captured_at: ago(5 * MIN),
}];

/* --- Applications & temps d'écran (30 jours) ----------------------------- */
const APPS = [
  { pkg: "org.khanacademy.kids", label: "Khan Academy Kids", cat: "productivity", base: 48 },
  { pkg: "com.google.android.apps.youtube.kids", label: "YouTube Kids", cat: "video", base: 40 },
  { pkg: "com.tocaboca.tocalifeworld", label: "Toca Boca World", cat: "game", base: 25 },
  { pkg: "com.android.camera", label: "Appareil photo", cat: "image", base: 9 },
  { pkg: "com.kids.drawing", label: "Dessin", cat: "image", base: 6 },
  { pkg: "com.spotify.kids", label: "Spotify Kids", cat: "audio", base: 7 },
];
// Profil hebdomadaire réaliste (minutes totales par jour, aujourd'hui en dernier).
const WEEK = [100, 125, 110, 150, 75, 190, 135];

const usage_daily = [];
for (let off = 29; off >= 0; off--) {
  const target = off < 7 ? WEEK[6 - off] : 70 + ((off * 37) % 80);
  const weight = APPS.reduce((s, a) => s + a.base, 0);
  APPS.forEach((a, i) => {
    const minutes = Math.max(1, Math.round((a.base / weight) * target * (0.85 + ((off + i) % 4) * 0.08)));
    usage_daily.push({
      id: `u-${off}-${i}`, child_id: CHILD, device_id: DEV, day: dayKey(off),
      package_name: a.pkg, app_label: a.label, category: a.cat,
      total_foreground_ms: minutes * MIN, launch_count: 2 + ((off + i) % 6),
      last_used_at: iso(now - off * 24 * H - (i + 1) * 40 * MIN),
    });
  });
}
usage_daily.sort((a, b) => b.day.localeCompare(a.day));

const EXTRA_APPS = [
  ["com.android.chrome", "Chrome", null, true], ["com.google.android.calculator", "Calculatrice", "productivity", true],
  ["com.android.settings", "Paramètres", null, true], ["com.duolingo", "Duolingo ABC", "productivity", false],
  ["com.lego.duplo.world", "LEGO DUPLO World", "game", false], ["com.storytel.kids", "Histoires du soir", "audio", false],
];
const app_inventory = [
  ...APPS.map((a, i) => ({
    id: `inv-${i}`, family_id: FAM, child_id: CHILD, device_id: DEV, package_name: a.pkg, app_label: a.label, category: a.cat,
    is_system: a.pkg === "com.android.camera", installed_at: ago((30 + i * 9) * 24 * H),
    first_seen_at: ago(38 * 24 * H), last_seen_at: ago(5 * MIN), removed_at: null,
  })),
  ...EXTRA_APPS.map(([pkg, label, cat, sys], i) => ({
    id: `inv-x${i}`, family_id: FAM, child_id: CHILD, device_id: DEV, package_name: pkg, app_label: label, category: cat,
    is_system: sys, installed_at: i === 5 ? ago(26 * H) : ago((60 + i) * 24 * H),
    first_seen_at: i === 5 ? ago(26 * H) : ago(38 * 24 * H), last_seen_at: ago(5 * MIN), removed_at: null,
  })),
];

const comm_events = [
  ["incoming", 4 * MIN + 12_000, 2 * H, "a91f3c", "0001"], ["outgoing", 2 * MIN, 5 * H, "7be20d", "0002"],
  ["missed", null, 26 * H, "a91f3c", "0001"], ["incoming", 11 * MIN, 30 * H, "c40e88", "0003"],
  // Dernier appel : RÉELLEMENT anonyme (numéro masqué par l'appelant). Le serveur ne garde
  // alors ni code ni chiffres (migration 0096) ; la console affiche « Numéro masqué ».
  ["outgoing", 45_000, 52 * H, "a91f3c", "0001"], ["blocked", null, 70 * H, null, null],
].map(([direction, duration_ms, back, hash, last4], i) => ({
  id: `call-${i}`, child_id: CHILD, device_id: DEV, kind: "call", direction,
  counterparty_hash: hash ? `${hash}5f0e2d9c` : null, counterparty_last4: last4, duration_ms, occurred_at: ago(back),
}));

const audit_log = [
  ["pairing_code_created", 22 * MIN], ["device_enrolled", 38 * 24 * H], ["pairing_code_created", 38 * 24 * H + 10 * MIN],
  ["family_created", 40 * 24 * H],
].map(([action, back], i) => ({
  id: `audit-${i}`, action, actor_role: "owner", subject_child_id: CHILD, created_at: ago(back), detail: {},
}));

/* --- Règles ---------------------------------------------------------------- */
const access_policies = [{
  id: "pol-1", family_id: FAM, child_id: CHILD, enforcement_mode: "standard", daily_limit_minutes: 150,
  grace_enabled: true, grace_minutes: 1, grace_uses_per_day: 1, block_new_apps: true,
  max_content_rating: "PEGI 7", lock_system_settings: false, vacation_from: null, vacation_until: null, shared_limit: true,
}];
const app_rules = [
  { id: "ar-1", family_id: FAM, child_id: CHILD, target_type: "category", target_value: "game", action: "limit", daily_limit_minutes: 30, created_at: ago(30 * 24 * H) },
  { id: "ar-2", family_id: FAM, child_id: CHILD, target_type: "category", target_value: "video", action: "limit", daily_limit_minutes: 45, created_at: ago(30 * 24 * H) },
  { id: "ar-3", family_id: FAM, child_id: CHILD, target_type: "package", target_value: "org.khanacademy.kids", action: "always_allow", daily_limit_minutes: null, created_at: ago(30 * 24 * H) },
];
const schedules = [{ id: "sch-1", family_id: FAM, name: "Nuit en semaine", kind: "downtime", created_at: ago(30 * 24 * H) }];
const schedule_windows = [{ id: "win-1", schedule_id: "sch-1", dow_mask: 0b0111110, start_minute: 19 * 60 + 30, end_minute: 7 * 60 }];
const child_schedules = [{ id: "cs-1", family_id: FAM, child_id: CHILD, schedule_id: "sch-1", enabled: true }];
const commands = [{
  id: "cmd-1", family_id: FAM, child_id: CHILD, device_id: DEV, type: "ring", payload: {}, status: "acked",
  expires_at: ago(-H), delivered_at: ago(2 * H), acked_at: ago(2 * H), created_at: ago(2 * H),
}];

/* --- Échanges ------------------------------------------------------------- */
const requests = [
  { id: "req-1", family_id: FAM, child_id: CHILD, device_id: DEV, kind: "extra_time", payload: { minutes: 15, scope: "global" }, status: "pending", child_note: "Je finis mon dessin animé", parent_note: null, decided_by: null, decided_at: null, created_at: ago(12 * MIN) },
  { id: "req-2", family_id: FAM, child_id: CHILD, device_id: DEV, kind: "unblock_app", payload: { package_name: "com.lego.duplo.world" }, status: "pending", child_note: null, parent_note: null, decided_by: null, decided_at: null, created_at: ago(3 * H) },
  { id: "req-3", family_id: FAM, child_id: CHILD, device_id: DEV, kind: "extra_time", payload: { minutes: 10, scope: "global" }, status: "approved", child_note: null, parent_note: null, decided_by: USER.id, decided_at: ago(27 * H), created_at: ago(27 * H) },
];
const messages = [
  ["parent", "Coucou Léa, on part au parc à 16 h !", 3 * H, true],
  ["child", "D'accord ! Je peux prendre mon vélo ?", 3 * H - 4 * MIN, true],
  ["parent", "Oui, n'oublie pas ton casque.", 3 * H - 6 * MIN, true],
].map(([sender, body, back, read], i) => ({
  id: `msg-${i}`, family_id: FAM, child_id: CHILD, sender, body, read_at: read ? ago(back - MIN) : null, created_at: ago(back),
}));

/* --- Localisation & sécurité ---------------------------------------------- */
// Centre d'un grand parc public (aucun sens résidentiel).
const HOME = [45.7772, 4.8556];
const location_settings = [{
  id: "ls-1", family_id: FAM, child_id: CHILD, enabled: true, mode: "periodic",
  periodic_interval_sec: 900, retention_days: 30, high_accuracy: false,
  geofence_alerts_enabled: true,   // migration 0030
}];
const location_fixes = Array.from({ length: 12 }, (_, i) => ({
  id: `fix-${i}`, child_id: CHILD, device_id: DEV, captured_at: ago(i * 15 * MIN + 4 * MIN),
  latitude: HOME[0] + Math.sin(i / 2) * 0.0022, longitude: HOME[1] + i * 0.00045, accuracy_m: 12 + (i % 4) * 3,
  source: "periodic", battery_level: 76,
}));
const geofences = [
  { id: "gf-1", family_id: FAM, child_id: CHILD, name: "Maison", type: "home", center_lat: HOME[0], center_lng: HOME[1], radius_m: 150, enabled: true, notify_enter: true, notify_exit: true, created_at: ago(30 * 24 * H) },
  { id: "gf-2", family_id: FAM, child_id: CHILD, name: "École des Tilleuls", type: "school", center_lat: HOME[0] + 0.004, center_lng: HOME[1] + 0.006, radius_m: 200, enabled: true, notify_enter: true, notify_exit: false, created_at: ago(30 * 24 * H) },
];
const geofence_events = [
  { id: "ge-1", child_id: CHILD, device_id: DEV, geofence_id: "gf-1", geofence_name: "Maison", transition: "enter", occurred_at: ago(50 * MIN) },
  { id: "ge-2", child_id: CHILD, device_id: DEV, geofence_id: "gf-2", geofence_name: "École des Tilleuls", transition: "exit", occurred_at: ago(80 * MIN) },
];
const sos_events = [{
  id: "sos-1", family_id: FAM, child_id: CHILD, device_id: DEV, status: "resolved", message: null,
  started_at: ago(9 * 24 * H), acked_by: USER.id, acked_at: ago(9 * 24 * H - 2 * MIN), ended_at: ago(9 * 24 * H - 20 * MIN),
}];
const safety_alerts = [{
  id: "sa-1", child_id: CHILD, device_id: DEV, kind: "low_battery", battery_level: 14, location_fix_id: null,
  acknowledged_at: ago(2 * 24 * H), acknowledged_by: USER.id, created_at: ago(2 * 24 * H + H),
}];

/* --- Filtrage ------------------------------------------------------------- */
// Catégories sans liste (armes, haine) jamais enregistrées (LOT 13b) ; sites
// autorisés consignés aussi, pour montrer « contacté N fois » et les adresses protégées.
const filter_policy = [{
  id: "fp-1", family_id: FAM, child_id: CHILD, enabled: true, age_preset: "young_child",
  blocked_categories: ["adult", "violence", "gambling", "drugs", "dating", "malware"],
  safe_search: true, youtube_restriction: "strict", whitelist_only: false, ask_to_browse: true,
  log_allowed: true, retention_days: 30,
}];
const filter_rules = [
  { id: "fr-1", family_id: FAM, child_id: CHILD, domain: "lumni.fr", action: "allow", note: null, created_at: ago(20 * 24 * H) },
  { id: "fr-2", family_id: FAM, child_id: CHILD, domain: "vikidia.org", action: "allow", note: "ask_to_browse", created_at: ago(6 * 24 * H) },
  { id: "fr-3", family_id: FAM, child_id: CHILD, domain: "exemple-jeux-en-ligne.com", action: "block", note: null, created_at: ago(15 * 24 * H) },
  // Ancienne règle sur un sous-domaine : bloque ENCORE une partie de vikidia.org (conflit montré).
  { id: "fr-4", family_id: FAM, child_id: CHILD, domain: "fr.vikidia.org", action: "block", note: null, created_at: ago(30 * 24 * H) },
];
// État du filtrage, avec l'appareil joint (select devices!inner(…)). La 2ᵉ ligne
// est celle d'un ancien appareil RETIRÉ : elle ne doit pas apparaître.
const filter_status = [
  { id: "fs-1", child_id: CHILD, device_id: DEV, vpn_active: true, last_active_at: ago(2 * MIN), last_revoked_at: null,
    bypass_reason: null, reactivation_requested_at: null, reactivation_notified_at: null, notifications_blocked: false,
    updated_at: ago(2 * MIN), devices: { id: DEV, label: "Tablette Android", model: "Tablette Android", revoked_at: null } },
  { id: "fs-0", child_id: CHILD, device_id: "d0a1b2c3-0000-4000-8000-0000000000aa", vpn_active: false,
    last_active_at: ago(45 * 24 * H), last_revoked_at: ago(41 * 24 * H), updated_at: ago(41 * 24 * H),
    devices: { id: "d0a1b2c3-0000-4000-8000-0000000000aa", label: "Ancien téléphone", model: null, revoked_at: ago(39 * 24 * H) } },
];
const domain_events = [
  ["casino-exemple.com", "gambling", "blocked", 4 * H],
  ["pubs-exemple.net", "ads_trackers", "blocked", 6 * H],
  ["fr.vikidia.org", null, "blocked", 70 * MIN],
  ["www.google.fr", null, "rewritten", 52 * MIN],
  ["youtubei.googleapis.com", null, "rewritten", 41 * MIN],
  ["i.ytimg.com", null, "allowed", 40 * MIN],
  ["rr4---sn-exemple.googlevideo.com", null, "allowed", 39 * MIN],
  ["fonts.googleapis.com", null, "allowed", 31 * MIN],
  ["mtalk.google.com", null, "allowed", 25 * MIN],
  ["www.lumni.fr", null, "allowed", 2 * H],
  ["www.google.fr", null, "rewritten", 26 * H],
  ["exemple-jeux-en-ligne.com", null, "blocked", 27 * H],
  ["www.youtube.com", null, "rewritten", 28 * H],
].map(([domain, category, action, back], i) => ({
  id: `de-${i + 1}`, child_id: CHILD, device_id: DEV, domain, category, action, occurred_at: ago(back),
}));

// LOT 14 — centre d'alertes (parent_alert_reads : marque de lecture du parent connecté).
const palert = (i, type, back, over = {}) => ({
  id: `pa-${i}`, family_id: FAM, child_id: CHILD, device_id: DEV, type, severity: "info",
  source_table: null, source_id: null, detail: {}, repeat_count: 1,
  occurred_at: ago(back), last_occurred_at: ago(back), created_at: ago(back),
  push_state: "sent", push_skip_reason: null, push_targets: 2, push_sent: 2, first_notified_at: ago(back),
  parent_alert_reads: [], ...over,
});
const parent_alerts = [
  palert(1, "request", 12 * MIN),
  palert(2, "zone_enter", 3 * H, { detail: { zone: "École" }, repeat_count: 2 }),
  palert(3, "low_battery", 2 * 24 * H + H, { severity: "warning", detail: { battery_level: 14 }, parent_alert_reads: [{ read_at: ago(2 * 24 * H) }] }),
  palert(4, "new_app", 3 * 24 * H, { detail: { apps: ["Jeu Exemple"] }, push_state: "skipped", push_skip_reason: "no_subscriber", push_targets: 0, push_sent: 0, parent_alert_reads: [{ read_at: ago(3 * 24 * H) }] }),
  palert(6, "not_arrived", 4 * 24 * H, { device_id: null, severity: "warning", detail: { zone: "École", expected_minute: 510, silent: false }, parent_alert_reads: [{ read_at: ago(4 * 24 * H) }] }),
  palert(5, "sos", 9 * 24 * H, { severity: "critical", push_sent: 1, parent_alert_reads: [{ read_at: ago(9 * 24 * H) }] }),
];

export const TABLES = {
  families, children, devices, device_status, usage_daily, app_inventory, comm_events, audit_log,
  access_policies, screen_time_limits: [], app_rules, schedules, schedule_windows, child_schedules,
  time_grants: [], commands, requests, messages, location_settings, location_fixes, geofences,
  geofence_events, sos_events, safety_alerts, filter_policy, filter_rules, filter_status, domain_events,
  safety_settings: [], safety_signals: [], safety_status: [], privacy_pauses: [],
  // LOT 15 : attestation du parent enregistrée et réponse de Léa (sinon la console
  // demande l'attestation avant tout appairage), sans note d'âge ni demande en cours.
  consents: [
    { id: "cs-1", family_id: FAM, child_id: CHILD, purpose: "parental_authority", basis: "parental_authority", granted: true, granted_by: USER.id, version: LEGAL_VERSION, source: "rpc", created_at: ago(39 * 24 * H) },
    { id: "cs-2", family_id: FAM, child_id: CHILD, purpose: "child_informed", basis: "parental_authority", granted: true, granted_by: USER.id, version: LEGAL_VERSION, source: "rpc", created_at: ago(39 * 24 * H) },
    { id: "cs-3", family_id: FAM, child_id: CHILD, purpose: "supervision", basis: "child_assent", granted: true, granted_by: null, version: LEGAL_VERSION, source: "rpc", created_at: ago(38 * 24 * H) },
  ],
  child_notices: [], data_requests: [], family_invitations: [],
  parent_alerts, alert_preferences: [],
  // LOT 17 : fréquence des relevés de l'enfant (15 min).
  report_settings: [{ child_id: CHILD, family_id: FAM, interval_min: 15, updated_at: ago(2 * 24 * H) }],
};

export const RPC = {
  // LOT 15 — adultes de la famille, journal nommé, état des codes de secours.
  family_members: () => ([
    { user_id: USER.id, role: "owner", display_name: "Maman", email: USER.email, joined_at: ago(40 * 24 * H), is_self: true, mfa_enabled: false },
  ]),
  family_audit_log: () => audit_log.map((a) => ({
    ...a, actor_id: USER.id, actor_name: "Maman", child_name: "Léa", target_table: null, target_id: null, target_name: null,
  })),
  mfa_recovery_status: () => ({ mfa_enabled: false, codes_remaining: 0, generated_at: null }),
  maintenance_status: () => ({ last_retention_at: new Date(Date.now() - 5 * 3600e3).toISOString() }),
  // LOT 14 : serveur d'envoi configuré (clé PUBLIQUE VAPID d'exemple), 2 alertes non lues.
  alerts_capabilities: () => ({ push_ready: true, vapid_public_key: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U", email_available: false }),
  alerts_unread_count: () => parent_alerts.filter((a) => a.parent_alert_reads.length === 0).length,
  push_subscriptions_list: () => [
    { id: "sub-1", label: "iPhone · Console installée", created_at: ago(20 * 24 * H), last_success_at: ago(3 * H), last_failure_at: null, last_error: null, disabled_at: null, endpoint_hash: "a".repeat(64) },
    { id: "sub-2", label: "Mac · Chrome", created_at: ago(40 * 24 * H), last_success_at: null, last_failure_at: ago(5 * 24 * H), last_error: "subscription_gone", disabled_at: ago(5 * 24 * H), endpoint_hash: "b".repeat(64) },
  ],
  // Code FICTIF au format LOT 12 : 10 caractères base32 Crockford, groupé 5+5.
  pairing_start: () => ({ code: "7KQ2MX9D4F", code_display: "7KQ2M-X9D4F", expires_at: iso(now + 10 * MIN), mode: "standard" }),
};
