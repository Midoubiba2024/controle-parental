// Tests de la fonction d'envoi (LOT 14). Sans dépendance :
//   node --test supabase/functions/push-send/core.test.ts
// Aucune requête réseau : le service de push est simulé (fetch injecté).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  b64urlDecode, b64urlEncode, cachedVapidAuthorization, canonical, clearVapidCache, DEFAULT_EMERGENCY_NUMBER, EMAIL_CATALOG,
  emergencyNumber, encryptPayload, endpointAllowed, handle, outcomeForPushStatus, PAD_BLOCK, sign, sosEmail,
  vapidAuthorization, vapidPairIsConsistent, verifySignature,
  type Env, type Fetch, type SignedRequest,
} from "./core.ts";

const te = new TextEncoder();
const td = new TextDecoder();
const SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const NOW = 1_800_000_000_000;

// Paire VAPID et abonnement de TEST, générés à chaque exécution (rien de réel).
async function vapidPair() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  return { publicKey: b64urlEncode(pub), privateKey: jwk.d as string, verifyKey: kp.publicKey };
}
async function subscription() {
  const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return { p256dh: b64urlEncode(pub), auth: b64urlEncode(auth), privateKey: kp.privateKey, publicRaw: pub, authRaw: auth };
}

// Déchiffrement côté « navigateur » (RFC 8291) — sert à vérifier le chiffrement.
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) {
  const key = await crypto.subtle.importKey("raw", ikm.slice().buffer, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: salt.slice().buffer, info: info.slice().buffer }, key, len * 8));
}
function cat(...p: Uint8Array[]) { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; }
async function decrypt(body: Uint8Array, uaPrivate: CryptoKey, uaPublic: Uint8Array, auth: Uint8Array) {
  const salt = body.slice(0, 16);
  const idLen = body[20];
  const asPublic = body.slice(21, 21 + idLen);
  const cipher = body.slice(21 + idLen);
  const asKey = await crypto.subtle.importKey("raw", asPublic.buffer, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, uaPrivate, 256));
  const ikm = await hkdf(auth, shared, cat(te.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek.buffer, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce.buffer }, aes, cipher.buffer));
  // RFC 8188 §2 : bourrage = zéros APRÈS le délimiteur 0x02 du dernier enregistrement.
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  assert.equal(plain[end], 2, "délimiteur de dernier enregistrement");
  return plain.slice(0, end);
}

async function signedBody(over: Partial<SignedRequest> = {}, secret = SECRET): Promise<string> {
  const sub = await subscription();
  const r: Omit<SignedRequest, "sig"> = {
    v: 1, ts: Math.floor(NOW / 1000), id: "11111111-2222-3333-4444-555555555555", channel: "push",
    endpoint: "https://fcm.googleapis.com/fcm/send/exemple-abonnement", p256dh: sub.p256dh, auth: sub.auth,
    ttl: 3600, urgency: "high", topic: "a".repeat(32),
    payload: JSON.stringify({ v: 1, kind: "alert", type: "sos", child_name: "Léa", alert_id: "x" }),
    ...over,
  };
  const sig = over.sig ?? await sign(secret, canonical(r));
  return JSON.stringify({ ...r, sig });
}
async function env(): Promise<Env> {
  const v = await vapidPair();
  return { hmacSecret: SECRET, vapidPublicKey: v.publicKey, vapidPrivateKey: v.privateKey, vapidSubject: "mailto:parent@exemple.fr" };
}
const post = (body: string) => new Request("https://exemple.fr/functions/v1/push-send", { method: "POST", body });
const pushService = (status: number, calls: { url: string; init?: RequestInit }[] = []): Fetch =>
  (url, init) => { calls.push({ url, init }); return Promise.resolve(new Response(null, { status })); };
const mustNotFetch: Fetch = () => { throw new Error("aucun appel réseau attendu"); };

test("RFC 8291, annexe A : le chiffrement reproduit le vecteur de référence", async () => {
  const asPrivate = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
  const asPublic = b64urlDecode("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
  const jwk = { kty: "EC", crv: "P-256", d: asPrivate, x: b64urlEncode(asPublic.slice(1, 33)), y: b64urlEncode(asPublic.slice(33)) };
  const localKeyPair = {
    privateKey: await crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]),
    publicKey: await crypto.subtle.importKey("raw", asPublic.buffer, { name: "ECDH", namedCurve: "P-256" }, true, []),
  } as CryptoKeyPair;
  const out = await encryptPayload(
    te.encode("When I grow up, I want to be a watermelon"),
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    "BTBZMqHH6r4Tts7J_aSIgg",
    { salt: b64urlDecode("DGv6ra1nlYgDCS1FRnbzlw"), localKeyPair, pad: false });
  assert.equal(b64urlEncode(out),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

test("bourrage : la taille chiffrée ne trahit ni le type ni la gravité de l'alerte", async () => {
  const sub = await subscription();
  const sizes = new Set<number>();
  for (const type of ["sos", "zone_exit", "new_app", "low_battery", "wellbeing", "device_silent", "protection_off"]) {
    for (const severity of ["info", "warning", "critical"]) {
      const msg = JSON.stringify({ v: 1, kind: "alert", type, severity, alert_id: crypto.randomUUID(), family_id: crypto.randomUUID(),
        child_id: crypto.randomUUID(), child_name: "Léa", ts: 1_800_000_000 });
      const body = await encryptPayload(te.encode(msg), sub.p256dh, sub.auth);
      sizes.add(body.length);
      assert.equal(td.decode(await decrypt(body, sub.privateKey, sub.publicRaw, sub.authRaw)), msg);
    }
  }
  assert.deepEqual([...sizes], [21 + 65 + PAD_BLOCK + 16]);
  // Message long : multiple du bloc, plafonné à la taille d'enregistrement (4096).
  const big = await encryptPayload(te.encode("x".repeat(3000)), sub.p256dh, sub.auth);
  assert.ok(big.length <= 21 + 65 + 4096, `taille ${big.length}`);
});

test("chiffrement : le navigateur destinataire retrouve le message (aller-retour)", async () => {
  const sub = await subscription();
  const msg = JSON.stringify({ type: "sos", child_name: "Léa" });
  const body = await encryptPayload(te.encode(msg), sub.p256dh, sub.auth);
  assert.equal(td.decode(await decrypt(body, sub.privateKey, sub.publicRaw, sub.authRaw)), msg);
});

test("VAPID : jeton ES256 valide, audience = origine du service de push", async () => {
  const v = await vapidPair();
  const header = await vapidAuthorization("https://fcm.googleapis.com/fcm/send/x", v.publicKey, v.privateKey, "mailto:parent@exemple.fr", 1_800_000_000);
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
  assert.ok(m);
  assert.equal(m[4], v.publicKey);
  const claims = JSON.parse(td.decode(b64urlDecode(m[2])));
  assert.deepEqual(claims, { aud: "https://fcm.googleapis.com", exp: 1_800_000_000 + 12 * 3600, sub: "mailto:parent@exemple.fr" });
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, v.verifyKey,
    b64urlDecode(m[3]).slice().buffer, te.encode(`${m[1]}.${m[2]}`).slice().buffer));
});

test("signature : HMAC-SHA256 de la chaîne canonique (implémentation indépendante : node:crypto)", async () => {
  const msg = canonical({ ts: 1_800_000_000, id: "id", channel: "push", endpoint: "https://fcm.googleapis.com/x",
    p256dh: "p", auth: "a", ttl: 3600, urgency: "high", topic: "t", payload: '{"child_name": "Léa"}' });
  assert.equal(msg, 'v1\n1800000000\nid\npush\nhttps://fcm.googleapis.com/x\np\na\n3600\nhigh\nt\n{"child_name": "Léa"}');
  assert.equal(await sign(SECRET, msg), createHmac("sha256", SECRET).update(msg, "utf8").digest("hex"));
  assert.equal(await verifySignature(SECRET, "abc", await sign(SECRET, "abc")), true);
  assert.equal(await verifySignature(SECRET, "abd", await sign(SECRET, "abc")), false);
  assert.equal(await verifySignature(SECRET, "abc", "zz"), false);
});

// CONTRAT base ↔ fonction : le banc SQL (supabase/tests/run.sh) exporte une VRAIE
// requête produite par app.push_dispatch (PostgreSQL, extensions.hmac) et le secret
// jetable du banc ; la fonction doit en accepter la signature telle quelle.
test("contrat : une requête signée par la base est acceptée par la fonction", { skip: !process.env.CP_CONTRACT_BODY }, async () => {
  const body = readFileSync(process.env.CP_CONTRACT_BODY as string, "utf8").trim();
  const secret = readFileSync(process.env.CP_CONTRACT_SECRET as string, "utf8").trim();
  const parsed = JSON.parse(body) as SignedRequest;
  const calls: { url: string; init?: RequestInit }[] = [];
  const e = { ...(await env()), hmacSecret: secret };
  const res = await handle(post(body), e, pushService(201, calls), () => parsed.ts * 1000);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { outcome: "sent", push_status: 201 });
  assert.equal(calls[0].url, parsed.endpoint);
  assert.equal(JSON.parse(parsed.payload).child_name, "Léa");
  const tampered = await handle(post(body.replace("Léa", "Tom")), e, mustNotFetch, () => parsed.ts * 1000);
  assert.equal(tampered.status, 401);
});

test("requête sans signature valide → 401, AUCUN envoi", async () => {
  const e = await env();
  for (const body of [
    await signedBody({ sig: "0".repeat(64) }),
    await signedBody({}, "un-autre-secret-un-autre-secret-123"),
  ]) {
    const res = await handle(post(body), e, mustNotFetch, () => NOW);
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: "bad_signature" });
  }
});

test("un champ modifié après signature (destinataire, message) → 401", async () => {
  const e = await env();
  const good = JSON.parse(await signedBody());
  for (const tampered of [
    { ...good, endpoint: "https://fcm.googleapis.com/fcm/send/autre-abonnement" },
    { ...good, payload: good.payload.replace("Léa", "Tom") },
    { ...good, urgency: "normal" },
    { ...good, ts: good.ts + 1 },
  ]) {
    const res = await handle(post(JSON.stringify(tampered)), e, mustNotFetch, () => NOW);
    assert.equal(res.status, 401);
  }
});

test("requête signée mais trop ancienne (rejeu) → 401", async () => {
  const res = await handle(post(await signedBody({ ts: Math.floor(NOW / 1000) - 3600 })), await env(), mustNotFetch, () => NOW);
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: "stale_request" });
});

test("secret absent → 500 (la base reprendra), AUCUN envoi", async () => {
  const res = await handle(post(await signedBody()), { ...(await env()), hmacSecret: undefined }, mustNotFetch, () => NOW);
  assert.equal(res.status, 500);
});

test("clés VAPID absentes → 500 (la base reprendra)", async () => {
  const res = await handle(post(await signedBody()), { hmacSecret: SECRET }, mustNotFetch, () => NOW);
  assert.equal(res.status, 500);
});

test("mauvaise méthode, corps illisible, champs manquants → refus sans envoi", async () => {
  const e = await env();
  assert.equal((await handle(new Request("https://exemple.fr/f", { method: "GET" }), e, mustNotFetch)).status, 405);
  assert.equal((await handle(post("pas du json"), e, mustNotFetch)).status, 400);
  assert.equal((await handle(post(JSON.stringify({ v: 1 })), e, mustNotFetch)).status, 400);
  assert.equal((await handle(post("x".repeat(20_000)), e, mustNotFetch)).status, 413);
});

test("envoi accepté (201) → sent ; en-têtes Web Push corrects ; message déchiffrable", async () => {
  const e = await env();
  const sub = await subscription();
  const calls: { url: string; init?: RequestInit }[] = [];
  const body = await signedBody({ p256dh: sub.p256dh, auth: sub.auth });
  const res = await handle(post(body), e, pushService(201, calls), () => NOW);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { outcome: "sent", push_status: 201 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://fcm.googleapis.com/fcm/send/exemple-abonnement");
  const h = calls[0].init?.headers as Record<string, string>;
  assert.equal(h["Content-Encoding"], "aes128gcm");
  assert.equal(h.TTL, "3600");
  assert.equal(h.Urgency, "high");
  assert.equal(h.Topic, "a".repeat(32));
  assert.match(h.Authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
  const sent = new Uint8Array(calls[0].init?.body as ArrayBuffer);
  const plain = td.decode(await decrypt(sent, sub.privateKey, sub.publicRaw, sub.authRaw));
  assert.deepEqual(JSON.parse(plain), { v: 1, kind: "alert", type: "sos", child_name: "Léa", alert_id: "x" });
});

test("abonnement expiré (410 ou 404) → gone", async () => {
  for (const status of [410, 404]) {
    const res = await handle(post(await signedBody()), await env(), pushService(status), () => NOW);
    assert.deepEqual(await res.json(), { outcome: "gone", push_status: status });
  }
});

test("refus temporaire (406 limitation Windows, 429, 503) ou réseau coupé → retry", async () => {
  for (const status of [406, 429, 500, 503]) {
    const res = await handle(post(await signedBody()), await env(), pushService(status), () => NOW);
    assert.deepEqual(await res.json(), { outcome: "retry", push_status: status });
  }
  const res = await handle(post(await signedBody()), await env(), () => Promise.reject(new Error("réseau")), () => NOW);
  assert.deepEqual(await res.json(), { outcome: "retry", push_status: null, error: "network" });
});

test("refus définitif (400, 403, 413) → rejected", async () => {
  for (const status of [400, 401, 403, 413]) {
    assert.equal(outcomeForPushStatus(status), "rejected");
  }
  const res = await handle(post(await signedBody()), await env(), pushService(403), () => NOW);
  assert.deepEqual(await res.json(), { outcome: "rejected", push_status: 403 });
});

test("adresse hors liste fermée, même correctement signée → rejected, AUCUN appel", async () => {
  assert.equal(endpointAllowed("https://fcm.googleapis.com/fcm/send/abcdef"), true);
  assert.equal(endpointAllowed("https://jmt17.google.com/fcm/send/abcdef"), true);
  assert.equal(endpointAllowed("https://jmt17.google.com.evil.fr/fcm/send/abcdef"), false);
  assert.equal(endpointAllowed("https://updates.push.services.mozilla.com/wpush/v2/abc"), true);
  assert.equal(endpointAllowed("https://web.push.apple.com/abcdefgh"), true);
  assert.equal(endpointAllowed("https://db5.notify.windows.com/w/?token=abc"), true);
  for (const bad of [
    "http://fcm.googleapis.com/fcm/send/abcdef", "https://fcm.googleapis.com.evil.fr/abcdef",
    "https://evil.fr/https://fcm.googleapis.com/", "https://localhost/fcm.googleapis.com/",
    "https://user@fcm.googleapis.com/abcdefgh", "https://push.apple.com.evil.fr/abcdefg",
  ]) assert.equal(endpointAllowed(bad), false, bad);
  const res = await handle(post(await signedBody({ endpoint: "https://serveur-interne.exemple.fr/admin/abc" })), await env(), mustNotFetch, () => NOW);
  assert.deepEqual(await res.json(), { outcome: "rejected", push_status: null, error: "endpoint_not_allowed" });
});

test("clés d'abonnement inutilisables → rejected (pas de reprise inutile)", async () => {
  const res = await handle(post(await signedBody({ p256dh: "AAAA", auth: "AAAA" })), await env(), mustNotFetch, () => NOW);
  assert.deepEqual(await res.json(), { outcome: "rejected", push_status: null, error: "crypto" });
});

test("e-mail : inactif tant qu'aucun fournisseur n'est configuré", async () => {
  const body = await signedBody({ channel: "email", endpoint: "", p256dh: "", auth: "", payload: JSON.stringify({ type: "sos", child_name: "Léa", to: "parent@exemple.fr" }) });
  const res = await handle(post(body), await env(), mustNotFetch, () => NOW);
  assert.deepEqual(await res.json(), { outcome: "rejected", push_status: null, error: "email_not_configured" });
});

test("e-mail configuré : SOS seulement, texte sobre (ni position ni détail)", async () => {
  const e: Env = { ...(await env()), emailProvider: "resend", emailApiKey: "cle-de-test", emailFrom: "alertes@exemple.fr", consoleUrl: "https://exemple.fr/console/" };
  const calls: { url: string; init?: RequestInit }[] = [];
  const mk = (payload: unknown) => signedBody({ channel: "email", endpoint: "", p256dh: "", auth: "", payload: JSON.stringify(payload) });
  const res = await handle(post(await mk({ type: "sos", child_name: "Léa", to: "parent@exemple.fr" })), e, pushService(200, calls), () => NOW);
  assert.deepEqual(await res.json(), { outcome: "sent", push_status: 200 });
  assert.equal(calls[0].url, "https://api.resend.com/emails");
  const mail = JSON.parse(calls[0].init?.body as string);
  assert.deepEqual(mail.to, ["parent@exemple.fr"]);
  assert.equal(mail.subject, "SOS de Léa");
  assert.match(mail.text, /112/);
  assert.doesNotMatch(mail.text, /latitude|longitude|position/i);
  const other = await handle(post(await mk({ type: "new_app", child_name: "Léa", to: "parent@exemple.fr" })), e, mustNotFetch, () => NOW);
  assert.equal((await other.json()).error, "email_invalid");
  const badTo = await handle(post(await mk({ type: "sos", to: "a@b.fr, c@d.fr" })), e, mustNotFetch, () => NOW);
  assert.equal((await badTo.json()).error, "email_invalid");
});

test("délai maximal de l'appel sortant : un service de push muet donne retry (pas de doublon après la reprise de la base)", async () => {
  // Le minuteur d'AbortSignal.timeout ne retient pas la boucle d'événements de Node :
  // on vérifie que le signal est passé, puis on simule son expiration.
  let signal: AbortSignal | undefined;
  const hang: Fetch = (_url, init) => {
    signal = init?.signal ?? undefined;
    return Promise.reject(new DOMException("délai dépassé", "TimeoutError"));
  };
  const res = await handle(post(await signedBody()), await env(), hang, () => NOW);
  assert.ok(signal, "un signal d'expiration est passé à fetch");
  assert.deepEqual(await res.json(), { outcome: "retry", push_status: null, error: "network" });
});

test("paire VAPID incohérente ou mal collée → 500 (la base reprend), AUCUN envoi", async () => {
  const a = await vapidPair();
  const b = await vapidPair();
  assert.equal(await vapidPairIsConsistent(a.publicKey, a.privateKey), true);
  assert.equal(await vapidPairIsConsistent(a.publicKey, b.privateKey), false);
  assert.equal(await vapidPairIsConsistent(a.publicKey, `VAPID_PRIVATE_KEY=${a.privateKey}`), false);
  const res = await handle(post(await signedBody()),
    { hmacSecret: SECRET, vapidPublicKey: a.publicKey, vapidPrivateKey: b.privateKey, vapidSubject: "mailto:parent@exemple.fr" },
    mustNotFetch, () => NOW);
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: "vapid_misconfigured" });
});

test("jeton VAPID réutilisé par origine moins d'une heure, puis renouvelé", async () => {
  clearVapidCache();
  const v = await vapidPair();
  const ep = "https://web.push.apple.com/abonnement-exemple";
  const t0 = 1_800_000_000;
  const first = await cachedVapidAuthorization(ep, v.publicKey, v.privateKey, "mailto:parent@exemple.fr", t0);
  assert.equal(await cachedVapidAuthorization(ep, v.publicKey, v.privateKey, "mailto:parent@exemple.fr", t0 + 54 * 60), first);
  assert.notEqual(await cachedVapidAuthorization(ep, v.publicKey, v.privateKey, "mailto:parent@exemple.fr", t0 + 56 * 60), first);
  // Autre origine : autre jeton (audience différente).
  assert.notEqual(await cachedVapidAuthorization("https://fcm.googleapis.com/fcm/send/x", v.publicKey, v.privateKey, "mailto:parent@exemple.fr", t0), first);
});

test("e-mail : clé d'idempotence (une reprise n'envoie pas un 2e e-mail) et numéro d'urgence configuré", async () => {
  const e: Env = { ...(await env()), emailProvider: "resend", emailApiKey: "cle-de-test", emailFrom: "alertes@exemple.fr", emergencyNumber: "112" };
  const calls: { url: string; init?: RequestInit }[] = [];
  const body = await signedBody({ channel: "email", endpoint: "", p256dh: "", auth: "", payload: JSON.stringify({ type: "sos", child_name: "Léa", to: "parent@exemple.fr" }) });
  await handle(post(body), e, pushService(200, calls), () => NOW);
  const h = calls[0].init?.headers as Record<string, string>;
  assert.equal(h["Idempotency-Key"], "cp-11111111-2222-3333-4444-555555555555");
  assert.ok(calls[0].init?.signal, "délai maximal aussi pour l'e-mail");
  assert.match(JSON.parse(calls[0].init?.body as string).text, /appelez le 112\./);
});

test("e-mail : textes tirés du catalogue unique ; 112 si EMERGENCY_NUMBER est absent ou invalide", async () => {
  // Texte exact : toute modification passe par EMAIL_CATALOG (et par ce test).
  assert.deepEqual(sosEmail("Léa", "https://exemple.fr/console/", "112"), {
    subject: "SOS de Léa",
    text: "Léa a appuyé sur le bouton SOS.\n\n" +
      "Ouvrez la console pour voir ce qui se passe : https://exemple.fr/console/\n\n" +
      "En cas de danger immédiat, appelez le 112.",
  });
  assert.deepEqual(sosEmail("", "", "15"), {
    subject: "SOS",
    text: "Votre enfant a appuyé sur le bouton SOS.\n\nOuvrez la console pour voir ce qui se passe.\n\n" +
      "En cas de danger immédiat, appelez le 15.",
  });
  // Un seul passage : un prénom qui ressemble à une variable n'est pas remplacé.
  assert.equal(sosEmail("{url} $&", "https://exemple.fr/console/", "112").subject, "SOS de {url} $&");
  for (const text of Object.values(EMAIL_CATALOG.fr)) assert.doesNotMatch(text, /latitude|longitude|position/i);

  assert.equal(DEFAULT_EMERGENCY_NUMBER, "112");
  for (const bad of [undefined, "", "1", "01 23 45", "112\nautre", "x".repeat(3), "1".repeat(16)]) {
    assert.equal(emergencyNumber(bad), "112", String(bad));
  }
  assert.equal(emergencyNumber("15"), "15");
  assert.equal(emergencyNumber("+3312345678"), "+3312345678");

  // Branchement dans la fonction : numéro configuré valide, puis invalide.
  const body = await signedBody({ channel: "email", endpoint: "", p256dh: "", auth: "", payload: JSON.stringify({ type: "sos", child_name: "Léa", to: "parent@exemple.fr" }) });
  for (const [configured, cited] of [["15", "15"], ["appelez-nous", "112"]]) {
    const calls: { url: string; init?: RequestInit }[] = [];
    const e: Env = { ...(await env()), emailProvider: "resend", emailApiKey: "cle-de-test", emailFrom: "alertes@exemple.fr", emergencyNumber: configured };
    await handle(post(body), e, pushService(200, calls), () => NOW);
    assert.equal(JSON.parse(calls[0].init?.body as string).text, sosEmail("Léa", "", cited).text);
  }
});

test("e-mail : 409 (requête idempotente encore en cours) → retry, pas un échec définitif", async () => {
  const e: Env = { ...(await env()), emailProvider: "resend", emailApiKey: "cle-de-test", emailFrom: "alertes@exemple.fr" };
  const body = await signedBody({ channel: "email", endpoint: "", p256dh: "", auth: "", payload: JSON.stringify({ type: "sos", child_name: "Léa", to: "parent@exemple.fr" }) });
  const res = await handle(post(body), e, pushService(409), () => NOW);
  assert.deepEqual(await res.json(), { outcome: "retry", push_status: 409 });
});
