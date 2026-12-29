#!/usr/bin/env node
/* =============================================================================
   LOT 32 — Logique PURE de la page Réglages (npm run test:logic) :
     - src/lib/reglagesEtat.ts : les lignes d'état disent vrai (« actif » se gagne,
       ce qui n'a pas été lu se dit, une alerte ne se perd jamais) ;
     - src/components/settings/choixNumero.ts : un choix se voit tout de suite, un
       échec remet la valeur d'avant, la relecture du serveur fait foi.
   Données fictives : famille DURAND, numéros de la plage réservée à la fiction.
   ============================================================================= */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "logic-reglages-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

/** Transpile un module .ts PUR (imports de types seulement) et l'importe. */
async function load(rel, src = readFileSync(join(root, rel), "utf8")) {
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  if (/^\s*import\s(?!type)/m.test(out)) throw new Error(`${rel} n'est pas pur (import à l'exécution)`);
  const file = join(work, rel.replace(/[\\/]/g, "_").replace(/\.tsx?$/, ".mjs"));
  writeFileSync(file, out);
  return import(pathToFileURL(file).href);
}

const E = await load("src/lib/reglagesEtat.ts");
const C = await load("src/components/settings/choixNumero.ts");
const fr = (await load("src/i18n/locales/fr.ts")).default;

const HIER = "2026-01-14T18:00:00+00:00";
const CE_MATIN = "2026-01-15T08:00:00+00:00";
const codes = (lignes) => lignes.map((l) => l.code);
const de = (lignes, code) => lignes.find((l) => l.code === code);

/* --- Notifications de cet appareil ------------------------------------------- */

const APPAREIL = { support: "ok", serveur: true, lu: true, ici: true, enEchec: false, expire: false, refusees: false };

test("notifications : « actives » seulement si CET appareil est abonné", () => {
  const cas = [
    ["abonné", {}, ["push_active"]],
    ["pas abonné", { ici: false }, ["push_inactive"]],
    ["lecture en cours ou en échec", { ici: false, serveur: null, lu: false }, ["push_unread"]],
    ["liste des appareils non lue", { ici: false, lu: false }, ["push_unread"]],
    ["serveur pas prêt", { ici: false, serveur: false }, ["push_server"]],
    ["refusées dans le navigateur", { ici: false, refusees: true }, ["push_denied"]],
    ["abonnement expiré", { ici: false, expire: true }, ["push_renew"]],
    ["dernier envoi en échec", { enEchec: true }, ["push_failing", "push_active"]],
    ["iPhone sans console installée", { support: "ios-needs-install", ici: false }, ["push_ios"]],
    ["iPhone en mode Isolement", { support: "lockdown_suspected", ici: false }, ["push_lockdown"]],
    ["navigateur trop ancien", { support: "unsupported", ici: false }, ["push_unsupported"]],
  ];
  for (const [nom, plus, attendu] of cas) assert.deepEqual(codes(E.etatNotifications({ ...APPAREIL, ...plus })), attendu, nom);
});

test("notifications : un refus ou un abonnement expiré se voit même si la lecture a échoué", () => {
  const enEchec = { ici: false, serveur: null, lu: false };
  assert.deepEqual(codes(E.etatNotifications({ ...APPAREIL, ...enEchec, refusees: true })), ["push_denied"]);
  assert.deepEqual(codes(E.etatNotifications({ ...APPAREIL, ...enEchec, expire: true })), ["push_renew"]);
  assert.deepEqual(codes(E.etatNotifications({ ...APPAREIL, ici: false, serveur: false, refusees: true })), ["push_denied", "push_server"]);
});

/* --- SMS et WhatsApp ----------------------------------------------------------- */

/** Un numéro Free en ordre de marche : c'est le point de départ de chaque cas. */
const numero = (plus = {}) => ({
  id: "n1", phone: "+33639980001", label: "Parent 1", verified: true, carrier: "free",
  sms_enabled: true, whatsapp_enabled: false, show_to_child: true, code_pending: false,
  free: { stored_at: HIER, last_ok_at: HIER, auth_failed_at: null }, callmebot: null,
  sms_ready: true, sms_route: "free", whatsapp_ready: false, whatsapp_route: null,
  channels: { sms: { last_sent_at: HIER, last_failed_at: null, last_error: null }, whatsapp: { last_sent_at: null, last_failed_at: null, last_error: null } },
  ...plus,
});
const second = (plus = {}) => numero({ id: "n2", phone: "+33639980002", label: "Parent 2", ...plus });
const relais = (phones, plus = {}) => ({
  sms_ready: false, whatsapp_ready: false, function_configured: true, probed_at: HIER, terms_ok: true,
  episode_cap: 10, daily_cap: 30, sms_cost_cents: 8, whatsapp_cost_cents: 6, month_sms: 0, month_whatsapp: 0,
  free_available: true, callmebot_available: false, callmebot_terms_ok: true, month_sms_free: 0, phones, ...plus,
});
const WHATSAPP_CMB = {
  whatsapp_enabled: true, whatsapp_ready: true, whatsapp_route: "callmebot",
  callmebot: { stored_at: HIER, last_ok_at: HIER, auth_failed_at: null },
};

test("relais : rien de lu, puis aucun numéro", () => {
  assert.deepEqual(codes(E.etatRelais(null)), ["relay_unread"]);
  assert.deepEqual(codes(E.etatRelais({ sms_ready: true })), ["relay_unread"], "réponse sans liste de numéros");
  assert.deepEqual(codes(E.etatRelais(relais([]))), ["relay_none"]);
  assert.deepEqual(codes(E.etatRelais(relais([], { terms_ok: false }))), ["relay_terms", "relay_none"]);
});

test("SMS : compte les numéros qui reçoivent vraiment, et nomme la bonne route", () => {
  const lire = (phones, plus) => E.etatRelais(relais(phones, plus)).map((l) => [l.code, l.count, l.part]);
  const payant = { carrier: "orange", free: null, sms_route: "twilio" };
  assert.deepEqual(lire([numero(), second()]), [["sms_free", 2, 2]]);
  assert.deepEqual(lire([numero(), second(payant)]), [["sms_mixed", 2, 1]]);
  assert.deepEqual(lire([numero(payant)]), [["sms_active", 1, 0]]);
  // Une clé enregistrée ne suffit pas : c'est la route rendue par le serveur qui compte.
  assert.deepEqual(lire([numero({ sms_route: "twilio" })]), [["sms_active", 1, 0]]);
  assert.deepEqual(lire([numero({ sms_enabled: false })]), [["sms_inactive", 0, 0]]);
});

test("SMS : une seule condition manquante retire le numéro du compte, et l'alerte nomme ce numéro", () => {
  const echec = { last_sent_at: HIER, last_failed_at: CE_MATIN, last_error: "http_500" };
  const cas = [
    ["numéro à vérifier", { verified: false }, "phones_unverified"],
    ["clé Free refusée", { free: { stored_at: HIER, last_ok_at: null, auth_failed_at: CE_MATIN } }, "free_refused"],
    ["dernier envoi en échec", { channels: { ...numero().channels, sms: echec } }, "sms_failed"],
    ["coché sans route", { sms_ready: false, sms_route: null }, "sms_no_route"],
    ["case décochée", { sms_enabled: false }, null],
  ];
  for (const [nom, plus, alerte] of cas) {
    const lignes = E.etatRelais(relais([numero(), second(plus)]));
    assert.equal(de(lignes, "sms_free")?.count, 1, `${nom} : un seul numéro actif`);
    assert.deepEqual(lignes.filter((l) => l.ton === "alerte").map((l) => [l.code, l.noms]), alerte ? [[alerte, ["Parent 2"]]] : [], nom);
    assert.equal(E.canalActif(relais([]), second(plus), "sms"), false, nom);
    assert.deepEqual(E.alertesNumero(relais([]), second(plus)), alerte ? [alerte] : [], `${nom} : l'en-tête du numéro dit la même chose`);
  }
});

test("clé refusée, service payant qui prend le relais (0085, relay_phone_route) : la carte dit que le numéro reçoit, l'alerte reste", () => {
  const refusee = { stored_at: HIER, last_ok_at: null, auth_failed_at: CE_MATIN };
  const relaye = numero({ free: refusee, sms_route: "twilio" });
  const carte = (p, plus) => { const e = E.etatNumero(relais([], plus), p); return [e.code, e.ton]; };
  assert.deepEqual(carte(relaye, { sms_ready: true }), ["sms", "actif"]);
  const whatsapp = numero({ ...WHATSAPP_CMB, callmebot: refusee, whatsapp_route: "twilio" });
  assert.deepEqual(carte(whatsapp, { whatsapp_ready: true }), ["both", "actif"]);
  // « actif sur N numéros » le compte aussi : un SOS partirait. L'alerte reste, il y a une clé à refaire.
  assert.deepEqual(codes(E.etatRelais(relais([relaye], { sms_ready: true }))), ["free_refused", "sms_active"]);
  assert.deepEqual(codes(E.etatRelais(relais([whatsapp], { whatsapp_ready: true }))), ["sms_free", "cmb_refused", "wa_active"]);
  const deux = E.etatRelais(relais([relaye, second()], { sms_ready: true }));
  assert.deepEqual([de(deux, "sms_mixed").count, de(deux, "sms_mixed").part], [2, 1]);
  // Sans service payant, la clé refusée reste la seule route : plus rien ne part.
  assert.deepEqual(carte(numero({ free: refusee })), ["none", "alerte"]);
  assert.deepEqual(carte(numero({ free: refusee, sms_route: undefined })), ["none", "alerte"], "route non dite : on ne promet rien");
  // Le service payant échoue à son tour : cela se dit aussi.
  const rate = { ...relaye, channels: { ...relaye.channels, sms: { last_sent_at: null, last_failed_at: CE_MATIN, last_error: "http_500" } } };
  assert.deepEqual(codes(E.etatRelais(relais([rate], { sms_ready: true }))), ["free_refused", "sms_failed"]);
});

test("SMS : un envoi réussi depuis efface l'échec ; un échec plus récent compte", () => {
  const avec = (sent, failed) => numero({ channels: { ...numero().channels, sms: { last_sent_at: sent, last_failed_at: failed, last_error: "http_500" } } });
  assert.equal(E.dernierEnvoiEnEchec(avec(CE_MATIN, HIER), "sms"), false);
  assert.equal(E.dernierEnvoiEnEchec(avec(HIER, CE_MATIN), "sms"), true);
  assert.equal(E.dernierEnvoiEnEchec(avec(null, HIER), "sms"), true);
  assert.equal(E.dernierEnvoiEnEchec(avec(null, null), "sms"), false);
  // Horodatages du serveur : la partie après la seconde n'a pas toujours la même longueur.
  assert.equal(E.dernierEnvoiEnEchec(avec("2026-01-15T08:00:00+00:00", "2026-01-15T08:00:00.5+00:00"), "sms"), true);
  assert.equal(E.dernierEnvoiEnEchec(avec("2026-01-15T08:00:00.123456+00:00", "2026-01-15T08:00:00.12+00:00"), "sms"), false);
});

test("textes à accepter : rien n'est actif, une seule alerte le dit", () => {
  const lignes = E.etatRelais(relais([numero(), second()], { terms_ok: false }));
  assert.deepEqual(codes(lignes), ["relay_terms"]);
  assert.equal(E.canalActif(relais([], { terms_ok: false }), numero(), "sms"), false);
  // Serveur plus ancien, sans ce champ : les textes ne bloquent pas.
  assert.equal(E.canalActif(relais([], { terms_ok: undefined }), numero(), "sms"), true);
});

test("champ absent : « état non lu », jamais « actif » ni « inactif »", () => {
  const sans = (champ) => { const p = numero(); delete p[champ]; return p; };
  for (const champ of ["verified", "sms_enabled", "channels"]) {
    assert.equal(E.canalActif(relais([]), sans(champ), "sms"), null, champ);
    assert.deepEqual(codes(E.etatRelais(relais([sans(champ)]))), ["sms_unread"], champ);
    assert.equal(E.etatNumero(relais([]), sans(champ)).code, "unread", champ);
  }
  // La route manque sur le numéro ET sur le serveur.
  assert.equal(E.canalActif(relais([], { sms_ready: undefined }), sans("sms_ready"), "sms"), null);
  // Un « non » certain l'emporte sur ce qu'on ignore.
  const decoche = sans("channels"); decoche.sms_enabled = false;
  assert.equal(E.canalActif(relais([]), decoche, "sms"), false);
});

test("alerte : jamais perdue parce qu'un autre champ manque, ou qu'un autre numéro marche", () => {
  const refusee = second({ free: { stored_at: HIER, last_ok_at: null, auth_failed_at: CE_MATIN }, channels: undefined });
  assert.deepEqual(codes(E.etatRelais(relais([numero(), refusee]))), ["free_refused", "sms_free"]);
  assert.deepEqual(codes(E.etatRelais(relais([refusee]))), ["free_refused"]);
  // Clé refusée : l'échec qui en découle ne fait pas une deuxième alerte.
  const lesDeux = numero({ free: refusee.free, channels: { ...numero().channels, sms: { last_sent_at: null, last_failed_at: CE_MATIN, last_error: "http_403" } } });
  assert.deepEqual(codes(E.etatRelais(relais([lesDeux]))), ["free_refused"]);
  // Numéro sans nom : on montre le numéro.
  assert.deepEqual(E.etatRelais(relais([numero({ label: " ", verified: false })]))[0].noms, ["+33639980001"]);
});

test("WhatsApp : montré s'il peut servir ici ; CallMeBot reste « non officiel »", () => {
  const lire = (p, plus) => codes(E.etatRelais(relais([p], plus)));
  assert.deepEqual(lire(numero()), ["sms_free"], "ni prestataire, ni CallMeBot, ni case cochée");
  assert.deepEqual(lire(numero(), { callmebot_available: true }), ["sms_free", "wa_inactive"]);
  assert.deepEqual(lire(numero(WHATSAPP_CMB)), ["sms_free", "wa_callmebot"]);
  assert.deepEqual(lire(numero({ ...WHATSAPP_CMB, whatsapp_route: "twilio" })), ["sms_free", "wa_active"]);
  assert.deepEqual(lire(numero({ whatsapp_enabled: true })), ["sms_free", "wa_no_route"], "coché sans route");
  assert.deepEqual(lire(numero({ ...WHATSAPP_CMB, callmebot: { stored_at: HIER, last_ok_at: null, auth_failed_at: CE_MATIN } })), ["sms_free", "cmb_refused"]);
  const deux = E.etatRelais(relais([numero(WHATSAPP_CMB), second({ ...WHATSAPP_CMB, whatsapp_route: "twilio" })]));
  assert.deepEqual([de(deux, "wa_mixed").count, de(deux, "wa_mixed").part], [2, 1]);
  for (const forme of [fr.views.settings.etat.wa_callmebot.one, fr.views.settings.etat.wa_callmebot.other, fr.views.settings.etat.wa_mixed]) assert.match(forme, /non officiel/);
});

test("carte d'un numéro : ce qu'il reçoit vraiment", () => {
  const lire = (plus, o = {}) => { const e = E.etatNumero(relais([], o), numero(plus)); return [e.code, e.ton]; };
  assert.deepEqual(lire({}), ["sms", "actif"]);
  assert.deepEqual(lire(WHATSAPP_CMB), ["both", "actif"]);
  assert.deepEqual(lire({ ...WHATSAPP_CMB, sms_enabled: false }), ["whatsapp", "actif"]);
  assert.deepEqual(lire({ verified: false }), ["unverified", "alerte"]);
  assert.deepEqual(lire({ sms_enabled: false }), ["none", "neutre"], "rien de coché : le choix du parent");
  assert.deepEqual(lire({ sms_ready: false, sms_route: null }), ["none", "alerte"], "coché, mais rien ne part");
  assert.deepEqual(lire({}, { terms_ok: false }), ["none", "alerte"]);
  // Un envoi raté ne dit pas que le suivant ratera : la carte ne dit que ce que l'on sait.
  const echec = { channels: { ...numero().channels, sms: { last_sent_at: HIER, last_failed_at: CE_MATIN, last_error: "http_500" } } };
  assert.deepEqual(lire(echec), ["failed", "alerte"]);
  assert.deepEqual(lire({ ...echec, ...WHATSAPP_CMB }), ["whatsapp", "actif"]);
  assert.deepEqual(lire({ ...WHATSAPP_CMB, sms_enabled: false, channels: { ...numero().channels, whatsapp: echec.channels.sms } }), ["failed", "alerte"]);
  assert.deepEqual(lire(echec, { terms_ok: false }), ["none", "alerte"], "textes à accepter : rien ne part");
  assert.deepEqual(lire({ ...echec, free: { stored_at: HIER, last_ok_at: null, auth_failed_at: CE_MATIN } }), ["none", "alerte"], "clé refusée : rien ne part");
  assert.deepEqual(lire({ ...echec, sms_enabled: false }), ["none", "neutre"], "case décochée depuis");
});

test("route d'un numéro : même règle que phoneChannelReady (lib/sosRelay.ts)", async () => {
  const source = readFileSync(join(root, "src/lib/sosRelay.ts"), "utf8");
  const fonctions = ["relayReady", "phoneChannelReady"].map((nom) => {
    const f = new RegExp(`export function ${nom}\\([\\s\\S]*?\\r?\\n}\\r?\\n`).exec(source);
    assert.ok(f, `fonction ${nom} introuvable`);
    return f[0];
  });
  const { phoneChannelReady } = await load("extrait-sosRelay.ts", fonctions.join("\n"));
  for (const canal of ["sms", "whatsapp"]) for (const duNumero of [true, false, undefined]) for (const duServeur of [true, false]) {
    const p = numero({ ...WHATSAPP_CMB, [`${canal}_ready`]: duNumero });
    const o = relais([p], { [`${canal}_ready`]: duServeur });
    assert.equal(E.canalActif(o, p, canal), phoneChannelReady(o, p, canal), `${canal} : numéro ${duNumero}, serveur ${duServeur}`);
  }
});

/* --- Telegram -------------------------------------------------------------------- */

const telegram = (plus = {}) => ({
  available: true, function_configured: true, terms_ok: true, can_manage: true,
  bot: { username: "alertes_durand_bot", stored_at: HIER, checked_at: HIER, last_ok_at: HIER, auth_failed_at: null, checking: false },
  link: { linked_at: HIER, last_ok_at: HIER, blocked_at: null }, linked_adults: 1, code_expires_at: null, month_sent: 0, ...plus,
});

test("Telegram : « relié » se gagne, une alerte passe avant, le reste se dit", () => {
  const t = telegram();
  const cas = [
    ["relié", {}, ["tg_linked"]],
    ["pas de bot", { bot: null, link: null }, ["tg_not_linked"]],
    ["bot prêt, compte pas relié", { link: null }, ["tg_not_linked"]],
    ["bot pas encore nommé", { bot: { ...t.bot, username: null } }, ["tg_checking"]],
    ["jeton remplacé, pas encore accepté", { bot: { ...t.bot, checking: true } }, ["tg_checking"]],
    ["service pas prêt", { available: false }, ["tg_unavailable"]],
    ["jeton refusé", { bot: { ...t.bot, auth_failed_at: CE_MATIN } }, ["tg_token_refused"]],
    ["compte bloqué", { link: { ...t.link, blocked_at: CE_MATIN } }, ["tg_blocked"]],
    ["textes à accepter", { terms_ok: false }, ["tg_terms"]],
    ["trois alertes à la fois", { terms_ok: false, bot: { ...t.bot, auth_failed_at: CE_MATIN }, link: { ...t.link, blocked_at: CE_MATIN } }, ["tg_terms", "tg_token_refused", "tg_blocked"]],
    ["alerte visible même si le service n'est pas prêt", { available: false, bot: { ...t.bot, auth_failed_at: CE_MATIN } }, ["tg_token_refused"]],
    ["réponse en erreur", { error: "forbidden" }, ["tg_unread"]],
  ];
  for (const [nom, plus, attendu] of cas) assert.deepEqual(codes(E.etatTelegram(telegram(plus))), attendu, nom);
  assert.deepEqual(codes(E.etatTelegram(null)), ["tg_unread"]);
  for (const champ of ["available", "terms_ok", "bot", "link"]) assert.deepEqual(codes(E.etatTelegram(telegram({ [champ]: undefined }))), ["tg_unread"], `${champ} absent`);
});

test("lien Telegram : la console le retire après la durée fixée par le serveur", () => {
  const migrations = join(root, "../../supabase/migrations");
  const definition = "create or replace function public.telegram_link_start(";
  const derniere = readdirSync(migrations).sort().map((f) => readFileSync(join(migrations, f), "utf8")).filter((sql) => sql.includes(definition)).at(-1);
  const corps = derniere.slice(derniere.lastIndexOf(definition));
  const minutes = /v_exp\s+timestamptz := now\(\) \+ interval '(\d+) minutes'/.exec(corps)?.[1];
  const console_ = /const LIEN_MS = (\d+) \* 60_000;/.exec(readFileSync(join(root, "src/components/TelegramSettings.tsx"), "utf8"))?.[1];
  assert.ok(minutes && console_, "durée introuvable (serveur ou console)");
  assert.equal(console_, minutes);
});

/* --- Mon compte et sécurité -------------------------------------------------------- */

test("compte : plus aucun code de secours et adresse en attente se voient toujours", () => {
  const lire = (mfa, codesRestants, adresseEnAttente = false) => codes(E.etatCompte({ mfa, codes: codesRestants, adresseEnAttente }));
  assert.deepEqual(lire(true, 6), ["mfa_on"]);
  assert.deepEqual(lire(true, 0), ["mfa_no_codes", "mfa_on"]);
  assert.deepEqual(lire(true, null), ["mfa_on"], "codes non lus : pas d'alerte inventée");
  assert.deepEqual(lire(false, 0), ["mfa_off"], "sans double authentification, pas de codes à avoir");
  assert.deepEqual(lire(null, null), ["mfa_unread"]);
  assert.deepEqual(lire(null, null, true), ["email_pending", "mfa_unread"]);
});

/* --- Textes -------------------------------------------------------------------------- */

test("textes : une phrase par code, sans reprendre celles des cartes", () => {
  const union = /export type CodeEtat =([\s\S]*?);/.exec(readFileSync(join(root, "src/lib/reglagesEtat.ts"), "utf8"));
  const attendus = [...union[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
  const etat = fr.views.settings.etat;
  assert.deepEqual(Object.keys(etat).sort(), [...attendus].sort());
  // En-tête d'un numéro : « à vérifier » est dit par sa pastille, un envoi raté par son alerte.
  const cartes = /export type EtatNumero =([\s\S]*?);/.exec(readFileSync(join(root, "src/lib/reglagesEtat.ts"), "utf8"));
  const etats = [...cartes[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).filter((e) => e !== "unverified" && e !== "failed");
  const { alertes, ...parEtat } = fr.views.settings.sosRelay.numero;
  assert.deepEqual(Object.keys(parEtat).sort(), etats.sort());
  assert.deepEqual(Object.keys(alertes).sort(), ["cmb_refused", "free_refused", "sms_failed", "sms_no_route", "wa_failed", "wa_no_route"]);
  const phrases = Object.entries(etat).flatMap(([code, v]) => (typeof v === "string" ? [v] : Object.values(v)).map((phrase) => ({ code, phrase })));
  for (const { code, phrase } of phrases) {
    for (const [, champ] of phrase.matchAll(/\{(\w+)\}/g)) assert.ok(["count", "part", "names"].includes(champ), `${code} : {${champ}} inconnu`);
  }
  // Ces phrases sont lues dans les cartes par d'autres parcours : une ligne d'état ne les répète pas.
  const n = fr.views.settings.notifications;
  for (const carte of [n.enabledHere, n.devicesEmpty, n.serverNotReady]) {
    assert.ok(carte.length > 10 && phrases.every(({ phrase }) => !phrase.includes(carte.replace(/\.$/, ""))), carte);
  }
});

/* --- Choix en cours sur un numéro ------------------------------------------------------ */

test("choix : affiché tout de suite, gardé jusqu'à la relecture, puis le serveur fait foi", () => {
  const p = numero();
  let c = C.poser(C.CALQUE_VIDE, "n1", "sms_enabled", false, 1);
  assert.equal(C.afficher(p, c).sms_enabled, false);
  assert.equal(C.avancement(c, "n1", "sms_enabled"), "envoi");
  assert.equal(C.afficher(p, C.relu(c)).sms_enabled, false, "relecture pendant l'envoi : le choix reste affiché");
  c = C.accepter(c, "n1", "sms_enabled", false, 1);
  assert.equal(C.avancement(c, "n1", "sms_enabled"), "a-relire");
  assert.equal(C.afficher(p, c).sms_enabled, false);
  c = C.relu(c);
  assert.deepEqual(c, C.CALQUE_VIDE);
  assert.equal(C.avancement(c, "n1", "sms_enabled"), "a-jour");
  assert.equal(C.afficher(p, c), p, "plus rien par-dessus la réponse du serveur");
});

test("choix refusé : la valeur d'avant revient, les autres champs et numéros ne bougent pas", () => {
  let c = C.poser(C.CALQUE_VIDE, "n1", "carrier", "orange", 1);
  c = C.poser(c, "n1", "show_to_child", false, 2);
  c = C.poser(c, "n2", "sms_enabled", false, 3);
  c = C.refuser(c, "n1", "carrier", 1);
  assert.equal(C.afficher(numero(), c).carrier, "free");
  assert.equal(C.afficher(numero(), c).show_to_child, false);
  assert.equal(C.afficher(second(), c).sms_enabled, false);
});

test("gestes rapides sur le même champ : le dernier décide, un refus revient au dernier accepté", () => {
  const vu = (c) => C.afficher(numero(), c).carrier;
  const choisi = (c, valeur, geste) => C.poser(c, "n1", "carrier", valeur, geste);
  const deux = choisi(choisi(C.CALQUE_VIDE, "orange", 1), "sfr", 2);
  assert.equal(vu(deux), "sfr");
  assert.equal(vu(C.refuser(deux, "n1", "carrier", 1)), "sfr", "le refus du premier ne change rien à l'écran");
  const premierAccepte = C.accepter(deux, "n1", "carrier", "orange", 1);
  assert.equal(vu(premierAccepte), "sfr", "l'accord du premier non plus");
  assert.equal(C.avancement(premierAccepte, "n1", "carrier"), "envoi");
  assert.equal(vu(C.refuser(premierAccepte, "n1", "carrier", 2)), "orange", "le second refusé : retour au premier, accepté");
  // Un troisième choix n'oublie pas la valeur acceptée, qu'elle soit affichée ou recouverte.
  assert.equal(vu(C.refuser(choisi(premierAccepte, "bouygues", 3), "n1", "carrier", 3)), "orange");
  const seulAccepte = C.accepter(choisi(C.CALQUE_VIDE, "orange", 1), "n1", "carrier", "orange", 1);
  assert.equal(vu(C.refuser(choisi(seulAccepte, "sfr", 2), "n1", "carrier", 2)), "orange");
  // Une relecture entre les deux réponses fait foi : la valeur acceptée n'est plus à retenir.
  assert.deepEqual(C.refuser(C.relu(premierAccepte), "n1", "carrier", 2), C.CALQUE_VIDE);
});

test("choix : une réponse arrivée trop tard, ou pour un choix déjà retiré, ne change rien", () => {
  assert.equal(C.accepter(C.CALQUE_VIDE, "n1", "sms_enabled", true, 1), C.CALQUE_VIDE);
  assert.equal(C.refuser(C.CALQUE_VIDE, "n1", "sms_enabled", 1), C.CALQUE_VIDE);
  const avant = C.poser(C.CALQUE_VIDE, "n1", "sms_enabled", false, 1);
  const copie = structuredClone(avant);
  C.poser(avant, "n1", "sms_enabled", true, 2); C.accepter(avant, "n1", "sms_enabled", false, 1); C.relu(avant);
  assert.deepEqual(avant, copie, "le calque reçu n'est jamais modifié (état React)");
});
