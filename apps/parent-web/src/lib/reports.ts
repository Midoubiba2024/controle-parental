import type { DeviceReportState } from "./types";
// LOT 17 (#40, #37) — Fréquence des relevés, position périodique, fraîcheur de
// l'état affiché. Logique PURE (aucune dépendance : testée par
// scripts/check-reports.mjs).
//
// Un « relevé » = temps d'écran agrégé, applications, journal d'appels
// (métadonnées, si activé) et état de l'appareil. Le parent choisit sa
// fréquence ; le SOS (instantané) et les commandes (~15 s : « Faire sonner »,
// messages, pause, verrouillage…) n'y sont JAMAIS soumis.

/** Choix proposés (minutes) — les mêmes pour les relevés et la position. */
export const CADENCE_CHOICES: readonly number[] = [1, 5, 15, 30, 45, 60];

/** Bornes du serveur (0057 : CHECK + RPC). */
export const REPORT_MIN_MINUTES = 1;
export const REPORT_MAX_MINUTES = 240;
export const REPORT_DEFAULT_MINUTES = 15;

/** Position périodique : 60..21600 s (0057). Personnalisé en minutes : 1..360. */
export const LOCATION_MIN_SEC = 60;
export const LOCATION_MAX_SEC = 21_600;
export const LOCATION_DEFAULT_SEC = 900;
/** Sous ce seuil, la console avertit : batterie sollicitée. */
export const LOCATION_BATTERY_WARN_SEC = 300;

export type Consumption = "low" | "medium" | "high";

/** Indication de consommation (batterie, données) pour une fréquence en minutes. */
export function consumptionOf(minutes: number): Consumption {
  if (minutes < 5) return "high";
  if (minutes < 15) return "medium";
  return "low";
}

/** Entier dans les bornes ? (aucune valeur approximative n'est envoyée au serveur) */
export function isValidMinutes(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

/** Saisie libre « Personnalisé » → minutes, ou null si invalide. */
export function parseCustomMinutes(text: string, min: number, max: number): number | null {
  const clean = text.trim();
  if (!/^\d{1,4}$/.test(clean)) return null;
  const n = Number(clean);
  return isValidMinutes(n, min, max) ? n : null;
}

/** Fréquence affichée par défaut tant qu'aucun réglage n'est enregistré. */
export function reportIntervalOf(row: { interval_min: number } | null | undefined): number {
  const v = row?.interval_min;
  return typeof v === "number" && isValidMinutes(v, REPORT_MIN_MINUTES, REPORT_MAX_MINUTES) ? v : REPORT_DEFAULT_MINUTES;
}

/** Secondes de la position → minutes affichées (arrondi), et l'inverse. */
export const secToMinutes = (sec: number): number => Math.max(1, Math.round(sec / 60));
export const minutesToSec = (minutes: number): number => minutes * 60;

/** Au-delà, un relevé attendu est « en retard » (supervision arrêtée, téléphone éteint, réseau…). */
export const REPORT_LATE_SLACK_MS = 3 * 60_000;

export interface ReportTiming {
  /** Date du dernier relevé COMPLET, ou null. */
  lastAt: string | null;
  /** Heure prévue du suivant (ms), ou null s'il est en retard / inconnu. */
  nextAtMs: number | null;
  /** Le relevé suivant aurait dû arriver (plus la marge) et n'est pas là. */
  late: boolean;
}

/**
 * « Dernier relevé il y a 2 min · prochain vers 14 h 35 ». [readAtMs] : heure de
 * LECTURE des relevés (jamais l'horloge de la page qui avance seule).
 */
export function reportTiming(lastFullAt: string | null, intervalMinutes: number, readAtMs: number | null): ReportTiming {
  const last = lastFullAt ? Date.parse(lastFullAt) : NaN;
  if (Number.isNaN(last) || readAtMs == null) return { lastAt: null, nextAtMs: null, late: false };
  const next = last + intervalMinutes * 60_000;
  const late = readAtMs > next + REPORT_LATE_SLACK_MS;
  return { lastAt: lastFullAt, nextAtMs: late ? null : next, late };
}

/* --- LOT 30 — « Direct » : la console est ouverte sur l'enfant ---------------------------
   La console envoie un battement toutes les 30 s (parent_watch_beat, 0093) ; tant qu'il est
   valable, le téléphone envoie son relevé environ chaque minute. Les âges se mesurent à
   l'heure du SERVEUR rendue par le battement : ni l'horloge du téléphone ni celle du
   navigateur ne changent ce que dit la pastille. */

/** Intervalle des battements (chacun est valable 90 s : durée fixée par le serveur). */
export const BEAT_MS = 30_000;
/** Sans geste du parent pendant ce temps, le battement s'arrête ; il reprend au premier geste. */
export const DIRECT_IDLE_MS = 10 * 60_000;
/** Fréquence des relevés en direct (minutes). */
export const DIRECT_INTERVAL_MINUTES = 1;

export interface BeatDevice {
  device_id: string;
  last_report_at: string | null;
  last_seen_at: string | null;
  /** L'appli enfant a déclaré qu'elle connaît le mode direct (0093) ; null = pas (encore). */
  direct_ack_at?: string | null;
}
/** Réponse de parent_watch_beat : téléphones ACTIFS de l'enfant, à l'heure du serveur. */
export interface Beat { valid_ms: number; server_now: string; devices: BeatDevice[] }

/** Réponse du battement, ou null si elle est vide ou d'une autre forme (serveur sans la fonction). */
export function parseBeat(data: unknown): Beat | null {
  const b = data as Partial<Beat> | null | undefined;
  return b && typeof b.valid_ms === "number" && typeof b.server_now === "string"
    && !Number.isNaN(Date.parse(b.server_now)) && Array.isArray(b.devices) ? b as Beat : null;
}

export interface DirectState {
  /** « off » : rien à dire (pas de réponse, serveur sans le mode direct) ; « paused » : aucun geste depuis 10 min. */
  phase: "off" | "on" | "paused";
  beat: Beat | null;
  /** Réception du dernier battement (horloge du navigateur) : sert seulement à le périmer. */
  receivedAt: number;
  /** Début de ce direct (heure du serveur, ms). */
  since: number;
  /** Téléphones qui avaient déjà donné signe de vie depuis ce début au battement PRÉCÉDENT. */
  alive: readonly string[];
}
export const DIRECT_OFF: DirectState = { phase: "off", beat: null, receivedAt: 0, since: 0, alive: [] };
export const DIRECT_PAUSED: DirectState = { ...DIRECT_OFF, phase: "paused" };

const timeOf = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : NaN);

/** Nouveau battement. Le direct continue si le précédent était encore valable ; sinon il commence. */
export function afterBeat(prev: DirectState, beat: Beat, receivedAt: number): DirectState {
  const now = Date.parse(beat.server_now);
  const before = prev.beat && now - Date.parse(prev.beat.server_now) <= prev.beat.valid_ms ? prev.beat : null;
  if (!before) return { phase: "on", beat, receivedAt, since: now, alive: [] };
  const alive = before.devices
    .filter((d) => timeOf(d.last_seen_at) > prev.since || timeOf(d.last_report_at) > prev.since)
    .map((d) => d.device_id);
  return { phase: "on", beat, receivedAt, since: prev.since, alive };
}

/** Battement périmé (réseau du parent coupé, page restée cachée) : on ne dit plus rien du direct. */
export function expireDirect(d: DirectState, nowMs: number): DirectState {
  return d.phase === "on" && d.beat && nowMs - d.receivedAt <= d.beat.valid_ms ? d : DIRECT_OFF;
}

/* --- Observation n° 2 du 27/12/2026 — relève rapide des commandes sur TOUTES les pages -------
   Le téléphone relève ses commandes toutes les 3 s, au lieu de 15, tant que le battement le
   demande (p_fast). Avant : seulement sur « Règles d'accès ». « Actualiser » est sur toutes les
   pages : la relève rapide est donc demandée partout, mais seulement tant que le parent est
   ACTIF (un geste il y a moins de 2 minutes), pour la batterie de l'enfant. Sur « Règles
   d'accès », rien ne change : elle dure tant que le direct n'est pas en pause.
   Tout est décidé ici, sans horloge propre : lib/watchBeat.ts ne fait qu'exécuter. */

/** Hors de « Règles d'accès » : sans geste depuis ce temps, le battement ne demande plus la relève rapide. */
export const FAST_IDLE_MS = 2 * 60_000;
/** Envois rapprochés (deux boutons de suite) : un battement « à l'envoi » toutes les 5 s au plus. */
export const SEND_BEAT_GAP_MS = 5_000;

export interface BeatMemo {
  /** Dernier signe du parent : geste, ouverture, retour au premier plan ou envoi (horloge du navigateur, ms). */
  activityAt: number;
  /** Dernier battement PARTI, même resté sans réponse (ms) ; null : aucun. */
  sentAt: number | null;
  /** Ce battement demandait la relève rapide. */
  sentFast: boolean;
  /** 10 minutes sans geste : plus aucun battement ne part. */
  paused: boolean;
}
export const newBeatMemo = (nowMs: number): BeatMemo => ({ activityAt: nowMs, sentAt: null, sentFast: false, paused: false });

/**
 * « timer » : les 30 s sont passées ; « wake » : ouverture, autre enfant, retour au premier plan ;
 * « gesture » : geste du parent, ou entrée dans « Règles d'accès » ; « send » : quelque chose part
 * vers le téléphone.
 */
export type BeatWhy = "timer" | "wake" | "gesture" | "send";

/**
 * Que faire à l'instant [nowMs] ? [memo] est mis à jour.
 *  - null : rien (le battement suivant part à son heure) ;
 *  - « pause » : 10 minutes sans geste, plus de battement jusqu'au prochain geste ;
 *  - { fast } : un battement part MAINTENANT, avec ou sans relève rapide.
 * Un geste ou un envoi ne fait partir un battement que s'il change quelque chose pour le
 * téléphone : reprise après une pause, relève rapide retombée, ou (envoi) dernier battement
 * vieux de plus de 5 s — le téléphone garde ainsi sa relève rapide 90 s à partir de l'envoi.
 */
export function nextBeat(memo: BeatMemo, why: BeatWhy, nowMs: number, rulesPage: boolean): { fast: boolean } | "pause" | null {
  if (why !== "timer") {
    const due = why === "wake" || memo.paused || !memo.sentFast
      || (why === "send" && (memo.sentAt == null || nowMs - memo.sentAt >= SEND_BEAT_GAP_MS));
    memo.activityAt = nowMs;
    if (!due) return null;
  }
  if (nowMs - memo.activityAt >= DIRECT_IDLE_MS) {
    memo.paused = true;
    return "pause";
  }
  const fast = rulesPage || nowMs - memo.activityAt < FAST_IDLE_MS;
  memo.paused = false;
  memo.sentAt = nowMs;
  memo.sentFast = fast;
  return { fast };
}

/**
 * Un relevé est-il arrivé depuis notre dernière lecture ? Deux ÂGES sont comparés, chacun
 * mesuré par une seule horloge : celui du relevé (serveur), celui de la lecture (navigateur).
 * Dans le doute (temps du réseau), la réponse est oui : une relecture de trop, jamais un
 * relevé oublié. Reconnu à l'accusé du relevé, jamais à une nouvelle ligne d'état : un
 * relevé sans changement n'en crée pas. Rien de lu, ou lecture en échec (null) : oui, tout est
 * à lire (une lecture déjà en cours n'est pas doublée, lib/observation.ts).
 */
export function hasNewReport(beat: Beat, readAtMs: number | null, receivedAtMs: number): boolean {
  if (readAtMs == null) return true;
  const now = Date.parse(beat.server_now);
  return beat.devices.some((d) => now - timeOf(d.last_report_at) < receivedAtMs - readAtMs);
}

/** « none » : rien à dire du direct, la pastille parle du prochain relevé. */
export type DirectView = "none" | "live" | "waiting" | "silent" | "too_old" | "paused";

/**
 * Ce que l'on peut dire du direct pour un téléphone, sans rien supposer :
 *  - « live » : un relevé est arrivé depuis l'ouverture, et le suivant n'est pas en retard ;
 *  - « waiting » : demandé, rien reçu depuis l'ouverture ;
 *  - « silent » : des relevés arrivaient, plus rien depuis (veille, réseau : cause inconnue) ;
 *  - « too_old » : l'appli n'a pas déclaré qu'elle connaît le mode direct ALORS que le
 *    téléphone a donné signe de vie depuis l'ouverture (vu au battement précédent : elle a
 *    eu le temps de le faire). Jamais déduit d'une absence de relevé.
 */
export function directView(d: DirectState, deviceId: string): DirectView {
  if (d.phase === "paused") return "paused";
  const dev = beatDevice(d, deviceId);
  if (!d.beat || !dev) return "none";
  if (dev.direct_ack_at === null) return d.alive.includes(deviceId) ? "too_old" : "waiting";
  if (!(timeOf(dev.last_report_at) > d.since)) return "waiting";
  return reportTiming(dev.last_report_at, DIRECT_INTERVAL_MINUTES, Date.parse(d.beat.server_now)).late ? "silent" : "live";
}

const beatDevice = (d: DirectState, deviceId: string): BeatDevice | undefined =>
  (d.phase === "on" ? d.beat?.devices.find((x) => x.device_id === deviceId) : undefined);

export interface PillState {
  /** Dernier relevé, à l'heure du NAVIGATEUR (ms) : « il y a … » reste juste même s'il est mal réglé. */
  reportAtMs: number;
  /** Pastille verte : ce qui est à l'écran est à jour. */
  fresh: boolean;
  /** Ce que dit la seconde ligne ; « soon » : l'heure prévue est passée, on n'annonce plus d'heure. */
  line: Exclude<DirectView, "none"> | "next" | "soon" | "late";
  /** Heure prévue, seulement avec « next ». */
  nextAtMs: number | null;
}

/**
 * Pastille d'un téléphone qui a déjà envoyé un relevé complet ([lastAt]). Tant qu'un battement
 * est valable, tout se calcule avec SES deux heures (serveur) : dernier relevé et heure de la
 * réponse. Sinon, comme avant : [lastAt], à l'heure de LECTURE des données ([readAtMs]).
 */
export function pillState(d: DirectState, deviceId: string, lastAt: string, intervalMinutes: number, readAtMs: number, nowMs: number): PillState {
  const view = directView(d, deviceId);
  const dev = beatDevice(d, deviceId);
  const last = dev?.last_report_at ?? lastAt;
  const serverNow = d.beat && dev?.last_report_at ? Date.parse(d.beat.server_now) : null;
  const timing = reportTiming(last, intervalMinutes, serverNow ?? readAtMs);
  const reportAtMs = serverNow == null ? Date.parse(last) : d.receivedAt - (serverNow - Date.parse(last));
  // Relevé chaque minute demandé depuis trop longtemps pour rien : ce n'est plus « à jour ».
  const asked = view === "waiting" && d.beat
    ? reportTiming(new Date(d.since).toISOString(), DIRECT_INTERVAL_MINUTES, Date.parse(d.beat.server_now)).late : false;
  // Sans battement valable (pause, réseau du parent coupé), les données à l'écran vieillissent.
  const aged = serverNow == null && reportTiming(last, intervalMinutes, nowMs).late;
  const fresh = view === "live" || (view !== "silent" && !asked && !timing.late && !aged);
  if (view !== "none") return { reportAtMs, fresh, line: view, nextAtMs: null };
  if (timing.nextAtMs == null) return { reportAtMs, fresh, line: "late", nextAtMs: null };
  return timing.nextAtMs > nowMs
    ? { reportAtMs, fresh, line: "next", nextAtMs: timing.nextAtMs } : { reportAtMs, fresh, line: "soon", nextAtMs: null };
}

/** Un relevé réécrit le temps d'écran de ces derniers jours (MetricsCollector, daysBack). */
export const REPORT_DAYS = 3;

/** Jours relus ([fresh], à partir de [since]) à la place des mêmes jours déjà affichés. */
export function mergeRecentDays<T extends { day: string }>(shown: readonly T[], fresh: readonly T[], since: string): T[] {
  return [...fresh, ...shown.filter((r) => r.day < since)];
}

/** Arrivée sur le serveur (created_at) la plus récente des lignes déjà lues ; "" si inconnue. */
export function newestArrival(rows: readonly { created_at?: string }[]): string {
  return rows.reduce((max, r) => (r.created_at && r.created_at > max ? r.created_at : max), "");
}

/** Lignes nouvelles en tête des lignes déjà lues, sans doublon, [max] au plus. */
export function mergeNewest<T extends { id: string }>(known: readonly T[], fresh: readonly T[], max: number): T[] {
  const ids = new Set(fresh.map((r) => r.id));
  return [...fresh, ...known.filter((r) => !ids.has(r.id))].slice(0, max);
}

/** Au-delà, l'état des autorisations affiché est daté (« état d'il y a 47 min — Actualiser »). */
export const STATUS_STALE_MS = 5 * 60_000;

/** Âge de l'état affiché (ligne la plus récente, même réduite) à l'heure de lecture. */
export function statusAge(signalAt: string | null | undefined, readAtMs: number | null): { ageMs: number | null; stale: boolean } {
  const at = signalAt ? Date.parse(signalAt) : NaN;
  if (Number.isNaN(at) || readAtMs == null) return { ageMs: null, stale: false };
  const ageMs = Math.max(0, readAtMs - at);
  return { ageMs, stale: ageMs >= STATUS_STALE_MS };
}

/** Clés d'autorisation suivies par la bannière (colonnes device_status.perm_*). */
export const PERMISSION_KEYS = ["perm_usage_access", "perm_overlay", "perm_notifications", "perm_location"] as const;
export type PermissionKey = (typeof PERMISSION_KEYS)[number];

/**
 * #37 — Autorisation « pas encore accordée » (installation en cours) ou « retirée »
 * (accordée puis retirée) ? Retirée si une ligne PLUS ANCIENNE du même appareil la
 * disait accordée (fenêtre : les lignes lues). [everGranted] : autorisations vues
 * accordées au moins une fois (latestStatusPerDevice).
 */
export function permissionLoss(key: PermissionKey, everGranted: readonly string[] | undefined): "not_yet" | "removed" {
  return everGranted?.includes(key) ? "removed" : "not_yet";
}

/** Suivi de « Actualiser maintenant » : relève rapide de la commande (le rythme des autres commandes), bornée. */
export const REFRESH_POLL_MS = 2_000;
export const REFRESH_GIVE_UP_MS = 90_000;

/** Fréquence d'une appli d'avant le LOT 17 (aucun accusé) : relevé horaire. */
export const LEGACY_INTERVAL_MINUTES = 60;

/**
 * Revue B2 — autorisations vues accordées au moins une fois : union de ce que dit
 * le SERVEUR (device_report_state, depuis l'appairage, insensible à la fenêtre de
 * lecture) et des lignes lues (serveur sans la migration 0060).
 */
export function grantedEver(
  rowsBased: readonly string[] | undefined,
  server: { granted_usage_access: boolean; granted_overlay: boolean; granted_notifications: boolean; granted_location: boolean } | null | undefined,
): string[] {
  const out = new Set(rowsBased ?? []);
  if (server?.granted_usage_access) out.add("perm_usage_access");
  if (server?.granted_overlay) out.add("perm_overlay");
  if (server?.granted_notifications) out.add("perm_notifications");
  if (server?.granted_location) out.add("perm_location");
  return [...out].sort();
}

/** Dernier relevé RÉUSSI : ligne d'état complète ou accusé (relevé sans changement, 0060). */
export function lastReportAt(fullCapturedAt: string | null | undefined, ackedAt: string | null | undefined): string | null {
  const a = fullCapturedAt ? Date.parse(fullCapturedAt) : NaN;
  const b = ackedAt ? Date.parse(ackedAt) : NaN;
  if (Number.isNaN(a) && Number.isNaN(b)) return null;
  if (Number.isNaN(b) || (!Number.isNaN(a) && a >= b)) return fullCapturedAt ?? null;
  return ackedAt ?? null;
}

/**
 * Revue N2 — la fréquence demandée est-elle appliquée par le téléphone ?
 * `applied` : accusée par l'appareil (null = appli d'avant le LOT 17 ou pas encore).
 * Le retard se juge sur la fréquence APPLIQUÉE, jamais sur celle demandée.
 */
export function cadenceApplication(requested: number, applied: number | null | undefined): {
  state: "applied" | "pending"; effective: number;
} {
  if (applied != null && applied === requested) return { state: "applied", effective: applied };
  return { state: "pending", effective: applied ?? LEGACY_INTERVAL_MINUTES };
}

/**
 * Revue N5 — la fréquence de POSITION demandée est-elle appliquée par CHAQUE
 * appareil actif ? Uniquement sur accusé (device_location_ack, 0061) : une appli
 * plus ancienne applique au moins 5 min sans accuser → « en attente ».
 * null : rien à juger (pas d'appareil actif, ou états illisibles).
 */
export function locationCadenceApplication(
  requestedSec: number,
  activeDeviceIds: readonly string[],
  states: readonly Pick<DeviceReportState, "device_id" | "applied_location_interval_sec">[] | null,
): "applied" | "pending" | null {
  if (states == null || activeDeviceIds.length === 0) return null;
  return activeDeviceIds.every((id) =>
    states.find((r) => r.device_id === id)?.applied_location_interval_sec === requestedSec)
    ? "applied" : "pending";
}
