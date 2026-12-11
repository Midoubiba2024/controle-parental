// LOT 18 (#42) — Passage AUTOMATIQUE de la console à la nouvelle version, même déjà
// ouverte (onglet laissé ouvert, appli de l'écran d'accueil de l'iPhone).
//
// La construction publie `version.json` (identifiant du commit) à côté de la console
// et injecte le même identifiant dans le code (__APP_VERSION__, vite.config.ts). La
// console relit ce fichier chaque minute, au retour au premier plan et au retour du
// réseau ; si la version publiée diffère, elle se recharge vers `./?v=<version>`
// (contourne le cache de 10 min de GitHub Pages) après avoir demandé au service
// worker de se mettre à jour.
//
// JAMAIS pendant une saisie en cours (inputGuard) ni pendant un SOS affiché
// (bandeau SOS, SosAlarm) : le rechargement attend. Garde anti-boucle : une même
// version cible n'est pas retentée plus de 2 fois en 10 minutes.
//
// La partie PURE (décision, adresse, lecture du fichier) est testée par
// scripts/check-updates.mjs ; le reste ne fait que brancher les événements.

/** Version de CETTE console (commit), injectée à la construction ; "dev" en développement. */
export const APP_VERSION: string = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";
/** LOT 24 — numéro lisible de la console (« Console v312 ») ; null hors CI. */
export const APP_BUILD: string | null = typeof __APP_BUILD__ === "string" && /^[0-9]{1,9}$/.test(__APP_BUILD__) ? __APP_BUILD__ : null;
export const APP_BUILT_AT: string | null = typeof __APP_BUILT_AT__ === "string" && __APP_BUILT_AT__ ? __APP_BUILT_AT__ : null;

export const VERSION_CHECK_MS = 60_000;
/** Marque posée avant un rechargement de mise à jour (message « Console mise à jour »). */
export const UPDATED_FLAG = "cp.updatedFrom";
const ATTEMPTS_KEY = "cp.updateAttempts";
const MAX_ATTEMPTS = 2;
const ATTEMPT_WINDOW_MS = 10 * 60_000;

const VERSION_RE = /^[0-9A-Za-z._-]{1,64}$/;

export interface VersionFile { version: string; builtAt: string | null }

/** Lecture tolérante de `version.json` ; null si illisible (on ne recharge jamais sur un doute). */
export function parseVersionFile(body: unknown): VersionFile | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  if (typeof o.version !== "string" || !VERSION_RE.test(o.version)) return null;
  return { version: o.version, builtAt: typeof o.builtAt === "string" ? o.builtAt : null };
}

export type ReloadBlocker = "input" | "sos" | "storage";
export type ReloadDecision =
  | { kind: "none" }
  | { kind: "wait"; version: string; blockers: ReloadBlocker[] }
  | { kind: "reload"; version: string };

/**
 * Faut-il recharger maintenant ?
 * @param current version de la console en cours ("dev" : jamais)
 * @param remote  version publiée (null : inconnue / illisible)
 * @param recentAttempts tentatives récentes vers CETTE version (garde anti-boucle)
 */
export function reloadDecision(args: {
  current: string; remote: string | null; dirtyInput: boolean; sosShown: boolean; recentAttempts?: number;
  /** sessionStorage indisponible : ni garde anti-boucle ni brouillon → jamais de rechargement automatique. */
  storageAvailable?: boolean;
}): ReloadDecision {
  const { current, remote } = args;
  if (current === "dev" || !remote || remote === current) return { kind: "none" };
  if ((args.recentAttempts ?? 0) >= MAX_ATTEMPTS) return { kind: "none" };
  if (args.storageAvailable === false) return { kind: "wait", version: remote, blockers: ["storage"] };
  const blockers: ReloadBlocker[] = [];
  if (args.sosShown) blockers.push("sos");
  if (args.dirtyInput) blockers.push("input");
  return blockers.length ? { kind: "wait", version: remote, blockers } : { kind: "reload", version: remote };
}

/** Adresse de rechargement : même page, paramètre `v` remplacé, ancre conservée. */
export function reloadUrl(loc: { pathname: string; search: string; hash: string }, version: string): string {
  const params = new URLSearchParams(loc.search);
  params.delete("v");
  params.set("v", version);
  return `${loc.pathname}?${params.toString()}${loc.hash}`;
}

/** Tentatives récentes vers [version] (garde anti-boucle), d'après le registre de session. */
export function recentAttempts(raw: string | null, version: string, nowMs: number): number {
  try {
    const list = JSON.parse(raw ?? "[]") as { v?: unknown; at?: unknown }[];
    return Array.isArray(list)
      ? list.filter((a) => a.v === version && typeof a.at === "number" && nowMs - a.at < ATTEMPT_WINDOW_MS).length
      : 0;
  } catch { return 0; }
}

/**
 * Après un rechargement : version à annoncer (« Console mise à jour »), ou null.
 * Annoncée seulement si la console a VRAIMENT changé de version.
 */
export function updatedNotice(raw: string | null, current: string): string | null {
  try {
    const f = JSON.parse(raw ?? "null") as { from?: unknown } | null;
    if (!f || typeof f.from !== "string" || f.from === current) return null;
    return current;
  } catch { return null; }
}

/** Version courte à afficher (identifiant de commit → 7 caractères). */
export function shortVersion(v: string): string {
  return /^[0-9a-f]{12,}$/i.test(v) ? v.slice(0, 7) : v;
}

// ---------------------------------------------------------------------------
// Partie navigateur.
// ---------------------------------------------------------------------------

let sosShown = false;
let isDirty: () => boolean = () => false;
let started = false;
let pending: string | null = null;
let checking = false;
/** Rechargement déjà lancé : jamais une seconde navigation qui annulerait la première. */
let reloading = false;

/** Nouvelle version prête mais en attente (saisie ou SOS), pour un indicateur discret. */
export interface PendingUpdate { version: string; blockers: ReloadBlocker[] }
let waiting: PendingUpdate | null = null;
const listeners = new Set<(p: PendingUpdate | null) => void>();
function emit(next: PendingUpdate | null): void {
  const same = (waiting === null && next === null)
    || (waiting !== null && next !== null && waiting.version === next.version && waiting.blockers.join() === next.blockers.join());
  if (same) return;
  waiting = next;
  listeners.forEach((fn) => fn(waiting));
}

/** Bandeau SOS affiché (SosAlarm) : aucun rechargement tant qu'il l'est. */
export function setSosShown(shown: boolean): void {
  sosShown = shown;
  if (!shown) void tryReload();
}

/** Abonnement à l'attente d'une nouvelle version (saisie ou SOS en cours). */
export function onPendingUpdate(fn: (p: PendingUpdate | null) => void): () => void {
  listeners.add(fn);
  fn(waiting);
  return () => { listeners.delete(fn); };
}

function storage(): Storage | null {
  try {
    const s = window.sessionStorage;
    s.setItem("cp.storageProbe", "1");
    s.removeItem("cp.storageProbe");
    return s;
  } catch { return null; }
}

async function fetchRemote(): Promise<string | null> {
  try {
    const res = await fetch(new URL(`./version.json?t=${Date.now()}`, document.baseURI).toString(), { cache: "no-store" });
    if (!res.ok) return null;
    return parseVersionFile(await res.json())?.version ?? null;
  } catch { return null; }
}

async function updateServiceWorker(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    await Promise.race([reg.update(), new Promise((r) => window.setTimeout(r, 3_000))]);
  } catch { /* le rechargement suffit : le service worker est servi sans cache */ }
}

async function tryReload(): Promise<void> {
  if (!pending || reloading) return;
  const s = storage();
  const decision = reloadDecision({
    current: APP_VERSION, remote: pending, dirtyInput: isDirty(), sosShown,
    recentAttempts: recentAttempts(s?.getItem(ATTEMPTS_KEY) ?? null, pending, Date.now()),
    storageAvailable: s !== null,
  });
  if (decision.kind === "wait") { emit({ version: decision.version, blockers: decision.blockers }); return; }
  if (decision.kind !== "reload") { emit(null); return; }
  emit(null);
  reloading = true;
  const version = decision.version;
  try {
    const list = JSON.parse(s?.getItem(ATTEMPTS_KEY) ?? "[]") as unknown[];
    s?.setItem(ATTEMPTS_KEY, JSON.stringify([...(Array.isArray(list) ? list : []).slice(-5), { v: version, at: Date.now() }]));
    s?.setItem(UPDATED_FLAG, JSON.stringify({ from: APP_VERSION, to: version, at: Date.now() }));
  } catch { /* stockage indisponible : le rechargement reste possible */ }
  await updateServiceWorker();
  // Revérifié après l'attente du service worker : une saisie a pu commencer.
  if (isDirty() || sosShown) { reloading = false; void tryReload(); return; }
  window.location.replace(reloadUrl(window.location, version));
}

async function check(): Promise<void> {
  if (checking || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
  checking = true;
  try {
    const remote = await fetchRemote();
    if (remote && remote !== APP_VERSION) {
      pending = remote;
      await tryReload();
    }
  } finally { checking = false; }
}

/**
 * Démarre la surveillance (une fois) : chaque minute, au retour au premier plan, au
 * retour du réseau ; et, dès qu'une saisie se termine, rechargement s'il attendait.
 */
export function startAppUpdateWatch(opts: { isDirty: () => boolean; onInputSettled: (fn: () => void) => void }): void {
  if (started || APP_VERSION === "dev") return;
  started = true;
  isDirty = opts.isDirty;
  opts.onInputSettled(() => { void tryReload(); });
  window.setInterval(() => { void check(); }, VERSION_CHECK_MS);
  // Sans sessionStorage (navigation privée stricte…), pas de vérifications rapprochées :
  // la nouvelle version est seulement signalée (rechargement par le parent).
  if (storage() !== null) {
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void check(); });
    window.addEventListener("focus", () => { void check(); });
    window.addEventListener("online", () => { void check(); });
  }
  // Premier passage peu après le démarrage (la page vient peut-être d'un vieux cache).
  window.setTimeout(() => { void check(); }, 5_000);
}

/** Message « Console mise à jour » à afficher une fois après le rechargement (ou null). */
export function consumeUpdatedNotice(): string | null {
  const s = storage();
  const raw = s?.getItem(UPDATED_FLAG) ?? null;
  if (raw) { try { s?.removeItem(UPDATED_FLAG); } catch { /* rien */ } }
  return updatedNotice(raw, APP_VERSION);
}
