// =============================================================================
// LOT 20 — cœur de l'Edge Function `sos-relay` : relais du SOS vers le téléphone
// du parent, par SMS et par WhatsApp officiel (voir docs/20-SOS-ENRICHI.md).
// LOT 26 — route « free » : SMS gratuits par l'option « Notifications par SMS » de
// Free Mobile ; route « callmebot » : WhatsApp gratuit par CallMeBot (service NON
// officiel, choisi explicitement par le parent), au CONTENU MINIMAL. Identifiants du
// PARENT reçus dans la requête signée (v2).
// LOT 28 — route « telegram » : Bot API officielle et gratuite, bot créé par le parent
// (@BotFather). Jeton du bot + conversation du parent reçus dans la requête signée (v2),
// CONTENU MINIMAL ; liaison du compte du parent SANS webhook (getUpdates + empreinte du
// code de liaison), nom du bot par getMe. Le jeton est dans l'URL de l'API : l'URL n'est
// JAMAIS journalisée ni renvoyée, et aucune réponse ne peut contenir le jeton.
//
// Code PUR (API Web standard : crypto.subtle, fetch, Request, Response) : il tourne
// tel quel sous Deno (Edge Functions) et sous Node (tests : node --test). Aucun
// import, aucune dépendance, AUCUN accès à la base, aucune clé Supabase.
//
//   1. vérifie la signature HMAC de la requête (secret partagé avec la base,
//      app.relay_config.hmac_secret = RELAY_HMAC_SECRET) et sa fraîcheur ;
//   2. compose le texte (catalogue ci-dessous) à partir des VARIABLES envoyées par
//      la base : prénom, heure, lien vers la console, messages de l'enfant —
//      jamais de position, jamais de photo (le message s'affiche écran verrouillé) ;
//   3. l'envoie par le prestataire (interface RelayProvider : Twilio par défaut ;
//      Free Mobile quand la base choisit la route « free » pour ce numéro) ;
//   4. répond 200 {"outcome": "sent" | "retry" | "rejected" | "not_configured"} ;
//      une sonde (channel "status") reçoit {"outcome": "status", "sms", "whatsapp",
//      "free", "routes"} : disponibilité par route.
//
// Rien n'est journalisé du message, du numéro ni des secrets ; les identifiants Free
// ne sont jamais renvoyés dans une réponse.
// =============================================================================

// --- Textes (catalogue) -----------------------------------------------------------
/**
 * Catalogue des textes envoyés au parent : le SEUL endroit du module où ils sont
 * écrits. Français seulement : la base envoie `lang` ("fr") ; une autre langue
 * s'ajoute ici (même clés). Caractères du jeu GSM 7 bits de préférence (un « · »
 * ou un emoji fait passer le SMS en UCS-2 : deux fois plus de segments payants).
 *
 * Un SOS tient en UN SMS (160 caractères) : qui, quand, quoi faire, où regarder.
 *
 * Variables : {name} prénom, {time} heure du SOS, {end} heure de fin, {link} lien
 * vers la fiche du SOS dans la console (connexion requise), {notes} messages de
 * l'enfant, {code} code de vérification, {emergency} numéro d'urgence.
 */
export const TEXT_CATALOG = {
  fr: {
    fallbackName: "Votre enfant",
    sosTitle: "SOS de {name} ({time})",
    sosDetail: "En cas de danger : appelez le {emergency}.",
    updateTitle: "Message de {name} (SOS de {time})",
    updateDetail: "{notes}",
    // LOT 24 — appui répété sur SOS pendant le même épisode (au plus un message par 2 min).
    repressTitle: "Relance : SOS de {name} ({time})",
    repressDetail: "Nouvel appui sur SOS ({count} fois). En cas de danger : appelez le {emergency}.",
    repressAfterHelpTitle: "Relance après \"Aide en route\" : SOS de {name} ({time})",
    endedTitle: "Fin du SOS de {name} ({time}{endAt})",
    endedAt: " - {end}",
    testTitle: "Essai réussi",
    testDetail: "Vous recevrez ici les SOS de vos enfants.",
    open: "Ouvrir : {link}",
    code: "Votre code de vérification : {code}. Il sert à recevoir les SOS de vos enfants. Valable 10 minutes.",
    quick: {
      lost: "Je suis perdu(e)",
      danger: "Je me sens en danger",
      call_me: "Appelle-moi",
      battery_low: "Ma batterie est faible",
    },
    noteSeparator: " / ",
    // Jamais la photo elle-même dans un SMS / WhatsApp : seulement leur nombre.
    photosOne: "1 photo jointe.",
    photosMany: "{count} photos jointes.",
    // LOT 26 — CallMeBot (tiers NON officiel) : contenu MINIMAL — prénom, heure, lien.
    // Jamais le message de l'enfant, sa position, ses photos, ni même leur nombre.
    minimal: {
      sos: "SOS de {name} ({time})\nOuvrir : {link}",
      update: "SOS de {name} ({time}) : du nouveau\nOuvrir : {link}",
      ended: "Fin du SOS de {name} ({time})\nOuvrir : {link}",
      repress: "Relance : SOS de {name} ({time})\nOuvrir : {link}",
      test: "Essai réussi : vous recevrez ici les SOS de vos enfants.\nOuvrir : {link}",
      noLink: "l'application parent",
    },
    // LOT 28 — Telegram : confirmation envoyée au parent quand son compte est lié.
    telegram: {
      linked: "C'est fait : ce compte Telegram recevra les alertes SOS de vos enfants (prénom, heure et lien vers la console, jamais leurs messages ni leur position).",
    },
  },
} as const;
export type Lang = keyof typeof TEXT_CATALOG;

export const DEFAULT_EMERGENCY_NUMBER = "112";
export const MAX_SKEW_SECONDS = 300;
const MAX_BODY_BYTES = 8 * 1024;
export const OUTBOUND_TIMEOUT_MS = 5000;
/** Longueur maximale d'un SMS composé (au-delà : tronqué, coût borné). */
export const MAX_SMS_CHARS = 480;
/** Route Free : gratuite, limite de l'API ≈ 999 caractères (au-delà : tronqué proprement). */
export const FREE_MAX_SMS_CHARS = 999;
/** Délai court vers Free : la base reprend l'envoi (« retry ») s'il est dépassé. */
export const FREE_TIMEOUT_MS = 4000;
/** Route Free : le lien part SEUL, dans un second SMS (facile à toucher). Délais compris dans les 8 s de la base. */
export const FREE_LINK_TIMEOUT_MS = 2500;
export const FREE_LINK_RETRY_MS = 1200;
/** CallMeBot : délai court (la base attend la fonction 8 s au plus), texte bref. */
export const CALLMEBOT_TIMEOUT_MS = 5000;
export const CALLMEBOT_MAX_CHARS = 400;
/** Telegram : délai court (la base attend la fonction 8 s au plus ; la liaison fait deux appels). */
export const TELEGRAM_TIMEOUT_MS = 3500;
/** Liaison : les mises à jour plus récentes que ce délai restent dans la file de Telegram
 *  (un autre adulte peut être en train de lier son compte ; un code vit 10 minutes). */
export const TELEGRAM_KEEP_UPDATES_SECONDS = 15 * 60;
/** 429 : délai de reprise borné (secondes). */
export const TELEGRAM_MAX_RETRY_AFTER = 3600;

export interface Env {
  hmacSecret?: string;            // RELAY_HMAC_SECRET (= app.relay_config.hmac_secret)
  provider?: string;              // RELAY_PROVIDER ("twilio")
  twilioAccountSid?: string;      // TWILIO_ACCOUNT_SID
  twilioAuthToken?: string;       // TWILIO_AUTH_TOKEN — jamais dans le dépôt
  twilioSmsFrom?: string;         // TWILIO_SMS_FROM : numéro (+33…) ou service de messagerie (MG…)
  twilioWhatsappFrom?: string;    // TWILIO_WHATSAPP_FROM : numéro WhatsApp Business (+…)
  twilioWaTemplateAlert?: string; // TWILIO_WA_TEMPLATE_ALERT : modèle approuvé (HX…), 3 variables
  twilioWaTemplateCode?: string;  // TWILIO_WA_TEMPLATE_CODE  : modèle « authentification » (HX…), 1 variable
  emergencyNumber?: string;       // EMERGENCY_NUMBER (112 par défaut)
}

export type Channel = "sms" | "whatsapp" | "telegram";
export type Outcome = "sent" | "retry" | "rejected" | "not_configured";
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

// --- Message à envoyer, indépendant du prestataire --------------------------------
export interface OutboundMessage {
  channel: Channel;
  to: string;                     // E.164
  text: string;                   // texte complet (SMS)
  /** WhatsApp : modèle approuvé et ses variables (texte en dehors de la fenêtre de 24 h interdit). */
  template?: { kind: "alert" | "code"; vars: string[] };
  idempotencyKey: string;
  /** Délai propre à ce message (sinon celui du prestataire). */
  timeoutMs?: number;
}
export interface SendResult {
  outcome: Outcome; status: number | null; ref?: string; error?: string;
  /** Telegram (429) : délai demandé avant de réessayer, en secondes. */
  retryAfter?: number;
}

/** Interface REMPLAÇABLE : un autre prestataire = une autre implémentation. */
export interface RelayProvider {
  readonly name: string;
  ready(channel: Channel): boolean;
  /** Le canal sait-il envoyer un code de vérification ? */
  readyForCode(channel: Channel): boolean;
  send(m: OutboundMessage): Promise<SendResult>;
}

// --- Twilio (SMS + WhatsApp Business Platform, même compte) ------------------------
export const TWILIO_API = "https://api.twilio.com/2010-04-01";

export function twilioProvider(env: Env, doFetch: Fetch): RelayProvider {
  const creds = !!(env.twilioAccountSid && /^AC[0-9a-fA-F]{32}$/.test(env.twilioAccountSid) && env.twilioAuthToken);
  const smsReady = creds && !!env.twilioSmsFrom && /^(\+[1-9][0-9]{6,14}|MG[0-9a-fA-F]{32})$/.test(env.twilioSmsFrom);
  const waReady = creds && !!env.twilioWhatsappFrom && /^\+[1-9][0-9]{6,14}$/.test(env.twilioWhatsappFrom) &&
    !!env.twilioWaTemplateAlert && /^HX[0-9a-fA-F]{32}$/.test(env.twilioWaTemplateAlert);
  const waCode = waReady && !!env.twilioWaTemplateCode && /^HX[0-9a-fA-F]{32}$/.test(env.twilioWaTemplateCode);
  return {
    name: "twilio",
    ready: (c) => (c === "sms" ? smsReady : c === "whatsapp" ? waReady : false),
    readyForCode: (c) => (c === "sms" ? smsReady : c === "whatsapp" ? waCode : false),
    async send(m) {
      const form = new URLSearchParams();
      if (m.channel === "sms") {
        form.set("To", m.to);
        if (env.twilioSmsFrom!.startsWith("MG")) form.set("MessagingServiceSid", env.twilioSmsFrom!);
        else form.set("From", env.twilioSmsFrom!);
        form.set("Body", m.text);
      } else {
        form.set("To", `whatsapp:${m.to}`);
        form.set("From", `whatsapp:${env.twilioWhatsappFrom}`);
        const sid = m.template?.kind === "code" ? env.twilioWaTemplateCode : env.twilioWaTemplateAlert;
        form.set("ContentSid", sid!);
        const vars: Record<string, string> = {};
        (m.template?.vars ?? []).forEach((v, i) => { vars[String(i + 1)] = v; });
        form.set("ContentVariables", JSON.stringify(vars));
      }
      let res: Response;
      try {
        res = await doFetch(`${TWILIO_API}/Accounts/${env.twilioAccountSid}/Messages.json`, {
          method: "POST",
          headers: {
            Authorization: `Basic ${btoa(`${env.twilioAccountSid}:${env.twilioAuthToken}`)}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: form.toString(),
          redirect: "error",
          signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
        });
      } catch {
        return { outcome: "retry", status: null, error: "network" };
      }
      let body: { sid?: unknown; code?: unknown } = {};
      try { body = (await res.json()) as typeof body; } catch { /* corps illisible */ }
      if (res.status >= 200 && res.status < 300) {
        return { outcome: "sent", status: res.status, ref: typeof body.sid === "string" ? body.sid.slice(0, 64) : undefined };
      }
      const code = typeof body.code === "number" ? String(body.code) : undefined;
      // Identifiants refusés : erreur de CONFIGURATION, pas du destinataire — repris
      // jusqu'à péremption, le temps de corriger les secrets.
      if (res.status === 401 || res.status === 403) return { outcome: "retry", status: res.status, error: "provider_auth" };
      if (res.status === 429 || res.status >= 500) return { outcome: "retry", status: res.status, error: code };
      // 400 : numéro invalide (21211), destinataire désinscrit « STOP » (21610)…
      return { outcome: "rejected", status: res.status, error: code ?? `http_${res.status}` };
    },
  };
}

// --- Free Mobile, option « Notifications par SMS » (gratuite, ligne du titulaire) ----
// POST JSON {user, pass, msg}. L'API n'envoie QU'À la ligne Free titulaire des
// identifiants (le champ `to` signé n'est pas transmis) : aucun inconnu ne peut
// recevoir le message, même sur une erreur de saisie du numéro.
//   200 envoyé · 400 paramètre manquant · 402 trop de SMS · 403 service non activé
//   ou identifiants faux · 500 erreur serveur.
export const FREE_API = "https://smsapi.free-mobile.fr/sendmsg";
export interface FreeCredentials { user: string; pass: string }

/** Identifiants reçus (JSON signé) → validés, ou null. */
export function parseFreeCredentials(raw: string): FreeCredentials | null {
  let c: Partial<FreeCredentials>;
  try { c = JSON.parse(raw) as Partial<FreeCredentials>; } catch { return null; }
  if (!c || typeof c !== "object") return null;
  if (typeof c.user !== "string" || !/^[0-9]{6,12}$/.test(c.user)) return null;
  if (typeof c.pass !== "string" || !/^[!-~]{6,128}$/.test(c.pass)) return null;
  return { user: c.user, pass: c.pass };
}

/**
 * Free EFFACE les lettres accentuées (« appuyé » arrivait « appuy », constaté le 25/12/2026) :
 * elles sont remplacées par la lettre simple, et les signes typographiques par leur équivalent.
 */
export function withoutAccents(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC")
    .replace(/«\s*|\s*»|[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, "-").replace(/…/g, "...")
    .replace(/œ/g, "oe").replace(/Œ/g, "OE").replace(/æ/g, "ae").replace(/Æ/g, "AE").replace(/[\u00a0\u202f]/g, " ");
}

export function freeMobileProvider(creds: FreeCredentials, doFetch: Fetch): RelayProvider {
  return {
    name: "freemobile",
    ready: (c) => c === "sms",
    readyForCode: (c) => c === "sms",
    async send(m) {
      if (m.channel !== "sms") return { outcome: "rejected", status: null, error: "route_channel" };
      let res: Response;
      try {
        res = await doFetch(FREE_API, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ user: creds.user, pass: creds.pass, msg: withoutAccents(m.text).slice(0, FREE_MAX_SMS_CHARS) }),
          redirect: "error",
          signal: AbortSignal.timeout(m.timeoutMs ?? FREE_TIMEOUT_MS),
        });
      } catch {
        return { outcome: "retry", status: null, error: "network" };
      }
      // Corps jamais lu ni renvoyé (il pourrait refléter la requête).
      try { await res.body?.cancel(); } catch { /* rien */ }
      switch (res.status) {
        case 200: return { outcome: "sent", status: 200 };
        case 400: return { outcome: "rejected", status: 400, error: "free_bad_request" };
        case 402: return { outcome: "retry", status: 402, error: "free_too_many" };
        case 403: return { outcome: "rejected", status: 403, error: "free_auth" };
        case 500: return { outcome: "retry", status: 500, error: "free_server" };
        default:
          if (res.status === 429 || res.status >= 500) return { outcome: "retry", status: res.status, error: `free_http_${res.status}` };
          return { outcome: "rejected", status: res.status, error: `free_http_${res.status}` };
      }
    },
  };
}

// --- CallMeBot, WhatsApp gratuit (service NON officiel, choix explicite du parent) -----
// GET https://api.callmebot.com/whatsapp.php?phone=<E.164>&text=<texte>&apikey=<clé>.
// La clé est propre au numéro WhatsApp du parent : l'envoi part uniquement vers lui.
// Réponse en texte / HTML, parfois 200 même en erreur : on lit le corps.
export const CALLMEBOT_API = "https://api.callmebot.com/whatsapp.php";
export interface CallMeBotCredentials { apikey: string }

export function parseCallMeBotCredentials(raw: string): CallMeBotCredentials | null {
  let c: Partial<CallMeBotCredentials>;
  try { c = JSON.parse(raw) as Partial<CallMeBotCredentials>; } catch { return null; }
  if (!c || typeof c !== "object" || typeof c.apikey !== "string" || !/^[!-~]{4,64}$/.test(c.apikey)) return null;
  return { apikey: c.apikey };
}

/** Corps de réponse CallMeBot → issue (jamais renvoyé tel quel : il peut refléter la clé). */
export function callMeBotOutcome(status: number, body: string): SendResult {
  const b = body.toLowerCase();
  if (status === 429 || status >= 500) return { outcome: "retry", status, error: `callmebot_http_${status}` };
  if (/api ?key is invalid|invalid api ?key|apikey invalid|wrong api ?key|not (?:yet )?activated|you need to get the apikey/.test(b)) {
    return { outcome: "rejected", status, error: "callmebot_auth" };
  }
  if (status >= 200 && status < 300 && /message (?:queued|sent)/.test(b)) return { outcome: "sent", status };
  if (/too many|rate limit|wait/.test(b)) return { outcome: "retry", status, error: "callmebot_busy" };
  if (status >= 200 && status < 300) return { outcome: "retry", status, error: "callmebot_unknown" };
  return { outcome: "rejected", status, error: `callmebot_http_${status}` };
}

export function callMeBotProvider(creds: CallMeBotCredentials, doFetch: Fetch): RelayProvider {
  return {
    name: "callmebot",
    ready: (c) => c === "whatsapp",
    readyForCode: (c) => c === "whatsapp",
    async send(m) {
      if (m.channel !== "whatsapp") return { outcome: "rejected", status: null, error: "route_channel" };
      const q = new URLSearchParams({ phone: m.to, text: m.text, apikey: creds.apikey });
      let res: Response;
      let body = "";
      try {
        res = await doFetch(`${CALLMEBOT_API}?${q.toString()}`, {
          method: "GET", redirect: "error", signal: AbortSignal.timeout(CALLMEBOT_TIMEOUT_MS),
        });
        body = (await res.text()).slice(0, 4000);
      } catch {
        return { outcome: "retry", status: null, error: "network" };
      }
      return callMeBotOutcome(res.status, body);
    },
  };
}

/**
 * Texte MINIMAL de la route CallMeBot : prénom, heure, lien. Le message de l'enfant,
 * le nombre de photos et la position ne sont JAMAIS lus, quelles que soient les
 * variables reçues.
 */
export function composeMinimal(p: Payload): string {
  const t = TEXT_CATALOG[(p.lang && p.lang in TEXT_CATALOG ? p.lang : "fr") as Lang];
  if (p.kind === "code") return fill(t.code, { code: p.code! });
  const name = clean(p.child, 40) || t.fallbackName;
  const time = clean(p.time, 5);
  const link = shortLink(clean(p.link, 500)) || t.minimal.noLink;
  const tpl = p.kind === "sos" ? t.minimal.sos : p.kind === "update" ? t.minimal.update
    : p.kind === "ended" ? t.minimal.ended : p.kind === "test" ? t.minimal.test
    : p.kind === "repress" ? t.minimal.repress : t.minimal.sos;
  return truncate(fill(tpl, { name, time, link }), CALLMEBOT_MAX_CHARS);
}

// --- Telegram, Bot API officielle et gratuite (LOT 28) ---------------------------------
// POST https://api.telegram.org/bot<jeton>/<méthode>, corps JSON. Le jeton est dans
// l'URL : celle-ci n'est JAMAIS journalisée, jamais renvoyée, et une erreur réseau
// (dont le message peut contenir l'URL) devient le code « network ». Texte BRUT (pas
// de parse_mode) : rien à échapper, aucune mise en forme injectable par un prénom.
export const TELEGRAM_API = "https://api.telegram.org";
export const TELEGRAM_TOKEN_RE = /^[0-9]{5,16}:[A-Za-z0-9_-]{30,64}$/;
export interface TelegramCredentials { token: string; chat_id?: string }

/** Identifiants reçus (JSON signé) → validés, ou null. `needChat` : envoi d'un message. */
export function parseTelegramCredentials(raw: string, needChat: boolean): TelegramCredentials | null {
  let c: Partial<TelegramCredentials>;
  try { c = JSON.parse(raw) as Partial<TelegramCredentials>; } catch { return null; }
  if (!c || typeof c !== "object" || typeof c.token !== "string" || !TELEGRAM_TOKEN_RE.test(c.token)) return null;
  if (needChat && (typeof c.chat_id !== "string" || !/^-?[0-9]{1,20}$/.test(c.chat_id))) return null;
  return needChat ? { token: c.token, chat_id: c.chat_id } : { token: c.token };
}

interface TelegramReply { ok?: unknown; result?: unknown; description?: unknown; parameters?: { retry_after?: unknown } }

/**
 * Réponse de la Bot API → issue. La description de Telegram n'est jamais renvoyée (seuls
 * nos codes d'erreur le sont) ; elle sert seulement à distinguer « conversation
 * introuvable » d'une autre requête invalide.
 *   200 ok → sent · 401 / 404 → jeton refusé · 403 → bot bloqué par le parent ·
 *   400 « chat not found » → conversation introuvable · 409 → webhook actif ·
 *   429 → retry après retry_after · 5xx → retry · 200 ok:false → retry (borné par la base).
 */
export function telegramOutcome(status: number, body: TelegramReply | null): SendResult {
  const ok = body?.ok === true;
  if (status >= 200 && status < 300 && ok) return { outcome: "sent", status };
  const desc = typeof body?.description === "string" ? body.description.toLowerCase() : "";
  if (status === 429) {
    const ra = body?.parameters?.retry_after;
    const retryAfter = typeof ra === "number" && Number.isFinite(ra) && ra > 0
      ? Math.min(Math.ceil(ra), TELEGRAM_MAX_RETRY_AFTER) : undefined;
    return { outcome: "retry", status, error: "telegram_rate", ...(retryAfter ? { retryAfter } : {}) };
  }
  if (status === 401 || status === 404) return { outcome: "rejected", status, error: "telegram_auth" };
  if (status === 403) return { outcome: "rejected", status, error: "telegram_blocked" };
  if (status === 409) return { outcome: "rejected", status, error: "telegram_conflict" };
  if (status === 400 && /chat not found|user not found|peer_id_invalid|chat_id is empty/.test(desc)) {
    return { outcome: "rejected", status, error: "telegram_chat" };
  }
  if (status === 400) return { outcome: "rejected", status, error: "telegram_bad_request" };
  if (status >= 500) return { outcome: "retry", status, error: `telegram_http_${status}` };
  if (status >= 200 && status < 300) return { outcome: "retry", status, error: "telegram_unknown" };
  return { outcome: "rejected", status, error: `telegram_http_${status}` };
}

/** Un appel à la Bot API. Ne lève jamais ; null = réseau / délai (l'URL n'est jamais exposée). */
export async function telegramCall(
  token: string, method: string, body: Record<string, unknown>, doFetch: Fetch,
): Promise<{ status: number; reply: TelegramReply | null } | null> {
  let res: Response;
  try {
    res = await doFetch(`${TELEGRAM_API}/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
  let reply: TelegramReply | null = null;
  try {
    const text = (await res.text()).slice(0, 512 * 1024);
    reply = JSON.parse(text) as TelegramReply;
  } catch { reply = null; }
  return { status: res.status, reply };
}

/** sendMessage en texte brut, sans aperçu de lien (le lien de la console reste un lien). */
export async function telegramSend(creds: TelegramCredentials, text: string, doFetch: Fetch): Promise<SendResult> {
  const r = await telegramCall(creds.token, "sendMessage", {
    chat_id: creds.chat_id, text, link_preview_options: { is_disabled: true },
  }, doFetch);
  if (!r) return { outcome: "retry", status: null, error: "network" };
  const out = telegramOutcome(r.status, r.reply);
  const id = (r.reply?.result as { message_id?: unknown } | undefined)?.message_id;
  return out.outcome === "sent" && typeof id === "number" ? { ...out, ref: String(id) } : out;
}

export function telegramProvider(creds: TelegramCredentials, doFetch: Fetch): RelayProvider {
  return {
    name: "telegram",
    ready: (c) => c === "telegram",
    readyForCode: () => false,
    send: (m) => (m.channel === "telegram"
      ? telegramSend(creds, m.text, doFetch)
      : Promise.resolve({ outcome: "rejected", status: null, error: "route_channel" })),
  };
}

async function sha256Hex(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", buf(te.encode(s))));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

interface TgUpdate { update_id?: unknown; message?: { date?: unknown; text?: unknown; chat?: { id?: unknown; type?: unknown }; from?: { id?: unknown; is_bot?: unknown } } }
export interface LinkSearch { chatId: string | null; nextOffset: number }

/**
 * Cherche « /start <code> » dont l'EMPREINTE SHA-256 vaut `codeHash` (le code en clair
 * n'est jamais envoyé à la fonction), en conversation PRIVÉE, envoyé par une personne.
 * nextOffset : confirme à Telegram (getUpdates offset) les mises à jour plus anciennes
 * que TELEGRAM_KEEP_UPDATES_SECONDS seulement — celles d'un autre adulte en train de
 * lier son compte restent dans la file.
 */
export async function findLinkUpdate(updates: unknown, codeHash: string, offset: number, nowSec: number): Promise<LinkSearch> {
  let next = offset;
  let chatId: string | null = null;
  let advancing = true;
  for (const u of Array.isArray(updates) ? updates as TgUpdate[] : []) {
    const id = typeof u?.update_id === "number" && Number.isSafeInteger(u.update_id) ? u.update_id : null;
    if (id === null) continue;
    const m = u.message;
    const date = typeof m?.date === "number" ? m.date : 0;
    if (advancing && date < nowSec - TELEGRAM_KEEP_UPDATES_SECONDS) next = Math.max(next, id + 1);
    else advancing = false;
    const text = typeof m?.text === "string" ? m.text.trim() : "";
    const match = /^\/start(?:@[A-Za-z0-9_]{1,64})?\s+([A-Za-z0-9_-]{1,64})$/.exec(text);
    if (!match || m?.chat?.type !== "private" || m.from?.is_bot === true) continue;
    const cid = m.chat.id;
    if (typeof cid !== "number" || !Number.isSafeInteger(cid)) continue;
    if (await sha256Hex(match[1]) === codeHash) chatId = String(cid);   // le plus récent l'emporte
  }
  return { chatId, nextOffset: next };
}

/** Réponse JSON qui ne peut JAMAIS contenir l'un des secrets (filet de sécurité). */
function jsonMasked(body: unknown, secrets: string[], status = 200): Response {
  let text = JSON.stringify(body);
  for (const s of secrets) if (s && text.includes(s)) text = text.split(s).join("[masqué]");
  return new Response(text, { status, headers: { "Content-Type": "application/json" } });
}

/** Route « telegram » (requête v2 déjà vérifiée : signature, fraîcheur). */
async function handleTelegram(r: SignedRequest, doFetch: Fetch, now: () => number): Promise<Response> {
  const rej = (error: string) => json({ outcome: "rejected", provider_status: null, route: "telegram", error });
  if (r.v !== 2 || r.route !== "telegram") return rej("unknown_route");
  const isMessage = ["sos", "update", "ended", "repress", "test"].includes(r.kind);
  if (!isMessage && r.kind !== "getme" && r.kind !== "link") return rej("invalid_payload");
  const creds = parseTelegramCredentials(r.cred ?? "", isMessage);
  if (!creds) return rej("invalid_credentials");
  const out = (res: SendResult, extra: Record<string, unknown> = {}) => jsonMasked({
    outcome: res.outcome, provider_status: res.status, route: "telegram",
    ...(res.ref ? { provider_ref: res.ref } : {}), ...(res.error ? { error: res.error } : {}),
    ...(res.retryAfter ? { retry_after: res.retryAfter } : {}), ...extra,
  }, [creds.token]);

  if (isMessage) {
    const p = parsePayload(r.payload, r.kind);
    if (!p) return rej("invalid_payload");
    // CONTENU MINIMAL : prénom, heure, lien — quelles que soient les variables reçues.
    return out(await telegramSend(creds, composeMinimal(p), doFetch));
  }

  let q: { v?: unknown; kind?: unknown; code_hash?: unknown; offset?: unknown };
  try { q = JSON.parse(r.payload) as typeof q; } catch { return rej("invalid_payload"); }
  if (!q || typeof q !== "object" || q.v !== 1 || q.kind !== r.kind) return rej("invalid_payload");

  if (r.kind === "getme") {
    const g = await telegramCall(creds.token, "getMe", {}, doFetch);
    if (!g) return out({ outcome: "retry", status: null, error: "network" });
    const res = telegramOutcome(g.status, g.reply);
    const bot = g.reply?.result as { id?: unknown; is_bot?: unknown; username?: unknown } | undefined;
    if (res.outcome !== "sent") return out(res);
    if (bot?.is_bot !== true || typeof bot.username !== "string" || !/^[A-Za-z0-9_]{5,32}$/.test(bot.username)
        || typeof bot.id !== "number" || !Number.isSafeInteger(bot.id)) {
      return out({ outcome: "retry", status: g.status, error: "telegram_unknown" });
    }
    return jsonMasked({ outcome: "bot", provider_status: g.status, route: "telegram", username: bot.username, bot_id: String(bot.id) }, [creds.token]);
  }

  // Liaison : getUpdates (jamais de webhook), puis message de confirmation.
  const codeHash = typeof q.code_hash === "string" && /^[0-9a-f]{64}$/.test(q.code_hash) ? q.code_hash : null;
  const offset = typeof q.offset === "number" && Number.isSafeInteger(q.offset) && q.offset >= 0 ? q.offset : null;
  if (!codeHash || offset === null) return rej("invalid_payload");
  const u = await telegramCall(creds.token, "getUpdates",
    { offset, limit: 100, timeout: 0, allowed_updates: ["message"] }, doFetch);
  if (!u) return out({ outcome: "retry", status: null, error: "network" });
  const ures = telegramOutcome(u.status, u.reply);
  if (ures.outcome !== "sent") return out(ures);
  const found = await findLinkUpdate(u.reply?.result, codeHash, offset, Math.floor(now() / 1000));
  if (!found.chatId) {
    return jsonMasked({ outcome: "not_found", provider_status: u.status, route: "telegram", next_offset: found.nextOffset }, [creds.token]);
  }
  const t = TEXT_CATALOG.fr.telegram;
  const confirm = await telegramSend({ token: creds.token, chat_id: found.chatId }, t.linked, doFetch);
  return jsonMasked({
    outcome: "linked", provider_status: u.status, route: "telegram", chat_id: found.chatId,
    next_offset: found.nextOffset, confirm: confirm.outcome === "sent" ? "sent" : "failed",
  }, [creds.token]);
}

export function providerFromEnv(env: Env, doFetch: Fetch): RelayProvider | null {
  if ((env.provider ?? "twilio") === "twilio") return twilioProvider(env, doFetch);
  return null;
}

// --- Encodages, signature -------------------------------------------------------------
const te = new TextEncoder();
function buf(bytes: Uint8Array): ArrayBuffer { const c = new Uint8Array(bytes.length); c.set(bytes); return c.buffer; }
function hexDecode(s: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/.test(s)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export interface SignedRequest {
  v: number; ts: number; id: string; channel: string; to: string; kind: string; payload: string; sig: string;
  /** v2 (LOT 26) : route choisie par la base pour ce numéro, et ses identifiants (JSON). */
  route?: string; cred?: string;
}

/** Chaîne signée — identique à celle construite par app.relay_post (0071 ; v2 : 0085). */
export function canonical(r: Omit<SignedRequest, "sig" | "v"> & { v?: number }): string {
  if (r.v === 2) return ["v2", String(r.ts), r.id, r.channel, r.to, r.kind, r.route ?? "", r.cred ?? "", r.payload].join("\n");
  return ["v1", String(r.ts), r.id, r.channel, r.to, r.kind, r.payload].join("\n");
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

// --- Composition des textes ----------------------------------------------------------------
function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(vars, k) ? vars[k] : m));
}
/** Une variable : une ligne, sans caractère de contrôle ni espaces répétés (règle WhatsApp). */
function clean(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max);
}

/**
 * Lien court. La base envoie la famille, l'enfant et le SOS en entier (150 caractères) ; le début de
 * l'identifiant du SOS suffit : l'application, une fois le parent connecté, retrouve le reste.
 */
export function shortLink(link: string): string {
  const m = /^(https?:\/\/[^\s?#]+)\?alert=sos&(?:[^\s#]*&)?sos=([0-9a-f]{8})-[0-9a-f-]{27}$/.exec(link);
  return m ? `${m[1]}?alert=sos&sos=${m[2]}` : link;
}

/** Coupe proprement un texte trop long : à un espace si possible, puis « … ». */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return (space >= Math.max(1, cut.length - 30) ? cut.slice(0, space) : cut).replace(/[\s,;:]+$/u, "") + "…";
}

export function emergencyNumber(configured: string | undefined): string {
  return configured !== undefined && /^[0-9+]{2,15}$/.test(configured) ? configured : DEFAULT_EMERGENCY_NUMBER;
}

export type Kind = "sos" | "update" | "ended" | "test" | "code" | "repress";
export interface Payload {
  v: 1; lang?: string; kind: Kind;
  child?: string; time?: string; ended_time?: string | null; link?: string;
  notes?: { q?: string; t?: string }[];
  photos?: number;
  code?: string;
  /** LOT 24 — relance : nombre d'appuis répétés, et après « Aide en route » ? */
  repress?: number;
  after_help?: boolean;
}

/** Variables reçues → message validé, ou null (requête mal formée : refus définitif). */
export function parsePayload(raw: string, kind: string): Payload | null {
  let p: Partial<Payload>;
  try { p = JSON.parse(raw) as Partial<Payload>; } catch { return null; }
  if (!p || typeof p !== "object" || p.v !== 1 || p.kind !== kind) return null;
  if (!["sos", "update", "ended", "test", "code", "repress"].includes(kind)) return null;
  if (kind === "code") return typeof p.code === "string" && /^[0-9]{6}$/.test(p.code) ? p as Payload : null;
  if (p.time !== undefined && (typeof p.time !== "string" || !/^[0-9]{2}:[0-9]{2}$/.test(p.time))) return null;
  if (p.link !== undefined && p.link !== "" && (typeof p.link !== "string" || !/^https?:\/\/[^\s]{1,500}$/.test(p.link))) return null;
  if (p.notes !== undefined && (!Array.isArray(p.notes) || p.notes.length > 3)) return null;
  if (p.repress !== undefined && (typeof p.repress !== "number" || !Number.isInteger(p.repress) || p.repress < 0 || p.repress > 100000)) return null;
  if (p.after_help !== undefined && typeof p.after_help !== "boolean") return null;
  return p as Payload;
}

/** `text` : message complet ; `head` et `link` : le même en deux parties (lien envoyé à part). */
export interface Composed { text: string; vars: string[]; head: string; link: string }

/** Texte du SMS et variables du modèle WhatsApp (titre, détail, lien). */
export function compose(p: Payload, emergency: string, maxChars: number = MAX_SMS_CHARS): Composed {
  const t = TEXT_CATALOG[(p.lang && p.lang in TEXT_CATALOG ? p.lang : "fr") as Lang];
  if (p.kind === "code") {
    const text = fill(t.code, { code: p.code! });
    return { text, vars: [p.code!], head: text, link: "" };
  }
  const name = clean(p.child, 40) || t.fallbackName;
  const time = clean(p.time, 5);
  const link = shortLink(clean(p.link, 500));
  const notes = (p.notes ?? [])
    .map((n) => (typeof n.q === "string" && n.q in t.quick ? t.quick[n.q as keyof typeof t.quick] : clean(n.t, 200)))
    .filter((s) => s.length > 0)
    .map((s) => `« ${s} »`)
    .join(t.noteSeparator);
  const vars = { name, time, notes, emergency, end: clean(p.ended_time ?? "", 5) };
  let title: string;
  let detail: string;
  switch (p.kind) {
    case "sos": title = fill(t.sosTitle, vars); detail = fill(t.sosDetail, vars); break;
    case "update": {
      title = fill(t.updateTitle, vars);
      const n = typeof p.photos === "number" && Number.isInteger(p.photos) && p.photos > 0 ? Math.min(p.photos, 3) : 0;
      const photos = n === 0 ? "" : n === 1 ? t.photosOne : fill(t.photosMany, { count: String(n) });
      detail = [notes ? fill(t.updateDetail, vars) : "", photos].filter(Boolean).join(" ");
      break;
    }
    case "repress": {
      const count = String(typeof p.repress === "number" && p.repress > 0 ? p.repress : 1);
      title = fill(p.after_help === true ? t.repressAfterHelpTitle : t.repressTitle, vars);
      detail = fill(t.repressDetail, { ...vars, count });
      break;
    }
    case "ended":
      title = fill(t.endedTitle, { ...vars, endAt: vars.end ? fill(t.endedAt, vars) : "" });
      detail = "";
      break;
    default: title = t.testTitle; detail = t.testDetail;
  }
  const body = [title, detail].filter(Boolean).join("\n");
  // Un SOS terminé n'appelle aucun geste : pas de lien. Sinon, le lien n'est jamais coupé : c'est le
  // message de l'enfant, au milieu, qui l'est.
  const open = link && p.kind !== "ended" ? fill(t.open, { link }) : "";
  const text = truncate([truncate(body, Math.max(80, maxChars - (open ? open.length + 1 : 0))), open].filter(Boolean).join("\n"), maxChars);
  return { text, vars: [title, detail || "-", link || "-"], head: truncate(body, maxChars), link: open ? link : "" };
}

// --- Traitement d'une requête ---------------------------------------------------------------
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

export async function handle(
  req: Request, env: Env, doFetch: Fetch = fetch, now: () => number = Date.now,
  provider: RelayProvider | null = providerFromEnv(env, doFetch),
): Promise<Response> {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!env.hmacSecret || env.hmacSecret.length < 32) return json({ error: "not_configured" }, 500);

  let raw: string;
  try { raw = await req.text(); } catch { return json({ error: "bad_request" }, 400); }
  if (te.encode(raw).length > MAX_BODY_BYTES) return json({ error: "too_large" }, 413);
  let b: Partial<SignedRequest>;
  try { b = JSON.parse(raw) as Partial<SignedRequest>; } catch { return json({ error: "bad_request" }, 400); }
  if (!b || typeof b !== "object" || (b.v !== 1 && b.v !== 2) || typeof b.ts !== "number" || !Number.isFinite(b.ts) ||
      !str(b.id, 64) || !str(b.channel, 16) || !str(b.to, 20) || !str(b.kind, 16) ||
      !str(b.payload, MAX_BODY_BYTES) || !str(b.sig, 64) ||
      (b.v === 2 && (!str(b.route, 16) || !str(b.cred, 512)))) {
    return json({ error: "bad_request" }, 400);
  }
  const r = b as SignedRequest;
  // 1) Signature AVANT tout autre traitement ; 2) fraîcheur (rejeu).
  if (!(await verifySignature(env.hmacSecret, canonical(r), r.sig))) return json({ error: "bad_signature" }, 401);
  if (Math.abs(Math.floor(now() / 1000) - r.ts) > MAX_SKEW_SECONDS) return json({ error: "stale_request" }, 401);

  if (r.channel === "status") {
    const sms = provider?.ready("sms") ?? false;
    const whatsapp = provider?.ready("whatsapp") ?? false;
    return json({
      outcome: "status", provider: provider?.name ?? null,
      sms, whatsapp,
      sms_code: provider?.readyForCode("sms") ?? false, whatsapp_code: provider?.readyForCode("whatsapp") ?? false,
      // LOT 26 : la route Free ne demande AUCUN secret serveur (identifiants du parent,
      // envoyés par la base avec chaque message) : toujours disponible ici.
      free: true, callmebot: true,
      // LOT 28 : route Telegram (jeton du bot de la famille envoyé par la base) : aucun secret ici.
      telegram: true,
      routes: {
        twilio: { sms, whatsapp }, free: { sms: true, whatsapp: false }, callmebot: { sms: false, whatsapp: true },
        telegram: { telegram: true },
      },
    });
  }
  if (r.channel === "telegram") return handleTelegram(r, doFetch, now);
  if (r.channel !== "sms" && r.channel !== "whatsapp") return json({ error: "bad_request" }, 400);
  const channel: Channel = r.channel;
  if (!/^\+[1-9][0-9]{7,14}$/.test(r.to)) return json({ outcome: "rejected", provider_status: null, error: "invalid_number" });
  const p = parsePayload(r.payload, r.kind);
  if (!p) return json({ outcome: "rejected", provider_status: null, error: "invalid_payload" });
  // Route choisie par la base (signée) : Free → identifiants du parent ; sinon défaut.
  let route = provider;
  let maxChars = MAX_SMS_CHARS;
  let minimal = false;
  let linkApart = false;
  if (r.v === 2) {
    if (r.route === "free") {
      if (channel !== "sms") return json({ outcome: "rejected", provider_status: null, error: "route_channel" });
      const creds = parseFreeCredentials(r.cred ?? "");
      if (!creds) return json({ outcome: "rejected", provider_status: null, error: "invalid_credentials" });
      route = freeMobileProvider(creds, doFetch);
      maxChars = FREE_MAX_SMS_CHARS;
      linkApart = true;
    } else if (r.route === "callmebot") {
      if (channel !== "whatsapp") return json({ outcome: "rejected", provider_status: null, error: "route_channel" });
      const creds = parseCallMeBotCredentials(r.cred ?? "");
      if (!creds) return json({ outcome: "rejected", provider_status: null, error: "invalid_credentials" });
      route = callMeBotProvider(creds, doFetch);
      minimal = true;
    } else {
      return json({ outcome: "rejected", provider_status: null, error: "unknown_route" });
    }
  }
  if (!route || !route.ready(channel)) return json({ outcome: "not_configured", provider_status: null });
  // Canal prêt pour les alertes mais sans modèle de code (WhatsApp) : refus de CE
  // message seulement — le canal reste « configuré » pour les SOS.
  if (p.kind === "code" && !route.readyForCode(channel)) {
    return json({ outcome: "rejected", provider_status: null, error: "code_not_configured" });
  }
  const c: Composed = minimal ? { text: composeMinimal(p), vars: [], head: "", link: "" }
    : compose(p, emergencyNumber(env.emergencyNumber), maxChars);
  const started = Date.now();
  const res = await route.send({
    channel, to: r.to, text: linkApart ? c.head : c.text, idempotencyKey: r.id,
    template: channel === "whatsapp" && !minimal ? { kind: p.kind === "code" ? "code" : "alert", vars: c.vars } : undefined,
  });
  // L'alerte est partie : l'issue ne dépend plus du lien (la reprendre l'enverrait deux fois). Lien
  // refusé (Free limite les envois rapprochés) : un seul autre essai, un instant plus tard.
  let link: Outcome | undefined;
  if (linkApart && c.link && res.outcome === "sent") {
    const sendLink = () => route!.send({ channel, to: r.to, text: c.link, idempotencyKey: `${r.id}-lien`, timeoutMs: FREE_LINK_TIMEOUT_MS });
    link = (await sendLink()).outcome;
    if (link === "retry" && Date.now() - started < 3000) {
      await new Promise((done) => setTimeout(done, FREE_LINK_RETRY_MS));
      link = (await sendLink()).outcome;
    }
  }
  return json({
    outcome: res.outcome, provider_status: res.status, ...(r.v === 2 ? { route: r.route } : {}),
    ...(res.ref ? { provider_ref: res.ref } : {}), ...(res.error ? { error: res.error } : {}),
    ...(link ? { link } : {}),
  });
}
