import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, dormir } from "../lib/outils.mjs";
import { exiger, relireLesRegles, ouvrirEtAttendrePause, ouvrirSansPause } from "./commun.mjs";

export default {
  id: "S03",
  titre: "Blocage d'une application",
  fonctions: {
    "S03.1": "Règle « bloquer » : l'écran de pause s'affiche à l'ouverture du jeu et explique pourquoi",
    "S03.2": "« Demander plus de temps » envoie la demande au parent",
    "S03.3": "L'écran de pause est toujours là 45 secondes plus tard",
    "S03.4": "L'écran de pause n'enferme pas l'enfant : « Retour à l'accueil » fonctionne, l'appel d'urgence est proposé",
    "S03.5": "Règle retirée : le jeu s'ouvre de nouveau sans écran de pause",
  },

  async executer({ tel, base, verifier, etat }) {
    const cible = { ...etat.lea, paquet: JEU };
    await etat.parent.regleAppli(cible, "block");
    await relireLesRegles(tel);

    await verifier("S03.1", async () => {
      const pause = await ouvrirEtAttendrePause(tel);
      await tel.capture("pause-blocage", "Le jeu est bloqué : l'écran de pause dit pourquoi et propose de demander du temps");
      exiger(pause.textes.some((t) => t.includes("mise en pause par tes parents")), `Explication absente : ${pause.textes.join(" | ")}`);
      const fenetre = await tel.fenetrePausePosee();
      return `Écran « Pause — Cette application est mise en pause par tes parents. » affiché par-dessus le jeu${fenetre ? " (fenêtre confirmée par le système)" : ""}.`;
    });

    await verifier("S03.2", async () => {
      if (!(await tel.ecranPause())) await ouvrirEtAttendrePause(tel);
      await tel.toucher("Demander plus de temps", { paquet: APPLI, delai: 5_000 });
      const demande = await jusqua(async () => (await base.lignes(
        `select kind, status, payload from public.requests where child_id = '${cible.enfantId}' and device_id = '${cible.appareilId}' order by created_at desc limit 1`))[0],
        { delai: 20_000, quoi: "la demande de temps dans la base" });
      exiger(demande.kind === "extra_time" && demande.status === "pending", `Demande inattendue : ${JSON.stringify(demande)}`);
      exiger(demande.payload?.package_name === JEU, "La demande ne désigne pas le jeu.");
      return `Demande « ${demande.payload.minutes} min de plus pour le jeu » reçue côté parent, en attente de sa réponse.`;
    });

    await verifier("S03.3", async () => {
      await ouvrirEtAttendrePause(tel);
      const debut = Date.now();
      for (const seconde of [10, 20, 30, 45]) {
        await dormir(Math.max(0, debut + seconde * 1000 - Date.now()));
        if (!(await tel.ecranPause())) {
          await tel.capture("pause-disparue", `Environ ${seconde} s après : l'écran de pause a disparu, le jeu bloqué est utilisable`);
          throw new Error(`L'écran de pause a disparu au bout d'environ ${seconde} s : le jeu bloqué redevient utilisable sans rien faire.`);
        }
      }
      return "Écran de pause présent à 10, 20, 30 et 45 secondes.";
    });

    await verifier("S03.4", async () => {
      const pause = await ouvrirEtAttendrePause(tel);
      exiger(pause.textes.some((t) => t.includes("Appel d'urgence (112)")), "Le bouton « Appel d'urgence (112) » est absent de l'écran de pause.");
      await tel.toucher("Retour à l'accueil", { paquet: APPLI, delai: 5_000 });
      await jusqua(async () => !(await tel.ecranPause()), { delai: 15_000, quoi: "la disparition de l'écran de pause après « Retour à l'accueil »" });
      const devant = await tel.premierPlan();
      exiger(devant !== JEU, "Après « Retour à l'accueil », le jeu est toujours au premier plan.");
      return "« Retour à l'accueil » ramène à l'écran d'accueil ; le bouton « Appel d'urgence (112) » est présent.";
    });

    await verifier("S03.5", async () => {
      await etat.parent.retirerRegleAppli(cible);
      await relireLesRegles(tel);
      await ouvrirSansPause(tel);
      return "Après retrait de la règle (et relecture des règles par l'appli), le jeu s'ouvre normalement.";
    });
  },
};
