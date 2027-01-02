import { useMemo, type CSSProperties } from "react";
import { supabase } from "./supabase";
import type { Child } from "./types";

/* =============================================================================
   Identité visuelle de chaque enfant (couleur + dessin, sans photo dans ce lot).
   Emploie exactement les mêmes noms, types et encres AA que `childIdentity.ts`
   de la branche `lot-ap/3-serveur-enfant`, afin de s'y brancher sans conflit.
   ============================================================================= */

// Clés communes avec Look et Avatar (appli enfant). Encres pour fond clair puis sombre.
export const identityColors = {
  AMANA: ["#924125", "#FFB89C"],
  PRINCESS: ["#942956", "#FFADD3"],
  OCEAN: ["#035B87", "#83D7FF"],
  FOREST: ["#226341", "#8FE3AC"],
  STARRY_NIGHT: ["#544398", "#C7BCFF"],
} as const;

export type IdentityColor = keyof typeof identityColors;
export type ChildAvatar = "UNICORN" | "DOLPHIN" | "FOX" | "MOON";

export interface ChildIdentity {
  child_id: string;
  color: IdentityColor;
  avatar: ChildAvatar;
  jpeg_base64: string | null;
  revision: string;
}

const COLOR_ORDER: readonly IdentityColor[] = ["PRINCESS", "OCEAN", "FOREST", "STARRY_NIGHT", "AMANA"];
const AVATAR_ORDER: readonly ChildAvatar[] = ["UNICORN", "DOLPHIN", "FOX", "MOON"];

const SOFT_BG: Record<IdentityColor, readonly [string, string]> = {
  AMANA: ["#FAEDE6", "rgba(255, 184, 156, 0.14)"],
  PRINCESS: ["#FCEBF3", "rgba(255, 173, 211, 0.14)"],
  OCEAN: ["#E6F4FB", "rgba(131, 215, 255, 0.14)"],
  FOREST: ["#E7F5EC", "rgba(143, 227, 172, 0.14)"],
  STARRY_NIGHT: ["#EFEBF9", "rgba(199, 188, 255, 0.14)"],
};

const SOFT_BORDER: Record<IdentityColor, readonly [string, string]> = {
  AMANA: ["#E5C3B3", "rgba(255, 184, 156, 0.42)"],
  PRINCESS: ["#E8B7CE", "rgba(255, 173, 211, 0.42)"],
  OCEAN: ["#B0D9ED", "rgba(131, 215, 255, 0.42)"],
  FOREST: ["#B4DFC3", "rgba(143, 227, 172, 0.42)"],
  STARRY_NIGHT: ["#CCC3EB", "rgba(199, 188, 255, 0.42)"],
};

export function isIdentityColor(v: unknown): v is IdentityColor {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(identityColors, v);
}

export function isChildAvatar(v: unknown): v is ChildAvatar {
  return v === "UNICORN" || v === "DOLPHIN" || v === "FOX" || v === "MOON";
}

/** Identité de repli stable tant que la RPC `child_identity` n'a pas encore répondu. */
export function defaultIdentityFor(child: Pick<Child, "id">, index: number): ChildIdentity {
  const safeIdx = Math.max(0, index);
  return {
    child_id: child.id,
    color: COLOR_ORDER[safeIdx % COLOR_ORDER.length],
    avatar: AVATAR_ORDER[safeIdx % AVATAR_ORDER.length],
    jpeg_base64: null,
    revision: "local",
  };
}

/** Variables CSS portées par tout bloc/bouton lié à un enfant (clair et sombre, contraste AA). */
export function childColorVars(color: IdentityColor): CSSProperties {
  const [inkLight, inkDark] = identityColors[color];
  const [bgLight, bgDark] = SOFT_BG[color];
  const [bdLight, bdDark] = SOFT_BORDER[color];
  return {
    "--child-ink-light": inkLight,
    "--child-ink-dark": inkDark,
    "--child-bg-light": bgLight,
    "--child-bg-dark": bgDark,
    "--child-bd-light": bdLight,
    "--child-bd-dark": bdDark,
  } as CSSProperties;
}

const identityCache = new Map<string, ChildIdentity>();
// Si la RPC n'est pas encore déployée côté serveur, on évite de la rappeler inutilement.
let rpcUnavailable = false;

/**
 * Lecteur prêt à brancher sur la RPC `child_identity` (lot-ap/3-serveur-enfant).
 * Non appelé tant que la RPC n'est pas déployée pour éviter tout appel réseau
 * inutile ou hors périmètre de l'enfant affiché.
 */
export async function fetchChildIdentity(childId: string): Promise<ChildIdentity | null> {
  if (rpcUnavailable) return null;
  try {
    const { data, error } = await supabase.rpc("child_identity", { p_child: childId });
    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") rpcUnavailable = true;
      return null;
    }
    const row = data as Partial<ChildIdentity> | null;
    if (!row || !isIdentityColor(row.color) || !isChildAvatar(row.avatar)) return null;
    const identity: ChildIdentity = {
      child_id: childId,
      color: row.color,
      avatar: row.avatar,
      jpeg_base64: typeof row.jpeg_base64 === "string" ? row.jpeg_base64 : null,
      revision: typeof row.revision === "string" ? row.revision : "",
    };
    identityCache.set(childId, identity);
    return identity;
  } catch {
    return null;
  }
}

/**
 * Identité visuelle (couleur + dessin) de chaque enfant de la famille.
 * Repli déterministe immédiat ; réutilise automatiquement toute identité
 * chargée dans `identityCache` une fois `lot-ap/3-serveur-enfant` fusionné.
 */
export function useChildrenIdentities(children: readonly Child[]): ReadonlyMap<string, ChildIdentity> {
  return useMemo(() => {
    const map = new Map<string, ChildIdentity>();
    children.forEach((child, index) => {
      map.set(child.id, identityCache.get(child.id) ?? defaultIdentityFor(child, index));
    });
    return map;
  }, [children]);
}
