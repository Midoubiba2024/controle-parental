import { useCallback, useEffect, useState } from "react";
import { FileText } from "lucide-react";
import { useI18n } from "../../i18n";
import { loadAudit, type AuditCursor } from "../../lib/family";
import { fmtDateTime } from "../../lib/format";
import { auditActionLabel, auditActorLabel, auditDetailLabel } from "../../lib/labels";
import type { AuditEntry, Child } from "../../lib/types";
import { CardHead, EmptyState } from "../Ui";
import { auditIcon, ic } from "../icons";

const PAGE = 30;

/**
 * Journal de la famille (K3) : qui, quoi, pour quel enfant, quand. Lu par la RPC
 * family_audit_log, qui ajoute le nom de l'adulte et le prénom de l'enfant.
 * `version` : incrémenté par la page pour relire après une action.
 */
export function Journal({ familyId, children, selfId, version }: {
  familyId: string; children: Child[]; selfId: string | null; version: number;
}) {
  const { t } = useI18n();
  const [rows, setRows] = useState<AuditEntry[]>([]);
  const [childId, setChildId] = useState("");
  const [more, setMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Pagination par curseur (date, identifiant) : aucune entrée sautée ni répétée
  // quand plusieurs partagent le même instant.
  const load = useCallback(async (before: AuditCursor | null) => {
    const r = await loadAudit(familyId, { childId: childId || null, before, limit: PAGE });
    if (r.error || !r.data) { setErr(r.error ?? null); return; }
    setErr(null);
    setMore(r.data.length === PAGE);
    setRows((prev) => (before ? [...prev, ...r.data!] : r.data!));
  }, [familyId, childId]);
  useEffect(() => { void load(null); }, [load, version]);

  return (
    <section className="card" aria-labelledby="fam-audit" data-testid="journal">
      <CardHead id="fam-audit" icon={FileText} title={t("views.family.auditTitle")} sub={t("views.family.auditSubtitle")}
        action={children.length > 1 ? (
          <label className="row" htmlFor="journal-child" style={{ gap: 8, fontWeight: 600, fontSize: 13 }}>
            {t("views.family.journal.filterLabel")}
            <select id="journal-child" value={childId} onChange={(e) => setChildId(e.target.value)}>
              <option value="">{t("views.family.journal.filterAll")}</option>
              {children.map((c) => <option key={c.id} value={c.id}>{c.display_name}</option>)}
            </select>
          </label>
        ) : undefined} />
      {err && <p className="msg error" role="alert">{err}</p>}
      {rows.length === 0 ? <EmptyState title={t("views.family.auditEmpty")} /> : (
        <>
          <ol className="timeline">
            {rows.map((a) => {
              const { Icon, tone } = auditIcon(a.action);
              const detail = auditDetailLabel(a);
              return (
                <li key={a.id}>
                  <div className="rail">
                    <span className={`dot tone-${tone}`}><Icon {...ic} size={18} /></span>
                    <span className="line" aria-hidden="true" />
                  </div>
                  <div className="body">
                    <p className="what">
                      {auditActionLabel(a.action)}
                      {a.child_name && <span className="muted" style={{ fontWeight: 500 }}> {t("audit.forChild", { name: a.child_name })}</span>}
                    </p>
                    {detail && <p className="small muted" style={{ margin: "2px 0 0", overflowWrap: "anywhere", unicodeBidi: "isolate" }}>{detail}</p>}
                    <p className="meta">
                      <span className="badge sand" style={{ overflowWrap: "anywhere", unicodeBidi: "isolate" }}>{auditActorLabel(a, selfId)}</span>
                      <time dateTime={a.created_at}>{fmtDateTime(a.created_at)}</time>
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
          {more && (
            <div className="show-more">
              <button type="button" className="link" onClick={() => { const last = rows[rows.length - 1]; void load({ at: last.created_at, id: last.id }); }}>
                {t("views.family.journal.older")}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
