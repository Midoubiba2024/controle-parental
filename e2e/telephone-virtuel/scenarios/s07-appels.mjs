import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, resteAbsent } from "../lib/outils.mjs";
import { exiger, commander, ouvrirEtAttendrePause } from "./commun.mjs";

// Numéro FICTIF (tranche 01 99 00 réservée par l'ARCEP aux œuvres de fiction). Jamais le 112.
const NUMERO_FICTIF = "0199001234";

export default {
  id: "S07",
  titre: "Appels pendant une pause et appel d'urgence",
  fonctions: {
    "S07.1": "Le bouton « Appel d'urgence » ouvre le composeur avec le 112 déjà saisi, sans lancer l'appel",
    "S07.2": "Le composeur d'urgence n'est jamais recouvert par l'écran de pause",
    "S07.3": "Pendant une pause, un appel (vers un numéro fictif) n'est jamais recouvert par l'écran de pause",
  },

  async executer(ctx) {
    const { tel, verifier, etat } = ctx;
    const cible = { ...etat.lea, paquet: JEU };
    await commander(ctx, cible, "pause");
    const estComposeur = (paquet) => /dialer|incallui|telecom|phone/.test(paquet);

    try {
      let composeurOuvert = false;
      await verifier("S07.1", async () => {
        await ouvrirEtAttendrePause(tel);
        await tel.toucher("Appel d'urgence", { paquet: APPLI, delai: 5_000 });
        const devant = await jusqua(async () => { const p = await tel.premierPlan(); return estComposeur(p) ? p : null; }, { delai: 15_000, quoi: "l'ouverture du composeur téléphonique" });
        composeurOuvert = true;
        const ecran = await tel.lireEcran();
        const numero = ecran.find((e) => estComposeur(e.paquet) && e.texte.replace(/\D/g, "") === "112");
        await tel.capture("urgence-composeur", "« Appel d'urgence » : le composeur s'ouvre avec 112 pré-rempli (l'essai n'appelle jamais)");
        exiger(numero, `Le 112 n'est pas pré-rempli dans le composeur. Textes : ${tel.textesAffiches().slice(0, 12).join(" | ")}`);
        exiger(!(await tel.appelEnCours()), "Un appel a été lancé automatiquement : l'appli ne doit qu'ouvrir le composeur.");
        return `Composeur (${devant}) ouvert avec « 112 » saisi ; aucun appel lancé (l'essai ne compose jamais le 112).`;
      });

      await verifier("S07.2", async () => {
        exiger(composeurOuvert, "Le composeur ne s'est pas ouvert.");
        const libre = await resteAbsent(() => tel.ecranPause(), { duree: 12_000, pas: 2_000 });
        exiger(libre, "L'écran de pause est venu recouvrir le composeur d'urgence.");
        exiger(estComposeur(await tel.premierPlan()), "Le composeur n'est plus au premier plan.");
        return "Douze secondes d'observation : le composeur reste entièrement utilisable pendant la pause.";
      });
      await tel.accueil();

      await verifier("S07.3", async () => {
        await ouvrirEtAttendrePause(tel);
        await tel.shell(`am start -a android.intent.action.CALL -d tel:${NUMERO_FICTIF}`);
        try {
          await jusqua(() => tel.appelEnCours(), { delai: 15_000, quoi: "le début de l'appel simulé" });
          const libre = await resteAbsent(() => tel.ecranPause(), { duree: 15_000, pas: 2_000 });
          await tel.capture("appel-pendant-pause", "Appel vers un numéro fictif pendant une pause : l'écran d'appel reste visible");
          exiger(libre, "L'écran de pause a recouvert l'écran d'appel.");
          return `Appel simulé vers le numéro fictif ${NUMERO_FICTIF} : l'écran d'appel reste visible et utilisable pendant toute la pause.`;
        } finally {
          await tel.raccrocher();
          await tel.accueil();
        }
      });
    } finally {
      await commander(ctx, cible, "resume").catch(() => {});
    }
  },
};
