import { JEU, VIDEO, ACTIVITE_FICTIVE } from "../lib/telephone.mjs";
import { jusqua, resteAbsent, NonVerifiable } from "../lib/outils.mjs";
import { exiger, relireLesRegles, notificationSupervision } from "./commun.mjs";
import { egal } from "../lib/textes.mjs";
import { estComposeur } from "./s20-sos-onglets.mjs";

const SANS_PARTAGE = "Cet appareil virtuel n'a pas affiché les deux applis côte à côte (détail dans le journal) : à vérifier sur la vraie tablette.";

export default {
  id: "S34",
  titre: "Deux applications côte à côte (écran partagé)",
  fonctions: {
    "S34.1": "Une appli bloquée à côté d'une appli autorisée est mise en pause, même si l'autre a été ouverte en dernier",
    "S34.2": "Le composeur du téléphone, affiché à côté d'une appli bloquée, n'est jamais recouvert",
  },

  async executer({ tel, verifier, etat, etape, journal }) {
    const cible = { ...etat.lea, paquet: JEU };
    const jeu = `-n ${JEU}/${ACTIVITE_FICTIVE}`;
    try {
      await verifier("S34.1", async () => {
        if (!(await tel.partagerEcran(jeu, `-n ${VIDEO}/${ACTIVITE_FICTIVE}`, [JEU, VIDEO]))) throw new NonVerifiable(SANS_PARTAGE);
        exiger(await resteAbsent(() => tel.ecranPause(), { duree: 6_000, pas: 2_000 }), "Un écran de pause s'affiche alors qu'aucune des deux applis n'est bloquée.");
        await tel.capture("ecran-partage", "Le jeu et la vidéo côte à côte : aucune règle, rien n'est recouvert");
        etape("le parent bloque le jeu pendant que les deux applis sont affichées");
        await etat.parent.regleAppli(cible, "block");
        const debut = Date.now();
        // Écran allumé, l'appli relit les règles chaque minute.
        const pause = await jusqua(() => tel.ecranPause(), { delai: 110_000, pas: 2_000, quoi: "l'écran de pause (jeu bloqué, affiché à côté de la vidéo autorisée)" });
        const attente = Math.round((Date.now() - debut) / 1000);
        await tel.capture("ecran-partage-pause", "Le jeu, bloqué, était affiché à côté de la vidéo : l'écran de pause apparaît");
        exiger(pause.textes.some((t) => egal(t, "block_emergency_call", "112") || egal(t, "block_emergency_help", "112")),
          `Aide d'urgence absente de l'écran de pause : ${pause.textes.join(" | ")}`);
        exiger(await resteAbsent(async () => !(await tel.ecranPause()), { duree: 8_000, pas: 2_000 }), "L'écran de pause disparaît alors que l'appli bloquée est toujours affichée.");
        return `Jeu bloqué par le parent alors qu'il était affiché à côté de la vidéo : écran de pause en ${attente} s, et il reste.`;
      });

      await verifier("S34.2", async () => {
        // Composeur VIDE : l'essai n'appelle personne. Le jeu bloqué est ouvert en dernier, le cas le plus exigeant.
        const composeur = (await tel.shell("cmd package resolve-activity --brief -a android.intent.action.DIAL | tail -n 1", { tolere: true })).trim().split("/")[0];
        if (!estComposeur(composeur)) throw new NonVerifiable(`Cet appareil virtuel n'a pas de composeur (« ${composeur} »).`);
        await etat.parent.regleAppli(cible, "block");
        await relireLesRegles(tel);
        if (!(await tel.partagerEcran("-a android.intent.action.DIAL", jeu, [composeur, JEU]))) throw new NonVerifiable(SANS_PARTAGE);
        const tranquille = await resteAbsent(async () => (await tel.ecranPause()) || (await tel.fenetrePausePosee()), { duree: 12_000, pas: 1_500 });
        await tel.capture("ecran-partage-composeur", "Le composeur à côté du jeu bloqué : rien ne le recouvre");
        // Ce qu'Android a signalé (reprises, mises en pause) : ce que l'appli savait des deux moitiés.
        const signaux = (await tel.shell("dumpsys usagestats | grep -E 'type=ACTIVITY_(RESUMED|PAUSED|STOPPED|DESTROYED)' | tail -n 30", { tolere: true }))
          .split("\n").map((l) => l.trim().slice(0, 170)).filter((l) => l.includes(composeur) || l.includes(JEU) || l.includes("launcher"));
        journal?.(`      signaux d'Android pendant S34.2 :\n        ${signaux.join("\n        ")}`);
        journal?.(`      affichés : ${(await tel.tachesVisibles()).map((t) => t.paquet).join(", ")}`);
        exiger(tranquille, "L'écran de pause recouvre le composeur du téléphone, affiché sur une moitié de l'écran (règle n° 3).");
        const visibles = (await tel.tachesVisibles()).map((t) => t.paquet);
        exiger(visibles.includes(composeur) && visibles.includes(JEU), `Le composeur et le jeu ne sont plus tous deux affichés (${visibles.join(", ")}) : essai non probant.`);
        exiger(await notificationSupervision(tel), "La supervision ne tourne plus : l'absence d'écran de pause ne prouve rien.");
        return `Composeur (${composeur}) et jeu bloqué côte à côte pendant 12 s : l'écran de pause ne s'affiche pas.`;
      });
    } finally {
      await etat.parent.retirerRegleAppli(cible).catch(() => {});
      await tel.accueil().catch(() => {});
      await relireLesRegles(tel).catch(() => {});
    }
  },
};
