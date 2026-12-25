/* =============================================================================
   LOT 32 (contrat C11) — Réglages est faite de six parties FERMÉES par défaut, dont UNE
   SEULE est ouverte à la fois ; dans « Être prévenu d'un SOS », un seul numéro est déplié.
   Un parcours qui y lit ou y touche quelque chose dit donc ce qu'il veut voir :

       import { ouvrirReglages } from "./lib/reglages.mjs";
       await ouvrirReglages(page, "telegram");                  // à l'arrivée, et après chaque page.reload()
       await ouvrirReglages(page, "sos", { numero: "Papa" });   // sans précision : le premier numéro

   Ouvre la partie, le numéro et les replis de la partie (« Ajouter un numéro », types
   d'alerte, « Comment ça marche »), puis rend la main. Ne touche JAMAIS aux aides
   (free-help, cmb-help, tg-help). Les clics sont donnés dans la page : le vrai geste
   (souris, clavier) est vérifié par e2e/reglages.mjs.
   Aucune dépendance : servi aussi au téléphone virtuel (s24-sos-enrichi.mjs).
   ============================================================================= */

/** Repères des parties, dans l'ordre de la page : data-testid="reglages-<id>". */
export const PARTIES = ["notifications", "sos", "telegram", "apparence", "compte", "a-propos"];

export async function ouvrirReglages(page, partie, { numero = null, delai = 20_000 } = {}) {
  if (!PARTIES.includes(partie)) throw new Error(`Réglages : partie inconnue « ${partie} »`);
  const fin = Date.now() + delai;
  await page.getByTestId(`reglages-${partie}`).waitFor({ timeout: delai });
  for (;;) {
    // La page peut être remontée à tout moment (choix de l'enfant, relecture de la
    // famille) : on relit donc l'état à chaque tour au lieu de retenir des éléments.
    const reste = await page.evaluate(([id, nom]) => {
      const boite = document.querySelector(`details[data-testid="reglages-${id}"]`);
      if (!boite) return "partie absente";
      if (boite.querySelector('[aria-busy="true"]')) return "lecture en cours";
      const numeros = [...boite.querySelectorAll('[data-testid="relay-phone"] > details')];
      const voulu = nom ? numeros.find((d) => d.querySelector("strong").textContent.trim() === nom)
        : numeros.find((d) => d.open) ?? numeros[0];
      if (nom && !voulu) return `numéro « ${nom} » absent`;
      const fermes = [boite, voulu, ...boite.querySelectorAll('details.repli, details[data-testid="relay-new"]')].filter((d) => d && !d.open);
      fermes.forEach((d) => d.querySelector(":scope > summary").click());
      return fermes.length > 0 ? "ouverture en cours" : null;
    }, [partie, numero]).catch(() => "page en cours de rechargement");
    if (reste === null) return;
    if (Date.now() > fin) throw new Error(`Réglages, « ${partie} » : ${reste}`);
    await page.waitForTimeout(100);
  }
}
