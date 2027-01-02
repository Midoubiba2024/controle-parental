import { FilterHistory } from "../FilterHistory";
import { filterExplanation, useFilterHistory, type FilterEpisode } from "../../lib/filterHistory";
import { EraseBar, RowCheck } from "../EraseBar";
import { useEraseSelection, type EraseSelection } from "../../lib/historyErase";
import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import {
  FILTER_CATEGORIES, FILTER_PRESETS, YOUTUBE_MODE_LABEL,
  filterCategoryColor, normalizeDomainInput, reasonLabel, useFilter,
  type FilterDeviceStatus,
} from "../../lib/filter";
import { clearSent, useActions, useErased } from "../../lib/pageActions";
import { answerRequest } from "../../lib/rules";
import type { RequestAnswerChoice } from "../../lib/requestAnswer";
import { RequestAnswer } from "../RequestAnswer";
import {
  allowingRulesFor, blockingRulesFor, browseApproval, canAskReactivation, clampRetention, deviceFilterState,
  effectivePolicy, groupJournal, isAlwaysAllowedSite, journalQueryFor, loadedPeriod, offDetail, protectedImpact, reactivationState,
  ruleDomain, rulesAllowingBlock, rulesBlockingAllow, rulesCovering, searchEnginesUsed, socialVideoUsed, touchesProtected, listExtent,
  type DeviceFilterState, type JournalResult, type JournalFilter, type JournalView, type ProtectedImpact, type ServiceUsage,
  type SiteGroup, type SocialVideoUsage,
  matchingPreset,
} from "../../lib/filterJournal";
import { FILTER_LIST_SIZES } from "../../lib/filterLists";
import { fmtAgo, fmtAt, fmtDateTime, dayKey, localDayKey } from "../../lib/format";
import { PeriodPicker, WITH_ALL } from "../PeriodPicker";
import { periodRange, type PeriodChoice } from "../../lib/periods";
import { useStepValue } from "../../lib/navigationSteps";
import type { CSSProperties, RefObject } from "react";
import {
  Ban, BellRing, ChevronDown, CircleCheck, CirclePause, Clock3, Eye, FolderOpen, Hand, Inbox, Info, List, Plus, Search, ShieldAlert, ShieldCheck,
  ShieldOff, ShieldX, TriangleAlert, Video, X,
} from "lucide-react";
import { EmptyState, ViewSkeleton, useShowMore } from "../Ui";
import { ActionError } from "../ActionError";
import { SettingCheck } from "../SettingCheck";
import { StrictConfirm, StrictWarning } from "../StrictWhitelist";
import { SocialVideoHelp } from "../SocialVideoHelp";
import { useReturnFocus } from "../../lib/focus";
import { ageProfileLabel } from "../../lib/labels";
import { filterCategoryIcon, ic, icSm } from "../icons";
import { Trans, errorMessage, fmt, useI18n } from "../../i18n";
import type {
  AccessRequest, AgeProfile, Child, DomainEvent, FilterCategory,
  FilterRule, FilterRuleAction, FilterStatus, YoutubeMode,
} from "../../lib/types";

/* =============================================================================
   LOT 4 / 13b — Filtrage réseau & contenu (module C). Le filtrage est un
   résolveur DNS LOCAL côté appareil (aucun MITM, aucun déchiffrement, aucune
   inspection de contenu). Cette vue pilote : catégories (C1/C7), listes
   blanche/noire (C2), recherche sécurisée (C3/C4), préréglage par âge (C5),
   demandes d'accès (C6), et affiche le journal de SITES (noms seulement, F4-F6 ;
   vues « moteurs de recherche » et « réseaux sociaux et vidéo » : quels services
   connus ont été contactés, jamais ce qui a été cherché ou regardé)
   + l'état de la protection (C9) par appareil en service : actif, en pause,
   coupé, suspendu (DNS privé), autre VPN, CONTOURNÉ, sans nouvelles.
   Honnêteté : la vue ne promet rien que l'app enfant ne tienne (catégories sans
   liste, adresses protégées, réactivation à distance impossible, notifications
   coupées, compteurs qui ne sont pas des visites : dits tels quels).
   ============================================================================= */

export function FilteringView({ familyId, child }: { familyId: string; child: Child }) {
  const { t } = useI18n();
  const childId = child.id;
  const f = useFilter(familyId, childId);
  const { erased, onErased, page, kept } = useErased(f.reload);

  const [lastRemoval, setLastRemoval] = useState<(() => void) | null>(null);
  const removalOpener = useReturnFocus<HTMLElement>(!!lastRemoval);
  const requestsDrawerRef = useRef<HTMLDetailsElement>(null);
  const hasRequests = f.browseRequests.length > 0;
  useEffect(() => {
    if (hasRequests && requestsDrawerRef.current) requestsDrawerRef.current.open = true;
  }, [hasRequests, f.loading]);

  // La liste noire et le journal peuvent aussi retirer plusieurs autorisations à la fois.
  const guardRemoval: GuardRemoval = (removed, apply) => {
    if (f.policy?.enabled && f.policy.whitelist_only && removed.length && (f.allowedCount === null || removed.length >= f.allowedCount)) {
      if (document.activeElement instanceof HTMLElement) removalOpener.current = document.activeElement;
      setLastRemoval(() => apply);
    } else apply();
  };

  if (f.loading) return <ViewSkeleton compact />;

  /**
   * Autorise un site (journal, liste blanche). [blockers] : règles « Bloquer »
   * qui le couvrent encore sous une autre forme — retirées d'abord, après
   * confirmation du parent (sinon l'autorisation resterait sans effet).
   */
  async function allowSite(site: string, blockers: FilterRule[]) {
    if (blockers.length) {
      const { data, error } = await supabase.from("filter_rules")
        .delete().in("id", blockers.map((r) => r.id)).eq("action", "block").select("id");
      if (error) return { error: errorMessage(error) };
      if ((data?.length ?? 0) < blockers.length) {
        void f.reloadSettings();
        return { error: t("views.filtering.lists.ruleChangedError") };
      }
    }
    const domain = ruleDomain(site);
    const { error } = await supabase.from("filter_rules").upsert(
      { family_id: familyId, child_id: childId, domain, action: "allow" },
      { onConflict: "child_id,domain" });
    return { error: error ? errorMessage(error) : null };
  }

  const policy = effectivePolicy(f.policy);
  const blockedCats = policy.blocked_categories;
  const blockedLabels = FILTER_CATEGORIES.filter((c) => blockedCats.includes(c.key)).map((c) => c.label);
  const notRead = t("views.filtering.drawers.notRead");
  const categoriesSummary = !f.policyRead
    ? notRead
    : blockedCats.length === 0
      ? t("views.filtering.drawers.categoriesNone")
      : t("views.filtering.drawers.categoriesCount", {
        count: blockedCats.length,
        list: blockedLabels.slice(0, 6).join(", "),
      });

  const allowRules = f.rules.filter((r) => r.action === "allow");
  const blockRules = f.rules.filter((r) => r.action === "block");
  const conflictCount = allowRules.filter((r) => rulesBlockingAllow(r.domain, blockRules).length > 0).length;
  const listsSummary = !f.rulesRead
    ? notRead
    : f.rules.length === 0
      ? t("views.filtering.drawers.listsEmpty")
      : [
        `${t("views.filtering.drawers.listsAllow", { count: allowRules.length })}${allowRules.length > 0 ? ` (${allowRules.slice(0, 2).map((r) => r.domain).join(", ")})` : ""}`,
        t("views.filtering.drawers.listsBlock", { count: blockRules.length }),
        ...(conflictCount > 0 ? [t("views.filtering.drawers.listsConflict", { count: conflictCount })] : []),
      ].join(" · ");

  const safeSearchSummary = !f.policyRead
    ? notRead
    : [
      t(policy.safe_search ? "views.filtering.drawers.safeOn" : "views.filtering.drawers.safeOff"),
      t("views.filtering.drawers.youtubeMode", { mode: YOUTUBE_MODE_LABEL[policy.youtube_restriction] }),
      t(policy.ask_to_browse ? "views.filtering.drawers.askOn" : "views.filtering.drawers.askOff"),
    ].join(" · ");

  const today = dayKey(0);
  const unfilteredJournal = !f.journalSearch.query && f.journalSearch.filter === "all";
  const todaySitesSet = new Set<string>();
  for (const e of f.events) {
    if (localDayKey(e.occurred_at) === today) todaySitesSet.add(ruleDomain(e.domain));
  }
  const todaySitesCount = todaySitesSet.size;
  const oldestLoadedEvent = f.events.length > 0 ? f.events[f.events.length - 1] : null;
  const todayTruncated = unfilteredJournal && f.hasMoreEvents
    && oldestLoadedEvent !== null && localDayKey(oldestLoadedEvent.occurred_at) === today;

  const journalTitle = t("views.filtering.drawers.journalTitle");
  const journalBadge = f.eventsError || !unfilteredJournal || (f.eventsLoading && f.events.length === 0) || todaySitesCount === 0
    ? null
    : todayTruncated
      ? t("views.filtering.drawers.journalTodayMoreBadge", { count: todaySitesCount })
      : t("views.filtering.drawers.journalTodayBadge", { count: todaySitesCount });
  const journalSummary = f.eventsError || !f.policyRead
    ? notRead
    : f.eventsLoading && f.events.length === 0
      ? t("app.loading")
      : t("views.filtering.drawers.journalSummary", { days: policy.retention_days });
  const requestsSummary = !f.requestsRead
    ? notRead
    : hasRequests
      ? t("views.filtering.drawers.requestsPending", { count: f.browseRequests.length })
      : t("views.filtering.drawers.requestsEmpty");

  return (
    <div className="stack filter-page" style={{ gap: 14 }} {...page}>
      {f.policy?.enabled && f.policy.whitelist_only && (
        <StrictWarning name={child.display_name} count={f.allowedCount} busy={f.busy("whitelist_only")}
          error={f.errorOf("whitelist_only")} reopen={() => f.save("whitelist_only", { whitelist_only: false })} />
      )}
      {lastRemoval && (
        <StrictConfirm name={child.display_name} count={0} removing question={t("views.filtering.strict.last")}
          onCancel={() => setLastRemoval(null)} onApply={() => { setLastRemoval(null); lastRemoval(); }} />
      )}
      {f.error && (
        <div className="msg error row between" style={{ gap: 10 }} role="alert" data-testid="filter-read-error">
          <span>{f.error}</span>
          <button type="button" className="ghost" onClick={() => void f.reload()}>{t("common.retry")}</button>
        </div>
      )}

      {/* Bloc principal toujours ouvert : état de protection et niveaux rapides (Audit #4, r04). */}
      <div id="filter-status" className="scroll-anchor">
        <StatusCard f={f} child={child} />
      </div>

      {/* 5 tiroirs repliables (même rythme que « Règles & pauses ») — demandes ouvertes et en tête si en attente. */}
      <details id="filter-categories" className="card filter-drawer scroll-anchor" data-testid="filter-drawer-categories">
        <summary className="filter-drawer-summary">
          <span className="tile-ic tone-accent" aria-hidden="true"><ShieldCheck {...ic} /></span>
          <span className="filter-drawer-txt">
            <strong>{t("views.filtering.drawers.categoriesTitle")}</strong>
            <span className="small muted">{categoriesSummary}</span>
          </span>
          <ChevronDown {...ic} className="filter-drawer-chev" />
        </summary>
        <div className="filter-drawer-body">
          <CategoriesCard f={f} />
        </div>
      </details>

      <details id="filter-lists" className="card filter-drawer scroll-anchor" data-testid="filter-drawer-lists">
        <summary className="filter-drawer-summary">
          <span className="tile-ic tone-accent" aria-hidden="true"><List {...ic} /></span>
          <span className="filter-drawer-txt">
            <strong>{t("views.filtering.drawers.listsTitle")}</strong>
            <span className="small muted">{listsSummary}</span>
          </span>
          <ChevronDown {...ic} className="filter-drawer-chev" />
        </summary>
        <div className="filter-drawer-body">
          <ListsCard guardRemoval={guardRemoval} f={f} familyId={familyId} childId={childId} allowSite={allowSite} />
        </div>
      </details>

      <details id="filter-safesearch" className="card filter-drawer scroll-anchor" data-testid="filter-drawer-safesearch">
        <summary className="filter-drawer-summary">
          <span className="tile-ic tone-accent" aria-hidden="true"><Eye {...ic} /></span>
          <span className="filter-drawer-txt">
            <strong>{t("views.filtering.drawers.safeSearchTitle")}</strong>
            <span className="small muted">{safeSearchSummary}</span>
          </span>
          <ChevronDown {...ic} className="filter-drawer-chev" />
        </summary>
        <div className="filter-drawer-body">
          <SafeSearchCard f={f} name={child.display_name} />
        </div>
      </details>

      <details id="filter-journal" className="card filter-drawer scroll-anchor" data-testid="filter-drawer-journal">
        <summary className="filter-drawer-summary">
          <span className="tile-ic tone-accent" aria-hidden="true"><Clock3 {...ic} /></span>
          <span className="filter-drawer-txt">
            <strong>{journalTitle}</strong>
            <span className="small muted">{journalSummary}</span>
          </span>
          {journalBadge && <span className="badge neutral filter-drawer-badge" data-testid="filter-journal-badge">{journalBadge}</span>}
          <ChevronDown {...ic} className="filter-drawer-chev" />
        </summary>
        <div className="filter-drawer-body">
          {/* key : recherche et vue repartent de zéro quand on change d'enfant. */}
          <JournalCard guardRemoval={guardRemoval} key={childId} f={f} familyId={familyId} child={child} childId={childId} allowSite={allowSite}
            erased={erased} onErased={onErased} kept={kept} />
        </div>
      </details>

      {/* Demandes d'accès : un seul emplacement DOM, ouvert et remonté en tête par CSS order dès qu'il y a une demande. */}
      <details ref={requestsDrawerRef} id="filter-requests" className={`card filter-drawer scroll-anchor${hasRequests ? " is-priority" : ""}`}
        data-testid="filter-drawer-requests">
        <summary className="filter-drawer-summary">
          <span className={`tile-ic ${hasRequests ? "tone-warn" : "tone-accent"}`} aria-hidden="true"><Inbox {...ic} /></span>
          <span className="filter-drawer-txt">
            <strong>{t("views.filtering.drawers.requestsTitle")}</strong>
            <span className="small muted">{requestsSummary}</span>
          </span>
          <ChevronDown {...ic} className="filter-drawer-chev" />
        </summary>
        <div className="filter-drawer-body">
          <AskToBrowseCard f={f} />
        </div>
      </details>
    </div>
  );
}

type GuardRemoval = (removed: FilterRule[], apply: () => void) => void;
type AllowSiteFn = (site: string, blockers: FilterRule[]) => Promise<{ error: string | null }>;
type Actions = ReturnType<typeof useActions>;
interface Base { f: ReturnType<typeof useFilter> }

/** Les deux interrupteurs peuvent mettre en vigueur la liste blanche stricte. */
function FilterSwitch({ f, column, name }: Base & { column: "enabled" | "whitelist_only"; name: string }) {
  const [asking, setAsking] = useState(false);
  const opener = useReturnFocus<HTMLInputElement>(asking);
  const policy = effectivePolicy(f.policy);
  const checked = policy[column];
  const strict = column === "whitelist_only" || policy.whitelist_only;
  function save(value: boolean) {
    setAsking(false);
    f.save(column, { [column]: value });
  }

  return (
    <>
      <label className="check">
        <input type="checkbox" ref={opener} checked={checked} aria-busy={f.busy(column)}
          disabled={!checked && strict && f.allowedCount === null} aria-expanded={strict ? asking : undefined}
          onChange={(e) => {
            if (e.target.checked && strict) setAsking(true);
            else save(e.target.checked);
          }} />
        <span>{column === "enabled"
          ? <Trans k="views.filtering.status.enableToggle" tags={{ b: (c) => <b>{c}</b> }} params={{ name }} />
          : <Trans k="views.filtering.safeSearch.whitelistOnly" tags={{ b: (c) => <b>{c}</b> }} />}</span>
      </label>
      <ActionError text={f.errorOf(column)} />
      {asking && strict && !checked && f.allowedCount !== null && (
        <StrictConfirm name={name} count={f.allowedCount} onCancel={() => setAsking(false)} onApply={() => save(true)} />
      )}
    </>
  );
}

/* ------------------------- État + interrupteur général + presets --------- */
function StatusCard({ f, child }: Base & { child: Child }) {
  const { t } = useI18n();
  // Éviter de relire 30 jours d’historique à chaque contrôle sans changement.
  const version = f.status.map(({ status }) => status.device_id + "/" + status.updated_at).join(",");
  const history = useFilterHistory(child.family_id, child.id, version);
  const policy = f.policy;
  // Préréglage RÉELLEMENT en vigueur (les cinq réglages), pas seulement age_preset.
  const inForce = matchingPreset(policy);
  const enabled = effectivePolicy(policy).enabled;
  const advised = child.age_profile;
  /** Niveau « liste blanche seule » en attente d'une confirmation. */
  const [asking, setAsking] = useState<AgeProfile | null>(null);
  const opener = useReturnFocus<HTMLButtonElement>(asking !== null);

  /** Presque tout Internet se coupe avec la liste blanche seule : jamais d'un seul geste. */
  function choose(profile: AgeProfile) {
    if (FILTER_PRESETS[profile].whitelist_only && (!policy?.whitelist_only || !enabled)) setAsking(profile);
    else { setAsking(null); applyPreset(profile); }
  }

  function applyPreset(profile: AgeProfile) {
    const p = FILTER_PRESETS[profile];
    f.save("preset", {
      age_preset: profile,
      blocked_categories: p.blocked_categories,
      safe_search: p.safe_search,
      youtube_restriction: p.youtube_restriction,
      whitelist_only: p.whitelist_only,
      ask_to_browse: p.ask_to_browse,
      enabled: true,
    });
  }

  const now = Date.now();
  const deviceStates = f.status.map((d) => (d.supervisionLost ? "stale" : deviceFilterState(d.status, now, enabled)));
  const heroPill: { tone: string; label: string; Icon: typeof ShieldCheck } = (() => {
    if (!f.policyRead || !f.statusRead) {
      return { tone: "neutral", label: t("views.filtering.drawers.notRead"), Icon: Info };
    }
    if (!enabled) {
      return { tone: "neutral", label: t("views.filtering.drawers.statusDisabledByParent"), Icon: CirclePause };
    }
    if (f.status.length === 0) {
      return { tone: "neutral", label: t("views.filtering.drawers.statusUnknown"), Icon: Info };
    }
    if (deviceStates.some((s) => s !== "active" && s !== "quiet" && s !== "paused")) {
      return { tone: "sand", label: t("views.filtering.drawers.statusCutOnDevice"), Icon: TriangleAlert };
    }
    if (deviceStates.every((s) => s === "paused")) {
      return { tone: "neutral", label: t("views.filtering.drawers.statusPaused"), Icon: CirclePause };
    }
    return { tone: "sage", label: t("views.filtering.drawers.statusActive"), Icon: ShieldCheck };
  })();
  const HeroPillIcon = heroPill.Icon;

  return (
    <div className="card filter-hero-card">
      <div className="row between" style={{ gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ margin: 0 }}>{t("views.filtering.drawers.headerTitle", { name: child.display_name })}</h2>
          {f.statusRead && f.status.length === 0 && (
            <p className="muted small" style={{ margin: "4px 0 0" }}>{t("views.filtering.status.noDevice")}</p>
          )}
        </div>
        <span className={`badge ${heroPill.tone}`} data-testid="filter-status-pill" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <HeroPillIcon {...icSm} size={15} />
          <span>{heroPill.label}</span>
        </span>
      </div>

      {f.status.length > 0 && (
        <ul className="filter-device-list" style={{ listStyle: "none", padding: 0, margin: "8px 0 0" }}>
          {f.status.map((d) => (
            <DeviceStatusRow key={d.status.id} f={f} device={d} enabled={enabled}
              episode={history?.find((e) => e.device_id === d.status.device_id && e.duration_seconds === null)} />
          ))}
        </ul>
      )}

      <div style={{ marginTop: 10 }}>
        <FilterSwitch f={f} column="enabled" name={child.display_name} />
      </div>
      {!policy && (
        <p className="note" style={{ marginTop: 10 }}>
          <Info {...icSm} size={16} />
          <span>{t("views.filtering.status.defaultsNotice")}</span>
        </p>
      )}

      {/* Un niveau est TOUJOURS montré (demande du parent du 25/12/2026). LOT 15 (W1) : enfoncé
          seulement si les réglages réels correspondent ; sinon, c'est « Personnalisé » qui l'est. */}
      <div className="row presets" style={{ gap: 8, marginTop: 14 }}>
        {(Object.keys(FILTER_PRESETS) as AgeProfile[]).map((k) => (
          <button key={k} type="button" className={inForce === k ? "primary" : "ghost"} aria-pressed={inForce === k}
            disabled={FILTER_PRESETS[k].whitelist_only && f.allowedCount === null}
            ref={FILTER_PRESETS[k].whitelist_only ? opener : undefined} aria-expanded={FILTER_PRESETS[k].whitelist_only ? asking === k : undefined}
            aria-busy={inForce === k ? f.busy("preset") : undefined} onClick={() => choose(k)}>
            {FILTER_PRESETS[k].label}
            {k === advised && <span className="preset-advised">{t("views.filtering.status.presetAdvised")}</span>}
          </button>
        ))}
        {!inForce && (
          <span className="preset-current" data-testid="preset-current">
            <CircleCheck {...icSm} size={16} />{t(policy ? "views.filtering.status.presetCustomName" : "views.filtering.status.presetStartName")}
          </span>
        )}
      </div>
      <ActionError text={f.errorOf("preset")} />
      {asking && f.allowedCount !== null && (
        <StrictConfirm name={child.display_name} count={f.allowedCount}
          question={t("views.filtering.status.presetConfirm.question", { level: FILTER_PRESETS[asking].label, name: child.display_name })}
          onCancel={() => setAsking(null)} onApply={() => { applyPreset(asking); setAsking(null); }} />
      )}
      {policy && !inForce && (
        <p className="small" style={{ marginTop: 6 }} data-testid="preset-custom">{t("views.filtering.status.presetCustom")}</p>
      )}
      {inForce && inForce !== advised && (
        <p className="note" style={{ marginTop: 10 }} data-testid="preset-differs">
          <Info {...icSm} size={16} />
          <span>{t("views.filtering.status.presetDiffers", {
            name: child.display_name, age: ageProfileLabel(advised), chosen: FILTER_PRESETS[inForce].label, advised: FILTER_PRESETS[advised].label,
          })}</span>
        </p>
      )}

      <FilterHistory rows={history} children={[child]} />

      <details className="family-more-note" style={{ marginTop: 6 }}>
        <summary>{t("views.filtering.drawers.moreInfo")}</summary>
        <div className="stack" style={{ gap: 6, marginTop: 6 }}>
          <p className="muted small" style={{ margin: 0 }}>
            <Trans k="views.filtering.status.intro" tags={{ b: (c) => <b>{c}</b> }} />
          </p>
          <p className="muted small" style={{ margin: 0 }}>
            <Trans k="views.filtering.status.antiBypass" tags={{ b: (c) => <b>{c}</b> }} />
          </p>
          <p className="muted small" style={{ margin: 0 }}>
            {t("views.filtering.status.presetsHint")}
          </p>
        </div>
      </details>
    </div>
  );
}

/** Pastille d'état : la couleur n'est jamais seule (icône + libellé). */
function StateBadge({ state }: { state: DeviceFilterState }) {
  const { t } = useI18n();
  const b = (cls: string, Icon: typeof ShieldOff, label: string) => (
    <span className={`badge${cls ? ` ${cls}` : ""}`}><Icon {...icSm} size={14} />{label}</span>
  );
  switch (state) {
    case "paused": return b("", CirclePause, t("views.filtering.status.badgePaused"));
    case "off": return b("danger", ShieldOff, t("views.filtering.status.badgeDisabled"));
    case "suspended": return b("danger", ShieldOff, t("views.filtering.status.badgeSuspended"));
    case "unstableLoop": return b("warn", ShieldOff, t("views.filtering.status.badgeLoop"));
    case "suspendedUpstream": return b("danger", ShieldOff, t("views.filtering.status.badgeSuspendedUpstream"));
    case "otherVpn": return b("danger", ShieldX, t("views.filtering.status.badgeOtherVpn"));
    case "bypassed": return b("danger", ShieldAlert, t("views.filtering.status.badgeBypassed"));
    case "stale": return b("warn", TriangleAlert, t("views.filtering.status.badgeUncertain"));
    // Sans nouvelles depuis quelques minutes : « actif », mais pastille neutre.
    case "quiet": return b("", ShieldCheck, t("views.filtering.status.badgeActive"));
    case "active": return b("good", ShieldCheck, t("views.filtering.status.badgeActive"));
  }
}

function DeviceStatusRow({ f, device, enabled, episode }: Base & { episode?: FilterEpisode; device: FilterDeviceStatus; enabled: boolean }) {
  const { t } = useI18n();
  const asking = useActions();
  const s = device.status;
  const state = device.supervisionLost ? "stale" : deviceFilterState(s, Date.now(), enabled);
  const react = reactivationState(s);

  // « Demander la réactivation » : affiche la notification « Réactiver » sur le
  // téléphone. L'heure est posée par le serveur (migration 0037). Seulement sur une
  // ligne encore COUPÉE : le serveur consomme la demande dès que l'appareil est actif.
  async function askReactivation(st: FilterStatus) {
    const { error } = await supabase.from("filter_status")
      .update({ reactivation_requested_at: new Date().toISOString() }).eq("id", st.id).eq("vpn_active", false);
    return { error: error ? errorMessage(error) : null };
  }

  let detail: string;
  if (device.supervisionLost) detail = t("views.filtering.status.supervisionLost");
  else if (state === "paused") detail = t("views.filtering.status.pausedDetail");
  else if (state === "off") {
    const off = offDetail(s);
    detail = off.kind === "cut" ? t("views.filtering.status.cutAgo", { ago: fmtAgo(off.at) })
      : off.kind === "lastActive" ? t("views.filtering.status.cutLastActive", { when: fmtAt(off.at) })
        : t("views.filtering.status.neverOn");
  } else if (state === "stale") detail = t("views.filtering.status.silentSince", { ago: fmtAgo(s.updated_at) });
  else if (state === "quiet") detail = t("views.filtering.status.quietSince", { ago: fmtAgo(s.updated_at) });
  else detail = t("views.filtering.status.lastSeen", { when: fmtAt(s.updated_at) });

  const cause = state === "unstableLoop" ? "unstable_loop"
    : state === "paused" ? "parent_pause" : state === "stale" || state === "active" || state === "quiet" ? null : episode?.reason;
  const explanation = cause ? filterExplanation(cause) : null;
  const explain = explanation ? [explanation.reason, explanation.advice].join(" ") : state === "bypassed"
    ? t(s.bypass_reason === "private_dns" ? "views.filtering.status.bypassPrivateDns" : "views.filtering.status.bypassOther")
    : state === "suspended" ? t("views.filtering.status.suspendedPrivateDns")
      : state === "suspendedUpstream" ? t("views.filtering.status.suspendedUpstream")
      : state === "otherVpn" ? t("views.filtering.status.otherVpn") : null;

  return (
    <li style={{ padding: "10px 0", borderBottom: "1px solid var(--c-divider)" }}>
      <div className="row" style={{ gap: 8, justifyContent: "space-between" }}>
        {/* isolate : un nom fourni par l'appareil ne peut pas retourner le texte voisin. */}
        <strong style={{ minWidth: 0, overflowWrap: "anywhere", unicodeBidi: "isolate" }}>
          {device.name ?? t("views.filtering.status.device")}
        </strong>
        <StateBadge state={state} />
      </div>
      <div className="muted small" style={{ marginTop: 2 }}>{detail}</div>

      {explain && (
        <div className="note warn" role="status" style={{ marginTop: 8 }}>
          <ShieldAlert {...icSm} size={16} />
          <span>{explain}</span>
        </div>
      )}

      {canAskReactivation(state) && (
        <div style={{ marginTop: 8 }}>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="ghost" aria-busy={asking.busy(s.id)}
              onClick={() => asking.run(s.id, () => askReactivation(s), f.reloadSettings)}>
              <BellRing {...ic} size={18} />{t("views.filtering.status.askReactivation")}
            </button>
            {react !== "none" && s.reactivation_requested_at && (
              <span className="muted small" role="status">
                {t(react === "shown" ? "views.filtering.status.reactivationShown"
                  : react === "blocked" ? "views.filtering.status.reactivationBlocked"
                    : "views.filtering.status.reactivationSent", { ago: fmtAgo(s.reactivation_requested_at) })}
              </span>
            )}
          </div>
          <ActionError text={asking.errorOf(s.id)} />
          {s.notifications_blocked === true && react === "none" && (
            <div className="note warn" style={{ marginTop: 8 }}>
              <TriangleAlert {...icSm} size={16} />
              <span>{t("views.filtering.status.notificationsBlocked")}</span>
            </div>
          )}
          <p className="muted small" style={{ marginTop: 6 }}>{t("views.filtering.status.reactivationHonest")}</p>
        </div>
      )}
    </li>
  );
}

/* ------------------------- SafeSearch / YouTube / modes ------------------ */
function SafeSearchCard({ f, name }: Base & { name: string }) {
  const { t } = useI18n();
  // Avant le premier enregistrement : on affiche ce que le téléphone applique déjà.
  const p = effectivePolicy(f.policy);
  // Saisie en cours, jamais écrasée par une relecture ; sinon, la valeur BORNÉE enregistrée.
  const [retention, setRetention] = useState<string | null>(null);

  function saveRetention(field: HTMLInputElement) {
    if (retention === null) return;
    const v = clampRetention(retention, p.retention_days);
    setRetention(null);
    if (v !== p.retention_days) f.save("retention_days", { retention_days: v }, field, String(v));
  }

  return (
    <div className="card">
      <h2>{t("views.filtering.safeSearch.title")}</h2>

      <div className="filter-subbox">
        <SettingCheck saving={f} column="safe_search" checked={p.safe_search}>
          <Trans k="views.filtering.safeSearch.forceSafeSearch" tags={{ b: (c) => <b>{c}</b> }} />
        </SettingCheck>
        <p className="muted small" style={{ margin: "2px 0 0" }}>{t("views.filtering.safeSearch.safeSearchHint")}</p>

        <h3 style={{ marginTop: 14 }}>{t("views.filtering.safeSearch.youtubeTitle")}</h3>
        <div className="inline">
          <select aria-label={t("views.filtering.safeSearch.youtubeTitle")} value={p.youtube_restriction} aria-busy={f.busy("youtube_restriction")}
            onChange={(e) => f.save("youtube_restriction", { youtube_restriction: e.target.value as YoutubeMode }, e.target)}>
            {(Object.keys(YOUTUBE_MODE_LABEL) as YoutubeMode[]).map((m) =>
              <option key={m} value={m}>{YOUTUBE_MODE_LABEL[m]}</option>)}
          </select>
          <span className="muted small">{t(`views.filtering.safeSearch.youtubeHint.${p.youtube_restriction}`)}</span>
        </div>
        <ActionError text={f.errorOf("youtube_restriction")} />
        <p className="muted small" style={{ margin: "6px 0 0" }}>{t("views.filtering.safeSearch.whitelistKeepsSafe")}</p>
      </div>

      <div className="filter-subbox">
        <h3 style={{ marginTop: 0 }}>{t("views.filtering.safeSearch.whitelistTitle")}</h3>
        <FilterSwitch f={f} column="whitelist_only" name={name} />
        <p className="muted small" style={{ margin: "2px 0 0" }}>
          {t("views.filtering.safeSearch.whitelistHint")}
        </p>
        {p.whitelist_only && (
          <div className="note" style={{ marginTop: 8 }}>
            <Info {...icSm} size={16} />
            <span>{t("views.filtering.safeSearch.whitelistCompanions")}</span>
          </div>
        )}

        <h3 style={{ marginTop: 14 }}>{t("views.filtering.safeSearch.askToBrowseTitle")}</h3>
        <SettingCheck saving={f} column="ask_to_browse" checked={p.ask_to_browse}>
          <Trans k="views.filtering.safeSearch.askToBrowse" tags={{ b: (c) => <b>{c}</b> }} />
        </SettingCheck>
        <p className="muted small" style={{ margin: "2px 0 0" }}>{t("views.filtering.safeSearch.askToBrowseHint")}</p>
      </div>

      <div className="filter-subbox">
        <h3 style={{ marginTop: 0 }}>{t("views.filtering.safeSearch.journalTitle")}</h3>
        <SettingCheck saving={f} column="log_allowed" checked={p.log_allowed}>
          <Trans k="views.filtering.safeSearch.logAllowed" tags={{ b: (c) => <b>{c}</b> }} />
        </SettingCheck>
        <div className="inline" style={{ marginTop: 8 }}>
          <label className="fld">{t("views.filtering.safeSearch.retentionLabel")}
            <input type="number" min={1} max={365} value={retention ?? p.retention_days} aria-busy={f.busy("retention_days")} style={{ width: 90 }}
              onChange={(e) => setRetention(e.target.value)} onBlur={(e) => saveRetention(e.target)}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
          </label>
          <span className="muted small">{t("views.filtering.safeSearch.retentionHint")}</span>
        </div>
        <ActionError text={f.errorOf("retention_days")} />
      </div>
    </div>
  );
}

/* ------------------------- Catégories (C1/C7) ---------------------------- */
function CategoriesCard({ f }: Base) {
  const { t } = useI18n();
  // Avant le premier enregistrement, le téléphone bloque DÉJÀ la catégorie adulte :
  // la case doit être cochée (l'affichage suit ce qui est réellement appliqué).
  const p = effectivePolicy(f.policy);
  const blocked = new Set(p.blocked_categories);

  // Toute la liste part à chaque fois : elle se calcule depuis ce qui est AFFICHÉ (dernier
  // choix), pas depuis la dernière lecture — deux cases cochées coup sur coup restent toutes les deux.
  function toggle(cat: FilterCategory, on: boolean) {
    const next = new Set(blocked);
    if (on) next.add(cat); else next.delete(cat);
    f.save(`category-${cat}`, { blocked_categories: Array.from(next) });
  }

  return (
    <div className="card">
      <h2>{t("views.filtering.categories.title")}</h2>
      <p className="muted small" style={{ marginTop: -8 }}>
        {t("views.filtering.categories.intro")}
      </p>
      <div className="note" style={{ marginTop: 8 }}>
        <Info {...icSm} size={16} />
        <span>{t("views.filtering.categories.listsNotice")}</span>
      </div>
      {p.whitelist_only && (
        <p className="muted small" style={{ marginTop: 8 }}>{t("views.filtering.categories.whitelistOnlyNotice")}</p>
      )}
      <div className="filter-cat-grid">
        {FILTER_CATEGORIES.map((c) => {
          const Icon = filterCategoryIcon(c.key);
          const isBlocked = blocked.has(c.key);
          // Étendue réelle de la liste du téléphone : le parent sait ce que la case couvre.
          const extent = listExtent(FILTER_LIST_SIZES[c.key]);
          return (
          <div key={c.key} className="filter-cat-cell">
            <label className={`filter-cat-item${isBlocked ? " is-blocked" : ""}`}>
              <input type="checkbox" checked={isBlocked} aria-busy={f.busy(`category-${c.key}`)}
                onChange={(e) => toggle(c.key, e.target.checked)} />
              <span className="app-ic sm" style={{ "--ic-color": filterCategoryColor(c.key) } as CSSProperties}>
                <Icon {...ic} size={18} />
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{c.label}</div>
                <div className="muted small">{c.hint} {t(`views.filtering.categories.extent.${extent.kind}`, { sites: fmt.number(extent.count) })}</div>
              </span>
            </label>
            <ActionError text={f.errorOf(`category-${c.key}`)} />
          </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------- Conflit liste noire / « Autoriser » (m14) ----- */
/**
 * « Autoriser » un site qu'une règle « Bloquer » couvre encore (sous-domaine,
 * ancien « www. », adresse annexe de youtube.com) n'aurait aucun effet : on
 * MONTRE ces règles et on propose de les retirer, après confirmation.
 * (Équivalent minimal dans RequestsView : un module de vue n'exporte qu'un composant.)
 */
function ConflictBox({ site, blockers, onConfirm, onCancel }: {
  site: string; blockers: FilterRule[]; onConfirm: () => void; onCancel: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const count = blockers.length;
  const rules = blockers.map((r) => r.domain).join(", ");
  return (
    <div className="confirm-box" role="group" aria-labelledby={id} style={{ width: "100%", whiteSpace: "normal", fontWeight: 400 }}>
      <p id={id} style={{ margin: 0, overflowWrap: "anywhere" }}>{t("views.filtering.conflict.body", { count, site, rules })}</p>
      <p style={{ margin: "6px 0 0" }}>{t("views.filtering.conflict.question", { count, site })}</p>
      <div className="row" style={{ gap: 8, marginTop: 10 }}>
        <button type="button" className="btn-danger solid" onClick={onConfirm}>
          {t("views.filtering.conflict.confirm", { count })}
        </button>
        <button type="button" className="ghost" onClick={onCancel}>{t("views.filtering.conflict.cancel")}</button>
      </div>
    </div>
  );
}

/* ------------------------- Ask-to-Browse : file d'approbation (C6) ------- */
function AskToBrowseCard({ f }: Base) {
  const { t } = useI18n();
  // Réponse choisie, en attente du retrait confirmé des règles « Bloquer » du site.
  const [confirming, setConfirming] = useState<{ id: string; choice: RequestAnswerChoice } | null>(null);
  const deciding = useActions();

  async function decide(req: AccessRequest, choice: RequestAnswerChoice, blockers: FilterRule[] = []) {
    // Vérification SANS rien modifier (LOT 13b) : jamais d'autorisation en un clic d'une
    // adresse protégée (aucun bouton ; garde en plus).
    const a = choice.approve ? browseApproval(req.payload?.domain, f.rules) : null;
    if (a?.kind === "protected") return { error: t("views.filtering.askToBrowse.protectedRequest") };
    if (a?.kind === "invalid") return { error: t("views.filtering.lists.invalidDomain") };
    const res = await answerRequest(req, choice, { unblock: blockers.map((b) => b.id) });
    if (res.error) return { error: res.error };
    if (!res.decided) {
      void f.reload();
      return { error: t("common.failedFor", {
        what: t("views.requests.describe.browse", { domain: String(req.payload?.domain ?? "") }), message: t("views.requests.changedError") }) };
    }
    f.dropRequest(req.id);
    void f.reloadSettings();
    return { error: null };
  }
  const run = (req: AccessRequest, choice: RequestAnswerChoice, blockers?: FilterRule[]) =>
    void deciding.run(req.id, () => decide(req, choice, blockers));

  return (
    <div className="card">
      <h2>{t("views.filtering.askToBrowse.title")} <span className="muted small">{t("views.filtering.askToBrowse.count", { count: f.browseRequests.length })}</span></h2>
      {deciding.lost(f.browseRequests.map((r) => r.id)).map((text) => <ActionError key={text} text={text} />)}
      {f.browseRequests.length === 0 ? (
        <EmptyState icon={Hand} title={t("views.filtering.askToBrowse.emptyTitle")}
          hint={t("views.filtering.askToBrowse.emptyHint")} />
      ) : (
        f.browseRequests.map((req) => {
          // Nom normalisé ; adresse protégée : pas d'« Autoriser » ; conflit : règles montrées.
          const a = browseApproval(req.payload?.domain, f.rules);
          return (
            <div key={req.id} style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong style={{ minWidth: 0, overflowWrap: "anywhere" }}>{String(req.payload?.domain ?? t("views.filtering.askToBrowse.unknownDomain"))}</strong>
                <span className="badge">{t("views.filtering.askToBrowse.badge")}</span>
              </div>
              {req.child_note && <p className="muted small" style={{ margin: "4px 0" }}>{t("views.filtering.askToBrowse.childNote", { note: req.child_note })}</p>}
              <div className="muted small">{fmtDateTime(req.created_at)}</div>
              {a.kind === "protected" && (
                <div className="note" style={{ marginTop: 8 }}>
                  <Info {...icSm} size={16} />
                  <span>{t("views.filtering.askToBrowse.protectedRequest")}</span>
                </div>
              )}
              {confirming?.id === req.id && a.kind === "conflict" ? (
                <ConflictBox site={a.domain} blockers={a.blockers}
                  onConfirm={() => { setConfirming(null); run(req, confirming.choice, a.blockers); }}
                  onCancel={() => setConfirming(null)} />
              ) : (
                <RequestAnswer req={req} busy={deciding.busy(req.id)} canApprove={a.kind !== "protected"}
                  onAnswer={(choice) => (choice.approve && !choice.today && a.kind === "conflict"
                    ? setConfirming({ id: req.id, choice }) : run(req, choice))} />
              )}
              <ActionError text={deciding.errorOf(req.id)} />
            </div>
          );
        })
      )}
    </div>
  );
}

function ProtectedBlockConfirm({ id, domain, impact, allowConflicts = [], onConfirm, onCancel }: {
  id?: string; domain: string; impact: ProtectedImpact; allowConflicts?: FilterRule[]; onConfirm: () => void; onCancel: () => void;
}) {
  const { t } = useI18n();
  const promptId = useId();
  const shortList = (items: string[], max = 4) => items.length <= max ? items.join(", ")
    : t("views.filtering.lists.andMore", { list: items.slice(0, max).join(", "), count: items.length - max });
  return (
    <div id={id} className="confirm-box" role="group" aria-labelledby={promptId} style={{ marginTop: 6, width: "100%", whiteSpace: "normal", fontWeight: 400 }}>
      <p id={promptId} style={{ margin: 0, overflowWrap: "anywhere" }}>
        {t("views.filtering.lists.confirmBlockProtected", {
          domain, list: shortList([...impact.essential, ...impact.vital]),
        })}
      </p>
      {impact.phone && <p style={{ margin: "6px 0 0" }}>{t("views.filtering.lists.impactPhone")}</p>}
      {impact.publicServices && <p style={{ margin: "6px 0 0" }}>{t("views.filtering.lists.impactPublic")}</p>}
      {impact.vital.length > 0 && (
        <p className="small" style={{ margin: "6px 0 0", overflowWrap: "anywhere" }}>
          {t("views.filtering.lists.impactVital", { list: shortList(impact.vital) })}
        </p>
      )}
      {allowConflicts.length > 0 && (
        <p className="small" style={{ margin: "6px 0 0", overflowWrap: "anywhere" }}>
          {t("views.filtering.conflict.allowConflictNote", {
            count: allowConflicts.length,
            rules: allowConflicts.map((r) => r.domain).join(", "),
          })}
        </p>
      )}
      <div className="row" style={{ gap: 8, marginTop: 10 }}>
        <button type="button" className="btn-danger solid" data-help="journal_block_always" onClick={onConfirm}>
          {t("views.filtering.lists.confirmBlockButton")}
        </button>
        <button type="button" className="ghost" onClick={onCancel}>{t("views.filtering.lists.cancel")}</button>
      </div>
    </div>
  );
}

/* ------------------------- Listes blanche / noire (C2, P15) --------------- */
const LIST_SEARCH_THRESHOLD = 12;

function ListsCard({ f, familyId, childId, allowSite, guardRemoval }: Base & {
  guardRemoval: GuardRemoval;
  familyId: string; childId: string; allowSite: AllowSiteFn;
}) {
  const { t } = useI18n();
  const actions = useActions();
  const allow = useMemo(() => f.rules.filter((r) => r.action === "allow"), [f.rules]);
  const block = useMemo(() => f.rules.filter((r) => r.action === "block"), [f.rules]);

  async function saveRule(d: string, a: FilterRuleAction, allowConflicts: FilterRule[] = []) {
    const domain = ruleDomain(d);
    if (a === "block" && allowConflicts.length > 0) {
      const { data, error: delErr } = await supabase.from("filter_rules")
        .delete().in("id", allowConflicts.map((r) => r.id)).eq("action", "allow").select("id");
      if (delErr) return { error: errorMessage(delErr) };
      if ((data?.length ?? 0) < allowConflicts.length) {
        void f.reloadSettings();
        return { error: t("views.filtering.lists.ruleChangedError") };
      }
    }
    const { error } = await supabase.from("filter_rules").upsert(
      { family_id: familyId, child_id: childId, domain, action: a },
      { onConflict: "child_id,domain" });
    return { error: error ? errorMessage(error) : null };
  }
  async function removeRule(id: string, expectedAction: FilterRuleAction) {
    const { data, error } = await supabase.from("filter_rules")
      .delete().eq("id", id).eq("action", expectedAction).select("id");
    if (error) return { error: errorMessage(error) };
    if ((data?.length ?? 0) < 1) {
      void f.reloadSettings();
      return { error: t("views.filtering.lists.ruleChangedError") };
    }
    return { error: null };
  }

  return (
    <div className="card" style={{ gridColumn: "1 / -1" }}>
      <h2>{t("views.filtering.lists.title")}</h2>
      <p className="muted small" style={{ marginTop: -8, marginBottom: 10 }}>
        {t("views.filtering.lists.introShort")}
      </p>
      <details className="repli site-lists-help">
        <summary>{t("views.filtering.lists.helpToggle")}</summary>
        <div className="repli-corps">
          <p className="muted small">
            <Trans k="views.filtering.lists.intro" tags={{ b: (c) => <b>{c}</b> }} />
          </p>
        </div>
      </details>

      <div className="site-lists-grid">
        <SiteListCard guardRemoval={guardRemoval} action="allow" rules={allow} allRules={f.rules} actions={actions}
          onSave={(d) => saveRule(d, "allow")}
          onAllowWithConflict={(d, blockers) => allowSite(d, blockers)}
          onRemove={(r) => guardRemoval([r], () => actions.run(r.id, () => removeRule(r.id, "allow"), f.reloadSettings))}
          reloadSettings={f.reloadSettings} />
        <SiteListCard guardRemoval={guardRemoval} action="block" rules={block} allRules={f.rules} actions={actions}
          onSave={(d, allowConflicts) => saveRule(d, "block", allowConflicts)}
          onAllowWithConflict={(d, blockers) => allowSite(d, blockers)}
          onRemove={(r) => actions.run(r.id, () => removeRule(r.id, "block"), f.reloadSettings)}
          reloadSettings={f.reloadSettings} />
      </div>
    </div>
  );
}

function SiteListCard({ guardRemoval, action, rules, allRules, actions, onSave, onAllowWithConflict, onRemove, reloadSettings }: {
  guardRemoval: GuardRemoval;
  action: FilterRuleAction;
  rules: FilterRule[];
  allRules: FilterRule[];
  actions: Actions;
  onSave: (domain: string, allowConflicts?: FilterRule[]) => Promise<{ error: string | null }>;
  onAllowWithConflict: AllowSiteFn;
  onRemove: (rule: FilterRule) => void;
  reloadSettings: () => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const listId = useId();
  const isAllow = action === "allow";
  const addressField = useRef<HTMLInputElement>(null);
  const [domain, setDomain] = useState("");
  const [sent, setSent] = useState("");
  const [inputErr, setInputErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<{ domain: string; impact: ProtectedImpact; allowConflicts: FilterRule[] } | null>(null);
  const [conflict, setConflict] = useState<{ domain: string; blockers: FilterRule[] } | null>(null);
  const [allowConflict, setAllowConflict] = useState<{ domain: string; allows: FilterRule[] } | null>(null);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useStepValue<boolean>(`filtering.list.${action}.expanded`, false);

  const sorted = useMemo(
    () => [...rules].sort((a, b) => a.domain.localeCompare(b.domain, locale)),
    [rules, locale],
  );
  const showSearch = rules.length > LIST_SEARCH_THRESHOLD;
  const filtered = useMemo(() => {
    const q = showSearch ? query.trim().toLowerCase() : "";
    return q ? sorted.filter((r) => r.domain.toLowerCase().includes(q)) : sorted;
  }, [sorted, query, showSearch]);
  const canExpand = filtered.length > LIST_SEARCH_THRESHOLD;

  function submit() {
    const n = normalizeDomainInput(domain);
    setPending(null); setConflict(null); setAllowConflict(null);
    if (!n) { setInputErr(t("views.filtering.lists.invalidDomain")); setNotice(null); return; }
    const d = n.domain;
    setInputErr(null);
    setNotice(n.strippedWww ? t("views.filtering.lists.wwwStripped", { domain: d }) : null);
    if (!isAllow) {
      const allows = rulesAllowingBlock(d, allRules);
      if (touchesProtected(d)) { setPending({ domain: d, impact: protectedImpact(d), allowConflicts: allows }); return; }
      if (allows.length) { setAllowConflict({ domain: d, allows }); return; }
    }
    if (isAllow) {
      const blockers = rulesBlockingAllow(d, allRules);
      if (blockers.length) { setConflict({ domain: d, blockers }); return; }
    }
    send(d, () => onSave(d));
  }

  function block(d: string, allows: FilterRule[]) {
    guardRemoval(allows, () => send(d, () => onSave(d, allows)));
  }

  function send(d: string, write: () => Promise<{ error: string | null }>) {
    const [key, typed, address] = [`${action} ${d}`, domain, addressField.current];
    setPending(null); setConflict(null); setAllowConflict(null);
    setSent(key);
    void actions.run(key, async () => {
      const res = await write();
      if (!res.error) clearSent(address, () => setDomain((cur) => (cur === typed ? "" : cur)));
      return res;
    }, reloadSettings);
  }

  const title = t(isAllow ? "views.filtering.lists.allowCardTitle" : "views.filtering.lists.blockCardTitle");
  const effect = t(isAllow ? "views.filtering.lists.allowEffect" : "views.filtering.lists.blockEffect");
  const empty = t(isAllow ? "views.filtering.lists.allowEmpty" : "views.filtering.lists.blockEmpty");

  return (
    <section className={`site-list-card ${isAllow ? "is-allow" : "is-block"}`} data-testid={`site-list-${action}`}>
      <div className="site-list-head">
        <h3>
          {isAllow
            ? <CircleCheck {...ic} size={18} style={{ color: "var(--c-good)" }} />
            : <Ban {...ic} size={18} style={{ color: "var(--c-danger)" }} />}
          <span>{title}</span>
        </h3>
        <span className={`badge ${isAllow ? "good" : "danger"}`} aria-label={t("views.filtering.lists.count", { count: rules.length })}>
          {rules.length}
        </span>
      </div>
      <p className="muted small" style={{ margin: "4px 0 10px" }}>{effect}</p>

      <form className="site-list-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <input ref={addressField} type="text"
          aria-label={`${t("views.filtering.lists.domainLabel")} — ${title}`}
          placeholder={t("views.filtering.lists.domainPlaceholder")}
          value={domain}
          onChange={(e) => { setDomain(e.target.value); setPending(null); setConflict(null); setAllowConflict(null); }} />
        <button type="submit" disabled={!domain.trim()} aria-busy={actions.busy(sent)}
          data-help={isAllow ? "site_list_add_allow" : "site_list_add_block"}
          className={isAllow ? "" : "btn-danger solid"}>
          <Plus {...ic} size={17} strokeWidth={2} />
          {t(isAllow ? "views.filtering.lists.addAllowButton" : "views.filtering.lists.addBlockButton")}
        </button>
      </form>
      <ActionError text={actions.errorOf(sent)} />
      {inputErr && <p className="msg error" style={{ marginTop: 6 }}>{inputErr}</p>}
      {notice && <p className="msg ok" role="status" style={{ marginTop: 6 }}>{notice}</p>}

      {pending && (
        <ProtectedBlockConfirm domain={pending.domain} impact={pending.impact} allowConflicts={pending.allowConflicts}
          onConfirm={() => block(pending.domain, pending.allowConflicts)}
          onCancel={() => setPending(null)} />
      )}
      {conflict && (
        <ConflictBox site={conflict.domain} blockers={conflict.blockers}
          onConfirm={() => send(conflict.domain, () => onAllowWithConflict(conflict.domain, conflict.blockers))}
          onCancel={() => setConflict(null)} />
      )}
      {allowConflict && (
        <div className="confirm-box" role="group" style={{ marginTop: 6, width: "100%", whiteSpace: "normal", fontWeight: 400 }}
          aria-label={t("views.filtering.conflict.blockAllowQuestion", {
            count: allowConflict.allows.length,
            rules: allowConflict.allows.map((r) => r.domain).join(", "),
            site: allowConflict.domain,
          })}>
          <p style={{ margin: 0, overflowWrap: "anywhere" }}>
            {t("views.filtering.conflict.allowConflictNote", {
              count: allowConflict.allows.length,
              rules: allowConflict.allows.map((r) => r.domain).join(", "),
            })}
          </p>
          <p style={{ margin: "6px 0 0", overflowWrap: "anywhere" }}>
            {t("views.filtering.conflict.blockAllowQuestion", {
              count: allowConflict.allows.length,
              rules: allowConflict.allows.map((r) => r.domain).join(", "),
              site: allowConflict.domain,
            })}
          </p>
          <div className="row" style={{ gap: 8, marginTop: 10 }}>
            <button type="button" className="btn-danger solid" data-help="journal_block_always"
              onClick={() => block(allowConflict.domain, allowConflict.allows)}>
              {t("views.filtering.conflict.blockAllowConfirm", { count: allowConflict.allows.length })}
            </button>
            <button type="button" className="ghost" onClick={() => setAllowConflict(null)}>
              {t("views.filtering.lists.cancel")}
            </button>
          </div>
        </div>
      )}

      {showSearch && (
        <div className="site-list-search">
          <Search {...icSm} size={16} aria-hidden="true" />
          <input type="search" value={query}
            aria-label={t("views.filtering.lists.searchLabel", { list: title })}
            placeholder={t("views.filtering.lists.searchPlaceholder")}
            onChange={(e) => setQuery(e.target.value)} />
        </div>
      )}

      {rules.length === 0 ? (
        <p className="muted small" style={{ marginTop: 10, marginBottom: 0 }}>{empty}</p>
      ) : filtered.length === 0 ? (
        <p className="muted small" role="status" style={{ marginTop: 10, marginBottom: 0 }}>{t("views.filtering.lists.searchEmpty")}</p>
      ) : (
        <>
          <div id={listId} className={`site-pills-wrap${canExpand && !expanded ? " is-scrollable" : ""}`}>
            <ul className="site-pills-grid">
              {filtered.map((r) => (
                <li key={r.id} className="site-pill">
                  <div className="site-pill-row">
                    <code title={r.domain}>{r.domain}</code>
                    {r.note === "ask_to_browse" && <span className="muted small">{t("views.filtering.lists.requested")}</span>}
                    <button type="button" className="icon-btn sm" data-help="delete" aria-busy={actions.busy(r.id)}
                      onClick={() => onRemove(r)}
                      aria-label={t("views.filtering.lists.remove", { domain: r.domain })}
                      title={t("views.filtering.lists.remove", { domain: r.domain })}>
                      <X {...ic} size={16} />
                    </button>
                  </div>
                  <ActionError text={actions.errorOf(r.id)} />
                </li>
              ))}
            </ul>
          </div>
          {canExpand && (
            <button type="button" className="link site-list-expand" data-help="site_list_expand"
              aria-expanded={expanded} aria-controls={listId}
              onClick={() => setExpanded(!expanded)}>
              {t(expanded ? "views.filtering.lists.collapseList" : "views.filtering.lists.expandAll")}
            </button>
          )}
        </>
      )}
    </section>
  );
}

/* ------------------------- Journal des sites (F4-F6) ---------------------- */
function JournalCard({ guardRemoval, f, familyId, child, childId, allowSite, erased, onErased, kept }: Base & {
  guardRemoval: GuardRemoval;
  familyId: string; child: Child; childId: string; allowSite: AllowSiteFn;
  erased: boolean; onErased: () => void; kept: RefObject<HTMLDivElement>;
}) {
  const { t } = useI18n();
  const actions = useActions();
  const [view, setView] = useState<JournalView>("sites");
  const [selecting, setSelecting] = useState(false);
  const [journalPeriod, setJournalPeriod] = useStepValue<PeriodChoice>("filtering.journalPeriod", "today", "filter");
  const today = dayKey(0);
  const { journalSearch, setJournalSearch } = f;
  const [queryInput, setQueryInput] = useState(journalSearch.query);
  const p = effectivePolicy(f.policy);

  // Recherche CÔTÉ SERVEUR, après une courte pause de frappe (anti-rebond ~300 ms).
  // Vue « Sites » seulement (voir changeView).
  useEffect(() => {
    const q = queryInput.trim();
    if (view !== "sites" || q === journalSearch.query) return;
    const id = window.setTimeout(() => setJournalSearch(journalQueryFor(view, q, journalSearch.filter)), 300);
    return () => window.clearTimeout(id);
  }, [view, queryInput, journalSearch.query, journalSearch.filter, setJournalSearch]);

  const periodEvents = useMemo(() => {
    if (journalPeriod === "all") return f.events;
    const { from, to } = periodRange(journalPeriod, today);
    return f.events.filter((e) => {
      const d = localDayKey(e.occurred_at);
      return d >= from && d <= to;
    });
  }, [f.events, journalPeriod, today]);

  const ctx = useMemo(() => ({ rules: f.rules, whitelistOnly: p.whitelist_only }), [f.rules, p.whitelist_only]);
  const days = useMemo(() => groupJournal(periodEvents, { ...ctx, query: journalSearch.query, filter: journalSearch.filter }),
    [periodEvents, ctx, journalSearch.query, journalSearch.filter]);
  // LOT 25 — une ligne = un site un jour donné (ses événements chargés) ;
  // « Tout sélectionner (sur ce filtre) » : les lignes de la recherche en cours.
  const groupIds = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const d of days) for (const g of d.sites) m.set(`${d.day}|${g.site}`, g.ids);
    return m;
  }, [days]);
  const webSel = useEraseSelection(useMemo(() => [...groupIds.keys()], [groupIds]));
  const engines = useMemo(() => searchEnginesUsed(periodEvents), [periodEvents]);
  const socialVideo = useMemo(() => socialVideoUsed(periodEvents), [periodEvents]);
  const anyProtected = useMemo(() => days.some((d) => d.sites.some((s) => touchesProtected(s.site))), [days]);

  async function addBlock(site: string, allowConflicts: FilterRule[] = []) {
    const domain = ruleDomain(site);
    if (allowConflicts.length > 0) {
      const removed = await removeRules(allowConflicts.map((r) => r.id), "allow");
      if (removed.error) return removed;
    }
    const { error } = await supabase.from("filter_rules").upsert(
      { family_id: familyId, child_id: childId, domain, action: "block" },
      { onConflict: "child_id,domain" });
    return { error: error ? errorMessage(error) : null };
  }

  async function removeRules(ids: string[], expectedAction: FilterRuleAction = "allow") {
    if (ids.length === 0) return { error: null };
    const { data, error } = await supabase.from("filter_rules")
      .delete().in("id", ids).eq("action", expectedAction).select("id");
    if (error) return { error: errorMessage(error) };
    if ((data?.length ?? 0) < ids.length) {
      void f.reloadSettings();
      return { error: t("views.filtering.lists.ruleChangedError") };
    }
    return { error: null };
  }

  // Recherche et filtre ne servent qu'à la vue « Sites » : « Moteurs » et « Réseaux sociaux
  // et vidéo » se calculent sur le journal NON filtré (rechargé : recherche vide, filtre « Tout »).
  function changeView(v: JournalView) {
    setView(v);
    if (v !== "sites") setQueryInput("");
    const next = journalQueryFor(v, journalSearch.query, journalSearch.filter);
    if (next.query !== journalSearch.query || next.filter !== journalSearch.filter) setJournalSearch(next);
  }

  const searching = journalSearch.query !== "" || journalSearch.filter !== "all" || queryInput.trim() !== "";
  const pendingSearch = queryInput.trim() !== journalSearch.query;
  const empty = f.events.length === 0;
  const nothing = empty && !searching && !f.eventsLoading;   // journal vraiment vide
  const emptyState = <EmptyState icon={FolderOpen} title={t("views.filtering.journal.emptyTitle")}
    hint={t("views.filtering.journal.emptyHint")} />;
  const views: JournalView[] = ["sites", "search", "socialVideo"];
  // Sites simplement ouverts non consignés : le dire, et dire comment les voir quand c'est possible
  // (jamais pour un « jeune enfant » : le serveur refuse ce réglage, migration 0047).
  const partial = p.log_allowed ? null
    : t(child.age_profile === "young_child" ? "views.filtering.journal.partialHintYoung" : "views.filtering.journal.partialHint");

  return (
    <div className="card">
      {view === "sites" && (!empty || erased) ? (
        <EraseBar compact kind="web" familyId={familyId} child={child} sel={webSel}
          toScope={(keys) => ({ ids: keys.flatMap((k) => groupIds.get(k) ?? []) })}
          onErased={onErased} filtered={searching || journalPeriod !== "all"}
          selecting={selecting} onSelectingChange={setSelecting}
          heading={
            <h2 style={{ margin: 0 }}>{t("views.filtering.journal.title")} <span className="muted small">{t("views.filtering.journal.subtitle")}</span></h2>
          } />
      ) : (
        <h2>{t("views.filtering.journal.title")} <span className="muted small">{t("views.filtering.journal.subtitle")}</span></h2>
      )}
      <p className="muted small" style={{ marginTop: 4 }}>
        <Trans k="views.filtering.journal.intro" tags={{ b: (c) => <b>{c}</b> }}
          params={{ count: p.retention_days }} />
      </p>

      <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        <div className="seg screen-periods" role="group" aria-label={t("views.filtering.journal.viewsLabel")}>
          {views.map((v) => (
            <button key={v} type="button" className={view === v ? "on" : ""} aria-pressed={view === v} onClick={() => changeView(v)}>
              {t(`views.filtering.journal.view.${v}`)}
            </button>
          ))}
        </div>
        <PeriodPicker value={journalPeriod} options={WITH_ALL} onChange={setJournalPeriod}
          label={t("views.filtering.journal.periodLabel")} />
      </div>

      {nothing && !erased ? (
        f.eventsError ? <p className="msg error">{f.eventsError}</p> : emptyState
      ) : (
        <>
          {/* flow-root : la marge du dernier texte reste dedans, que la hauteur soit gardée ou non. */}
          <div ref={kept} style={{ display: "flow-root" }}>
            {view === "sites" && (
              <div className="inline" style={{ marginBottom: 8 }}>
                <input type="search" value={queryInput} onChange={(e) => setQueryInput(e.target.value)}
                  aria-label={t("views.filtering.journal.searchLabel")} placeholder={t("views.filtering.journal.searchPlaceholder")}
                  style={{ flex: 1, minWidth: "min(100%, 180px)" }} />
                <select aria-label={t("views.filtering.journal.filterLabel")} value={journalSearch.filter}
                  onChange={(e) => setJournalSearch(journalQueryFor(view, queryInput, e.target.value as JournalFilter))}>
                  <option value="all">{t("views.filtering.journal.filter.all")}</option>
                  <option value="blocked">{t("views.filtering.journal.filter.blocked")}</option>
                  <option value="allowed">{t("views.filtering.journal.filter.allowed")}</option>
                </select>
              </div>
            )}
            {f.eventsError && <p className="msg error">{f.eventsError}</p>}
            {!empty && <PeriodNote events={f.events} hasMore={f.hasMoreEvents} />}
            {!empty && view === "sites" && (
              <>
                <p className="muted small">{t("views.filtering.journal.technicalHint")}</p>
                <p className="muted small">{t("views.filtering.journal.countNote")}</p>
                {anyProtected && (
                  <div className="note" style={{ marginTop: 8 }}>
                    <Info {...icSm} size={16} />
                    <span>{t("views.filtering.journal.protectedNote")}</span>
                  </div>
                )}
              </>
            )}
          </div>
          {empty ? (
            nothing ? emptyState : (
              <p className="muted small" role="status">
                {t(f.eventsLoading || pendingSearch ? "views.filtering.journal.loadingEvents" : "views.filtering.journal.noMatch")}
              </p>
            )
          ) : view === "sites" ? (
            days.length === 0 ? (
              <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                <p className="muted small" role="status" style={{ margin: 0 }}>
                  {t(journalPeriod !== "all" && periodEvents.length === 0 && !searching
                    ? "views.filtering.journal.emptyPeriod" : "views.filtering.journal.noMatch")}
                </p>
                {journalPeriod !== "all" && f.events.length > 0 && (
                  <button type="button" className="link" data-help="period" onClick={() => setJournalPeriod("all")}>
                    {t("views.filtering.journal.showAllPeriod")}
                  </button>
                )}
              </div>
            ) : (
              <>
                {days.map((d) => (
                  <JournalDay key={d.day} day={d.day} sites={d.sites} rules={f.rules} sel={webSel} selecting={selecting} actions={actions}
                    onAllow={(key, site, blockers) => actions.run(key, () => allowSite(site, blockers), f.reloadSettings)}
                    onBlock={(key, site, allowConflicts) => guardRemoval(allowConflicts,
                      () => actions.run(key, () => addBlock(site, allowConflicts), f.reloadSettings))}
                    onRemoveAllow={(key, allowRules) => guardRemoval(allowRules,
                      () => actions.run(key, () => removeRules(allowRules.map((r) => r.id)), f.reloadSettings))} />
                ))}
                <aside className="journal-legend" data-testid="journal-legend" aria-label={t("views.filtering.journal.legendTitle")}>
                  <dl>
                    <div>
                      <dt>{t("views.filtering.journal.legendBlacklistTerm")}</dt>
                      <dd>{t("views.filtering.journal.legendBlacklistDesc")}</dd>
                    </div>
                    <div>
                      <dt>{t("views.filtering.journal.legendNotWhitelistedTerm")}</dt>
                      <dd>{t("views.filtering.journal.legendNotWhitelistedDesc")}</dd>
                    </div>
                  </dl>
                </aside>
              </>
            )
          ) : view === "search" ? (
            <ServiceList icon={Search} items={engines} safeLabel={t("views.filtering.journal.safeBadgeSearch")}
              intro={t("views.filtering.journal.searchIntro")} empty={t("views.filtering.journal.searchEmpty")} partial={partial} />
          ) : (
            <SocialVideoList items={socialVideo} partial={partial} />
          )}
        </>
      )}
      {/* Même sans aucune ligne : ce que le journal ne montre pas, et où le trouver. */}
      {view === "socialVideo" && <SocialVideoHelp />}

      {!empty && (
        <div className="row" style={{ gap: 12, marginTop: 12 }}>
          <span className="muted small">{t("views.filtering.journal.loaded", { count: f.events.length })}</span>
          {f.hasMoreEvents && (
            <button type="button" className="ghost" aria-busy={f.eventsLoading || undefined} onClick={f.loadMoreEvents}>
              {t("views.filtering.journal.loadMore")}
            </button>
          )}
          {f.eventsLoading && <span className="muted small" role="status">{t("views.filtering.journal.loadingEvents")}</span>}
        </div>
      )}
    </div>
  );
}

/** Période RÉELLEMENT couverte par les lignes chargées, et s'il en reste de plus anciennes. */
function PeriodNote({ events, hasMore }: { events: DomainEvent[]; hasMore: boolean }) {
  const { t } = useI18n();
  const period = loadedPeriod(events);
  if (!period) return null;
  const from = new Date(period.from);
  const to = new Date(period.to);
  const day = (d: Date) => fmt.date(d, { day: "numeric", month: "long", year: "numeric" });
  const text = localDayKey(period.from) === localDayKey(period.to)
    ? t("views.filtering.journal.periodSameDay", { day: day(from), fromTime: fmt.time(from), toTime: fmt.time(to) })
    : t("views.filtering.journal.periodRange", { fromDay: day(from), fromTime: fmt.time(from), toDay: day(to), toTime: fmt.time(to) });
  return (
    <p className="muted small" role="status">
      {text} {t(hasMore ? "views.filtering.journal.periodMore" : "views.filtering.journal.periodAll")}
    </p>
  );
}

function ResultBadge({ result, safeLabel }: { result: JournalResult; safeLabel: string }) {
  const { t } = useI18n();
  switch (result.lastAction) {
    case "blocked": return <span className="badge danger">{t("views.filtering.journal.blockedBadge")}</span>;
    case "allowed": return <span className="badge good">{t("enums.domainReason.allowed")}</span>;
    case "rewritten": return <span className="badge accent">{safeLabel}</span>;
  }
}

function PreviousResult({ result }: { result: JournalResult }) {
  const { t } = useI18n();
  const blocked = result.lastAction === "blocked";
  const at = blocked ? result.lastAllowedAt : result.lastBlockedAt;
  return at && (
    <div className="muted small">
      {t(blocked ? "views.filtering.journal.lastAllowed" : "views.filtering.journal.lastBlocked", { when: fmt.dateTimeFull(at) })}
    </div>
  );
}

function JournalDay({ day, sites, rules, sel, selecting, actions, onAllow, onBlock, onRemoveAllow }: {
  day: string; sites: SiteGroup[]; rules: FilterRule[]; sel: EraseSelection; selecting: boolean; actions: Actions;
  onAllow: (key: string, site: string, blockers: FilterRule[]) => void;
  onBlock: (key: string, site: string, allowConflicts: FilterRule[]) => void;
  onRemoveAllow: (key: string, allowRules: FilterRule[]) => void;
}) {
  const { t } = useI18n();
  const panelBaseId = useId();
  const { visible, button, truncated } = useShowMore(sites);
  const [confirming, setConfirming] = useState<{ site: string; kind: "allowConflict" | "blockChoice" | "blockProtected" } | null>(null);
  const cell = (k: "colReason" | "colCount" | "colWhen") => t("common.cellLabel", { label: t(`views.filtering.journal.${k}`) });
  const cols = selecting ? 6 : 5;
  return (
    <section style={{ marginTop: 14 }}>
      <div className="alerts-day-row">
        <h3 className="alerts-day-head filter-day-head">
          {fmt.dayFull(day)} <span className="muted small">{t("views.filtering.journal.daySites", { count: sites.length })}</span>
        </h3>
        <span className="alerts-day-rule" aria-hidden="true" />
      </div>
      <div className={`tbl-wrap journal-tbl-wrap${truncated ? " truncated" : ""}`}><table className={`tbl compact journal-tbl${selecting ? " has-check" : ""}`}>
        <thead><tr>
          {selecting && <th className="col-check"><span className="visually-hidden">{t("erase.selectAll")}</span></th>}
          <th>{t("views.filtering.journal.colSite")}</th><th>{t("views.filtering.journal.colReason")}</th>
          <th>{t("views.filtering.journal.colCount")}</th><th>{t("views.filtering.journal.colWhen")}</th>
          <th><span className="visually-hidden">{t("views.filtering.journal.colAction")}</span></th>
        </tr></thead>
        <tbody>
          {visible.map((s) => {
            const reasons = s.reasons.filter((r) => r.kind !== "allowed" && r.kind !== "safeSearch" && r.kind !== "youtubeRestricted");
            const others = s.hosts.filter((h) => h !== s.site);
            const alwaysAllowed = isAlwaysAllowedSite(s.site, s.hosts);
            // Adresse protégée (googleapis.com, google.com, gstatic.com, gouv.fr…) :
            // jamais de « Bloquer » / « Autoriser » en un clic.
            const prot = touchesProtected(s.site);
            const blockers = blockingRulesFor(s.site, s.hosts, rules);
            const allowRules = allowingRulesFor(s.site, s.hosts, rules);
            const allowConflicts = rulesAllowingBlock(s.site, rules);
            const allowedByRule = rulesCovering(s.site, rules, "allow").length > 0;
            const blockedByRule = rulesCovering(s.site, rules, "block").length > 0;
            // « Autoriser » masqué seulement si une règle l'autorise ET qu'aucune ne le bloque encore.
            const canAllow = !prot && s.blocked > 0 && !(allowedByRule && blockers.length === 0);
            const canBlockOrdinary = !prot && s.allowed > 0 && !blockedByRule;
            const canBlockProtected = prot && !alwaysAllowed && !blockedByRule;
            const key = `${day}|${s.site}`;
            const openKind = confirming?.site === s.site ? confirming.kind : null;
            const panelId = `${panelBaseId}-${s.site.replace(/[^a-z0-9_-]/gi, "_")}`;
            const toggleConfirm = (kind: "allowConflict" | "blockChoice" | "blockProtected") =>
              setConfirming((cur) => (cur?.site === s.site && cur.kind === kind ? null : { site: s.site, kind }));
            return (
              <Fragment key={s.site}>
                <tr>
                  {selecting && (
                    <td className="col-check"><RowCheck sel={sel} id={key} label={`${s.site} — ${fmt.dayFull(day)}`} /></td>
                  )}
                  <td>
                    {/* Un seul bloc : sur mobile, la cellule est une ligne flexible (nom, adresses
                        et conflit s'empileraient côte à côte). Les adresses vont à la ligne. */}
                    <div style={{ minWidth: 0, flex: "1 1 auto", whiteSpace: "normal" }}>
                      <code>{s.site}</code>
                      {others.length > 0 && (
                        <div className="muted small" title={others.join(", ")} style={{ overflowWrap: "anywhere", fontWeight: 400 }}>
                          {t("views.filtering.journal.addresses", { count: others.length, list: others.slice(0, 3).join(", ") })}
                        </div>
                      )}
                      {allowedByRule && blockers.length > 0 && (
                        <div className="small" style={{ color: "var(--c-danger)", fontWeight: 500, overflowWrap: "anywhere" }}>
                          {t("views.filtering.conflict.inline", { count: blockers.length, rules: blockers.map((r) => r.domain).join(", ") })}
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="t-badge" data-label={cell("colReason")}>
                    <div>
                      <ResultBadge result={s} safeLabel={t(s.reasons.some((r) => r.kind === "youtubeRestricted")
                        ? "views.filtering.journal.safeBadgeVideo" : "views.filtering.journal.safeBadgeSearch")} />
                      <PreviousResult result={s} />
                      {reasons.length > 0 && <div className="muted small">
                        {t("views.filtering.journal.blockReasons", { reasons: reasons.map(reasonLabel).join(", ") })}
                      </div>}
                    </div>
                  </td>
                  <td className="small" data-label={cell("colCount")}>
                    {s.blocked > 0 && t("views.filtering.journal.blockedCount", { count: s.blocked })}
                    {s.blocked > 0 && s.allowed > 0 && " · "}
                    {s.allowed > 0 && t("views.filtering.journal.openedCount", { count: s.allowed })}
                  </td>
                  <td className="muted small t-line" data-label={cell("colWhen")}>{fmt.dateTimeFull(s.lastAt)}</td>
                  <td className="t-actions">
                    {alwaysAllowed ? (
                      <span className="muted small">{t("views.filtering.journal.alwaysAllowedShort")}</span>
                    ) : (
                      <div className="row journal-row-actions">
                        {canAllow && (
                          <button type="button" className="ghost" aria-busy={actions.busy(key)}
                            aria-expanded={blockers.length ? openKind === "allowConflict" : undefined}
                            aria-controls={blockers.length && openKind === "allowConflict" ? panelId : undefined}
                            onClick={() => (blockers.length ? toggleConfirm("allowConflict") : onAllow(key, s.site, []))}
                            aria-label={t("views.filtering.journal.allowSite", { site: s.site })}>
                            {t("views.filtering.journal.allowButton")}
                          </button>
                        )}
                        {canBlockOrdinary && (
                          <button type="button" className="ghost" data-help="journal_block" aria-busy={actions.busy(key)}
                            aria-expanded={openKind === "blockChoice"}
                            aria-controls={openKind === "blockChoice" ? panelId : undefined}
                            onClick={() => toggleConfirm("blockChoice")}
                            aria-label={t("views.filtering.journal.blockSite", { site: s.site })}>
                            {t("views.filtering.journal.blockButton")}
                          </button>
                        )}
                        {canBlockProtected && (
                          <button type="button" className="ghost" data-help="journal_block_protected" aria-busy={actions.busy(key)}
                            aria-expanded={openKind === "blockProtected"}
                            aria-controls={openKind === "blockProtected" ? panelId : undefined}
                            onClick={() => toggleConfirm("blockProtected")}
                            aria-label={t("views.filtering.journal.blockSite", { site: s.site })}>
                            {t("views.filtering.journal.blockProtectedButton")}
                          </button>
                        )}
                        {prot && !canBlockProtected && (
                          <span className="muted small">{t("views.filtering.journal.protectedShort")}</span>
                        )}
                      </div>
                    )}
                    <ActionError text={actions.errorOf(key)} />
                  </td>
                </tr>
                {openKind === "allowConflict" && blockers.length > 0 && (
                  <tr>
                    <td colSpan={cols} style={{ whiteSpace: "normal", fontWeight: 400 }}>
                      <div id={panelId}>
                        <ConflictBox site={s.site} blockers={blockers}
                          onConfirm={() => { setConfirming(null); onAllow(key, s.site, blockers); }}
                          onCancel={() => setConfirming(null)} />
                      </div>
                    </td>
                  </tr>
                )}
                {openKind === "blockChoice" && (
                  <tr>
                    <td colSpan={cols} style={{ whiteSpace: "normal", fontWeight: 400 }}>
                      <div id={panelId} className="confirm-box" role="group" aria-label={t("views.filtering.journal.blockChoiceQuestion", { site: s.site })}>
                        <p style={{ margin: 0 }}>{t("views.filtering.journal.blockChoiceQuestion", { site: s.site })}</p>
                        {allowConflicts.length > 0 && (
                          <p className="small" style={{ margin: "6px 0 0", overflowWrap: "anywhere" }}>
                            {t("views.filtering.conflict.allowConflictNote", {
                              count: allowConflicts.length,
                              rules: allowConflicts.map((r) => r.domain).join(", "),
                            })}
                          </p>
                        )}
                        <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                          <button type="button" className="btn-danger solid" data-help="journal_block_always"
                            onClick={() => { setConfirming(null); onBlock(key, s.site, allowConflicts); }}>
                            {t("views.filtering.journal.blockAlwaysButton")}
                          </button>
                          {allowRules.length > 0 && (
                            <button type="button" className="ghost" data-help="journal_remove_whitelist"
                              onClick={() => { setConfirming(null); onRemoveAllow(key, allowRules); }}>
                              {t("views.filtering.journal.removeWhitelistButton")}
                            </button>
                          )}
                          <button type="button" className="ghost" onClick={() => setConfirming(null)}>
                            {t("views.filtering.lists.cancel")}
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
                {openKind === "blockProtected" && (
                  <tr>
                    <td colSpan={cols} style={{ whiteSpace: "normal", fontWeight: 400 }}>
                      <ProtectedBlockConfirm id={panelId} domain={s.site} impact={protectedImpact(s.site)} allowConflicts={allowConflicts}
                        onConfirm={() => { setConfirming(null); onBlock(key, s.site, allowConflicts); }}
                        onCancel={() => setConfirming(null)} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table></div>
      {button}
    </section>
  );
}

/* ------------------------- Vue « Réseaux sociaux et vidéo » ---------------- */
/** Type d'un service et ce qui lui est arrivé : jamais la couleur seule (libellé toujours écrit). */
function ServiceBadges({ u }: { u: SocialVideoUsage }) {
  const { t } = useI18n();
  return (
    <span className="row" style={{ gap: 4 }}>
      <span className="badge">{t(`views.filtering.journal.kind.${u.kinds[0]}`)}</span>
      <ResultBadge result={u} safeLabel={t("views.filtering.journal.safeBadgeVideo")} />
    </span>
  );
}

/** Un service connu : ses jours du plus récent au plus ancien, date et heure écrites en entier. */
function ServiceDays({ u }: { u: SocialVideoUsage }) {
  const { t } = useI18n();
  const { visible, button, truncated } = useShowMore(u.byDay);
  const cell = (k: "colAddresses" | "colCount" | "colWhen") => t("common.cellLabel", { label: t(`views.filtering.journal.${k}`) });
  return (
    <section data-testid={`service-${u.key}`}>
      <div className="service-head">
        <h3>{u.label}</h3>
        <ServiceBadges u={u} />
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        {t("views.filtering.journal.serviceSeen", { count: u.days, when: fmt.dateTimeFull(u.lastAt) })}
      </p>
      <PreviousResult result={u} />
      {/* Colonnes de même largeur d'un service à l'autre ; sur téléphone, chaque valeur garde son libellé. */}
      <div className={`tbl-wrap${truncated ? " truncated" : ""}`}><table className="tbl cols-fixes">
        <colgroup><col style={{ width: "27%" }} /><col style={{ width: "36%" }} /><col style={{ width: "15%" }} /><col style={{ width: "22%" }} /></colgroup>
        <thead><tr>
          <th>{t("views.filtering.journal.colDay")}</th><th>{t("views.filtering.journal.colAddresses")}</th>
          <th>{t("views.filtering.journal.colCount")}</th><th>{t("views.filtering.journal.colWhen")}</th>
        </tr></thead>
        <tbody>
          {visible.map((d) => (
            <tr key={d.day}>
              <td>{fmt.dayFull(d.day)}</td>
              <td className="small" data-label={cell("colAddresses")} title={d.hosts.join(", ")}>
                <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                  {d.hosts.length > 3
                    ? t("views.filtering.journal.addresses", { count: d.hosts.length, list: d.hosts.slice(0, 3).join(", ") })
                    : d.hosts.join(", ")}
                </span>
              </td>
              <td className="small" data-label={cell("colCount")}>
                {d.blocked > 0 && t("views.filtering.journal.blockedCount", { count: d.blocked })}
                {d.blocked > 0 && d.opened > 0 && " · "}
                {d.opened > 0 && t("views.filtering.journal.openedCount", { count: d.opened })}
              </td>
              <td className="muted small" data-label={cell("colWhen")}>{fmt.dateTimeFull(d.lastAt)}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {button}
    </section>
  );
}

function SocialVideoList({ items, partial }: { items: SocialVideoUsage[]; partial: string | null }) {
  const { t } = useI18n();
  return (
    <div data-testid="social-video-journal">
      <p className="muted small">{t("views.filtering.journal.socialVideoIntro")}</p>
      {partial && <p className="muted small">{partial}</p>}
      {items.length > 0 && <p className="muted small">{t("views.filtering.journal.countNote")}</p>}
      {items.length === 0 ? <EmptyState icon={Video} title={t("views.filtering.journal.socialVideoEmpty")} />
        : items.map((u) => <ServiceDays key={u.key} u={u} />)}
    </div>
  );
}

function ServiceList({ icon, items, intro, empty, partial, safeLabel }: {
  icon: typeof Search; items: ServiceUsage[]; intro: string; empty: string; partial: string | null; safeLabel: string;
}) {
  const { t } = useI18n();
  return (
    <div>
      <p className="muted small">{intro}</p>
      {partial && <p className="muted small">{partial}</p>}
      {items.length === 0 ? <EmptyState icon={icon} title={empty} /> : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {items.map((u) => (
            <li key={u.key} className="row"
              style={{ gap: 8, padding: "8px 0", borderBottom: "1px solid var(--c-divider)", justifyContent: "space-between" }}>
              <span>
                <strong>{u.label}</strong>
                <span className="muted small" style={{ marginInlineStart: 8 }}>
                  {t("views.filtering.journal.serviceSeen", { count: u.days, when: fmt.dateTimeFull(u.lastAt) })}
                </span>
              </span>
              <div>
                <ResultBadge result={u} safeLabel={safeLabel} />
                <PreviousResult result={u} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
