/* =============================================================================
   LOT 32 (contrat C11) — Réglages est faite de grandes parties FERMÉES par défaut.
   Un parcours qui y lit ou y touche quelque chose les ouvre d'abord :

       import { ouvrirReglages } from "./lib/reglages.mjs";
       await ouvrirReglages(page);     // à l'arrivée, et après chaque page.reload()

   Attend la page, ouvre les parties encore fermées, et rend la main quand toutes sont
   ouvertes. Ne touche JAMAIS aux aides repliables de l'intérieur (free-help, cmb-help,
   tg-help). Le clic est donné dans la page : rien ne défile, les mesures d'un parcours
   ne changent pas. Le vrai geste (souris, clavier) est vérifié par e2e/reglages.mjs.
   Aucune dépendance : servi aussi au téléphone virtuel (s24-sos-enrichi.mjs).
   ============================================================================= */

/** Repères des parties, dans l'ordre de la page : data-testid="reglages-<id>". */
export const PARTIES = ["prevenu", "apparence", "compte", "a-propos"];

export async function ouvrirReglages(page, { delai = 20_000 } = {}) {
  const fin = Date.now() + delai;
  await page.getByTestId("reglages-prevenu").waitFor({ timeout: delai });
  for (;;) {
    // La page peut être remontée à tout moment (choix de l'enfant, relecture de la
    // famille) : on relit donc l'état à chaque tour au lieu de retenir des éléments.
    const reste = await page.evaluate((parties) => {
      const details = parties.map((id) => document.querySelector(`details[data-testid="reglages-${id}"]`));
      const fermees = details.filter((d) => d && !d.open);
      fermees.forEach((d) => d.querySelector(":scope > summary").click());
      return fermees.length + details.filter((d) => !d).length;
    }, PARTIES).catch(() => PARTIES.length);   // page en cours de rechargement
    if (reste === 0) return;
    if (Date.now() > fin) throw new Error(`Réglages : ${reste} partie(s) toujours fermée(s) ou absente(s)`);
    await page.waitForTimeout(100);
  }
}
