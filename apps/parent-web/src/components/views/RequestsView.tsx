import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import {
  REQUEST_KIND_LABEL, approvalStuckMessage, decidePendingRequest, isNewAppRequest, reopenApprovedRequest,
} from "../../lib/rules";
import { appLabelOf, dayKey, fmtDateTime } from "../../lib/format";
import { errorMessage, t, Trans, useI18n } from "../../i18n";
import { Check, Gift, Hand, X } from "lucide-react";
import { EmptyState, useShowMore } from "../Ui";
import { ic } from "../icons";
import type { AccessRequest, Child } from "../../lib/types";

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

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.from("requests").select("*")
      .eq("family_id", familyId).order("created_at", { ascending: false }).limit(100);
    if (error) { setErr(errorMessage(error)); return; }
    const list = data as AccessRequest[];
    setRequests(list); setErr(null);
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

  // Effet d'un accord selon le type de demande (créé APRÈS la décision gardée).
  async function applyApproval(req: AccessRequest): Promise<string | null> {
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
    } else if (req.kind === "browse" && req.payload?.domain) {
      // Ask-to-Browse (C6, LOT 4) : autorise le domaine demandé (liste blanche).
      const { error: rErr } = await supabase.from("filter_rules").upsert(
        { family_id: familyId, child_id: req.child_id,
          domain: String(req.payload.domain), action: "allow", note: "ask_to_browse" },
        { onConflict: "child_id,domain" });
      if (rErr) return errorMessage(rErr);
    }
    return null;
  }

  async function decide(req: AccessRequest, approve: boolean, note?: string) {
    setBusy(true); setErr(null);
    const { data: auth } = await supabase.auth.getUser();
    // 1) Décision GARDÉE : seulement la demande TELLE QU'AFFICHÉE (toujours en
    //    attente, même type, même contenu). Sinon rien n'est modifié ni accordé.
    const res = await decidePendingRequest(req, {
      status: approve ? "approved" : "denied", decidedBy: auth.user?.id ?? null, parentNote: note ?? null,
    });
    if (res.error) { setErr(res.error); setBusy(false); return; }
    if (!res.decided) { setErr(t("views.requests.changedError")); setBusy(false); void refresh(); return; }
    // 2) Ensuite seulement : l'effet de l'accord (bonus, règle, domaine).
    const effectErr = approve ? await applyApproval(req) : null;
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

  return (
    <div className="grid dash">
      <div className="card">
        <h2><Trans k="views.requests.pendingTitle" params={{ count: pending.length }}
          tags={{ count: (c) => <span className="muted small">{c}</span> }} /></h2>
        {err && <p className="msg error">{err}</p>}
        {pending.length === 0 && <EmptyState icon={Hand} title={t("views.requests.emptyPendingTitle")}
          hint={t("views.requests.emptyPendingHint")} />}
        {pending.map((req) => (
          <div key={req.id} className="row-line">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <strong>{childName(req.child_id)}</strong>
              <span className="badge sand">{REQUEST_KIND_LABEL[req.kind]}</span>
            </div>
            <p className="small" style={{ margin: "6px 0" }}>{describe(req, (pkg) => appName(req.child_id, pkg))}</p>
            {req.child_note && <p className="muted small" style={{ margin: "4px 0" }}>{t("views.requests.childNote", { note: req.child_note })}</p>}
            <div className="muted small">{fmtDateTime(req.created_at)}</div>
            <div className="row" style={{ gap: 8, marginTop: 8 }}>
              <button disabled={busy} onClick={() => decide(req, true)}><Check {...ic} size={18} />{t("views.requests.approve")}</button>
              <button className="ghost" disabled={busy} onClick={() => decide(req, false)}><X {...ic} size={18} />{t("views.requests.deny")}</button>
            </div>
          </div>
        ))}
      </div>

      <div className="stack">
        <GrantBonusCard familyId={familyId} children={children} onDone={refresh} />
        <div className="card">
          <h2>{t("views.requests.historyTitle")}</h2>
          {history.length === 0 && <EmptyState title={t("views.requests.emptyHistory")} />}
          <ul className={`plain${truncated ? " truncated" : ""}`}>
            {visible.map((req) => (
              <li key={req.id} style={{ fontSize: 14 }}>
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
