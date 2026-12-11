// Tests de la route « callmebot » (WhatsApp gratuit, service NON officiel) de la
// fonction de relais (LOT 26). Sans dépendance :
//   node --test supabase/functions/sos-relay/core.callmebot.test.ts
// Aucune requête réseau, aucune clé réelle : l'API CallMeBot est SIMULÉE par un fetch
// injecté qui enregistre l'adresse appelée et répond le corps demandé.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CALLMEBOT_API, CALLMEBOT_MAX_CHARS, CALLMEBOT_TIMEOUT_MS, callMeBotOutcome, canonical, composeMinimal, handle, sign,
  type Env, type Fetch, type Payload, type SignedRequest,
} from "./core.ts";

const SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const NOW = 1_800_000_000_000;
const KEY = "9876543";                    // clé FICTIVE (aucun compte réel)
const ENV: Env = { hmacSecret: SECRET };  // aucun secret WhatsApp officiel : la route n'en dépend pas
const CHILD_TEXT = "Je suis cachée derrière le gymnase rue Exemple";

interface Sent { url: URL; init: RequestInit | undefined }
function fakeCallMeBot(status: number | "network" | "timeout" = 200, body = "Message queued. You will receive it in a few seconds.") {
  const sent: Sent[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url: new URL(url), init });
    if (status === "network") throw new TypeError("fetch failed");
    if (status === "timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    return new Response(body, { status, headers: { "Content-Type": "text/html" } });
  };
  return { fetch, sent };
}
async function signedCmb(fields: Partial<SignedRequest> & { payload: string }): Promise<Request> {
  const r = { v: 2, ts: Math.floor(NOW / 1000), id: "5f0c7c1e-0000-4000-8000-0000000000cb", channel: "whatsapp",
    to: "+33600000001", kind: "sos", route: "callmebot", cred: JSON.stringify({ apikey: KEY }), ...fields } as SignedRequest;
  r.sig = fields.sig ?? await sign(SECRET, canonical(r));
  return new Request("https://exemple.invalid/sos-relay", { method: "POST", body: JSON.stringify(r) });
}
const SOS: Payload = { v: 1, lang: "fr", kind: "sos", child: "Léa", time: "14:32", link: "https://exemple.github.io/console/?alert=sos&sos=1", notes: [] };
async function call(req: Request, f = fakeCallMeBot()) {
  const res = await handle(req, ENV, f.fetch, () => NOW);
  const raw = await res.text();
  return { res, raw, body: JSON.parse(raw) as Record<string, unknown>, sent: f.sent };
}

test("OK : GET vers CallMeBot avec le numéro E.164, le texte et la clé ; délai court", async () => {
  const r = await call(await signedCmb({ payload: JSON.stringify(SOS) }));
  assert.equal(r.body.outcome, "sent");
  assert.equal(r.body.route, "callmebot");
  assert.equal(r.sent.length, 1);
  const s = r.sent[0];
  assert.equal(`${s.url.origin}${s.url.pathname}`, CALLMEBOT_API);
  assert.equal(s.init?.method, "GET");
  assert.equal(s.init?.redirect, "error");
  assert.ok(s.init?.signal instanceof AbortSignal);
  assert.ok(CALLMEBOT_TIMEOUT_MS <= 6000, "la base attend la fonction 8 s au plus");
  assert.equal(s.url.searchParams.get("phone"), "+33600000001");
  assert.equal(s.url.searchParams.get("apikey"), KEY);
  assert.equal(s.url.searchParams.get("text"), `SOS de Léa à 14:32 — ouvrez la console : ${SOS.link}`);
  assert.doesNotMatch(r.raw, new RegExp(KEY), "jamais la clé dans la réponse");
});

test("CONTENU MINIMAL : jamais le message de l'enfant, ni le nombre de photos, ni la position", async () => {
  const lourd = {
    ...SOS, kind: "update", photos: 3, lat: 48.85, lng: 2.35,
    notes: [{ t: CHILD_TEXT }, { q: "danger" }, { q: "lost" }],
  };
  const r = await call(await signedCmb({ kind: "update", payload: JSON.stringify(lourd) }));
  const text = r.sent[0].url.searchParams.get("text") ?? "";
  assert.equal(r.body.outcome, "sent");
  assert.match(text, /^SOS de Léa à 14:32 : nouvelles informations — ouvrez la console : https:/);
  assert.doesNotMatch(text, /gymnase|cachée|danger|perdu|photo|48\.85|2\.35/i);
  for (const kind of ["sos", "update", "ended", "test", "repress"] as const) {
    const t = composeMinimal({ ...(lourd as Payload), kind, ended_time: "15:00" });
    assert.doesNotMatch(t, /gymnase|Je me sens|perdu|photo|48\.85/i, kind);
    assert.ok(t.length <= CALLMEBOT_MAX_CHARS, kind);
    assert.match(t, kind === "test" ? /Essai réussi/ : /Léa/, kind);
  }
  // Même par la route WhatsApp officielle, rien ne change (le contenu minimal est propre à CallMeBot).
});

test("le code de vérification part par CallMeBot (preuve que la clé est celle de ce numéro)", async () => {
  const r = await call(await signedCmb({ kind: "code", payload: JSON.stringify({ v: 1, kind: "code", code: "654321" }) }));
  assert.equal(r.body.outcome, "sent");
  assert.match(r.sent[0].url.searchParams.get("text") ?? "", /654321/);
});

test("clé invalide (même en 200), 5xx, 429, délai, réseau, corps inconnu : décision lue par la base", async () => {
  const cases: [number | "network" | "timeout", string, string, string | undefined][] = [
    [200, "Message Sent to +33600000001", "sent", undefined],
    [200, "<p>APIKey is invalid. You need to get the apikey from the bot</p>", "rejected", "callmebot_auth"],
    [203, "Invalid ApiKey", "rejected", "callmebot_auth"],
    [500, "Internal error", "retry", "callmebot_http_500"],
    [503, "", "retry", "callmebot_http_503"],
    [429, "Too many requests", "retry", "callmebot_http_429"],
    [200, "Please wait 2 seconds between messages", "retry", "callmebot_busy"],
    [200, "<html>???</html>", "retry", "callmebot_unknown"],
    [404, "Not found", "rejected", "callmebot_http_404"],
    ["timeout", "", "retry", "network"],
    ["network", "", "retry", "network"],
  ];
  for (const [status, body, outcome, error] of cases) {
    const r = await call(await signedCmb({ payload: JSON.stringify(SOS) }), fakeCallMeBot(status, body));
    assert.equal(r.body.outcome, outcome, `${status} « ${body} »`);
    assert.equal(r.body.error, error, `${status} « ${body} »`);
    assert.doesNotMatch(r.raw, new RegExp(KEY));
    assert.doesNotMatch(r.raw, /APIKey is invalid/, "jamais le corps de CallMeBot dans la réponse");
  }
  assert.equal(callMeBotOutcome(200, "Message queued").outcome, "sent");
});

test("route CallMeBot : WhatsApp seulement ; clé mal formée ; route signée", async () => {
  const sms = await call(await signedCmb({ channel: "sms", payload: JSON.stringify(SOS) }));
  assert.deepEqual([sms.body.outcome, sms.body.error, sms.sent.length], ["rejected", "route_channel", 0]);
  const bad = await call(await signedCmb({ cred: JSON.stringify({ apikey: "a b" }), payload: JSON.stringify(SOS) }));
  assert.deepEqual([bad.body.outcome, bad.body.error, bad.sent.length], ["rejected", "invalid_credentials", 0]);
  const req = await signedCmb({ payload: JSON.stringify(SOS) });
  const b = JSON.parse(await req.text()) as SignedRequest;
  b.cred = JSON.stringify({ apikey: "1111111" });
  const forged = await call(new Request("https://exemple.invalid/", { method: "POST", body: JSON.stringify(b) }));
  assert.equal(forged.res.status, 401);
  assert.equal(forged.sent.length, 0);
});

test("sonde : la route CallMeBot est déclarée (aucun secret serveur)", async () => {
  const r = { v: 1, ts: Math.floor(NOW / 1000), id: "s", channel: "status", to: "", kind: "status", payload: "{}" } as SignedRequest;
  r.sig = await sign(SECRET, canonical(r));
  const res = await handle(new Request("https://exemple.invalid/", { method: "POST", body: JSON.stringify(r) }), ENV, fakeCallMeBot().fetch, () => NOW);
  const j = await res.json() as { callmebot: boolean; whatsapp: boolean; routes: { callmebot: { whatsapp: boolean } } };
  assert.deepEqual([j.callmebot, j.whatsapp, j.routes.callmebot.whatsapp], [true, false, true]);
});

// Contrat base ↔ fonction : une VRAIE requête CallMeBot signée par app.relay_post (banc
// SQL) est acceptée telle quelle, et son contenu reste minimal.
const contractBody = process.env.CP_RELAY_CMB_CONTRACT_BODY;
const contractSecret = process.env.CP_RELAY_FREE_CONTRACT_SECRET;
test("contrat de signature v2 base ↔ fonction (requête CallMeBot produite par PostgreSQL)", { skip: !contractBody || !contractSecret }, async () => {
  const body = readFileSync(contractBody!, "utf8").trim();
  const secret = readFileSync(contractSecret!, "utf8").trim();
  assert.ok(body.length > 0, "aucune requête CallMeBot enregistrée par le banc");
  const r = JSON.parse(body) as SignedRequest;
  assert.equal(r.route, "callmebot");
  const payload = JSON.parse(r.payload) as Record<string, unknown>;
  assert.equal(payload.notes, undefined, "la base n'envoie pas les messages de l'enfant sur cette route");
  assert.equal(payload.photos, undefined);
  const f = fakeCallMeBot();
  const res = await handle(new Request("https://exemple.invalid/", { method: "POST", body }), { hmacSecret: secret }, f.fetch, () => r.ts * 1000);
  const out = await res.json() as Record<string, unknown>;
  assert.equal(res.status, 200, JSON.stringify(out));
  assert.equal(out.outcome, "sent");
});
