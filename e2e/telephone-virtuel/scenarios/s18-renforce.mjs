import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, dormir, NonVerifiable } from "../lib/outils.mjs";
import { exiger, relireLesRegles, ouvrirSansPause, cibleActive } from "./commun.mjs";

const ADMIN = `${APPLI}/.service.AdminReceiver`;

export default {
  id: "S18",
  titre: "Mode Renforcé (téléphone dédié à l'enfant)",
  fonctions: {
    "S18.1": "L'application peut être désignée « propriétaire de l'appareil » sur un téléphone neuf",
    "S18.2": "En mode Renforcé, une appli bloquée est suspendue par Android, qui affiche pourquoi",
    "S18.3": "Règle retirée : l'appli redevient utilisable",
  },

  async executer(ctx) {
    const { tel, verifier, etat } = ctx;
    const cible = { ...cibleActive(etat), paquet: JEU };
    const parent = etat.parent;
    const suspendu = async () => /suspended=true/.test(await tel.shell(`dumpsys package ${JEU} | grep -m1 'suspended='`, { tolere: true }));
    let proprietaire = false;

    await verifier("S18.1", async () => {
      const sortie = await tel.shell(`dpm set-device-owner ${ADMIN} 2>&1`, { tolere: true });
      if (!/Success/i.test(sortie)) throw new NonVerifiable(`Android a refusé de désigner l'appli propriétaire sur ce téléphone virtuel déjà utilisé (${sortie.trim().split("\n")[0].slice(0, 160)}) : à faire sur le vrai téléphone, juste après une remise à zéro (docs/10-INSTALLATION.md).`);
      proprietaire = true;
      return "Commande d'installation du mode Renforcé acceptée par Android (« propriétaire de l'appareil »).";
    });

    try {
      await verifier("S18.2", async () => {
        if (!proprietaire) throw new NonVerifiable("Le mode Renforcé n'a pas pu être installé sur ce téléphone virtuel.");
        await parent.regleAppli(cible, "block");
        await relireLesRegles(tel);
        let ok = await jusqua(suspendu, { delai: 30_000, quoi: "la suspension du jeu par Android" }).then(() => true).catch(() => false);
        if (!ok) {
          // Seconde chance : l'appli relit les règles une nouvelle fois.
          await relireLesRegles(tel);
          ok = await jusqua(suspendu, { delai: 30_000, quoi: "la suspension du jeu par Android" }).then(() => true).catch(() => false);
        }
        if (!ok) {
          const etatPaquet = (await tel.shell(`dumpsys package ${JEU} | grep -m2 -E 'suspended|User 0:'`, { tolere: true })).replace(/\s+/g, " ").slice(0, 300);
          const proprietaire = (await tel.shell("dumpsys device_policy | grep -i -m3 -E 'Device Owner|admin=|package='", { tolere: true })).replace(/\s+/g, " ").slice(0, 300);
          const traces = (await tel.shell(`logcat -d -v time | grep -i -E 'setPackagesSuspended|suspend' | tail -4`, { tolere: true })).replace(/\s+/g, " ").slice(0, 400);
          throw new Error(`Mode Renforcé actif et règle « bloquer » posée, mais Android ne suspend pas le jeu après deux relectures des règles. État du paquet : ${etatPaquet || "?"} ; propriétaire : ${proprietaire || "?"} ; journal : ${traces || "(rien)"}`);
        }
        await tel.lancerJeu();
        await dormir(2_500);
        const ecran = await tel.lireEcran();
        await tel.capture("renforce-suspendu", "Mode Renforcé : Android refuse d'ouvrir le jeu bloqué et dit pourquoi");
        exiger(!ecran.some((e) => e.paquet === JEU), "Le jeu suspendu s'est quand même ouvert.");
        // La boîte « appli indisponible » d'Android appartient au paquet « android ».
        const explication = ecran.filter((e) => e.texte && e.paquet === "android").map((e) => e.texte).find((t) => /disponible|available|admin|suspend|pause/i.test(t));
        exiger(explication, `Aucune explication visible pour l'enfant : ${tel.resumeEcran(20)}`);
        await tel.retour();
        return `Jeu suspendu par Android ; message affiché à l'enfant : « ${explication.replace(/\s+/g, " ").slice(0, 140)} »`;
      });

      await verifier("S18.3", async () => {
        if (!proprietaire) throw new NonVerifiable("Le mode Renforcé n'a pas pu être installé sur ce téléphone virtuel.");
        await parent.retirerRegleAppli(cible);
        await relireLesRegles(tel);
        await jusqua(async () => !(await suspendu()), { delai: 30_000, quoi: "la fin de la suspension du jeu" });
        await ouvrirSansPause(tel, { duree: 8_000 });
        return "Règle retirée : Android ne suspend plus le jeu, qui s'ouvre normalement.";
      });
    } finally {
      await parent.retirerRegleAppli(cible).catch(() => {});
      if (proprietaire) {
        // D'abord lever la suspension (l'appli relit les règles), PUIS retirer le mode Renforcé.
        await relireLesRegles(tel).catch(() => {});
        await jusqua(async () => !(await suspendu()), { delai: 30_000 }).catch(() => {});
        await tel.shell(`dpm remove-active-admin ${ADMIN}`, { tolere: true });
        const reste = (await tel.shell("dpm list-owners", { tolere: true })).trim();
        etat.resteProprietaire = /fr\.controleparental\.child/.test(reste);
        if (etat.resteProprietaire || (await suspendu())) ctx.journal(`      !! fin de S18 : propriétaire « ${reste.replace(/\s+/g, " ")} », jeu suspendu : ${await suspendu()}`);
      }
    }
  },
};
