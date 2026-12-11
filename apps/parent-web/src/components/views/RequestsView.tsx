import { EraseBar, RowCheck } from "../EraseBar";
import { useEraseSelection } from "../../lib/historyErase";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import {
  REQUEST_KIND_LABEL, approvalStuckMessage, decidePendingRequest, isNewAppRequest, reopenApprovedRequest,
} from "../../lib/rules";
import { appLabelOf, dayKey, fmtDateTime } from "../../lib/format";
import { errorMessage, t, Trans, useI18n } from "../../i18n";
import { Check, Gift, Hand, Info, X } from "lucide-react";
import { EmptyState, useShowMore } from "../Ui";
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
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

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
  const [confirming, setConfirming] = useState<string | null>(null);   // id de la demande en conflit

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.from("requests").select("*")
      .eq("family_id", familyId).order("created_at", { ascending: false }).limit(100);
    if (error) { setErr(errorMessage(error)); return; }
    const list = data as AccessRequest[];
    // Lues AVANT d'afficher les demandes : jamais d'« Approuver » sur la foi de règles pas encore chargées.
    const browseKids = [...new Set(list.filter((r) => r.kind === "browse" && r.status === "pending").map((r) => r.child_id))];
    let rules: BlockRule[] | null = [];
    let rulesErr: string | null = null;
    if (browseKids.length > 0) {
      const fr = await supabase.from("filter_rules").select("id, child_id, domain, action")
        .in("child_id", browseKids).eq("action", "block");
      if (fr.error) { rules = null; rulesErr = errorMessage(fr.error); } else rules = fr.data as BlockRule[];
    }
    setRequests(list); setBlockRules(rules); setErr(rulesErr);
    const pkgs = [...new Set(list.map((r) => r.payload?.package_name).filter((p): p is string => typeof p === "string"))];
    if (pkgs.length > 0) {
      const inv = await supabase.from("app_inventory").select("child_id,package_name,app_label")
        .eq("family_id", familyId).in("package_name", pkgs);
      if (!inv.error) {
        setAppNames(new Map((inv.data as { child_id: string; package_name: string; app_label: string | null }[])
          .filter((a) => a.app_label).map((a) => [`${a.child_id}:${a.package_name}`, a.app_label as string])));
      }
    }
  }, [familyId]);
  const appName = useCallback((childId: string, pkg: string) =>
    appLabelOf(appNames.get(`${childId}:${pkg}`) ?? null, pkg), [appNames]);

  useEffect(() => { void refresh(); }, [refresh]);

  /** Demande d'accès à un site : nom normalisé, adresse protégée, règles « Bloquer » en conflit. */
  const approvalOf = (req: AccessRequest) =>
    browseApproval(req.payload?.domain, (blockRules ?? []).filter((r) => r.child_id === req.child_id));

  // Effet d'un accord selon le type de demande (créé APRÈS la décision gardée).
  // [blockers] : règles « Bloquer » à retirer d'abord (demande d'accès à un site).
  async function applyApproval(req: AccessRequest, blockers: BlockRule[]): Promise<string | null> {
    if (req.kind === "extra_time" || req.kind === "reward") {
      const minutes = Math.max(0, Number(req.payload?.minutes ?? 0));
      if (minutes > 0) {
        const scope_package = req.payload?.scope === "app" ? (req.payload?.package_name ?? null) : null;
        const { error: gErr } = await supabase.from("time_grants").insert({
          family_id: familyId, child_id: req.child_id, bonus_minutes: minutes,
          // Jour LOCAL (le défaut du serveur est le jour UTC : un bonus accordé
          // peu après minuit serait daté de la veille).
          grant_date: dayKey(0),
          scope_package, source: req.kind === "reward" ? "reward" : "request", request_id: req.id,
        });
        if (gErr) return errorMessage(gErr);
      }
    } else if (isNewAppRequest(req)) {
      // Validation d'une nouvelle application (B2, LOT 13a) : l'accord suffit,
      // le téléphone lit la demande acceptée. AUCUNE règle « Autoriser » n'est
      // créée : l'application reste soumise à toutes les limites.
    } else if (req.kind === "unblock_app" && req.payload?.package_name) {
      const { error: rErr } = await supabase.from("app_rules").upsert(
        { family_id: familyId, child_id: req.child_id, target_type: "package",
          target_value: String(req.payload.package_name), action: "allow", daily_limit_minutes: null },
        { onConflict: "child_id,target_type,target_value" });
      if (rErr) return errorMessage(rErr);
    } else if (req.kind === "browse") {
      // Ask-to-Browse (C6, LOT 4 / 13b) : autorise le site demandé (liste blanche),
      // nom normalisé ; les règles « Bloquer » qui le couvrent encore sont retirées
      // d'abord (sinon l'autorisation resterait sans effet).
      const a = approvalOf(req);
      if (a.kind === "invalid" || a.kind === "protected") {
        return t(a.kind === "protected" ? "views.filtering.askToBrowse.protectedRequest" : "views.filtering.lists.invalidDomain");
      }
      if (blockers.length) {
        const { error: dErr } = await supabase.from("filter_rules").delete().in("id", blockers.map((r) => r.id));
        if (dErr) return errorMessage(dErr);
      }
      const { error: rErr } = await supabase.from("filter_rules").upsert(
        { family_id: familyId, child_id: req.child_id, domain: a.domain, action: "allow", note: "ask_to_browse" },
        { onConflict: "child_id,domain" });
      if (rErr) return errorMessage(rErr);
    }
    return null;
  }

  /** [blockers] : règles « Bloquer » à retirer d'abord (demande d'accès), après confirmation du parent. */
  async function decide(req: AccessRequest, approve: boolean, note?: string, blockers: BlockRule[] = []) {
    setBusy(true); setErr(null);
    // 0) Demande d'accès à un site (LOT 13b) : vérifications SANS rien modifier —
    //    jamais une adresse protégée en un clic, conflit confirmé par le parent.
    if (approve && req.kind === "browse") {
      if (blockRules === null) { setBusy(false); return; }   // bouton désactivé ; garde en plus
      const a = approvalOf(req);
      if (a.kind === "invalid" || a.kind === "protected") {
        setErr(t(a.kind === "protected" ? "views.filtering.askToBrowse.protectedRequest" : "views.filtering.lists.invalidDomain"));
        setBusy(false); return;
      }
      if (a.kind === "conflict" && blockers.length === 0) { setConfirming(req.id); setBusy(false); return; }
    }
    const { data: auth } = await supabase.auth.getUser();
    // 1) Décision GARDÉE : seulement la demande TELLE QU'AFFICHÉE (toujours en
    //    attente, même type, même contenu). Sinon rien n'est modifié ni accordé.
    const res = await decidePendingRequest(req, {
      status: approve ? "approved" : "denied", decidedBy: auth.user?.id ?? null, parentNote: note ?? null,
    });
    if (res.error) { setErr(res.error); setBusy(false); return; }
    if (!res.decided) { setErr(t("views.requests.changedError")); setBusy(false); void refresh(); return; }
    // 2) Ensuite seulement : l'effet de l'accord (bonus, règle, site).
    const effectErr = approve ? await applyApproval(req, blockers) : null;
    // Effet en échec : la demande repasse en attente. Si même cela échoue, elle
    // reste « acceptée » sans effet → on le dit (et elle quitte la file d'attente).
    const reopen = effectErr ? await reopenApprovedRequest(req.id) : null;
    setBusy(false);
    if (effectErr && reopen?.error) { setErr(approvalStuckMessage(req, effectErr)); void refresh(); onChanged?.(); }
    else if (effectErr) { setErr(effectErr); void refresh(); }
    else { void refresh(); onChanged?.(); }
  }

  const pending = requests.filter((r) => r.status === "pending");
  const history = requests.filter((r) => r.status !== "pending");
  const { visible, button, truncated } = useShowMore(history);
  // LOT 25 — la validation d'une NOUVELLE appli encore en vigueur ne s'efface pas
  // (l'appareil la relit ici : l'effacer rebloquerait l'appli en silence).
  const isLiveApproval = (r: AccessRequest) =>
    r.kind === "unblock_app" && r.status === "approved" && r.payload?.reason === "new_app";
  const sel = useEraseSelection(useMemo(() => history.filter((r) => !isLiveApproval(r)).map((r) => r.id), [history]));
  const eraseChild = children.length === 1 ? children[0] : null;

  return (
    <div className="grid dash">
      <div className="card">
        <h2><Trans k="views.requests.pendingTitle" params={{ count: pending.length }}
          tags={{ count: (c) => <span className="muted small">{c}</span> }} /></h2>
        {err && <p className="msg error">{err}</p>}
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
            {confirming === req.id && a?.kind === "conflict" ? (
              <ConflictBox site={a.domain} blockers={a.blockers} busy={busy}
                onConfirm={() => { setConfirming(null); void decide(req, true, undefined, a.blockers); }}
                onCancel={() => setConfirming(null)} />
            ) : (
              <div className="row" style={{ gap: 8, marginTop: 8 }}>
                {a?.kind !== "protected" && (
                  <button disabled={busy || (a !== null && blockRules === null)}
                    onClick={() => (a?.kind === "conflict" ? setConfirming(req.id) : decide(req, true))}>
                    <Check {...ic} size={18} />{t("views.requests.approve")}
                  </button>
                )}
                <button className="ghost" disabled={busy} onClick={() => decide(req, false)}><X {...ic} size={18} />{t("views.requests.deny")}</button>
              </div>
            )}
          </div>
          );
        })}
      </div>

      <div className="stack">
        <GrantBonusCard familyId={familyId} children={children} onDone={refresh} />
        <div className="card">
          <h2>{t("views.requests.historyTitle")}</h2>
          {history.length === 0 && <EmptyState title={t("views.requests.emptyHistory")} />}
          {history.length > 0 && (
            <EraseBar kind="requests" familyId={familyId} child={eraseChild} sel={sel} onErased={() => { void refresh(); }} />
          )}
          <ul className={`plain${truncated ? " truncated" : ""}`}>
            {visible.map((req) => (
              <li key={req.id} style={{ fontSize: 14 }}>
                <RowCheck sel={sel} id={req.id} label={`${REQUEST_KIND_LABEL[req.kind]} — ${childName(req.child_id)}`}
                  protectedReason={isLiveApproval(req) ? t("erase.protectedApproval") : null} />{" "}
                <span className={`pill ${req.status === "approved" ? "in" : req.status === "denied" ? "blocked" : ""}`} style={{ marginInlineEnd: 8 }}>{statusLabel(req.status)}</span>
                <Trans k="views.requests.historyLine" tags={{ b: (c) => <b>{c}</b> }}
                  params={{ child: childName(req.child_id), kind: REQUEST_KIND_LABEL[req.kind], detail: describe(req, (pkg) => appName(req.child_id, pkg)) }} />
                <div className="muted small">{req.decided_at ? fmtDateTime(req.decided_at) : fmtDateTime(req.created_at)}</div>
              </li>
            ))}
          </ul>
          {button}
        </div>
      </div>
    </div>
  );
}

/**
 * Équivalent minimal du ConflictBox de FilteringView (un module de vue n'exporte
 * qu'un composant : chargement à la demande, Dashboard), mêmes textes. Approuver un
 * site qu'une règle « Bloquer » couvre encore resterait sans effet : on MONTRE ces
 * règles et on propose de les retirer, après confirmation.
 */
function ConflictBox({ site, blockers, busy, onConfirm, onCancel }: {
  site: string; blockers: readonly Pick<FilterRule, "domain">[]; busy: boolean; onConfirm: () => void; onCancel: () => void;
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
        <button type="button" className="btn-danger solid" disabled={busy} onClick={onConfirm}>
          {t("views.filtering.conflict.confirm", { count })}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>{t("views.filtering.conflict.cancel")}</button>
      </div>
    </div>
  );
}

function GrantBonusCard({ familyId, children, onDone }: {
  familyId: string; children: Child[]; onDone: () => void;
}) {
  const { t } = useI18n();
  const [childId, setChildId] = useState(children[0]?.id ?? "");
  const [minutes, setMinutes] = useState("15");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function grant(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    const m = Math.max(0, parseInt(minutes, 10) || 0);
    const { error } = await supabase.from("time_grants").insert({
      family_id: familyId, child_id: childId, bonus_minutes: m, source: "manual", grant_date: dayKey(0),
    });
    setBusy(false);
    if (error) setErr(errorMessage(error)); else onDone();
  }

  if (children.length === 0) return null;
  return (
    <div className="card">
      <h2 className="row" style={{ gap: 10 }}><span className="tile-ic tone-accent"><Gift {...ic} size={18} /></span>{t("views.requests.grantBonus.title")}</h2>
      <p className="muted small" style={{ marginTop: -8 }}>{t("views.requests.grantBonus.hint")}</p>
      <form className="inline" onSubmit={grant}>
        {children.length > 1 && (
          <select aria-label={t("dashboard.childLabel")} value={childId} onChange={(e) => setChildId(e.target.value)}>
            {children.map((c) => <option key={c.id} value={c.id}>{c.display_name}</option>)}
          </select>
        )}
        <input type="number" inputMode="numeric" min={0} aria-label={t("views.requests.grantBonus.unit")} value={minutes} onChange={(e) => setMinutes(e.target.value)} style={{ width: 96 }} />
        <span className="muted small" style={{ alignSelf: "center" }}>{t("views.requests.grantBonus.unit")}</span>
        <button disabled={busy} type="submit">{t("views.requests.grantBonus.submit")}</button>
      </form>
      {err && <p className="msg error">{err}</p>}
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
