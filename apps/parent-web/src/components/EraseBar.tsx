import { useRef, useState } from "react";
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
   effacer » avec une période, et une phrase sur ce qui ne s'efface pas. Le nom de
   ce bouton suit la période : « Tout effacer… » efface tout, et rien d'autre ne
   s'appelle ainsi (demande du parent du 25/12/2026).
   Confirmation EXPLICITE avant toute suppression : le serveur calcule d'abord
   (aperçu) le nombre d'éléments et ce qui part avec ; la confirmation rappelle
   que c'est définitif et propose l'export de l'enfant s'il existe (page
   Confidentialité). Pas d'annulation après coup.
   LOT 33 : le bouton ne montre un nombre que quand le serveur l'a donné (jamais
   « 0 élément »). Sans aperçu (erreur), on ne peut que réessayer ou annuler.
   ============================================================================= */

/**
 * Demande en cours. L'enfant et la famille y sont gardés : si le filtre de la page
 * change pendant la confirmation, on efface ce que l'aperçu a compté, rien d'autre.
 */
type EraseRequest = { id: number; child: Child | null; familyId: string; scope: EraseScope; period?: ClearPeriod };
type Pending = EraseRequest & { preview: EraseResult | null; error: string | null };

export function EraseBar({ kind, familyId, child, sel, toScope, onErased, itemLabel, filtered }: {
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
  /** Un filtre de la page cache des éléments : l'effacement par période les emporte aussi, et le dit. */
  filtered?: boolean;
}) {
  const { t, locale } = useI18n();
  const [period, setPeriod] = useState<ClearPeriod>("all");
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const opener = useReturnFocus<HTMLDivElement>(pending !== null);
  /** Dernière demande : la réponse d'une demande annulée ou relancée est ignorée. */
  const lastId = useRef(0);

  const send = (r: EraseRequest, dryRun: boolean) =>
    eraseHistory(kind, { childId: r.child?.id ?? null, familyId: r.familyId }, r.scope, dryRun);

  async function ask(what: Omit<EraseRequest, "id">) {
    const request = { ...what, id: ++lastId.current };
    setDone(null); setExportMsg(null);
    setPending({ ...request, preview: null, error: null });
    const { error, result } = await send(request, true);
    if (request.id === lastId.current) setPending({ ...request, preview: result, error });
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
    // Boîte neuve, sans l'ancienne erreur : le bouton, désactivé pendant l'envoi, avait perdu le focus.
    const again = { ...pending, id: ++lastId.current, error: null };
    if (error || !result) { setPending({ ...again, error: error ?? t("errors.generic") }); return; }
    if (result.refused) { setPending({ ...again, preview: result }); return; }
    // Déjà effacé (réponse perdue au premier essai, autre parent) : « Rien à effacer », pas « 0 élément effacé ».
    if (result.deleted === 0) { setPending({ ...again, preview: { ...result, count: 0 } }); onErased(); return; }
    setPending(null);
    sel.clear();
    const doneText = t("erase.done", { count: result.deleted });
    setDone(doneText);
    // Aussi en haut de la console : la liste vidée peut disparaître de la page avec ce message.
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
  return (
    <div className="erase-bar" data-erase={kind}>
      <div className="row erase-tools" ref={opener} tabIndex={-1}>
        <label className="erase-all">
          <input type="checkbox" checked={sel.all} disabled={sel.selectable.length === 0} aria-label={t("erase.selectAll")}
            ref={(el) => { if (el) el.indeterminate = sel.some; }}
            onChange={sel.toggleAll} />
          {/* Le compte prend la place du libellé : ajouté à côté, il faisait descendre la liste sous le doigt. */}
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

      {pending && (
        // Une boîte neuve par demande et par effacement manqué : la question reprend le focus.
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
          {!p && !pending.error && <p className="muted small" role="status">{t("erase.confirm.loading")}</p>}
          {pending.error && <p className="msg error" role="alert">{pending.error}</p>}
          {p && p.refused && <p className="msg error" role="alert">{t(`erase.refused.${p.refused}`)}</p>}
          {nothing && (
            // Rien d'assez ancien : on le dit, avec le choix qui efface le reste. Un élément protégé (SOS en
            // cours) peut être plus ancien : dans ce cas, c'est lui qu'on annonce.
            <p role="status">{p.kept === 0 && pending.period && pending.period !== "all"
              ? t(`erase.confirm.nothingOlder.${pending.period}`) : t("erase.confirm.nothing")}</p>
          )}
          {nothing && p.kept > 0 && <p className="muted small" style={{ margin: 0 }}>{t("erase.confirm.kept", { count: p.kept })}</p>}
          {p && !p.refused && p.count > 0 && (
            <>
              <p style={{ margin: 0 }}><Trans k="erase.confirm.count" params={{ count: p.count, kind: t(`erase.kinds.${kind}`) }}
                tags={{ b: (c) => <b>{c}</b> }} /></p>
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
