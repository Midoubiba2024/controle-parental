import type {
  DomainEvent, FilterCategory, FilterPolicy, FilterRule, FilterStatus, YoutubeMode, AgeProfile,
} from "./types";
import { serviceOfHost, type ServiceKind } from "./knownServices";

/* =============================================================================
   LOT 13b — Logique PURE du filtrage côté console : un seul import d'exécution,
   la liste des services connus (lib/knownServices.ts, données sans import).
   Testée par scripts/check-filter.mjs, lancé avant chaque build.
   LIGNE ROUGE : on ne manipule que des NOMS de sites et des heures. Les vues
   « moteurs de recherche » et « réseaux sociaux et vidéo » disent QUELLES adresses
   ont été contactées, jamais ce qui a été cherché ou regardé (l'appareil ne le sait pas).
   ============================================================================= */

/* --------------------------- Réglages par défaut ------------------------- */
// Ce que le téléphone applique TANT QUE le parent n'a rien enregistré. DOIT
// rester identique à FilterPolicyData.SAFE_DEFAULT (app enfant) et aux valeurs
// par défaut de la table filter_policy (migration 0015).
export const DEFAULT_POLICY: {
  enabled: boolean; age_preset: AgeProfile; blocked_categories: FilterCategory[];
  safe_search: boolean; youtube_restriction: YoutubeMode; whitelist_only: boolean;
  ask_to_browse: boolean; log_allowed: boolean; retention_days: number;
} = {
  enabled: true,
  age_preset: "young_child",
  blocked_categories: ["adult"],
  safe_search: true,
  youtube_restriction: "moderate",
  whitelist_only: false,
  ask_to_browse: false,
  log_allowed: false,
  retention_days: 30,
};

/* ------------------------ Étendue des listes de sites -------------------- */
/** En dessous, la liste est annoncée « courte » : quelques sites très connus. */
export const SHORT_LIST_MAX = 999;

export interface ListExtent { kind: "large" | "short"; count: number }

/**
 * Ce que la console dit d'une liste (lib/filterLists.ts) : « plus de 47 000 sites »
 * (arrondi vers le BAS, jamais plus que la réalité) ou « liste courte : 28 sites ».
 */
export function listExtent(size: number): ListExtent {
  if (size <= SHORT_LIST_MAX) return { kind: "short", count: size };
  const step = size >= 10_000 ? 1_000 : 100;
  return { kind: "large", count: Math.floor(size / step) * step };
}

/* --------------------------- Préréglages par âge (C5) --------------------- */
// Repères d'aide à la décision, ajustables. « adult » (C7) est dans TOUS les
// préréglages ; « weapons » et « hate » n'y sont pas (listes courtes) : le parent
// les coche s'il le souhaite. Les ajouter ferait passer pour « personnalisés » les
// réglages déjà enregistrés par les familles (matchingPreset compare tout).
// Libellés traduits : lib/filter.ts (FILTER_PRESETS).
export interface PresetSettings {
  blocked_categories: FilterCategory[];
  safe_search: boolean;
  youtube_restriction: YoutubeMode;
  whitelist_only: boolean;
  ask_to_browse: boolean;
}

export const FILTER_PRESET_SETTINGS: Readonly<Record<AgeProfile, PresetSettings>> = {
  // Jeune enfant → liste blanche stricte.
  young_child: {
    blocked_categories: ["adult", "violence", "gambling", "drugs", "dating", "piracy", "malware", "ads_trackers"],
    safe_search: true,
    youtube_restriction: "strict",
    whitelist_only: true,
    ask_to_browse: false,
  },
  // Préado : 'dating' et 'social' bloqués par défaut (paramètres protecteurs K5 ;
  // décision du propriétaire pour ~12 ans) + co-régulation (demandes d'accès).
  preteen: {
    blocked_categories: ["adult", "violence", "gambling", "drugs", "dating", "social", "piracy", "malware"],
    safe_search: true,
    youtube_restriction: "moderate",
    whitelist_only: false,
    ask_to_browse: true,
  },
  teen: {
    blocked_categories: ["adult", "gambling", "malware"],
    safe_search: false,
    youtube_restriction: "off",
    whitelist_only: false,
    ask_to_browse: true,
  },
};

/**
 * LOT 15 (revue W1) — Préréglage RÉELLEMENT en vigueur : celui dont les cinq
 * réglages (catégories, SafeSearch, YouTube, liste blanche, demandes d'accès)
 * correspondent tous à la politique. `age_preset` seul n'est qu'une indication :
 * la création d'un enfant l'écrit sans appliquer le préréglage (le téléphone ne
 * lit pas agePreset). Aucun préréglage ne correspond → null (« personnalisé »).
 * Le préréglage indiqué par age_preset est préféré s'il correspond.
 */
export function matchingPreset(p: {
  age_preset?: AgeProfile | null; blocked_categories: readonly string[]; safe_search: boolean;
  youtube_restriction: YoutubeMode; whitelist_only: boolean; ask_to_browse: boolean;
} | null | undefined): AgeProfile | null {
  if (!p) return null;
  const same = (s: PresetSettings) => {
    const a = new Set(p.blocked_categories);
    return a.size === s.blocked_categories.length && s.blocked_categories.every((c) => a.has(c))
      && p.safe_search === s.safe_search && p.youtube_restriction === s.youtube_restriction
      && p.whitelist_only === s.whitelist_only && p.ask_to_browse === s.ask_to_browse;
  };
  const keys = Object.keys(FILTER_PRESET_SETTINGS) as AgeProfile[];
  const order = p.age_preset ? [p.age_preset, ...keys.filter((k) => k !== p.age_preset)] : keys;
  return order.find((k) => FILTER_PRESET_SETTINGS[k] && same(FILTER_PRESET_SETTINGS[k])) ?? null;
}

/* --------------------------- Normalisation de domaine -------------------- */
export interface NormalizedDomain { domain: string; strippedWww: boolean }

/**
 * Nom de site nu à partir de ce que le parent a saisi ou collé : minuscules,
 * sans « https:// », identifiants, chemin, port ni « *. ». Un « www. » de tête
 * est retiré : la règle couvre alors TOUT le site (exemple.fr, m.exemple.fr…),
 * comme le fait l'app enfant. Null si ce n'est pas un nom de site.
 */
export function normalizeDomainInput(input: string): NormalizedDomain | null {
  let d = input.trim().toLowerCase();
  if (!d) return null;
  d = d.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");   // schéma
  d = d.replace(/[/?#].*$/, "");                  // chemin, requête, ancre
  d = d.replace(/^[^@]*@/, "");                   // identifiants
  d = d.replace(/:\d+$/, "");                     // port
  d = d.replace(/^\*\./, "");                     // *.exemple.com → exemple.com
  d = d.replace(/\.$/, "");                       // point final
  if (!/^[a-z0-9._-]+$/.test(d)) return null;
  if (d.length > 253 || !d.includes(".")) return null;
  if (d.split(".").some((l) => l.length === 0 || l.length > 63)) return null;
  const bare = d.startsWith("www.") ? d.slice(4) : d;
  if (bare !== d && bare.includes(".")) return { domain: bare, strippedWww: true };
  return { domain: d, strippedWww: false };
}

export function normalizeDomain(input: string): string | null {
  return normalizeDomainInput(input)?.domain ?? null;
}

/** Vrai si [host] est [domain] ou l'un de ses sous-domaines. */
export function coversHost(domain: string, host: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

const cleanHost = (host: string) => host.trim().toLowerCase().replace(/\.$/, "");

/**
 * Domaine d'une règle TEL QUE LE TÉLÉPHONE L'APPLIQUE (DomainRules.normalizeRule) :
 * une ancienne règle « www.exemple.fr » vaut pour tout exemple.fr.
 */
export function ruleDomain(domain: string): string {
  return normalizeDomain(domain) ?? cleanHost(domain);
}

/* --------------------------- Adresses protégées --------------------------- */
// MIROIR de DomainLists.INVIOLABLE et DomainLists.ESSENTIAL (app enfant) :
// check-filter.mjs relit le fichier Kotlin et échoue si les listes divergent.
//  * INVIOLABLES : toujours résolues, même contre la liste noire du parent
//    (connexion à Internet, heure, supervision) ;
//  * ESSENTIELLES : autorisées même en mode « seulement les sites autorisés »
//    (services Google du téléphone, boutique, notifications, secours en ligne),
//    MAIS la liste noire du parent passe avant : bloquer googleapis.com coupe les
//    notifications push, le Play Store et les services Google.
export const INVIOLABLE_DOMAINS: readonly string[] = [
  "connectivitycheck.gstatic.com", "connectivitycheck.android.com",
  "clients3.google.com", "clients4.google.com",
  "connectivitycheck.platform.hicloud.com", "connect.rom.miui.com",
  "time.android.com", "time.google.com", "pool.ntp.org",
  "supabase.co",
];

export const ESSENTIAL_DOMAINS: readonly string[] = [
  "android.com", "gstatic.com", "googleapis.com", "googleusercontent.com",
  "play.google.com", "android.clients.google.com",
  "mtalk.google.com", "mtalk4.google.com",
  "alt1-mtalk.google.com", "alt2-mtalk.google.com", "alt3-mtalk.google.com", "alt4-mtalk.google.com",
  "alt5-mtalk.google.com", "alt6-mtalk.google.com", "alt7-mtalk.google.com", "alt8-mtalk.google.com",
  "android.apis.google.com", "accounts.google.com", "dl.google.com", "gvt1.com", "gvt2.com",
  "clients1.google.com", "clients2.google.com", "clients5.google.com", "clients6.google.com",
  "gouv.fr", "service-public.fr", "sante.fr", "sos-medecins-france.fr",
  "supabase.com",
];

/** Sous-ensemble d'ESSENTIAL_DOMAINS : sites publics, de santé et d'urgence. */
export const PUBLIC_SERVICE_DOMAINS: readonly string[] = ["gouv.fr", "service-public.fr", "sante.fr", "sos-medecins-france.fr"];

export const PROTECTED_DOMAINS: readonly string[] = [...INVIOLABLE_DOMAINS, ...ESSENTIAL_DOMAINS];

// MIROIR de DomainLists.USER_CONTENT_HOSTING (vérifié par check-filter.mjs) :
// HÉBERGEMENT DE CONTENU PUBLIC sous un domaine essentiel (n'importe qui peut y
// publier). Le téléphone ne le traite PAS comme essentiel : c'est un site comme
// un autre, que l'enfant peut demander (firebasestorage.googleapis.com) et que
// le parent peut autoriser sans rien ouvrir d'autre.
export const USER_CONTENT_HOSTING: readonly string[] = [
  "storage.googleapis.com", "firebasestorage.googleapis.com",
  "commondatastorage.googleapis.com", "script.googleusercontent.com",
];

const touches = (domain: string, p: string) => coversHost(domain, p) || coversHost(p, domain);

/** Adresses essentielles touchées par une règle sur [d] (déjà normalisé). */
function essentialTouched(d: string): string[] {
  // Dans un hébergement de contenu public, le téléphone n'applique pas l'exception
  // « essentiels » : la règle ne touche une adresse essentielle que si elle en COUVRE une.
  const hosted = USER_CONTENT_HOSTING.some((u) => coversHost(u, d));
  return ESSENTIAL_DOMAINS.filter((p) => (hosted ? coversHost(d, p) : touches(d, p)));
}

/**
 * Vrai si une règle sur [domain] toucherait une adresse protégée : elle en
 * couvrirait une (google.com couvre play.google.com) ou elle est elle-même
 * dans un domaine protégé (fonts.googleapis.com, impots.gouv.fr). Faux pour un
 * hébergement de contenu public (firebasestorage.googleapis.com) : le téléphone
 * ne le protège pas, une règle sur lui ne touche que lui.
 */
export function touchesProtected(domain: string): boolean {
  const d = ruleDomain(domain);
  return INVIOLABLE_DOMAINS.some((p) => touches(d, p)) || essentialTouched(d).length > 0;
}

/** Vrai si le téléphone laisse TOUJOURS passer cet hôte (connexion, heure, notre serveur), même contre la liste noire. */
export function isInviolableHost(host: string): boolean {
  const h = cleanHost(host);
  return INVIOLABLE_DOMAINS.some((p) => coversHost(p, h));
}

/** Vrai si une ligne du journal ne concerne que des adresses inviolables que le téléphone laisse toujours passer. */
export function isAlwaysAllowedSite(site: string, hosts: readonly string[] = []): boolean {
  if (isInviolableHost(ruleDomain(site))) return true;
  return hosts.length > 0 && hosts.every((h) => isInviolableHost(h));
}

export interface ProtectedImpact {
  /** Adresses inviolables touchées : la règle n'aura AUCUN effet sur elles. */
  vital: string[];
  /** Adresses essentielles touchées : une règle « Bloquer » les couperait. */
  essential: string[];
  /** Services du téléphone touchés (notifications, Play Store, compte Google…). */
  phone: boolean;
  /** Sites publics, de santé ou d'urgence touchés. */
  publicServices: boolean;
}

/** Ce qu'une règle « Bloquer » sur [domain] toucherait parmi les adresses protégées. */
export function protectedImpact(domain: string): ProtectedImpact {
  const d = ruleDomain(domain);
  const vital = INVIOLABLE_DOMAINS.filter((p) => touches(d, p));
  const essential = essentialTouched(d);
  const pub = essential.filter((p) => PUBLIC_SERVICE_DOMAINS.includes(p));
  return { vital, essential, phone: essential.length > pub.length, publicServices: pub.length > 0 };
}

/* --------------------------- Domaine principal --------------------------- */
const SECOND_LEVEL = new Set(["co", "com", "net", "org", "gov", "gouv", "edu", "ac", "or", "ne", "go", "asso"]);

/**
 * ADRESSES ANNEXES rangées sous leur site : une règle du parent sur
 * « youtube.com » vaut aussi pour elles sur le téléphone (DomainLists.COMPANIONS,
 * DomainLists.SITE_ALIASES — synchronisation vérifiée par check-filter.mjs).
 */
export const SITE_ALIASES: Readonly<Record<string, string>> = {
  "googlevideo.com": "youtube.com",
  "ytimg.com": "youtube.com",
  "youtu.be": "youtube.com",
  "youtube-nocookie.com": "youtube.com",
  "youtubei.googleapis.com": "youtube.com",
  "youtube.googleapis.com": "youtube.com",
};

/** Adresses annexes d'un site (vide si aucune). */
export function companionsOf(site: string): string[] {
  return Object.keys(SITE_ALIASES).filter((k) => SITE_ALIASES[k] === site);
}

/** Domaine principal SANS les adresses annexes (même approximation que SiteName côté enfant). */
function baseSiteOf(host: string): string {
  const labels = cleanHost(host).split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const tld = labels[labels.length - 1];
  const sld = labels[labels.length - 2];
  const keep = tld.length === 2 && SECOND_LEVEL.has(sld) ? 3 : 2;
  return labels.slice(-keep).join(".");
}

/**
 * « Domaine principal » d'un nom d'hôte : video.cdn.exemple.fr → exemple.fr ;
 * les adresses annexes de YouTube (googlevideo.com, ytimg.com,
 * youtubei.googleapis.com…) → youtube.com. Les suffixes à deux niveaux courants
 * (co.uk, com.br, gouv.fr…) sont reconnus, pas la liste officielle.
 */
export function siteOf(host: string): string {
  const h = cleanHost(host);
  const alias = Object.keys(SITE_ALIASES).find((k) => coversHost(k, h));
  return alias ? SITE_ALIASES[alias] : baseSiteOf(h);
}

/* --------------------------- Règles du parent ------------------------------ */
type RuleLike = Pick<FilterRule, "domain" | "action">;

/** Vrai si une règle sur [rule] s'applique à [host] sur le téléphone (www. retiré, adresses annexes comprises). */
export function ruleCoversHost(rule: string, host: string): boolean {
  const d = ruleDomain(rule);
  const h = cleanHost(host);
  return [d, ...companionsOf(d)].some((x) => coversHost(x, h));
}

/** Règles [action] qui s'appliquent au site entier [site]. */
export function rulesCovering<R extends RuleLike>(site: string, rules: readonly R[], action: R["action"]): R[] {
  return rules.filter((r) => r.action === action && ruleCoversHost(r.domain, site));
}

/**
 * Règles « Bloquer » qui bloquent ENCORE [site] (ou l'un des hôtes vus pour lui),
 * même sous une autre forme : sous-domaine, ancien « www. », adresse annexe de
 * youtube.com. Sur le téléphone, la liste noire passe AVANT la liste blanche :
 * tant qu'elles existent, « Autoriser » ce site reste sans effet.
 */
export function blockingRulesFor<R extends RuleLike>(site: string, hosts: readonly string[], rules: readonly R[]): R[] {
  const s = ruleDomain(site);
  const youtube = siteOf(s) === "youtube.com";
  // youtube.com et ses adresses annexes forment un tout : un blocage de
  // googlevideo.com empêche les vidéos même si youtube.com est autorisé.
  const targets = [s, ...hosts.map(cleanHost), ...(youtube ? ["youtube.com", ...companionsOf("youtube.com")] : [])];
  return rules.filter((r) => r.action === "block"
    && (targets.some((h) => ruleCoversHost(r.domain, h)) || (youtube && ruleDomain(r.domain) === "youtube.com")));
}

/**
 * Règles « Autoriser » qui couvrent [site], l'un des hôtes vus pour lui, un
 * sous-domaine, un ancien « www. » ou une adresse annexe de youtube.com.
 * Sans les traiter, un blocage de [site] laisserait des règles contradictoires
 * dans la liste blanche.
 */
export function allowingRulesFor<R extends RuleLike>(site: string, hosts: readonly string[], rules: readonly R[]): R[] {
  const s = ruleDomain(site);
  const youtube = siteOf(s) === "youtube.com";
  const targets = [s, ...hosts.map(cleanHost), ...(youtube ? ["youtube.com", ...companionsOf("youtube.com")] : [])];
  return rules.filter((r) => {
    if (r.action !== "allow") return false;
    const rd = ruleDomain(r.domain);
    return targets.some((h) => ruleCoversHost(r.domain, h))
      || coversHost(s, rd)
      || (youtube && (rd === "youtube.com" || siteOf(rd) === "youtube.com"));
  });
}

/**
 * « Bloquer » [site] : règles « Autoriser » situées SUR ce site ou EN DESSOUS qui
 * contrediraient le blocage sans être remplacées par l'upsert sur le nom normalisé
 * (ancien « www. », sous-domaine, adresse annexe de youtube.com quand on bloque
 * youtube.com). Une autorisation sur un domaine PLUS LARGE (ex. exemple.fr quand on
 * bloque chat.exemple.fr) reste valide et n'est pas un conflit : la liste noire passe
 * avant la liste blanche sur le téléphone.
 */
export function rulesAllowingBlock<R extends RuleLike>(site: string, rules: readonly R[]): R[] {
  const s = ruleDomain(site);
  const ytCompanions = s === "youtube.com" ? companionsOf("youtube.com") : [];
  return rules.filter((r) => {
    if (r.action !== "allow" || r.domain === s) return false;
    const rd = ruleDomain(r.domain);
    return coversHost(s, rd) || ytCompanions.some((c) => coversHost(c, rd));
  });
}

/**
 * « Autoriser » [site] saisi à la main dans les listes : règles « Bloquer » qui
 * le bloqueraient ENCORE, en tout ou partie — celles de blockingRulesFor, plus
 * les règles PLUS PRÉCISES (m.exemple.fr pour exemple.fr), même jamais vues dans
 * le journal. La règle portant exactement sur [site] n'en est pas : l'enregistrement
 * la remplace (même ligne).
 */
export function rulesBlockingAllow<R extends RuleLike>(site: string, rules: readonly R[]): R[] {
  const s = ruleDomain(site);
  const inner = rules.filter((r) => r.action === "block").map((r) => ruleDomain(r.domain)).filter((d) => coversHost(s, d));
  return blockingRulesFor(s, [s, ...inner], rules).filter((r) => r.domain !== s);
}

/** Ce que « Autoriser » ferait pour une demande d'accès (C6). */
export type BrowseApproval<R> =
  | { kind: "invalid" }                                   // pas un nom de site : rien à autoriser
  | { kind: "protected"; domain: string }                 // adresse protégée : jamais en un clic
  | { kind: "conflict"; domain: string; blockers: R[] }   // règles « Bloquer » à retirer, après confirmation
  | { kind: "ok"; domain: string };

/**
 * Demande d'accès sur [raw] (payload.domain) : nom de site normalisé ; JAMAIS
 * d'autorisation en un clic d'une adresse protégée (elle pourrait ouvrir bien plus
 * que le site demandé) ; conflit si une règle « Bloquer » le couvre encore.
 */
export function browseApproval<R extends RuleLike>(raw: unknown, rules: readonly R[]): BrowseApproval<R> {
  const domain = typeof raw === "string" ? normalizeDomain(raw) : null;
  if (!domain) return { kind: "invalid" };
  if (touchesProtected(domain)) return { kind: "protected", domain };
  const blockers = blockingRulesFor(domain, [domain], rules);
  return blockers.length ? { kind: "conflict", domain, blockers } : { kind: "ok", domain };
}

/* --------------------------- Services reconnus --------------------------- */
export interface KnownService { key: string; label: string }

const GOOGLE_SEARCH = /^(www\.)?google\.(com|[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/;
const SEARCH_ENGINES: { key: string; label: string; test: (host: string, site: string) => boolean }[] = [
  { key: "google", label: "Google", test: (h) => GOOGLE_SEARCH.test(h) },
  { key: "bing", label: "Bing", test: (h) => h === "bing.com" || h === "www.bing.com" || h === "edgeservices.bing.com" },
  { key: "duckduckgo", label: "DuckDuckGo", test: (_h, s) => s === "duckduckgo.com" },
  { key: "qwant", label: "Qwant", test: (_h, s) => s === "qwant.com" },
  { key: "ecosia", label: "Ecosia", test: (_h, s) => s === "ecosia.org" },
  { key: "brave", label: "Brave Search", test: (h) => h === "search.brave.com" },
  { key: "yahoo", label: "Yahoo", test: (h) => /(^|\.)search\.yahoo\.com$/.test(h) },
  { key: "startpage", label: "Startpage", test: (_h, s) => s === "startpage.com" },
  { key: "yandex", label: "Yandex", test: (_h, s) => /^yandex\.[a-z.]+$/.test(s) },
  { key: "lilo", label: "Lilo", test: (_h, s) => s === "lilo.org" },
  { key: "baidu", label: "Baidu", test: (_h, s) => s === "baidu.com" },
];

export function searchEngineOf(host: string): KnownService | null {
  const h = host.toLowerCase();
  const s = baseSiteOf(h);
  const hit = SEARCH_ENGINES.find((e) => e.test(h, s));
  return hit ? { key: hit.key, label: hit.label } : null;
}

/** Service de vidéo (liste unique : lib/knownServices.ts) auquel appartient [host] ; null sinon. */
export function videoServiceOf(host: string): KnownService | null {
  const hit = serviceOfHost(host);
  return hit && hit.kinds.includes("video") ? { key: hit.key, label: hit.label } : null;
}

/* --------------------------- Motif d'une ligne du journal ----------------- */
// Avant : toute ligne sans catégorie (y compris « autorisé » et « recherche
// sécurisée ») portait l'étiquette « Liste noire ».
export type EventReason =
  | { kind: "allowed" }
  | { kind: "safeSearch" }
  | { kind: "youtubeRestricted" }
  | { kind: "category"; category: FilterCategory }
  | { kind: "blacklist" }
  | { kind: "notWhitelisted" }
  | { kind: "parentRule" };

export interface ReasonContext {
  rules: RuleLike[];
  whitelistOnly: boolean;
}

export function eventReason(ev: Pick<DomainEvent, "domain" | "category" | "action">, ctx: ReasonContext): EventReason {
  if (ev.action === "allowed") return { kind: "allowed" };
  if (ev.action === "rewritten") {
    return videoServiceOf(ev.domain)?.key === "youtube" ? { kind: "youtubeRestricted" } : { kind: "safeSearch" };
  }
  if (ev.category) return { kind: "category", category: ev.category };
  // Blocage sans catégorie : le téléphone ne dit pas lequel des deux réglages a
  // joué ; on le déduit des règles ACTUELLES, appliquées comme sur le téléphone
  // (« www. » retiré, adresses annexes) — approximation assumée et affichée telle quelle.
  if (ctx.rules.some((r) => r.action === "block" && ruleCoversHost(r.domain, ev.domain))) return { kind: "blacklist" };
  if (ctx.whitelistOnly) return { kind: "notWhitelisted" };
  return { kind: "parentRule" };
}

export function reasonKey(r: EventReason): string {
  return r.kind === "category" ? `category:${r.category}` : r.kind;
}

/* --------------------------- Regroupement par jour et par site ------------ */
export type JournalFilter = "all" | "blocked" | "allowed";

type Passage = Pick<DomainEvent, "action" | "occurred_at">;

export interface JournalResult {
  lastAt: string;
  lastAction: Passage["action"];
  lastBlockedAt: string | null;
  lastAllowedAt: string | null; // y compris les passages sécurisés
}

function firstResult(ev: Passage): JournalResult {
  return { lastAt: ev.occurred_at, lastAction: ev.action, lastBlockedAt: null, lastAllowedAt: null };
}

// À instant égal, « Bloqué » l'emporte, puis le passage sécurisé, quel que soit l'ordre des lignes.
const priority = { blocked: 2, rewritten: 1, allowed: 0 };
function recordResult(result: JournalResult, ev: Passage) {
  const at = Date.parse(ev.occurred_at);
  const last = Date.parse(result.lastAt);
  if (at > last || (at === last && priority[ev.action] > priority[result.lastAction])) {
    result.lastAt = ev.occurred_at;
    result.lastAction = ev.action;
  }
  const key = ev.action === "blocked" ? "lastBlockedAt" : "lastAllowedAt";
  if (!result[key] || at > Date.parse(result[key])) result[key] = ev.occurred_at;
}

function newestFirst(a: JournalResult, b: JournalResult) {
  return Date.parse(b.lastAt) - Date.parse(a.lastAt);
}

export interface SiteGroup extends JournalResult {
  site: string;
  hosts: string[];            // adresses distinctes vues pour ce site, ce jour-là
  count: number;
  blocked: number;
  allowed: number;            // autorisé + réécrit (l'adresse a été jointe)
  reasons: EventReason[];     // motifs distincts
  ids: string[];              // LOT 25 : événements (chargés) du groupe, pour l'effacement
}
export interface DayGroup { day: string; sites: SiteGroup[]; count: number }

function localDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Regroupe le journal par JOUR (fuseau du navigateur du parent) puis par SITE
 * (domaine principal, adresses annexes de YouTube comprises), après recherche
 * et filtre. Jours et sites du plus récent au plus ancien.
 */
export function groupJournal(
  events: (Pick<DomainEvent, "domain" | "category" | "action" | "occurred_at"> & { id?: string })[],
  opts: { query?: string; filter?: JournalFilter } & ReasonContext,
): DayGroup[] {
  const query = (opts.query ?? "").trim().toLowerCase();
  const filter = opts.filter ?? "all";
  const days = new Map<string, Map<string, SiteGroup & { _hosts: Set<string>; _reasons: Map<string, EventReason> }>>();

  for (const ev of events) {
    const blocked = ev.action === "blocked";
    if (filter === "blocked" && !blocked) continue;
    if (filter === "allowed" && blocked) continue;
    const host = ev.domain.toLowerCase();
    if (query && !host.includes(query)) continue;

    const day = localDay(ev.occurred_at);
    const site = siteOf(host);
    let sites = days.get(day);
    if (!sites) { sites = new Map(); days.set(day, sites); }
    let g = sites.get(site);
    if (!g) {
      g = { site, hosts: [], count: 0, blocked: 0, allowed: 0, ...firstResult(ev), reasons: [], ids: [], _hosts: new Set(), _reasons: new Map() };
      sites.set(site, g);
    }
    g.count++;
    if (blocked) g.blocked++; else g.allowed++;
    if (ev.id) g.ids.push(ev.id);
    recordResult(g, ev);
    g._hosts.add(host);
    const reason = eventReason(ev, opts);
    g._reasons.set(reasonKey(reason), reason);
  }

  return [...days.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([day, sites]) => {
      const list = [...sites.values()]
        .map(({ _hosts, _reasons, ...g }) => ({ ...g, hosts: [..._hosts].sort(), reasons: [..._reasons.values()] }))
        .sort(newestFirst);
      return { day, sites: list, count: list.reduce((n, s) => n + s.count, 0) };
    });
}

/* --------------------------- Vues du journal ------------------------------ */
export type JournalView = "sites" | "search" | "socialVideo";

/**
 * Recherche et filtre à appliquer CÔTÉ SERVEUR pour la vue [view]. Seule la vue
 * « Sites » les utilise : « Moteurs de recherche » et « Réseaux sociaux et vidéo »
 * se calculent sur le journal NON filtré (sinon elles cacheraient ou
 * sous-compteraient des services).
 */
export function journalQueryFor(view: JournalView, query: string, filter: JournalFilter): { query: string; filter: JournalFilter } {
  return view === "sites" ? { query: query.trim(), filter } : { query: "", filter: "all" };
}

/* --------------------------- Pagination du journal ------------------------ */
// PostgREST plafonne une réponse (max-rows, 1 000 sur Supabase) : le journal se
// lit par pages, avec un CURSEUR (occurred_at, id) décroissant — jamais par
// range(0, n), qui s'arrêtait en silence au plafond.
export const JOURNAL_PAGE_SIZE = 500;

/** Échappe les caractères spéciaux d'ILIKE (« % », « _ » et « \ », caractère d'échappement). */
export function escapeIlike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Motif ILIKE « contient » pour la recherche de site, côté serveur ; null si rien à chercher. */
export function domainSearchPattern(query: string): string | null {
  const q = query.trim().toLowerCase();
  return q ? `%${escapeIlike(q)}%` : null;
}

/** Valeur entre guillemets pour un filtre PostgREST `or=(…)` (« , . : ( ) » y sont réservés). */
export function pgrstQuote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * Filtre `.or(…)` des lignes STRICTEMENT plus anciennes que [last] dans l'ordre
 * (occurred_at desc, id desc). La date est reprise TELLE QUE LE SERVEUR L'A
 * RENDUE (microsecondes comprises) : la reformater ferait sauter ou répéter des lignes.
 */
export function journalCursorFilter(last: Pick<DomainEvent, "occurred_at" | "id">): string {
  const at = pgrstQuote(last.occurred_at);
  return `occurred_at.lt.${at},and(occurred_at.eq.${at},id.lt.${pgrstQuote(last.id)})`;
}

/** Ajoute une page au journal déjà chargé, sans doublon (par id), dans l'ordre. */
export function mergeJournalPages<T extends { id: string }>(existing: readonly T[], page: readonly T[]): T[] {
  const seen = new Set(existing.map((e) => e.id));
  const out = existing.slice();
  for (const row of page) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
  }
  return out;
}

/** Une page pleine laisse supposer des lignes plus anciennes. */
export function journalHasMore(page: readonly unknown[], size = JOURNAL_PAGE_SIZE): boolean {
  return page.length >= size;
}

/** Période RÉELLEMENT couverte par les lignes chargées (null si aucune). */
export function loadedPeriod(events: readonly Pick<DomainEvent, "occurred_at">[]): { from: string; to: string } | null {
  let from: string | null = null;
  let to: string | null = null;
  for (const e of events) {
    const t = Date.parse(e.occurred_at);
    if (Number.isNaN(t)) continue;
    if (from === null || t < Date.parse(from)) from = e.occurred_at;
    if (to === null || t > Date.parse(to)) to = e.occurred_at;
  }
  return from && to ? { from, to } : null;
}

/* --------------------------- Vue « moteurs de recherche » ----------------- */
export interface ServiceUsage extends JournalResult {
  key: string;
  label: string;
  days: number;       // nombre de jours distincts où le service apparaît
  blocked: boolean;   // au moins une tentative bloquée
  opened: boolean;    // au moins une adresse jointe (autorisée ou réécrite)
  safe: boolean;      // au moins un passage par la version sécurisée / restreinte
}

function usage(
  events: Pick<DomainEvent, "domain" | "action" | "occurred_at">[],
  classify: (host: string) => KnownService | null,
): ServiceUsage[] {
  const acc = new Map<string, ServiceUsage & { _days: Set<string> }>();
  for (const ev of events) {
    const svc = classify(ev.domain);
    if (!svc) continue;
    let u = acc.get(svc.key);
    if (!u) {
      u = { ...svc, days: 0, ...firstResult(ev), blocked: false, opened: false, safe: false, _days: new Set() };
      acc.set(svc.key, u);
    }
    u._days.add(localDay(ev.occurred_at));
    recordResult(u, ev);
    if (ev.action === "blocked") u.blocked = true; else u.opened = true;
    if (ev.action === "rewritten") u.safe = true;
  }
  return [...acc.values()]
    .map(({ _days, ...u }) => ({ ...u, days: _days.size }))
    .sort(newestFirst);
}

/** Moteurs de recherche dont une adresse a été contactée. JAMAIS les mots recherchés. */
export function searchEnginesUsed(events: Pick<DomainEvent, "domain" | "action" | "occurred_at">[]): ServiceUsage[] {
  return usage(events, searchEngineOf);
}

/* --------------------------- Vue « réseaux sociaux et vidéo » -------------- */
/** Ce que le journal a relevé pour un service, un jour donné (fuseau du navigateur du parent). */
export interface ServiceDay {
  day: string;        // YYYY-MM-DD
  hosts: string[];    // adresses distinctes relevées ce jour-là, triées
  blocked: number;    // lignes « bloqué » — pas des visites (une ligne par adresse et par 10 minutes au plus)
  opened: number;     // lignes « contacté » : adresse jointe, mode restreint compris
  lastAt: string;
}

export interface SocialVideoUsage extends ServiceUsage {
  /** Type du service ; le premier est celui qu'on affiche. */
  kinds: ServiceKind[];
  /** Détail par jour, du plus récent au plus ancien. */
  byDay: ServiceDay[];
}

/**
 * Services de réseaux sociaux et de vidéo (lib/knownServices.ts) dont une adresse a
 * été contactée ou bloquée, avec le détail par jour. JAMAIS les pages ouvertes ni
 * les vidéos regardées : le journal ne contient que des noms de sites et des heures.
 * Du service relevé le plus récemment au plus ancien.
 */
export function socialVideoUsed(events: Pick<DomainEvent, "domain" | "action" | "occurred_at">[]): SocialVideoUsage[] {
  const acc = new Map<string, SocialVideoUsage & { _days: Map<string, ServiceDay & { _hosts: Set<string> }> }>();
  for (const ev of events) {
    const svc = serviceOfHost(ev.domain);
    if (!svc) continue;
    let u = acc.get(svc.key);
    if (!u) {
      u = { key: svc.key, label: svc.label, kinds: [...svc.kinds], days: 0, ...firstResult(ev),
        blocked: false, opened: false, safe: false, byDay: [], _days: new Map() };
      acc.set(svc.key, u);
    }
    const blocked = ev.action === "blocked";
    recordResult(u, ev);
    if (blocked) u.blocked = true; else u.opened = true;
    if (ev.action === "rewritten") u.safe = true;

    const day = localDay(ev.occurred_at);
    let d = u._days.get(day);
    if (!d) {
      d = { day, hosts: [], blocked: 0, opened: 0, lastAt: ev.occurred_at, _hosts: new Set() };
      u._days.set(day, d);
    }
    if (blocked) d.blocked++; else d.opened++;
    if (Date.parse(ev.occurred_at) > Date.parse(d.lastAt)) d.lastAt = ev.occurred_at;
    d._hosts.add(cleanHost(ev.domain));
  }
  return [...acc.values()]
    .map(({ _days, ...u }) => ({
      ...u,
      days: _days.size,
      byDay: [..._days.values()]
        .map(({ _hosts, ...d }) => ({ ...d, hosts: [..._hosts].sort() }))
        .sort((a, b) => (a.day < b.day ? 1 : -1)),
    }))
    .sort(newestFirst);
}

/* --------------------------- État de la protection ------------------------ */
// Le téléphone donne de ses nouvelles environ toutes les 2 minutes quand il est
// réveillé ; en veille (Doze), il peut se taire bien plus longtemps.
//  * au-delà de QUIET_MS : « actif — dernier signal il y a X, peut-être en veille » ;
//  * au-delà de STALE_MS : « état incertain » (on ne sait plus).
export const QUIET_MS = 5 * 60_000;
export const STALE_MS = 45 * 60_000;

export type DeviceFilterState =
  | "paused"     // le parent a désactivé le filtrage
  | "off"        // tunnel coupé
  | "suspended"  // suspendu par le téléphone : DNS privé strict réglé
  | "unstableLoop"
  | "suspendedUpstream" // LOT 23 : suspendu par le téléphone, plus aucun service DNS ne répond (reprise automatique)
  | "otherVpn"   // un autre VPN occupe la place
  | "bypassed"   // tunnel actif mais contourné (DNS privé avec « Bloquer les connexions sans VPN »)
  | "stale"      // plus de nouvelles depuis STALE_MS
  | "quiet"      // actif, sans nouvelles depuis QUIET_MS (veille ?)
  | "active";

export function deviceFilterState(
  s: Pick<FilterStatus, "vpn_active" | "bypass_reason" | "updated_at">, nowMs: number, policyEnabled = true,
): DeviceFilterState {
  // Filtrage désactivé par le parent : le téléphone laisse tout passer, même tunnel actif.
  if (!policyEnabled) return "paused";
  const silent = nowMs - Date.parse(s.updated_at);
  if (!Number.isFinite(silent) || silent > STALE_MS) return "stale";
  if (!s.vpn_active) {
    if (s.bypass_reason === "unstable_loop") return "unstableLoop";
    if (s.bypass_reason === "private_dns") return "suspended";
    if (s.bypass_reason === "other_vpn") return "otherVpn";
    if (s.bypass_reason === "upstream_unreachable") return "suspendedUpstream";
    return "off";
  }
  if (s.bypass_reason) return "bypassed";
  return silent > QUIET_MS ? "quiet" : "active";
}

/** États où « Demander la réactivation » a un sens (pas en pause, pas suspendu pour le DNS privé). */
export function canAskReactivation(state: DeviceFilterState): boolean {
  return state === "off" || state === "otherVpn";
}

export type OffDetail =
  | { kind: "never" }                       // jamais activé sur ce téléphone
  | { kind: "cut"; at: string }             // coupé à cette heure
  | { kind: "lastActive"; at: string };     // coupé, dernier signal « actif » à cette heure

/** Détail d'un filtrage coupé. « Jamais activé » SEULEMENT si aucun signal actif ni coupure connus. */
export function offDetail(s: Pick<FilterStatus, "last_active_at" | "last_revoked_at">): OffDetail {
  const active = s.last_active_at ? Date.parse(s.last_active_at) : NaN;
  const revoked = s.last_revoked_at ? Date.parse(s.last_revoked_at) : NaN;
  if (s.last_revoked_at && !(active > revoked)) return { kind: "cut", at: s.last_revoked_at };
  if (s.last_active_at) return { kind: "lastActive", at: s.last_active_at };
  return { kind: "never" };
}

export type ReactivationState = "none" | "sent" | "shown" | "blocked";

/**
 * Où en est la « demande de réactivation » envoyée au téléphone. « Affichée »
 * seulement si le serveur a horodaté l'affichage APRÈS la demande (aucune
 * tolérance : un accusé antérieur est celui d'une ancienne demande).
 * « blocked » : les alertes du filtrage ne peuvent pas s'afficher sur le téléphone
 * (notifications de l'appli, ou seulement le canal « Filtrage désactivé », coupées).
 */
export function reactivationState(
  s: Pick<FilterStatus, "vpn_active" | "reactivation_requested_at" | "reactivation_notified_at" | "notifications_blocked">,
): ReactivationState {
  if (s.vpn_active || !s.reactivation_requested_at) return "none";
  const requested = Date.parse(s.reactivation_requested_at);
  const notified = s.reactivation_notified_at ? Date.parse(s.reactivation_notified_at) : NaN;
  if (notified >= requested) return "shown";
  return s.notifications_blocked === true ? "blocked" : "sent";
}

/** Appareil joint à une ligne filter_status (select devices!inner(…)). */
export interface FilterDeviceRef { label: string | null; model: string | null; revoked_at: string | null }

/**
 * Appareils à montrer dans « État de la protection » : seulement ceux qui ne
 * sont PAS retirés, avec leur nom (libellé, sinon modèle ; null → « Appareil »).
 */
export function activeFilterDevices<S extends { devices?: FilterDeviceRef | FilterDeviceRef[] | null }>(
  rows: readonly S[],
): { status: S; name: string | null }[] {
  const out: { status: S; name: string | null }[] = [];
  for (const row of rows) {
    const d = Array.isArray(row.devices) ? row.devices[0] : row.devices;
    if (!d || d.revoked_at) continue;
    out.push({ status: row, name: d.label?.trim() || d.model?.trim() || null });
  }
  return out;
}

/* --------------------------- Réglages ------------------------------------- */
/** Durée de conservation réellement enregistrée : bornée à 1–365 jours ; saisie illisible → valeur actuelle. */
export function clampRetention(raw: string, current: number): number {
  const n = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(n)) return current;
  return Math.min(365, Math.max(1, n));
}

/** Réglages effectivement appliqués : ceux du parent, sinon les réglages par défaut. */
export function effectivePolicy(policy: FilterPolicy | null): typeof DEFAULT_POLICY {
  if (!policy) return DEFAULT_POLICY;
  return {
    enabled: policy.enabled, age_preset: policy.age_preset, blocked_categories: policy.blocked_categories,
    safe_search: policy.safe_search, youtube_restriction: policy.youtube_restriction,
    whitelist_only: policy.whitelist_only, ask_to_browse: policy.ask_to_browse,
    log_allowed: policy.log_allowed, retention_days: policy.retention_days,
  };
}
