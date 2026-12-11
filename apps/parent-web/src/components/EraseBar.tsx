import { useState } from "react";
import { Download, Trash2 } from "lucide-react";
import { Trans, useI18n } from "../i18n";
import { ic } from "./icons";
import { ConfirmBox } from "./ConfirmBox";
import { useReturnFocus } from "../lib/focus";
import { downloadChildExport } from "../lib/childExport";
import { showFlash } from "../lib/flash";
import {
  CLEAR_PERIODS, LINKED_KEYS, clearScope, eraseHistory,
  type ClearPeriod, type EraseResult, type EraseScope, type EraseSelection, type HistoryKind,
} from "../lib/historyErase";
import type { Child } from "../lib/types";

/* =============================================================================
   LOT 25 — Barre d'effacement d'un historique, commune à toutes les listes :
   « Tout sélectionner (sur ce filtre) », « Supprimer la sélection », « Tout
   effacer » avec une période, et une phrase sur ce qui ne s'efface pas.
   Confirmation EXPLICITE avant toute suppression : le serveur calcule d'abord
   (aperçu) le nombre d'éléments et ce qui part avec ; la confirmation rappelle
   que c'est définitif et propose l'export de l'enfant s'il existe (page
   Confidentialité). Pas d'annulation après coup.
   ============================================================================= */

type Pending = { scope: EraseScope; preview: EraseResult | null; error: string | null };

export function EraseBar({ kind, familyId, child, sel, toScope, onErased, itemLabel }: {
  kind: HistoryKind;
  familyId: string;
  /** Enfant concerné ; null : toute la famille (alertes, filtre « tous les enfants »). */
  child: Child | null;
  sel: EraseSelection;
  /** Sélection → portée envoyée au serveur (par défaut : les identifiants). */
  toScope?: (ids: string[]) => EraseScope;
  onErased: () => void;
  /** Nom des lignes de cette liste (« jours », « éléments »…) pour le compteur. */
  itemLabel?: "days";
}) {
  const { t, locale } = useI18n();
  const [period, setPeriod] = useState<ClearPeriod>("older30");
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const opener = useReturnFocus<HTMLDivElement>(pending !== null);
  const target = { childId: child?.id ?? null, familyId };

  async function ask(scope: EraseScope) {
    setDone(null); setExportMsg(null);
    setPending({ scope, preview: null, error: null });
    const { error, result } = await eraseHistory(kind, target, scope, true);
    setPending({ scope, preview: result, error });
  }

  async function confirm() {
    if (!pending?.preview) return;
    setBusy(true);
    const { error, result } = await eraseHistory(kind, target, pending.scope, false);
    setBusy(false);
    if (error || !result) { setPending({ ...pending, error: error ?? t("errors.generic") }); return; }
    if (result.refused) { setPending({ ...pending, preview: result }); return; }
    setPending(null);
    sel.clear();
    const doneText = t("erase.done", { count: result.deleted });
    setDone(doneText);
    // Aussi en haut de la console : la liste vidée peut disparaître de la page avec ce message.
    showFlash(doneText);
    onErased();
  }

  async function exportFirst() {
    if (!child) return;
    setExportMsg(null);
    const { error } = await downloadChildExport(child, locale, true);
    setExportMsg(error ?? t("erase.confirm.exportDone"));
  }

  const p = pending?.preview;
  const count = sel.size;
  return (
    <div className="erase-bar" data-erase={kind}>
      <div className="row erase-tools" ref={opener} tabIndex={-1}>
        <label className="erase-all">
          <input type="checkbox" checked={sel.all} disabled={sel.selectable.length === 0}
            ref={(el) => { if (el) el.indeterminate = sel.some; }}
            onChange={sel.toggleAll} />
          {t("erase.selectAll")}
        </label>
        <span className="muted small" aria-live="polite">
          {count > 0 ? t(itemLabel === "days" ? "erase.selectedDays" : "erase.selected", { count }) : ""}
        </span>
        <button type="button" className="btn-danger" disabled={count === 0 || pending !== null}
          onClick={() => void ask(toScope ? toScope([...sel.selected]) : { ids: [...sel.selected] })}>
          <Trash2 {...ic} size={16} />{t("erase.deleteSelection")}
        </button>
        <span className="erase-clear row">
          <label className="visually-hidden" htmlFor={`erase-period-${kind}`}>{t("erase.periodLabel")}</label>
          <select id={`erase-period-${kind}`} value={period} disabled={pending !== null}
            onChange={(e) => setPeriod(e.target.value as ClearPeriod)}>
            {CLEAR_PERIODS.map((k) => <option key={k} value={k}>{t(`erase.period.${k}`)}</option>)}
          </select>
          <button type="button" className="ghost" disabled={pending !== null} onClick={() => void ask(clearScope(period))}>
            {t("erase.clearAll")}
          </button>
        </span>
      </div>
      <p className="muted small erase-keep">{t(`erase.keep.${kind}`)}</p>
      {done && <p className="msg" role="status">{done}</p>}

      {pending && (
        <ConfirmBox question={t("erase.confirm.title")}
          actions={<>
            <button type="button" className="btn-danger solid" disabled={busy || !p || p.refused !== null || p.count === 0}
              onClick={() => void confirm()}>
              {busy ? t("common.busy") : t("erase.confirm.button", { count: p?.count ?? 0 })}
            </button>
            <button type="button" className="ghost" disabled={busy} onClick={() => setPending(null)}>{t("erase.confirm.cancel")}</button>
          </>}>
          {!p && !pending.error && <p className="muted small" role="status">{t("erase.confirm.loading")}</p>}
          {pending.error && <p className="msg error">{pending.error}</p>}
          {p && p.refused && <p className="msg error" role="alert">{t(`erase.refused.${p.refused}`)}</p>}
          {p && !p.refused && p.count === 0 && <p role="status">{t("erase.confirm.nothing")}</p>}
          {p && !p.refused && p.count > 0 && (
            <>
              <p style={{ margin: 0 }}><Trans k="erase.confirm.count" params={{ count: p.count, kind: t(`erase.kinds.${kind}`) }}
                tags={{ b: (c) => <b>{c}</b> }} /></p>
              <p style={{ margin: 0 }}><b>{t("erase.confirm.definitive")}</b></p>
              {Object.keys(p.linked).length > 0 && (
                <div>
                  <p style={{ margin: 0 }}>{t("erase.confirm.linkedTitle")}</p>
                  <ul className="erase-linked">
                    {LINKED_KEYS.filter((k) => p.linked[k]).map((k) => (
                      <li key={k}>{t(`erase.linked.${k}`, { count: p.linked[k]! })}</li>
                    ))}
                  </ul>
                </div>
              )}
              {p.kept > 0 && <p className="muted small" style={{ margin: 0 }}>{t("erase.confirm.kept", { count: p.kept })}</p>}
              <p className="muted small" style={{ margin: 0 }}>
                {child ? t("erase.confirm.journal", { name: child.display_name }) : t("erase.confirm.journalFamily")}
              </p>
              {child && (
                <div className="row" style={{ gap: 8, alignItems: "center" }}>
                  <button type="button" className="ghost" onClick={() => void exportFirst()}>
                    <Download {...ic} size={16} />{t("erase.confirm.export", { name: child.display_name })}
                  </button>
                  {exportMsg && <span className="muted small" role="status">{exportMsg}</span>}
                </div>
              )}
            </>
          )}
        </ConfirmBox>
      )}
    </div>
  );
}

/** Case à cocher d'une ligne. Désactivée (avec sa raison) pour un élément protégé. */
export function RowCheck({ sel, id, label, protectedReason }: {
  sel: EraseSelection; id: string; label: string; protectedReason?: string | null;
}) {
  const { t } = useI18n();
  return (
    <input type="checkbox" className="row-check" checked={sel.has(id)} disabled={!!protectedReason}
      title={protectedReason ?? undefined}
      aria-label={protectedReason ? `${t("erase.selectRow", { label })} — ${protectedReason}` : t("erase.selectRow", { label })}
      onChange={() => sel.toggle(id)} />
  );
}
