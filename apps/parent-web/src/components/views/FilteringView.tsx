import { useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import {
  FILTER_CATEGORIES, FILTER_PRESETS, YOUTUBE_MODE_LABEL,
  filterCategoryColor, normalizeDomainInput, reasonLabel, toPolicyUpsert, useFilter,
} from "../../lib/filter";
import {
  CATEGORIES_WITHOUT_LIST, coversHost, deviceFilterState, effectivePolicy, groupJournal,
  normalizeDomain, reactivationState, reasonKey, searchEnginesUsed, videoServicesUsed,
  type EventReason, type JournalFilter, type ServiceUsage, type SiteGroup,
} from "../../lib/filterJournal";
import { fmtAgo, fmtAt, fmtDateTime, fmtDayLabel } from "../../lib/format";
import type { CSSProperties } from "react";
import {
  Ban, BellRing, CircleCheck, FolderOpen, Hand, Info, Plus, Search, ShieldAlert, ShieldCheck, ShieldOff,
  TriangleAlert, Video, X,
} from "lucide-react";
import { EmptyState, ViewSkeleton, useShowMore } from "../Ui";
import { filterCategoryIcon, ic, icSm } from "../icons";
import { Trans, errorMessage, useI18n } from "../../i18n";
import type {
  AccessRequest, AgeProfile, Child, FilterCategory, FilterPolicy,
  FilterRuleAction, FilterStatus, YoutubeMode,
} from "../../lib/types";

/* =============================================================================
   LOT 4 / 13b — Filtrage réseau & contenu (module C). Le filtrage est un
   résolveur DNS LOCAL côté appareil (aucun MITM, aucun déchiffrement, aucune
   inspection de contenu). Cette vue pilote : catégories (C1/C7), listes
   blanche/noire (C2), recherche sécurisée (C3/C4), préréglage par âge (C5),
   demandes d'accès (C6), et affiche le journal de SITES (noms seulement, F4-F6)
   + l'état de la protection (C9) : actif, coupé, CONTOURNÉ, silencieux.
   Honnêteté : la vue ne promet rien que l'app enfant ne tienne (catégories sans
   liste signalées, réactivation à distance impossible dite telle quelle).
   ============================================================================= */

export function FilteringView({ familyId, child }: { familyId: string; child: Child }) {
  const childId = child.id;
  const f = useFilter(familyId, childId);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  if (f.loading) return <ViewSkeleton compact />;

  async function run(fn: () => Promise<{ error?: string | null } | void>) {
    setBusy(true); setMsg(null);
    const res = await fn();
    setBusy(false);
    if (res && res.error) setMsg(res.error);
    else f.reload();
  }

  async function savePolicy(patch: Partial<FilterPolicy>) {
    const base = toPolicyUpsert(f.policy, familyId, childId);
    const { error } = await supabase.from("filter_policy")
      .upsert({ ...base, ...patch }, { onConflict: "child_id" });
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
        <AskToBrowseCard f={f} familyId={familyId} busy={busy} run={run} />
      </div>
      <ListsCard f={f} familyId={familyId} childId={childId} busy={busy} run={run} />
      <JournalCard f={f} familyId={familyId} childId={childId} busy={busy} run={run} />
    </div>
  );
}

type SaveFn = (patch: Partial<FilterPolicy>) => Promise<{ error: string | null }>;
type RunFn = (fn: () => Promise<{ error?: string | null } | void>) => void;
interface Base { f: ReturnType<typeof useFilter>; busy: boolean; run: RunFn; savePolicy: SaveFn; }

/* ------------------------- État + interrupteur général + presets --------- */
function StatusCard({ f, busy, run, savePolicy, child }: Base & { child: Child }) {
  const { t } = useI18n();
  const policy = f.policy;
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

  // « Demander la réactivation » : affiche la notification « Réactiver » sur le
  // téléphone. L'heure est posée par le serveur (migration 0037).
  async function askReactivation(s: FilterStatus) {
    const { error } = await supabase.from("filter_status")
      .update({ reactivation_requested_at: new Date().toISOString() }).eq("id", s.id);
    return { error: error ? errorMessage(error) : null };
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
          {f.status.map((s) => {
            const state = deviceFilterState(s, Date.now());
            const react = reactivationState(s);
            return (
              <li key={s.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--c-divider)" }}>
                <div className="row" style={{ gap: 8, justifyContent: "space-between" }}>
                  <span className="small">{t("views.filtering.status.device")}</span>
                  <span>
                    {state === "off" ? (
                      <span className="badge danger"><ShieldOff {...icSm} size={14} />{t("views.filtering.status.badgeDisabled")}</span>
                    ) : state === "bypassed" ? (
                      <span className="badge danger"><ShieldAlert {...icSm} size={14} />{t("views.filtering.status.badgeBypassed")}</span>
                    ) : state === "stale" ? (
                      <span className="badge warn"><TriangleAlert {...icSm} size={14} />{t("views.filtering.status.badgeUncertain")}</span>
                    ) : (
                      <span className="badge good"><ShieldCheck {...icSm} size={14} />{t("views.filtering.status.badgeActive")}</span>
                    )}
                    <span className="muted small" style={{ marginInlineStart: 8 }}>
                      {state === "off"
                        ? (s.last_revoked_at ? t("views.filtering.status.cutAgo", { ago: fmtAgo(s.last_revoked_at) }) : t("views.filtering.status.neverOn"))
                        : state === "stale"
                          ? t("views.filtering.status.silentSince", { ago: fmtAgo(s.updated_at) })
                          : t("views.filtering.status.lastSeen", { when: fmtAt(s.updated_at) })}
                    </span>
                  </span>
                </div>

                {state === "bypassed" && (
                  <div className="note warn" role="status" style={{ marginTop: 8 }}>
                    <ShieldAlert {...icSm} size={16} />
                    <span>{t(s.bypass_reason === "private_dns"
                      ? "views.filtering.status.bypassPrivateDns" : "views.filtering.status.bypassOther")}</span>
                  </div>
                )}

                {state === "off" && enabled && (
                  <div style={{ marginTop: 8 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <button type="button" className="ghost" disabled={busy} onClick={() => run(() => askReactivation(s))}>
                        <BellRing {...ic} size={18} />{t("views.filtering.status.askReactivation")}
                      </button>
                      {react !== "none" && s.reactivation_requested_at && (
                        <span className="muted small" role="status">
                          {react === "shown"
                            ? t("views.filtering.status.reactivationShown", { ago: fmtAgo(s.reactivation_requested_at) })
                            : t("views.filtering.status.reactivationSent", { ago: fmtAgo(s.reactivation_requested_at) })}
                        </span>
                      )}
                    </div>
                    <p className="muted small" style={{ marginTop: 6 }}>{t("views.filtering.status.reactivationHonest")}</p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="muted small" style={{ marginTop: 6 }}>
        <Trans k="views.filtering.status.antiBypass" tags={{ b: (c) => <b>{c}</b> }} />
      </p>

      <h3 style={{ marginTop: 18 }}>{t("views.filtering.status.presetsTitle")}</h3>
      <div className="row" style={{ gap: 8 }}>
        {(Object.keys(FILTER_PRESETS) as AgeProfile[]).map((k) => (
          <button key={k} type="button" className={policy?.age_preset === k ? "" : "ghost"} aria-pressed={policy?.age_preset === k} disabled={busy}
            onClick={() => run(() => applyPreset(k))}>{FILTER_PRESETS[k].label}</button>
        ))}
      </div>
      <p className="muted small" style={{ marginTop: 6 }}>
        {t("views.filtering.status.presetsHint")}
      </p>
    </div>
  );
}

/* ------------------------- SafeSearch / YouTube / modes ------------------ */
function SafeSearchCard({ f, busy, run, savePolicy }: Base) {
  const { t } = useI18n();
  // Avant le premier enregistrement : on affiche ce que le téléphone applique déjà.
  const p = effectivePolicy(f.policy);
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
          <input type="number" min={1} max={365} defaultValue={p.retention_days} style={{ width: 90 }}
            onBlur={(e) => run(() => savePolicy({ retention_days: Math.min(365, Math.max(1, parseInt(e.target.value, 10) || 30)) }))} />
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
    return savePolicy({ blocked_categories: Array.from(next) });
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

/* ------------------------- Ask-to-Browse : file d'approbation (C6) ------- */
function AskToBrowseCard({ f, familyId, busy, run }: {
  f: ReturnType<typeof useFilter>; familyId: string; busy: boolean; run: RunFn;
}) {
  const { t } = useI18n();
  async function decide(req: AccessRequest, approve: boolean) {
    const { data: auth } = await supabase.auth.getUser();
    const decided_by = auth.user?.id ?? null;
    const domain = typeof req.payload?.domain === "string" ? normalizeDomain(req.payload.domain) : null;

    if (approve && domain) {
      const { error: rErr } = await supabase.from("filter_rules").upsert(
        { family_id: familyId, child_id: req.child_id, domain, action: "allow", note: "ask_to_browse" },
        { onConflict: "child_id,domain" });
      if (rErr) return { error: errorMessage(rErr) };
    }
    const { error } = await supabase.from("requests")
      .update({ status: approve ? "approved" : "denied", decided_by, decided_at: new Date().toISOString() })
      .eq("id", req.id);
    return { error: error ? errorMessage(error) : null };
  }

  return (
    <div className="card">
      <h2>{t("views.filtering.askToBrowse.title")} <span className="muted small">{t("views.filtering.askToBrowse.count", { count: f.browseRequests.length })}</span></h2>
      {f.browseRequests.length === 0 ? (
        <EmptyState icon={Hand} title={t("views.filtering.askToBrowse.emptyTitle")}
          hint={t("views.filtering.askToBrowse.emptyHint")} />
      ) : (
        f.browseRequests.map((req) => (
          <div key={req.id} style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <strong>{String(req.payload?.domain ?? t("views.filtering.askToBrowse.unknownDomain"))}</strong>
              <span className="badge">{t("views.filtering.askToBrowse.badge")}</span>
            </div>
            {req.child_note && <p className="muted small" style={{ margin: "4px 0" }}>{t("views.filtering.askToBrowse.childNote", { note: req.child_note })}</p>}
            <div className="muted small">{fmtDateTime(req.created_at)}</div>
            <div className="row" style={{ gap: 8, marginTop: 8 }}>
              <button disabled={busy} onClick={() => run(() => decide(req, true))}>{t("views.filtering.askToBrowse.allowButton")}</button>
              <button className="ghost" disabled={busy} onClick={() => run(() => decide(req, false))}>{t("views.filtering.askToBrowse.denyButton")}</button>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

/* ------------------------- Listes blanche / noire (C2) ------------------- */
function ListsCard({ f, familyId, childId, busy, run }: {
  f: ReturnType<typeof useFilter>; familyId: string; childId: string; busy: boolean; run: RunFn;
}) {
  const { t } = useI18n();
  const [domain, setDomain] = useState("");
  const [action, setAction] = useState<FilterRuleAction>("block");
  const [inputErr, setInputErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const allow = f.rules.filter((r) => r.action === "allow");
  const block = f.rules.filter((r) => r.action === "block");

  function submit() {
    // Valide AVANT d'appeler run (un domaine invalide ne doit pas déclencher de reload).
    const n = normalizeDomainInput(domain);
    if (!n) { setInputErr(t("views.filtering.lists.invalidDomain")); setNotice(null); return; }
    const d = n.domain;
    setInputErr(null);
    // « www. » retiré : on le DIT (la règle couvre tout le site, pas une seule adresse).
    setNotice(n.strippedWww ? t("views.filtering.lists.wwwStripped", { domain: d }) : null);
    run(async () => {
      const { error } = await supabase.from("filter_rules").upsert(
        { family_id: familyId, child_id: childId, domain: d, action },
        { onConflict: "child_id,domain" });
      if (!error) setDomain("");
      return { error: error ? errorMessage(error) : null };
    });
  }
  async function remove(id: string) {
    const { error } = await supabase.from("filter_rules").delete().eq("id", id);
    return { error: error ? errorMessage(error) : null };
  }

  return (
    <div className="card" style={{ gridColumn: "1 / -1" }}>
      <h2>{t("views.filtering.lists.title")}</h2>
      <p className="muted small" style={{ marginTop: -8 }}>
        <Trans k="views.filtering.lists.intro" tags={{ b: (c) => <b>{c}</b> }} />
      </p>
      <form className="inline" onSubmit={(e) => { e.preventDefault(); submit(); }} style={{ marginBottom: 6 }}>
        <input aria-label={t("views.filtering.lists.domainLabel")} placeholder={t("views.filtering.lists.domainPlaceholder")} value={domain} onChange={(e) => setDomain(e.target.value)}
          style={{ flex: 1, minWidth: 200 }} />
        <select aria-label={t("views.filtering.lists.actionLabel")} value={action} onChange={(e) => setAction(e.target.value as FilterRuleAction)}>
          <option value="block">{t("views.filtering.lists.actionBlock")}</option>
          <option value="allow">{t("views.filtering.lists.actionAllow")}</option>
        </select>
        <button disabled={busy || !domain.trim()} type="submit"><Plus {...ic} size={18} strokeWidth={2} />{t("views.filtering.lists.addButton")}</button>
      </form>
      {inputErr && <p className="msg error" style={{ marginTop: 0 }}>{inputErr}</p>}
      {notice && <p className="msg ok" role="status" style={{ marginTop: 0 }}>{notice}</p>}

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
  title: string; icon: React.ReactNode; rules: ReturnType<typeof useFilter>["rules"];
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
type JournalView = "sites" | "search" | "video";

function JournalCard({ f, familyId, childId, busy, run }: {
  f: ReturnType<typeof useFilter>; familyId: string; childId: string; busy: boolean; run: RunFn;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<JournalView>("sites");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<JournalFilter>("all");
  const p = effectivePolicy(f.policy);

  const ctx = useMemo(() => ({ rules: f.rules, whitelistOnly: p.whitelist_only }), [f.rules, p.whitelist_only]);
  const days = useMemo(() => groupJournal(f.events, { ...ctx, query, filter }), [f.events, ctx, query, filter]);
  const engines = useMemo(() => searchEnginesUsed(f.events), [f.events]);
  const videos = useMemo(() => videoServicesUsed(f.events), [f.events]);

  async function addRule(site: string, action: FilterRuleAction) {
    const { error } = await supabase.from("filter_rules").upsert(
      { family_id: familyId, child_id: childId, domain: site, action },
      { onConflict: "child_id,domain" });
    return { error: error ? errorMessage(error) : null };
  }
  const ruleFor = (site: string, action: FilterRuleAction) =>
    f.rules.some((r) => r.action === action && coversHost(r.domain, site));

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
          <button key={v} type="button" className={view === v ? "on" : ""} aria-pressed={view === v} onClick={() => setView(v)}>
            {t(`views.filtering.journal.view.${v}`)}
          </button>
        ))}
      </div>

      {f.events.length === 0 ? (
        <EmptyState icon={FolderOpen} title={t("views.filtering.journal.emptyTitle")}
          hint={t("views.filtering.journal.emptyHint")} />
      ) : view === "sites" ? (
        <>
          <div className="inline" style={{ marginBottom: 8 }}>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
              aria-label={t("views.filtering.journal.searchLabel")} placeholder={t("views.filtering.journal.searchPlaceholder")}
              style={{ flex: 1, minWidth: 180 }} />
            <select aria-label={t("views.filtering.journal.filterLabel")} value={filter}
              onChange={(e) => setFilter(e.target.value as JournalFilter)}>
              <option value="all">{t("views.filtering.journal.filter.all")}</option>
              <option value="blocked">{t("views.filtering.journal.filter.blocked")}</option>
              <option value="allowed">{t("views.filtering.journal.filter.allowed")}</option>
            </select>
          </div>
          <p className="muted small">{t("views.filtering.journal.technicalHint")}</p>
          {days.length === 0 ? (
            <p className="muted small" role="status">{t("views.filtering.journal.noMatch")}</p>
          ) : days.map((d) => (
            <JournalDay key={d.day} day={d.day} sites={d.sites} busy={busy}
              canAllow={(site) => !ruleFor(site, "allow")} canBlock={(site) => !ruleFor(site, "block")}
              onAllow={(site) => run(() => addRule(site, "allow"))} onBlock={(site) => run(() => addRule(site, "block"))} />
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

      {f.events.length > 0 && (
        <div className="row" style={{ gap: 12, marginTop: 12 }}>
          <span className="muted small">{t("views.filtering.journal.loaded", { count: f.events.length })}</span>
          {f.hasMoreEvents && (
            <button type="button" className="ghost" disabled={busy || f.loading} onClick={f.loadMoreEvents}>
              {t("views.filtering.journal.loadMore")}
            </button>
          )}
        </div>
      )}
    </div>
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

function JournalDay({ day, sites, busy, canAllow, canBlock, onAllow, onBlock }: {
  day: string; sites: SiteGroup[]; busy: boolean;
  canAllow: (site: string) => boolean; canBlock: (site: string) => boolean;
  onAllow: (site: string) => void; onBlock: (site: string) => void;
}) {
  const { t } = useI18n();
  const { visible, button, truncated } = useShowMore(sites);
  const cell = (k: "colReason" | "colCount" | "colWhen") => t("common.cellLabel", { label: t(`views.filtering.journal.${k}`) });
  return (
    <section style={{ marginTop: 14 }}>
      <h3>{fmtDayLabel(day)} <span className="muted small">{t("views.filtering.journal.daySites", { count: sites.length })}</span></h3>
      <div className={`tbl-wrap${truncated ? " truncated" : ""}`}><table className="tbl compact">
        <thead><tr>
          <th>{t("views.filtering.journal.colSite")}</th><th>{t("views.filtering.journal.colReason")}</th>
          <th>{t("views.filtering.journal.colCount")}</th><th>{t("views.filtering.journal.colWhen")}</th>
          <th><span className="visually-hidden">{t("views.filtering.journal.colAction")}</span></th>
        </tr></thead>
        <tbody>
          {visible.map((s) => {
            const others = s.hosts.filter((h) => h !== s.site);
            return (
              <tr key={s.site}>
                <td>
                  <code>{s.site}</code>
                  {others.length > 0 && (
                    <div className="muted small" title={others.join(", ")}>
                      {t("views.filtering.journal.addresses", { count: others.length, list: others.slice(0, 3).join(", ") })}
                    </div>
                  )}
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
                  {s.blocked > 0 && canAllow(s.site) ? (
                    <button type="button" className="ghost" disabled={busy} onClick={() => onAllow(s.site)}
                      aria-label={t("views.filtering.journal.allowSite", { site: s.site })}>
                      {t("views.filtering.journal.allowButton")}
                    </button>
                  ) : s.blocked === 0 && canBlock(s.site) ? (
                    <button type="button" className="ghost" disabled={busy} onClick={() => onBlock(s.site)}
                      aria-label={t("views.filtering.journal.blockSite", { site: s.site })}>
                      {t("views.filtering.journal.blockButton")}
                    </button>
                  ) : null}
                </td>
              </tr>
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
