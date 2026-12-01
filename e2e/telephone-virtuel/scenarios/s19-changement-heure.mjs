import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, dormir, NonVerifiable } from "../lib/outils.mjs";
import { exiger, notificationSupervision } from "./commun.mjs";

/**
 * Invariant (c) : rien d'avant l'appairage. Quand l'heure du téléphone change, Android
 * re-date tout l'historique d'usage du même écart ; l'heure d'appairage mémorisée par
 * l'appli, elle, ne bouge pas. Une avance d'horloge peut donc faire passer de l'usage
 * d'AVANT l'appairage pour de l'usage d'après. Le reste du parcours fige l'historique
 * (Telephone.figerHistoriqueUsage) ; ce scénario rétablit le comportement normal
 * d'Android pour éprouver ce cas, puis avance l'heure comme le ferait l'enfant.
 */
export default {
  id: "S19",
  titre: "Changement d'heure après l'appairage",
  fonctions: {
    "S19.1": "Après une avance de l'heure du téléphone, le temps d'écran d'avant l'appairage (ou d'une coupure) ne remonte pas",
  },

  async executer(ctx) {
    const { tel, base, verifier, etat, etape } = ctx;
    await verifier("S19.1", async () => {
      const hugo = etat.hugo;
      if (!hugo?.appareilId || !etat.appairageHugoTel) throw new NonVerifiable("Le téléphone n'a pas été relié au profil de Hugo (S15) : pas d'appairage récent à éprouver.");
      if (etat.resteProprietaire) throw new NonVerifiable("Le mode Renforcé n'a pas pu être retiré après S18 : l'appli ne peut plus être relancée proprement.");
      const tempsJeu = async () => Number((await base.lignes(`select coalesce(sum(total_foreground_ms), 0)::bigint as ms from public.usage_daily where device_id = '${hugo.appareilId}' and package_name = '${JEU}'`))[0].ms);

      await tel.accueil();
      await tel.shell(`am force-stop ${JEU}`, { tolere: true });   // aucune session de jeu ouverte au redémarrage
      etape("comportement normal d'Android rétabli (correction de l'historique au changement d'heure), redémarrage");
      await tel.shell("su 0 setprop persist.debug.time_correction true", { tolere: true });
      if ((await tel.shell("getprop persist.debug.time_correction", { tolere: true })).trim() === "false") throw new NonVerifiable("Impossible de rétablir le comportement normal d'Android sur cette image.");
      await tel.redemarrer();
      await ctx.reprendreJournalSysteme?.();
      await tel.relancerAppli();
      await jusqua(() => notificationSupervision(tel), { delai: 30_000, quoi: "la supervision après le redémarrage" });
      await tel.accueil();

      // Collecte de référence, sans changement d'heure.
      const collecter = async () => {
        const t = await base.maintenant();
        await tel.relancerAppli();
        await jusqua(async () => (await base.compter("public.device_status", `device_id = '${hugo.appareilId}' and created_at > '${t}' and battery_level is not null`)) > 0, { delai: 90_000, pas: 3_000, quoi: "une collecte complète" });
        await dormir(4_000);
        await tel.accueil();
      };
      await collecter();
      const avant = await tempsJeu();
      // Témoin : sans changer l'heure, une seconde collecte ne change rien.
      await collecter();
      const temoin = await tempsJeu();
      if (Math.abs(temoin - avant) > 1_000) throw new NonVerifiable(`Le temps de jeu varie sans changement d'heure (${avant} → ${temoin} ms) : mesure instable.`);
      const jourAvant = await tel.jour();

      // Avance de l'heure : un peu plus que le temps écoulé depuis l'appairage de Hugo. Le
      // jeu ouvert juste AVANT cet appairage (S15) se retrouve alors daté d'après.
      const ecoule = (await tel.secondes()) - etat.appairageHugoTel;
      const minutes = Math.ceil(ecoule / 60) + 10;
      etape(`l'heure du téléphone est avancée de ${minutes} minutes`);
      await tel.avancerHorloge(minutes);
      await dormir(10_000);   // la supervision note l'heure nouvelle avant la collecte (sinon une « coupure » masquerait l'effet)
      await collecter();
      const trace = (await tel.shell("logcat -d | grep -i 'Time changed in UsageStats' | tail -1", { tolere: true })).trim();
      if (!trace) throw new NonVerifiable("Android n'a pas signalé de correction de l'historique d'usage : l'essai ne prouve rien.");
      if ((await tel.jour()) !== jourAvant) throw new NonVerifiable("L'avance d'heure a changé de jour : mesure non comparable.");
      const apres = await tempsJeu();
      const gain = Math.round((apres - avant) / 1000);
      exiger(gain <= 3, `Après une avance de ${minutes} min de l'heure, ${gain} s de jeu qui n'auraient jamais dû remonter (avant l'appairage de Hugo ou pendant une coupure de la supervision) arrivent chez le parent ; le jeu n'a pas été ouvert entre-temps.${trace ? ` Android : « ${trace.replace(/\s+/g, " ").slice(-90)} ».` : ""}`);
      return `Heure avancée de ${minutes} min : le temps de jeu remonté reste ${Math.round(apres / 1000)} s (aucun usage d'avant l'appairage).`;
    });
  },
};
