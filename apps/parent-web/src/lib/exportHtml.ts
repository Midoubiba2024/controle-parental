// LOT 15 — Version LISIBLE de l'export RGPD : une page HTML autonome, à ouvrir
// et imprimer. Fonction PURE (aucune dépendance) : libellés et formats lui sont
// fournis. Tout texte venant des données est échappé.

export interface ExportLabels {
  title: string;
  generated: string;
  intro: string;
  empty: string;
  yes: string;
  no: string;
  /** « 12 lignes » */
  rows: (count: number) => string;
  /** « Les 500 premières lignes sur 1 200… » */
  truncated: (shown: number, total: number) => string;
  /** Titre d'une section (clé de l'export), ou null pour l'ignorer. */
  section: (key: string) => string | null;
  /** Libellé d'une colonne, ou null pour la masquer. */
  column: (key: string) => string | null;
  /**
   * Valeur lisible d'une cellule (code traduit, durée, taille, date…), ou null
   * pour la mise en forme par défaut. `section` : clé de l'export (ex. « commands »).
   */
  value?: (section: string, column: string, v: unknown) => string | null;
  /** Mise en forme d'une date ISO. */
  date: (iso: string) => string;
  lang: string;
}

/** Colonnes purement techniques, jamais affichées dans la version lisible. */
const HIDDEN = /(^id$|_id$|_by$|_hash$|^user_id$|^public_key$|^dedupe_key$|^settings$|^target_table$)/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
export const MAX_ROWS = 5000;

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function cell(v: unknown, l: ExportLabels, section = "", column = ""): string {
  const custom = column && l.value ? l.value(section, column, v) : null;
  if (custom !== null && custom !== undefined) return custom;
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "boolean") return v ? l.yes : l.no;
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return ISO_DATE.test(v) ? l.date(v) : v;
  if (Array.isArray(v)) return v.map((x) => cell(x, l)).join(", ");
  const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== null && x !== "");
  return entries.map(([k, x]) => `${k} : ${cell(x, l)}`).join(" ; ");
}

function table(rows: Record<string, unknown>[], l: ExportLabels, section: string): string {
  const cols: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k) && !HIDDEN.test(k) && l.column(k) !== null) cols.push(k);
  // column() renvoie null pour une colonne sans libellé : elle est masquée (le fichier brut la contient).
  const shown = rows.slice(0, MAX_ROWS);
  const head = cols.map((c) => `<th>${escapeHtml(l.column(c) ?? c)}</th>`).join("");
  const body = shown.map((r) => `<tr>${cols.map((c) => `<td>${escapeHtml(cell(r[c], l, section, c))}</td>`).join("")}</tr>`).join("\n");
  const note = rows.length > shown.length ? `<p class="note">${escapeHtml(l.truncated(shown.length, rows.length))}</p>` : "";
  return `<div class="wrap"><table><thead><tr>${head}</tr></thead><tbody>\n${body}\n</tbody></table></div>${note}`;
}

/** Page HTML complète à partir du JSON renvoyé par public.export_child_data. */
export function renderExportHtml(data: Record<string, unknown>, l: ExportLabels): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (key === "export_metadata" || key === "family") continue;
    const title = l.section(key);
    if (title === null) continue;
    const rows = (Array.isArray(value) ? value : value && typeof value === "object" ? [value] : []) as Record<string, unknown>[];
    parts.push(`<section><h2>${escapeHtml(title)}</h2>${
      rows.length ? `<p class="count">${escapeHtml(l.rows(rows.length))}</p>${table(rows, l, key)}` : `<p class="empty">${escapeHtml(l.empty)}</p>`
    }</section>`);
  }
  return `<!doctype html>
<html lang="${escapeHtml(l.lang)}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(l.title)}</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#1f2430;margin:24px;line-height:1.45}
h1{font-size:24px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 6px;border-bottom:1px solid #d7d9e0;padding-bottom:4px}
p{margin:4px 0}.count,.empty,.note,.meta{color:#5b6172;font-size:13px}
.wrap{overflow-x:auto}table{border-collapse:collapse;font-size:12.5px;width:100%}
th,td{border:1px solid #d7d9e0;padding:4px 6px;text-align:start;vertical-align:top}
td{overflow-wrap:anywhere}th{overflow-wrap:normal;hyphens:auto}
th{background:#f1f2f6}section{break-inside:auto}tr{break-inside:avoid}
@media print{body{margin:10mm}h2{break-after:avoid}}
</style></head><body>
<h1>${escapeHtml(l.title)}</h1>
<p class="meta">${escapeHtml(l.generated)}</p>
<p>${escapeHtml(l.intro)}</p>
${parts.join("\n")}
</body></html>
`;
}
