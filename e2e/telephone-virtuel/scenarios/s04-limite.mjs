import { VIDEO } from "../lib/telephone.mjs";
import { dormir } from "../lib/outils.mjs";
import { exiger, relireLesRegles, ouvrirEtAttendrePause, ouvrirSansPause } from "./commun.mjs";

export default {
  id: "S04",
  titre: "Limite de temps d'une application",
  fonctions: {
    "S04.1": "Limite d'une minute : l'écran de pause apparaît pendant que l'enfant regarde, sans changer d'appli",
    "S04.2": "Limite atteinte : l'écran de pause s'affiche quand l'enfant rouvre l'appli",
    "S04.3": "Un bonus de temps accordé par le parent lève la pause",
  },

  async executer({ tel, verifier, etat, etape }) {
    const cible = { ...etat.lea, paquet: VIDEO };
    await etat.parent.regleAppli(cible, "limit", 1);
    await relireLesRegles(tel);

    await verifier("S04.1", async () => {
      await tel.accueil();
      await tel.lancerVideo();
      const debut = Date.now();
      let apparu = null;
      while (Date.now() - debut < 170_000) {
        await dormir(8_000);
        if (await tel.ecranPause()) { apparu = Math.round((Date.now() - debut) / 1000); break; }
      }
      if (apparu === null) {
        await tel.capture("limite-non-appliquee", "Près de 3 minutes de vidéo malgré la limite d'une minute : aucun écran de pause");
        throw new Error("Limite d'une minute dépassée depuis près de 3 minutes, mais aucun écran de pause tant que l'enfant reste dans l'appli.");
      }
      exiger(apparu >= 35, `L'écran de pause est apparu dès ${apparu} s : du temps d'avant l'appairage a-t-il été compté ?`);
      await tel.capture("limite-atteinte", "Limite d'une minute atteinte pendant l'utilisation : l'écran de pause apparaît");
      return `Écran de pause apparu après environ ${apparu} s d'utilisation continue.`;
    });

    await verifier("S04.2", async () => {
      etape("l'enfant revient à l'accueil puis rouvre la vidéo");
      const pause = await ouvrirEtAttendrePause(tel, { video: true, delai: 90_000 });
      await tel.capture("limite-reouverture", "Limite atteinte : la pause s'affiche à la réouverture");
      exiger(pause.textes.some((t) => t.includes("Temps atteint pour cette application")), `Explication inattendue : ${pause.textes.join(" | ")}`);
      return "Écran « Pause — Temps atteint pour cette application aujourd'hui. » à la réouverture.";
    });

    await verifier("S04.3", async () => {
      await etat.parent.bonus(cible, 10, VIDEO, await tel.jour());
      await relireLesRegles(tel);
      await ouvrirSansPause(tel, { video: true, duree: 14_000 });
      return "Bonus de 10 minutes accordé par le parent : la vidéo s'ouvre de nouveau sans écran de pause.";
    });

    await etat.parent.retirerRegleAppli(cible);
  },
};
