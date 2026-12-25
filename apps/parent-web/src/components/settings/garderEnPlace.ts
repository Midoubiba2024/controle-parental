/* =============================================================================
   LOT 32 — ce que le parent vient de toucher ne glisse pas sous son doigt :
     - ouvrir une partie de Réglages referme celle du dessus, qui était longue ;
     - changer d'identité visuelle change la police et les espacements de TOUTE la page,
       deux fois : au changement, puis quand la nouvelle police arrive du réseau.

   On retient sa hauteur à l'écran avant le changement, et on compense tout écart par
   un défilement, image par image, jusqu'à ce que la police soit là (`police` : seulement
   s'il y en a une à attendre). Les navigateurs qui savent ancrer le défilement (pas Safari)
   corrigeraient eux aussi, mais d'après un autre élément : leur ancrage est coupé pendant
   ce temps.
   ============================================================================= */

/** Au-delà (réseau très lent), on n'essaie plus : la police peut arriver plus tard. */
const DUREE_MAX_MS = 10_000;
/** Dès que le parent fait défiler ou touche la page, c'est lui qui décide. */
const GESTES = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

let arreter: (() => void) | null = null;
const image = () => new Promise<void>((r) => { requestAnimationFrame(() => r()); });

export function garderEnPlace(el: HTMLElement, changer: () => void, police?: () => Promise<unknown>): void {
  arreter?.();
  const racine = document.documentElement;
  const hauteur = el.getBoundingClientRect().top;
  const ancrage = racine.style.getPropertyValue("overflow-anchor");
  racine.style.setProperty("overflow-anchor", "none");

  let actif = true;
  const fin = () => {
    if (!actif) return;
    actif = false;
    if (arreter === fin) arreter = null;
    clearTimeout(limite);
    GESTES.forEach((g) => window.removeEventListener(g, fin, true));
    if (ancrage) racine.style.setProperty("overflow-anchor", ancrage); else racine.style.removeProperty("overflow-anchor");
  };
  const recaler = () => {
    const ecart = el.getBoundingClientRect().top - hauteur;
    if (Math.abs(ecart) >= 0.5) window.scrollBy({ top: ecart, behavior: "instant" });
  };
  arreter = fin;
  const limite = setTimeout(fin, DUREE_MAX_MS);
  GESTES.forEach((g) => window.addEventListener(g, fin, { capture: true, passive: true }));

  changer();
  recaler();
  void (async () => {
    while (actif) {
      await image();
      if (!el.isConnected) fin();   // page quittée ou remontée
      if (actif) recaler();
    }
  })();
  void (async () => {
    if (police) {
      await police();
      // La police n'est demandée qu'au rendu SUIVANT l'arrivée de sa feuille de style.
      await image(); await image();
      await document.fonts.ready;
    }
    await image(); await image();
    fin();
  })();
}
