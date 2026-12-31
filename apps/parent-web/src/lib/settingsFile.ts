import { errorMessage } from "../i18n";
import { downloadFile, slug } from "./childExport";
import { supabase } from "./supabase";
import type { Child } from "./types";

/* =============================================================================
   Réglages d'un enfant enregistrés dans un fichier, puis remis (0103). Le fichier reste
   sur l'appareil du parent. Le serveur vérifie tout et applique tout ou rien ; ici, on
   lit seulement de quoi montrer au parent ce qu'il s'apprête à remettre.
   ============================================================================= */

const FORMAT = "controle-parental/reglages";
/** Plus grand que tout fichier réel, plus petit que ce que le serveur accepte. */
export const SETTINGS_FILE_MAX = 900_000;

export type Settings = Record<string, unknown>;
export interface SettingsFile {
  child: string;
  savedAt: string | null;
  settings: Settings;
  counts: { apps: number; sites: number; schedules: number; places: number };
}

/** Nombre d’autorisations de la sauvegarde, null si elle ne rétablit pas le mode strict. */
export function strictSiteCount({ filter, sites }: Settings): number | null {
  if (!filter || typeof filter !== "object" || !("whitelist_only" in filter) || !filter.whitelist_only) return null;
  // Comme settings_restore : sans valeur explicite, le filtrage est actif.
  if ("enabled" in filter && filter.enabled === false) return null;
  return Array.isArray(sites) ? sites.filter((site) => site?.action === "allow").length : 0;
}

export function buildSettingsFile(child: string, settings: Settings, now = new Date()): string {
  return JSON.stringify({ format: FORMAT, child, saved_at: now.toISOString(), settings }, null, 2);
}

/** Lit un fichier choisi par le parent ; null : ce n'est pas un fichier de réglages. */
export function parseSettingsFile(text: string): SettingsFile | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  if (!isObject(raw) || raw.format !== FORMAT || !isObject(raw.settings)) return null;
  const settings = raw.settings;
  const count = (k: string) => (Array.isArray(settings[k]) ? settings[k].length : 0);
  const savedAt = typeof raw.saved_at === "string" && !Number.isNaN(Date.parse(raw.saved_at)) ? raw.saved_at : null;
  return {
    child: typeof raw.child === "string" ? raw.child.slice(0, 80) : "",
    savedAt, settings,
    counts: { apps: count("apps"), sites: count("sites"), schedules: count("schedules"), places: count("places") },
  };
}

export async function readSettings(childId: string): Promise<{ settings: Settings | null; error: string | null }> {
  const { data, error } = await supabase.rpc("settings_export", { p_child: childId });
  return error ? { settings: null, error: errorMessage(error) } : { settings: data as Settings, error: null };
}

export async function restoreSettings(childId: string, settings: Settings): Promise<string | null> {
  const { error } = await supabase.rpc("settings_restore", { p_child: childId, p_settings: settings });
  return error ? errorMessage(error) : null;
}

export async function saveSettingsFile(child: Child): Promise<string | null> {
  const { settings, error } = await readSettings(child.id);
  if (!settings) return error;
  downloadFile(`reglages-${slug(child.display_name)}-${new Date().toISOString().slice(0, 10)}.json`,
    buildSettingsFile(child.display_name, settings), "application/json");
  return null;
}
