import type { AppUsage } from "./observation";

/* =============================================================================
   LOT 33 — « Ouvertures d'apps » (page Temps d'écran). La tuile et la fenêtre
   qui la détaille passent par ce même calcul : la somme des lignes listées est
   toujours le chiffre de la tuile.
   ============================================================================= */

export interface AppLaunches {
  /** Applications ouvertes au moins une fois, de la plus à la moins ouverte. */
  rows: AppUsage[];
  /** Somme des ouvertures de ces lignes. */
  total: number;
}

/**
 * À partir de byApp() (lib/observation.ts), sans modifier la liste reçue. À
 * égalité d'ouvertures : la plus longue durée, puis le nom affiché (`nameOf`) ;
 * le nom de paquet départage deux applications de même nom.
 */
export function appLaunches(apps: readonly AppUsage[], nameOf: (a: AppUsage) => string): AppLaunches {
  const rows = apps.filter((a) => a.launches > 0).sort((a, b) =>
    b.launches - a.launches || b.ms - a.ms
    || nameOf(a).localeCompare(nameOf(b)) || a.packageName.localeCompare(b.packageName));
  return { rows, total: rows.reduce((s, a) => s + a.launches, 0) };
}
