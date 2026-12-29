// =============================================================================
// LOT 14 — cœur de l'Edge Function `push-send` (voir docs/17-ALERTES-PARENT.md).
//
// Code PUR (API Web standard uniquement : crypto.subtle, fetch, Request,
// Response) : il tourne tel quel sous Deno (Edge Functions) et sous Node (tests,
// `node --test`). Aucun import, aucune dépendance, aucun accès à la base,
// aucune clé Supabase.
//
//   1. vérifie la signature HMAC de la requête (secret partagé avec la base) ;
//   2. pousse le message vers l'abonnement Web Push fourni :
//      chiffrement aes128gcm (RFC 8291) + authentification VAPID (RFC 8292) ;
//   3. répond 200 {"outcome": "sent" | "gone" | "retry" | "rejected"} — la base
//      (app.push_collect) lit cette réponse et gère reprises et abonnements expirés.
//
// Rien n'est journalisé du message, de l'abonnement ni des secrets.
// =============================================================================

// --- Textes (catalogue minimal) -------------------------------------------------
/**
 * Catalogue des textes de l'e-mail du SOS : le SEUL endroit du module où ils sont
 * écrits (le code plus bas n'en contient aucun). Français seulement : la langue du
 * parent n'est pas transmise à la fonction.
 *
 * PROVISOIRE : la fonction est déployée seule et ne lit pas le catalogue i18n du
 * projet (docs/13-I18N.md). Avant d'activer l'e-mail, ces textes doivent passer au
 * catalogue i18n (docs/17-ALERTES-PARENT.md §7) ; d'ici là, les modifier ICI.
 *
 * Variables : {name} prénom de l'enfant, {url} adresse de la console,
 * {emergency} numéro d'urgence. Jamais de position ni de détail.
 */
export const EMAIL_CATALOG = {
  fr: {
    subject: "SOS de {name}",
    subjectNoName: "SOS",
    fallbackName: "Votre enfant",
    pressed: "{name} a appuyé sur le bouton SOS.",
    openConsole: "Ouvrez la console pour voir ce qui se passe : {url}",
    openConsoleNoUrl: "Ouvrez la console pour voir ce qui se passe.",
    callEmergency: "En cas de danger immédiat, appelez le {emergency}.",
  },
} as const;

/** Numéro d'urgence cité quand EMERGENCY_NUMBER est absent ou invalide. */
export const DEFAULT_EMERGENCY_NUMBER = "112";

export interface Env {
  hmacSecret?: string;        // PUSH_HMAC_SECRET (= app.push_config.hmac_secret)
  vapidPublicKey?: string;    // VAPID_PUBLIC_KEY  (65 octets, base64url)
  vapidPrivateKey?: string;   // VAPID_PRIVATE_KEY (32 octets, base64url) — jamais dans le dépôt
  vapidSubject?: string;      // VAPID_SUBJECT     (mailto:… ou https://…)
  emailProvider?: string;     // EMAIL_PROVIDER    ("resend") — absent = e-mail inactif
  emailApiKey?: string;       // EMAIL_API_KEY
  emailFrom?: string;         // EMAIL_FROM        (expéditeur vérifié chez le fournisseur)
  consoleUrl?: string;        // CONSOLE_URL       (lien placé dans l'e-mail)
  emergencyNumber?: string;   // EMERGENCY_NUMBER  (numéro cité dans l'e-mail ; 112 s'il est absent ou invalide)
}

export type Outcome = "sent" | "gone" | "retry" | "rejected";
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Écart d'horloge toléré entre la base et la fonction (borne le rejeu). */
export const MAX_SKEW_SECONDS = 300;
const MAX_BODY_BYTES = 16 * 1024;
/** Limite pratique d'un message Web Push chiffré (4096 octets, marge comprise). */
const MAX_PAYLOAD_BYTES = 3000;
/**
 * Bourrage : le message clair est complété jusqu'à un multiple de cette taille
 * (RFC 8188 §2) — la longueur chiffrée ne trahit ni le type ni la gravité de
 * l'alerte auprès de l'opérateur du service de push.
 */
export const PAD_BLOCK = 512;
/** Délai maximal d'un appel sortant (pg_net abandonne la requête à 8 s). */
export const OUTBOUND_TIMEOUT_MS = 5000;

// Services de push acceptés — même liste fermée que app.push_endpoint_allowed().
const ALLOWED_ENDPOINTS = [
  /^https:\/\/fcm\.googleapis\.com\//,
  // Chromium hors canal stable (distributions Linux, Beta, Dev, Canary).
  /^https:\/\/jmt17\.google\.com\//,
  /^https:\/\/([a-z0-9-]+\.)+push\.services\.mozilla\.com\//,
  /^https:\/\/([a-z0-9-]+\.)+notify\.windows\.com\//,
  /^https:\/\/([a-z0-9-]+\.)+push\.apple\.com\//,
  // Distributeur UnifiedPush public ntfy (choisi explicitement sur le téléphone).
  /^https:\/\/ntfy\.sh\//,
];
export function endpointAllowed(endpoint: string): boolean {
  return endpoint.length >= 20 && endpoint.length <= 2048 && !/[\s@\\]/.test(endpoint) &&
    ALLOWED_ENDPOINTS.some((re) => re.test(endpoint));
}

// --- Encodages ----------------------------------------------------------------
const te = new TextEncoder();

export function b64urlDecode(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function b64urlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function hexDecode(s: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/.test(s)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
/** Copie dans un ArrayBuffer propre (types DOM stricts : BufferSource). */
function buf(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

// --- Signature de la requête ----------------------------------------------------
export interface SignedRequest {
  v: number; ts: number; id: string; channel: string;
  endpoint: string; p256dh: string; auth: string;
  ttl: number; urgency: string; topic: string;
  payload: string; sig: string;
}

/** Chaîne signée — identique à celle construite par app.push_dispatch (0042). */
export function canonical(r: Omit<SignedRequest, "sig" | "v">): string {
  return ["v1", String(r.ts), r.id, r.channel, r.endpoint, r.p256dh, r.auth,
    String(r.ttl), r.urgency, r.topic, r.payload].join("\n");
}

export async function sign(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", buf(te.encode(secret)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, buf(te.encode(message))));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Vérification à temps constant (crypto.subtle.verify). */
export async function verifySignature(secret: string, message: string, sigHex: string): Promise<boolean> {
  const sig = hexDecode(sigHex);
  if (!sig) return false;
  const key = await crypto.subtle.importKey("raw", buf(te.encode(secret)), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, buf(sig), buf(te.encode(message)));
}

// --- Web Push : chiffrement aes128gcm (RFC 8291) -----------------------------------
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", buf(ikm), "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: buf(salt), info: buf(info) }, key, length * 8));
}

export interface EncryptOptions {
  /** Tests uniquement (vecteur de la RFC 8291) : sel et clé éphémère imposés. */
  salt?: Uint8Array;
  localKeyPair?: CryptoKeyPair;
  /** Tests uniquement : false = pas de bourrage (vecteur de la RFC 8291). */
  pad?: boolean;
}

export async function encryptPayload(
  plaintext: Uint8Array, p256dhB64: string, authB64: string, opts: EncryptOptions = {},
): Promise<Uint8Array> {
  const uaPublic = b64urlDecode(p256dhB64);
  const authSecret = b64urlDecode(authB64);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error("p256dh invalide");
  if (authSecret.length !== 16) throw new Error("auth invalide");

  const uaKey = await crypto.subtle.importKey("raw", buf(uaPublic), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const local = opts.localKeyPair ??
    await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, local.privateKey, 256));

  const ikm = await hkdf(authSecret, shared, concat(te.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);

  const aes = await crypto.subtle.importKey("raw", buf(cek), "AES-GCM", false, ["encrypt"]);
  // Un seul enregistrement : données + délimiteur 0x02 (dernier enregistrement),
  // puis des zéros jusqu'au multiple de PAD_BLOCK (plafonné à rs - 16 = 4080).
  const unpadded = plaintext.length + 1;
  const target = opts.pad === false ? unpadded : Math.min(4080, Math.max(unpadded, Math.ceil(unpadded / PAD_BLOCK) * PAD_BLOCK));
  const record = new Uint8Array(target);
  record.set(plaintext, 0);
  record[plaintext.length] = 2;
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: buf(nonce) }, aes, buf(record)));

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);          // taille d'enregistrement
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

// --- VAPID (RFC 8292) : jeton ES256 ---------------------------------------------------
/**
 * Jetons réutilisés par audience (origine du service de push) tant qu'ils ont
 * moins de 55 min (Apple demande de ne pas renouveler le jeton plus d'une fois
 * par heure) ; validité 12 h. Mémoire du module : perdue au recyclage du worker.
 */
const VAPID_REUSE_SECONDS = 55 * 60;
const vapidCache = new Map<string, { header: string; iat: number; key: string }>();

export async function cachedVapidAuthorization(
  endpoint: string, publicKeyB64: string, privateKeyB64: string, subject: string, nowSeconds: number,
): Promise<string> {
  const aud = new URL(endpoint).origin;
  const hit = vapidCache.get(aud);
  if (hit && hit.key === publicKeyB64 && nowSeconds - hit.iat >= 0 && nowSeconds - hit.iat < VAPID_REUSE_SECONDS) {
    return hit.header;
  }
  const header = await vapidAuthorization(endpoint, publicKeyB64, privateKeyB64, subject, nowSeconds);
  vapidCache.set(aud, { header, iat: nowSeconds, key: publicKeyB64 });
  return header;
}

/** Tests uniquement. */
export function clearVapidCache(): void { vapidCache.clear(); }

/**
 * Contrôle de cohérence de la paire VAPID de l'environnement (clé privée et clé
 * publique de la MÊME paire, bien formées). Une paire incohérente ferait refuser
 * tous les envois (401/403) : c'est une erreur de CONFIGURATION, pas un refus
 * de l'abonnement — on répond 500 pour que la base reprenne l'envoi.
 */
const vapidChecked = new Map<string, boolean>();
export async function vapidPairIsConsistent(publicKeyB64: string, privateKeyB64: string): Promise<boolean> {
  // Clé de cache : la paire complète (déjà en mémoire via l'environnement ; jamais journalisée).
  const k = `${publicKeyB64}:${privateKeyB64}`;
  const known = vapidChecked.get(k);
  if (known !== undefined) return known;
  let ok = false;
  try {
    const pub = b64urlDecode(publicKeyB64);
    const d = b64urlDecode(privateKeyB64);
    if (pub.length === 65 && pub[0] === 4 && d.length === 32) {
      const jwk = { kty: "EC", crv: "P-256", x: b64urlEncode(pub.slice(1, 33)), y: b64urlEncode(pub.slice(33, 65)) };
      const signKey = await crypto.subtle.importKey("jwk", { ...jwk, d: b64urlEncode(d) }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
      const verifyKey = await crypto.subtle.importKey("raw", buf(pub), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      const probe = te.encode("cp-vapid-probe");
      const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signKey, buf(probe));
      ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifyKey, sig, buf(probe));
    }
  } catch {
    ok = false;
  }
  vapidChecked.set(k, ok);
  return ok;
}

export async function vapidAuthorization(
  endpoint: string, publicKeyB64: string, privateKeyB64: string, subject: string, nowSeconds: number,
): Promise<string> {
  const pub = b64urlDecode(publicKeyB64);
  const d = b64urlDecode(privateKeyB64);
  if (pub.length !== 65 || pub[0] !== 4 || d.length !== 32) throw new Error("clés VAPID invalides");
  const key = await crypto.subtle.importKey("jwk", {
    kty: "EC", crv: "P-256", d: b64urlEncode(d),
    x: b64urlEncode(pub.slice(1, 33)), y: b64urlEncode(pub.slice(33, 65)),
  }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const header = b64urlEncode(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64urlEncode(te.encode(JSON.stringify({
    aud: new URL(endpoint).origin, exp: nowSeconds + 12 * 3600, sub: subject,
  })));
  const sig = new Uint8Array(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, key, buf(te.encode(`${header}.${claims}`))));
  return `vapid t=${header}.${claims}.${b64urlEncode(sig)}, k=${publicKeyB64}`;
}

/** Statut HTTP du service de push → décision (lue par app.push_collect). */
export function outcomeForPushStatus(status: number): Outcome {
  if (status >= 200 && status < 300) return "sent";
  if (status === 404 || status === 410) return "gone";
  // 406 : limitation de débit de Windows (WNS, « throttle limit … Retry-After »).
  if (status === 406 || status === 408 || status === 429 || status >= 500) return "retry";
  return "rejected";                                       // 400, 401, 403, 413…
}

// --- E-mail du SOS (option ; inactif tant qu'aucun fournisseur n'est configuré) -------
// Texte volontairement minimal : ni position, ni détail ; textes dans EMAIL_CATALOG
// (en tête du module). Seul fournisseur prévu : Resend (API HTTP simple). Ajouter
// un fournisseur = une branche ici + ses secrets.

/** Remplace {clé} par sa valeur, en un seul passage : une valeur n'est jamais relue. */
function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(vars, k) ? vars[k] : m));
}

/**
 * Numéro cité dans l'e-mail : EMERGENCY_NUMBER s'il est valide (2 à 15 caractères,
 * chiffres ou « + »), sinon 112 (DEFAULT_EMERGENCY_NUMBER) — y compris s'il est absent.
 */
export function emergencyNumber(configured: string | undefined): string {
  return configured !== undefined && /^[0-9+]{2,15}$/.test(configured) ? configured : DEFAULT_EMERGENCY_NUMBER;
}

/** Objet et texte de l'e-mail du SOS, tirés du catalogue. */
export function sosEmail(child: string, consoleUrl: string, emergency: string): { subject: string; text: string } {
  const t = EMAIL_CATALOG.fr;
  return {
    subject: child ? fill(t.subject, { name: child }) : t.subjectNoName,
    text: [
      fill(t.pressed, { name: child || t.fallbackName }),
      consoleUrl ? fill(t.openConsole, { url: consoleUrl }) : t.openConsoleNoUrl,
      fill(t.callEmergency, { emergency }),
    ].join("\n\n"),
  };
}

async function sendEmail(env: Env, payload: Record<string, unknown>, doFetch: Fetch, idempotencyKey: string): Promise<{ outcome: Outcome; status: number | null; error?: string }> {
  if (env.emailProvider !== "resend" || !env.emailApiKey || !env.emailFrom) {
    return { outcome: "rejected", status: null, error: "email_not_configured" };
  }
  const to = typeof payload.to === "string" ? payload.to : "";
  if (payload.type !== "sos" || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(to) || to.length > 254) {
    return { outcome: "rejected", status: null, error: "email_invalid" };
  }
  const child = typeof payload.child_name === "string" ? payload.child_name.replace(/[\r\n]/g, " ").slice(0, 80) : "";
  const mail = sosEmail(child, env.consoleUrl ?? "", emergencyNumber(env.emergencyNumber));
  let res: Response;
  try {
    res = await doFetch("https://api.resend.com/emails", {
      method: "POST",
      // Idempotency-Key : une reprise après délai dépassé n'envoie pas un 2e e-mail.
      headers: { Authorization: `Bearer ${env.emailApiKey}`, "Content-Type": "application/json", "Idempotency-Key": `cp-${idempotencyKey}` },
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      body: JSON.stringify({
        from: env.emailFrom, to: [to],
        subject: mail.subject,
        text: mail.text,
      }),
    });
  } catch {
    return { outcome: "retry", status: null, error: "network" };
  }
  // 409 Resend « concurrent_idempotent_requests » : la requête d'origine est encore
  // en cours (reprise après délai dépassé) — à reprendre, pas un refus définitif.
  if (res.status === 409) return { outcome: "retry", status: res.status };
  return { outcome: outcomeForPushStatus(res.status === 404 ? 400 : res.status), status: res.status };
}

// --- Traitement d'une requête ------------------------------------------------------------
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

export async function handle(req: Request, env: Env, doFetch: Fetch = fetch, now: () => number = Date.now): Promise<Response> {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!env.hmacSecret || env.hmacSecret.length < 32) return json({ error: "not_configured" }, 500);

  let raw: string;
  try { raw = await req.text(); } catch { return json({ error: "bad_request" }, 400); }
  if (te.encode(raw).length > MAX_BODY_BYTES) return json({ error: "too_large" }, 413);
  let b: Partial<SignedRequest>;
  try { b = JSON.parse(raw) as Partial<SignedRequest>; } catch { return json({ error: "bad_request" }, 400); }
  if (!b || typeof b !== "object" || b.v !== 1 || typeof b.ts !== "number" || !Number.isFinite(b.ts) ||
      !str(b.id, 64) || !str(b.channel, 16) || !str(b.endpoint, 2048) || !str(b.p256dh, 128) || !str(b.auth, 64) ||
      typeof b.ttl !== "number" || !str(b.urgency, 16) || !str(b.topic, 32) || !str(b.payload, MAX_BODY_BYTES) ||
      !str(b.sig, 64)) {
    return json({ error: "bad_request" }, 400);
  }
  const r = b as SignedRequest;

  // 1) Signature AVANT tout autre traitement ; 2) fraîcheur (rejeu).
  if (!(await verifySignature(env.hmacSecret, canonical(r), r.sig))) return json({ error: "bad_signature" }, 401);
  const nowSeconds = Math.floor(now() / 1000);
  if (Math.abs(nowSeconds - r.ts) > MAX_SKEW_SECONDS) return json({ error: "stale_request" }, 401);

  let payload: Record<string, unknown>;
  try { payload = JSON.parse(r.payload) as Record<string, unknown>; } catch { return json({ error: "bad_request" }, 400); }
  if (!payload || typeof payload !== "object") return json({ error: "bad_request" }, 400);

  if (r.channel === "email") {
    const e = await sendEmail(env, payload, doFetch, r.id);
    return json({ outcome: e.outcome, push_status: e.status, ...(e.error ? { error: e.error } : {}) });
  }
  if (r.channel !== "push") return json({ error: "bad_request" }, 400);

  if (!env.vapidPublicKey || !env.vapidPrivateKey || !env.vapidSubject) return json({ error: "not_configured" }, 500);
  if (!(await vapidPairIsConsistent(env.vapidPublicKey, env.vapidPrivateKey))) {
    return json({ error: "vapid_misconfigured" }, 500);
  }
  if (!endpointAllowed(r.endpoint)) return json({ outcome: "rejected", push_status: null, error: "endpoint_not_allowed" });
  const message = te.encode(r.payload);
  if (message.length > MAX_PAYLOAD_BYTES) return json({ outcome: "rejected", push_status: null, error: "payload_too_large" });
  if (!["very-low", "low", "normal", "high"].includes(r.urgency) || !/^[A-Za-z0-9_-]{0,32}$/.test(r.topic) ||
      !Number.isInteger(r.ttl) || r.ttl < 0 || r.ttl > 86400) {
    return json({ error: "bad_request" }, 400);
  }

  let body: Uint8Array;
  let authorization: string;
  try {
    body = await encryptPayload(message, r.p256dh, r.auth);
    authorization = await cachedVapidAuthorization(r.endpoint, env.vapidPublicKey, env.vapidPrivateKey, env.vapidSubject, nowSeconds);
  } catch {
    // Clés d'abonnement ou clés VAPID inutilisables : réessayer ne servirait à rien.
    return json({ outcome: "rejected", push_status: null, error: "crypto" });
  }

  let res: Response;
  try {
    res = await doFetch(r.endpoint, {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(r.ttl),
        Urgency: r.urgency,
        ...(r.topic ? { Topic: r.topic } : {}),
      },
      body: buf(body),
      redirect: "error",
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    });
  } catch {
    return json({ outcome: "retry", push_status: null, error: "network" });
  }
  try { await res.body?.cancel(); } catch { /* corps déjà consommé */ }
  return json({ outcome: outcomeForPushStatus(res.status), push_status: res.status });
}
