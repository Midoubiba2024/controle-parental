import { VIDEO } from "../lib/telephone.mjs";
import { dormir, NonVerifiable } from "../lib/outils.mjs";
import { exiger, relireLesRegles, ouvrirEtAttendrePause, ouvrirSansPause } from "./commun.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, egal, estTexte, existe } from "../lib/textes.mjs";

export default {
  id: "S04",
  titre: "Limite de temps d'une application",
  fonctions: {
    "S04.5": "Avertissement avant la fin puis invitation à faire une pause",
    "S04.1": "Limite d'une minute : l'écran de pause apparaît pendant que l'enfant regarde, sans changer d'appli",
    "S04.2": "Limite atteinte : l'écran de pause s'affiche quand l'enfant rouvre l'appli",
    "S04.3": "Un bonus de temps accordé par le parent lève la pause",
    "S04.4": "Le temps passé dans l'appli AVANT l'appairage ne compte pas dans la limite",
  },

  async executer({ tel, verifier, etat, etape }) {
    const cible = { ...etat.lea, paquet: VIDEO };
    await etat.parent.regleAppli(cible, "limit", 1);
    let apparu = null, averti = false;
    try {
      await relireLesRegles(tel);

      await verifier("S04.1", async () => {
        await tel.accueil();
        await tel.lancerVideo();
        const debut = Date.now();
        while (Date.now() - debut < 170_000) {
          await dormir(2_000);
          if (await tel.ecranPause()) { apparu = Math.round((Date.now() - debut) / 1000); break; }
          if (!averti) averti = (await tel.notifications()).some((n) => egal(n.titre, "warning_title") && n.texte);
        }
        if (apparu === null) {
          await tel.capture("limite-non-appliquee", "Près de 3 minutes de vidéo malgré la limite d'une minute : aucun écran de pause");
          throw new Error("Limite d'une minute dépassée depuis près de 3 minutes, mais aucun écran de pause tant que l'enfant reste dans l'appli.");
        }
        await tel.capture("limite-atteinte", "Limite d'une minute atteinte pendant l'utilisation : l'écran de pause apparaît");
        return `Écran de pause apparu après environ ${apparu} s d'utilisation continue, sans changer d'appli.`;
      });

      await verifier("S04.5", async () => {
        exiger(averti, "Aucun avertissement visible avant la fin du temps.");
        const pause = await tel.ecranPause();
        exiger(pause?.textes.some(t => egal(t, "pause_breathe_young")), "Invitation à souffler absente de la pause.");
        return "Avertissement avant le blocage, puis invitation à souffler à 6 ans.";
      });

      // La « Vidéo fictive » a été regardée ~26 s AVANT l'appairage (S01) : si ce temps était
      // compté, la limite d'une minute tomberait vers 33 s au lieu d'environ 60 s.
      await verifier("S04.4", async () => {
        if (apparu === null) throw new NonVerifiable("L'écran de pause n'apparaît pas pendant l'utilisation (défaut S04.1) : impossible de mesurer quand la limite tombe.");
        exiger(apparu >= 50, `La limite d'une minute est tombée après ${apparu} s seulement : du temps d'avant l'appairage a été compté.`);
        return `La limite d'une minute tombe après ${apparu} s d'utilisation : le temps d'avant l'appairage n'est pas compté.`;
      });

      await verifier("S04.2", async () => {
        etape("l'enfant revient à l'accueil puis rouvre la vidéo");
        const pause = await ouvrirEtAttendrePause(tel, { video: true, delai: 90_000 });
        await tel.capture("limite-reouverture", "Limite atteinte : la pause s'affiche à la réouverture");
        exiger(pause.textes.some((t) => estTexte(t, "block_reason_limit_app")), `Explication inattendue : ${pause.textes.join(" | ")}`);
        return `Écran de pause à la réouverture : « ${pause.textes.filter((t) => !egal(t, "block_icon")).slice(0, 3).join(" — ")} ».`;
      });

      await verifier("S04.3", async () => {
        await etat.parent.bonus(cible, 10, VIDEO, await tel.jour());
        await relireLesRegles(tel);
        await ouvrirSansPause(tel, { video: true, duree: 14_000 });
        return "Bonus de 10 minutes accordé par le parent : la vidéo s'ouvre de nouveau sans écran de pause.";
      });
    } finally {
      await etat.parent.retirerRegleAppli(cible).catch(() => {});
      await tel.accueil().catch(() => {});
    }
  },
};
