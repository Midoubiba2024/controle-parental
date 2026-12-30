/* =============================================================================
   Trajets par période (observation n° 15 du parent, 27/12/2026).

   Module PUR (aucun import à l'exécution) : périodes (jour, semaine, mois,
   « de… à… »), lecture des réponses du serveur (location_days, location_track,
   migration 0109), puis ARRÊTS, TRAJETS et TROUS calculés ici, dans
   l'application parent. Rien de tout cela n'est enregistré ni envoyé : c'est un
   affichage de positions déjà partagées, pas une analyse de l'enfant.
   Essais : scripts/test-logic-trajets.mjs (npm run test:logic).
   ============================================================================= */

/* ------------------------------- Jours -------------------------------------- */

const pad = (n: number) => String(n).padStart(2, "0");

/** Jour local (AAAA-MM-JJ) d'une date. */
export function dayKeyOf(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parts(day: string): [number, number, number] {
  const [y, m, d] = day.split("-").map(Number);
  return [y, m, d];
}

/** Vrai pour « 2026-12-27 », faux pour une saisie vide, incomplète ou un 31 février. */
export function isDayKey(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const [y, m, d] = parts(day);
  return dayKeyOf(new Date(y, m - 1, d)) === day;
}

/** Minuit, heure locale, de ce jour. */
export function dayStart(day: string): Date {
  const [y, m, d] = parts(day);
  return new Date(y, m - 1, d);
}

/** Jour décalé de `n` jours (calcul de calendrier : insensible au changement d'heure). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = parts(day);
  return dayKeyOf(new Date(y, m - 1, d + n));
}

/** Nombre de jours de `from` à `to`, bornes comprises. */
export function daysInclusive(from: string, to: string): number {
  const utc = (day: string) => { const [y, m, d] = parts(day); return Date.UTC(y, m - 1, d); };
  return Math.round((utc(to) - utc(from)) / 86_400_000) + 1;
}

/* ------------------------------- Volume ------------------------------------- */

/** Au-delà, la page dit au parent combien de positions ce réglage fait garder. */
export const VOLUME_WARN = 20_000;

/**
 * Positions gardées, environ, pour un partage périodique : une par `cadenceSec`
 * pendant `retentionDays` jours, arrondi au millier (c'est un ordre de grandeur :
 * le téléphone n'envoie rien éteint, ni quand le partage est coupé).
 */
export function positionsKept(retentionDays: number, cadenceSec: number): number {
  if (!(retentionDays > 0) || !(cadenceSec > 0)) return 0;
  return Math.round((retentionDays * 86_400) / cadenceSec / 1000) * 1000;
}

/* ------------------------------ Périodes ------------------------------------ */

export type PeriodKind = "day" | "week" | "month" | "custom";
/** Jours locaux, bornes comprises. */
export interface Period { kind: PeriodKind; from: string; to: string }

/** Les positions sont gardées 90 jours au plus (réglage de conservation : 7, 30 ou 90). */
export const PERIOD_MAX_DAYS = 90;

/** Jour le plus ancien que l'on peut demander : aujourd'hui compris, 90 jours. */
export function oldestDay(today: string): string {
  return addDays(today, -(PERIOD_MAX_DAYS - 1));
}

/** Le jour, la semaine (du lundi au dimanche) ou le mois qui contient `anchor`. */
export function periodOf(kind: "day" | "week" | "month", anchor: string): Period {
  if (kind === "day") return { kind, from: anchor, to: anchor };
  if (kind === "week") {
    const sinceMonday = (dayStart(anchor).getDay() + 6) % 7;
    const from = addDays(anchor, -sinceMonday);
    return { kind, from, to: addDays(from, 6) };
  }
  const [y, m] = parts(anchor);
  return { kind, from: `${y}-${pad(m)}-01`, to: dayKeyOf(new Date(y, m, 0)) };
}

/** Période précédente (−1) ou suivante (+1) : un jour, sept jours, un mois. */
export function shiftPeriod(p: Period, dir: -1 | 1): Period {
  if (p.kind === "day") return periodOf("day", addDays(p.from, dir));
  if (p.kind === "week") return periodOf("week", addDays(p.from, 7 * dir));
  if (p.kind === "month") {
    const [y, m] = parts(p.from);
    return periodOf("month", dayKeyOf(new Date(y, m - 1 + dir, 1)));
  }
  const n = daysInclusive(p.from, p.to);
  return { kind: "custom", from: addDays(p.from, n * dir), to: addDays(p.to, n * dir) };
}

/** Jamais une période tout entière à venir, ni tout entière au-delà de 90 jours. */
export function canShift(p: Period, dir: -1 | 1, today: string): boolean {
  const next = shiftPeriod(p, dir);
  return dir > 0 ? next.from <= today : next.to >= oldestDay(today);
}

export type CustomError = "invalid" | "future" | "order" | "too_old";

/** « De… à… » : deux jours passés, dans l'ordre, pas au-delà de 90 jours. */
export function checkCustom(from: string, to: string, today: string): CustomError | null {
  if (!isDayKey(from) || !isDayKey(to)) return "invalid";
  if (from > today || to > today) return "future";
  if (from > to) return "order";
  if (from < oldestDay(today)) return "too_old";
  return null;
}

/** Bornes envoyées au serveur : de minuit (heure locale) du premier jour à minuit après le dernier. */
export function periodBounds(p: Period): { from: string; to: string } {
  return { from: dayStart(p.from).toISOString(), to: dayStart(addDays(p.to, 1)).toISOString() };
}

/**
 * Période qui remonte plus loin que la durée de conservation : premier jour encore gardé
 * (la purge supprime ce qui a plus de `retentionDays` jours), sinon null.
 */
export function retentionGap(p: Period, retentionDays: number, today: string): { firstKept: string } | null {
  const firstKept = addDays(today, -retentionDays);
  return p.from < firstKept ? { firstKept } : null;
}

/* -------------------- Période qui contient aujourd'hui ----------------------- */

/** La période contient aujourd'hui : de nouvelles positions peuvent encore y arriver. */
export function periodIsLive(p: Period, today: string): boolean {
  return p.from <= today && today <= p.to;
}

/** Une période en cours n'est jamais relue plus d'une fois par 30 secondes. */
export const LIVE_REREAD_MIN_MS = 30_000;
/** Plusieurs positions arrivent souvent ensemble : on attend un instant avant de relire. */
const LIVE_REREAD_SETTLE_MS = 2_000;

/**
 * Une position vient d'arriver pendant que le parent regarde une période en cours : dans
 * combien de temps la relire. Jamais plus d'une lecture par 30 secondes, ni plus souvent
 * que le pas d'allègement du serveur (une position de plus n'y changerait rien).
 * `lastReadMs` : heure de la dernière lecture de cette période.
 */
export function liveRereadDelayMs(stepSec: number, lastReadMs: number, nowMs: number): number {
  const every = Math.max(LIVE_REREAD_MIN_MS, stepSec * 1000);
  return Math.max(LIVE_REREAD_SETTLE_MS, lastReadMs + every - nowMs);
}

/* ----------------------- Réponses du serveur (0109) -------------------------- */

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const dateOrNull = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);

export interface DayInfo {
  day: string;
  /** Nombre de positions ; null quand le serveur ne l'a pas compté (jour ancien, beaucoup de positions). */
  count: number | null;
  firstAt: string | null;
  lastAt: string | null;
}

/**
 * Réponse de location_days. Null si ce n'est pas la réponse attendue (fonction absente
 * d'un serveur pas encore à jour) : la page garde alors son fonctionnement d'avant.
 */
export function parseDays(data: unknown): DayInfo[] | null {
  if (!Array.isArray(data)) return null;
  const out: DayInfo[] = [];
  for (const row of data) {
    if (!isObject(row) || typeof row.day !== "string" || !isDayKey(row.day)) continue;
    const count = typeof row.count === "number" && Number.isFinite(row.count) ? row.count : null;
    out.push({ day: row.day, count, firstAt: dateOrNull(row.first_at), lastAt: dateOrNull(row.last_at) });
  }
  return out.sort((a, b) => b.day.localeCompare(a.day));
}

export type TrackSource = "periodic" | "on_demand" | "sos";
export interface LatLng { lat: number; lng: number }
export interface TrackPoint extends LatLng {
  at: string;          // heure du relevé (ISO)
  ms: number;          // la même, en millisecondes
  acc: number | null;  // précision en mètres
  src: TrackSource;
  dev: number;         // rang de l'appareil dans Track.devices
}
export interface Track {
  /** Pas d'allègement en secondes ; 0 : toutes les positions. */
  stepSec: number;
  /** Trop de positions : seules les plus récentes ont été rendues. */
  truncated: boolean;
  devices: string[];
  points: TrackPoint[];
}

const SOURCES: readonly string[] = ["periodic", "on_demand", "sos"];

/** Réponse de location_track ; null si ce n'est pas la réponse attendue. Points dans l'ordre du temps. */
export function parseTrack(data: unknown): Track | null {
  if (!isObject(data) || !Array.isArray(data.points)) return null;
  const points: TrackPoint[] = [];
  for (const p of data.points) {
    if (!isObject(p) || typeof p.t !== "string") continue;
    const ms = Date.parse(p.t);
    const { lat, lng } = p;
    if (Number.isNaN(ms) || typeof lat !== "number" || typeof lng !== "number") continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    points.push({
      at: p.t, ms, lat, lng,
      acc: typeof p.acc === "number" && Number.isFinite(p.acc) ? p.acc : null,
      src: SOURCES.includes(p.src as string) ? (p.src as TrackSource) : "periodic",
      dev: typeof p.dev === "number" && Number.isInteger(p.dev) && p.dev >= 0 ? p.dev : 0,
    });
  }
  points.sort((a, b) => a.ms - b.ms);
  return {
    stepSec: typeof data.step_sec === "number" && data.step_sec > 0 ? data.step_sec : 0,
    truncated: data.truncated === true,
    devices: Array.isArray(data.devices) ? data.devices.filter((d): d is string => typeof d === "string") : [],
    points,
  };
}

/** Les points de chaque appareil, à part : deux téléphones ne font jamais un seul trajet. */
export function byDevice(track: Track): { device: string | null; points: TrackPoint[] }[] {
  const groups = new Map<number, TrackPoint[]>();
  for (const p of track.points) {
    const g = groups.get(p.dev);
    if (g) g.push(p); else groups.set(p.dev, [p]);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0])
    .map(([dev, points]) => ({ device: track.devices[dev] ?? null, points }));
}

/* ------------------------------ Distances ----------------------------------- */

/** Distance en mètres entre deux points (formule de haversine). */
export function distanceM(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Zone de sécurité, réduite à ce qu'il faut pour situer un point. */
export interface ZoneRef extends LatLng { id: string; name: string; radiusM: number }

/** Les zones ACTIVES du parent (celles dessinées sur la carte). */
export function zoneRefs(geofences: readonly {
  id: string; name: string; center_lat: number; center_lng: number; radius_m: number; enabled: boolean;
}[]): ZoneRef[] {
  return geofences.filter((g) => g.enabled)
    .map((g) => ({ id: g.id, name: g.name, lat: g.center_lat, lng: g.center_lng, radiusM: g.radius_m }));
}

export type Place =
  | { kind: "inside"; zone: ZoneRef }
  | { kind: "near"; zone: ZoneRef; distanceM: number };

/**
 * Où est ce point par rapport aux zones du parent : dans l'une d'elles (celle dont le
 * centre est le plus proche), sinon à quelle distance du centre de la plus proche.
 * Null sans zone. Aucune adresse n'est cherchée : rien ne part vers un tiers.
 */
export function placeOf(p: LatLng, zones: readonly ZoneRef[]): Place | null {
  let nearest: { zone: ZoneRef; d: number } | null = null;
  let inside: { zone: ZoneRef; d: number } | null = null;
  for (const zone of zones) {
    const d = distanceM(p, zone);
    if (!nearest || d < nearest.d) nearest = { zone, d };
    if (d <= zone.radiusM && (!inside || d < inside.d)) inside = { zone, d };
  }
  if (inside) return { kind: "inside", zone: inside.zone };
  return nearest ? { kind: "near", zone: nearest.zone, distanceM: nearest.d } : null;
}

/* ---------------------- Arrêts, trajets et trous ---------------------------- */

/** Un arrêt : au moins deux positions au même endroit, pendant 5 minutes ou plus. */
export const STOP_MIN_MS = 5 * 60_000;
/** « Au même endroit » : à moins de 150 m, ou de l'imprécision annoncée des deux positions (500 m au plus). */
export const STOP_RADIUS_M = 150;
const STOP_TOLERANCE_MAX_M = 500;
/** Sans réglage connu : une position toutes les 15 minutes. */
const DEFAULT_CADENCE_SEC = 900;

/**
 * Silence à partir duquel on écrit un TROU au lieu de relier deux positions : trois fois le
 * rythme attendu du téléphone, deux fois le pas d'allègement du serveur, 20 minutes au moins.
 */
export function gapThresholdMs(stepSec: number, cadenceSec: number | null): number {
  return Math.max(20 * 60_000, 3 * (cadenceSec ?? DEFAULT_CADENCE_SEC) * 1000, 2 * stepSec * 1000);
}

/**
 * Écart habituel (médian), en minutes, entre deux positions consécutives d'un même appareil
 * (hors trous). Sans deux positions qui se suivent, s'appuie sur le réglage périodique ou
 * le pas d'allègement. Null si l'écart ne peut pas être estimé.
 */
export function typicalIntervalMinutes(
  points: readonly TrackPoint[],
  gapMs: number,
  cadenceSec: number | null = null,
  stepSec = 0,
): number | null {
  const byDev = new Map<number, TrackPoint[]>();
  for (const p of points) {
    const g = byDev.get(p.dev);
    if (g) g.push(p); else byDev.set(p.dev, [p]);
  }
  const deltas: number[] = [];
  for (const list of byDev.values()) {
    const sorted = [...list].sort((a, b) => a.ms - b.ms);
    for (const run of runsOf(sorted, gapMs)) {
      for (let i = 1; i < run.length; i++) {
        const d = run[i].ms - run[i - 1].ms;
        if (d > 0) deltas.push(d);
      }
    }
  }
  let ms: number | null = null;
  if (deltas.length > 0) {
    deltas.sort((a, b) => a - b);
    ms = deltas[Math.floor(deltas.length / 2)];
  } else if (cadenceSec && cadenceSec > 0) {
    ms = cadenceSec * 1000;
  }
  if (stepSec > 0) ms = Math.max(ms ?? 0, stepSec * 1000);
  if (ms == null || ms <= 0) return null;
  return Math.round(ms / 60_000);
}

/** Suites de positions sans trou (dans l'ordre du temps). */
export function runsOf(points: readonly TrackPoint[], gapMs: number): TrackPoint[][] {
  const runs: TrackPoint[][] = [];
  for (const p of points) {
    const run = runs[runs.length - 1];
    if (run && p.ms - run[run.length - 1].ms <= gapMs) run.push(p);
    else runs.push([p]);
  }
  return runs;
}

export type Step =
  | { kind: "stop"; key: string; from: string; to: string; ms: number; lat: number; lng: number; count: number; zone: ZoneRef | null }
  | { kind: "move"; key: string; from: string; to: string; ms: number; path: LatLng[] }
  | { kind: "point"; key: string; at: string; to?: string; ms?: number; lat: number; lng: number; acc: number | null; src: TrackSource; zone: ZoneRef | null }
  | { kind: "gap"; key: string; from: string; to: string; ms: number };

export interface StepOptions {
  gapMs: number;
  zones?: readonly ZoneRef[];
  stopRadiusM?: number;
  stopMinMs?: number;
}

/**
 * Ce qu'on peut lire d'une suite de positions d'UN appareil, dans l'ordre du temps :
 *   - arrêt   : le téléphone est resté au même endroit (nom de la zone s'il y est) ;
 *   - trajet  : il s'est déplacé d'une position à l'autre ;
 *   - position: une position isolée, sans rien avant ni après ;
 *   - trou    : aucune position pendant un moment — écrit tel quel, jamais comblé.
 */
export function stepsOf(points: readonly TrackPoint[], opts: StepOptions): Step[] {
  const radius = opts.stopRadiusM ?? STOP_RADIUS_M;
  const minMs = opts.stopMinMs ?? STOP_MIN_MS;
  const zones = opts.zones ?? [];
  const zoneAt = (p: LatLng) => { const place = placeOf(p, zones); return place?.kind === "inside" ? place.zone : null; };
  const same = (a: TrackPoint, b: TrackPoint) =>
    distanceM(a, b) <= Math.min(STOP_TOLERANCE_MAX_M, Math.max(radius, (a.acc ?? 0) + (b.acc ?? 0)));

  const out: Step[] = [];
  const stop = (r: readonly TrackPoint[], i: number, j: number) => {
    const n = j - i + 1;
    let lat = 0, lng = 0;
    for (let k = i; k <= j; k++) { lat += r[k].lat; lng += r[k].lng; }
    const centre = { lat: lat / n, lng: lng / n };
    out.push({ kind: "stop", key: `stop-${r[i].dev}-${r[i].ms}`, from: r[i].at, to: r[j].at, ms: r[j].ms - r[i].ms,
      ...centre, count: n, zone: zoneAt(centre) });
  };
  /** De la position `i` à la position `j` (comprises) : un trajet, ou un arrêt si la durée atteint minMs, sinon une position vue sur cet intervalle. */
  const between = (r: readonly TrackPoint[], i: number, j: number) => {
    if (j <= i) return;
    let still = true;
    for (let k = i + 1; k <= j && still; k++) still = same(r[i], r[k]);
    if (still) {
      const ms = r[j].ms - r[i].ms;
      if (ms >= minMs) { stop(r, i, j); return; }
      const n = j - i + 1;
      let lat = 0, lng = 0;
      for (let k = i; k <= j; k++) { lat += r[k].lat; lng += r[k].lng; }
      const centre = { lat: lat / n, lng: lng / n };
      const acc = r[i].acc != null && r[j].acc != null ? Math.max(r[i].acc, r[j].acc) : (r[i].acc ?? r[j].acc);
      out.push({
        kind: "point",
        key: `point-${r[i].dev}-${r[i].ms}`,
        at: r[i].at,
        to: r[j].at,
        ms,
        ...centre,
        acc,
        src: r[i].src,
        zone: zoneAt(centre),
      });
      return;
    }
    out.push({ kind: "move", key: `move-${r[i].dev}-${r[i].ms}`, from: r[i].at, to: r[j].at, ms: r[j].ms - r[i].ms,
      path: r.slice(i, j + 1).map(({ lat, lng }) => ({ lat, lng })) });
  };

  const runs = runsOf(points, opts.gapMs);
  runs.forEach((r, n) => {
    if (n > 0) {
      const before = runs[n - 1][runs[n - 1].length - 1];
      out.push({ kind: "gap", key: `gap-${before.dev}-${before.ms}`, from: before.at, to: r[0].at, ms: r[0].ms - before.ms });
    }
    if (r.length === 1) {
      const p = r[0];
      out.push({ kind: "point", key: `point-${p.dev}-${p.ms}`, at: p.at, lat: p.lat, lng: p.lng, acc: p.acc, src: p.src, zone: zoneAt(p) });
      return;
    }
    let done = 0;        // première position pas encore racontée
    let i = 0;
    while (i < r.length) {
      let j = i;
      while (j + 1 < r.length && same(r[i], r[j + 1])) j++;
      if (j > i && r[j].ms - r[i].ms >= minMs) {
        between(r, done, i);
        stop(r, i, j);
        done = j;
        i = j + 1;
      } else i++;
    }
    between(r, done, r.length - 1);
  });
  return out;
}

/* ------------------------- Position demandée -------------------------------- */

/** Horloge du téléphone un peu en retard sur celle du serveur : tolérance. */
const LOCATE_CLOCK_SLACK_MS = 2 * 60_000;

/** Début de la fenêtre où chercher la réponse à une demande (ISO), ou null si la date est illisible. */
export function locateSince(requestedAt: string): string | null {
  const since = Date.parse(requestedAt) - LOCATE_CLOCK_SLACK_MS;
  return Number.isNaN(since) ? null : new Date(since).toISOString();
}

/**
 * La position envoyée en réponse à « Demander la position » : la plus récente position
 * « à la demande » relevée depuis la demande. Null tant qu'elle n'est pas arrivée.
 */
export function locateAnswer<F extends { captured_at: string; source: string }>(
  fixes: readonly F[], requestedAt: string,
): F | null {
  const since = Date.parse(requestedAt) - LOCATE_CLOCK_SLACK_MS;
  if (Number.isNaN(since)) return null;
  let best: F | null = null;
  let bestMs = -Infinity;
  for (const f of fixes) {
    if (f.source !== "on_demand") continue;
    const ms = Date.parse(f.captured_at);
    if (Number.isNaN(ms) || ms < since || ms <= bestMs) continue;
    best = f; bestMs = ms;
  }
  return best;
}

/** Distance arrondie pour une phrase : à 10 m près sous 1 km, au dixième de kilomètre au-delà. */
export function roundDistance(m: number): { unit: "m" | "km"; value: number } {
  if (m < 995) return { unit: "m", value: Math.max(10, Math.round(m / 10) * 10) };
  return { unit: "km", value: Math.round(m / 100) / 10 };
}

/* --------------------- P18 — Historique des trajets ------------------------- */

export interface TripSummary {
  key: string;
  day: string;               // YYYY-MM-DD (jour local du départ)
  from: string;              // heure de départ (ISO)
  to: string;                // heure d'arrivée (ISO)
  ms: number;                // durée en millisecondes
  distanceM: number;         // distance cumulée en mètres
  fromZone: ZoneRef | null;  // zone de sécurité au départ (si dedans)
  toZone: ZoneRef | null;    // zone de sécurité à l'arrivée (si dedans)
  path: LatLng[];            // tracé à afficher sur la carte
  device: string | null;
}

/** Distance cumulée d'un tracé (en mètres), sans appel extérieur. */
export function pathDistanceM(path: readonly LatLng[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += distanceM(path[i - 1], path[i]);
  return total;
}

/** Convertit des positions déjà chargées (location_fixes) en Track sur [fromDay..toDay] (jours locaux inclus). */
export function fixesToTrack(
  fixes: readonly {
    captured_at: string; latitude: number; longitude: number;
    accuracy_m: number | null; source: string; device_id: string | null;
  }[],
  fromDay: string,
  toDay: string,
): Track {
  const fromMs = dayStart(fromDay).getTime();
  const toMs = dayStart(addDays(toDay, 1)).getTime();
  const devices: string[] = [];
  const devIndex = new Map<string, number>();
  const points: TrackPoint[] = [];
  for (const f of fixes) {
    const ms = Date.parse(f.captured_at);
    if (Number.isNaN(ms) || ms < fromMs || ms >= toMs) continue;
    const devId = f.device_id ?? "";
    let dev = devIndex.get(devId);
    if (dev === undefined) {
      dev = devices.length;
      devIndex.set(devId, dev);
      if (devId) devices.push(devId);
    }
    points.push({
      at: f.captured_at, ms, lat: f.latitude, lng: f.longitude,
      acc: f.accuracy_m,
      src: SOURCES.includes(f.source) ? (f.source as TrackSource) : "periodic",
      dev,
    });
  }
  points.sort((a, b) => a.ms - b.ms);
  return { stepSec: 0, truncated: false, devices, points };
}

/**
 * Extrait les trajets (étapes « move » de stepsOf) à partir des positions déjà gardées,
 * du plus récent au plus ancien. Aucune nouvelle collecte, aucune recherche d'adresse.
 */
export function tripsFromTrack(
  track: Track,
  opts: { cadenceSec: number | null; zones: readonly ZoneRef[] },
): TripSummary[] {
  const gapMs = gapThresholdMs(track.stepSec, opts.cadenceSec);
  const zoneAt = (p: LatLng) => {
    const place = placeOf(p, opts.zones);
    return place?.kind === "inside" ? place.zone : null;
  };
  const out: TripSummary[] = [];
  for (const g of byDevice(track)) {
    const steps = stepsOf(g.points, { gapMs, zones: opts.zones });
    for (const s of steps) {
      if (s.kind !== "move" || s.path.length < 2) continue;
      const start = s.path[0];
      const end = s.path[s.path.length - 1];
      out.push({
        key: `trip-${g.device ?? "0"}-${s.from}`,
        day: dayKeyOf(new Date(s.from)),
        from: s.from,
        to: s.to,
        ms: s.ms,
        distanceM: pathDistanceM(s.path),
        fromZone: zoneAt(start),
        toZone: zoneAt(end),
        path: s.path,
        device: g.device,
      });
    }
  }
  return out.sort((a, b) => (a.from < b.from ? 1 : -1));
}
