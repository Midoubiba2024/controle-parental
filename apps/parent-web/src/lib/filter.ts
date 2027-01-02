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
import { useSaving, type Saving } from "./pageActions";
import { chosenColumns, latestReads, readPages } from "./pageLogic";

export { normalizeDomain, normalizeDomainInput } from "./filterJournal";

/* =============================================================================
   LOT 4 — Chargement + agrégation du FILTRAGE réseau pour un enfant.
   Tout est lu sous RLS (le parent écrit/lit sa famille ; l'enfant lit sa
   politique côté app → transparence). LIGNE ROUGE : on ne manipule que des
   MÉTADONNÉES de domaines (nom + catégorie + action + heure) — jamais d'URL,
   de requête ni de contenu. Filtrage = sinkhole DNS LOCAL, aucun MITM.
   ============================================================================= */

/** État du filtrage d'un appareil NON retiré, avec son nom (null → « Appareil »). */
export interface FilterDeviceStatus { status: FilterStatusWithDevice; name: string | null; supervisionLost: boolean }

async function readFilterDevices(childId: string): Promise<FilterDeviceStatus[] | null> {
  const { data, error } = await supabase.from("filter_status").select("*, devices!inner(id, label, model, revoked_at)")
    .eq("child_id", childId).is("devices.revoked_at", null);
  if (error) return null;
  const devices = activeFilterDevices((data ?? []) as FilterStatusWithDevice[]);
  return Promise.all(devices.map(async (d) => {
    // Ce signal minimal reste autorisé sans supervision visible. Seul un
    // nouveau rapport du filtre peut ensuite confirmer son état.
    const loss = await supabase.from("device_status").select("created_at")
      .eq("device_id", d.status.device_id).eq("perm_notifications", false)
      .gte("created_at", d.status.updated_at).limit(1);
    return { ...d, supervisionLost: !!loss.data?.length || !!loss.error };
  }));
}

/** Recherche et filtre du journal, appliqués CÔTÉ SERVEUR. */
export interface JournalSearch { query: string; filter: JournalFilter }

export interface FilterData extends Saving<FilterPolicy> {
  policy: FilterPolicy | null;   // réglages affichés : dernière lecture + choix du parent
  policyRead: boolean;
  rules: FilterRule[];
  rulesRead: boolean;
  allowedCount: number | null;
  events: DomainEvent[];         // journal de domaines (métadonnées), pages chargées
  status: FilterDeviceStatus[];  // état du VPN par appareil en service (anti-contournement C9)
  statusRead: boolean;
  browseRequests: AccessRequest[]; // demandes Ask-to-Browse (C6) en attente
  requestsRead: boolean;
  /** Recherche / filtre appliqués au journal chargé. */
  journalSearch: JournalSearch;
  /** Change la recherche ou le filtre : le journal repart de sa première page. */
  setJournalSearch: (search: JournalSearch) => void;
  /** Il reste des lignes plus anciennes à charger dans le journal. */
  hasMoreEvents: boolean;
  eventsLoading: boolean;
  eventsError: string | null;
  loadMoreEvents: () => void;
  /** Demande tranchée : retirée tout de suite, même si la relecture échoue. */
  dropRequest: (id: string) => void;
  loading: boolean;
  error: string | null;
  /** Relit tout ; le journal garde autant de lignes qu'à l'écran, sans se vider pendant la lecture. */
  reload: () => Promise<unknown>;
  /** Relit réglages, règles, état et demandes, sans toucher au journal déjà chargé. */
  reloadSettings: () => Promise<unknown>;
}

// La liste blanche peut continuer au-delà du plafond de réponse de PostgREST.
async function readRules(childId: string) {
  const rules: FilterRule[] = [];
  for (;;) {
    const { data, error, count } = await supabase.from("filter_rules").select("*", { count: "exact" })
      .eq("child_id", childId).order("created_at").order("id").range(rules.length, rules.length + 999);
    if (error) return { error, data: null };
    rules.push(...data);
    if (!data.length || count === null || rules.length >= count) return { error: null, data: rules };
  }
}

const NO_SEARCH: JournalSearch = { query: "", filter: "all" };

export function useFilter(familyId: string | null, childId: string | null): FilterData {
  const [policy, setPolicy] = useState<FilterPolicy | null>(null);
  const [policyRead, setPolicyRead] = useState(false);
  const [rules, setRules] = useState<FilterRule[]>([]);
  const [rulesRead, setRulesRead] = useState(false);
  const [status, setStatus] = useState<FilterDeviceStatus[]>([]);
  const [statusRead, setStatusRead] = useState(false);
  const [browseRequests, setBrowseRequests] = useState<AccessRequest[]>([]);
  const [requestsRead, setRequestsRead] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Squelette au PREMIER chargement d'un enfant seulement : un rechargement après
  // une action (ou « charger plus ») ne doit pas faire clignoter toute la vue.
  const loadedFor = useRef<string | null>(null);
  const [reads] = useState(latestReads);
  const [chosen] = useState(() => chosenColumns<FilterPolicy>());

  // --- Journal : pages par curseur, recherche et filtre côté serveur ----------
  const [events, setEvents] = useState<DomainEvent[]>([]);
  const [hasMoreEvents, setHasMoreEvents] = useState(false);
  const [eventsReading, setEventsReading] = useState(false);
  const [eventsError, setEventsError] = useState<string | null>(null);
  // Recherche rattachée à l'enfant : changer d'enfant la remet à zéro sans requête en trop.
  const [searchState, setSearchState] = useState<{ childId: string | null } & JournalSearch>({ childId, ...NO_SEARCH });
  const journalSearch: JournalSearch = searchState.childId === childId
    ? { query: searchState.query, filter: searchState.filter } : NO_SEARCH;
  const { query, filter } = journalSearch;
  const eventsRef = useRef<DomainEvent[]>([]);
  const journalFor = useRef<string | null>(null);
  const journalSeq = useRef(0);
  // Une relecture après un effacement suit la recherche du MOMENT, pas celle d'avant l'effacement.
  const searchNow = useRef(journalSearch);
  searchNow.current = journalSearch;
  const journalReading = useRef<"start" | "next" | "again" | null>(null);
  const wantedRows = useRef(JOURNAL_PAGE_SIZE);
  // Recherche de la dernière lecture finie : dès qu'une autre est voulue, le journal est
  // « en chargement » (sinon il se dit vide un instant et le champ de recherche disparaît).
  const [readSearch, setReadSearch] = useState<string | null>(null);
  const eventsLoading = eventsReading || readSearch !== `${filter}|${query}`;

  const loadSettings = useCallback(async () => {
    if (!familyId || !childId) { setLoading(false); return false; }
    if (loadedFor.current !== childId) setLoading(true);
    return reads.run(() => Promise.all([
      supabase.from("filter_policy").select("*").eq("child_id", childId).maybeSingle(),
      readRules(childId),
      readFilterDevices(childId),
      supabase.from("requests").select("*").eq("child_id", childId)
        .eq("kind", "browse").eq("status", "pending").order("created_at", { ascending: false }),
    ]), ([pol, fr, st, br], n) => {
      const firstErr = pol.error ?? fr.error ?? br.error;
      setError(firstErr ? errorMessage(firstErr) : st === null ? t("errors.generic") : null);
      setPolicyRead(!pol.error);
      setRulesRead(!fr.error);
      setStatusRead(st !== null);
      setRequestsRead(!br.error);
      if (!pol.error) { setPolicy((pol.data as FilterPolicy) ?? null); chosen.read(n); }
      if (!fr.error) setRules(fr.data as FilterRule[]);
      if (st) setStatus(st);
      if (!br.error) setBrowseRequests(br.data as AccessRequest[]);
      loadedFor.current = childId;
      setLoading(false);
      return !pol.error;
    });
  }, [familyId, childId, reads, chosen]);

  // Seulement les colonnes touchées : réécrire toute la ligne d'après la dernière lecture
  // annulait un réglage changé juste avant. Un `update` seul n'écrirait rien sans ligne existante.
  const write = useCallback(async (patch: Partial<FilterPolicy>) => {
    const { error: e } = patch.whitelist_only === false && Object.keys(patch).length === 1
      ? await supabase.from("filter_policy").update(patch).eq("child_id", childId)
      : await supabase.from("filter_policy").upsert({ family_id: familyId, child_id: childId, ...patch }, { onConflict: "child_id" });
    return { error: e ? errorMessage(e) : null };
  }, [familyId, childId]);
  const saving = useSaving(chosen, reads, write, loadSettings);

  /**
   * Première page (« start »), page suivante (« next »), ou autant de lignes qu'à l'écran
   * (« again »). La liste affichée n'est remplacée qu'à la fin de la lecture.
   */
  const loadJournal = useCallback(async (what: "start" | "next" | "again") => {
    if (!familyId || !childId) return;
    if (journalFor.current !== childId) {
      // Jamais le journal d'un autre enfant, même un instant.
      journalFor.current = childId;
      eventsRef.current = [];
      setEvents([]);
      setHasMoreEvents(false);
    }
    if (what === "start") wantedRows.current = JOURNAL_PAGE_SIZE;
    if (what === "next") {
      if (journalReading.current === "start") return;   // la liste affichée va être remplacée
      wantedRows.current = eventsRef.current.length + JOURNAL_PAGE_SIZE;
      if (journalReading.current) return;               // la lecture en cours ira jusque-là
    }
    journalReading.current = what;
    const seq = ++journalSeq.current;
    const { query, filter } = searchNow.current;
    setEventsReading(true);
    setEventsError(null);

    const read = await readPages<DomainEvent, unknown>({
      rows: what === "next" ? eventsRef.current : [],
      target: () => wantedRows.current,
      readPage: async (after) => {
        let q = supabase.from("domain_events").select("*").eq("child_id", childId);
        if (filter === "blocked") q = q.eq("action", "blocked");
        else if (filter === "allowed") q = q.in("action", ["allowed", "rewritten"]);
        const pattern = domainSearchPattern(query);
        if (pattern) q = q.ilike("domain", pattern);
        if (after) q = q.or(journalCursorFilter(after));
        const { data, error: e } = await q.order("occurred_at", { ascending: false }).order("id", { ascending: false })
          .limit(JOURNAL_PAGE_SIZE);
        const page = (data ?? []) as DomainEvent[];
        return { page, more: journalHasMore(page), error: e };
      },
      merge: mergeJournalPages,
      current: () => seq === journalSeq.current,
    });

    if (!read) return;   // réponse d'une lecture dépassée
    journalReading.current = null;
    setEventsReading(false);
    setReadSearch(`${filter}|${query}`);
    if (read.error) { setEventsError(errorMessage(read.error)); return; }
    eventsRef.current = read.rows;
    setEvents(read.rows);
    setHasMoreEvents(read.more);
  }, [familyId, childId]);

  useEffect(() => { void loadSettings(); }, [loadSettings]);
  useEffect(() => {
    if (!childId) return;
    let current = true;
    let busy = false;
    async function refresh(id: string) {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const before = reads.started;
        const next = await readFilterDevices(id);
        if (current && before === reads.started && next) setStatus(next);
      } finally {
        busy = false;
      }
    }
    const timer = window.setInterval(() => void refresh(childId), 30_000);
    return () => { current = false; window.clearInterval(timer); };
  }, [childId, reads]);
  useEffect(() => { void loadJournal("start"); }, [loadJournal, query, filter]);

  const loadMoreEvents = useCallback(() => { void loadJournal("next"); }, [loadJournal]);
  const setJournalSearch = useCallback((s: JournalSearch) => {
    setSearchState({ childId, query: s.query.trim(), filter: s.filter });
  }, [childId]);
  const dropRequest = useCallback((id: string) => {
    setBrowseRequests((cur) => cur.filter((r) => r.id !== id));
  }, []);
  const reload = useCallback(() => Promise.all([loadSettings(), loadJournal("again")]), [loadSettings, loadJournal]);

  return {
    policy: chosen.over(policy, DEFAULT_POLICY), policyRead, rules, rulesRead, events, status, statusRead, browseRequests, requestsRead, dropRequest,
    journalSearch, setJournalSearch, hasMoreEvents, eventsLoading, eventsError, loadMoreEvents,
    allowedCount: rulesRead ? rules.filter((r) => r.action === "allow").length : null,
    loading, error, reload, reloadSettings: loadSettings, ...saving,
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
  "dating", "social", "ai_assistants", "piracy", "malware", "ads_trackers",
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
  dating: "var(--series-2)", social: "var(--series-7)", ai_assistants: "var(--series-5)", piracy: "var(--c-plum)",
  malware: "var(--c-sand-3)", ads_trackers: "var(--c-muted)",
};
export function filterCategoryColor(cat: FilterCategory | null): string {
  if (!cat) return "var(--c-muted)";
  return FILTER_CATEGORY_COLOR[cat] ?? "var(--c-muted)";
}

/* --------------------------- Presets par âge (C5) ------------------------ */
// Repères d'aide à la décision — ajustables par le parent à tout moment.
// Contenu (testé) : lib/filterJournal.ts, FILTER_PRESET_SETTINGS — adult (C7)
// dans TOUS les presets ; armes et haine au choix du parent.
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
