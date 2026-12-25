import { useLayoutEffect } from "react";

/* =============================================================================
   LOT 31 — Place prise par ce qui reste FIXE en haut de la console, mesurée et
   publiée sur <html> en deux variables CSS :
     --h-bandeau : hauteur du bandeau des boutons (.topbar) ;
     --h-alerte  : place de l'alerte SOS sous ce bandeau, marge comprise ; 0 sans SOS.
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
    let alarm: HTMLElement | null = null;

    const publish = (name: string, px: number) => {
      const value = `${Math.max(0, Math.ceil(px))}px`;
      if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
    };
    const measure = () => {
      const bar = topbar.getBoundingClientRect().height;
      publish("--h-bandeau", bar);
      // Bas de l'alerte une fois COLLÉE sous le bandeau : sa position collante (lue dans la
      // feuille de styles, jamais recopiée ici) plus sa hauteur.
      publish("--h-alerte", alarm
        ? parseFloat(getComputedStyle(alarm).top) + alarm.getBoundingClientRect().height - Math.ceil(bar) : 0);
    };

    // Le bandeau et l'alerte changent de taille : largeur de l'écran, textes, SOS de plus.
    const sizes = new ResizeObserver(measure);
    sizes.observe(topbar, { box: "border-box" });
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
      root.style.removeProperty("--h-bandeau");
      root.style.removeProperty("--h-alerte");
    };
  }, [topbar]);
}
