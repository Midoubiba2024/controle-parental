import {
  forwardRef, useEffect, useId, useRef, useState,
  type InputHTMLAttributes, type KeyboardEvent, type MouseEvent, type MutableRefObject, type ReactNode, type Ref, type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Smile } from "lucide-react";
import { useI18n } from "../i18n";
import { fitTyped, insertAt, rowNeighbour, type Edited } from "../lib/emoji";
import { EMOJI_GROUPS } from "../lib/emojiData";
import { ic } from "./icons";

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "maxLength" | "type" | "style" | "className" | "children">;

const FIRST_EMOJI = EMOJI_GROUPS[0].emojis[0];
const MOVES = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

/** Pose le champ dans la référence de la page et dans celle de ce composant. */
function share<T>(...refs: (Ref<T> | undefined)[]) {
  return (el: T | null) => {
    for (const ref of refs) {
      if (typeof ref === "function") ref(el);
      else if (ref) (ref as MutableRefObject<T | null>).current = el;
    }
  };
}

/**
 * Écrit dans le champ COMME UNE FRAPPE : la page reçoit son `onChange`, et la garde de saisie
 * (lib/inputGuard.ts) sait qu'un texte est en cours. Le curseur reste juste après l'ajout.
 */
function writeAsTyped(el: HTMLInputElement, { text, caret }: Edited): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.setSelectionRange(caret, caret);
}

/**
 * Champ d'un message du parent à son enfant, avec son bouton « Ajouter un émoji ».
 *
 * - Le panneau s'ouvre SOUS le champ, dans la page : il ne recouvre rien et ne sort jamais de
 *   l'écran. Aucune image, aucune police, aucune requête : les émojis sont ceux de l'appareil.
 *   Dans une ligne de plusieurs champs, `panelIn` le place sous la ligne : rien n'y bouge.
 * - À la souris, un appui ajoute l'émoji à la place du curseur et rend le focus au champ :
 *   on continue d'écrire. Au doigt, le clavier du téléphone ne s'ouvre pas tout seul. Le
 *   panneau reste ouvert pour en ajouter d'autres ; il se referme avec « Fermer les émojis »,
 *   le bouton, Échap, ou dès qu'on agit ailleurs dans la page.
 * - Au clavier : flèches (Page précédente / suivante : groupe d'à côté ; Début / Fin),
 *   Entrée ou Espace pour ajouter, Échap pour refermer et revenir au champ.
 * - La limite `max` (unités UTF-16, cf. lib/emoji.ts) remplace `maxLength`, qui coupe un
 *   émoji en deux : ce qui dépasse est retiré par signes entiers, et un émoji qui n'entre
 *   plus n'est pas ajouté du tout.
 */
export const EmojiField = forwardRef<HTMLInputElement, InputProps & {
  value: string;
  max: number;
  onText: (text: string) => void;
  /** Sur la même ligne, après le bouton des émojis (« Envoyer ») : le panneau s'ouvre dessous, sur toute la largeur. */
  children?: ReactNode;
  /** Bloc vide, déjà dans la page, où le panneau s'ouvre (sinon : juste sous le champ). */
  panelIn?: RefObject<HTMLElement | null>;
}>(function EmojiField({ value, max, onText, children, panelIn, onFocus, ...input }, ref) {
  const { t } = useI18n();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  /** Le parent a déjà mis le curseur dans le champ : sinon l'émoji va à la fin du texte. */
  const placed = useRef(false);
  /** Dernier appui dans le bloc : « mouse », « touch » ou « pen ». */
  const pointer = useRef("mouse");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<string>(FIRST_EMOJI);
  const [status, setStatus] = useState("");

  /** D'où vient ce clic : du clavier (Entrée, Espace), de la souris ou du doigt. */
  const handOf = (e: MouseEvent) => (e.detail === 0 ? "keyboard" : pointer.current === "mouse" ? "mouse" : "touch");
  const activeButton = () => panel.current?.querySelector<HTMLElement>('button.emoji[tabindex="0"]') ?? null;

  function shut() {
    setOpen(false);
    setStatus("");
  }

  /** Rend le focus au champ ; un champ jamais touché reçoit le curseur à la FIN de son texte. */
  function focusField() {
    const el = field.current;
    if (!el) return;
    const known = placed.current;
    el.focus();
    if (!known) el.setSelectionRange(el.value.length, el.value.length);
  }

  // Un geste ailleurs dans la page referme le panneau, APRÈS ce geste : ce qui se trouve sous
  // le doigt ne bouge pas entre l'appui et le relâchement.
  useEffect(() => {
    if (!open) return;
    let pressing = false;
    const outside = (e: Event) => e.target instanceof Node && !root.current?.contains(e.target) && !panel.current?.contains(e.target);
    const down = () => { pressing = true; };
    const up = () => { pressing = false; };
    const click = (e: Event) => { pressing = false; if (outside(e)) shut(); };
    const focus = (e: Event) => { if (!pressing && outside(e)) shut(); };   // sortie par Tab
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

  // Le panneau vient d'apparaître : il est amené à l'écran.
  useEffect(() => { if (open) panel.current?.scrollIntoView({ block: "nearest" }); }, [open]);
  /** Ouvert au clavier : l'émoji courant prend le focus dès que le panneau est affiché. */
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
    // Souris : le champ garde (ou prend) le focus, on peut écrire tout de suite.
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

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();   // ce qui entoure le champ ne se ferme pas avec le panneau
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
      // Au milieu d'un groupe : retour à son début ; à son début : début du groupe d'avant.
      const start = all.findIndex((el) => groupOf(el) === groupOf(from));
      to = start < i ? start : all.findIndex((el) => groupOf(el) === groupOf(all[Math.max(0, start - 1)]));
    } else to = rowNeighbour(all.map((el) => el.getBoundingClientRect()), i, e.key === "ArrowDown" ? 1 : -1);
    const next = all[to];
    if (!next) return;
    setActive(next.dataset.emoji ?? FIRST_EMOJI);
    next.focus();
  }

  const shown = open && (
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
        {/* Toujours présent : ce qui s'y écrit est annoncé par les lecteurs d'écran. */}
        <p className="emoji-status" role="status">{status}</p>
        <button type="button" className="link" onClick={(e) => { shut(); if (handOf(e) !== "touch") focusField(); }}>
          {t("emoji.close")}
        </button>
      </div>
    </div>
  );

  return (
    <div className="emoji-field" ref={root} onKeyDown={onKeyDown}
      onPointerDownCapture={(e) => { pointer.current = e.pointerType; }}>
      <input {...input} ref={share(field, ref)} value={value}
        onFocus={(e) => { placed.current = true; onFocus?.(e); }}
        onChange={(e) => {
          const el = e.currentTarget;
          const fitted = fitTyped(el.value, el.selectionStart ?? el.value.length, max);
          if (fitted.text !== el.value) {
            el.value = fitted.text;
            el.setSelectionRange(fitted.caret, fitted.caret);
          }
          onText(fitted.text);
        }} />
      <button type="button" className="icon-btn emoji-toggle" aria-label={t("emoji.open")} title={t("emoji.open")}
        aria-expanded={open} aria-controls={open ? id : undefined} disabled={input.disabled} onClick={toggle}>
        <Smile {...ic} />
      </button>
      {children}
      {panelIn?.current && shown ? createPortal(shown, panelIn.current) : shown}
    </div>
  );
});
