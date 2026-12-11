import { EraseBar, RowCheck } from "../EraseBar";
import { useEraseSelection, type EraseSelection } from "../../lib/historyErase";
import { Fragment, useEffect, useId, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import {
  FILTER_CATEGORIES, FILTER_PRESETS, YOUTUBE_MODE_LABEL,
  filterCategoryColor, normalizeDomainInput, reasonLabel, toPolicyUpsert, useFilter,
  type FilterDeviceStatus,
} from "../../lib/filter";
import { approvalStuckMessage, decidePendingRequest, reopenApprovedRequest } from "../../lib/rules";
import {
  CATEGORIES_WITHOUT_LIST, blockingRulesFor, browseApproval, canAskReactivation, clampRetention, deviceFilterState,
  effectivePolicy, groupJournal, journalQueryFor, loadedPeriod, offDetail, protectedImpact, reactivationState,
  reasonKey, rulesBlockingAllow, rulesCovering, searchEnginesUsed, touchesProtected, videoServicesUsed, withoutListlessCategories,
  type DeviceFilterState, type EventReason, type JournalFilter, type JournalView, type ProtectedImpact, type ServiceUsage,
  type SiteGroup,
  matchingPreset,
} from "../../lib/filterJournal";
import { fmtAgo, fmtAt, fmtDateTime, fmtDayLabel, localDayKey } from "../../lib/format";
import type { CSSProperties, ReactNode } from "react";
import {
  Ban, BellRing, CircleCheck, CirclePause, FolderOpen, Hand, Info, Plus, Search, ShieldAlert, ShieldCheck,
  ShieldOff, ShieldX, TriangleAlert, Video, X,
} from "lucide-react";
import { EmptyState, ViewSkeleton, useShowMore } from "../Ui";
import { filterCategoryIcon, ic, icSm } from "../icons";
import { Trans, errorMessage, fmt, useI18n } from "../../i18n";
import type {
  AccessRequest, AgeProfile, Child, DomainEvent, FilterCategory, FilterPolicy,
  FilterRule, FilterRuleAction, FilterStatus, YoutubeMode,
} from "../../lib/types";

/* =============================================================================
   LOT 4 / 13b — Filtrage réseau & contenu (module C). Le filtrage est un
   résolveur DNS LOCAL côté appareil (aucun MITM, aucun déchiffrement, aucune
   inspection de contenu). Cette vue pilote : catégories (C1/C7), listes
   blanche/noire (C2), recherche sécurisée (C3/C4), préréglage par âge (C5),
   demandes d'accès (C6), et affiche le journal de SITES (noms seulement, F4-F6)
   + l'état de la protection (C9) par appareil en service : actif, en pause,
   coupé, suspendu (DNS privé), autre VPN, CONTOURNÉ, sans nouvelles.
   Honnêteté : la vue ne promet rien que l'app enfant ne tienne (catégories sans
   liste, adresses protégées, réactivation à distance impossible, notifications
   coupées, compteurs qui ne sont pas des visites : dits tels quels).
   ============================================================================= */

export function FilteringView({ familyId, child }: { familyId: string; child: Child }) {
  const childId = child.id;
  const f = useFilter(familyId, childId);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  if (f.loading) return <ViewSkeleton compact />;

  // Après une action : réglages, règles, état et demandes rechargés ; le journal
  // déjà chargé (pages plus anciennes comprises) reste en place.
  async function run(fn: () => Promise<{ error?: string | null } | void>) {
    setBusy(true); setMsg(null);
    const res = await fn();
    setBusy(false);
    if (res && res.error) setMsg(res.error);
    else f.reloadSettings();
  }

  async function savePolicy(patch: Partial<FilterPolicy>) {
    const base = toPolicyUpsert(f.policy, familyId, childId);
    const { error } = await supabase.from("filter_policy")
      .upsert({ ...base, ...patch }, { onConflict: "child_id" });
    return { error: error ? errorMessage(error) : null };
  }

  /**
   * Autorise un site (journal ou demande d'accès). [blockers] : règles « Bloquer »
   * qui le couvrent encore sous une autre forme — retirées d'abord, après
   * confirmation du parent (sinon l'autorisation resterait sans effet).
   */
  async function allowSite(site: string, blockers: FilterRule[], note: string | null = null) {
    if (blockers.length) {
      const { error } = await supabase.from("filter_rules").delete().in("id", blockers.map((r) => r.id));
      if (error) return { error: errorMessage(error) };
    }
    const { error } = await supabase.from("filter_rules").upsert(
      { family_id: familyId, child_id: childId, domain: site, action: "allow", ...(note ? { note } : {}) },
      { onConflict: "child_id,domain" });
    return { error: error ? errorMessage(error) : null };
  }

  return (
    <div className="grid dash">
      {f.error && <p className="msg error" style={{ gridColumn: "1 / -1" }}>{f.error}</p>}
      {msg && <p className="msg error" style={{ gridColumn: "1 / -1" }}>{msg}</p>}

      {/* Deux colonnes équilibrées : état + catégories ; recherche sécurisée + demandes. */}
      <div className="stack">
        <StatusCard f={f} busy={busy} run={run} savePolicy={savePolicy} child={child} />
        <CategoriesCard f={f} busy={busy} run={run} savePolicy={savePolicy} />
      </div>
      <div className="stack">
        <SafeSearchCard f={f} busy={busy} run={run} savePolicy={savePolicy} />
        <AskToBrowseCard f={f} busy={busy} run={run} allowSite={allowSite} />
      </div>
      <ListsCard f={f} familyId={familyId} childId={childId} busy={busy} run={run} allowSite={allowSite} />
      {/* key : recherche et vue repartent de zéro quand on change d'enfant. */}
      <JournalCard key={childId} f={f} familyId={familyId} child={child} childId={childId} busy={busy} run={run} allowSite={allowSite} />
    </div>
  );
}

type SaveFn = (patch: Partial<FilterPolicy>) => Promise<{ error: string | null }>;
type RunFn = (fn: () => Promise<{ error?: string | null } | void>) => void;
type AllowSiteFn = (site: string, blockers: FilterRule[], note?: string | null) => Promise<{ error: string | null }>;
interface Base { f: ReturnType<typeof useFilter>; busy: boolean; run: RunFn; savePolicy: SaveFn; }

/* ------------------------- État + interrupteur général + presets --------- */
function StatusCard({ f, busy, run, savePolicy, child }: Base & { child: Child }) {
  const { t } = useI18n();
  const policy = f.policy;
  // Préréglage RÉELLEMENT en vigueur (les cinq réglages), pas seulement age_preset.
  const inForce = matchingPreset(policy);
  const enabled = effectivePolicy(policy).enabled;

  async function applyPreset(profile: AgeProfile) {
    const p = FILTER_PRESETS[profile];
    return savePolicy({
      age_preset: profile,
      blocked_categories: p.blocked_categories,
      safe_search: p.safe_search,
      youtube_restriction: p.youtube_restriction,
      whitelist_only: p.whitelist_only,
      ask_to_browse: p.ask_to_browse,
      enabled: true,
    });
  }

  return (
    <div className="card">
      <h2>{t("views.filtering.status.title")}</h2>
      <p className="muted small" style={{ marginTop: -8 }}>
        <Trans k="views.filtering.status.intro" tags={{ b: (c) => <b>{c}</b> }} />
      </p>

      <label className="check">
        <input type="checkbox" checked={enabled} disabled={busy}
          onChange={(e) => run(() => savePolicy({ enabled: e.target.checked }))} />
        <span><Trans k="views.filtering.status.enableToggle" tags={{ b: (c) => <b>{c}</b> }} params={{ name: child.display_name }} /></span>
      </label>
      {!policy && (
        <p className="note" style={{ marginTop: 10 }}>
          <Info {...icSm} size={16} />
          <span>{t("views.filtering.status.defaultsNotice")}</span>
        </p>
      )}

      <h3 style={{ marginTop: 18 }}>{t("views.filtering.status.protectionTitle")}</h3>
      {f.status.length === 0 ? (
        <p className="muted small">
          {t("views.filtering.status.noDevice")}
        </p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {f.status.map((d) => (
            <DeviceStatusRow key={d.status.id} device={d} enabled={enabled} busy={busy} run={run} />
          ))}
        </ul>
      )}
      <p className="muted small" style={{ marginTop: 6 }}>
        <Trans k="views.filtering.status.antiBypass" tags={{ b: (c) => <b>{c}</b> }} />
      </p>

      <h3 style={{ marginTop: 18 }}>{t("views.filtering.status.presetsTitle")}</h3>
      <div className="row" style={{ gap: 8 }}>
        {(Object.keys(FILTER_PRESETS) as AgeProfile[]).map((k) => (
          <button key={k} type="button" className={inForce === k ? "" : "ghost"} aria-pressed={inForce === k} disabled={busy}
            onClick={() => run(() => applyPreset(k))}>{FILTER_PRESETS[k].label}</button>
        ))}
      </div>
      {/* LOT 15 (W1) : enfoncé seulement si les réglages réels correspondent. */}
      {policy && !inForce && (
        <p className="small" style={{ marginTop: 6 }} data-testid="preset-custom">{t("views.filtering.status.presetCustom")}</p>
      )}
      <p className="muted small" style={{ marginTop: 6 }}>
        {t("views.filtering.status.presetsHint")}
      </p>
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
    case "suspendedUpstream": return b("danger", ShieldOff, t("views.filtering.status.badgeSuspendedUpstream"));
    case "otherVpn": return b("danger", ShieldX, t("views.filtering.status.badgeOtherVpn"));
    case "bypassed": return b("danger", ShieldAlert, t("views.filtering.status.badgeBypassed"));
    case "stale": return b("warn", TriangleAlert, t("views.filtering.status.badgeUncertain"));
    // Sans nouvelles depuis quelques minutes : « actif », mais pastille neutre.
    case "quiet": return b("", ShieldCheck, t("views.filtering.status.badgeActive"));
    case "active": return b("good", ShieldCheck, t("views.filtering.status.badgeActive"));
  }
}

function DeviceStatusRow({ device, enabled, busy, run }: {
  device: FilterDeviceStatus; enabled: boolean; busy: boolean; run: RunFn;
}) {
  const { t } = useI18n();
  const s = device.status;
  const state = deviceFilterState(s, Date.now(), enabled);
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
  if (state === "paused") detail = t("views.filtering.status.pausedDetail");
  else if (state === "off") {
    const off = offDetail(s);
    detail = off.kind === "cut" ? t("views.filtering.status.cutAgo", { ago: fmtAgo(off.at) })
      : off.kind === "lastActive" ? t("views.filtering.status.cutLastActive", { when: fmtAt(off.at) })
        : t("views.filtering.status.neverOn");
  } else if (state === "stale") detail = t("views.filtering.status.silentSince", { ago: fmtAgo(s.updated_at) });
  else if (state === "quiet") detail = t("views.filtering.status.quietSince", { ago: fmtAgo(s.updated_at) });
  else detail = t("views.filtering.status.lastSeen", { when: fmtAt(s.updated_at) });

  const explain = state === "bypassed"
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
            <button type="button" className="ghost" disabled={busy} onClick={() => run(() => askReactivation(s))}>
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
function SafeSearchCard({ f, busy, run, savePolicy }: Base) {
  const { t } = useI18n();
  // Avant le premier enregistrement : on affiche ce que le téléphone applique déjà.
  const p = effectivePolicy(f.policy);
  // Champ contrôlé : après l'enregistrement, il montre la valeur BORNÉE réellement enregistrée.
  const [retention, setRetention] = useState(String(p.retention_days));
  useEffect(() => { setRetention(String(p.retention_days)); }, [p.retention_days]);

  function saveRetention() {
    const v = clampRetention(retention, p.retention_days);
    setRetention(String(v));
    if (v === p.retention_days) return;
    run(async () => {
      const res = await savePolicy({ retention_days: v });
      if (res.error) setRetention(String(p.retention_days));
      return res;
    });
  }

  return (
    <div className="card">
      <h2>{t("views.filtering.safeSearch.title")}</h2>

      <label className="check">
        <input type="checkbox" checked={p.safe_search} disabled={busy}
          onChange={(e) => run(() => savePolicy({ safe_search: e.target.checked }))} />
        <span><Trans k="views.filtering.safeSearch.forceSafeSearch" tags={{ b: (c) => <b>{c}</b> }} /></span>
      </label>
      <p className="muted small" style={{ marginTop: -2 }}>{t("views.filtering.safeSearch.safeSearchHint")}</p>

      <h3 style={{ marginTop: 16 }}>{t("views.filtering.safeSearch.youtubeTitle")}</h3>
      <div className="inline">
        <select aria-label={t("views.filtering.safeSearch.youtubeTitle")} value={p.youtube_restriction} disabled={busy}
          onChange={(e) => run(() => savePolicy({ youtube_restriction: e.target.value as YoutubeMode }))}>
          {(Object.keys(YOUTUBE_MODE_LABEL) as YoutubeMode[]).map((m) =>
            <option key={m} value={m}>{YOUTUBE_MODE_LABEL[m]}</option>)}
        </select>
        <span className="muted small">{t(`views.filtering.safeSearch.youtubeHint.${p.youtube_restriction}`)}</span>
      </div>
      <p className="muted small" style={{ marginTop: 6 }}>{t("views.filtering.safeSearch.whitelistKeepsSafe")}</p>

      <h3 style={{ marginTop: 16 }}>{t("views.filtering.safeSearch.whitelistTitle")}</h3>
      <label className="check">
        <input type="checkbox" checked={p.whitelist_only} disabled={busy}
          onChange={(e) => run(() => savePolicy({ whitelist_only: e.target.checked }))} />
        <span><Trans k="views.filtering.safeSearch.whitelistOnly" tags={{ b: (c) => <b>{c}</b> }} /></span>
      </label>
      <p className="muted small" style={{ marginTop: -2 }}>
        {t("views.filtering.safeSearch.whitelistHint")}
      </p>
      {p.whitelist_only && (
        <div className="note" style={{ marginTop: 8 }}>
          <Info {...icSm} size={16} />
          <span>{t("views.filtering.safeSearch.whitelistCompanions")}</span>
        </div>
      )}

      <h3 style={{ marginTop: 16 }}>{t("views.filtering.safeSearch.askToBrowseTitle")}</h3>
      <label className="check">
        <input type="checkbox" checked={p.ask_to_browse} disabled={busy}
          onChange={(e) => run(() => savePolicy({ ask_to_browse: e.target.checked }))} />
        <span><Trans k="views.filtering.safeSearch.askToBrowse" tags={{ b: (c) => <b>{c}</b> }} /></span>
      </label>
      <p className="muted small" style={{ marginTop: -2 }}>{t("views.filtering.safeSearch.askToBrowseHint")}</p>

      <h3 style={{ marginTop: 16 }}>{t("views.filtering.safeSearch.journalTitle")}</h3>
      <label className="check">
        <input type="checkbox" checked={p.log_allowed} disabled={busy}
          onChange={(e) => run(() => savePolicy({ log_allowed: e.target.checked }))} />
        <span><Trans k="views.filtering.safeSearch.logAllowed" tags={{ b: (c) => <b>{c}</b> }} /></span>
      </label>
      <div className="inline" style={{ marginTop: 8 }}>
        <label className="fld">{t("views.filtering.safeSearch.retentionLabel")}
          <input type="number" min={1} max={365} value={retention} disabled={busy} style={{ width: 90 }}
            onChange={(e) => setRetention(e.target.value)} onBlur={saveRetention}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
        </label>
        <span className="muted small">{t("views.filtering.safeSearch.retentionHint")}</span>
      </div>
    </div>
  );
}

/* ------------------------- Catégories (C1/C7) ---------------------------- */
function CategoriesCard({ f, busy, run, savePolicy }: Base) {
  const { t } = useI18n();
  // Avant le premier enregistrement, le téléphone bloque DÉJÀ la catégorie adulte :
  // la case doit être cochée (l'affichage suit ce qui est réellement appliqué).
  const p = effectivePolicy(f.policy);
  const blocked = new Set(p.blocked_categories);

  function toggle(cat: FilterCategory, on: boolean) {
    const next = new Set(blocked);
    if (on) next.add(cat); else next.delete(cat);
    // Une catégorie sans liste n'est jamais enregistrée : le téléphone la compterait « bloquée ».
    return savePolicy({ blocked_categories: withoutListlessCategories(Array.from(next)) });
  }

  return (
    <div className="card">
      <h2>{t("views.filtering.categories.title")}</h2>
      <p className="muted small" style={{ marginTop: -8 }}>
        {t("views.filtering.categories.intro")}
      </p>
      <div className="note warn" style={{ marginTop: 8 }}>
        <TriangleAlert {...icSm} size={16} />
        <span>{t("views.filtering.categories.samplesNotice")}</span>
      </div>
      {p.whitelist_only && (
        <p className="muted small" style={{ marginTop: 8 }}>{t("views.filtering.categories.whitelistOnlyNotice")}</p>
      )}
      <div style={{ marginTop: 8 }}>
        {FILTER_CATEGORIES.map((c) => {
          const Icon = filterCategoryIcon(c.key);
          // Catégorie SANS liste de sites : la cocher ne protégerait de rien.
          const empty = CATEGORIES_WITHOUT_LIST.includes(c.key);
          return (
          <label key={c.key} className="row"
            style={{ gap: 12, padding: "10px 4px", borderBottom: "1px solid var(--c-divider)", flexWrap: "nowrap" }}>
            <input type="checkbox" checked={!empty && blocked.has(c.key)} disabled={busy || empty}
              onChange={(e) => run(() => toggle(c.key, e.target.checked))} />
            <span className="app-ic sm" style={{ "--ic-color": filterCategoryColor(c.key) } as CSSProperties}>
              <Icon {...ic} size={18} />
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>
                {c.label}
                {empty && <span className="badge warn" style={{ marginInlineStart: 8 }}>{t("views.filtering.categories.noListBadge")}</span>}
              </div>
              <div className="muted small">{empty ? t("views.filtering.categories.noListHint") : c.hint}</div>
            </span>
          </label>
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
function ConflictBox({ site, blockers, busy, onConfirm, onCancel }: {
  site: string; blockers: FilterRule[]; busy: boolean; onConfirm: () => void; onCancel: () => void;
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
        <button type="button" className="btn-danger solid" disabled={busy} onClick={onConfirm}>
          {t("views.filtering.conflict.confirm", { count })}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>{t("views.filtering.conflict.cancel")}</button>
      </div>
    </div>
  );
}

/* ------------------------- Ask-to-Browse : file d'approbation (C6) ------- */
function AskToBrowseCard({ f, busy, run, allowSite }: {
  f: ReturnType<typeof useFilter>; busy: boolean; run: RunFn; allowSite: AllowSiteFn;
}) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState<string | null>(null);   // id de la demande

  async function decide(req: AccessRequest, approve: boolean, blockers: FilterRule[] = []) {
    // 0) Vérification SANS rien modifier (LOT 13b) : jamais d'autorisation en un
    //    clic d'une adresse protégée (aucun bouton ; garde en plus).
    const a = approve ? browseApproval(req.payload?.domain, f.rules) : null;
    if (a?.kind === "protected") return { error: t("views.filtering.askToBrowse.protectedRequest") };
    const { data: auth } = await supabase.auth.getUser();
    // 1) Décision GARDÉE (LOT 13a) : seulement la demande TELLE QU'AFFICHÉE
    //    (toujours en attente, même domaine). Sinon rien n'est modifié ni autorisé.
    const res = await decidePendingRequest(req, {
      status: approve ? "approved" : "denied", decidedBy: auth.user?.id ?? null,
    });
    if (res.error) return { error: res.error };
    if (!res.decided) { f.reload(); return { error: t("views.requests.changedError") }; }

    // 2) Ensuite seulement : le site rejoint la liste blanche (nom normalisé, règles
    //    « Bloquer » en conflit retirées après confirmation — allowSite du LOT 13b).
    if (a && a.kind !== "invalid") {
      const allowed = await allowSite(a.domain, blockers, "ask_to_browse");
      if (allowed.error) {
        // Le site n'a pas été autorisé : la demande repasse en attente. Si même
        // cela échoue, elle reste « acceptée » sans effet → on le dit et on recharge.
        const reopen = await reopenApprovedRequest(req.id);
        if (reopen.error) { f.reload(); return { error: approvalStuckMessage(req, allowed.error) }; }
        return { error: allowed.error };
      }
    }
    return { error: null };
  }

  return (
    <div className="card">
      <h2>{t("views.filtering.askToBrowse.title")} <span className="muted small">{t("views.filtering.askToBrowse.count", { count: f.browseRequests.length })}</span></h2>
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
              {confirming === req.id && a.kind === "conflict" ? (
                <ConflictBox site={a.domain} blockers={a.blockers} busy={busy}
                  onConfirm={() => { setConfirming(null); run(() => decide(req, true, a.blockers)); }}
                  onCancel={() => setConfirming(null)} />
              ) : (
                <div className="row" style={{ gap: 8, marginTop: 8 }}>
                  {a.kind !== "protected" && (
                    <button disabled={busy} onClick={() => (a.kind === "conflict" ? setConfirming(req.id) : run(() => decide(req, true)))}>
                      {t("views.filtering.askToBrowse.allowButton")}
                    </button>
                  )}
                  <button className="ghost" disabled={busy} onClick={() => run(() => decide(req, false))}>{t("views.filtering.askToBrowse.denyButton")}</button>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

/* ------------------------- Listes blanche / noire (C2) ------------------- */
function ListsCard({ f, familyId, childId, busy, run, allowSite }: {
  f: ReturnType<typeof useFilter>; familyId: string; childId: string; busy: boolean; run: RunFn; allowSite: AllowSiteFn;
}) {
  const { t } = useI18n();
  const promptId = useId();
  const [domain, setDomain] = useState("");
  const [action, setAction] = useState<FilterRuleAction>("block");
  const [inputErr, setInputErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Blocage d'un domaine qui touche des adresses protégées : en attente de confirmation.
  const [pending, setPending] = useState<{ domain: string; impact: ProtectedImpact } | null>(null);
  // « Autoriser » un site qu'une règle « Bloquer » bloquerait encore : en attente de confirmation.
  const [conflict, setConflict] = useState<{ domain: string; blockers: FilterRule[] } | null>(null);

  const allow = f.rules.filter((r) => r.action === "allow");
  const block = f.rules.filter((r) => r.action === "block");

  function submit() {
    // Valide AVANT d'appeler run (un domaine invalide ne doit pas déclencher de reload).
    const n = normalizeDomainInput(domain);
    setPending(null); setConflict(null);
    if (!n) { setInputErr(t("views.filtering.lists.invalidDomain")); setNotice(null); return; }
    const d = n.domain;
    setInputErr(null);
    // « www. » retiré : on le DIT (la règle couvre tout le site, pas une seule adresse).
    setNotice(n.strippedWww ? t("views.filtering.lists.wwwStripped", { domain: d }) : null);
    // Bloquer googleapis.com, google.com… couperait notifications, Play Store, connexion :
    // jamais sans une confirmation qui dit ce qui casserait.
    if (action === "block" && touchesProtected(d)) { setPending({ domain: d, impact: protectedImpact(d) }); return; }
    // Autoriser alors qu'une règle « Bloquer » plus précise (m.exemple.fr) ou une adresse
    // annexe (googlevideo.com) le bloque encore : on MONTRE ces règles, retrait après confirmation.
    if (action === "allow") {
      const blockers = rulesBlockingAllow(d, f.rules);
      if (blockers.length) { setConflict({ domain: d, blockers }); return; }
    }
    save(d, action);
  }
  function removeAndAllow(d: string, blockers: FilterRule[]) {
    setConflict(null);
    run(async () => {
      const res = await allowSite(d, blockers);
      if (!res.error) setDomain("");
      return res;
    });
  }
  function save(d: string, a: FilterRuleAction) {
    setPending(null);
    run(async () => {
      const { error } = await supabase.from("filter_rules").upsert(
        { family_id: familyId, child_id: childId, domain: d, action: a },
        { onConflict: "child_id,domain" });
      if (!error) setDomain("");
      return { error: error ? errorMessage(error) : null };
    });
  }
  async function remove(id: string) {
    const { error } = await supabase.from("filter_rules").delete().eq("id", id);
    return { error: error ? errorMessage(error) : null };
  }
  const shortList = (items: string[], max = 4) => items.length <= max ? items.join(", ")
    : t("views.filtering.lists.andMore", { list: items.slice(0, max).join(", "), count: items.length - max });

  return (
    <div className="card" style={{ gridColumn: "1 / -1" }}>
      <h2>{t("views.filtering.lists.title")}</h2>
      <p className="muted small" style={{ marginTop: -8 }}>
        <Trans k="views.filtering.lists.intro" tags={{ b: (c) => <b>{c}</b> }} />
      </p>
      <form className="inline" onSubmit={(e) => { e.preventDefault(); submit(); }} style={{ marginBottom: 6 }}>
        <input aria-label={t("views.filtering.lists.domainLabel")} placeholder={t("views.filtering.lists.domainPlaceholder")} value={domain}
          onChange={(e) => { setDomain(e.target.value); setPending(null); setConflict(null); }}
          style={{ flex: 1, minWidth: 200 }} />
        <select aria-label={t("views.filtering.lists.actionLabel")} value={action}
          onChange={(e) => { setAction(e.target.value as FilterRuleAction); setPending(null); setConflict(null); }}>
          <option value="block">{t("views.filtering.lists.actionBlock")}</option>
          <option value="allow">{t("views.filtering.lists.actionAllow")}</option>
        </select>
        <button disabled={busy || !domain.trim()} type="submit"><Plus {...ic} size={18} strokeWidth={2} />{t("views.filtering.lists.addButton")}</button>
      </form>
      {inputErr && <p className="msg error" style={{ marginTop: 0 }}>{inputErr}</p>}
      {notice && <p className="msg ok" role="status" style={{ marginTop: 0 }}>{notice}</p>}
      {pending && (
        <div className="confirm-box" role="group" aria-labelledby={promptId} style={{ marginTop: 6 }}>
          <p id={promptId} style={{ margin: 0, overflowWrap: "anywhere" }}>
            {t("views.filtering.lists.confirmBlockProtected", {
              domain: pending.domain, list: shortList([...pending.impact.essential, ...pending.impact.vital]),
            })}
          </p>
          {pending.impact.phone && <p style={{ margin: "6px 0 0" }}>{t("views.filtering.lists.impactPhone")}</p>}
          {pending.impact.publicServices && <p style={{ margin: "6px 0 0" }}>{t("views.filtering.lists.impactPublic")}</p>}
          {pending.impact.vital.length > 0 && (
            <p className="small" style={{ margin: "6px 0 0", overflowWrap: "anywhere" }}>
              {t("views.filtering.lists.impactVital", { list: shortList(pending.impact.vital) })}
            </p>
          )}
          <div className="row" style={{ gap: 8, marginTop: 10 }}>
            <button type="button" className="btn-danger solid" disabled={busy} onClick={() => save(pending.domain, "block")}>
              {t("views.filtering.lists.confirmBlockButton")}
            </button>
            <button type="button" className="ghost" disabled={busy} onClick={() => setPending(null)}>{t("views.filtering.lists.cancel")}</button>
          </div>
        </div>
      )}
      {conflict && (
        <ConflictBox site={conflict.domain} blockers={conflict.blockers} busy={busy}
          onConfirm={() => removeAndAllow(conflict.domain, conflict.blockers)}
          onCancel={() => setConflict(null)} />
      )}

      <div className="grid cols-2" style={{ gap: 16, marginTop: 10 }}>
        <DomainList title={t("views.filtering.lists.allowTitle")} icon={<CircleCheck {...ic} size={18} style={{ color: "var(--c-good)" }} />} rules={allow} busy={busy}
          onRemove={(id) => run(() => remove(id))} empty={t("views.filtering.lists.allowEmpty")} />
        <DomainList title={t("views.filtering.lists.blockTitle")} icon={<Ban {...ic} size={18} style={{ color: "var(--c-danger)" }} />} rules={block} busy={busy}
          onRemove={(id) => run(() => remove(id))} empty={t("views.filtering.lists.blockEmpty")} />
      </div>
    </div>
  );
}

function DomainList({ title, icon, rules, busy, onRemove, empty }: {
  title: string; icon: ReactNode; rules: ReturnType<typeof useFilter>["rules"];
  busy: boolean; onRemove: (id: string) => void; empty: string;
}) {
  const { t } = useI18n();
  const { visible, button, truncated } = useShowMore(rules);
  return (
    <div>
      <h3 className="row" style={{ gap: 8 }}>{icon} {title} <span className="muted small">{t("views.filtering.lists.count", { count: rules.length })}</span></h3>
      {rules.length === 0 ? <p className="muted small">{empty}</p> : (
        <>
        <ul className={truncated ? "truncated" : undefined} style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {visible.map((r) => (
            <li key={r.id} className="row"
              style={{ gap: 8, padding: "4px 0", borderBottom: "1px solid var(--c-divider)", justifyContent: "space-between", flexWrap: "nowrap" }}>
              <code style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{r.domain}</code>
              <span className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
                {r.note === "ask_to_browse" && <span className="muted small" style={{ marginInlineEnd: 8 }}>{t("views.filtering.lists.requested")}</span>}
                <button type="button" className="icon-btn sm" disabled={busy} onClick={() => onRemove(r.id)}
                  aria-label={t("views.filtering.lists.remove", { domain: r.domain })} title={t("views.filtering.lists.remove", { domain: r.domain })}>
                  <X {...ic} size={18} />
                </button>
              </span>
            </li>
          ))}
        </ul>
        {button}
        </>
      )}
    </div>
  );
}

/* ------------------------- Journal des sites (F4-F6) ---------------------- */
function JournalCard({ f, familyId, child, childId, busy, run, allowSite }: {
  f: ReturnType<typeof useFilter>; familyId: string; child: Child; childId: string; busy: boolean; run: RunFn; allowSite: AllowSiteFn;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<JournalView>("sites");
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

  const ctx = useMemo(() => ({ rules: f.rules, whitelistOnly: p.whitelist_only }), [f.rules, p.whitelist_only]);
  const days = useMemo(() => groupJournal(f.events, { ...ctx, query: journalSearch.query, filter: journalSearch.filter }),
    [f.events, ctx, journalSearch.query, journalSearch.filter]);
  // LOT 25 — une ligne = un site un jour donné (ses événements chargés) ;
  // « Tout sélectionner (sur ce filtre) » : les lignes de la recherche en cours.
  const groupIds = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const d of days) for (const g of d.sites) m.set(`${d.day}|${g.site}`, g.ids);
    return m;
  }, [days]);
  const webSel = useEraseSelection(useMemo(() => [...groupIds.keys()], [groupIds]));
  const engines = useMemo(() => searchEnginesUsed(f.events), [f.events]);
  const videos = useMemo(() => videoServicesUsed(f.events), [f.events]);
  const anyProtected = useMemo(() => days.some((d) => d.sites.some((s) => touchesProtected(s.site))), [days]);

  async function addBlock(site: string) {
    const { error } = await supabase.from("filter_rules").upsert(
      { family_id: familyId, child_id: childId, domain: site, action: "block" },
      { onConflict: "child_id,domain" });
    return { error: error ? errorMessage(error) : null };
  }

  // Recherche et filtre ne servent qu'à la vue « Sites » : « Moteurs » et « Vidéo »
  // se calculent sur le journal NON filtré (rechargé : recherche vide, filtre « Tout »).
  function changeView(v: JournalView) {
    setView(v);
    if (v !== "sites") setQueryInput("");
    const next = journalQueryFor(v, journalSearch.query, journalSearch.filter);
    if (next.query !== journalSearch.query || next.filter !== journalSearch.filter) setJournalSearch(next);
  }

  const searching = journalSearch.query !== "" || journalSearch.filter !== "all" || queryInput.trim() !== "";
  const pendingSearch = queryInput.trim() !== journalSearch.query;
  const empty = f.events.length === 0;
  const views: JournalView[] = ["sites", "search", "video"];

  return (
    <div className="card" style={{ gridColumn: "1 / -1" }}>
      <h2>{t("views.filtering.journal.title")} <span className="muted small">{t("views.filtering.journal.subtitle")}</span></h2>
      <p className="muted small" style={{ marginTop: -8 }}>
        <Trans k="views.filtering.journal.intro" tags={{ b: (c) => <b>{c}</b> }}
          params={{ count: p.retention_days }} />
      </p>

      <div className="seg" role="group" aria-label={t("views.filtering.journal.viewsLabel")} style={{ marginBottom: 12 }}>
        {views.map((v) => (
          <button key={v} type="button" className={view === v ? "on" : ""} aria-pressed={view === v} onClick={() => changeView(v)}>
            {t(`views.filtering.journal.view.${v}`)}
          </button>
        ))}
      </div>

      {empty && !searching && !f.eventsLoading ? (
        f.eventsError ? <p className="msg error">{f.eventsError}</p> : (
          <EmptyState icon={FolderOpen} title={t("views.filtering.journal.emptyTitle")}
            hint={t("views.filtering.journal.emptyHint")} />
        )
      ) : (
        <>
          {view === "sites" && (
            <div className="inline" style={{ marginBottom: 8 }}>
              <input type="search" value={queryInput} onChange={(e) => setQueryInput(e.target.value)}
                aria-label={t("views.filtering.journal.searchLabel")} placeholder={t("views.filtering.journal.searchPlaceholder")}
                style={{ flex: 1, minWidth: 180 }} />
              <select aria-label={t("views.filtering.journal.filterLabel")} value={journalSearch.filter}
                onChange={(e) => setJournalSearch(journalQueryFor(view, queryInput, e.target.value as JournalFilter))}>
                <option value="all">{t("views.filtering.journal.filter.all")}</option>
                <option value="blocked">{t("views.filtering.journal.filter.blocked")}</option>
                <option value="allowed">{t("views.filtering.journal.filter.allowed")}</option>
              </select>
            </div>
          )}
          {f.eventsError && <p className="msg error">{f.eventsError}</p>}
          {(f.eventsLoading || pendingSearch) && empty ? (
            <p className="muted small" role="status">{t("views.filtering.journal.loadingEvents")}</p>
          ) : empty ? (
            <p className="muted small" role="status">{t("views.filtering.journal.noMatch")}</p>
          ) : (
            <>
              <PeriodNote events={f.events} hasMore={f.hasMoreEvents} />
              {view === "sites" ? (
                <>
                  <p className="muted small">{t("views.filtering.journal.technicalHint")}</p>
                  <p className="muted small">{t("views.filtering.journal.countNote")}</p>
                  {anyProtected && (
                    <div className="note" style={{ marginTop: 8 }}>
                      <Info {...icSm} size={16} />
                      <span>{t("views.filtering.journal.protectedNote")}</span>
                    </div>
                  )}
                  <EraseBar kind="web" familyId={familyId} child={child} sel={webSel}
                    toScope={(keys) => ({ ids: keys.flatMap((k) => groupIds.get(k) ?? []) })}
                    onErased={f.reload} />
                  {days.length === 0 ? (
                    <p className="muted small" role="status">{t("views.filtering.journal.noMatch")}</p>
                  ) : days.map((d) => (
                    <JournalDay key={d.day} day={d.day} sites={d.sites} rules={f.rules} busy={busy} sel={webSel}
                      onAllow={(site, blockers) => run(() => allowSite(site, blockers))}
                      onBlock={(site) => run(() => addBlock(site))} />
                  ))}
                </>
              ) : (
                <ServiceList icon={view === "search" ? Search : Video}
                  items={view === "search" ? engines : videos}
                  safeLabel={t(view === "search" ? "views.filtering.journal.safeBadgeSearch" : "views.filtering.journal.safeBadgeVideo")}
                  intro={t(view === "search" ? "views.filtering.journal.searchIntro" : "views.filtering.journal.videoIntro")}
                  empty={t(view === "search" ? "views.filtering.journal.searchEmpty" : "views.filtering.journal.videoEmpty")}
                  partial={!p.log_allowed ? t("views.filtering.journal.partialHint") : null} />
              )}
            </>
          )}
        </>
      )}

      {!empty && (
        <div className="row" style={{ gap: 12, marginTop: 12 }}>
          <span className="muted small">{t("views.filtering.journal.loaded", { count: f.events.length })}</span>
          {f.hasMoreEvents && (
            <button type="button" className="ghost" disabled={f.eventsLoading} onClick={f.loadMoreEvents}>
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
  const thisYear = new Date().getFullYear();
  const day = (d: Date) => fmt.date(d, d.getFullYear() === thisYear
    ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
  const text = localDayKey(period.from) === localDayKey(period.to)
    ? t("views.filtering.journal.periodSameDay", { day: day(from), fromTime: fmt.time(from), toTime: fmt.time(to) })
    : t("views.filtering.journal.periodRange", { fromDay: day(from), fromTime: fmt.time(from), toDay: day(to), toTime: fmt.time(to) });
  return (
    <p className="muted small" role="status">
      {text} {t(hasMore ? "views.filtering.journal.periodMore" : "views.filtering.journal.periodAll")}
    </p>
  );
}

function ReasonBadge({ reason }: { reason: EventReason }) {
  const tone = reason.kind === "allowed" ? "good"
    : reason.kind === "safeSearch" || reason.kind === "youtubeRestricted" ? "accent" : "danger";
  return (
    <span className={`badge ${tone}`}>
      {reason.kind === "category" && <span className="sw" style={{ background: filterCategoryColor(reason.category) }} />}
      {reasonLabel(reason)}
    </span>
  );
}

function JournalDay({ day, sites, rules, busy, sel, onAllow, onBlock }: {
  day: string; sites: SiteGroup[]; rules: FilterRule[]; busy: boolean; sel: EraseSelection;
  onAllow: (site: string, blockers: FilterRule[]) => void; onBlock: (site: string) => void;
}) {
  const { t } = useI18n();
  const { visible, button, truncated } = useShowMore(sites);
  const [confirming, setConfirming] = useState<string | null>(null);   // site en attente de confirmation
  const cell = (k: "colReason" | "colCount" | "colWhen") => t("common.cellLabel", { label: t(`views.filtering.journal.${k}`) });
  return (
    <section style={{ marginTop: 14 }}>
      <h3>{fmtDayLabel(day)} <span className="muted small">{t("views.filtering.journal.daySites", { count: sites.length })}</span></h3>
      <div className={`tbl-wrap${truncated ? " truncated" : ""}`}><table className="tbl compact">
        <thead><tr>
          <th className="col-check"><span className="visually-hidden">{t("erase.selectAll")}</span></th>
          <th>{t("views.filtering.journal.colSite")}</th><th>{t("views.filtering.journal.colReason")}</th>
          <th>{t("views.filtering.journal.colCount")}</th><th>{t("views.filtering.journal.colWhen")}</th>
          <th><span className="visually-hidden">{t("views.filtering.journal.colAction")}</span></th>
        </tr></thead>
        <tbody>
          {visible.map((s) => {
            const others = s.hosts.filter((h) => h !== s.site);
            // Adresse protégée (googleapis.com, google.com, gstatic.com, gouv.fr…) :
            // jamais de « Bloquer » / « Autoriser » en un clic.
            const prot = touchesProtected(s.site);
            const blockers = blockingRulesFor(s.site, s.hosts, rules);
            const allowedByRule = rulesCovering(s.site, rules, "allow").length > 0;
            const blockedByRule = rulesCovering(s.site, rules, "block").length > 0;
            // « Autoriser » masqué seulement si une règle l'autorise ET qu'aucune ne le bloque encore.
            const canAllow = !prot && s.blocked > 0 && !(allowedByRule && blockers.length === 0);
            const canBlock = !prot && s.blocked === 0 && !blockedByRule;
            return (
              <Fragment key={s.site}>
                <tr>
                  <td className="col-check"><RowCheck sel={sel} id={`${day}|${s.site}`} label={`${s.site} — ${fmtDayLabel(day)}`} /></td>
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
                    <span className="row" style={{ gap: 4 }}>
                      {s.reasons.map((r) => <ReasonBadge key={reasonKey(r)} reason={r} />)}
                    </span>
                  </td>
                  <td className="small" data-label={cell("colCount")}>
                    {s.blocked > 0 && t("views.filtering.journal.blockedCount", { count: s.blocked })}
                    {s.blocked > 0 && s.allowed > 0 && " · "}
                    {s.allowed > 0 && t("views.filtering.journal.openedCount", { count: s.allowed })}
                  </td>
                  <td className="muted small" data-label={cell("colWhen")}>{fmtDateTime(s.lastAt)}</td>
                  <td className="t-actions">
                    {prot ? (
                      <span className="muted small">{t("views.filtering.journal.protectedShort")}</span>
                    ) : canAllow ? (
                      <button type="button" className="ghost" disabled={busy} aria-expanded={blockers.length ? confirming === s.site : undefined}
                        onClick={() => (blockers.length ? setConfirming(s.site) : onAllow(s.site, []))}
                        aria-label={t("views.filtering.journal.allowSite", { site: s.site })}>
                        {t("views.filtering.journal.allowButton")}
                      </button>
                    ) : canBlock ? (
                      <button type="button" className="ghost" disabled={busy} onClick={() => onBlock(s.site)}
                        aria-label={t("views.filtering.journal.blockSite", { site: s.site })}>
                        {t("views.filtering.journal.blockButton")}
                      </button>
                    ) : null}
                  </td>
                </tr>
                {confirming === s.site && blockers.length > 0 && (
                  <tr>
                    <td colSpan={6} style={{ whiteSpace: "normal", fontWeight: 400 }}>
                      <ConflictBox site={s.site} blockers={blockers} busy={busy}
                        onConfirm={() => { setConfirming(null); onAllow(s.site, blockers); }}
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
                  {t("views.filtering.journal.serviceSeen", { count: u.days, when: fmtDateTime(u.lastAt) })}
                </span>
              </span>
              <span className="row" style={{ gap: 4 }}>
                {u.safe && <span className="badge accent">{safeLabel}</span>}
                {u.opened && !u.safe && <span className="badge good">{t("enums.domainReason.allowed")}</span>}
                {u.blocked && <span className="badge danger">{t("views.filtering.journal.blockedBadge")}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
