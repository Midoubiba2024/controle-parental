import { useAlertSubjects } from "../../lib/alertSubjects";
import { useAlertSource } from "../../lib/navigationSteps";
import { HistoryDays } from "../HistoryDays";
import { PeriodPicker, WITH_ALL } from "../PeriodPicker";
import { PERIODS, periodRange, type Period } from "../../lib/periods";
import { GrantBonus } from "../rules/GrantBonus";
import { EraseBar, RowCheck } from "../EraseBar";
import { useEraseSelection } from "../../lib/historyErase";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useActions, useErased } from "../../lib/pageActions";
import { latestReads } from "../../lib/pageLogic";
import { REQUEST_KIND_LABEL, answerRequest, isNewAppRequest, withdrawTodayAnswer } from "../../lib/rules";
import { answerDetail, isActiveToday, type RequestAnswerChoice } from "../../lib/requestAnswer";
import { RequestAnswer } from "../RequestAnswer";
import { appLabelOf, dayKey, fmtDateTime, localDayKey } from "../../lib/format";
import { errorMessage, t, Trans, useI18n } from "../../i18n";
import { Gift, Inbox, Info } from "lucide-react";
import { EmptyState, useShowMore } from "../Ui";
import { ActionError } from "../ActionError";
import { ic, icSm } from "../icons";
import { browseApproval } from "../../lib/filterJournal";
import type { AccessRequest, Child, FilterRule, TimeGrant } from "../../lib/types";

/** Règle « Bloquer » d'un enfant : seules les colonnes utiles au conflit d'une demande d'accès. */
type BlockRule = Pick<FilterRule, "id" | "child_id" | "domain" | "action">;

/* =============================================================================
   LOT 2 — Demandes (co-régulation transparente). L'enfant demande (temps sup.,
   déblocage) ; le parent approuve/refuse. Le parent peut aussi octroyer un bonus
   ou proposer une récompense. Toute décision est tracée (audit + visible enfant).
   ============================================================================= */

export function RequestsView({ familyId, children, onChanged }: {
  familyId: string;
  children: Child[];
  onChanged?: () => void;      // une demande a reçu une réponse (badge de navigation)
}) {
  const { t, fmt } = useI18n();
  const { watch } = useAlertSubjects();
  const source = useAlertSource("requests");
  const sourceId = source.id;
  const [checkedId, setCheckedId] = useState<string | null>(null);
  const [chosenPeriod, setPeriod] = useState<Period | "all" | null>(null);
  const [grantsFailed, setGrantsFailed] = useState(false);
  const [grantRetry, setGrantRetry] = useState(0);
  const [grants, setGrants] = useState<TimeGrant[] | null>(null);
  const today = dayKey();
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [err, setErr] = useState<string | null>(null);   // lecture impossible
  const [reads] = useState(latestReads);
  const deciding = useActions();

  const childName = useMemo(() => {
    const m = new Map(children.map((c) => [c.id, c.display_name]));
    return (id: string) => m.get(id) ?? t("common.none");
  }, [children, t]);

  // Nom lisible des applications citées dans les demandes (jamais « com.lego… »
  // en premier) : lecture de l'inventaire DE LA FAMILLE, mêmes tables/RLS que la
  // vue Applications. Clé « enfant:paquet » : deux enfants peuvent avoir la même
  // application sous des libellés différents.
  const [appNames, setAppNames] = useState<Map<string, string>>(new Map());
  // Règles « Bloquer » des enfants qui ont une demande d'accès à un site en attente :
  // l'une d'elles peut bloquer encore le site (conflit montré, comme dans Filtrage).
  // null : lecture impossible — pas d'« Approuver » de site sans les connaître.
  const [blockRules, setBlockRules] = useState<BlockRule[] | null>([]);
  // Demande en conflit : la réponse choisie attend la confirmation du retrait des règles « Bloquer ».
  const [confirming, setConfirming] = useState<{ id: string; choice: RequestAnswerChoice } | null>(null);

  const refresh = useCallback(() => reads.run(async () => {
    const { data, error } = await supabase.from("requests").select("*")
      .eq("family_id", familyId).order("created_at", { ascending: false }).limit(100);
    if (error) return { list: null, rules: null, error: errorMessage(error) };
    const list = data as AccessRequest[];
    // Une alerte peut viser une demande antérieure aux 100 dernières.
    if (sourceId && !list.some((r) => r.id === sourceId)) {
      const target = await supabase.from("requests").select("*")
        .eq("family_id", familyId).eq("id", sourceId).limit(1);
      if (target.error) return { list: null, rules: null, error: errorMessage(target.error) };
      if (target.data.length) list.push(target.data[0] as AccessRequest);
    }
    // Lues AVANT d'afficher les demandes : jamais d'« Approuver » sur la foi de règles pas encore chargées.
    const browseKids = [...new Set(list.filter((r) => r.kind === "browse" && r.status === "pending").map((r) => r.child_id))];
    if (browseKids.length === 0) return { list, rules: [], error: null };
    const fr = await supabase.from("filter_rules").select("id, child_id, domain, action")
      .in("child_id", browseKids).eq("action", "block");
    return { list, rules: fr.error ? null : fr.data as BlockRule[], error: fr.error ? errorMessage(fr.error) : null };
  }, ({ list, rules, error }) => {
    setErr(error);
    if (!list) return false;
    setCheckedId(sourceId);
    setRequests(list); setBlockRules(rules);
    return true;
  }), [familyId, reads, sourceId]);

  useEffect(() => {
    const packages = [...requests.map((r) => r.payload?.package_name), ...(grants ?? []).map((g) => g.scope_package)];
    const pkgs = [...new Set(packages.filter((p): p is string => typeof p === "string"))];
    if (pkgs.length === 0) return;
    let active = true;
    void supabase.from("app_inventory").select("child_id,package_name,app_label")
      .eq("family_id", familyId).in("package_name", pkgs).then(({ data, error }) => {
        if (!active || error) return;
        setAppNames(new Map(data.filter((a) => a.app_label).map((a) => [`${a.child_id}:${a.package_name}`, a.app_label])));
      });
    return () => { active = false; };
  }, [requests, grants, familyId]);
  const appName = useCallback((childId: string, pkg: string) =>
    appLabelOf(appNames.get(`${childId}:${pkg}`) ?? null, pkg), [appNames]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    let active = true;
    setGrantsFailed(false);
    void supabase.from("time_grants").select("child_id,scope_package,bonus_minutes")
      .eq("family_id", familyId).eq("grant_date", today).then(({ data, error }) => {
        if (!active) return;
        setGrantsFailed(!!error);
        setGrants(error ? null : data as TimeGrant[]);
      });
    return () => { active = false; };
  }, [requests, familyId, today, grantRetry]);

  /** Demande d'accès à un site : nom normalisé, adresse protégée, règles « Bloquer » en conflit. */
  const approvalOf = (req: AccessRequest) =>
    browseApproval(req.payload?.domain, (blockRules ?? []).filter((r) => r.child_id === req.child_id));

  /** [blockers] : règles « Bloquer » à retirer d'abord (accord durable sur un site), après confirmation. */
  async function decide(req: AccessRequest, choice: RequestAnswerChoice, blockers: BlockRule[]) {
    // Demande d'accès à un site (LOT 13b) : vérifications SANS rien modifier — jamais une
    // adresse protégée en un clic, conflit confirmé par le parent.
    if (choice.approve && req.kind === "browse") {
      if (blockRules === null) return { error: null };   // boutons désactivés ; garde en plus
      const a = approvalOf(req);
      if (a.kind === "invalid" || a.kind === "protected") {
        return { error: t(a.kind === "protected" ? "views.filtering.askToBrowse.protectedRequest" : "views.filtering.lists.invalidDomain") };
      }
      // Pour la journée, l'accord passe avant la liste noire : aucune règle à retirer.
      if (a.kind === "conflict" && !choice.today && blockers.length === 0) { setConfirming({ id: req.id, choice }); return { error: null }; }
    }
    const pkg = req.payload?.package_name;
    const res = await answerRequest(req, choice, {
      app: typeof pkg === "string" ? appName(req.child_id, pkg) : null, unblock: blockers.map((b) => b.id),
    });
    if (res.error) return { error: res.error };
    // La demande peut quitter la liste : le message, gardé, dit laquelle.
    if (!res.decided) {
      void refresh();
      return { error: t("common.failedFor", {
        what: describe(req, (p) => appName(req.child_id, p)), message: t("views.requests.changedError") }) };
    }
    // Tranchée : dans l'historique tout de suite, même si la relecture échoue.
    const answer = !choice.approve ? null : choice.minutes != null ? { minutes: choice.minutes } : choice.today ? { today: true } : {};
    setRequests((cur) => cur.map((r) => (r.id !== req.id ? r
      : { ...r, status: choice.approve ? "approved" : "denied", decided_at: new Date().toISOString(), parent_note: choice.note || null, answer })));
    void refresh(); onChanged?.();
    return { error: null };
  }
  const answer = (req: AccessRequest, choice: RequestAnswerChoice, blockers: BlockRule[] = []) =>
    void deciding.run(req.id, () => decide(req, choice, blockers));

  const [selecting, setSelecting] = useState(false);
  const highlight = (req: AccessRequest, base: string) => req.id === source.id
    ? { className: base + " step-source", tabIndex: -1, ref: source.reveal }
    : { className: base };
  const pending = requests.filter((r) => r.status === "pending");
  // Lot A7 : les validations retirées de l'historique (history_hidden_at != null) ne s'affichent plus ici
  // tout en restant actives sur le téléphone de l'enfant.
  const decided = (r: AccessRequest) => r.decided_at ?? r.created_at;
  const all = requests.filter((r) => r.status !== "pending" && !r.history_hidden_at);
  const target = all.find((r) => r.id === sourceId);
  const missing = sourceId && checkedId === sourceId && !target && !pending.some((r) => r.id === sourceId);
  const targetDay = target && localDayKey(decided(target));
  const suggested = targetDay ? PERIODS.find((p) => {
    const { from, to } = periodRange(p, today);
    return targetDay >= from && targetDay <= to;
  }) ?? "all" : "today";
  const period = chosenPeriod ?? suggested;
  const range = period === "all" ? null : periodRange(period, today);
  const history = all.filter((r) => {
    const day = localDayKey(decided(r));
    return !range || (day >= range.from && day <= range.to);
  }).sort((a, b) => Date.parse(decided(b)) - Date.parse(decided(a)));
  const approved = all.filter((r) => r.status === "approved" && !r.answer?.withdrawn && localDayKey(decided(r)) === today);
  const granted = grants?.filter((g) => g.bonus_minutes > 0) ?? [];
  const global = granted.reduce((sum, g) => sum + (g.scope_package ? 0 : g.bonus_minutes), 0);
  const targeted = granted.filter((g) => g.scope_package);
  const { visible, button, truncated } = useShowMore(history, history.some((r) => r.id === sourceId) ? history.length : undefined);
  // Lot A7 : toutes les demandes de l'historique (validations comprises) sont désormais effaçables.
  const sel = useEraseSelection(useMemo(() => history.map((r) => r.id), [history]));
  const eraseChild = children.length === 1 ? children[0] : null;
  const { erased, onErased, page } = useErased(refresh);

  return (
    <div className="requests-layout" {...page}>
      <div className={`card requests-pending${pending.length ? "" : " quiet"}`}>
        <h2><Trans k="views.requests.pendingTitle" params={{ count: pending.length }}
          tags={{ count: (c) => <span className="muted small">{c}</span> }} /></h2>
        {missing && <p className="msg" role="status">{t("views.requests.sourceMissing")}</p>}
        {err && <p className="msg error">{err}</p>}
        {deciding.lost(pending.map((r) => r.id)).map((text) => <ActionError key={text} text={text} />)}
        {pending.length === 0 && <span className="muted small">{t("views.requests.emptyPendingTitle")}</span>}
        {pending.map((req) => {
          // Demande d'accès à un site : adresse protégée → pas d'« Approuver » ; conflit → règles montrées.
          const a = req.kind === "browse" ? approvalOf(req) : null;
          return (
          <div key={req.id} {...highlight(req, "row-line")}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <strong>{childName(req.child_id)}</strong>
              <span className="badge sand">{REQUEST_KIND_LABEL[req.kind]}</span>
            </div>
            <p ref={watch({ kind: "request", child: req.child_id, id: req.id })} className="small" style={{ margin: "6px 0" }}>{describe(req, (pkg) => appName(req.child_id, pkg))}</p>
            {req.child_note && <p className="muted small" style={{ margin: "4px 0" }}>{t("views.requests.childNote", { note: req.child_note })}</p>}
            <div className="muted small">{fmtDateTime(req.created_at)}</div>
            {a?.kind === "protected" && (
              <div className="note" style={{ marginTop: 8 }}>
                <Info {...icSm} size={16} />
                <span>{t("views.filtering.askToBrowse.protectedRequest")}</span>
              </div>
            )}
            {confirming?.id === req.id && a?.kind === "conflict" ? (
              <ConflictBox site={a.domain} blockers={a.blockers}
                onConfirm={() => { setConfirming(null); answer(req, confirming.choice, a.blockers); }}
                onCancel={() => setConfirming(null)} />
            ) : (
              <RequestAnswer req={req} busy={deciding.busy(req.id)} canApprove={a?.kind !== "protected"}
                disabled={a !== null && blockRules === null} onAnswer={(choice) => answer(req, choice)} />
            )}
            <ActionError text={deciding.errorOf(req.id)} />
          </div>
          );
        })}
      </div>

      <div className="card request-history">
          {(all.length > 0 || erased) ? (
            <EraseBar compact filtered kind="requests" familyId={familyId} child={eraseChild} sel={sel}
              heading={<h2 style={{ margin: 0 }}>{t("views.requests.historyTitle")}</h2>}
              onErased={onErased} selecting={selecting} onSelectingChange={setSelecting} />
          ) : (
            <h2 style={{ marginBottom: 10 }}>{t("views.requests.historyTitle")}</h2>
          )}
          <PeriodPicker options={suggested === "all" || period === "all" ? WITH_ALL : PERIODS} value={period} onChange={(p) => { sel.clear(); setPeriod(p); }} />
          {requests.length >= 100 && <p className="small muted">{t(requests.length > 100 ? "views.requests.recentPlusSource" : "views.requests.recentOnly")}</p>}
          {history.length === 0 && <EmptyState title={t("views.requests.emptyHistory")} />}
          <div className={truncated ? "truncated" : undefined}>
            <HistoryDays items={visible} date={decided} render={(req) => (
              <li key={req.id} {...highlight(req, "alert-item")}>
                {selecting && (
                  <><RowCheck sel={sel} id={req.id} label={`${REQUEST_KIND_LABEL[req.kind]} — ${childName(req.child_id)}`} />{" "}</>
                )}
                <span className="tile-ic tone-plum"><Inbox {...ic} /></span>
                <div className="alert-body">
                <div className="alert-head">
                <span className={`pill ${req.status === "approved" ? "in" : req.status === "denied" ? "blocked" : ""}`} style={{ marginInlineEnd: 8 }}>{statusLabel(req.status)}</span>
                <time className="alert-time" dateTime={decided(req)}>{fmt.time(decided(req))}</time>
                </div>
                <Trans k="views.requests.historyLine" tags={{ b: (c) => <b>{c}</b> }}
                  params={{ child: childName(req.child_id), kind: REQUEST_KIND_LABEL[req.kind], detail: describe(req, (pkg) => appName(req.child_id, pkg)) }} />
                <AnswerDetailLine req={req} />
                </div>
                <div className="alert-actions">
                {isActiveToday(req, req.decided_at ? localDayKey(req.decided_at) : null, dayKey(0)) && (
                  <button type="button" className="link" aria-busy={deciding.busy(`withdraw-${req.id}`)}
                    onClick={() => void deciding.run(`withdraw-${req.id}`, () => withdrawTodayAnswer(req.id), refresh)}>
                    {t("requestAnswer.withdraw")}
                  </button>
                )}
                <ActionError text={deciding.errorOf(`withdraw-${req.id}`)} />
                </div>
              </li>
            )} />
          </div>
          {button}
      </div>
      <aside className="stack requests-side">
        <div className="card" data-testid="requests-summary">
          <h2>{t("views.requests.summary")}</h2>
          {grantsFailed ? <div role="alert" className="msg error">
            <span className="block">{t("views.requests.grantsError")}</span>
            <button type="button" className="link" data-help="retry"
              onClick={() => setGrantRetry((n) => n + 1)}>{t("common.retry")}</button>
          </div> : grants ? <>
            <p>{t("views.requests.global", { minutes: global })}</p>
            {targeted.map((g, i) => <p className="small" key={i}>
              {t("views.requests.targeted", { minutes: g.bonus_minutes, app: appName(g.child_id, g.scope_package!), name: childName(g.child_id) })}
            </p>)}
          </> : <p>{t("common.none")}</p>}
          <p>{t("views.requests.unblocked", {
            apps: approved.filter((r) => r.kind === "unblock_app" && !isNewAppRequest(r)).length,
            sites: approved.filter((r) => r.kind === "browse").length,
          })}</p>
        </div>
        <div className="card">
          <h2 className="row"><Gift {...ic} />{t("views.requests.grantBonus.title")}</h2>
          <GrantBonus familyId={familyId} children={children} onDone={refresh} />
        </div>
      </aside>
    </div>
  );
}

/** Historique : ce qui a été accordé (minutes, aujourd'hui seulement) et la raison donnée. */
function AnswerDetailLine({ req }: { req: AccessRequest }) {
  const { t } = useI18n();
  const d = answerDetail(req);
  const parts = [
    d.kind === "minutes" ? t("requestAnswer.detail.minutes", { minutes: d.minutes }) : null,
    d.kind === "today" ? t("requestAnswer.detail.today") : null,
    d.kind === "withdrawn" ? t("requestAnswer.detail.withdrawn") : null,
    req.parent_note ? t("requestAnswer.detail.reason", { note: req.parent_note }) : null,
  ].filter(Boolean);
  return parts.length ? <div className="small" style={{ overflowWrap: "anywhere" }}>{parts.join(" · ")}</div> : null;
}

/**
 * Équivalent minimal du ConflictBox de FilteringView (un module de vue n'exporte
 * qu'un composant : chargement à la demande, Dashboard), mêmes textes. Approuver un
 * site qu'une règle « Bloquer » couvre encore resterait sans effet : on MONTRE ces
 * règles et on propose de les retirer, après confirmation.
 */
function ConflictBox({ site, blockers, onConfirm, onCancel }: {
  site: string; blockers: readonly Pick<FilterRule, "domain">[]; onConfirm: () => void; onCancel: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const count = blockers.length;
  const rules = blockers.map((r) => r.domain).join(", ");
  return (
    <div className="confirm-box" role="group" aria-labelledby={id}>
      <p id={id} style={{ margin: 0, overflowWrap: "anywhere" }}>{t("views.filtering.conflict.body", { count, site, rules })}</p>
      <p style={{ margin: "6px 0 0", overflowWrap: "anywhere" }}>{t("views.filtering.conflict.question", { count, site })}</p>
      <div className="row" style={{ gap: 8, marginTop: 10 }}>
        <button type="button" className="btn-danger solid" onClick={onConfirm}>
          {t("views.filtering.conflict.confirm", { count })}
        </button>
        <button type="button" className="ghost" onClick={onCancel}>{t("views.filtering.conflict.cancel")}</button>
      </div>
    </div>
  );
}

function describe(req: AccessRequest, appName: (pkg: string) => string): string {
  const m = req.payload?.minutes;
  const minutes = m ?? t("views.requests.describe.unknownMinutes");
  const pkg = req.payload?.package_name;
  if (req.kind === "extra_time") {
    return req.payload?.scope === "app" && pkg
      ? t("views.requests.describe.extraTimeApp", { minutes, app: appName(String(pkg)) })
      : t("views.requests.describe.extraTimeGlobal", { minutes });
  }
  if (req.kind === "reward") return t("views.requests.describe.reward", { minutes });
  if (isNewAppRequest(req)) {
    return pkg != null ? t("views.requests.describe.validateNewApp", { app: appName(String(pkg)) }) : t("views.requests.describe.unblockAnyApp");
  }
  if (req.kind === "unblock_app") {
    return pkg != null ? t("views.requests.describe.unblockApp", { app: appName(String(pkg)) }) : t("views.requests.describe.unblockAnyApp");
  }
  if (req.kind === "browse") {
    const domain = req.payload?.domain;
    return domain != null ? t("views.requests.describe.browse", { domain }) : t("views.requests.describe.browseUnknown");
  }
  return "";
}

function statusLabel(s: AccessRequest["status"]): string {
  return s === "approved" || s === "denied" || s === "cancelled"
    ? t(`views.requests.status.${s}`)
    : t("views.requests.status.pending");
}
