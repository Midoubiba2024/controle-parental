// LOT 15 — Libellés de la version LISIBLE de l'export (lib/exportHtml.ts) : noms
// de sections et de colonnes, et valeurs traduites (codes, durées, tailles, dates).
// Aucun code technique ne doit atteindre le document remis à l'enfant.
import { fmt, t } from "../i18n";
import { ageProfileLabel, auditActionLabel, roleLabel } from "./labels";
import type { ExportLabels } from "./exportHtml";

// Clés construites dynamiquement : lecture « si elle existe », sans paramètre.
const tx = t as unknown as (key: string, params?: Record<string, string | number>) => string;
const known = (key: string): string | null => { const v = tx(key); return v === key ? null : v; };
const V = "views.privacy.exportReadable.values";

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY = { day: "numeric", month: "long", year: "numeric" } as const;

/** Libellé d'une énumération existante du catalogue (« enums.<nom>.<code> »), étiquettes { label } comprises. */
function enumLabel(name: string, code: string): string | null {
  return known(`enums.${name}.${code}`) ?? known(`enums.${name}.${code}.label`);
}

/** Énumérations propres à chaque colonne (par section si le même nom n'a pas le même sens). */
function codeLabel(section: string, column: string, code: string): string | null {
  switch (column) {
    case "age_profile": case "age_preset": return ageProfileLabel(code);
    case "actor_role": return roleLabel(code);
    case "action":
      if (section === "audit_log") return auditActionLabel(code);
      if (section === "domain_events") return enumLabel("domainAction", code);
      return known(`${V}.ruleAction.${code}`);
    case "purpose": return known(`views.privacy.consents.purposes.${code}`);
    case "basis": return code === "parental_authority" ? t("views.privacy.consents.who.parent") : known(`views.privacy.consents.who.${code}`);
    case "category":
      if (section === "safety_signals") return enumLabel("safetyCategory", code);
      if (section === "domain_events") return enumLabel("filterCategory", code);
      return enumLabel("appCategory", code);
    case "transition": return enumLabel("geofenceTransition", code);
    case "severity": return section === "parent_alerts" ? known(`${V}.alertSeverity.${code}`) : enumLabel("severity", code);
    case "push_state": return known(`${V}.pushState.${code}`);
    case "youtube_restriction": return enumLabel("youtubeMode", code);
    case "mode": return section === "location_settings" ? enumLabel("locationMode", code) : known(`views.family.deviceMode.${code}`);
    case "type":
      if (section === "geofences") return enumLabel("geofenceType", code);
      if (section === "parent_alerts") return enumLabel("alertType", code);
      return known(`${V}.commandType.${code}`);
    case "kind":
      if (section === "requests") return enumLabel("requestKind", code);
      return known(`${V}.kind.${code}`);
    case "status": return known(`${V}.${section === "sos_events" ? "statusSos" : "status"}.${code}`);
    case "source": return known(`${V}.${section === "consents" ? "consentSource" : section === "time_grants" ? "grantSource" : "fixSource"}.${code}`);
    default: return known(`${V}.${column}.${code}`);
  }
}

/** Clés connues des objets imbriqués (charge utile d'une commande, détail du journal…). */
const OBJECT_KEYS = new Set(["message", "minutes", "package_name", "scope", "from", "to", "label", "reason", "kind", "status", "role", "fields", "days_left", "date", "age",
  // Détail des alertes du LOT 14 (export).
  "zone", "apps", "battery_level"]);

function valueOf(section: string, column: string, v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") {
    if (column.endsWith("_ms")) return fmt.duration(v);
    if (column.endsWith("_bytes")) return fmt.bytes(v);
    if (column.endsWith("_sec")) return fmt.duration(v * 1000);
    if (column === "day_of_week") return known(`${V}.dow.${v}`);
    return fmt.number(v);
  }
  if (typeof v === "string") {
    if (DAY_ONLY.test(v)) return fmt.date(`${v}T12:00:00`, DAY);
    return codeLabel(section, column, v);
  }
  if (Array.isArray(v)) {
    const items = v.map((x) => (typeof x === "string" ? (codeLabel(section, column, x) ?? enumLabel("filterCategory", x) ?? x) : valueOf(section, column, x) ?? String(x)));
    return items.join(t("enums.dowMask.separator"));
  }
  // Limite de temps mise de côté (0108) : { daily?: minutes, days?: { "0" … "6": minutes } }.
  if (column === "limit_set_aside" && typeof v === "object") {
    const aside = v as { daily?: unknown; days?: unknown };
    const parts: string[] = [];
    if (typeof aside.daily === "number") parts.push(t("views.privacy.exportReadable.asideDaily", { minutes: fmt.number(aside.daily) }));
    if (aside.days && typeof aside.days === "object") {
      for (const [day, minutes] of Object.entries(aside.days as Record<string, unknown>)) {
        if (typeof minutes === "number") {
          parts.push(t("views.privacy.exportReadable.asideDay", { day: known(`${V}.dow.${day}`) ?? day, minutes: fmt.number(minutes) }));
        }
      }
    }
    return parts.length > 0 ? parts.join(" · ") : null;
  }
  if (typeof v === "object") {
    // Objet : seulement les valeurs aux clés connues, avec leur libellé ; le reste
    // (identifiants techniques) est dans le fichier brut.
    const parts: string[] = [];
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (!OBJECT_KEYS.has(k) || x === null || x === undefined || x === "") continue;
      const label = known(`${V}.keys.${k}`) ?? k;
      const val = k === "fields" && Array.isArray(x)
        ? x.map((f) => known(`views.privacy.exportReadable.columns.${String(f)}`) ?? String(f)).join(t("enums.dowMask.separator"))
        : (k === "from" || k === "to" || k === "role") && typeof x === "string"
          ? (codeLabel(section, column === "detail" ? "age_profile" : column, x) ?? roleLabel(x))
          : valueOf(section, k, x) ?? String(x);
      parts.push(t("views.privacy.exportReadable.pair", { key: label, value: val }));
    }
    return parts.join(" · ");
  }
  return null;
}

/** Libellés complets de l'export lisible pour un enfant. */
export function exportLabels(childName: string, locale: string): ExportLabels {
  return {
    lang: locale,
    title: t("views.privacy.exportReadable.docTitle", { name: childName }),
    generated: t("views.privacy.exportReadable.generated", { date: fmt.date(new Date(), { dateStyle: "long", timeStyle: "short" }) }),
    intro: t("views.privacy.exportReadable.intro"),
    empty: t("views.privacy.exportReadable.empty"),
    yes: t("views.privacy.exportReadable.yes"),
    no: t("views.privacy.exportReadable.no"),
    rows: (count) => t("views.privacy.exportReadable.rows", { count }),
    truncated: (shown, total) => t("views.privacy.exportReadable.truncated", { shown, total }),
    section: (k) => known(`views.privacy.exportReadable.sections.${k}`) ?? k,
    // Colonne sans libellé : masquée (identifiant technique ; le fichier brut la contient).
    column: (k) => known(`views.privacy.exportReadable.columns.${k}`),
    value: valueOf,
    date: (iso) => fmt.date(iso, { dateStyle: "short", timeStyle: "short" }),
  };
}
