/* Répondre et réagir sur une bulle : le menu, la réaction au bord de la bulle et
   la citation. Aucune donnée n'est lue ici : la page décide et écrit. */
import { useEffect, useRef } from "react";
import { MoreHorizontal, Reply } from "lucide-react";
import { useI18n } from "../../i18n";
import { REACTION_EMOJIS, type MessageReaction } from "../../lib/messageReactions";
import { ic, icSm } from "../icons";

export function BubbleMenuButton({ open, menuId, label, onToggle }: {
  open: boolean; menuId: string; label: string; onToggle: () => void;
}) {
  return (
    <button type="button" className="icon-btn bubble-more" data-help="chat_actions" data-menu-for={menuId}
      aria-expanded={open} aria-controls={open ? menuId : undefined} aria-label={label} onClick={onToggle}>
      <MoreHorizontal {...ic} size={18} />
    </button>
  );
}

export function BubbleMenu({ id, mine, onReact, onReply, onClose }: {
  id: string;
  /** Sa propre réaction ; les émojis ne sont proposés que si « onReact » est là. */
  mine: string | null;
  onReact: ((emoji: string | null) => void) | null;
  onReply: (() => void) | null;
  /** « back » : rendre le focus au bouton qui a ouvert le menu. */
  onClose: (back: boolean) => void;
}) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    el.scrollIntoView({ block: "nearest" });
    const trigger = document.querySelector(`[data-menu-for="${CSS.escape(id)}"]`);
    const outside = (node: EventTarget | null) => node instanceof Node && !el.contains(node) && !trigger?.contains(node);
    const down = (e: Event) => { if (outside(e.target)) close.current(false); };
    const leave = (e: FocusEvent) => { if (outside(e.relatedTarget)) close.current(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close.current(true);
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    el.addEventListener("focusout", leave);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
      el.removeEventListener("focusout", leave);
    };
  }, [id]);

  return (
    <div className="bubble-menu" id={id} ref={box} role="group" aria-label={t("views.messages.actions.menu")}>
      {onReact && (
        <div className="bubble-menu-emojis" role="group" aria-label={t("views.messages.actions.react")}>
          {REACTION_EMOJIS.map((emoji) => (
            <button key={emoji} type="button" className="bubble-emoji" data-help="chat_react"
              aria-pressed={mine === emoji}
              aria-label={t(mine === emoji ? "views.messages.actions.removeReaction" : "views.messages.actions.reactWith", { emoji })}
              onClick={() => onReact(mine === emoji ? null : emoji)}>
              {emoji}
            </button>
          ))}
        </div>
      )}
      {onReply && (
        <button type="button" className="soft bubble-reply-btn" data-help="chat_reply" onClick={onReply}>
          <Reply {...icSm} size={16} className="flip-rtl" />
          <span>{t("views.messages.actions.reply")}</span>
        </button>
      )}
    </div>
  );
}

/** Réactions au bord de la bulle ; qui les a mises est dit aux lecteurs d'écran. */
export function BubbleReactions({ reactions, viewerId, childName, onRemove }: {
  reactions: readonly MessageReaction[];
  viewerId: string;
  childName: string;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  if (reactions.length === 0) return null;
  const name = (r: MessageReaction) => (r.author_kind === "child" ? childName
    : t(r.user_id === viewerId ? "views.messages.reactions.you" : "views.messages.reactions.otherParent"));
  return (
    <div className="bubble-reactions" data-testid="message-reactions">
      {REACTION_EMOJIS.map((emoji) => {
        const same = reactions.filter((r) => r.emoji === emoji);
        if (same.length === 0) return null;
        const who = same.map(name).join(", ");
        const pill = (
          <span className="reaction-pill" aria-hidden="true">
            {emoji}{same.length > 1 && <span className="reaction-count">{same.length}</span>}
          </span>
        );
        return same.some((r) => r.user_id === viewerId) ? (
          <button key={emoji} type="button" className="reaction-chip is-mine" data-help="chat_react"
            aria-label={t("views.messages.reactions.mine", { emoji, who })} onClick={onRemove}>
            {pill}
          </button>
        ) : (
          <span key={emoji} className="reaction-chip">
            {pill}
            <span className="visually-hidden">{t("views.messages.reactions.from", { emoji, who })}</span>
          </span>
        );
      })}
    </div>
  );
}

/** Message cité, dans la bulle : un appui y mène ; « null » = effacé depuis. */
export function BubbleQuote({ author, text, onJump }: {
  author: string | null; text: string | null; onJump: (() => void) | null;
}) {
  const { t } = useI18n();
  if (author === null || text === null) {
    return <span className="bubble-quote is-gone" data-testid="message-quote">{t("views.messages.reply.deleted")}</span>;
  }
  const inner = (
    <>
      <strong>{author}</strong>
      <span className="bubble-quote-text">{text}</span>
    </>
  );
  return onJump ? (
    <button type="button" className="bubble-quote" data-testid="message-quote" data-help="chat_quote"
      aria-label={t("views.messages.reply.goTo", { name: author, text })} onClick={onJump}>
      {inner}
    </button>
  ) : (
    <span className="bubble-quote" data-testid="message-quote">{inner}</span>
  );
}
