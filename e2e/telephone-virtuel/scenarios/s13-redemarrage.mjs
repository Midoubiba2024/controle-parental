import { APPLI } from "../lib/telephone.mjs";
import { jusqua } from "../lib/outils.mjs";
import { notificationSupervision } from "./commun.mjs";

export default {
  id: "S13",
  titre: "Redémarrage du téléphone",
  fonctions: {
    "S13.1": "Après un redémarrage, la supervision repart toute seule (notification visible sans ouvrir l'appli)",
    "S13.2": "Après un redémarrage, la collecte reprend toute seule",
    "S13.3": "En rouvrant l'appli après un redémarrage, la supervision est de nouveau visible et la collecte reprend",
  },

  async executer(ctx) {
    const { tel, base, verifier, etat, etape } = ctx;
    const cible = etat.hugo ?? etat.lea;
    const t0 = await base.maintenant();
    const collecteDepuis = (t) => base.compter("public.device_status", `device_id = '${cible.appareilId}' and created_at > '${t}' and battery_level is not null`);
    etape("redémarrage du téléphone virtuel");
    await tel.redemarrer();
    ctx.reprendreJournalSysteme?.();

    let seule = false;
    await verifier("S13.1", async () => {
      const n = await jusqua(() => notificationSupervision(tel), { delai: 120_000, pas: 5_000, quoi: "la notification de supervision après le redémarrage (sans ouvrir l'appli)" })
        .catch(async (e) => {
          const refus = await tel.shell(`logcat -d -t 4000 | grep -i -E 'ForegroundServiceStartNotAllowed|not allowed.*${APPLI}|${APPLI}.*not allowed|BOOT_COMPLETED.*${APPLI}' | tail -4`, { tolere: true });
          throw new Error(`Deux minutes après le redémarrage, aucune notification de supervision : la supervision ne repart pas seule.${refus.trim() ? ` Journal système : ${refus.trim().replace(/\s+/g, " ").slice(0, 400)}` : ""}`);
        });
      seule = true;
      return `Sans aucune action, « ${n.titre} » est de retour après le redémarrage.`;
    });

    await verifier("S13.2", async () => {
      if (!seule) throw new Error("La supervision n'ayant pas redémarré seule, aucune collecte ne reprend tant que l'enfant n'ouvre pas l'appli.");
      await jusqua(async () => (await collecteDepuis(t0)) > 0, { delai: 150_000, pas: 5_000, quoi: "une collecte après le redémarrage" });
      return "Un nouvel état de l'appareil est arrivé chez le parent sans ouvrir l'appli.";
    });

    await verifier("S13.3", async () => {
      const t1 = await base.maintenant();
      await tel.lancerAppli();
      await tel.attendreTexte("Mes données", { paquet: APPLI, delai: 30_000 });
      const n = await jusqua(() => notificationSupervision(tel), { delai: 30_000, quoi: "la notification de supervision après ouverture de l'appli" });
      await jusqua(async () => (await collecteDepuis(seule ? t0 : t1)) > 0, { delai: 120_000, pas: 5_000, quoi: "une collecte après ouverture de l'appli" });
      await tel.accueil();
      return `Appli rouverte : « ${n.titre} » visible et collecte reprise.`;
    });
  },
};
