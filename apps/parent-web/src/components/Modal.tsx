import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, X } from "lucide-react";
import { useI18n } from "../i18n";
import { useFocusOnMount, useFocusTrap } from "../lib/focus";
import { ic, icSm } from "./icons";

/* =============================================================================
   LOT 33 — La fenêtre de la console : un titre, « Fermer », un contenu qui défile
   avec une barre visible dès l'ouverture. Un seul composant pour toutes les vues,
   à afficher seulement quand elle est ouverte :

     const opener = useReturnFocus<HTMLButtonElement>(open, { preventScroll: true });
     <button ref={opener} aria-haspopup="dialog" onClick={() => setOpen(true)}>…</button>
     {open && <Modal title={…} opener={opener} onClose={() => setOpen(false)}>…</Modal>}

   Échap, « Fermer » et un appui sur le voile la ferment. La page derrière est
   figée, puis rendue à la même place, le focus sur l'élément qui a ouvert.

   L'ALERTE SOS PASSE AVANT LA FENÊTRE (components/SosAlarm.tsx) : un geste fait 2 s
   après l'apparition de l'alerte dit à l'enfant « Tes parents ont vu ton SOS » ;
   une alerte cachée enverrait un faux « vu ». Qu'elle soit déjà là ou qu'elle
   arrive fenêtre ouverte :
     - l'alerte reste au-dessus (plan 5 ; voile et fenêtre : plan 4), entière, collée
       en haut de l'écran, et la fenêtre se cale dessous ;
     - ses boutons font partie du tour de Tab, et « Voir le SOS » ferme la fenêtre ;
     - la fenêtre n'est plus annoncée comme modale : aria-modal cacherait l'alerte
       aux lecteurs d'écran. Pour la même raison, ni <dialog>.showModal(), ni `inert`
       ou `aria-hidden` sur la page ;
     - sans assez de place dessous (plusieurs SOS, petit écran), la fenêtre se ferme.
   ============================================================================= */

const SOS_ALARM = ".sos-alarm";
/** « Voir le SOS ». Les autres boutons de l'alerte (le son) laissent la fenêtre ouverte. */
const SOS_OPEN = ".sos-alarm-actions button:not(.icon-btn)";
/** Espace entre l'alerte et la fenêtre, puis entre la fenêtre et le bas de l'écran (px). */
const GAP = 8;
/** Moins de texte que ça sous l'alerte (deux lignes) : la fenêtre ne sert plus à rien (px). */
const MIN_TEXT = 48;

/** Haut de l'élément à l'écran, sans son décalage : un bouton enfoncé descend de 1 px (styles.css), et il
    l'est encore quand la fenêtre s'ouvre. */
const topOf = (el: Element) => el.getBoundingClientRect().top - new DOMMatrixReadOnly(getComputedStyle(el).transform).m42;

export function Modal({ title, opener, onClose, tone, children }: {
  title: string;
  /** Élément qui a ouvert la fenêtre : la page est rendue avec lui à la même place. */
  opener: RefObject<HTMLElement>;
  onClose: () => void;
  /** Couleur de fond, celle de la carte qui a ouvert la fenêtre. */
  tone?: "sage";
  children: ReactNode;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const layer = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const scroll = useFocusOnMount<HTMLDivElement>();
  const pressed = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;
  const [alarm, setAlarm] = useState(() => document.querySelector(SOS_ALARM) !== null);
  const [more, setMore] = useState(false);

  useFocusTrap(() => [document.querySelector<HTMLElement>(SOS_ALARM), layer.current]
    .filter((z): z is HTMLElement => z !== null), scroll);

  const measure = () => {
    const el = scroll.current;
    if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 1);
  };

  // Avant l'affichage (useLayoutEffect) : ni saut de page, ni image où l'alerte serait cachée.
  useLayoutEffect(() => {
    const { body, documentElement: root } = document;
    const startTop = opener.current ? topOf(opener.current) : 0;

    // Page figée. Les barres de défilement du navigateur disparaissent : leur place est gardée, et la
    // page est remise où elle était (plus large un instant, elle a pu raccourcir et remonter).
    const { overflow, padding } = body.style;
    const { scrollX, scrollY } = window;
    const before = root.getBoundingClientRect();
    const height = root.clientHeight;
    body.style.overflow = "hidden";
    const after = root.getBoundingClientRect();
    body.style.padding = [0, after.right - before.right, root.clientHeight - height, before.left - after.left]
      .map((side) => `${Math.max(0, side)}px`).join(" ");
    window.scrollTo({ left: scrollX, top: scrollY, behavior: "instant" });

    let watched: HTMLElement | null = null;
    const alarmSize = new ResizeObserver(() => place());
    const place = () => {
      const box = layer.current;
      if (!box) return;
      const sos = document.querySelector<HTMLElement>(SOS_ALARM);
      if (sos !== watched) {
        alarmSize.disconnect();
        if (sos) alarmSize.observe(sos);
        watched = sos;
        setAlarm(sos !== null);
      }
      // L'alerte est collante : la page avance jusqu'à ce qu'elle soit collée en haut, donc entière.
      if (sos) {
        const gap = sos.getBoundingClientRect().top - (parseFloat(getComputedStyle(sos).top) || 0);
        if (gap > 0) window.scrollBy({ top: gap, behavior: "instant" });
      }
      const area = box.getBoundingClientRect();
      const under = sos ? sos.getBoundingClientRect().bottom + GAP - area.top : 0;
      // Partie visible quand le clavier du téléphone est affiché ; sans objet pendant un zoom à deux doigts.
      const vv = window.visualViewport;
      const keyboard = vv && vv.scale < 1.01 ? vv : null;
      const top = keyboard ? keyboard.offsetTop - area.top : 0;
      const bottom = keyboard ? area.bottom - keyboard.offsetTop - keyboard.height : 0;
      box.style.setProperty("--modal-top", `${Math.max(0, under, top)}px`);
      box.style.setProperty("--modal-bottom", `${Math.max(0, bottom)}px`);
      measure();
      if (sos && area.height - under - GAP - (head.current?.offsetHeight ?? 0) < MIN_TEXT) close.current();
      // Focus perdu (son bouton a disparu avec l'alerte) : il revient dans la fenêtre.
      if (document.activeElement === body) scroll.current?.focus({ preventScroll: true });
    };
    place();

    const pageChanges = new MutationObserver(place);
    pageChanges.observe(body, { childList: true, subtree: true });
    const contentSize = new ResizeObserver(measure);
    if (content.current) contentSize.observe(content.current);
    const views = [window, window.visualViewport].filter((v): v is Window & typeof globalThis | VisualViewport => v != null);
    views.forEach((v) => { v.addEventListener("resize", place); v.addEventListener("scroll", place); });

    return () => {
      alarmSize.disconnect();
      pageChanges.disconnect();
      contentSize.disconnect();
      views.forEach((v) => { v.removeEventListener("resize", place); v.removeEventListener("scroll", place); });
      Object.assign(body.style, { overflow, padding });
      const from = opener.current;
      if (!from) return;      // la vue a changé (« Voir le SOS », lien) : rien à remettre en place
      window.scrollBy({ top: topOf(from) - startTop, behavior: "instant" });
      const sos = document.querySelector(SOS_ALARM);
      const hidden = sos ? sos.getBoundingClientRect().bottom + GAP - from.getBoundingClientRect().top : 0;
      if (hidden > 0) window.scrollBy({ top: -hidden, behavior: "instant" });
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    // Après le gestionnaire de l'alerte (React écoute plus bas, sur #root).
    const onClick = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest(SOS_OPEN)) close.current();
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("click", onClick);
    };
  }, []);

  return createPortal(
    // L'appui doit commencer ET finir sur le voile : sélectionner du texte trop loin ne ferme rien.
    <div ref={layer} className="modal-layer"
      onPointerDown={(e) => { pressed.current = e.target === e.currentTarget; }}
      onPointerUp={(e) => { if (e.target !== e.currentTarget) pressed.current = false; }}
      onClick={(e) => { if (pressed.current && e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${tone ?? ""}`} role="dialog" aria-modal={alarm ? undefined : true}
        aria-labelledby={titleId} tabIndex={-1}>
        <div ref={head} className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="ghost modal-close" onClick={onClose}>
            <X {...icSm} size={18} /><span>{t("ui.modal.close")}</span>
          </button>
        </div>
        <div ref={scroll} className="modal-scroll" role="region" aria-labelledby={titleId} tabIndex={0} onScroll={measure}>
          <div ref={content}>{children}</div>
        </div>
        {more && <span className="modal-more" aria-hidden="true"><ChevronDown {...ic} /></span>}
      </div>
    </div>,
    document.body,
  );
}
