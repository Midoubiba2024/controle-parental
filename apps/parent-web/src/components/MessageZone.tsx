import { Children, useEffect, useRef, type ReactNode } from "react";
import { CircleCheck, Info, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { useI18n } from "../i18n";
import type { FlashTone } from "../lib/flash";
import { ic } from "./icons";

/** Durée d'affichage d'une réussite (la même que « Console mise à jour »). */
const SUCCESS_VISIBLE_MS = 8_000;
const TICK_MS = 1_000;

const TONE_ICON: Record<FlashTone, LucideIcon> = { ok: CircleCheck, info: Info, error: TriangleAlert };

/**
 * LOT 31 — Zone des messages de la console : collée sous le bandeau du haut (et sous l'alerte
 * SOS quand il y en a une), elle suit l'écran sans prendre AUCUNE place dans la page. Un message
 * qui arrive ou s'en va ne déplace donc rien sous le doigt, et il se voit même si le parent est
 * plus bas dans la page.
 * Toujours montée, même vide : un lecteur d'écran n'annonce que ce qui arrive dans une région
 * qu'il connaît déjà. Le repère des essais (`dashboard-flash`), lui, n'est là qu'avec un message.
 */
export function MessageZone({ children }: { children: ReactNode }) {
  const empty = Children.toArray(children).length === 0;
  return (
    <div className="message-zone">
      <div className="message-stack" role="status" aria-atomic="false"
        data-testid={empty ? undefined : "dashboard-flash"}>{children}</div>
    </div>
  );
}

/**
 * Un message de la zone. Une réussite s'efface seule au bout de 8 s ; `info` (une attente, une
 * action qui reste à faire) et `error` restent jusqu'à « Fermer » ou jusqu'à la suite.
 * Un message nouveau doit avoir une `key` nouvelle : il est annoncé, et compte ses 8 s.
 */
export function ZoneMessage({ tone, text, onClose }: { tone: FlashTone; text: string; onClose: () => void }) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (tone !== "ok") return;
    let left = SUCCESS_VISIBLE_MS;
    // Au doigt, un simple appui laisse l'élément « survolé » : ne compte qu'une vraie souris.
    const held = window.matchMedia("(hover: hover)").matches ? ":hover, :focus-within" : ":focus-within";
    const id = window.setInterval(() => {
      // Le décompte attend le parent : console en arrière-plan, message survolé ou au clavier.
      if (document.visibilityState !== "visible" || box.current?.matches(held)) return;
      left -= TICK_MS;
      if (left <= 0) close.current();
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [tone]);

  const Icon = TONE_ICON[tone];
  return (
    <div className={`zone-message ${tone}`} ref={box}>
      <Icon {...ic} />
      <p>{text}</p>
      <button type="button" className="icon-btn" aria-label={t("dashboard.flashClose")} title={t("dashboard.flashClose")}
        onClick={onClose}>
        <X {...ic} size={18} />
      </button>
    </div>
  );
}
