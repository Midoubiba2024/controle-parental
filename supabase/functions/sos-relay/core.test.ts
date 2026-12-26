// Tests de la fonction de relais du SOS (LOT 20). Sans dépendance :
//   node --test supabase/functions/sos-relay/core.test.ts
// Aucune requête réseau, aucune clé réelle : le prestataire (API Twilio) est SIMULÉ
// par un fetch injecté qui enregistre ce qu'il reçoit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canonical, compose, emergencyNumber, handle, MAX_SMS_CHARS, parsePayload, shortLink, sign, TEXT_CATALOG, TWILIO_API,
  verifySignature, type Env, type Fetch, type Payload, type RelayProvider, type SignedRequest,
} from "./core.ts";

const SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const NOW = 1_800_000_000_000;
// Identifiants FICTIFS au bon format (aucun compte réel).
const ENV: Env = {
  hmacSecret: SECRET, provider: "twilio",
  twilioAccountSid: "AC" + "0".repeat(32), twilioAuthToken: "jeton-fictif-de-test",
  twilioSmsFrom: "+33639980099", twilioWhatsappFrom: "+33639980098",
  twilioWaTemplateAlert: "HX" + "a".repeat(32), twilioWaTemplateCode: "HX" + "b".repeat(32),
};

interface Sent { url: string; form: URLSearchParams; auth: string | null }
function fakeTwilio(status = 201, body: unknown = { sid: "SM" + "1".repeat(32) }) {
  const sent: Sent[] = [];
  const fetch: Fetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    sent.push({ url, form: new URLSearchParams(String(init?.body ?? "")), auth: headers.get("Authorization") });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
  return { fetch, sent };
}

async function signed(fields: Partial<SignedRequest> & { payload: string }, secret = SECRET): Promise<Request> {
  const r = { v: 1, ts: Math.floor(NOW / 1000), id: "5f0c7c1e-0000-4000-8000-000000000001", channel: "sms",
    to: "+33639980001", kind: "sos", ...fields } as SignedRequest;
  r.sig = fields.sig ?? await sign(secret, canonical(r));
  return new Request("https://exemple.invalid/sos-relay", { method: "POST", body: JSON.stringify(r) });
}
const SOS: Payload = { v: 1, lang: "fr", kind: "sos", child: "Léa", time: "14:32", link: "https://exemple.github.io/console/?alert=sos&sos=1", notes: [] };
const call = async (req: Request, env: Env = ENV, f = fakeTwilio()) => {
  const res = await handle(req, env, f.fetch, () => NOW);
  return { res, body: await res.json() as Record<string, unknown>, sent: f.sent };
};

test("signature : chaîne canonique identique à celle de la base, vérifiée à temps constant", async () => {
  const c = canonical({ ts: 1, id: "i", channel: "sms", to: "+33639980001", kind: "sos", payload: "{}" });
  assert.equal(c, "v1\n1\ni\nsms\n+33639980001\nsos\n{}");
  const s = await sign(SECRET, c);
  assert.ok(await verifySignature(SECRET, c, s));
  assert.ok(!(await verifySignature(SECRET, c + "x", s)));
  assert.ok(!(await verifySignature(SECRET, c, "zz")));
});

test("requête non signée, mal signée ou trop ancienne : 401, rien n'est envoyé", async () => {
  const bad = await call(await signed({ payload: JSON.stringify(SOS), sig: "0".repeat(64) }));
  assert.equal(bad.res.status, 401);
  assert.equal(bad.sent.length, 0);
  const other = await call(await signed({ payload: JSON.stringify(SOS) }, "f".repeat(64)));
  assert.equal(other.res.status, 401);
  const old = await call(await signed({ payload: JSON.stringify(SOS), ts: Math.floor(NOW / 1000) - 600 }));
  assert.equal(old.res.status, 401);
  assert.equal(old.body.error, "stale_request");
  const get = await handle(new Request("https://exemple.invalid/", { method: "GET" }), ENV, fakeTwilio().fetch, () => NOW);
  assert.equal(get.status, 405);
});

test("sans secret partagé : 500 (la base reprend), jamais d'envoi", async () => {
  const r = await call(await signed({ payload: JSON.stringify(SOS) }), { ...ENV, hmacSecret: undefined });
  assert.equal(r.res.status, 500);
  assert.equal(r.sent.length, 0);
});

test("sonde d'état : dit quels canaux ont leurs secrets, sans contacter le prestataire", async () => {
  const all = await call(await signed({ channel: "status", to: "", kind: "status", payload: "{}" }));
  assert.deepEqual([all.body.outcome, all.body.sms, all.body.whatsapp], ["status", true, true]);
  assert.equal(all.sent.length, 0);
  const smsOnly = await call(await signed({ channel: "status", to: "", kind: "status", payload: "{}" }),
    { hmacSecret: SECRET, twilioAccountSid: ENV.twilioAccountSid, twilioAuthToken: "x", twilioSmsFrom: "+33639980099" });
  assert.deepEqual([smsOnly.body.sms, smsOnly.body.whatsapp], [true, false]);
  const none = await call(await signed({ channel: "status", to: "", kind: "status", payload: "{}" }), { hmacSecret: SECRET });
  assert.deepEqual([none.body.sms, none.body.whatsapp], [false, false]);
});

test("canal sans secrets : « pas encore configuré », rien ne part", async () => {
  const r = await call(await signed({ channel: "whatsapp", payload: JSON.stringify(SOS) }),
    { ...ENV, twilioWaTemplateAlert: undefined });
  assert.equal(r.body.outcome, "not_configured");
  assert.equal(r.sent.length, 0);
});

test("SMS du SOS : prénom, heure, numéro d'urgence — un seul message, ni lien ni position", async () => {
  const r = await call(await signed({ payload: JSON.stringify({ ...SOS, lat: 48.85, lng: 2.35 }) }));
  assert.equal(r.body.outcome, "sent");
  assert.equal(r.body.provider_ref, "SM" + "1".repeat(32));
  assert.equal(r.sent.length, 1);
  const s = r.sent[0];
  assert.equal(s.url, `${TWILIO_API}/Accounts/${ENV.twilioAccountSid}/Messages.json`);
  assert.equal(s.auth, `Basic ${btoa(`${ENV.twilioAccountSid}:${ENV.twilioAuthToken}`)}`);
  assert.equal(s.form.get("To"), "+33639980001");
  assert.equal(s.form.get("From"), "+33639980099");
  const text = s.form.get("Body")!;
  assert.match(text, /^SOS de Léa \(14:32\)\n/);
  assert.match(text, /appelez le 112/);
  assert.match(text, /\nOuvrez l'application parent\.$/);
  assert.doesNotMatch(text, /https?:/);
  assert.doesNotMatch(text, /48\.85|2\.35/);
});

test("WhatsApp : modèle approuvé et ses 3 variables (pas de texte libre)", async () => {
  const r = await call(await signed({ channel: "whatsapp", payload: JSON.stringify(SOS) }));
  const s = r.sent[0];
  assert.equal(s.form.get("To"), "whatsapp:+33639980001");
  assert.equal(s.form.get("From"), "whatsapp:+33639980098");
  assert.equal(s.form.get("ContentSid"), ENV.twilioWaTemplateAlert);
  assert.equal(s.form.get("Body"), null);
  const vars = JSON.parse(s.form.get("ContentVariables")!);
  assert.equal(vars["1"], "SOS de Léa (14:32)");
  assert.equal(vars["3"], SOS.link);
  for (const v of Object.values(vars)) assert.doesNotMatch(String(v), /[\n\r\t]/);
});

test("message de l'enfant : messages rapides traduits, texte libre nettoyé, entre guillemets", async () => {
  const p: Payload = { ...SOS, kind: "update", notes: [{ q: "lost" }, { t: "Près de\nla   gare" }] };
  const c = compose(p, "112");
  assert.match(c.text, /^Message de Léa \(SOS de 14:32\)\n« Je suis perdu\(e\) » \/ « Près de la gare »/);
  assert.equal(c.vars[1], "« Je suis perdu(e) » / « Près de la gare »");
  // Code rapide inconnu sans texte : ignoré (jamais un identifiant brut affiché).
  assert.equal(compose({ ...p, notes: [{ q: "inconnu" }] }, "112").vars[1], "-");
});

test("photos : seulement leur nombre, jamais la photo", () => {
  const c = compose({ ...SOS, kind: "update", notes: [{ q: "lost" }], photos: 2 }, "112");
  assert.match(c.text, /« Je suis perdu\(e\) » 2 photos jointes\./);
  assert.equal(compose({ ...SOS, kind: "update", notes: [], photos: 1 }, "112").vars[1], "1 photo jointe.");
  assert.doesNotMatch(c.text, /https?:\/\/[^\s]*\.jpg|storage/);
});

test("LOT 24 — relance : compteur, mention « Aide en route », jamais de position", () => {
  const c = compose({ ...SOS, kind: "repress", repress: 3, after_help: false }, "112");
  assert.match(c.text, /^Relance : SOS de Léa \(14:32\)\nNouvel appui sur SOS \(3 fois\)\. En cas de danger : appelez le 112\./);
  assert.doesNotMatch(c.text, /48\.85|2\.35/);
  const h = compose({ ...SOS, kind: "repress", repress: 4, after_help: true }, "112");
  assert.match(h.vars[0], /^Relance après "Aide en route" : SOS de Léa/);
  assert.equal(parsePayload(JSON.stringify({ ...SOS, kind: "repress", repress: -1 }), "repress"), null, "compteur invalide refusé");
  assert.equal(parsePayload(JSON.stringify({ ...SOS, kind: "repress", after_help: "oui" }), "repress"), null);
  assert.ok(parsePayload(JSON.stringify({ ...SOS, kind: "repress", repress: 2, after_help: true }), "repress"));
});

test("SOS terminé, essai, code de vérification", () => {
  assert.match(compose({ ...SOS, kind: "ended", ended_time: "15:01" }, "112").text, /^Fin du SOS de Léa \(14:32 - 15:01\)$/);
  assert.match(compose({ v: 1, kind: "test", link: "" }, "112").text, /^Essai réussi\n/);
  const code = compose({ v: 1, kind: "code", code: "123456" }, "112");
  assert.match(code.text, /123456/);
  assert.deepEqual(code.vars, ["123456"]);
});

test("code de vérification par WhatsApp sans modèle dédié : refusé, canal toujours « configuré »", async () => {
  const r = await call(await signed({ channel: "whatsapp", kind: "code", payload: JSON.stringify({ v: 1, kind: "code", code: "123456" }) }),
    { ...ENV, twilioWaTemplateCode: undefined });
  assert.deepEqual([r.body.outcome, r.body.error], ["rejected", "code_not_configured"]);
  assert.equal(r.sent.length, 0);
});

test("lien court : seul le lien d'un SOS est raccourci, jamais un autre", () => {
  const id = "1a2b3c4d-0000-4000-8000-000000000001";
  assert.equal(shortLink(`https://e.fr/c/?alert=sos&family=a&child=b&sos=${id}`), "https://e.fr/c/?alert=sos&sos=1a2b3c4d");
  for (const autre of ["", "https://e.fr/c/", SOS.link!, `https://e.fr/c/?x=1&alert=sos&sos=${id}`, `https://e.fr/c/?alert=sos&sos=${id}&y=1`]) assert.equal(shortLink(autre), autre);
});

test("texte long : tronqué (coût borné)", () => {
  const long = compose({ ...SOS, kind: "update", notes: [{ t: "a".repeat(200) }, { t: "b".repeat(200) }, { t: "c".repeat(200) }] }, "112");
  assert.ok(long.text.length <= MAX_SMS_CHARS);
});

test("variables invalides ou numéro invalide : refus définitif, rien ne part", async () => {
  assert.equal(parsePayload("{", "sos"), null);
  assert.equal(parsePayload(JSON.stringify({ ...SOS, time: "14h32" }), "sos"), null);
  assert.equal(parsePayload(JSON.stringify({ ...SOS, link: "javascript:alert(1)" }), "sos"), null);
  assert.equal(parsePayload(JSON.stringify(SOS), "update"), null);   // type incohérent
  const badNumber = await call(await signed({ to: "0639980001", payload: JSON.stringify(SOS) }));
  assert.deepEqual([badNumber.body.outcome, badNumber.body.error], ["rejected", "invalid_number"]);
  const badPayload = await call(await signed({ payload: "{}" }));
  assert.equal(badPayload.body.outcome, "rejected");
  assert.equal(badNumber.sent.length + badPayload.sent.length, 0);
});

test("réponses du prestataire → décision lue par la base", async () => {
  const cases: [number, unknown, string, string | undefined][] = [
    [201, { sid: "SMx" }, "sent", undefined],
    [400, { code: 21211 }, "rejected", "21211"],
    [400, { code: 21610 }, "rejected", "21610"],
    [401, {}, "retry", "provider_auth"],
    [429, { code: 20429 }, "retry", "20429"],
    [503, {}, "retry", undefined],
  ];
  for (const [status, body, outcome, error] of cases) {
    const r = await call(await signed({ payload: JSON.stringify(SOS) }), ENV, fakeTwilio(status, body));
    assert.equal(r.body.outcome, outcome, `statut ${status}`);
    assert.equal(r.body.error, error, `statut ${status}`);
    assert.equal(r.body.provider_status, status);
  }
  const offline: Fetch = async () => { throw new TypeError("réseau"); };
  const res = await handle(await signed({ payload: JSON.stringify(SOS) }), ENV, offline, () => NOW);
  assert.deepEqual(await res.json(), { outcome: "retry", provider_status: null, error: "network" });
});

test("interface remplaçable : un autre prestataire reçoit le même message", async () => {
  const got: unknown[] = [];
  const other: RelayProvider = {
    name: "autre", ready: () => true, readyForCode: () => true,
    async send(m) { got.push(m); return { outcome: "sent", status: 202, ref: "X1" }; },
  };
  const res = await handle(await signed({ payload: JSON.stringify(SOS) }), ENV, fakeTwilio().fetch, () => NOW, other);
  assert.equal(((await res.json()) as { provider_ref: string }).provider_ref, "X1");
  assert.equal((got[0] as { to: string }).to, "+33639980001");
});

test("numéro d'urgence : 112 par défaut ou s'il est invalide", () => {
  assert.equal(emergencyNumber(undefined), "112");
  assert.equal(emergencyNumber("15"), "15");
  assert.equal(emergencyNumber("1 1 2"), "112");
});

test("catalogue : aucun caractère hors GSM 7 bits courant (pas de « · », pas d'emoji)", () => {
  const all = JSON.stringify(TEXT_CATALOG);
  assert.doesNotMatch(all, /[·\u{1F300}-\u{1FAFF}]/u);
});

test("aucun secret, aucune clé Supabase ni accès base dans le code de la fonction", () => {
  for (const f of ["core.ts", "index.ts"]) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
    // Motif assemblé : le garde-fou de run.sh balaie aussi ce fichier de test.
    assert.doesNotMatch(src, new RegExp(["SERVICE" + "_ROLE", "create" + "Client", "supabase" + "-js", "SUPA" + "BASE_"].join("|")));
    assert.doesNotMatch(src, /AC[0-9a-f]{32}|SK[0-9a-f]{32}/i);
  }
});

// Contrat base ↔ fonction : une VRAIE requête signée par app.relay_post (banc SQL,
// run.sh) est acceptée telle quelle par la fonction.
const contractBody = process.env.CP_RELAY_CONTRACT_BODY;
const contractSecret = process.env.CP_RELAY_CONTRACT_SECRET;
test("contrat de signature base ↔ fonction (requête produite par PostgreSQL)", { skip: !contractBody || !contractSecret }, async () => {
  const body = readFileSync(contractBody!, "utf8").trim();
  const secret = readFileSync(contractSecret!, "utf8").trim();
  assert.ok(body.length > 0, "aucune requête de relais enregistrée par le banc");
  const r = JSON.parse(body) as SignedRequest;
  const f = fakeTwilio();
  const res = await handle(new Request("https://exemple.invalid/", { method: "POST", body }), { ...ENV, hmacSecret: secret },
    f.fetch, () => r.ts * 1000);
  const out = await res.json() as Record<string, unknown>;
  assert.equal(res.status, 200, JSON.stringify(out));
  assert.equal(out.outcome, "sent");
  assert.match(f.sent[0].form.get("Body") ?? f.sent[0].form.get("ContentVariables") ?? "", /Léa/);
});
