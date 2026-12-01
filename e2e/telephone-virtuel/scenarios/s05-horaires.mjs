import { JEU } from "../lib/telephone.mjs";
import { exiger, relireLesRegles, ouvrirEtAttendrePause, ouvrirSansPause } from "./commun.mjs";

export default {
  id: "S05",
  titre: "Plages horaires, heure du coucher et mode vacances",
  fonctions: {
    "S05.1": "Avant l'heure du coucher, le jeu reste utilisable",
    "S05.2": "À l'heure du coucher (horloge du téléphone avancée), l'écran de pause s'affiche",
    "S05.3": "Le mode vacances suspend l'heure du coucher",
    "S05.4": "Une plage réservée (devoirs, repas) met le jeu en pause pendant le créneau",
  },

  async executer({ tel, verifier, etat }) {
    const cible = { ...etat.lea, paquet: JEU };
    const parent = etat.parent;
    const { minuteDuJour } = await tel.heure();
    // Coucher fictif dans 3 minutes (heure du TÉLÉPHONE), tous les jours.
    const coucher = await parent.planning(cible, "Coucher (essai)", "downtime", { debut: minuteDuJour + 3, fin: Math.min(minuteDuJour + 120, 1439) });
    await relireLesRegles(tel);

    await verifier("S05.1", async () => {
      await ouvrirSansPause(tel, { duree: 10_000 });
      return "Trois minutes avant l'heure fixée par le parent : le jeu s'ouvre normalement.";
    });

    await verifier("S05.2", async () => {
      await tel.avancerHorloge(4);
      const pause = await ouvrirEtAttendrePause(tel);
      await tel.capture("pause-coucher", "Heure du coucher : « C'est l'heure de se reposer. À demain ! »");
      exiger(pause.textes.some((t) => t.includes("C'est l'heure de se reposer")), `Explication inattendue : ${pause.textes.join(" | ")}`);
      exiger(!pause.textes.some((t) => t.includes("Demander plus de temps")), "Le bouton « Demander plus de temps » ne devrait pas être proposé à l'heure du coucher.");
      exiger(pause.textes.some((t) => t.includes("Appel d'urgence (112)")), "L'appel d'urgence n'est pas proposé pendant le coucher.");
      return "Horloge avancée de 4 minutes : écran « Pause — C'est l'heure de se reposer. À demain ! », appel d'urgence toujours proposé.";
    });

    await verifier("S05.3", async () => {
      await parent.politique(cible, { vacation_from: await tel.jour(0), vacation_until: await tel.jour(1) });
      await relireLesRegles(tel);
      await ouvrirSansPause(tel, { duree: 10_000 });
      return "Mode vacances activé pour aujourd'hui et demain : l'heure du coucher ne bloque plus le jeu.";
    });

    await parent.politique(cible, { vacation_from: null, vacation_until: null });
    await parent.retirerPlanning(coucher.id);

    await verifier("S05.4", async () => {
      const maintenant = (await tel.heure()).minuteDuJour;
      const devoirs = await parent.planning(cible, "Devoirs (essai)", "blocked", { debut: Math.max(maintenant - 10, 0), fin: Math.min(maintenant + 60, 1439) });
      try {
        await relireLesRegles(tel);
        const pause = await ouvrirEtAttendrePause(tel);
        exiger(pause.textes.some((t) => t.includes("Ce créneau est réservé")), `Explication inattendue : ${pause.textes.join(" | ")}`);
        return "Pendant le créneau « Devoirs » : écran « Pause — Ce créneau est réservé (devoirs, repas…). »";
      } finally {
        await parent.retirerPlanning(devoirs.id);
        await relireLesRegles(tel);
      }
    });
  },
};
