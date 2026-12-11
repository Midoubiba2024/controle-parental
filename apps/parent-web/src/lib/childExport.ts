import { supabase } from "./supabase";
import { errorMessage, type Locale } from "../i18n";
import { renderExportHtml } from "./exportHtml";
import { exportLabels } from "./exportLabels";
import type { Child } from "./types";

/* =============================================================================
   Export des données d'un enfant (droit d'accès, LOT 8b / LOT 15), partagé par
   la page Confidentialité et la confirmation d'effacement (LOT 25 : « Exporter
   avant d'effacer »). Téléchargement côté navigateur : aucune donnée ne transite
   ailleurs. `readable` : page HTML lisible au lieu du JSON brut. Mêmes données.
   ============================================================================= */

export function slug(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase().replace(/^-+|-+$/g, "") || "enfant";
}

export async function downloadChildExport(child: Child, locale: Locale, readable: boolean): Promise<{ error: string | null }> {
  const { data, error } = await supabase.rpc("export_child_data", { p_child_id: child.id });
  if (error) return { error: errorMessage(error) };
  const stamp = new Date().toISOString().slice(0, 10);
  const content = readable
    ? renderExportHtml((data ?? {}) as Record<string, unknown>, exportLabels(child.display_name, locale))
    : JSON.stringify(data, null, 2);
  const blob = new Blob([content], { type: readable ? "text/html;charset=utf-8" : "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `export-${slug(child.display_name)}-${stamp}.${readable ? "html" : "json"}`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  return { error: null };
}
