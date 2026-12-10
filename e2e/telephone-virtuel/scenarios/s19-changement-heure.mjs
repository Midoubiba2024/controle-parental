import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, dormir, NonVerifiable } from "../lib/outils.mjs";
import { exiger, notificationSupervision, refuserSiDemande } from "./commun.mjs";

/**
 * Invariant (c) : rien d'avant l'appairage. Quand l'heure du téléphone change, Android
 * re-date tout l'historique d'usage du même écart ; l'heure d'appairage mémorisée par
 * l'appli, elle, ne bouge pas. Une avance d'horloge peut donc faire passer de l'usage
 * d'AVANT l'appairage pour de l'usage d'après. Le reste du parcours ne change jamais
 * l'heure ; ce scénario, en dernier, l'avance comme le ferait l'enfant.
 */
export default {
  id: "S19",
  titre: "Changement d'heure après l'appairage",
  fonctions: {
    "S19.1": "Après une avance de l'heure du téléphone, le temps d'écran d'avant l'appairage (ou d'une coupure) ne remonte pas",
    "S19.2": "Heure reculée PENDANT une coupure de la supervision : le jeu joué pendant la coupure, re-daté par Android, ne remonte pas (LOT 21)",
  },

  async executer(ctx) {
    const { tel, base, verifier, etat, etape, journal } = ctx;
    await verifier("S19.1", async () => {
      const hugo = etat.hugo;
      if (!hugo?.appareilId || !etat.appairageHugoTel) throw new NonVerifiable("Le téléphone n'a pas été relié au profil de Hugo (S15) : pas d'appairage récent à éprouver.");
      if (etat.resteProprietaire) throw new NonVerifiable("Le mode Renforcé n'a pas pu être retiré après S18 : l'appli ne peut plus être relancée proprement.");
      const tempsJeu = async () => Number((await base.lignes(`select coalesce(sum(total_foreground_ms), 0)::bigint as ms from public.usage_daily where device_id = '${hugo.appareilId}' and package_name = '${JEU}'`))[0].ms);

      await tel.accueil();
      await tel.shell(`am force-stop ${JEU}`, { tolere: true });   // aucune session de jeu ouverte pendant la mesure
      if ((await tel.shell("getprop persist.debug.time_correction", { tolere: true })).trim() === "false") throw new NonVerifiable("La correction de l'historique au changement d'heure est désactivée sur ce téléphone virtuel : l'essai ne ressemblerait pas à un vrai téléphone.");
      await tel.relancerAppli();
      await jusqua(() => notificationSupervision(tel), { delai: 30_000, quoi: "la supervision visible avant la mesure" });
      await tel.accueil();

      // Relecture du LOT 21 (constat 20) : après un redémarrage NON clos, l'appli suppose le
      // pire (plancher au premier constat du démarrage) — ce plancher, postérieur à
      // l'appairage, masquerait la borne d'appairage éprouvée ici. Les redémarrages du
      // parcours sont propres (Telephone.redemarrer) : on le vérifie par une trace POSITIVE,
      // lue dans le journal système enregistré en continu sur l'hôte (le logcat du téléphone
      // est vidé par S14). Sans trace : rien n'est prouvé (non vérifiable, jamais un succès).
      if (tel.redemarragesBrutaux > 0) throw new NonVerifiable(`${tel.redemarragesBrutaux} redémarrage(s) du parcours ont dû passer par « adb reboot » (aucune extinction propre) : la borne d'appairage ne peut pas être éprouvée.`);
      const fichier = join(tel.dossier, "journaux", "logcat.txt");
      const ancrages = existsSync(fichier)
        ? readFileSync(fichier, "utf8").split("\n").filter((l) => /Horloge/.test(l) && /nouvel ancrage/.test(l))
        : [];
      const horloge = ancrages.at(-1)?.replace(/\s+/g, " ") ?? "";
      if (!horloge) throw new NonVerifiable("Aucune trace « Horloge » de redémarrage dans le journal système : impossible de prouver que le dernier redémarrage a été clos proprement.");
      exiger(/clos proprement/.test(horloge), `Le dernier redémarrage n'a pas été clos proprement (l'appli suppose le pire) : la borne d'appairage ne peut pas être éprouvée. Journal : « ${horloge.slice(-200)} ».`);
      journal(`      dernier redémarrage : « ${horloge.slice(-120)} »`);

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
      await tel.shell("logcat -c", { tolere: true });   // seule une trace de CETTE avance d'heure comptera
      await tel.avancerHorloge(minutes);
      await dormir(10_000);   // la supervision note l'heure nouvelle avant la collecte (sinon une « coupure » masquerait l'effet)
      await collecter();
      // UsageStatsService (Android 14 et 15) : « Time changed in by <n> seconds » (préfixé de l'utilisateur).
      const trace = (await tel.shell("logcat -d -b main,system | grep -i -E 'Time changed (in )?(by|UsageStats)' | tail -1", { tolere: true })).trim();
      if (!trace) throw new NonVerifiable("Android n'a pas signalé de correction de l'historique d'usage : l'essai ne prouve rien.");
      if ((await tel.jour()) !== jourAvant) throw new NonVerifiable("L'avance d'heure a changé de jour : mesure non comparable.");
      const apres = await tempsJeu();
      const gain = Math.round((apres - avant) / 1000);
      // Ce que l'appli a mesuré (ClockRebase) : le décalage signalé au parent, et sa trace sans contenu.
      const [etatHeure] = await base.lignes(`select clock_shift_minutes as m from public.device_status where device_id = '${hugo.appareilId}' order by created_at desc limit 1`);
      const mesure = etatHeure?.m ?? null;
      const traceAppli = (await tel.shell("logcat -d -b main -s Horloge:I | tail -6", { tolere: true })).trim().replace(/\s+/g, " ").slice(-500);
      journal(`      décalage signalé au parent : ${mesure ?? "aucun"} min ; trace « Horloge » : ${traceAppli || "(aucune)"}`);
      exiger(gain <= 3, `Après une avance de ${minutes} min de l'heure, ${gain} s de jeu qui n'auraient jamais dû remonter (avant l'appairage de Hugo ou pendant une coupure de la supervision) arrivent chez le parent ; le jeu n'a pas été ouvert entre-temps. Décalage mesuré par l'appli : ${mesure ?? "aucun"} min ; trace : ${traceAppli || "(aucune)"}.${trace ? ` Android : « ${trace.replace(/\s+/g, " ").slice(-90)} ».` : ""}`);
      // LOT 21 : le parent voit le décalage (bandeau « heure changée »), mesuré par l'appli.
      exiger(mesure !== null && Math.abs(mesure - minutes) <= 2, `Le décalage d'heure signalé au parent vaut ${mesure ?? "rien"} au lieu d'environ ${minutes} min. Trace : ${traceAppli || "(aucune)"}.`);
      return `Heure avancée de ${minutes} min : le temps de jeu remonté reste ${Math.round(apres / 1000)} s (aucun usage d'avant l'appairage ; redémarrages clos : ${/clos proprement/.test(horloge) ? "oui" : "aucune trace"}).`;
    });

    // LOT 21 — cas relevé en revue : le changement d'heure survient PENDANT une coupure en
    // cours. Le jeu joué pendant la coupure, re-daté par Android 3 minutes plus tôt, tombe
    // juste avant le début (reculé) de la coupure : sans le correctif (ClockRebase), il
    // remonte chez le parent.
    await verifier("S19.2", async () => {
      const hugo = etat.hugo;
      if (!hugo?.appareilId) throw new NonVerifiable("Le téléphone n'est pas relié au profil de Hugo : pas de coupure à éprouver.");
      const tempsJeu = async () => Number((await base.lignes(`select coalesce(sum(total_foreground_ms), 0)::bigint as ms from public.usage_daily where device_id = '${hugo.appareilId}' and package_name = '${JEU}'`))[0].ms);
      const collecter = async () => {
        const t = await base.maintenant();
        await tel.relancerAppli();
        await refuserSiDemande(tel);
        await jusqua(async () => (await base.compter("public.device_status", `device_id = '${hugo.appareilId}' and created_at > '${t}' and battery_level is not null`)) > 0, { delai: 90_000, pas: 3_000, quoi: "une collecte complète" });
        await dormir(4_000);
        await tel.accueil();
      };
      await collecter();
      const avant = await tempsJeu();
      const jourAvant = await tel.jour();
      etape("coupure : l'enfant retire les notifications de l'appli, puis joue 20 secondes");
      await tel.shell(`pm revoke ${APPLI} android.permission.POST_NOTIFICATIONS`);
      let trace = "";
      try {
        await jusqua(async () => !(await notificationSupervision(tel)), { delai: 20_000, quoi: "la disparition de la notification de supervision" });
        await dormir(8_000);   // la boucle constate la coupure
        await tel.lancerJeu();
        await dormir(20_000);
        await tel.shell(`am force-stop ${JEU}`, { tolere: true });
        await tel.accueil();
        etape("pendant la coupure, l'heure du téléphone est reculée de 3 minutes");
        await tel.shell("logcat -c", { tolere: true });
        await tel.reglerHorloge((await tel.secondes()) - 180);
        await dormir(10_000);
        trace = (await tel.shell("logcat -d -b main,system | grep -i -E 'Time changed (in )?(by|UsageStats)' | tail -1", { tolere: true })).trim();
      } finally {
        etape("l'enfant réautorise les notifications (fin de la coupure)");
        await tel.shell(`pm grant ${APPLI} android.permission.POST_NOTIFICATIONS`, { tolere: true });
      }
      await collecter();
      await collecter();
      await tel.capture("heure-reculee-pendant-coupure", "Heure reculée pendant une coupure : la collecte qui suit");
      if (!trace) throw new NonVerifiable("Android n'a pas signalé de correction de l'historique d'usage : l'essai ne prouve rien.");
      if ((await tel.jour()) !== jourAvant) throw new NonVerifiable("Le recul d'heure a changé de jour : mesure non comparable.");
      const apres = await tempsJeu();
      const gain = Math.round((apres - avant) / 1000);
      const traceAppli = (await tel.shell("logcat -d -b main -s Horloge:I | tail -6", { tolere: true })).trim().replace(/\s+/g, " ").slice(-500);
      journal(`      trace « Horloge » : ${traceAppli || "(aucune)"}`);
      exiger(gain <= 3, `Heure reculée de 3 min pendant une coupure : ${gain} s de jeu joué PENDANT la coupure arrivent chez le parent. Trace de l'appli : ${traceAppli || "(aucune)"}.`);
      return `Jeu joué pendant la coupure, heure reculée de 3 min : aucun temps de jeu remonté (${Math.round(apres / 1000)} s au total, inchangé).`;
    });
  },
};
