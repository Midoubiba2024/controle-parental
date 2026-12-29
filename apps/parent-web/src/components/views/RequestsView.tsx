import { EraseBar, RowCheck } from "../EraseBar";
import { useEraseSelection } from "../../lib/historyErase";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { markSaved, useActions, useErased } from "../../lib/pageActions";
import { latestReads, newId } from "../../lib/pageLogic";
import { REQUEST_KIND_LABEL, answerRequest, isNewAppRequest, withdrawTodayAnswer } from "../../lib/rules";
import { answerDetail, isActiveToday, type RequestAnswerChoice } from "../../lib/requestAnswer";
import { RequestAnswer } from "../RequestAnswer";
import { appLabelOf, dayKey, fmtDateTime, localDayKey } from "../../lib/format";
import { errorMessage, t, Trans, useI18n } from "../../i18n";
import { Gift, Hand, Info } from "lucide-react";
import { EmptyState, useShowMore } from "../Ui";
import { ActionError } from "../ActionError";
import { ic, icSm } from "../icons";
import { browseApproval } from "../../lib/filterJournal";
import type { AccessRequest, Child, FilterRule } from "../../lib/types";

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
  const { t } = useI18n();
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
    // Lues AVANT d'afficher les demandes : jamais d'« Approuver » sur la foi de règles pas encore chargées.
    const browseKids = [...new Set(list.filter((r) => r.kind === "browse" && r.status === "pending").map((r) => r.child_id))];
    if (browseKids.length === 0) return { list, rules: [], error: null };
    const fr = await supabase.from("filter_rules").select("id, child_id, domain, action")
      .in("child_id", browseKids).eq("action", "block");
    return { list, rules: fr.error ? null : fr.data as BlockRule[], error: fr.error ? errorMessage(fr.error) : null };
  }, ({ list, rules, error }) => {
    setErr(error);
    if (!list) return false;
    setRequests(list); setBlockRules(rules);
    void readAppNames(list);
    return true;
  }), [familyId, reads]);

  async function readAppNames(list: AccessRequest[]) {
    const pkgs = [...new Set(list.map((r) => r.payload?.package_name).filter((p): p is string => typeof p === "string"))];
    if (pkgs.length === 0) return;
    const inv = await supabase.from("app_inventory").select("child_id,package_name,app_label")
      .eq("family_id", familyId).in("package_name", pkgs);
    if (inv.error) return;
    setAppNames(new Map((inv.data as { child_id: string; package_name: string; app_label: string | null }[])
      .filter((a) => a.app_label).map((a) => [`${a.child_id}:${a.package_name}`, a.app_label as string])));
  }
  const appName = useCallback((childId: string, pkg: string) =>
    appLabelOf(appNames.get(`${childId}:${pkg}`) ?? null, pkg), [appNames]);

  useEffect(() => { void refresh(); }, [refresh]);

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
  const pending = requests.filter((r) => r.status === "pending");
  // Lot A7 : les validations retirées de l'historique (history_hidden_at != null) ne s'affichent plus ici
  // tout en restant actives sur le téléphone de l'enfant.
  const history = requests.filter((r) => r.status !== "pending" && !r.history_hidden_at);
  const { visible, button, truncated } = useShowMore(history);
  // Lot A7 : toutes les demandes de l'historique (validations comprises) sont désormais effaçables.
  const sel = useEraseSelection(useMemo(() => history.map((r) => r.id), [history]));
  const eraseChild = children.length === 1 ? children[0] : null;
  const { erased, onErased, page } = useErased(refresh);

  return (
    <div className="grid dash" {...page}>
      <div className="card">
        <h2><Trans k="views.requests.pendingTitle" params={{ count: pending.length }}
          tags={{ count: (c) => <span className="muted small">{c}</span> }} /></h2>
        {err && <p className="msg error">{err}</p>}
        {deciding.lost(pending.map((r) => r.id)).map((text) => <ActionError key={text} text={text} />)}
        {pending.length === 0 && <EmptyState icon={Hand} title={t("views.requests.emptyPendingTitle")}
          hint={t("views.requests.emptyPendingHint")} />}
        {pending.map((req) => {
          // Demande d'accès à un site : adresse protégée → pas d'« Approuver » ; conflit → règles montrées.
          const a = req.kind === "browse" ? approvalOf(req) : null;
          return (
          <div key={req.id} className="row-line">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <strong>{childName(req.child_id)}</strong>
              <span className="badge sand">{REQUEST_KIND_LABEL[req.kind]}</span>
            </div>
            <p className="small" style={{ margin: "6px 0" }}>{describe(req, (pkg) => appName(req.child_id, pkg))}</p>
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

      <div className="stack">
        <GrantBonusCard familyId={familyId} children={children} onDone={refresh} />
        <div className="card">
          {(history.length > 0 || erased) ? (
            <EraseBar compact kind="requests" familyId={familyId} child={eraseChild} sel={sel}
              heading={<h2 style={{ margin: 0 }}>{t("views.requests.historyTitle")}</h2>}
              onErased={onErased} selecting={selecting} onSelectingChange={setSelecting} />
          ) : (
            <h2 style={{ marginBottom: 10 }}>{t("views.requests.historyTitle")}</h2>
          )}
          {history.length === 0 && <EmptyState title={t("views.requests.emptyHistory")} />}
          <ul className={`plain${truncated ? " truncated" : ""}`}>
            {visible.map((req) => (
              <li key={req.id} style={{ fontSize: 14 }}>
                {selecting && (
                  <><RowCheck sel={sel} id={req.id} label={`${REQUEST_KIND_LABEL[req.kind]} — ${childName(req.child_id)}`} />{" "}</>
                )}
                <span className={`pill ${req.status === "approved" ? "in" : req.status === "denied" ? "blocked" : ""}`} style={{ marginInlineEnd: 8 }}>{statusLabel(req.status)}</span>
                <Trans k="views.requests.historyLine" tags={{ b: (c) => <b>{c}</b> }}
                  params={{ child: childName(req.child_id), kind: REQUEST_KIND_LABEL[req.kind], detail: describe(req, (pkg) => appName(req.child_id, pkg)) }} />
                <AnswerDetailLine req={req} />
                <div className="muted small">{req.decided_at ? fmtDateTime(req.decided_at) : fmtDateTime(req.created_at)}</div>
                {isActiveToday(req, req.decided_at ? localDayKey(req.decided_at) : null, dayKey(0)) && (
                  <button type="button" className="ghost" style={{ marginTop: 4 }} aria-busy={deciding.busy(`withdraw-${req.id}`)}
                    onClick={() => void deciding.run(`withdraw-${req.id}`, () => withdrawTodayAnswer(req.id), refresh)}>
                    {t("requestAnswer.withdraw")}
                  </button>
                )}
                <ActionError text={deciding.errorOf(`withdraw-${req.id}`)} />
              </li>
            ))}
          </ul>
          {button}
        </div>
      </div>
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

function GrantBonusCard({ familyId, children, onDone }: {
  familyId: string; children: Child[]; onDone: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const [childId, setChildId] = useState(children[0]?.id ?? "");
  const [minutes, setMinutes] = useState("15");
  const giving = useActions();
  const [done, setDone] = useState<string | null>(null);
  // Bonus pas encore confirmé : le même essai, refait après une réponse perdue, reprend son
  // identifiant et n'en crée pas un second.
  const unconfirmed = useRef<{ id: string; of: string } | null>(null);

  function grant(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = Array.from(e.currentTarget.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select"),
      (field) => [field, field.value] as const);
    const row = { child_id: childId, bonus_minutes: Math.max(0, parseInt(minutes, 10) || 0), grant_date: dayKey(0) };
    void giving.run("bonus", async () => {
      setDone(null);
      const of = Object.values(row).join("|");
      if (unconfirmed.current?.of !== of) unconfirmed.current = { id: newId(), of };
      const { error } = await supabase.from("time_grants")
        .insert({ id: unconfirmed.current.id, family_id: familyId, source: "manual", ...row });
      if (error && error.code !== "23505") return { error: errorMessage(error) };   // 23505 : déjà créé
      unconfirmed.current = null;
      setDone(t("views.requests.grantBonus.done", {
        count: row.bonus_minutes, name: children.find((c) => c.id === row.child_id)?.display_name ?? "" }));
      fields.forEach(([field, value]) => markSaved(field, value));
      return { error: null };
    }, onDone);
  }

  if (children.length === 0) return null;
  return (
    <div className="card">
      <h2 className="row" style={{ gap: 10 }}><span className="tile-ic tone-accent"><Gift {...ic} size={18} /></span>{t("views.requests.grantBonus.title")}</h2>
      <p className="muted small" style={{ marginTop: -8 }}>{t("views.requests.grantBonus.hint")}</p>
      <form className="inline" onSubmit={grant}>
        {children.length > 1 && (
          <select aria-label={t("views.requests.grantBonus.childLabel")} value={childId} onChange={(e) => setChildId(e.target.value)}>
            {children.map((c) => <option key={c.id} value={c.id}>{c.display_name}</option>)}
          </select>
        )}
        <input type="number" inputMode="numeric" min={0} aria-label={t("views.requests.grantBonus.unit")} value={minutes} onChange={(e) => setMinutes(e.target.value)} style={{ width: 96 }} />
        <span className="muted small" style={{ alignSelf: "center" }}>{t("views.requests.grantBonus.unit")}</span>
        <button aria-busy={giving.busy("bonus")} type="submit">{t("views.requests.grantBonus.submit")}</button>
      </form>
      <ActionError text={giving.errorOf("bonus")} />
      {done && <p className="msg ok" role="status" style={{ marginTop: 8 }}>{done}</p>}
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
