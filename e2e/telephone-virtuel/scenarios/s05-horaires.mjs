import { JEU } from "../lib/telephone.mjs";
import { jusqua } from "../lib/outils.mjs";
import { exiger, relireLesRegles, ouvrirEtAttendrePause, ouvrirSansPause } from "./commun.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, egal, estTexte, existe } from "../lib/textes.mjs";

export default {
  id: "S05",
  titre: "Plages horaires, heure du coucher et mode vacances",
  fonctions: {
    "S05.1": "Avant l'heure du coucher, le jeu reste utilisable",
    "S05.2": "À l'heure du coucher, l'écran de pause s'affiche",
    "S05.5": "Mode vacances, réglage d'origine : l'heure du coucher reste",
    "S05.3": "Mode vacances sans « Garder l'heure du coucher » : le coucher est suspendu",
    "S05.4": "Une plage réservée (devoirs, repas) met le jeu en pause pendant le créneau",
  },

  async executer({ tel, verifier, etat, etape }) {
    const cible = { ...etat.lea, paquet: JEU };
    const parent = etat.parent;
    const { minuteDuJour } = await tel.heure();
    // Coucher fictif dans 2 à 3 minutes (heure du TÉLÉPHONE), tous les jours. L'heure du
    // téléphone n'est PAS avancée : Android répercuterait le saut sur l'historique d'usage.
    const debutCoucher = minuteDuJour + 3;
    const coucher = await parent.planning(cible, "Coucher (essai)", "downtime", { debut: debutCoucher, fin: Math.min(minuteDuJour + 120, 1439) });
    try {
    await relireLesRegles(tel);

    await verifier("S05.1", async () => {
      await ouvrirSansPause(tel, { duree: 10_000 });
      return "Quelques minutes avant l'heure fixée par le parent : le jeu s'ouvre normalement.";
    });

    await verifier("S05.2", async () => {
      etape("on attend l'heure du coucher (en temps réel)");
      await jusqua(async () => (await tel.heure()).minuteDuJour >= debutCoucher, { delai: 200_000, pas: 5_000, quoi: "l'heure du coucher sur le téléphone" });
      const pause = await ouvrirEtAttendrePause(tel);
      await tel.capture("pause-coucher", "Heure du coucher : « C'est l'heure de se reposer. À demain ! »");
      exiger(pause.textes.some((t) => estTexte(t, "block_reason_schedule_downtime")), `Explication inattendue : ${pause.textes.join(" | ")}`);
      exiger(!pause.textes.some((t) => /^(demander|encore)\b/i.test(t)), `Aucune demande ni prolongation ne devrait être proposée à l'heure du coucher : ${pause.textes.join(" | ")}`);
      exiger(pause.textes.some((t) => egal(t, "block_emergency_call", "112")), "L'appel d'urgence n'est pas proposé pendant le coucher.");
      return `À l'heure fixée : écran de pause « ${pause.textes.find((t) => estTexte(t, "block_reason_schedule_downtime"))} », sans demande possible, appel d'urgence toujours proposé.`;
    });

    await verifier("S05.5", async () => {
      await parent.politique(cible, { vacation_from: await tel.jour(0), vacation_until: await tel.jour(1) });
      await relireLesRegles(tel);
      const pause = await ouvrirEtAttendrePause(tel);
      exiger(pause.textes.some((t) => estTexte(t, "block_reason_schedule_downtime")), `Explication inattendue : ${pause.textes.join(" | ")}`);
      return "Vacances activées, coucher gardé (réglage d'origine) : l'écran de pause du coucher s'affiche encore.";
    });

    await verifier("S05.3", async () => {
      await parent.politique(cible, { vacation_keep_bedtime: false });
      await relireLesRegles(tel);
      await ouvrirSansPause(tel, { duree: 10_000 });
      return "Vacances aujourd'hui et demain, coucher non gardé : l'heure du coucher ne bloque plus le jeu.";
    });

    } finally {
      // Jamais de coucher ni de vacances laissés aux scénarios suivants.
      await parent.politique(cible, { vacation_from: null, vacation_until: null, vacation_keep_bedtime: true }).catch(() => {});
      await parent.retirerPlanning(coucher.id).catch(() => {});
    }

    await verifier("S05.4", async () => {
      const maintenant = (await tel.heure()).minuteDuJour;
      const devoirs = await parent.planning(cible, "Devoirs (essai)", "blocked", { debut: Math.max(maintenant - 10, 0), fin: Math.min(maintenant + 60, 1439) });
      try {
        await relireLesRegles(tel);
        const pause = await ouvrirEtAttendrePause(tel);
        exiger(pause.textes.some((t) => estTexte(t, "block_reason_schedule_blocked")), `Explication inattendue : ${pause.textes.join(" | ")}`);
        return `Pendant le créneau « Devoirs » : écran de pause « ${T("block_reason_schedule_blocked")} »`;
      } finally {
        await parent.retirerPlanning(devoirs.id);
        await relireLesRegles(tel);
      }
    });
  },
};
