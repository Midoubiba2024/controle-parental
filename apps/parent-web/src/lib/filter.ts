import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import { errorMessage, labelMap, t } from "../i18n";
import type {
  AccessRequest, AgeProfile, DomainEvent, FilterCategory, FilterPolicy,
  FilterRule, FilterStatusWithDevice, YoutubeMode,
} from "./types";
import {
  DEFAULT_POLICY, FILTER_PRESET_SETTINGS, JOURNAL_PAGE_SIZE, activeFilterDevices, domainSearchPattern,
  journalCursorFilter, journalHasMore, mergeJournalPages, type EventReason, type JournalFilter,
} from "./filterJournal";

export { normalizeDomain, normalizeDomainInput } from "./filterJournal";

/* =============================================================================
   LOT 4 — Chargement + agrégation du FILTRAGE réseau pour un enfant.
   Tout est lu sous RLS (le parent écrit/lit sa famille ; l'enfant lit sa
   politique côté app → transparence). LIGNE ROUGE : on ne manipule que des
   MÉTADONNÉES de domaines (nom + catégorie + action + heure) — jamais d'URL,
   de requête ni de contenu. Filtrage = sinkhole DNS LOCAL, aucun MITM.
   ============================================================================= */

/** État du filtrage d'un appareil NON retiré, avec son nom (null → « Appareil »). */
export interface FilterDeviceStatus { status: FilterStatusWithDevice; name: string | null }

/** Recherche et filtre du journal, appliqués CÔTÉ SERVEUR. */
export interface JournalSearch { query: string; filter: JournalFilter }

export interface FilterData {
  policy: FilterPolicy | null;
  rules: FilterRule[];
  events: DomainEvent[];         // journal de domaines (métadonnées), pages chargées
  status: FilterDeviceStatus[];  // état du VPN par appareil en service (anti-contournement C9)
  browseRequests: AccessRequest[]; // demandes Ask-to-Browse (C6) en attente
  /** Recherche / filtre appliqués au journal chargé. */
  journalSearch: JournalSearch;
  /** Change la recherche ou le filtre : le journal repart de sa première page. */
  setJournalSearch: (search: JournalSearch) => void;
  /** Il reste des lignes plus anciennes à charger dans le journal. */
  hasMoreEvents: boolean;
  eventsLoading: boolean;
  eventsError: string | null;
  loadMoreEvents: () => void;
  loading: boolean;
  error: string | null;
  /** Recharge tout ; le journal repart de zéro (première page). */
  reload: () => void;
  /** Recharge réglages, règles, état et demandes, sans toucher au journal déjà chargé. */
  reloadSettings: () => void;
}

const NO_SEARCH: JournalSearch = { query: "", filter: "all" };

export function useFilter(familyId: string | null, childId: string | null): FilterData {
  const [policy, setPolicy] = useState<FilterPolicy | null>(null);
  const [rules, setRules] = useState<FilterRule[]>([]);
  const [status, setStatus] = useState<FilterDeviceStatus[]>([]);
  const [browseRequests, setBrowseRequests] = useState<AccessRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Squelette au PREMIER chargement d'un enfant seulement : un rechargement après
  // une action (ou « charger plus ») ne doit pas faire clignoter toute la vue.
  const loadedFor = useRef<string | null>(null);

  // --- Journal : pages par curseur, recherche et filtre côté serveur ----------
  const [events, setEvents] = useState<DomainEvent[]>([]);
  const [hasMoreEvents, setHasMoreEvents] = useState(false);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsError, setEventsError] = useState<string | null>(null);
  // Recherche rattachée à l'enfant : changer d'enfant la remet à zéro sans requête en trop.
  const [searchState, setSearchState] = useState<{ childId: string | null } & JournalSearch>({ childId, ...NO_SEARCH });
  const journalSearch: JournalSearch = searchState.childId === childId
    ? { query: searchState.query, filter: searchState.filter } : NO_SEARCH;
  const { query, filter } = journalSearch;
  const eventsRef = useRef<DomainEvent[]>([]);
  const journalFor = useRef<string | null>(null);
  const journalSeq = useRef(0);

  const loadSettings = useCallback(async () => {
    if (!familyId || !childId) { setLoading(false); return; }
    if (loadedFor.current !== childId) setLoading(true);
    setError(null);

    const [pol, fr, st, br] = await Promise.all([
      supabase.from("filter_policy").select("*").eq("child_id", childId).maybeSingle(),
      supabase.from("filter_rules").select("*").eq("child_id", childId).order("created_at"),
      // Jointure devices : seuls les appareils NON retirés, avec leur nom.
      supabase.from("filter_status").select("*, devices!inner(id, label, model, revoked_at)")
        .eq("child_id", childId).is("devices.revoked_at", null),
      supabase.from("requests").select("*").eq("child_id", childId)
        .eq("kind", "browse").eq("status", "pending").order("created_at", { ascending: false }),
    ]);

    if (pol.error) setError(errorMessage(pol.error)); else setPolicy((pol.data as FilterPolicy) ?? null);
    if (!fr.error) setRules(fr.data as FilterRule[]);
    if (!st.error) setStatus(activeFilterDevices((st.data ?? []) as FilterStatusWithDevice[]));
    if (!br.error) setBrowseRequests(br.data as AccessRequest[]);

    loadedFor.current = childId;
    setLoading(false);
  }, [familyId, childId]);

  /** Première page (reset) ou page suivante, après la dernière ligne chargée. */
  const loadJournal = useCallback(async (reset: boolean) => {
    if (!familyId || !childId) return;
    if (journalFor.current !== childId) {
      // Jamais le journal d'un autre enfant, même un instant.
      journalFor.current = childId;
      eventsRef.current = [];
      setEvents([]);
      setHasMoreEvents(false);
    }
    const seq = ++journalSeq.current;
    setEventsLoading(true);
    setEventsError(null);
    const after = reset ? null : eventsRef.current[eventsRef.current.length - 1] ?? null;

    let q = supabase.from("domain_events").select("*").eq("child_id", childId);
    if (filter === "blocked") q = q.eq("action", "blocked");
    else if (filter === "allowed") q = q.in("action", ["allowed", "rewritten"]);
    const pattern = domainSearchPattern(query);
    if (pattern) q = q.ilike("domain", pattern);
    if (after) q = q.or(journalCursorFilter(after));
    const res = await q.order("occurred_at", { ascending: false }).order("id", { ascending: false })
      .limit(JOURNAL_PAGE_SIZE);

    if (seq !== journalSeq.current) return;   // réponse d'une recherche dépassée
    setEventsLoading(false);
    if (res.error) { setEventsError(errorMessage(res.error)); return; }
    const page = (res.data ?? []) as DomainEvent[];
    const next = mergeJournalPages(reset ? [] : eventsRef.current, page);
    eventsRef.current = next;
    setEvents(next);
    setHasMoreEvents(journalHasMore(page));
  }, [familyId, childId, query, filter]);

  useEffect(() => { void loadSettings(); }, [loadSettings]);
  useEffect(() => { void loadJournal(true); }, [loadJournal]);

  const loadMoreEvents = useCallback(() => { void loadJournal(false); }, [loadJournal]);
  const setJournalSearch = useCallback((s: JournalSearch) => {
    setSearchState({ childId, query: s.query.trim(), filter: s.filter });
  }, [childId]);
  const reloadSettings = useCallback(() => { void loadSettings(); }, [loadSettings]);
  const reload = useCallback(() => { void loadSettings(); void loadJournal(true); }, [loadSettings, loadJournal]);

  return {
    policy, rules, events, status, browseRequests, journalSearch, setJournalSearch,
    hasMoreEvents, eventsLoading, eventsError, loadMoreEvents,
    loading, error, reload, reloadSettings,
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
// Contenu (testé) : lib/filterJournal.ts, FILTER_PRESET_SETTINGS — adult (C7)
// dans TOUS les presets ; jamais de catégorie sans liste (armes, haine).
// Graduation : jeune enfant → liste blanche stricte ; (pré)ado → catégories + Ask-to-Browse.
export interface FilterPreset {
  readonly label: string;    // traduit (getter : relu dans la langue active)
  blocked_categories: FilterCategory[];
  safe_search: boolean;
  youtube_restriction: YoutubeMode;
  whitelist_only: boolean;
  ask_to_browse: boolean;
}

function preset(profile: AgeProfile): FilterPreset {
  const s = FILTER_PRESET_SETTINGS[profile];
  return {
    get label() { return t(`enums.ageProfilePreset.${profile}`); },
    blocked_categories: [...s.blocked_categories],
    safe_search: s.safe_search,
    youtube_restriction: s.youtube_restriction,
    whitelist_only: s.whitelist_only,
    ask_to_browse: s.ask_to_browse,
  };
}

export const FILTER_PRESETS: Record<AgeProfile, FilterPreset> = {
  young_child: preset("young_child"),
  preteen: preset("preteen"),
  teen: preset("teen"),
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
