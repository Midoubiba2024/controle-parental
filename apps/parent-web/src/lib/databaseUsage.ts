/* =============================================================================
   Jauge de la base — place prise sur le serveur (migration 0111, fonction
   public.database_usage). Module PUR : aucun import à l'exécution ; essais :
   scripts/test-logic-jauge.mjs.

   Le serveur rend, à un adulte de la famille seulement :
     - database_bytes : la taille de TOUTE la base, comme l'hébergeur la compte ;
     - limit_bytes    : la place offerte par l'hébergeur (500 Mo dans l'offre
                        gratuite) — une constante documentée, un repère, pas une garantie ;
     - family         : la part, estimée, des gros historiques de CETTE famille
                        (jamais rien d'une autre famille).
   Ici : ce que l'application parent en dit. Attention à 70 % de la limite, alerte à 85 %.
   Une réponse absente ou incomplète ne donne jamais de chiffre : la jauge ne s'affiche pas.
   ============================================================================= */

/** À partir de cette part de la limite : « à surveiller ». */
export const DATABASE_ATTENTION = 0.7;
/** À partir de cette part de la limite : « presque plein ». */
export const DATABASE_ALERT = 0.85;

/** 1 Mo = 1 048 576 octets : l'unité dans laquelle l'hébergeur compte sa limite. */
const MEGABYTE = 1024 * 1024;

/** Les gros historiques d'une famille, dans l'ordre où ils sont affichés. */
export const DATABASE_PARTS = ["locations", "sos_photos", "web", "messages", "attachments"] as const;
export type DatabasePart = (typeof DATABASE_PARTS)[number];

export type DatabaseLevel = "ok" | "attention" | "alert";

export interface DatabaseUsage {
  /** Taille de toute la base, en octets. */
  usedBytes: number;
  /** Place offerte par l'hébergeur, en octets. */
  limitBytes: number;
  /** Lot B6 : estimation des données vivantes (optionnelle sur serveur antérieur à 0113). */
  liveBytes?: number;
  /** Lot B6 / B3 : poids des pièces jointes de la famille et plafond (optionnels). */
  attachmentsBytes?: number;
  attachmentsLimitBytes?: number;
  /** Part de chaque historique de la famille, en octets ; absente si le serveur ne l'a pas donnée. */
  family: Partial<Record<DatabasePart, number>>;
}

const bytes = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** Ce que le serveur a rendu, ou null si ce n'est pas une mesure (fonction absente, réponse vide ou incomplète). */
export function parseDatabaseUsage(raw: unknown): DatabaseUsage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const usedBytes = bytes(r.database_bytes);
  const limitBytes = bytes(r.limit_bytes);
  if (usedBytes === null || limitBytes === null || limitBytes === 0) return null;
  const given = typeof r.family === "object" && r.family !== null ? (r.family as Record<string, unknown>) : {};
  const family: DatabaseUsage["family"] = {};
  for (const part of DATABASE_PARTS) {
    const size = bytes(given[part]);
    if (size !== null) family[part] = size;
  }
  const liveBytes = bytes(r.live_bytes);
  const attachmentsBytes = bytes(r.attachments_bytes);
  const attachmentsLimitBytes = bytes(r.attachments_limit_bytes);
  return {
    usedBytes,
    limitBytes,
    ...(liveBytes !== null ? { liveBytes } : {}),
    ...(attachmentsBytes !== null ? { attachmentsBytes } : {}),
    ...(attachmentsLimitBytes !== null && attachmentsLimitBytes > 0 ? { attachmentsLimitBytes } : {}),
    family,
  };
}

/**
 * Mo entiers, arrondis vers le BAS : avec le pourcentage (lui aussi arrondi vers le bas),
 * l'écran n'annonce jamais un seuil qui n'est pas atteint.
 */
export const megabytes = (size: number): number => Math.floor(size / MEGABYTE);

/** Part de la limite déjà utilisée (peut dépasser 1). */
export const usageRatio = (u: DatabaseUsage): number => u.usedBytes / u.limitBytes;

/** Pourcentage entier, arrondi vers le bas : « 70 % » ne s'écrit qu'à 70 % atteints. */
export const usagePercent = (u: DatabaseUsage): number => Math.floor(usageRatio(u) * 100);

export function usageLevel(u: DatabaseUsage): DatabaseLevel {
  const ratio = usageRatio(u);
  return ratio >= DATABASE_ALERT ? "alert" : ratio >= DATABASE_ATTENTION ? "attention" : "ok";
}

/** Longueur de la barre, de 0 à 100 : une base qui déborde remplit la barre, sans en sortir. */
export const usageBar = (u: DatabaseUsage): number => Math.min(100, Math.max(0, usageRatio(u) * 100));

/** Une part de la famille : rien, moins de 1 Mo, ou des Mo entiers. */
export type PartSize = { kind: "none" } | { kind: "under" } | { kind: "size"; megabytes: number };

/** Les parts que le serveur a données, dans l'ordre d'affichage. */
export function familyParts(u: DatabaseUsage): { part: DatabasePart; size: PartSize }[] {
  return DATABASE_PARTS.flatMap((part) => {
    const size = u.family[part];
    if (size === undefined) return [];
    return [{ part, size: size === 0 ? { kind: "none" as const } : size < MEGABYTE ? { kind: "under" as const } : { kind: "size" as const, megabytes: megabytes(size) } }];
  });
}
