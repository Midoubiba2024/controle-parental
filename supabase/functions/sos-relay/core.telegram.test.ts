// Tests de la route « telegram » (Bot API officielle, gratuite) de la fonction de
// relais (LOT 28). Sans dépendance :
//   node --test supabase/functions/sos-relay/core.telegram.test.ts
// Aucune requête réseau, aucun jeton réel : l'API Telegram est SIMULÉE par un fetch
// injecté (faux serveur) qui enregistre chaque appel et répond comme la Bot API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  TELEGRAM_API, TELEGRAM_KEEP_UPDATES_SECONDS, TELEGRAM_TIMEOUT_MS, canonical, findLinkUpdate, handle,
  parseTelegramCredentials, sign, telegramOutcome,
  type Env, type Fetch, type Payload, type SignedRequest,
} from "./core.ts";

const SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const NOW = 1_800_000_000_000;
const NOW_S = NOW / 1000;
// Jeton FICTIF (format BotFather, aucun bot réel).
const TOKEN = "7000000001:AAFictifFictifFictifFictifFictif_L28x";
const CHAT = "424242001";
const ENV: Env = { hmacSecret: SECRET };   // aucun secret serveur : la route n'en dépend pas
const CHILD_TEXT = "Je suis cachée derrière le gymnase rue Exemple";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

interface Call { method: string; url: string; body: Record<string, unknown>; init: RequestInit | undefined }
type Reply = { status: number; body: unknown } | "network" | "timeout";
/** Faux serveur Telegram : une réponse par méthode (ou une file de réponses). */
function fakeTelegram(replies: Record<string, Reply | Reply[]> = {}) {
  const calls: Call[] = [];
  const fetch: Fetch = async (url, init) => {
    const m = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(url);
    assert.ok(m, `adresse inattendue (jamais journalisée en vrai) : ${url.replace(TOKEN, "<jeton>")}`);
    const method = m![2];
    calls.push({ method, url, body: JSON.parse(String(init?.body ?? "{}")), init });
    const q = replies[method];
    const r: Reply = Array.isArray(q) ? (q.shift() ?? { status: 500, body: {} }) : (q ?? { status: 200, body: { ok: true, result: { message_id: 77 } } });
    // Une erreur réseau RÉELLE contient souvent l'URL — donc le jeton.
    if (r === "network") throw new TypeError(`error sending request for url (${url})`);
    if (r === "timeout") throw new DOMException(`The operation was aborted due to timeout (${url})`, "TimeoutError");
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
  };
  return { fetch, calls };
}
async function signedTg(fields: Partial<SignedRequest> & { payload: string }): Promise<Request> {
  const r = { v: 2, ts: Math.floor(NOW_S), id: "5f0c7c1e-0000-4000-8000-0000000000a8", channel: "telegram",
    to: "", kind: "sos", route: "telegram", cred: JSON.stringify({ token: TOKEN, chat_id: CHAT }), ...fields } as SignedRequest;
  r.sig = fields.sig ?? await sign(SECRET, canonical(r));
  return new Request("https://exemple.invalid/sos-relay", { method: "POST", body: JSON.stringify(r) });
}
const SOS: Payload = { v: 1, lang: "fr", kind: "sos", child: "Léa", time: "14:32", link: "https://exemple.github.io/console/?alert=sos&sos=1", notes: [] };
async function call(req: Request, f = fakeTelegram()) {
  const res = await handle(req, ENV, f.fetch, () => NOW);
  const raw = await res.text();
  return { res, raw, body: JSON.parse(raw) as Record<string, unknown>, calls: f.calls };
}
const noToken = (raw: string, label = "") => {
  assert.doesNotMatch(raw, new RegExp(TOKEN.replace(/[:]/g, "\\:")), `jamais le jeton dans la réponse ${label}`);
  assert.doesNotMatch(raw, /api\.telegram\.org/, `jamais l'URL de l'API (elle contient le jeton) ${label}`);
};

test("sendMessage : POST JSON vers la Bot API, chat_id du parent, texte BRUT (pas de parse_mode), délai court", async () => {
  const r = await call(await signedTg({ payload: JSON.stringify(SOS) }));
  assert.equal(r.body.outcome, "sent");
  assert.equal(r.body.route, "telegram");
  assert.equal(r.body.provider_ref, "77");
  assert.equal(r.calls.length, 1);
  const c = r.calls[0];
  assert.equal(c.method, "sendMessage");
  assert.equal(c.url, `${TELEGRAM_API}/bot${TOKEN}/sendMessage`);
  assert.equal(c.init?.method, "POST");
  assert.equal(c.init?.redirect, "error");
  assert.ok(c.init?.signal instanceof AbortSignal);
  assert.ok(TELEGRAM_TIMEOUT_MS * 2 <= 7500, "la base attend la fonction 8 s au plus (liaison : deux appels)");
  assert.equal(c.body.chat_id, CHAT);
  assert.equal(c.body.parse_mode, undefined, "texte brut : aucune mise en forme interprétée");
  assert.deepEqual(c.body.link_preview_options, { is_disabled: true });
  assert.equal(c.body.text, `SOS de Léa à 14:32 — ouvrez la console : ${SOS.link}`);
  noToken(r.raw);
});

test("CONTENU MINIMAL : jamais le message de l'enfant, ni ses photos, ni leur nombre, ni sa position", async () => {
  const lourd = {
    ...SOS, kind: "update", photos: 3, lat: 48.85, lng: 2.35,
    notes: [{ t: CHILD_TEXT }, { q: "danger" }, { q: "lost" }],
  };
  for (const kind of ["sos", "update", "ended", "repress", "test"]) {
    const r = await call(await signedTg({ kind, payload: JSON.stringify({ ...lourd, kind, ended_time: "15:00", repress: 3, after_help: true }) }));
    assert.equal(r.body.outcome, "sent", kind);
    const text = String(r.calls[0].body.text);
    assert.doesNotMatch(text, /gymnase|cachée|danger|perdu|photo|48\.85|2\.35/i, kind);
    assert.match(text, kind === "test" ? /Essai réussi/ : /Léa/, kind);
    if (kind === "repress") assert.match(text, /^Relance : SOS de Léa/);
  }
  // Un prénom qui ressemble à du balisage reste du texte (aucun parse_mode).
  const r = await call(await signedTg({ payload: JSON.stringify({ ...SOS, child: "<b>Léa</b>*_" }) }));
  assert.match(String(r.calls[0].body.text), /^SOS de <b>Léa<\/b>\*_ à 14:32/);
  assert.equal(r.calls[0].body.parse_mode, undefined);
});

test("erreurs Telegram typées : 401 / 404 jeton refusé, 403 bot bloqué, 400 conversation introuvable, 409, 5xx, réseau", async () => {
  const cases: [Reply, string, string | undefined][] = [
    [{ status: 401, body: { ok: false, error_code: 401, description: "Unauthorized" } }, "rejected", "telegram_auth"],
    [{ status: 404, body: { ok: false, error_code: 404, description: "Not Found" } }, "rejected", "telegram_auth"],
    [{ status: 403, body: { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" } }, "rejected", "telegram_blocked"],
    [{ status: 400, body: { ok: false, error_code: 400, description: "Bad Request: chat not found" } }, "rejected", "telegram_chat"],
    [{ status: 400, body: { ok: false, error_code: 400, description: "Bad Request: message text is empty" } }, "rejected", "telegram_bad_request"],
    [{ status: 409, body: { ok: false, error_code: 409, description: "Conflict: can't use getUpdates method while webhook is active" } }, "rejected", "telegram_conflict"],
    [{ status: 502, body: {} }, "retry", "telegram_http_502"],
    [{ status: 200, body: { ok: false } }, "retry", "telegram_unknown"],
    [{ status: 200, body: "<html>" }, "retry", "telegram_unknown"],
    ["timeout", "retry", "network"],
    ["network", "retry", "network"],
  ];
  for (const [reply, outcome, error] of cases) {
    const r = await call(await signedTg({ payload: JSON.stringify(SOS) }), fakeTelegram({ sendMessage: reply }));
    const label = typeof reply === "string" ? reply : `${reply.status}`;
    assert.equal(r.body.outcome, outcome, label);
    assert.equal(r.body.error, error, label);
    assert.equal(r.res.status, 200, label);
    noToken(r.raw, label);
    assert.doesNotMatch(r.raw, /blocked by the user|Unauthorized|chat not found|webhook/, "jamais la description de Telegram");
  }
});

test("429 : reprise demandée avec le délai retry_after de Telegram (borné)", async () => {
  const r = await call(await signedTg({ payload: JSON.stringify(SOS) }),
    fakeTelegram({ sendMessage: { status: 429, body: { ok: false, error_code: 429, description: "Too Many Requests: retry after 17", parameters: { retry_after: 17 } } } }));
  assert.deepEqual([r.body.outcome, r.body.error, r.body.retry_after], ["retry", "telegram_rate", 17]);
  assert.equal(telegramOutcome(429, { ok: false, parameters: { retry_after: 999999 } }).retryAfter, 3600);
  assert.equal(telegramOutcome(429, { ok: false }).retryAfter, undefined);
});

test("le jeton n'apparaît JAMAIS : réponse, erreurs (même si l'erreur réseau contient l'URL), réponse de Telegram qui le reflète", async () => {
  // Faux serveur qui renvoie le jeton dans sa description et son résultat.
  const echo = fakeTelegram({ sendMessage: { status: 400, body: { ok: false, description: `Bad Request: token ${TOKEN}`, result: { url: `${TELEGRAM_API}/bot${TOKEN}` } } } });
  const r1 = await call(await signedTg({ payload: JSON.stringify(SOS) }), echo);
  noToken(r1.raw, "(réponse qui reflète le jeton)");
  const r2 = await call(await signedTg({ payload: JSON.stringify(SOS) }), fakeTelegram({ sendMessage: "network" }));
  noToken(r2.raw, "(erreur réseau)");
  const r3 = await call(await signedTg({ kind: "getme", cred: JSON.stringify({ token: TOKEN }), payload: JSON.stringify({ v: 1, kind: "getme" }) }),
    fakeTelegram({ getMe: { status: 200, body: { ok: true, result: { id: 7000000001, is_bot: true, username: TOKEN } } } }));
  noToken(r3.raw, "(getMe qui renverrait le jeton comme nom)");
});

test("getMe : nom du bot et identifiant (= partie publique du jeton) ; jeton invalide → telegram_auth", async () => {
  const req = () => signedTg({ kind: "getme", cred: JSON.stringify({ token: TOKEN }), payload: JSON.stringify({ v: 1, kind: "getme" }) });
  const ok = await call(await req(), fakeTelegram({ getMe: { status: 200, body: { ok: true, result: { id: 7000000001, is_bot: true, first_name: "Alertes DURAND", username: "alertes_durand_bot" } } } }));
  assert.deepEqual([ok.body.outcome, ok.body.username, ok.body.bot_id], ["bot", "alertes_durand_bot", "7000000001"]);
  assert.equal(ok.calls[0].method, "getMe");
  const bad = await call(await req(), fakeTelegram({ getMe: { status: 401, body: { ok: false, error_code: 401, description: "Unauthorized" } } }));
  assert.deepEqual([bad.body.outcome, bad.body.error], ["rejected", "telegram_auth"]);
  noToken(bad.raw);
});

function upd(id: number, text: string, opts: { chat?: number; type?: string; age?: number; bot?: boolean } = {}) {
  return { update_id: id, message: { message_id: id, date: Math.floor(NOW_S) - (opts.age ?? 30), text,
    chat: { id: opts.chat ?? 424242001, type: opts.type ?? "private" }, from: { id: opts.chat ?? 424242001, is_bot: opts.bot ?? false } } };
}

test("liaison : getUpdates (sans webhook), « /start <code> » retrouvé par l'EMPREINTE du code, confirmation envoyée", async () => {
  const code = "0123456789abcdef0123456789abcdef";
  const updates = [
    upd(500, "/start ancien", { age: TELEGRAM_KEEP_UPDATES_SECONDS + 60, chat: 1 }),
    upd(501, `/start ${code}`, { type: "group", chat: -100 }),        // pas une conversation privée
    upd(502, `/start ${code}`, { bot: true, chat: 2 }),                // envoyé par un bot
    upd(503, "/start autrecode", { chat: 3 }),                          // autre adulte en cours de liaison
    upd(504, `/start ${code}`),                                         // le bon
  ];
  const f = fakeTelegram({ getUpdates: { status: 200, body: { ok: true, result: updates } } });
  const r = await call(await signedTg({ kind: "link", cred: JSON.stringify({ token: TOKEN }),
    payload: JSON.stringify({ v: 1, kind: "link", code_hash: sha(code), offset: 400 }) }), f);
  assert.equal(r.body.outcome, "linked");
  assert.equal(r.body.chat_id, CHAT);
  assert.equal(r.body.confirm, "sent");
  // Seules les mises à jour ANCIENNES sont confirmées : celle de l'autre adulte reste.
  assert.equal(r.body.next_offset, 501);
  assert.deepEqual(r.calls.map((c) => c.method), ["getUpdates", "sendMessage"]);
  assert.deepEqual(r.calls[0].body, { offset: 400, limit: 100, timeout: 0, allowed_updates: ["message"] });
  assert.equal(r.calls[1].body.chat_id, CHAT);
  assert.match(String(r.calls[1].body.text), /recevra les alertes SOS/);
  assert.doesNotMatch(r.raw, new RegExp(code), "le code en clair n'est jamais connu de la fonction");
  noToken(r.raw);
});

test("liaison : code absent → not_found ; 409 webhook actif ; 401 ; réseau ; requête mal formée", async () => {
  const req = (payload: unknown) => signedTg({ kind: "link", cred: JSON.stringify({ token: TOKEN }), payload: JSON.stringify(payload) });
  const good = { v: 1, kind: "link", code_hash: sha("x".repeat(32)), offset: 0 };
  const nf = await call(await req(good), fakeTelegram({ getUpdates: { status: 200, body: { ok: true, result: [upd(9, "/start autre")] } } }));
  assert.deepEqual([nf.body.outcome, nf.body.next_offset, nf.calls.length], ["not_found", 0, 1]);
  const wh = await call(await req(good), fakeTelegram({ getUpdates: { status: 409, body: { ok: false, description: "Conflict: webhook is active" } } }));
  assert.deepEqual([wh.body.outcome, wh.body.error], ["rejected", "telegram_conflict"]);
  const au = await call(await req(good), fakeTelegram({ getUpdates: { status: 401, body: { ok: false } } }));
  assert.deepEqual([au.body.outcome, au.body.error], ["rejected", "telegram_auth"]);
  const net = await call(await req(good), fakeTelegram({ getUpdates: "network" }));
  assert.deepEqual([net.body.outcome, net.body.error], ["retry", "network"]);
  noToken(net.raw);
  for (const bad of [{ ...good, code_hash: "abc" }, { ...good, offset: -1 }, { ...good, kind: "getme" }, { v: 2, kind: "link" }]) {
    const r = await call(await req(bad));
    assert.deepEqual([r.body.outcome, r.body.error, r.calls.length], ["rejected", "invalid_payload", 0], JSON.stringify(bad));
  }
  // Confirmation impossible (bot bloqué juste après « Démarrer ») : la liaison est quand même rendue.
  const code = "c".repeat(32);
  const lk = await call(await req({ ...good, code_hash: sha(code) }),
    fakeTelegram({ getUpdates: { status: 200, body: { ok: true, result: [upd(10, `/start ${code}`)] } }, sendMessage: { status: 403, body: { ok: false } } }));
  assert.deepEqual([lk.body.outcome, lk.body.confirm], ["linked", "failed"]);
});

test("findLinkUpdate : le plus récent l'emporte ; « /start@bot code » accepté ; rien d'autre", async () => {
  const code = "abcdefABCDEF0123456789_-abcdefgh";
  const res = await findLinkUpdate([upd(1, `/start ${code}`, { chat: 11 }), upd(2, `/start@alertes_durand_bot ${code}`, { chat: 12 }), upd(3, `${code}`, { chat: 13 })],
    sha(code), 0, Math.floor(NOW_S));
  assert.equal(res.chatId, "12");
  assert.equal((await findLinkUpdate("pas un tableau", sha(code), 5, 0)).nextOffset, 5);
});

test("route Telegram : identifiants mal formés, code de vérification refusé, route signée, v1 refusée", async () => {
  const bad = await call(await signedTg({ cred: JSON.stringify({ token: "123:abc", chat_id: CHAT }), payload: JSON.stringify(SOS) }));
  assert.deepEqual([bad.body.outcome, bad.body.error, bad.calls.length], ["rejected", "invalid_credentials", 0]);
  const noChat = await call(await signedTg({ cred: JSON.stringify({ token: TOKEN }), payload: JSON.stringify(SOS) }));
  assert.deepEqual([noChat.body.outcome, noChat.body.error], ["rejected", "invalid_credentials"]);
  const code = await call(await signedTg({ kind: "code", payload: JSON.stringify({ v: 1, kind: "code", code: "123456" }) }));
  assert.deepEqual([code.body.outcome, code.body.error, code.calls.length], ["rejected", "invalid_payload", 0]);
  const other = await call(await signedTg({ route: "free", payload: JSON.stringify(SOS) }));
  assert.deepEqual([other.body.error, other.calls.length], ["unknown_route", 0]);
  // Signature : changer le chat_id ou le jeton en chemin → 401, rien n'est envoyé.
  const req = await signedTg({ payload: JSON.stringify(SOS) });
  const b = JSON.parse(await req.text()) as SignedRequest;
  b.cred = JSON.stringify({ token: TOKEN, chat_id: "999" });
  const forged = await call(new Request("https://exemple.invalid/", { method: "POST", body: JSON.stringify(b) }));
  assert.equal(forged.res.status, 401);
  assert.equal(forged.calls.length, 0);
  assert.equal(parseTelegramCredentials(JSON.stringify({ token: TOKEN, chat_id: "-1001234" }), true)?.chat_id, "-1001234");
});

test("sonde : la route Telegram est déclarée (aucun secret serveur)", async () => {
  const r = { v: 1, ts: Math.floor(NOW_S), id: "s", channel: "status", to: "", kind: "status", payload: "{}" } as SignedRequest;
  r.sig = await sign(SECRET, canonical(r));
  const res = await handle(new Request("https://exemple.invalid/", { method: "POST", body: JSON.stringify(r) }), ENV, fakeTelegram().fetch, () => NOW);
  const j = await res.json() as { telegram: boolean; routes: { telegram: { telegram: boolean } } };
  assert.deepEqual([j.telegram, j.routes.telegram.telegram], [true, true]);
});

// Contrat base ↔ fonction : de VRAIES requêtes Telegram signées par la base (banc SQL) —
// un SOS au contenu minimal, et une liaison — sont acceptées telles quelles.
const contractSecret = process.env.CP_RELAY_FREE_CONTRACT_SECRET;
for (const [name, env, kind] of [["SOS", "CP_RELAY_TG_CONTRACT_BODY", "update"], ["liaison", "CP_RELAY_TG_LINK_CONTRACT_BODY", "link"]] as const) {
  const file = process.env[env];
  test(`contrat de signature v2 base ↔ fonction (Telegram, ${name}, requête produite par PostgreSQL)`, { skip: !file || !contractSecret }, async () => {
    const body = readFileSync(file!, "utf8").trim();
    const secret = readFileSync(contractSecret!, "utf8").trim();
    assert.ok(body.length > 0, `aucune requête Telegram (${name}) enregistrée par le banc`);
    const r = JSON.parse(body) as SignedRequest;
    assert.deepEqual([r.route, r.channel, r.kind], ["telegram", "telegram", kind]);
    const payload = JSON.parse(r.payload) as Record<string, unknown>;
    assert.equal(payload.notes, undefined, "la base n'envoie pas les messages de l'enfant sur cette route");
    assert.equal(payload.photos, undefined);
    const code = "0".repeat(32);
    const f = fakeTelegram({ getUpdates: { status: 200, body: { ok: true, result: [upd(1, `/start ${code}`)] } } });
    const res = await handle(new Request("https://exemple.invalid/", { method: "POST", body }), { hmacSecret: secret }, f.fetch, () => r.ts * 1000);
    const out = await res.json() as Record<string, unknown>;
    assert.equal(res.status, 200, JSON.stringify(out));
    assert.ok(["sent", "not_found", "linked"].includes(String(out.outcome)), JSON.stringify(out));
    if (kind === "update") assert.doesNotMatch(String(f.calls[0]?.body.text), /gymnase|cachée|photo/i);
  });
}
