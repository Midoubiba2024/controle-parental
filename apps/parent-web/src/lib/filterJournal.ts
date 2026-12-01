import type {
  DomainEvent, FilterCategory, FilterPolicy, FilterRule, FilterStatus, YoutubeMode, AgeProfile,
} from "./types";

/* =============================================================================
   LOT 13b — Logique PURE du filtrage côté console (aucun import d'exécution :
   testée par scripts/check-filter.mjs, lancé avant chaque build).
   LIGNE ROUGE : on ne manipule que des NOMS de sites et des heures. Les vues
   « moteurs de recherche » et « vidéo » disent QUEL service a été utilisé,
   jamais ce qui y a été cherché ou regardé (l'appareil ne le sait pas).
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

// Catégories SANS liste de sites dans l'app enfant : les cocher ne bloque rien
// pour l'instant. Miroir de DomainLists (test Android categoriesWithoutAListBlockNothing).
export const CATEGORIES_WITHOUT_LIST: readonly FilterCategory[] = ["weapons", "hate"];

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

/* --------------------------- Domaine principal --------------------------- */
const SECOND_LEVEL = new Set(["co", "com", "net", "org", "gov", "gouv", "edu", "ac", "or", "ne", "go", "asso"]);

/**
 * « Domaine principal » d'un nom d'hôte : video.cdn.exemple.fr → exemple.fr.
 * Même approximation que l'app enfant (SiteName) : les suffixes à deux niveaux
 * courants (co.uk, com.br, gouv.fr…) sont reconnus, pas la liste officielle.
 */
export function siteOf(host: string): string {
  const labels = host.trim().toLowerCase().replace(/\.$/, "").split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const tld = labels[labels.length - 1];
  const sld = labels[labels.length - 2];
  const keep = tld.length === 2 && SECOND_LEVEL.has(sld) ? 3 : 2;
  return labels.slice(-keep).join(".");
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

const VIDEO_SERVICES: { key: string; label: string; sites: string[]; hosts?: string[] }[] = [
  { key: "youtube", label: "YouTube", sites: ["youtube.com", "youtu.be", "googlevideo.com", "youtube-nocookie.com"],
    hosts: ["youtubei.googleapis.com", "youtube.googleapis.com"] },
  { key: "tiktok", label: "TikTok", sites: ["tiktok.com", "tiktokcdn.com", "tiktokv.com"] },
  { key: "twitch", label: "Twitch", sites: ["twitch.tv", "ttvnw.net"] },
  { key: "netflix", label: "Netflix", sites: ["netflix.com", "nflxvideo.net"] },
  { key: "disney", label: "Disney+", sites: ["disneyplus.com"] },
  { key: "primevideo", label: "Prime Video", sites: ["primevideo.com"] },
  { key: "dailymotion", label: "Dailymotion", sites: ["dailymotion.com"] },
  { key: "vimeo", label: "Vimeo", sites: ["vimeo.com"] },
  { key: "francetv", label: "france.tv", sites: ["france.tv"] },
  { key: "arte", label: "Arte", sites: ["arte.tv"] },
  { key: "tf1", label: "TF1+", sites: ["tf1.fr"] },
  { key: "m6", label: "M6+", sites: ["6play.fr", "m6.fr"] },
  { key: "canal", label: "Canal+", sites: ["canalplus.com", "mycanal.fr"] },
  { key: "molotov", label: "Molotov", sites: ["molotov.tv"] },
];

export function searchEngineOf(host: string): KnownService | null {
  const h = host.toLowerCase();
  const s = siteOf(h);
  const hit = SEARCH_ENGINES.find((e) => e.test(h, s));
  return hit ? { key: hit.key, label: hit.label } : null;
}

export function videoServiceOf(host: string): KnownService | null {
  const h = host.toLowerCase();
  const s = siteOf(h);
  const hit = VIDEO_SERVICES.find((v) => v.sites.includes(s) || (v.hosts ?? []).includes(h));
  return hit ? { key: hit.key, label: hit.label } : null;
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
  rules: Pick<FilterRule, "domain" | "action">[];
  whitelistOnly: boolean;
}

export function eventReason(ev: Pick<DomainEvent, "domain" | "category" | "action">, ctx: ReasonContext): EventReason {
  if (ev.action === "allowed") return { kind: "allowed" };
  if (ev.action === "rewritten") {
    return videoServiceOf(ev.domain)?.key === "youtube" ? { kind: "youtubeRestricted" } : { kind: "safeSearch" };
  }
  if (ev.category) return { kind: "category", category: ev.category };
  // Blocage sans catégorie : le téléphone ne dit pas lequel des deux réglages a
  // joué ; on le déduit des règles ACTUELLES (approximation assumée et affichée telle quelle).
  if (ctx.rules.some((r) => r.action === "block" && coversHost(r.domain, ev.domain))) return { kind: "blacklist" };
  if (ctx.whitelistOnly) return { kind: "notWhitelisted" };
  return { kind: "parentRule" };
}

export function reasonKey(r: EventReason): string {
  return r.kind === "category" ? `category:${r.category}` : r.kind;
}

/* --------------------------- Regroupement par jour et par site ------------ */
export type JournalFilter = "all" | "blocked" | "allowed";

export interface SiteGroup {
  site: string;
  hosts: string[];            // adresses distinctes vues pour ce site, ce jour-là
  count: number;
  blocked: number;
  allowed: number;            // autorisé + réécrit (le site s'est ouvert)
  lastAt: string;
  reasons: EventReason[];     // motifs distincts
}
export interface DayGroup { day: string; sites: SiteGroup[]; count: number }

function localDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Regroupe le journal par JOUR (fuseau du navigateur du parent) puis par SITE
 * (domaine principal), après recherche et filtre. Jours et sites du plus
 * récent au plus ancien.
 */
export function groupJournal(
  events: Pick<DomainEvent, "domain" | "category" | "action" | "occurred_at">[],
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
      g = { site, hosts: [], count: 0, blocked: 0, allowed: 0, lastAt: ev.occurred_at, reasons: [], _hosts: new Set(), _reasons: new Map() };
      sites.set(site, g);
    }
    g.count++;
    if (blocked) g.blocked++; else g.allowed++;
    if (ev.occurred_at > g.lastAt) g.lastAt = ev.occurred_at;
    g._hosts.add(host);
    const reason = eventReason(ev, opts);
    g._reasons.set(reasonKey(reason), reason);
  }

  return [...days.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([day, sites]) => {
      const list = [...sites.values()]
        .map(({ _hosts, _reasons, ...g }) => ({ ...g, hosts: [..._hosts].sort(), reasons: [..._reasons.values()] }))
        .sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
      return { day, sites: list, count: list.reduce((n, s) => n + s.count, 0) };
    });
}

/* --------------------------- Vues « moteurs » et « vidéo » ---------------- */
export interface ServiceUsage {
  key: string;
  label: string;
  days: number;       // nombre de jours distincts où le service apparaît
  lastAt: string;
  blocked: boolean;   // au moins une tentative bloquée
  opened: boolean;    // au moins une ouverture (autorisée ou réécrite)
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
      u = { ...svc, days: 0, lastAt: ev.occurred_at, blocked: false, opened: false, safe: false, _days: new Set() };
      acc.set(svc.key, u);
    }
    u._days.add(localDay(ev.occurred_at));
    if (ev.occurred_at > u.lastAt) u.lastAt = ev.occurred_at;
    if (ev.action === "blocked") u.blocked = true; else u.opened = true;
    if (ev.action === "rewritten") u.safe = true;
  }
  return [...acc.values()]
    .map(({ _days, ...u }) => ({ ...u, days: _days.size }))
    .sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
}

/** Moteurs de recherche vus dans le journal. JAMAIS les mots recherchés. */
export function searchEnginesUsed(events: Pick<DomainEvent, "domain" | "action" | "occurred_at">[]): ServiceUsage[] {
  return usage(events, searchEngineOf);
}

/** Services de vidéo vus dans le journal. JAMAIS les vidéos regardées. */
export function videoServicesUsed(events: Pick<DomainEvent, "domain" | "action" | "occurred_at">[]): ServiceUsage[] {
  return usage(events, videoServiceOf);
}

/* --------------------------- État de la protection ------------------------ */
// Au-delà de ce délai sans nouvelles, « actif » devient « silencieux » (le
// téléphone donne de ses nouvelles environ toutes les 2 minutes).
export const STALE_MS = 5 * 60_000;

export type DeviceFilterState = "off" | "bypassed" | "stale" | "active";

export function deviceFilterState(
  s: Pick<FilterStatus, "vpn_active" | "bypass_reason" | "updated_at">, nowMs: number,
): DeviceFilterState {
  if (!s.vpn_active) return "off";
  // Un battement périmé ne doit PAS afficher « actif » ni « contourné » : on ne sait plus.
  if (nowMs - new Date(s.updated_at).getTime() > STALE_MS) return "stale";
  return s.bypass_reason ? "bypassed" : "active";
}

export type ReactivationState = "none" | "sent" | "shown";

/** Où en est la « demande de réactivation » envoyée au téléphone. */
export function reactivationState(
  s: Pick<FilterStatus, "vpn_active" | "reactivation_requested_at" | "reactivation_notified_at">,
): ReactivationState {
  if (s.vpn_active || !s.reactivation_requested_at) return "none";
  const shown = s.reactivation_notified_at
    && new Date(s.reactivation_notified_at).getTime() >= new Date(s.reactivation_requested_at).getTime() - 5 * 60_000;
  return shown ? "shown" : "sent";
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
