// LOT 18 (#42), fiabilisé au LOT 35 — Passage AUTOMATIQUE de la console à la nouvelle
// version, même déjà ouverte (onglet laissé ouvert, appli de l'écran d'accueil).
//
// La construction publie `version.json` (identifiant du commit) à côté de la console
// et injecte le même identifiant dans le code (__APP_VERSION__, vite.config.ts). La
// console relit ce fichier chaque minute, au retour au premier plan et au retour du
// réseau ; si la version publiée diffère, elle se recharge vers `./?v=<version>`
// (contourne le cache de 10 min de GitHub Pages) après avoir demandé au service
// worker de se mettre à jour.
//
// Elle ATTEND, avec une ligne discrète (UpdateNotice) :
//   * un SOS que l'on suit encore (SosAlarm) : un rechargement couperait la sonnerie ;
//   * un écran retenu (reloadHold) : un code affiché une seule fois serait perdu ;
//   * une saisie en cours (inputGuard) ;
//   * un navigateur sans sessionStorage : ni brouillon, ni garde anti-boucle.
// Et elle ne se recharge JAMAIS avant d'avoir reçu la nouvelle console (sa page et tout
// ce qu'il lui faut pour démarrer) : sans réseau, la page d'erreur du navigateur ferait
// disparaître l'alerte SOS.
// Garde anti-boucle : une même version cible n'est pas tentée plus de 2 fois en 10 minutes.
//
// La partie PURE (décision, adresse, lecture du fichier, ligne d'attente) est testée par
// scripts/check-updates.mjs, qui charge ce fichier SEUL : aucun import d'un autre module.

/** Version de CETTE console (commit), injectée à la construction ; "dev" en développement. */
export const APP_VERSION: string = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";
/** LOT 24 — numéro lisible de la console (« Console v312 ») ; null hors CI. */
export const APP_BUILD: string | null = typeof __APP_BUILD__ === "string" && /^[0-9]{1,9}$/.test(__APP_BUILD__) ? __APP_BUILD__ : null;
export const APP_BUILT_AT: string | null = typeof __APP_BUILT_AT__ === "string" && __APP_BUILT_AT__ ? __APP_BUILT_AT__ : null;

export const VERSION_CHECK_MS = 60_000;
/** Marque posée avant un rechargement de mise à jour (message « Console mise à jour »). */
const UPDATED_FLAG = "cp.updatedFrom";
const ATTEMPTS_KEY = "cp.updateAttempts";
const MAX_ATTEMPTS = 2;
const ATTEMPT_WINDOW_MS = 10 * 60_000;
/** Délai maximal d'une réponse du site (version.json, page) ; au-delà, il ne répond pas. */
const ANSWER_MS = 10_000;
/** Délai maximal pour recevoir chaque fichier de la nouvelle console, même sur un réseau lent. */
const FILE_MS = 30_000;
/** Navigation lancée mais toujours pas aboutie après ce délai : on pourra recommencer. */
const NAVIGATION_MS = 30_000;

const VERSION_RE = /^[0-9A-Za-z._-]{1,64}$/;

export interface VersionFile { version: string; builtAt: string | null }

/** Lecture tolérante de `version.json` ; null si illisible (on ne recharge jamais sur un doute). */
export function parseVersionFile(body: unknown): VersionFile | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  if (typeof o.version !== "string" || !VERSION_RE.test(o.version)) return null;
  return { version: o.version, builtAt: typeof o.builtAt === "string" ? o.builtAt : null };
}

/** Ce qui retient la mise à jour, du plus important au moins important. */
export type ReloadBlocker = "sos" | "hold" | "input" | "storage";
export type ReloadDecision =
  | { kind: "none" }
  | { kind: "wait"; version: string; blockers: ReloadBlocker[] }
  /** Deux essais récents n'ont pas abouti : plus de rechargement automatique pour l'instant. */
  | { kind: "stopped"; version: string }
  | { kind: "reload"; version: string };

/**
 * Faut-il recharger maintenant ?
 * @param current version de la console en cours ("dev" : jamais)
 * @param remote  version publiée (null : inconnue / illisible)
 * @param recentAttempts tentatives récentes vers CETTE version (garde anti-boucle)
 */
export function reloadDecision(args: {
  current: string; remote: string | null;
  /** SOS sans réponse, ou pris en charge depuis peu (SosAlarm). */
  sosHolds: boolean;
  /** Écran retenu : code affiché une seule fois, zone en édition… (reloadHold). */
  held: boolean;
  dirtyInput: boolean;
  recentAttempts?: number;
  /** sessionStorage indisponible : ni garde anti-boucle ni brouillon → jamais de rechargement automatique. */
  storageAvailable?: boolean;
}): ReloadDecision {
  const { current, remote } = args;
  if (current === "dev" || !remote || remote === current) return { kind: "none" };
  const blockers: ReloadBlocker[] = [];
  if (args.sosHolds) blockers.push("sos");
  if (args.held) blockers.push("hold");
  if (args.dirtyInput) blockers.push("input");
  if (args.storageAvailable === false) blockers.push("storage");
  if (blockers.length) return { kind: "wait", version: remote, blockers };
  return { kind: (args.recentAttempts ?? 0) >= MAX_ATTEMPTS ? "stopped" : "reload", version: remote };
}

/** Nouvelle version prête mais pas installée : pourquoi, et si le parent peut l'installer lui-même. */
export interface PendingUpdate { version: string; reason: ReloadBlocker | "stopped"; canUpdateNow: boolean }

/**
 * Ligne d'attente à afficher (motif le plus important), ou null. Jamais de bouton tant
 * qu'un SOS est affiché, même ancien, ni sur une retenue : le code affiché une seule
 * fois serait perdu.
 */
export function pendingUpdate(decision: ReloadDecision, sosOnScreen: boolean): PendingUpdate | null {
  if (decision.kind !== "wait" && decision.kind !== "stopped") return null;
  const reason = decision.kind === "stopped" ? "stopped" : decision.blockers[0];
  return { version: decision.version, reason, canUpdateNow: !sosOnScreen && reason !== "sos" && reason !== "hold" };
}

/**
 * Adresse de la nouvelle console : même page, paramètre `v` remplacé, ancre conservée.
 * Jamais celle déjà affichée (second essai) : le navigateur pourrait ne rien relire.
 */
export function reloadUrl(loc: { pathname: string; search: string; hash: string }, version: string): string {
  const params = new URLSearchParams(loc.search);
  const shown = params.get("v");
  params.delete("v");
  params.set("v", shown === version ? `${version}.2` : version);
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

interface Watch {
  /** Saisie en cours (inputGuard) ? */
  isDirty: () => boolean;
  /** Écran retenu (reloadHold) ? */
  isHeld: () => boolean;
  /** Prévient quand une saisie ou une retenue se termine : la mise à jour en attente repart. */
  onSettled: (fn: () => void) => void;
}

let watch: Watch = { isDirty: () => false, isHeld: () => false, onSettled: () => undefined };
let started = false;
/** SOS que l'on suit encore : retient la mise à jour. */
let sosHolds = false;
/** Alerte SOS affichée, même ancienne : pas de bouton « Mettre à jour maintenant ». */
let sosOnScreen = false;
/** Version publiée, différente de celle-ci. */
let pending: string | null = null;
let checking = false;
let asked = false;
/** Vérification du site ou navigation en cours : jamais deux à la fois. */
let leaving: Promise<void> | null = null;

let waiting: PendingUpdate | null = null;
const listeners = new Set<(p: PendingUpdate | null) => void>();
function emit(next: PendingUpdate | null): void {
  if (JSON.stringify(waiting) === JSON.stringify(next)) return;
  waiting = next;
  listeners.forEach((fn) => fn(waiting));
}

/** Abonnement à la ligne d'attente (UpdateNotice). */
export function onPendingUpdate(fn: (p: PendingUpdate | null) => void): () => void {
  listeners.add(fn);
  fn(waiting);
  return () => { listeners.delete(fn); };
}

/**
 * Alerte SOS (SosAlarm).
 * @param holds    un SOS que l'on suit encore : aucun rechargement
 * @param onScreen une alerte SOS est affichée, même ancienne
 */
export function setSosShown(holds: boolean, onScreen = holds): void {
  sosHolds = holds;
  sosOnScreen = onScreen;
  void tryReload();
}

function storage(): Storage | null {
  try {
    const s = window.sessionStorage;
    s.setItem("cp.storageProbe", "1");
    s.removeItem("cp.storageProbe");
    return s;
  } catch { return null; }
}

const pause = (ms: number) => new Promise<void>((r) => { window.setTimeout(r, ms); });

/** Texte servi à cette adresse, reçu EN ENTIER dans le délai ; null : coupure, erreur ou lenteur. */
async function fetchText(url: string, ms: number, cache: RequestCache): Promise<string | null> {
  const stop = new AbortController();
  const timer = window.setTimeout(() => stop.abort(), ms);
  try {
    const res = await fetch(url, { cache, signal: stop.signal });
    return res.ok ? await res.text() : null;
  } catch { return null; } finally { window.clearTimeout(timer); }
}

async function fetchRemote(): Promise<string | null> {
  const body = await fetchText(new URL(`./version.json?t=${Date.now()}`, document.baseURI).href, ANSWER_MS, "no-store");
  try { return parseVersionFile(JSON.parse(body ?? "null"))?.version ?? null; } catch { return null; }
}

/** Code d'entrée d'une page de la console : son nom change à chaque version. */
const ENTRY = "script[type=module][src]";
/** Tout ce que cette page charge pour démarrer. */
const START_FILES = `${ENTRY}, link[rel=modulepreload][href], link[rel=stylesheet][href]`;

/** Adresses complètes des fichiers d'une page. */
function filesOf(page: Document, base: string, selector: string): string[] {
  return [...page.querySelectorAll(selector)].map((el) => new URL(el.getAttribute("src") ?? el.getAttribute("href") ?? "", base).href);
}

/**
 * La nouvelle console est-elle vraiment là ? Sa page est relue sur le site, à l'adresse
 * même où l'on va se rendre (`reload` : cette réponse remplace celle du cache), puis tout
 * ce qu'il lui faut pour démarrer est reçu en entier. Le navigateur reprend ensuite ces
 * réponses : une coupure juste après n'empêche plus la nouvelle console de s'ouvrir.
 */
async function newConsoleAnswers(url: string): Promise<boolean> {
  const html = await fetchText(url, ANSWER_MS, "reload");
  if (html === null) return false;
  const page = new DOMParser().parseFromString(html, "text/html");
  const [entry] = filesOf(page, url, ENTRY);
  if (!entry || !page.getElementById("root")) return false;     // autre chose que la console
  // Même code qu'ici : le site sert encore l'ancienne page. On attend, sans rien dire.
  if (entry === filesOf(document, document.baseURI, ENTRY)[0]) return false;
  const files = await Promise.all(filesOf(page, url, START_FILES).map((f) => fetchText(f, FILE_MS, "default")));
  return files.every((text) => text !== null);
}

async function updateServiceWorker(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const update = navigator.serviceWorker.getRegistration().then((reg) => reg?.update());
  // En échec ou trop long : le rechargement suffit, le service worker est servi sans cache.
  await Promise.race([update.catch(() => undefined), pause(3_000)]);
}

/** Inscrit l'essai (garde anti-boucle) et la marque du message « Console mise à jour ». */
function recordAttempt(version: string): void {
  const s = storage();
  if (!s) return;
  let before: unknown;
  try { before = JSON.parse(s.getItem(ATTEMPTS_KEY) ?? "[]"); } catch { /* registre illisible : repris à zéro */ }
  s.setItem(ATTEMPTS_KEY, JSON.stringify([...(Array.isArray(before) ? before : []).slice(-5), { v: version, at: Date.now() }]));
  s.setItem(UPDATED_FLAG, JSON.stringify({ from: APP_VERSION, to: version, at: Date.now() }));
}

function decide(sos: boolean): ReloadDecision {
  const s = storage();
  return reloadDecision({
    current: APP_VERSION, remote: pending, sosHolds: sos, held: watch.isHeld(), dirtyInput: watch.isDirty(),
    recentAttempts: pending ? recentAttempts(s?.getItem(ATTEMPTS_KEY) ?? null, pending, Date.now()) : 0,
    storageAvailable: s !== null,
  });
}

/** Rien ne s'oppose à un rechargement automatique ? La ligne d'attente suit la réponse. */
function ready(): boolean {
  const decision = decide(sosHolds);
  emit(pendingUpdate(decision, sosOnScreen));
  return decision.kind === "reload";
}

/**
 * Passe à la nouvelle console, si elle répond. TOUT est vérifié avant d'inscrire l'essai :
 * une coupure du réseau ne compte pour aucun des deux.
 * @param allowed redemandé après les vérifications : une saisie, un SOS ont pu commencer
 */
async function leave(allowed: () => boolean): Promise<void> {
  while (leaving) await leaving;
  leaving = (async () => {
    const version = pending;
    if (!version) return;
    const url = new URL(reloadUrl(window.location, version), window.location.href).href;
    if (!(await newConsoleAnswers(url))) return;
    await updateServiceWorker();
    if (pending !== version || !allowed()) return;
    recordAttempt(version);
    window.location.replace(url);
    await pause(NAVIGATION_MS);
  })().finally(() => { leaving = null; });
  await leaving;
}

async function tryReload(): Promise<void> {
  if (ready() && !leaving) await leave(ready);
}

async function check(): Promise<void> {
  if (navigator.onLine === false) return;
  asked = true;
  if (checking) return;
  checking = true;
  let remote: string | null = null;
  // Une lecture coupée par la mise en veille du téléphone échoue à son réveil : redemandée
  // entre-temps (retour au premier plan), elle est refaite tout de suite.
  while (asked && remote === null) { asked = false; remote = await fetchRemote(); }
  checking = false;
  if (remote === null) return;                        // illisible : on garde ce qu'on savait
  pending = remote === APP_VERSION ? null : remote;   // publication annulée : plus rien à attendre
  await tryReload();
}

/**
 * Démarre la surveillance (une fois) : chaque minute, au retour au premier plan, au
 * retour du réseau ; et, dès qu'une saisie se termine, rechargement s'il attendait.
 */
export function startAppUpdateWatch(opts: Watch): void {
  if (started || APP_VERSION === "dev") return;
  started = true;
  watch = opts;
  watch.onSettled(() => { void tryReload(); });
  const again = () => { void check(); };
  window.setInterval(again, VERSION_CHECK_MS);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") again(); });
  window.addEventListener("focus", again);
  window.addEventListener("online", again);
  // Page rendue par le navigateur depuis sa mémoire (retour arrière, iPhone) : elle peut
  // dater de plusieurs jours. Au premier affichage, la vérification suit de toute façon.
  window.addEventListener("pageshow", (e) => { if (e.persisted) again(); });
  // Premier passage peu après le démarrage (la page vient peut-être d'un vieux cache).
  window.setTimeout(again, 5_000);
}

/**
 * « Mettre à jour maintenant » : le parent accepte de perdre un texte non envoyé, ou passe
 * outre les deux essais. Jamais pendant un SOS affiché ni sur une retenue. Ne rend la main
 * que si la console n'a PAS pu se mettre à jour (nouvelle version qui ne répond pas).
 */
export async function updateNow(): Promise<void> {
  await leave(() => !sosOnScreen && !watch.isHeld());
}

/**
 * Une page de la console n'a pas pu se charger. Si une nouvelle version vient d'être
 * publiée, l'ancien code a disparu du site et elle seule saura l'ouvrir : on y passe, même
 * pendant un SOS (c'est souvent SA page que le parent ouvre), mais jamais sur une saisie ou
 * une retenue. Rend la main si rien n'a changé (simple coupure : « Réessayer » suffira).
 */
export async function updateForMissingCode(): Promise<void> {
  const remote = started ? await fetchRemote() : null;
  if (remote === null || remote === APP_VERSION) return;
  pending = remote;
  const allowed = () => decide(false).kind === "reload";
  if (allowed()) await leave(allowed); else ready();
}

/** Un message « Console mise à jour » attend-il d'être lu ? */
export function hasUpdatedMessage(): boolean {
  const s = storage();
  const raw = s?.getItem(UPDATED_FLAG) ?? null;
  if (updatedNotice(raw, APP_VERSION) !== null) return true;
  if (raw !== null) s?.removeItem(UPDATED_FLAG);      // rechargée, mais toujours la même version
  return false;
}

/** Message resté assez longtemps à l'écran, ou fermé : il ne revient plus. */
export function updatedMessageRead(): void { storage()?.removeItem(UPDATED_FLAG); }
