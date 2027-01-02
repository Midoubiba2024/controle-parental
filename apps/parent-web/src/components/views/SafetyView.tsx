import { useAlertSubjects } from "../../lib/alertSubjects";
import { supabase } from "../../lib/supabase";
import {
  HELP_RESOURCES, SAFETY_CATEGORIES, SEVERITY_LABEL, SEVERITY_ORDER,
  safetyCategoryColor, safetyCategoryLabel, useSafety,
} from "../../lib/safety";
import { useActions, useErased } from "../../lib/pageActions";
import { fmtAgo, fmtAt, fmtDateTime } from "../../lib/format";
import type { CSSProperties, RefObject } from "react";
import { CalendarClock, CirclePause, CloudSun, ExternalLink, FolderOpen, Funnel, HeartHandshake, MapPin, TriangleAlert, UserRoundCheck } from "lucide-react";
import { EmptyState, ViewSkeleton } from "../Ui";
import { ActionError } from "../ActionError";
import { SettingCheck } from "../SettingCheck";
import { EraseBar, RowCheck } from "../EraseBar";
import { ReadFilter, type ReadStatus } from "../ReadFilter";
import { useStepValue } from "../../lib/navigationSteps";
import { useEraseSelection } from "../../lib/historyErase";
import type { View } from "../Dashboard";
import { ic, icSm, safetyCategoryIcon } from "../icons";
import { Trans, errorMessage, useI18n } from "../../i18n";
import type { Child, SafetyCategory } from "../../lib/types";

/* =============================================================================
   LOT 6 — Sécurité ado : tableau par CATÉGORIES (G6) + réglages « mode ado »
   (K6) + pause de confidentialité non silencieuse (K8) + ressources d'aide.

   🔴 LIGNE ROUGE (docs/11-LOT6-BIEN-ETRE.md) : la détection a lieu SUR L'APPAREIL ;
   cette vue n'affiche QUE des métadonnées (catégorie, gravité, app source,
   compteur, heure). JAMAIS le texte déclencheur. La pause (K8) est visible en tant
   que pause — jamais son contenu.
   ============================================================================= */

const STALE_MS = 5 * 60_000;

export function SafetyView({ familyId, child, onNavigate }: {
  familyId: string; child: Child; onNavigate: (v: View) => void;
}) {
  const s = useSafety(familyId, child.id);
  const { erased, onErased, page, kept } = useErased(s.reload);

  if (s.loading) return <ViewSkeleton compact />;

  // Gradation par âge : fonction RÉSERVÉE au profil ado (preteen/teen). Pour
  // young_child, elle est totalement OFF (ni service, ni analyse) → on ne propose rien.
  if (child.age_profile === "young_child") return <YoungChildNotice child={child} onNavigate={onNavigate} />;

  return (
    <div className="grid dash" {...page}>
      {s.error && <p className="msg error" style={{ gridColumn: "1 / -1" }}>{s.error}</p>}

      <SettingsCard s={s} child={child} />
      <CategoriesCard s={s} kept={kept} />
      <SignalsCard s={s} erased={erased} onErased={onErased} familyId={familyId} child={child} />
      <ResourcesCard />
    </div>
  );
}

type SafetyHook = ReturnType<typeof useSafety>;

async function acknowledge(id: string) {
  const { data: auth } = await supabase.auth.getUser();
  const { error } = await supabase.from("safety_signals")
    .update({ acknowledged_at: new Date().toISOString(), acknowledged_by: auth.user?.id ?? null })
    .eq("id", id);
  return { error: error ? errorMessage(error) : null };
}

/* ------------------------- Notice profil jeune enfant -------------------- */
function YoungChildNotice({ child, onNavigate }: { child: Child; onNavigate: (v: View) => void }) {
  const { t } = useI18n();
  const links: { view: View; icon: typeof Funnel }[] = [
    { view: "filter", icon: Funnel }, { view: "rules", icon: CalendarClock }, { view: "location", icon: MapPin },
  ];
  return (
    <div className="card">
      <div className="empty">
        <span className="empty-ic"><UserRoundCheck {...ic} size={22} /></span>
        <h2 className="empty-title" style={{ fontSize: "var(--fs-h2)" }}>{t("views.wellbeing.youngChild.title")}</h2>
        <p className="empty-hint" style={{ maxWidth: "52ch" }}>{t("views.wellbeing.youngChild.body", { name: child.display_name })}</p>
        <p className="empty-hint" style={{ marginTop: 10 }}>{t("views.wellbeing.youngChild.protectedBy")}</p>
        <div className="row" style={{ justifyContent: "center", marginTop: 6 }}>
          {links.map(({ view, icon: Icon }) => (
            <button key={view} type="button" className="ghost" onClick={() => onNavigate(view)}>
              <Icon {...ic} size={18} />{t(`nav.${view}`)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------- Réglages « mode ado » (K6) + état + pause (K8) - */
function SettingsCard({ s, child }: { s: SafetyHook; child: Child }) {
  const { t } = useI18n();
  const enabled = s.settings?.analysis_enabled ?? false;
  const mutual = s.settings?.mutual_visibility ?? true;

  return (
    <div className="card">
      <h2>{t("views.wellbeing.settings.title")}</h2>
      <p className="muted small" style={{ marginTop: -8 }}>
        <Trans k="views.wellbeing.settings.intro" tags={{ b: (c) => <b>{c}</b> }} params={{ name: child.display_name }} />
      </p>

      <SettingCheck saving={s} column="analysis_enabled" checked={enabled} style={{ marginTop: 8 }}>
        <Trans k="views.wellbeing.settings.enableToggle" tags={{ b: (c) => <b>{c}</b> }} />
      </SettingCheck>
      <p className="muted small" style={{ marginTop: -2 }}>
        {t("views.wellbeing.settings.enableHint")}
      </p>

      <SettingCheck saving={s} column="mutual_visibility" checked={mutual}>
        <Trans k="views.wellbeing.settings.mutualToggle" tags={{ b: (c) => <b>{c}</b> }} />
      </SettingCheck>

      {s.openPauses.length > 0 && (
        <div className="note warn" role="status" style={{ marginTop: 14 }}>
          <CirclePause {...ic} />
          <div>
          {s.openPauses[0].started_at
            ? <Trans k="views.wellbeing.settings.pauseNoticeSince" tags={{ b: (c) => <b>{c}</b> }}
                params={{ name: child.display_name, ago: fmtAgo(s.openPauses[0].started_at) }} />
            : <Trans k="views.wellbeing.settings.pauseNotice" tags={{ b: (c) => <b>{c}</b> }} params={{ name: child.display_name }} />}
          </div>
        </div>
      )}

      <h3 style={{ marginTop: 18 }}>{t("views.wellbeing.settings.statusTitle")}</h3>
      {s.status.length === 0 ? (
        <p className="muted small">
          {t("views.wellbeing.settings.noDevice")}
        </p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {s.status.map((st) => {
            const stale = Date.now() - new Date(st.updated_at).getTime() > STALE_MS;
            return (
              <li key={st.id} className="row" style={{ gap: 8, padding: "6px 0", justifyContent: "space-between" }}>
                <span className="small">{t("views.wellbeing.settings.device")}</span>
                <span>
                  {!st.analysis_active ? (
                    <span className="badge warn"><CirclePause {...icSm} size={14} />{t("views.wellbeing.settings.badgeInactive")}</span>
                  ) : stale ? (
                    <span className="badge warn"><TriangleAlert {...icSm} size={14} />{t("views.wellbeing.settings.badgeUncertain")}</span>
                  ) : (
                    <span className="badge good"><HeartHandshake {...icSm} size={14} />{t("views.wellbeing.settings.badgeActive")}</span>
                  )}
                  <span className="muted small" style={{ marginInlineStart: 8 }}>
                    {!st.analysis_active
                      ? (st.last_revoked_at ? t("views.wellbeing.settings.cutAgo", { ago: fmtAgo(st.last_revoked_at) }) : "")
                      : stale
                        ? t("views.wellbeing.settings.silentSince", { ago: fmtAgo(st.updated_at) })
                        : t("views.wellbeing.settings.lastSeen", { when: fmtAt(st.updated_at) })}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="muted small" style={{ marginTop: 6 }}>
        {t("views.wellbeing.settings.transparency")}
      </p>
    </div>
  );
}

/* ------------------------- Tableau par CATÉGORIES (G6) ------------------- */
function CategoriesCard({ s, kept }: { s: SafetyHook; kept: RefObject<HTMLDivElement> }) {
  const { t } = useI18n();
  // Agrégation par catégorie / gravité (métadonnées) — JAMAIS de contenu.
  const agg = new Map<SafetyCategory, { total: number; high: number; medium: number; low: number }>();
  for (const sig of s.signals) {
    const a = agg.get(sig.category) ?? { total: 0, high: 0, medium: 0, low: 0 };
    a.total += 1;
    a[sig.severity] += 1;
    agg.set(sig.category, a);
  }
  const anySignal = s.signals.length > 0;

  return (
    <div className="card" ref={kept}>
      <h2>{t("views.wellbeing.categories.title")} <span className="muted small">{t("views.wellbeing.categories.subtitle")}</span></h2>
      <p className="muted small" style={{ marginTop: -8 }}>
        <Trans k="views.wellbeing.categories.intro" tags={{ b: (c) => <b>{c}</b> }} />
      </p>
      {!anySignal ? (
        <EmptyState icon={CloudSun} title={t("views.wellbeing.categories.emptyTitle")}
          hint={t("views.wellbeing.categories.emptyHint")} />
      ) : (
        <div style={{ marginTop: 8 }}>
          {SAFETY_CATEGORIES.map((c) => {
            const a = agg.get(c.key);
            const Icon = safetyCategoryIcon(c.key);
            return (
              <div key={c.key} className="row"
                style={{ gap: 12, padding: "10px 4px", borderBottom: "1px solid var(--c-divider)", alignItems: "center" }}>
                <span className="app-ic sm" style={{ "--ic-color": safetyCategoryColor(c.key) } as CSSProperties}>
                  <Icon {...ic} size={18} />
                </span>
                <span style={{ flex: "1 1 160px", minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{c.label}</div>
                  <div className="muted small">{c.hint}</div>
                </span>
                <span className="row" style={{ gap: 6 }}>
                  {SEVERITY_ORDER.map((sev) =>
                    a && a[sev] > 0 ? (
                      <span key={sev} className={`badge ${sev === "high" ? "danger" : sev === "medium" ? "warn" : "good"}`}>
                        {SEVERITY_LABEL[sev]} · {a[sev]}
                      </span>
                    ) : null,
                  )}
                  <b style={{ marginInlineStart: 6 }}>{a?.total ?? 0}</b>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ------------------------- Journal des signaux (sans contenu) ------------ */
function SignalsCard({ s, erased, onErased, familyId, child }: {
  s: SafetyHook; erased: boolean; onErased: () => void; familyId: string; child: Child;
}) {
  const { t } = useI18n();
  const { open } = useAlertSubjects();
  const marking = useActions();
  const [status, setStatus] = useStepValue<ReadStatus>("wellbeing.signals.status", "unread", "filter");
  const shown = status === "unread" ? s.signals.filter((x) => !x.acknowledged_at) : s.signals;
  const sel = useEraseSelection(shown.map((x) => x.id));
  return (
    <div className="card" style={{ gridColumn: "1 / -1" }}>
      <h2>{t("views.wellbeing.signals.title")} <span className="muted small">{t("views.wellbeing.signals.subtitle")}</span></h2>
      <p className="muted small" style={{ marginTop: -8 }}>
        <Trans k="views.wellbeing.signals.intro" tags={{ b: (c) => <b>{c}</b> }} />
      </p>
      {(s.signals.length > 0 || erased) && (
        <EraseBar kind="wellbeing" familyId={familyId} child={child} sel={sel} onErased={onErased}
          filtered={shown.length < s.signals.length} />
      )}
      {s.signals.length > 0 && (
        <ReadFilter value={status} onChange={setStatus}
          all={t("views.wellbeing.signals.filterAll")} unread={t("views.wellbeing.signals.filterUnread")} />
      )}
      {s.signals.length === 0 ? (
        <EmptyState icon={FolderOpen} title={t("views.wellbeing.signals.emptyTitle")} hint={t("views.wellbeing.signals.emptyHint")} />
      ) : shown.length === 0 ? (
        <EmptyState icon={FolderOpen} title={t("views.alerts.emptyUnreadTitle")} hint={t("views.wellbeing.signals.emptyUnreadHint")} />
      ) : (
        <div className="tbl-wrap"><table className="tbl compact">
          <thead><tr>
            <th className="col-check"><span className="visually-hidden">{t("erase.selectAll")}</span></th>
            <th>{t("views.wellbeing.signals.colCategory")}</th><th>{t("views.wellbeing.signals.colSeverity")}</th>
            <th>{t("views.wellbeing.signals.colApp")}</th><th>{t("views.wellbeing.signals.colOccurrences")}</th>
            <th>{t("views.wellbeing.signals.colWhen")}</th><th></th>
          </tr></thead>
          <tbody>
            {shown.map((sig) => (
              <tr key={sig.id} style={{ opacity: sig.acknowledged_at ? 0.55 : 1 }}>
                <td className="col-check"><RowCheck sel={sel} id={sig.id} label={`${safetyCategoryLabel(sig.category)} — ${fmtDateTime(sig.occurred_at)}`} /></td>
                <td className="wrap">
                  <span className="badge">
                    <span className="sw" style={{ background: safetyCategoryColor(sig.category) }} />{safetyCategoryLabel(sig.category)}
                  </span>
                </td>
                <td className="t-badge" data-label={t("common.cellLabel", { label: t("views.wellbeing.signals.colSeverity") })}><span className={`badge ${sig.severity === "high" ? "danger" : sig.severity === "medium" ? "warn" : "good"}`}>
                  {SEVERITY_LABEL[sig.severity]}
                </span></td>
                <td className="small" data-label={t("common.cellLabel", { label: t("views.wellbeing.signals.colApp") })}><code>{sig.source_app ?? t("common.none")}</code></td>
                <td className="small" data-label={t("common.cellLabel", { label: t("views.wellbeing.signals.colOccurrences") })}>{t("views.wellbeing.signals.occurrences", { count: sig.occurrence_count })}</td>
                <td className="muted small" data-label={t("common.cellLabel", { label: t("views.wellbeing.signals.colWhen") })}>{fmtDateTime(sig.occurred_at)}</td>
                <td className="t-actions">
                  {sig.acknowledged_at
                    ? <span className="muted small">{t("views.wellbeing.signals.seen")}</span>
                    : <button className="link" aria-busy={marking.busy(sig.id)}
                        onClick={() => {
                          open({ kind: "detail", table: "safety_signals", child: child.id, id: sig.id });
                          marking.run(sig.id, () => acknowledge(sig.id), s.reload);
                        }}>{t("views.wellbeing.signals.markSeen")}</button>}
                  <ActionError text={marking.errorOf(sig.id)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </div>
  );
}

/* ------------------------- Ressources d'aide (V12) ----------------------- */
function ResourcesCard() {
  const { t } = useI18n();
  return (
    <div className="card" style={{ gridColumn: "1 / -1" }}>
      <h2>{t("views.wellbeing.resources.title")}</h2>
      <p className="muted small" style={{ marginTop: -8 }}>
        {t("views.wellbeing.resources.intro")}
      </p>
      <div className="grid cols-2" style={{ gap: 12 }}>
        {HELP_RESOURCES.map((r) => (
          <div key={r.name} className="panel">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <strong className="serif" style={{ fontSize: 18 }}>{r.name}</strong>
              <a className="link" href={r.url} target="_blank" rel="noreferrer noopener">{t("views.wellbeing.resources.open")}<ExternalLink {...icSm} className="flip-rtl" /></a>
            </div>
            <div className="small" style={{ margin: "4px 0" }}>{r.contact}</div>
            <div className="muted small">{r.desc}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
