import { serviceOfPackage, type ServiceKind } from "./knownServices";
import type { UsageDaily } from "./types";

/* =============================================================================
   Observation n° 14 — « Réseaux sociaux et vidéo, jour par jour » (page
   Applications). Logique PURE : un seul import d'exécution, la liste des services
   connus (lib/knownServices.ts). Testée par scripts/test-logic-reseaux-video.mjs.

   Rien de nouveau n'est relevé : le tableau range autrement le temps d'écran déjà
   remonté par le téléphone (durée, ouvertures et dernière utilisation par
   application et par jour). JAMAIS ce qui a été regardé dans l'application.
   ============================================================================= */

/**
 * Type « réseaux sociaux » ou « vidéo » d'une application, ou null si elle n'est ni
 * l'un ni l'autre. La liste de l'application parent passe AVANT le type déclaré
 * par l'application sur le téléphone (souvent absent ou inexact) ; `listed` dit
 * d'où vient le type.
 */
export function socialVideoKind(packageName: string, category: string | null): { kind: ServiceKind; listed: boolean } | null {
  const known = serviceOfPackage(packageName);
  if (known) return { kind: known.kinds[0], listed: true };
  return category === "social" || category === "video" ? { kind: category, listed: false } : null;
}

export interface SocialVideoApp {
  packageName: string;
  label: string | null;
  kind: ServiceKind;
  /** Vrai : application de la liste des services connus ; faux : type déclaré sur le téléphone. */
  listed: boolean;
  ms: number;
  launches: number;
  /** Dernière utilisation relevée ce jour-là (tous appareils) ; null si le téléphone ne l'a pas donnée. */
  lastUsedAt: string | null;
}

export interface SocialVideoDay {
  day: string;              // YYYY-MM-DD, jour du téléphone de l'enfant
  apps: SocialVideoApp[];   // de la plus longue durée à la plus courte
  ms: number;               // somme des durées des lignes
  launches: number;         // somme des ouvertures des lignes
}

/**
 * Applications de réseaux sociaux et de vidéo utilisées entre [fromDay] et [toDay]
 * (compris), jour par jour, du plus récent au plus ancien. Les relevés de plusieurs
 * appareils s'additionnent. Une application ni ouverte ni utilisée ce jour-là n'a pas
 * de ligne ; un jour sans ligne n'apparaît pas.
 */
export function socialVideoDays(usage: readonly UsageDaily[], fromDay: string, toDay: string): SocialVideoDay[] {
  const days = new Map<string, Map<string, SocialVideoApp>>();
  for (const u of usage) {
    if (u.day < fromDay || u.day > toDay) continue;
    const type = socialVideoKind(u.package_name, u.category);
    if (!type) continue;
    let apps = days.get(u.day);
    if (!apps) { apps = new Map(); days.set(u.day, apps); }
    const app: SocialVideoApp = apps.get(u.package_name) ?? {
      packageName: u.package_name, label: u.app_label, ...type, ms: 0, launches: 0, lastUsedAt: null,
    };
    app.ms += Math.max(0, u.total_foreground_ms);
    app.launches += Math.max(0, u.launch_count);
    if (!app.label && u.app_label) app.label = u.app_label;
    if (u.last_used_at && (!app.lastUsedAt || Date.parse(u.last_used_at) > Date.parse(app.lastUsedAt))) app.lastUsedAt = u.last_used_at;
    apps.set(u.package_name, app);
  }
  return [...days.entries()]
    .map(([day, apps]) => {
      const rows = [...apps.values()].filter((a) => a.ms > 0 || a.launches > 0)
        .sort((a, b) => b.ms - a.ms || b.launches - a.launches || a.packageName.localeCompare(b.packageName));
      return { day, apps: rows, ms: rows.reduce((s, a) => s + a.ms, 0), launches: rows.reduce((s, a) => s + a.launches, 0) };
    })
    .filter((d) => d.apps.length > 0)
    .sort((a, b) => (a.day < b.day ? 1 : -1));
}
