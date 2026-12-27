// =============================================================================
// 0110 — cœur de l'Edge Function `invite-mail` : e-mail d'invitation d'un adulte,
// envoyé par la boîte de l'application (SMTP, port 465, TLS dès la connexion).
//
// Code PUR (API Web standard : crypto.subtle, Request, Response, btoa) : il tourne
// tel quel sous Deno (Edge Functions) et sous Node (essais : node --test). Aucun
// import, aucune dépendance, AUCUN accès à la base, aucune clé Supabase. La
// connexion TLS est INJECTÉE (index.ts : Deno.connectTls ; essais : faux serveur).
//
//   1. vérifie la signature HMAC de la requête (secret partagé avec la base,
//      app.invite_mail_config.hmac_secret = INVITE_HMAC_SECRET) et sa fraîcheur ;
//   2. compose le texte (catalogue ci-dessous) à partir des VARIABLES envoyées par la
//      base : qui invite, code, adresse de l'application parent, échéance. Le
//      destinataire est celui de la requête signée : aucun client ne choisit ni le
//      texte ni l'adresse (pas de relais ouvert). Jamais le nom d'un enfant ni celui
//      de la famille : la base ne les envoie pas ;
//   3. l'envoie par SMTP avec l'adresse et le mot de passe d'application de la boîte
//      d'envoi (INVITE_SMTP_USER, INVITE_SMTP_PASS) ;
//   4. répond 200 {"outcome": "sent" | "retry" | "rejected" | "not_configured"} ;
//      une sonde (kind "status") reçoit {"outcome": "status", "smtp": bool}, sans
//      contacter la boîte d'envoi.
//
// RIEN n'est journalisé : ni le code, ni l'adresse, ni le mot de passe, ni ce que
// répond la boîte d'envoi (elle peut citer l'adresse). Une erreur est un mot court
// (« connect », « timeout », « auth_535 »…).
// =============================================================================

// --- Textes (catalogue) -----------------------------------------------------------
/**
 * Catalogue des textes de l'e-mail : le SEUL endroit du module où ils sont écrits.
 * Français seulement : la base envoie `lang` ("fr") ; une autre langue s'ajoute ici
 * (mêmes clés). Texte brut, sobre : pas d'image, pas de mise en forme.
 *
 * Les étapes 1 à 4 sont celles du message que le parent envoie lui-même depuis
 * l'application parent (views.family.invite.message) : un essai de l'application
 * parent vérifie qu'elles restent identiques mot pour mot.
 *
 * Variables : {inviter} nom affiché de l'adulte qui invite (à défaut son adresse),
 * {link} lien qui ouvre l'application parent avec le code et l'adresse déjà remplis,
 * {email} adresse invitée, {code} code groupé (AB12C-DE34F), {expires} échéance.
 */
export const TEXT_CATALOG = {
  fr: {
    fromName: "Contrôle parental",
    subject: "Invitation à rejoindre la famille",
    fallbackInviter: "Un parent",
    body: [
      "Bonjour,",
      "{inviter} vous invite à rejoindre sa famille dans l’application de contrôle parental.",
      "",
      "1. Ouvrez ce lien : {link}",
      "2. Créez votre compte avec cette adresse : {email}",
      "3. Ouvrez l’e-mail de confirmation, puis connectez-vous.",
      "4. Appuyez sur « Rejoindre la famille » (code : {code}).",
      "",
      "Vous avez déjà un compte avec cette adresse ? Connectez-vous, puis saisissez le code.",
      "",
      "Invitation valable jusqu’au {expires} (heure de Paris), une seule fois.",
      "",
      "Vous n’attendiez pas cette invitation ? Ne faites rien : sans vous, il ne se passe rien.",
    ].join("\n"),
  },
} as const;
export type Lang = keyof typeof TEXT_CATALOG;

export const MAX_SKEW_SECONDS = 300;
const MAX_BODY_BYTES = 8 * 1024;
/** Boîte d'envoi par défaut (Gmail) ; INVITE_SMTP_HOST en désigne une autre. */
export const DEFAULT_SMTP_HOST = "smtp.gmail.com";
/** TLS dès la connexion. Les ports 25 et 587 sont fermés aux Edge Functions. */
export const SMTP_PORT = 465;
/** Tout le dialogue avec la boîte d'envoi (la base attend la fonction 15 s au plus). */
export const SMTP_TIMEOUT_MS = 10_000;

export interface Env {
  hmacSecret?: string;   // INVITE_HMAC_SECRET (= app.invite_mail_config.hmac_secret)
  smtpUser?: string;     // INVITE_SMTP_USER : adresse de la boîte d'envoi
  smtpPass?: string;     // INVITE_SMTP_PASS : mot de passe d'application — jamais dans le dépôt
  smtpHost?: string;     // INVITE_SMTP_HOST (facultatif)
}

export type Outcome = "sent" | "retry" | "rejected" | "not_configured";
export interface SendResult { outcome: Outcome; status: number | null; error?: string }

/** Connexion TLS ouverte vers la boîte d'envoi (forme de Deno.TlsConn). */
export interface SmtpConn {
  read(p: Uint8Array): Promise<number | null>;
  write(p: Uint8Array): Promise<number>;
  close(): void;
}
export type SmtpConnect = (hostname: string, port: number) => Promise<SmtpConn>;

// --- Encodages, signature -------------------------------------------------------------
const te = new TextEncoder();
function buf(bytes: Uint8Array): ArrayBuffer { const c = new Uint8Array(bytes.length); c.set(bytes); return c.buffer; }
function hexDecode(s: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/.test(s)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}
/** Base64 d'un texte (UTF-8). */
export function base64(text: string): string {
  let bin = "";
  for (const b of te.encode(text)) bin += String.fromCharCode(b);
  return btoa(bin);
}

export interface SignedRequest {
  v: number; ts: number; id: string; kind: string; to: string; payload: string; sig: string;
}

/** Chaîne signée — identique à celle construite par app.invite_mail_post (0110). */
export function canonical(r: Omit<SignedRequest, "sig" | "v">): string {
  return ["invite-mail-v1", String(r.ts), r.id, r.kind, r.to, r.payload].join("\n");
}

export async function sign(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", buf(te.encode(secret)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, buf(te.encode(message))));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function verifySignature(secret: string, message: string, sigHex: string): Promise<boolean> {
  const sig = hexDecode(sigHex);
  if (!sig) return false;
  const key = await crypto.subtle.importKey("raw", buf(te.encode(secret)), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, buf(sig), buf(te.encode(message)));
}

// --- Variables et composition du texte ---------------------------------------------
/** Adresse e-mail acceptée en destinataire ou en expéditeur : ASCII, sans rien qui puisse
 *  sortir d'une commande SMTP ou d'un en-tête (espace, retour à la ligne, chevrons…). */
export function isAddress(v: unknown): v is string {
  return typeof v === "string" && v.length <= 254
    && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/.test(v);
}
function isHost(v: unknown): v is string {
  return typeof v === "string" && v.length <= 253 && /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(v);
}
/** Une variable : une ligne, sans caractère de contrôle ni espaces répétés. */
function clean(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max);
}
function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(vars, k) ? vars[k] : m));
}

export interface Payload { lang: Lang; inviter: string; code: string; appUrl: string; expires: string }

/** Variables envoyées par la base (app.invite_mail_send) ; null si l'une est inattendue. */
export function parsePayload(raw: string): Payload | null {
  let j: Record<string, unknown>;
  try { j = JSON.parse(raw) as Record<string, unknown>; } catch { return null; }
  if (!j || typeof j !== "object" || j.v !== 1) return null;
  const code = typeof j.code === "string" ? j.code : "";
  const appUrl = typeof j.app_url === "string" ? j.app_url : "";
  const expires = clean(j.expires, 40);
  if (!/^[0-9A-HJKMNP-TV-Z]{10}$/.test(code)) return null;
  if (appUrl.length > 300 || !/^https?:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?\/[A-Za-z0-9._~/-]*$/.test(appUrl)) return null;
  if (!/^[0-9]{2}\/[0-9]{2}\/[0-9]{4} à [0-9]{2}:[0-9]{2}$/.test(expires)) return null;
  const lang: Lang = typeof j.lang === "string" && Object.hasOwn(TEXT_CATALOG, j.lang) ? j.lang as Lang : "fr";
  return { lang, inviter: plainName(clean(j.inviter, 254)), code, appUrl, expires };
}
/** Le nom affiché est choisi par l'adulte qui invite : il ne peut pas glisser un lien dans l'e-mail. */
function plainName(name: string): string {
  return name.replace(/(?:https?:\/\/|www\.)\S*/gi, "").replace(/\s{2,}/g, " ").trim();
}

/** Lien de l'invitation : le même que celui de l'application parent (inviteUrl). Le code
 *  et l'adresse sont dans le FRAGMENT, que le navigateur n'envoie à aucun serveur. */
export function inviteLink(appUrl: string, code: string, email: string): string {
  return `${appUrl}#${new URLSearchParams({ invitation: code, adresse: email })}`;
}

export interface Composed { subject: string; fromName: string; text: string }

export function compose(p: Payload, to: string): Composed {
  const cat = TEXT_CATALOG[p.lang];
  return {
    subject: cat.subject,
    fromName: cat.fromName,
    text: fill(cat.body, {
      inviter: p.inviter || cat.fallbackInviter,
      link: inviteLink(p.appUrl, p.code, to),
      email: to,
      code: `${p.code.slice(0, 5)}-${p.code.slice(5)}`,
      expires: p.expires,
    }),
  };
}

// --- Message (RFC 5322 / MIME) ---------------------------------------------------------
/** Texte d'en-tête hors ASCII (RFC 2047) : mots encodés de 45 octets au plus. */
export function encodedWords(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const words: string[] = [];
  let chunk = "";
  for (const ch of text) {
    if (te.encode(chunk + ch).length > 45) { words.push(chunk); chunk = ""; }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${base64(w)}?=`).join("\r\n ");
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function rfc5322Date(d: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${DAYS[d.getUTCDay()]}, ${two(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} `
    + `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} +0000`;
}

export interface Mail { from: string; to: string; subject: string; fromName: string; text: string; id: string; date: Date }

/** Message complet, lignes terminées par CRLF. Le corps est en base64 (UTF-8) : aucune
 *  variable ne peut y ajouter un en-tête ni une ligne « . ». */
export function buildMessage(m: Mail): string {
  const body = base64(m.text.replace(/\r?\n/g, "\r\n") + "\r\n").replace(/(.{76})/g, "$1\r\n").replace(/\r\n$/, "");
  return [
    `From: ${encodedWords(m.fromName)} <${m.from}>`,
    `To: <${m.to}>`,
    `Subject: ${encodedWords(m.subject)}`,
    `Date: ${rfc5322Date(m.date)}`,
    `Message-ID: <${m.id}@${m.from.slice(m.from.indexOf("@") + 1)}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "Auto-Submitted: auto-generated",
    "",
    body,
    "",
  ].join("\r\n");
}

// --- Dialogue SMTP -----------------------------------------------------------------------
/** Étape du dialogue, pour le mot d'erreur (« auth_535 » : mot de passe refusé). */
type Stage = "greeting" | "ehlo" | "auth" | "mail" | "rcpt" | "data" | "end";
class SmtpFailure extends Error {
  result: SendResult;
  constructor(result: SendResult) { super(result.error ?? "smtp"); this.result = result; }
}
const failure = (outcome: Outcome, error: string, status: number | null = null) => new SmtpFailure({ outcome, status, error });

async function writeAll(conn: SmtpConn, text: string): Promise<void> {
  const bytes = te.encode(text);
  let done = 0;
  while (done < bytes.length) {
    const n = await conn.write(bytes.subarray(done));
    if (!(n > 0)) throw failure("retry", "closed");
    done += n;
  }
}

/** Lit une réponse complète (lignes « 250-… » puis « 250 … ») et rend son code. */
function replyReader(conn: SmtpConn): () => Promise<number> {
  let pending = "";
  const chunk = new Uint8Array(2048);
  return async () => {
    for (;;) {
      let end = pending.indexOf("\n");
      while (end < 0) {
        const n = await conn.read(chunk);
        if (n === null) throw failure("retry", "closed");
        for (let i = 0; i < n; i++) pending += String.fromCharCode(chunk[i]);
        if (pending.length > 16_384) throw failure("retry", "bad_reply");
        end = pending.indexOf("\n");
      }
      const line = pending.slice(0, end);
      pending = pending.slice(end + 1);
      const m = /^([0-9]{3})([ -]?)/.exec(line);
      if (!m) throw failure("retry", "bad_reply");
      if (m[2] !== "-") return Number(m[1]);
    }
  };
}

/** Un code inattendu : 4xx = à réessayer plus tard, le reste = refusé. */
function expect(code: number, ok: number[], stage: Stage): void {
  if (ok.includes(code)) return;
  throw failure(code >= 400 && code < 500 ? "retry" : "rejected", `${stage}_${code}`, code);
}

export interface SmtpAccount { host: string; port: number; user: string; pass: string }

/**
 * Envoie UN message. Ne lève jamais : tout échec est un résultat (« retry » ou
 * « rejected ») avec un mot court. La connexion est toujours refermée.
 */
export async function smtpSend(
  connect: SmtpConnect, account: SmtpAccount, to: string, message: string, timeoutMs: number = SMTP_TIMEOUT_MS,
): Promise<SendResult> {
  let opened: SmtpConn | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let late = false;
  const close = () => { try { opened?.close(); } catch { /* déjà fermée */ } };
  const dialogue = async (): Promise<SendResult> => {
    let conn: SmtpConn;
    try {
      conn = await connect(account.host, account.port);
    } catch {
      throw failure("retry", "connect");
    }
    opened = conn;
    // Délai dépassé pendant l'ouverture : la connexion arrivée trop tard est refermée.
    if (late) { close(); throw failure("retry", "timeout"); }
    const reply = replyReader(conn);
    expect(await reply(), [220], "greeting");
    await writeAll(conn, "EHLO localhost\r\n");
    expect(await reply(), [250], "ehlo");
    await writeAll(conn, `AUTH PLAIN ${base64(`\u0000${account.user}\u0000${account.pass}`)}\r\n`);
    expect(await reply(), [235], "auth");
    await writeAll(conn, `MAIL FROM:<${account.user}>\r\n`);
    expect(await reply(), [250], "mail");
    await writeAll(conn, `RCPT TO:<${to}>\r\n`);
    expect(await reply(), [250, 251], "rcpt");
    await writeAll(conn, "DATA\r\n");
    expect(await reply(), [354], "data");
    // Une ligne qui commence par un point est doublée (RFC 5321, § 4.5.2).
    await writeAll(conn, message.replace(/^\./gm, "..") + ".\r\n");
    const code = await reply();
    expect(code, [250], "end");
    // Le message est accepté : la suite ne change plus le résultat.
    try { await writeAll(conn, "QUIT\r\n"); } catch { /* sans importance */ }
    return { outcome: "sent", status: code };
  };
  try {
    return await Promise.race([
      dialogue(),
      new Promise<SendResult>((_, reject) => {
        timer = setTimeout(() => { late = true; reject(failure("retry", "timeout")); }, timeoutMs);
      }),
    ]);
  } catch (e) {
    return e instanceof SmtpFailure ? e.result : { outcome: "retry", status: null, error: "closed" };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    close();
  }
}

/** La fonction a-t-elle de quoi envoyer ? (adresse et mot de passe de la boîte d'envoi) */
export function smtpAccount(env: Env): SmtpAccount | null {
  const user = (env.smtpUser ?? "").trim();
  const pass = (env.smtpPass ?? "").trim();
  const host = (env.smtpHost ?? "").trim() || DEFAULT_SMTP_HOST;
  if (!isAddress(user) || pass.length === 0 || pass.length > 256 || /[\u0000-\u001f\u007f]/.test(pass) || !isHost(host)) return null;
  return { host, port: SMTP_PORT, user, pass };
}

// --- Traitement d'une requête ---------------------------------------------------------------
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

export async function handle(
  req: Request, env: Env, connect: SmtpConnect | null, now: () => number = Date.now,
  timeoutMs: number = SMTP_TIMEOUT_MS,
): Promise<Response> {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!env.hmacSecret || env.hmacSecret.length < 32) return json({ error: "not_configured" }, 500);

  let raw: string;
  try { raw = await req.text(); } catch { return json({ error: "bad_request" }, 400); }
  if (te.encode(raw).length > MAX_BODY_BYTES) return json({ error: "too_large" }, 413);
  let b: Partial<SignedRequest>;
  try { b = JSON.parse(raw) as Partial<SignedRequest>; } catch { return json({ error: "bad_request" }, 400); }
  if (!b || typeof b !== "object" || b.v !== 1 || typeof b.ts !== "number" || !Number.isFinite(b.ts) ||
      !str(b.id, 64) || !str(b.kind, 16) || !str(b.to, 254) || !str(b.payload, 4096) || !str(b.sig, 64)) {
    return json({ error: "bad_request" }, 400);
  }
  const r = b as SignedRequest;
  // 1) Signature AVANT tout autre traitement ; 2) fraîcheur (rejeu).
  if (!(await verifySignature(env.hmacSecret, canonical(r), r.sig))) return json({ error: "bad_signature" }, 401);
  if (Math.abs(Math.floor(now() / 1000) - r.ts) > MAX_SKEW_SECONDS) return json({ error: "stale_request" }, 401);

  const account = connect ? smtpAccount(env) : null;
  if (r.kind === "status") return json({ outcome: "status", smtp: account !== null });
  if (r.kind !== "invite") return json({ error: "bad_request" }, 400);

  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(r.id)) return json({ outcome: "rejected", provider_status: null, error: "invalid_id" });
  if (!isAddress(r.to)) return json({ outcome: "rejected", provider_status: null, error: "invalid_address" });
  const p = parsePayload(r.payload);
  if (!p) return json({ outcome: "rejected", provider_status: null, error: "invalid_payload" });
  if (!connect || !account) return json({ outcome: "not_configured", provider_status: null });

  const c = compose(p, r.to);
  const message = buildMessage({
    from: account.user, to: r.to, subject: c.subject, fromName: c.fromName, text: c.text,
    id: r.id, date: new Date(now()),
  });
  const res = await smtpSend(connect, account, r.to, message, timeoutMs);
  return json({ outcome: res.outcome, provider_status: res.status, ...(res.error ? { error: res.error } : {}) });
}
