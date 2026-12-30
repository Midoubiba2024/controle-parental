import {
  forwardRef, useEffect, useId, useLayoutEffect, useRef, useState,
  type KeyboardEvent, type MouseEvent, type MutableRefObject, type ReactNode, type Ref,
  type TextareaHTMLAttributes,
} from "react";
import { Smile } from "lucide-react";
import { useI18n } from "../../i18n";
import { fitTyped, insertAt, rowNeighbour, type Edited } from "../../lib/emoji";
import { EMOJI_GROUPS } from "../../lib/emojiData";
import { ic } from "../icons";

type AreaProps = Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "value" | "onChange" | "maxLength" | "style" | "className" | "children" | "rows" | "onKeyDown"
>;

const FIRST_EMOJI = EMOJI_GROUPS[0].emojis[0];
const MOVES = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

function share<T>(...refs: (Ref<T> | undefined)[]) {
  return (el: T | null) => {
    for (const ref of refs) {
      if (typeof ref === "function") ref(el);
      else if (ref) (ref as MutableRefObject<T | null>).current = el;
    }
  };
}

/** Écrit dans le textarea comme une frappe : le garde-brouillon (cp.drafts) suit. */
function writeAsTyped(el: HTMLTextAreaElement, { text, caret }: Edited): void {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.setSelectionRange(caret, caret);
}

/**
 * P21 — Zone d'écriture confortable de la messagerie :
 * - Entrée envoie, Maj+Entrée va à la ligne (hauteur ajustée jusqu'à ~5 lignes) ;
 * - sélecteur d'émojis complet (clavier, souris, doigt, RTL, limite UTF-16 sans couper un émoji) ;
 * - aucune requête extérieure (émojis natifs de l'appareil).
 */
export const ChatComposerField = forwardRef<HTMLTextAreaElement, AreaProps & {
  value: string;
  max: number;
  onText: (text: string) => void;
  onSubmitKey: () => void;
  children?: ReactNode;
}>(function ChatComposerField({ value, max, onText, onSubmitKey, children, onFocus, ...area }, ref) {
  const { t } = useI18n();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const placed = useRef(false);
  const pointer = useRef("mouse");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<string>(FIRST_EMOJI);
  const [status, setStatus] = useState("");

  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(132, Math.max(44, el.scrollHeight))}px`;
  }, [value]);

  const handOf = (e: MouseEvent) => (e.detail === 0 ? "keyboard" : pointer.current === "mouse" ? "mouse" : "touch");
  const activeButton = () => panel.current?.querySelector<HTMLElement>('button.emoji[tabindex="0"]') ?? null;

  function shut() {
    setOpen(false);
    setStatus("");
  }

  function focusField() {
    const el = field.current;
    if (!el) return;
    const known = placed.current;
    el.focus();
    if (!known) el.setSelectionRange(el.value.length, el.value.length);
  }

  useEffect(() => {
    if (!open) return;
    let pressing = false;
    const outside = (e: Event) => e.target instanceof Node && !root.current?.contains(e.target) && !panel.current?.contains(e.target);
    const down = () => { pressing = true; };
    const up = () => { pressing = false; };
    const click = (e: Event) => { pressing = false; if (outside(e)) shut(); };
    const focus = (e: Event) => { if (!pressing && outside(e)) shut(); };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
    document.addEventListener("click", click);
    document.addEventListener("focusin", focus);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
      document.removeEventListener("click", click);
      document.removeEventListener("focusin", focus);
    };
  }, [open]);

  useEffect(() => { if (open) panel.current?.scrollIntoView({ block: "nearest" }); }, [open]);
  const focusGrid = useRef(false);
  useEffect(() => {
    if (!open || !focusGrid.current) return;
    focusGrid.current = false;
    activeButton()?.focus({ preventScroll: true });
  }, [open]);

  function toggle(e: MouseEvent) {
    const hand = handOf(e);
    if (open) shut();
    else { focusGrid.current = hand === "keyboard"; setOpen(true); }
    if (hand === "mouse" || (open && hand === "keyboard")) focusField();
  }

  function add(emoji: string, e: MouseEvent) {
    const el = field.current;
    if (!el || el.disabled || el.readOnly) return;
    setActive(emoji);
    const end = el.value.length;
    const edited = insertAt(el.value, placed.current ? el.selectionStart ?? end : end, placed.current ? el.selectionEnd ?? end : end, emoji, max);
    if (!edited) { setStatus(t("emoji.full")); return; }
    writeAsTyped(el, edited);
    placed.current = true;
    setStatus(t("emoji.added", { emoji }));
    if (handOf(e) === "mouse") el.focus();
  }

  function onTextareaKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      onSubmitKey();
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      shut();
      focusField();
      return;
    }
    const from = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>("button.emoji") : null;
    if (!from || !panel.current || !MOVES.has(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const all = [...panel.current.querySelectorAll<HTMLElement>("button.emoji")];
    const i = all.indexOf(from);
    const rtl = getComputedStyle(panel.current).direction === "rtl";
    const groupOf = (el: HTMLElement) => el.closest(".emoji-group");
    let to: number;
    if (e.key === "ArrowRight") to = i + (rtl ? -1 : 1);
    else if (e.key === "ArrowLeft") to = i + (rtl ? 1 : -1);
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = all.length - 1;
    else if (e.key === "PageDown") to = all.findIndex((el, n) => n > i && groupOf(el) !== groupOf(from));
    else if (e.key === "PageUp") {
      const start = all.findIndex((el) => groupOf(el) === groupOf(from));
      to = start < i ? start : all.findIndex((el) => groupOf(el) === groupOf(all[Math.max(0, start - 1)]));
    } else to = rowNeighbour(all.map((el) => el.getBoundingClientRect()), i, e.key === "ArrowDown" ? 1 : -1);
    const next = all[to];
    if (!next) return;
    setActive(next.dataset.emoji ?? FIRST_EMOJI);
    next.focus();
  }

  return (
    <div className="emoji-field chat-composer-field" ref={root} onKeyDown={onKeyDown}
      onPointerDownCapture={(e) => { pointer.current = e.pointerType; }}>
      <textarea {...area} ref={share(field, ref)} rows={1} className="chat-textarea"
        value={value}
        onFocus={(e) => { placed.current = true; onFocus?.(e); }}
        onKeyDown={onTextareaKeyDown}
        onChange={(e) => {
          const el = e.currentTarget;
          const fitted = fitTyped(el.value, el.selectionStart ?? el.value.length, max);
          if (fitted.text !== el.value) {
            el.value = fitted.text;
            el.setSelectionRange(fitted.caret, fitted.caret);
          }
          onText(fitted.text);
        }} />
      <button type="button" className="icon-btn emoji-toggle" data-help="emoji" aria-label={t("emoji.open")} title={t("emoji.open")}
        aria-expanded={open} aria-controls={open ? id : undefined} disabled={area.disabled} onClick={toggle}>
        <Smile {...ic} />
      </button>
      {children}

      {open && (
        <div className="emoji-panel" id={id} ref={panel} role="group" aria-label={t("emoji.panel")} aria-describedby={`${id}-keys`}>
          <p id={`${id}-keys`} className="visually-hidden">{t("emoji.keys")}</p>
          <div className="emoji-scroll">
            {EMOJI_GROUPS.map((g) => (
              <div key={g.id} className="emoji-group" role="group" aria-labelledby={`${id}-${g.id}`}>
                <p className="emoji-title" id={`${id}-${g.id}`}>{t(`emoji.groups.${g.id}`)}</p>
                <div className="emoji-grid">
                  {g.emojis.map((emoji) => (
                    <button key={emoji} type="button" className="emoji" data-emoji={emoji}
                      tabIndex={emoji === active ? 0 : -1} onClick={(e) => add(emoji, e)}>{emoji}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="emoji-foot">
            <p className="emoji-status" role="status">{status}</p>
            <button type="button" className="link" onClick={(e) => { shut(); if (handOf(e) !== "touch") focusField(); }}>
              {t("emoji.close")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
