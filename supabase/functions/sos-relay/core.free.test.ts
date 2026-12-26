// Tests de la route « free » de la fonction de relais (LOT 26). Sans dépendance :
//   node --test supabase/functions/sos-relay/core.free.test.ts
// Aucune requête réseau, aucun identifiant réel : l'API Free Mobile est SIMULÉE par
// un fetch injecté qui enregistre ce qu'il reçoit et répond le code demandé.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canonical, compose, FREE_API, FREE_LINK_RETRY_MS, FREE_LINK_TIMEOUT_MS, FREE_MAX_SMS_CHARS, FREE_TIMEOUT_MS, freeMobileProvider, handle, MAX_SMS_CHARS,
  parseFreeCredentials, sign, truncate, withoutAccents, type Env, type Fetch, type Payload, type SignedRequest,
} from "./core.ts";

const SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const NOW = 1_800_000_000_000;
// Identifiants FICTIFS au bon format (aucun compte Free réel).
const CRED = { user: "12345678", pass: "CleFictiveDeTest42" };
// Prestataire par défaut NON configuré : la route Free ne dépend d'aucun secret serveur.
const ENV: Env = { hmacSecret: SECRET };
const ENV_TWILIO: Env = {
  hmacSecret: SECRET, provider: "twilio",
  twilioAccountSid: "AC" + "0".repeat(32), twilioAuthToken: "jeton-fictif-de-test", twilioSmsFrom: "+33600000009",
};

interface Sent { url: string; body: Record<string, unknown>; init: RequestInit | undefined }
/** Fausse API : code HTTP demandé (ou exception réseau). */
function fakeFree(status: number | "network" = 200, body = "") {
  const sent: Sent[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, body: JSON.parse(String(init?.body ?? "{}")), init });
    if (status === "network") throw new TypeError("fetch failed");
    return new Response(body, { status });
  };
  return { fetch, sent };
}

async function signedFree(fields: Partial<SignedRequest> & { payload: string }, secret = SECRET): Promise<Request> {
  const r = { v: 2, ts: Math.floor(NOW / 1000), id: "5f0c7c1e-0000-4000-8000-000000000026", channel: "sms",
    to: "+33600000001", kind: "sos", route: "free", cred: JSON.stringify(CRED), ...fields } as SignedRequest;
  r.sig = fields.sig ?? await sign(secret, canonical(r));
  return new Request("https://exemple.invalid/sos-relay", { method: "POST", body: JSON.stringify(r) });
}
const SOS: Payload = { v: 1, lang: "fr", kind: "sos", child: "Léa", time: "14:32", link: "https://exemple.github.io/console/?alert=sos&sos=1", notes: [] };
async function call(req: Request, f = fakeFree(), env: Env = ENV) {
  const res = await handle(req, env, f.fetch, () => NOW);
  const raw = await res.text();
  return { res, raw, body: JSON.parse(raw) as Record<string, unknown>, sent: f.sent };
}

test("v2 : la route et les identifiants sont SIGNÉS (chaîne canonique propre à v2)", async () => {
  const base = { ts: 1, id: "i", channel: "sms", to: "+33600000001", kind: "sos", payload: "{}" };
  assert.equal(canonical({ ...base, v: 2, route: "free", cred: "{}" }), "v2\n1\ni\nsms\n+33600000001\nsos\nfree\n{}\n{}");
  assert.equal(canonical(base), "v1\n1\ni\nsms\n+33600000001\nsos\n{}");
  // Identifiants changés en chemin (signature calculée sur les vrais) : 401, rien ne part.
  const req = await signedFree({ payload: JSON.stringify(SOS) });
  const b = JSON.parse(await req.text()) as SignedRequest;
  b.cred = JSON.stringify({ user: "87654321", pass: "AutreCleFictive" });
  const r = await call(new Request("https://exemple.invalid/", { method: "POST", body: JSON.stringify(b) }));
  assert.equal(r.res.status, 401);
  assert.equal(r.sent.length, 0);
  // Une requête v1 (route NON signée) qui porte une route et des identifiants ne
  // passe jamais par Free : elle suit la route par défaut (ici non configurée).
  const v1 = await signedFree({ payload: JSON.stringify(SOS), v: 1 } as Partial<SignedRequest> & { payload: string });
  const r1 = await call(v1);
  assert.equal(r1.body.outcome, "not_configured");
  assert.equal(r1.sent.length, 0);
});

test("200 : SMS envoyé par Free, en JSON {user, pass, msg}, sans le numéro ni la position", async () => {
  const r = await call(await signedFree({ payload: JSON.stringify({ ...SOS, lat: 48.85, lng: 2.35 }) }));
  assert.equal(r.body.outcome, "sent");
  assert.equal(r.body.provider_status, 200);
  assert.equal(r.body.route, "free");
  assert.equal(r.sent.length, 2, "l'alerte, puis le lien seul");
  const s = r.sent[0];
  assert.equal(s.url, FREE_API);
  assert.equal(s.init?.method, "POST");
  assert.equal(new Headers(s.init?.headers).get("Content-Type"), "application/json");
  assert.equal(s.init?.redirect, "error");
  assert.ok(s.init?.signal instanceof AbortSignal, "délai court imposé à l'appel");
  assert.ok(FREE_TIMEOUT_MS <= 5000);
  assert.deepEqual(Object.keys(s.body).sort(), ["msg", "pass", "user"]);
  assert.equal(s.body.user, CRED.user);
  assert.equal(s.body.pass, CRED.pass);
  const msg = String(s.body.msg);
  assert.match(msg, /^SOS de Lea \(14:32\)\n/);
  assert.match(msg, /appelez le 112/);
  assert.doesNotMatch(msg, /48\.85|2\.35/);
  assert.doesNotMatch(msg, /\+33600000001/);
});

// Constaté le 25/12/2026 : Free efface les lettres accentuées (« a appuyé » arrivait « a appuy »).
test("SMS Free : aucune lettre accentuée ne part, donc aucune ne disparaît", async () => {
  const p: Payload = { ...SOS, child: "Zoé", kind: "update", notes: [{ q: "lost" }, { t: "Près de l’œuvre… à côté du café" }], photos: 1 };
  const r = await call(await signedFree({ kind: "update", payload: JSON.stringify(p) }));
  const msg = String(r.sent[0].body.msg);
  assert.equal(msg, `Message de Zoe (SOS de 14:32)\n"Je suis perdu(e)" / "Pres de l'oeuvre... a cote du cafe" 1 photo jointe.`);
  assert.match(msg, /^[\n -~]*$/);
  assert.equal(withoutAccents("ليلى"), "ليلى", "un prénom d'un autre alphabet n'est pas abîmé");
});

const LIEN = "https://exemple2026.github.io/controle-parental/?alert=sos&family=11111111-2222-4333-8444-555555555555" +
  "&child=66666666-7777-4888-8999-aaaaaaaaaaaa&sos=1a2b3c4d-0000-4000-8000-000000000001";
const COURT = "https://exemple2026.github.io/controle-parental/?alert=sos&sos=1a2b3c4d";
const textes = (r: { sent: Sent[] }) => r.sent.map((x) => String(x.body.msg));

test("SOS : un SMS court qui dit quoi faire, puis le lien SEUL (demande du parent : le toucher sans le copier)", async () => {
  const r = await call(await signedFree({ payload: JSON.stringify({ ...SOS, link: LIEN }) }));
  assert.deepEqual(textes(r), ["SOS de Lea (14:32)\nEn cas de danger : appelez le 112.", COURT]);
  assert.ok(textes(r).every((m) => m.length <= 160));
  assert.deepEqual([r.body.outcome, r.body.link], ["sent", "sent"]);
  // Essai depuis les réglages : même forme, pour vérifier que le lien s'ouvre. SOS terminé, code : pas de lien.
  const essai = await call(await signedFree({ kind: "test", payload: JSON.stringify({ v: 1, kind: "test", link: "https://exemple2026.github.io/controle-parental/" }) }));
  assert.deepEqual(textes(essai), ["Essai reussi\nVous recevrez ici les SOS de vos enfants.", "https://exemple2026.github.io/controle-parental/"]);
  const fin = await call(await signedFree({ kind: "ended", payload: JSON.stringify({ ...SOS, kind: "ended", ended_time: "15:01", link: LIEN }) }));
  assert.deepEqual(textes(fin), ["Fin du SOS de Lea (14:32 - 15:01)"]);
});

test("lien refusé : un seul autre essai, et l'alerte n'est JAMAIS envoyée deux fois", async () => {
  for (const [codes, issue] of [[[200, 402, 200], "sent"], [[200, 402, 402], "retry"]] as const) {
    const recus: string[] = [];
    const suite = [...codes] as number[];
    const f = { sent: [] as Sent[], fetch: (async (_u, init) => { recus.push(JSON.parse(String(init?.body)).msg); return new Response("", { status: suite.shift() }); }) as Fetch };
    const r = await call(await signedFree({ payload: JSON.stringify({ ...SOS, link: LIEN }) }), f);
    assert.deepEqual([r.body.outcome, r.body.link, recus.length], ["sent", issue, 3], "la base ne reprend pas une alerte déjà partie");
    assert.deepEqual(recus.slice(1), [COURT, COURT]);
  }
  // L'alerte elle-même refusée : le lien n'est pas envoyé seul.
  const non = await call(await signedFree({ payload: JSON.stringify({ ...SOS, link: LIEN }) }), fakeFree(500));
  assert.deepEqual([non.body.outcome, non.body.link, non.sent.length], ["retry", undefined, 1]);
  assert.ok(FREE_TIMEOUT_MS + FREE_LINK_TIMEOUT_MS < 7500 && 3000 + FREE_LINK_RETRY_MS + FREE_LINK_TIMEOUT_MS < 7500, "la base attend 8 s au plus");
});

test("jamais la clé (ni l'identifiant) dans une réponse, quel que soit le code de Free", async () => {
  for (const status of [200, 400, 402, 403, 500, 418, "network"] as const) {
    const r = await call(await signedFree({ payload: JSON.stringify(SOS) }), fakeFree(status, `echo ${CRED.pass}`));
    assert.doesNotMatch(r.raw, new RegExp(CRED.pass), `réponse ${status}`);
    assert.doesNotMatch(r.raw, new RegExp(CRED.user), `réponse ${status}`);
  }
});

test("codes Free → issue : 200 sent, 400 rejected, 402 retry, 403 rejected, 500 retry, réseau retry", async () => {
  const cases: [number | "network", string, string | undefined][] = [
    [200, "sent", undefined], [400, "rejected", "free_bad_request"], [402, "retry", "free_too_many"],
    [403, "rejected", "free_auth"], [500, "retry", "free_server"], [503, "retry", "free_http_503"],
    [429, "retry", "free_http_429"], [404, "rejected", "free_http_404"], ["network", "retry", "network"],
  ];
  for (const [status, outcome, error] of cases) {
    const r = await call(await signedFree({ payload: JSON.stringify(SOS) }), fakeFree(status));
    assert.equal(r.body.outcome, outcome, `Free ${status}`);
    assert.equal(r.body.error, error, `Free ${status}`);
  }
});

test("le code de vérification part par Free (preuve que le parent détient la ligne liée)", async () => {
  const r = await call(await signedFree({ kind: "code", payload: JSON.stringify({ v: 1, kind: "code", code: "123456" }) }));
  assert.equal(r.body.outcome, "sent");
  assert.match(String(r.sent[0].body.msg), /123456/);
});

test("route Free sans aucun secret Twilio ; Twilio reste servi en v1 à côté", async () => {
  const free = await call(await signedFree({ payload: JSON.stringify(SOS) }), fakeFree(), ENV_TWILIO);
  assert.equal(free.sent[0].url, FREE_API);
  const sent: string[] = [];
  const twilio: Fetch = async (url) => { sent.push(url); return new Response(JSON.stringify({ sid: "SM" + "1".repeat(32) }), { status: 201 }); };
  const r = { v: 1, ts: Math.floor(NOW / 1000), id: "x", channel: "sms", to: "+33600000001", kind: "sos", payload: JSON.stringify(SOS) } as SignedRequest;
  r.sig = await sign(SECRET, canonical(r));
  const res = await handle(new Request("https://exemple.invalid/", { method: "POST", body: JSON.stringify(r) }), ENV_TWILIO, twilio, () => NOW);
  assert.equal((await res.json() as Record<string, unknown>).outcome, "sent");
  assert.match(sent[0], /api\.twilio\.com/);
});

test("route inconnue, WhatsApp par Free, identifiants mal formés : refus définitif, rien ne part", async () => {
  const unknown = await call(await signedFree({ route: "orange", payload: JSON.stringify(SOS) }));
  assert.deepEqual([unknown.body.outcome, unknown.body.error], ["rejected", "unknown_route"]);
  const wa = await call(await signedFree({ channel: "whatsapp", payload: JSON.stringify(SOS) }));
  assert.deepEqual([wa.body.outcome, wa.body.error], ["rejected", "route_channel"]);
  for (const cred of ["{", JSON.stringify({ user: "abc", pass: "x" }), JSON.stringify({ user: "12345678", pass: "a b c d e f" }), ""]) {
    const r = await call(await signedFree({ cred, payload: JSON.stringify(SOS) }));
    assert.deepEqual([r.body.outcome, r.body.error], ["rejected", "invalid_credentials"], cred);
    assert.equal(r.sent.length, 0);
  }
  assert.equal(parseFreeCredentials(JSON.stringify(CRED))?.user, CRED.user);
});

test("sonde : disponibilité par route (Free toujours, Twilio selon ses secrets)", async () => {
  const mk = async (env: Env) => {
    const r = { v: 1, ts: Math.floor(NOW / 1000), id: "s", channel: "status", to: "", kind: "status", payload: "{}" } as SignedRequest;
    r.sig = await sign(SECRET, canonical(r));
    const res = await handle(new Request("https://exemple.invalid/", { method: "POST", body: JSON.stringify(r) }), env, fakeFree().fetch, () => NOW);
    return await res.json() as { free: boolean; sms: boolean; routes: { free: { sms: boolean }; twilio: { sms: boolean } } };
  };
  const none = await mk(ENV);
  assert.deepEqual([none.free, none.sms, none.routes.free.sms, none.routes.twilio.sms], [true, false, true, false]);
  const both = await mk(ENV_TWILIO);
  assert.deepEqual([both.free, both.sms, both.routes.twilio.sms], [true, true, true]);
});

test("message trop long : tronqué proprement à la limite de Free (≈ 999), à un espace", async () => {
  const notes = [1, 2, 3].map((i) => ({ t: `Message numéro ${i} ` + "très long ".repeat(25) }));
  const long: Payload = { ...SOS, kind: "update", notes, link: "https://exemple.github.io/console/?" + "x".repeat(400) };
  const viaFree = compose(long, "112", FREE_MAX_SMS_CHARS).text;
  const viaTwilio = compose(long, "112").text;
  assert.ok(viaFree.length <= FREE_MAX_SMS_CHARS, `${viaFree.length}`);
  assert.ok(viaFree.length > MAX_SMS_CHARS, "la route gratuite garde plus de texte");
  assert.ok(viaTwilio.length <= MAX_SMS_CHARS);
  // C'est le message de l'enfant qui est coupé, jamais le lien.
  assert.ok(viaFree.endsWith(`…\nOuvrir : ${long.link}`));
  assert.doesNotMatch(viaFree, /\s…/);
  assert.equal(truncate("court", 10), "court");
  assert.equal(truncate("un deux trois quatre", 12), "un deux…");
  const r = await call(await signedFree({ kind: "update", payload: JSON.stringify(long) }));
  assert.ok(String(r.sent[0].body.msg).length <= FREE_MAX_SMS_CHARS);
});

test("aucune photo dans le SMS : seulement leur nombre", async () => {
  const r = await call(await signedFree({ kind: "update", payload: JSON.stringify({ ...SOS, kind: "update", photos: 2, notes: [{ q: "lost" }] }) }));
  const msg = String(r.sent[0].body.msg);
  assert.match(msg, /2 photos jointes\./);
  assert.doesNotMatch(msg, /base64|jpeg|data:/i);
});

test("fournisseur Free seul : jamais de WhatsApp", async () => {
  const p = freeMobileProvider(CRED, fakeFree().fetch);
  assert.equal(p.ready("whatsapp"), false);
  const res = await p.send({ channel: "whatsapp", to: "+33600000001", text: "x", idempotencyKey: "k" });
  assert.equal(res.outcome, "rejected");
});

// Contrat base ↔ fonction pour la v2 : une VRAIE requête signée par app.relay_post (banc
// SQL, route Free) doit être acceptée telle quelle et partir par la fausse API Free.
const contractBody = process.env.CP_RELAY_FREE_CONTRACT_BODY;
const contractSecret = process.env.CP_RELAY_FREE_CONTRACT_SECRET;
test("contrat de signature v2 base ↔ fonction (requête Free produite par PostgreSQL)", { skip: !contractBody || !contractSecret }, async () => {
  const body = readFileSync(contractBody!, "utf8").trim();
  const secret = readFileSync(contractSecret!, "utf8").trim();
  assert.ok(body.length > 0, "aucune requête Free enregistrée par le banc");
  const r = JSON.parse(body) as SignedRequest;
  assert.equal(r.v, 2);
  assert.equal(r.route, "free");
  const f = fakeFree();
  const res = await handle(new Request("https://exemple.invalid/", { method: "POST", body }), { hmacSecret: secret },
    f.fetch, () => r.ts * 1000);
  const out = await res.json() as Record<string, unknown>;
  assert.equal(res.status, 200, JSON.stringify(out));
  assert.equal(out.outcome, "sent");
  assert.equal(f.sent[0].url, FREE_API);
});
