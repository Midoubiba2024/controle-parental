import { useCallback, useEffect, useRef, useState } from "react";
import { HelpCircle, X } from "lucide-react";
import { useI18n } from "../i18n";
import { helpKeyForButton } from "../lib/buttonHelp";
import { ic } from "./icons";

/* =============================================================================
   Lot A10 — Infobulles discrètes, à la demande, sur chaque bouton :
   - PC : survol d'une demi-seconde (500 ms) ou focus clavier (:focus-visible) ;
     Échap ferme.
   - Téléphone et tablette : appui long (~520 ms) sans lancer l'action ; et mode
     aide (bouton « ? » en haut) où toucher un bouton affiche son explication au
     lieu d'exécuter l'action.
   - Sur une alerte (li.alert-item hors bouton), l'appui long sélectionne l'alerte
     et ne déclenche jamais d'infobulle.
   ============================================================================= */

interface PopoverState {
  anchor: HTMLButtonElement;
  title: string;
  body: string;
  x: number;
  y: number;
  above: boolean;
}

// Un volet replié peut garder le bouton dans le DOM sans boîte à l'écran.
function visibleBox(btn: HTMLButtonElement): DOMRect | null {
  if (!btn.isConnected) return null;
  const rect = btn.getBoundingClientRect();
  if (!rect.width || !rect.height || rect.right <= 0 || rect.bottom <= 0 ||
      rect.left >= window.innerWidth || rect.top >= window.innerHeight) return null;
  if (getComputedStyle(btn).visibility !== "visible" || btn.checkVisibility?.({ opacityProperty: true }) === false) return null;
  return rect;
}

function buttonLabel(btn: HTMLButtonElement): string {
  const aria = btn.getAttribute("aria-label")?.trim();
  if (aria) return aria;
  const text = (btn.innerText || btn.textContent || "").replace(/\s+/g, " ").trim();
  return text || btn.getAttribute("title")?.trim() || "";
}

export function HelpTooltipLayer({ helpMode, onExitHelpMode }: {
  helpMode: boolean;
  onExitHelpMode: () => void;
}) {
  const { t } = useI18n();
  const [pop, setPop] = useState<PopoverState | null>(null);
  const hoverTimer = useRef<number | null>(null);
  const pressTimer = useRef<number | null>(null);
  const suppressNextClick = useRef(false);

  const showFor = useCallback((btn: HTMLButtonElement) => {
    const rect = visibleBox(btn);
    if (!rect) return false;
    const label = buttonLabel(btn);
    const key = helpKeyForButton({ dataHelp: btn.dataset.help, label });
    const body = key === "generic"
      ? t("buttonHelp.generic", { label: label || t("buttonHelp.thisButton") })
      : t(`buttonHelp.items.${key}`);
    const vw = window.innerWidth;
    const width = Math.min(300, vw - 24);
    const centerX = rect.left + rect.width / 2;
    const x = Math.max(12 + width / 2, Math.min(vw - 12 - width / 2, centerX));
    // Ne jamais recouvrir le bandeau SOS (prioritaire en permanence).
    const sosBottom = document.querySelector(".sos-alarm")?.getBoundingClientRect().bottom ?? 0;
    const inSos = Boolean(btn.closest(".sos-alarm"));
    const above = !inSos && rect.top - 140 > sosBottom;
    const y = above ? rect.top - 10 : Math.max(rect.bottom + 10, sosBottom > 0 ? sosBottom + 8 : 0);
    setPop({ anchor: btn, title: label || t("buttonHelp.thisButton"), body, x, y, above });
    return true;
  }, [t]);

  useEffect(() => {
    if (!pop) return;
    const close = () => setPop(current => current === pop ? null : current);
    const intersection = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || !entry.intersectionRatio || !visibleBox(pop.anchor)) close();
    });
    intersection.observe(pop.anchor);
    // visibility:hidden sur un parent ne change pas la géométrie du bouton.
    const changes = new MutationObserver(() => { if (!visibleBox(pop.anchor)) close(); });
    for (let el: HTMLElement | null = pop.anchor; el; el = el.parentElement) {
      changes.observe(el, { attributes: true });
    }
    return () => { intersection.disconnect(); changes.disconnect(); };
  }, [pop]);

  const clearTimers = () => {
    if (hoverTimer.current) { window.clearTimeout(hoverTimer.current); hoverTimer.current = null; }
    if (pressTimer.current) { window.clearTimeout(pressTimer.current); pressTimer.current = null; }
  };

  useEffect(() => {
    const findBtn = (target: EventTarget | null): HTMLButtonElement | null => {
      if (!(target instanceof Element)) return null;
      if (target.closest(".help-popover, .help-mode-banner")) return null;
      return target.closest("button");
    };

    const onMouseOver = (e: MouseEvent) => {
      if (helpMode) return;
      const btn = findBtn(e.target);
      clearTimers();
      if (!btn) return;
      hoverTimer.current = window.setTimeout(() => {
        hoverTimer.current = null;
        showFor(btn);
      }, 500);
    };

    const onMouseOut = (e: MouseEvent) => {
      if (helpMode) return;
      const btn = findBtn(e.target);
      if (btn) {
        clearTimers();
        setPop(null);
      }
    };

    const onFocusIn = (e: FocusEvent) => {
      if (document.querySelector(".sos-alarm")) return;
      const btn = findBtn(e.target);
      if (!btn) return;
      if (btn.matches(":focus-visible")) showFor(btn);
    };

    const onFocusOut = () => {
      if (!helpMode) setPop(null);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse") return;
      const btn = findBtn(e.target);
      clearTimers();
      if (!btn) return;
      pressTimer.current = window.setTimeout(() => {
        pressTimer.current = null;
        if (showFor(btn)) suppressNextClick.current = true;
      }, 520);
    };

    const onPointerEnd = () => {
      if (pressTimer.current) { window.clearTimeout(pressTimer.current); pressTimer.current = null; }
    };

    const onClickCapture = (e: MouseEvent) => {
      if (suppressNextClick.current) {
        suppressNextClick.current = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (!helpMode) {
        if (!(e.target instanceof Element) || !e.target.closest(".help-popover")) setPop(null);
        return;
      }
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest("[data-testid='help-mode-btn'], .help-mode-banner, .help-popover")) return;
      // Le tableau est lui-même une aide. Il reste consultable dans ce mode.
      if (el?.closest(".rule-guide button")) return;
      const btn = findBtn(e.target);
      if (btn) {
        e.preventDefault();
        e.stopPropagation();
        showFor(btn);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPop(null);
        if (helpMode) onExitHelpMode();
      }
    };

    const onScroll = () => {
      if (helpMode) return;
      clearTimers();
      setPop(null);
    };

    document.addEventListener("mouseover", onMouseOver);
    document.addEventListener("mouseout", onMouseOut);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerEnd, true);
    document.addEventListener("pointercancel", onPointerEnd, true);
    document.addEventListener("pointermove", onPointerEnd, true);
    document.addEventListener("click", onClickCapture, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      clearTimers();
      document.removeEventListener("mouseover", onMouseOver);
      document.removeEventListener("mouseout", onMouseOut);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerEnd, true);
      document.removeEventListener("pointercancel", onPointerEnd, true);
      document.removeEventListener("pointermove", onPointerEnd, true);
      document.removeEventListener("click", onClickCapture, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [helpMode, onExitHelpMode, showFor]);

  return (
    <>
      {helpMode && (
        <div className="help-mode-banner" role="status" data-testid="help-mode-banner">
          <HelpCircle {...ic} size={18} />
          <span>{t("buttonHelp.modeActive")}</span>
          <button type="button" className="ghost" onClick={() => { setPop(null); onExitHelpMode(); }}>
            <X {...ic} size={16} />{t("buttonHelp.exitMode")}
          </button>
        </div>
      )}
      {pop && (
        <div className={`help-popover${pop.above ? " above" : " below"}`} role="tooltip"
          data-testid="button-help-popover"
          style={{ left: pop.x, top: pop.y }}>
          <div className="help-popover-head">
            <strong>{pop.title}</strong>
            <button type="button" className="icon-btn sm" aria-label={t("buttonHelp.close")}
              onClick={() => setPop(null)}><X {...ic} size={14} /></button>
          </div>
          <p>{pop.body}</p>
        </div>
      )}
    </>
  );
}
