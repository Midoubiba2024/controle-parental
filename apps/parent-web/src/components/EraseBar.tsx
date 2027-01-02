import { useRef, useState, type ReactNode } from "react";
import { CheckSquare, Download, MoreHorizontal, Trash2, X } from "lucide-react";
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
   LOT 25 & Lots A4/A7 — Barre d'effacement d'un historique :
   - Mode standard : « Tout sélectionner (sur ce filtre) », « Supprimer la
     sélection », « Tout effacer » avec sélecteur de période.
   - Mode compact (A4, pages Alertes et Demandes) : un menu « Plus » contenant
     « Sélectionner », « Tout effacer… » (la période se choisit DANS la fenêtre
     de confirmation) et les actions propres à la page. Les cases à cocher
     n'apparaissent qu'en mode sélection, avec une barre en bas
     « N sélectionnées · Supprimer · Annuler ».
   ============================================================================= */

type EraseRequest = { id: number; child: Child | null; familyId: string; scope: EraseScope; period?: ClearPeriod };
type Pending = EraseRequest & { preview: EraseResult | null; error: string | null };

export function EraseBar({
  kind, familyId, child, sel, toScope, onErased, itemLabel, filtered,
  compact = false, heading, selecting = false, onSelectingChange, extraMenuItems,
}: {
  kind: HistoryKind;
  familyId: string;
  child: Child | null;
  sel: EraseSelection;
  toScope?: (ids: string[]) => EraseScope;
  onErased: () => void;
  itemLabel?: "days";
  filtered?: boolean;
  /** Lot A4 : barre compacte (menu « Plus », période dans la confirmation, barre fixe en bas en sélection). */
  compact?: boolean;
  /** Titre affiché à gauche du menu « Plus » en mode compact. */
  heading?: ReactNode;
  selecting?: boolean;
  onSelectingChange?: (next: boolean) => void;
  /** Actions supplémentaires placées en tête du menu « Plus » (ex. « Tout marquer comme lu »). */
  extraMenuItems?: (closeMenu: () => void) => ReactNode;
}) {
  const { t, locale } = useI18n();
  const [period, setPeriod] = useState<ClearPeriod>("all");
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const opener = useReturnFocus<HTMLDivElement>(pending !== null);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const lastId = useRef(0);

  const closeMenu = () => { if (menuRef.current) menuRef.current.open = false; };

  const send = (r: EraseRequest, dryRun: boolean) =>
    eraseHistory(kind, { childId: r.child?.id ?? null, familyId: r.familyId }, r.scope, dryRun);

  async function ask(what: Omit<EraseRequest, "id">) {
    const request = { ...what, id: ++lastId.current };
    setDone(null); setExportMsg(null);
    setPending({ ...request, preview: null, error: null });
    const { error, result } = await send(request, true);
    if (request.id === lastId.current) setPending({ ...request, preview: result, error });
  }

  function changeConfirmPeriod(next: ClearPeriod) {
    setPeriod(next);
    if (pending && pending.period) {
      void ask({ child: pending.child, familyId: pending.familyId, scope: clearScope(next), period: next });
    }
  }

  function cancel() {
    lastId.current++;
    setPending(null);
  }

  async function confirm() {
    if (!pending?.preview) return;
    setBusy(true);
    const { error, result } = await send(pending, false);
    setBusy(false);
    const again = { ...pending, id: ++lastId.current, error: null };
    if (error || !result) { setPending({ ...again, error: error ?? t("errors.generic") }); return; }
    if (result.refused) { setPending({ ...again, preview: result }); return; }
    if (result.deleted === 0) { setPending({ ...again, preview: { ...result, count: 0 } }); onErased(); return; }
    setPending(null);
    sel.clear();
    onSelectingChange?.(false);
    // Lot A7 : message spécifique quand des validations d'applis sont retirées de l'historique.
    const doneText = result.hiddenApprovals > 0
      ? (result.deleted > result.hiddenApprovals
          ? t("erase.doneWithHiddenApprovals", { count: result.deleted, hidden: result.hiddenApprovals })
          : t("erase.doneHiddenApprovals", { count: result.hiddenApprovals }))
      : t("erase.done", { count: result.deleted });
    setDone(doneText);
    showFlash(doneText);
    onErased();
  }

  async function exportFirst(who: Child) {
    setExportMsg(null);
    const { error } = await downloadChildExport(who, locale, true);
    setExportMsg(error ?? t("erase.confirm.exportDone"));
  }

  const p = pending?.preview;
  const nothing = !!p && !p.refused && p.count === 0;
  const count = sel.size;

  const confirmModal = pending && (
    <ConfirmBox key={pending.id} question={t("erase.confirm.title")}
      actions={<>
        {pending.error && !p ? (
          <button type="button" onClick={() => void ask(pending)}>{t("common.retry")}</button>
        ) : !nothing && (
          <button type="button" className="btn-danger solid" disabled={busy || !p || p.refused !== null}
            onClick={() => void confirm()}>
            {busy ? t("common.busy") : p && !p.refused ? t("erase.confirm.button", { count: p.count }) : t("erase.confirm.buttonNoCount")}
          </button>
        )}
        <button type="button" className="ghost" disabled={busy} onClick={cancel}>{t("erase.confirm.cancel")}</button>
      </>}>
      {/* Lot A4 : en mode compact, la période à effacer se choisit dans la fenêtre de confirmation. */}
      {compact && pending.period && (
        <label className="fld" style={{ marginBottom: 6 }}>
          {t("erase.periodLabel")}
          <select value={period} disabled={busy} onChange={(e) => changeConfirmPeriod(e.target.value as ClearPeriod)}>
            {CLEAR_PERIODS.map((k) => <option key={k} value={k}>{t(`erase.period.${k}`)}</option>)}
          </select>
        </label>
      )}
      {!p && !pending.error && <p className="muted small" role="status">{t("erase.confirm.loading")}</p>}
      {pending.error && <p className="msg error" role="alert">{pending.error}</p>}
      {p && p.refused && <p className="msg error" role="alert">{t(`erase.refused.${p.refused}`)}</p>}
      {nothing && (
        <p role="status">{p.kept === 0 && pending.period && pending.period !== "all"
          ? t(`erase.confirm.nothingOlder.${pending.period}`) : t("erase.confirm.nothing")}</p>
      )}
      {nothing && p.kept > 0 && <p className="muted small" style={{ margin: 0 }}>{t("erase.confirm.kept", { count: p.kept })}</p>}
      {p && !p.refused && p.count > 0 && (
        <>
          <p style={{ margin: 0 }}><Trans k="erase.confirm.count" params={{ count: p.count, kind: t(`erase.kinds.${kind}`) }}
            tags={{ b: (c) => <b>{c}</b> }} /></p>
          {p.hiddenApprovals > 0 && (
            <p className="muted small" style={{ margin: 0 }}>
              {t("erase.confirm.hiddenApprovalsNote", { count: p.hiddenApprovals })}
            </p>
          )}
          {filtered && pending.period && <p style={{ margin: 0 }}>{t("erase.confirm.filterIgnored")}</p>}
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
            {pending.child ? t("erase.confirm.journal", { name: pending.child.display_name }) : t("erase.confirm.journalFamily")}
          </p>
          {pending.child && (
            <div className="row" style={{ gap: 8, alignItems: "center" }}>
              <button type="button" className="ghost" onClick={() => void exportFirst(pending.child!)}>
                <Download {...ic} size={16} />{t("erase.confirm.export", { name: pending.child.display_name })}
              </button>
              {exportMsg && <span className="muted small" role="status">{exportMsg}</span>}
            </div>
          )}
        </>
      )}
    </ConfirmBox>
  );

  if (compact) {
    const moreMenu = (
      <div className="more-menu-wrap" ref={opener} tabIndex={-1}>
        <details className="more-menu" ref={menuRef} data-testid={`${kind}-more-menu`}>
          <summary className="ghost more-menu-btn" aria-label={t("erase.more")}>
            <MoreHorizontal {...ic} size={18} /><span>{t("erase.more")}</span>
          </summary>
          <div className="more-menu-list" role="menu">
            {extraMenuItems?.(closeMenu)}
            <button type="button" role="menuitem" className="more-menu-item"
              disabled={sel.selectable.length === 0 && !selecting}
              onClick={() => {
                closeMenu();
                if (selecting) { sel.clear(); onSelectingChange?.(false); }
                else onSelectingChange?.(true);
              }}>
              <CheckSquare {...ic} size={16} />
              {t(selecting ? "erase.stopSelecting" : "erase.selectMode")}
            </button>
            <button type="button" role="menuitem" className="more-menu-item danger"
              disabled={pending !== null}
              onClick={() => {
                closeMenu();
                setPeriod("all");
                void ask({ child, familyId, scope: clearScope("all"), period: "all" });
              }}>
              <Trash2 {...ic} size={16} />
              {t("erase.clear.all")}
            </button>
          </div>
        </details>
      </div>
    );
    return (
      <div className="erase-bar erase-bar-compact" data-erase={kind}>
        {heading ? <div className="erase-bar-head">{heading}{moreMenu}</div> : moreMenu}

        {done && <p className="msg" role="status" style={{ marginTop: 8 }}>{done}</p>}
        {confirmModal}

        {selecting && (
          <div className="selection-bar" role="region" aria-label={t("erase.selectMode")} data-testid={`${kind}-selection-bar`}>
            <label className="selection-bar-all">
              <input type="checkbox" checked={sel.all} disabled={sel.selectable.length === 0}
                ref={(el) => { if (el) el.indeterminate = sel.some; }}
                onChange={sel.toggleAll} />
              <span aria-live="polite">
                {count > 0
                  ? t(itemLabel === "days" ? "erase.selectedDays" : "erase.selected", { count })
                  : t("erase.selectAllShort")}
              </span>
            </label>
            <div className="row" style={{ gap: 8 }}>
              <button type="button" className="btn-danger" disabled={count === 0 || pending !== null}
                onClick={() => void ask({ child, familyId, scope: toScope ? toScope([...sel.selected]) : { ids: [...sel.selected] } })}>
                <Trash2 {...ic} size={16} />{t("erase.deleteShort")}
              </button>
              <button type="button" className="ghost"
                onClick={() => { sel.clear(); onSelectingChange?.(false); }}>
                <X {...ic} size={16} />{t("erase.confirm.cancel")}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="erase-bar" data-erase={kind}>
      <div className="row erase-tools" ref={opener} tabIndex={-1}>
        <label className="erase-all">
          <input type="checkbox" checked={sel.all} disabled={sel.selectable.length === 0} aria-label={t("erase.selectAll")}
            ref={(el) => { if (el) el.indeterminate = sel.some; }}
            onChange={sel.toggleAll} />
          <span className="erase-all-text">
            <span className={count > 0 ? "covered" : undefined}>{t("erase.selectAll")}</span>
            <span aria-live="polite">
              {count > 0 ? t(itemLabel === "days" ? "erase.selectedDays" : "erase.selected", { count }) : ""}
            </span>
          </span>
        </label>
        <button type="button" className="btn-danger" disabled={count === 0 || pending !== null}
          onClick={() => void ask({ child, familyId, scope: toScope ? toScope([...sel.selected]) : { ids: [...sel.selected] } })}>
          <Trash2 {...ic} size={16} />{t("erase.deleteSelection")}
        </button>
        <span className="erase-clear row">
          <label className="visually-hidden" htmlFor={`erase-period-${kind}`}>{t("erase.periodLabel")}</label>
          <select id={`erase-period-${kind}`} value={period} disabled={pending !== null}
            onChange={(e) => setPeriod(e.target.value as ClearPeriod)}>
            {CLEAR_PERIODS.map((k) => <option key={k} value={k}>{t(`erase.period.${k}`)}</option>)}
          </select>
          <button type="button" className="ghost" disabled={pending !== null}
            onClick={() => void ask({ child, familyId, scope: clearScope(period), period })}>
            {t(`erase.clear.${period}`)}
          </button>
        </span>
      </div>
      <p className="muted small erase-keep">{t(`erase.keep.${kind}`)}</p>
      {done && <p className="msg" role="status">{done}</p>}
      {confirmModal}
    </div>
  );
}

/** Case à cocher d'une ligne (zone tactile ≥ 44 × 44 px, Audit #11). Désactivée (avec sa raison) pour un élément protégé. */
export function RowCheck({ sel, id, label, protectedReason }: {
  sel: EraseSelection; id: string; label: string; protectedReason?: string | null;
}) {
  const { t } = useI18n();
  return (
    <label className={`row-check-hit${protectedReason ? " is-disabled" : ""}`} title={protectedReason ?? undefined}>
      <input type="checkbox" className="row-check" checked={sel.has(id)} disabled={!!protectedReason}
        title={protectedReason ?? undefined}
        aria-label={protectedReason ? `${t("erase.selectRow", { label })} — ${protectedReason}` : t("erase.selectRow", { label })}
        onChange={() => sel.toggle(id)} />
    </label>
  );
}
