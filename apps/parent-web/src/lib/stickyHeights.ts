import { useLayoutEffect } from "react";

/* =============================================================================
   LOT 31 — Place prise par ce qui reste FIXE en haut de la console, mesurée et
   publiée sur <html> en trois variables CSS :
     --h-bandeau  : hauteur du bandeau des boutons (.topbar) ; 0 quand il défile avec la page
                    (écran minuscule pendant un SOS : voir .sos-alarm dans styles.css) ;
     --h-alerte   : place de l'alerte SOS sous ce bandeau, marge comprise ; 0 sans SOS ;
     --h-messages : place des messages sous l'alerte, marge comprise ; 0 sans message.
   Leur somme est donc le bas de tout ce qui est fixe. La feuille de styles s'en sert
   pour poser l'alerte SOS juste sous le bandeau, la zone des messages juste sous
   l'alerte, et pour qu'un champ ou une ancre atteints n'arrivent jamais cachés
   dessous (scroll-padding-top).
   Mesurées et jamais écrites en dur : elles changent avec la largeur, l'encoche du
   téléphone, le nombre de SOS et la longueur des textes.
   ============================================================================= */

/** `topbar` : le bandeau, premier enfant de <main> ; null tant que la console n'est pas affichée. */
export function useStickyHeights(topbar: HTMLElement | null) {
  useLayoutEffect(() => {
    const main = topbar?.parentElement;
    if (!topbar || !main) return;
    const root = document.documentElement;
    const messages = main.querySelector<HTMLElement>(":scope > .message-zone > .message-stack");
    let alarm: HTMLElement | null = null;

    const publish = (name: string, px: number) => {
      const value = `${Math.max(0, Math.ceil(px))}px`;
      if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
    };
    // Bas d'un bloc une fois COLLÉ : sa position collante (lue dans la feuille de styles, jamais
    // recopiée ici) plus la hauteur de ce qu'il montre.
    const stuckBottom = (sticky: Element, shown = sticky) =>
      Math.ceil(parseFloat(getComputedStyle(sticky).top) + shown.getBoundingClientRect().height);
    const measure = () => {
      const bar = getComputedStyle(topbar).position === "sticky" ? stuckBottom(topbar) : 0;
      publish("--h-bandeau", bar);
      const alarmEnd = alarm ? stuckBottom(alarm) : bar;
      publish("--h-alerte", alarmEnd - bar);
      // La zone des messages est de hauteur nulle : c'est la pile, dedans, qui a une taille.
      publish("--h-messages", messages?.childElementCount ? stuckBottom(messages.parentElement!, messages) - alarmEnd : 0);
    };

    // Bandeau, alerte et messages changent de taille : largeur de l'écran, textes, SOS de plus.
    const sizes = new ResizeObserver(measure);
    sizes.observe(topbar, { box: "border-box" });
    if (messages) sizes.observe(messages, { box: "border-box" });
    // La hauteur de l'écran décide aussi si le bandeau reste fixe, sans changer sa taille à lui.
    window.addEventListener("resize", measure);
    // L'alerte n'existe que pendant un SOS : SosAlarm l'ajoute et la retire dans <main>.
    const find = () => {
      const found = main.querySelector<HTMLElement>(":scope > .sos-alarm");
      if (found === alarm) return;
      if (alarm) sizes.unobserve(alarm);
      alarm = found;
      if (alarm) sizes.observe(alarm, { box: "border-box" });
      measure();
    };
    const children = new MutationObserver(find);
    children.observe(main, { childList: true });
    measure();
    find();

    return () => {
      sizes.disconnect();
      children.disconnect();
      window.removeEventListener("resize", measure);
      ["--h-bandeau", "--h-alerte", "--h-messages"].forEach((name) => root.style.removeProperty(name));
    };
  }, [topbar]);
}
