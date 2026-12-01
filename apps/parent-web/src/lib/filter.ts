import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import { errorMessage, labelMap, t } from "../i18n";
import type {
  AccessRequest, AgeProfile, DomainEvent, FilterCategory, FilterPolicy,
  FilterRule, FilterStatus, YoutubeMode,
} from "./types";
import { DEFAULT_POLICY, type EventReason } from "./filterJournal";

export { normalizeDomain, normalizeDomainInput } from "./filterJournal";

/* =============================================================================
   LOT 4 — Chargement + agrégation du FILTRAGE réseau pour un enfant.
   Tout est lu sous RLS (le parent écrit/lit sa famille ; l'enfant lit sa
   politique côté app → transparence). LIGNE ROUGE : on ne manipule que des
   MÉTADONNÉES de domaines (nom + catégorie + action + heure) — jamais d'URL,
   de requête ni de contenu. Filtrage = sinkhole DNS LOCAL, aucun MITM.
   ============================================================================= */

export interface FilterData {
  policy: FilterPolicy | null;
  rules: FilterRule[];
  events: DomainEvent[];         // journal de domaines (métadonnées)
  status: FilterStatus[];        // état du VPN par appareil (anti-contournement C9)
  browseRequests: AccessRequest[]; // demandes Ask-to-Browse (C6) en attente
  /** Il reste des lignes plus anciennes à charger dans le journal. */
  hasMoreEvents: boolean;
  loadMoreEvents: () => void;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

// Taille d'une page du journal (pagination : « Charger les lignes plus anciennes »).
export const JOURNAL_PAGE = 200;

export function useFilter(familyId: string | null, childId: string | null): FilterData {
  const [policy, setPolicy] = useState<FilterPolicy | null>(null);
  const [rules, setRules] = useState<FilterRule[]>([]);
  const [events, setEvents] = useState<DomainEvent[]>([]);
  const [status, setStatus] = useState<FilterStatus[]>([]);
  const [browseRequests, setBrowseRequests] = useState<AccessRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [eventsLimit, setEventsLimit] = useState(JOURNAL_PAGE);
  const [hasMoreEvents, setHasMoreEvents] = useState(false);
  // Squelette au PREMIER chargement d'un enfant seulement : un rechargement après
  // une action (ou « charger plus ») ne doit pas faire clignoter toute la vue.
  const loadedFor = useRef<string | null>(null);

  useEffect(() => { setEventsLimit(JOURNAL_PAGE); }, [childId]);

  const load = useCallback(async () => {
    if (!familyId || !childId) { setLoading(false); return; }
    if (loadedFor.current !== childId) setLoading(true);
    setError(null);

    const [pol, fr, ev, st, br] = await Promise.all([
      supabase.from("filter_policy").select("*").eq("child_id", childId).maybeSingle(),
      supabase.from("filter_rules").select("*").eq("child_id", childId).order("created_at"),
      supabase.from("domain_events").select("*").eq("child_id", childId)
        .order("occurred_at", { ascending: false }).order("id", { ascending: false })
        .range(0, eventsLimit - 1),
      supabase.from("filter_status").select("*").eq("child_id", childId),
      supabase.from("requests").select("*").eq("child_id", childId)
        .eq("kind", "browse").eq("status", "pending").order("created_at", { ascending: false }),
    ]);

    if (pol.error) setError(errorMessage(pol.error)); else setPolicy((pol.data as FilterPolicy) ?? null);
    if (!fr.error) setRules(fr.data as FilterRule[]);
    if (!ev.error) {
      setEvents(ev.data as DomainEvent[]);
      setHasMoreEvents((ev.data ?? []).length >= eventsLimit);
    }
    if (!st.error) setStatus(st.data as FilterStatus[]);
    if (!br.error) setBrowseRequests(br.data as AccessRequest[]);

    loadedFor.current = childId;
    setLoading(false);
  }, [familyId, childId, eventsLimit]);

  useEffect(() => { void load(); }, [load]);

  const loadMoreEvents = useCallback(() => setEventsLimit((n) => n + JOURNAL_PAGE), []);

  return {
    policy, rules, events, status, browseRequests, hasMoreEvents, loadMoreEvents,
    loading, error, reload: load,
  };
}

/* --------------------------- Catalogue de catégories --------------------- */
// Chaque catégorie porte son identité par le LIBELLÉ + l'icône (jamais la
// couleur seule → CVD-safe ; icône : components/icons.tsx). Le point coloré n'est
// que décoratif. Libellé et aide sont traduits (enums.filterCategory.*) et relus
// à chaque accès (getters).
export interface FilterCategoryInfo { key: FilterCategory; readonly label: string; readonly hint: string }

const FILTER_CATEGORY_KEYS: FilterCategory[] = [
  "adult", "violence", "gambling", "drugs", "weapons", "hate",
  "dating", "social", "piracy", "malware", "ads_trackers",
];

export const FILTER_CATEGORIES: FilterCategoryInfo[] = FILTER_CATEGORY_KEYS.map((key) => ({
  key,
  get label() { return t(`enums.filterCategory.${key}.label`); },
  get hint() { return t(`enums.filterCategory.${key}.hint`); },
}));

export function categoryLabel(cat: FilterCategory): string {
  return FILTER_CATEGORIES.find((c) => c.key === cat)?.label ?? cat;
}

/** Libellé du MOTIF d'une ligne du journal (bloqué par…, autorisé, recherche sécurisée…). */
export function reasonLabel(r: EventReason): string {
  return r.kind === "category" ? categoryLabel(r.category) : t(`enums.domainReason.${r.kind}`);
}

// Couleur décorative stable par catégorie — UNE couleur par catégorie (jamais
// deux catégories identiques), la même pour l'icône et la pastille du journal.
const FILTER_CATEGORY_COLOR: Record<FilterCategory, string> = {
  adult: "var(--series-8)", violence: "var(--series-1)", gambling: "var(--series-4)",
  drugs: "var(--series-3)", weapons: "var(--series-5)", hate: "var(--series-6)",
  dating: "var(--series-2)", social: "var(--series-7)", piracy: "var(--c-plum)",
  malware: "var(--c-sand-3)", ads_trackers: "var(--c-muted)",
};
export function filterCategoryColor(cat: FilterCategory | null): string {
  if (!cat) return "var(--c-muted)";
  return FILTER_CATEGORY_COLOR[cat] ?? "var(--c-muted)";
}

/* --------------------------- Presets par âge (C5) ------------------------ */
// Repères d'aide à la décision — ajustables par le parent à tout moment.
// adult (C7) est 'must' dans TOUS les presets. Graduation par âge :
//   jeune enfant → liste blanche stricte ; (pré)ado → catégories + Ask-to-Browse.
export interface FilterPreset {
  readonly label: string;    // traduit (getter : relu dans la langue active)
  blocked_categories: FilterCategory[];
  safe_search: boolean;
  youtube_restriction: YoutubeMode;
  whitelist_only: boolean;
  ask_to_browse: boolean;
}

export const FILTER_PRESETS: Record<AgeProfile, FilterPreset> = {
  young_child: {
    get label() { return t("enums.ageProfilePreset.young_child"); },
    blocked_categories: [
      "adult", "violence", "gambling", "drugs", "weapons", "hate",
      "dating", "piracy", "malware", "ads_trackers",
    ],
    safe_search: true,
    youtube_restriction: "strict",
    whitelist_only: true,   // liste blanche stricte
    ask_to_browse: false,
  },
  preteen: {
    get label() { return t("enums.ageProfilePreset.preteen"); },
    // 'dating' et 'social' bloqués par défaut (paramètres protecteurs K5 ; décision
    // du propriétaire pour ~12 ans). Le parent peut rouvrir chaque catégorie.
    blocked_categories: [
      "adult", "violence", "gambling", "drugs", "weapons", "hate", "dating", "social",
      "piracy", "malware",
    ],
    safe_search: true,
    youtube_restriction: "moderate",
    whitelist_only: false,
    ask_to_browse: true,    // co-régulation
  },
  teen: {
    get label() { return t("enums.ageProfilePreset.teen"); },
    blocked_categories: ["adult", "gambling", "malware"],
    safe_search: false,
    youtube_restriction: "off",
    whitelist_only: false,
    ask_to_browse: true,
  },
};

export const YOUTUBE_MODE_LABEL: Readonly<Record<YoutubeMode, string>> = labelMap(
  ["off", "moderate", "strict"], (k) => t(`enums.youtubeMode.${k}`));

export const DOMAIN_ACTION_LABEL: Readonly<Record<DomainEvent["action"], string>> = labelMap(
  ["blocked", "allowed", "rewritten"], (k) => t(`enums.domainAction.${k}`));

/** Base complète pour un upsert idempotent de la politique de filtrage. */
export function toPolicyUpsert(policy: FilterPolicy | null, familyId: string, childId: string) {
  // Sans réglage enregistré : on part de ce que le téléphone applique déjà.
  const p = policy ?? DEFAULT_POLICY;
  return {
    family_id: familyId,
    child_id: childId,
    enabled: p.enabled,
    age_preset: p.age_preset,
    blocked_categories: p.blocked_categories,
    safe_search: p.safe_search,
    youtube_restriction: p.youtube_restriction,
    whitelist_only: p.whitelist_only,
    ask_to_browse: p.ask_to_browse,
    log_allowed: p.log_allowed,
    retention_days: p.retention_days,
  };
}
