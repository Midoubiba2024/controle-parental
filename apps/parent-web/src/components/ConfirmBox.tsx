import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from "react";

/**
 * LOT 15 — Confirmation en ligne (accessibilité) : la question reçoit le focus
 * à l'ouverture (un lecteur d'écran l'annonce aussitôt) et nomme le groupe.
 * Le bouton qui l'ouvre doit rester affiché (aria-expanded) et reprendre le
 * focus à l'annulation (useReturnFocus).
 */
export function ConfirmBox({ question, children, actions, focusFirstAction, className = "", style }: {
  question: ReactNode;
  /** Champs éventuels (motif, saisie de confirmation…), entre la question et les boutons. */
  children?: ReactNode;
  actions: ReactNode;
  /** Pour une décision sensible, placer Annuler en premier et lui donner le focus. */
  focusFirstAction?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const id = useId();
  const ref = useRef<HTMLParagraphElement>(null);
  const buttons = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const first = focusFirstAction && buttons.current?.querySelector("button");
    (first || ref.current)?.focus();
  }, [focusFirstAction]);
  return (
    <div className={`confirm-box stack ${className}`.trim()} style={{ gap: 10, ...style }} role="group" aria-labelledby={id}>
      <p id={id} ref={ref} tabIndex={-1} style={{ margin: 0, unicodeBidi: "isolate" }}>{question}</p>
      {children}
      <div ref={buttons} className="row" style={{ gap: 8 }}>{actions}</div>
    </div>
  );
}
