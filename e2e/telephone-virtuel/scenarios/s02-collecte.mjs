import { APPLI, JEU, VIDEO } from "../lib/telephone.mjs";
import { jusqua, dormir } from "../lib/outils.mjs";
import { exiger } from "./commun.mjs";

export default {
  id: "S02",
  titre: "Collecte : temps d'écran, applications, état de l'appareil",
  fonctions: {
    "S02.1": "Sans l'autorisation « temps d'écran », aucun temps d'écran n'est collecté et le parent voit ce qui manque",
    "S02.2": "La liste des applications installées remonte",
    "S02.3": "La collecte remonte le temps d'écran (ici : une vingtaine de secondes de jeu), et elle est programmée toutes les heures",
    "S02.4": "L'état de l'appareil remonte (batterie, stockage, autorisations accordées)",
    "S02.5": "Rien de ce qui s'est passé avant l'appairage n'est remonté",
  },

  async executer({ tel, base, verifier, etape, etat }) {
    const appareil = etat.lea.appareilId;
    const dernierEtat = async (depuis) => (await base.lignes(
      `select battery_level, storage_total_bytes, perm_usage_access, perm_overlay, perm_notifications, perm_location, created_at from public.device_status where device_id = '${appareil}'${depuis ? ` and created_at > '${depuis}'` : ""} order by created_at desc limit 1`))[0];

    await verifier("S02.1", async () => {
      let relance = false;
      let ligne = await jusqua(() => dernierEtat(), { delai: 45_000, pas: 3_000, quoi: "le premier état de l'appareil" }).catch(() => null);
      if (!ligne) {
        // La première collecte a pu partir avant l'affichage de la notification : l'enfant rouvre l'appli.
        relance = true;
        await tel.relancerAppli();
        ligne = await jusqua(() => dernierEtat(), { delai: 60_000, pas: 3_000, quoi: "le premier état de l'appareil (après réouverture de l'appli)" });
      }
      exiger(ligne.perm_usage_access === false, `L'autorisation « temps d'écran » n'a pas été accordée, mais la base indique perm_usage_access=${ligne.perm_usage_access}.`);
      exiger(ligne.perm_overlay === false, `L'autorisation « écran de pause » n'a pas été accordée, mais la base indique perm_overlay=${ligne.perm_overlay}.`);
      exiger(ligne.perm_notifications === true, "Les notifications sont autorisées, mais la base indique le contraire.");
      const usage = await base.compter("public.usage_daily", `device_id = '${appareil}'`);
      exiger(usage === 0, `${usage} ligne(s) de temps d'écran collectée(s) sans l'autorisation.`);
      return `Le parent voit : temps d'écran « non accordé », écran de pause « non accordé », notifications « accordées ». Aucune ligne de temps d'écran.${relance ? " (Après réouverture de l'appli : la toute première collecte n'était pas partie.)" : ""}`;
    });

    await verifier("S02.2", async () => {
      const applis = await jusqua(async () => {
        const l = await base.lignes(`select package_name, app_label, category, is_system from public.app_inventory where device_id = '${appareil}'`);
        return l.length ? l : null;
      }, { delai: 30_000, quoi: "la liste des applications" });
      const jeu = applis.find((a) => a.package_name === JEU);
      exiger(jeu, `Le jeu fictif n'est pas dans la liste (${applis.length} applications).`);
      exiger(jeu.app_label === "Jeu fictif", `Nom inattendu pour le jeu : « ${jeu.app_label} »`);
      exiger(!applis.some((a) => a.package_name === APPLI), "L'appli de supervision se liste elle-même.");
      return `${applis.length} applications remontées, dont « Jeu fictif » (catégorie : ${jeu.category ?? "non précisée"}).`;
    });

    etape("le parent accorde « accès aux données d'usage » et « affichage par-dessus les autres applis » (réglages Android)");
    await tel.shell(`appops set ${APPLI} GET_USAGE_STATS allow`);
    await tel.shell(`appops set ${APPLI} SYSTEM_ALERT_WINDOW allow`);
    await dormir(4_000);
    etape("l'enfant joue une vingtaine de secondes");
    await tel.lancerJeu();
    await dormir(20_000);
    await tel.accueil();
    const finJeu = Date.now();
    await dormir(3_000);
    const avant = await base.maintenant();
    let taches = [];

    await verifier("S02.3", async () => {
      // La collecte part toutes les heures, et aussitôt quand la supervision démarre (même
      // tâche). Plutôt que de changer l'heure du téléphone (ce qu'Android répercute sur tout
      // l'historique d'usage), la supervision est relancée (voir Telephone.collecterApres).
      etape("la supervision redémarre, une minute après la partie (comme au rallumage du téléphone) : collecte immédiate");
      // LOT 17 : des relevés partent aussi PENDANT la partie (accès au temps d'écran
      // accordé juste avant, fréquence choisie) — une ligne partielle peut déjà exister.
      // On juge la ligne mise à jour par la collecte qui suit la relance de la supervision.
      await tel.accueil();
      const attente = finJeu + 65_000 - Date.now();
      if (attente > 0) await dormir(attente);
      const relance = await base.maintenant();
      await tel.relancerAppli();
      await tel.accueil();
      const ligne = await jusqua(async () => (await base.lignes(
        `select total_foreground_ms, launch_count, app_label, category from public.usage_daily where device_id = '${appareil}' and package_name = '${JEU}' and greatest(created_at, updated_at) > '${relance}'`))[0],
        { delai: 75_000, pas: 3_000, quoi: "le temps d'écran du jeu remonté après la relance de la supervision" });
      const secondes = Math.round(ligne.total_foreground_ms / 1000);
      exiger(secondes >= 8 && secondes <= 50, `Temps d'écran incohérent : ${secondes} s remontées pour environ 20 s de jeu.`);
      exiger(ligne.launch_count >= 1, "Aucune ouverture comptée.");
      // La collecte horaire doit rester programmée APRÈS la collecte ponctuelle (finie, donc
      // retirée du planificateur d'Android) : sinon la tâche ponctuelle suffirait à passer.
      await dormir(5_000);
      taches = await tel.tachesPlanifiees();
      exiger(taches.length > 0, "Après la collecte immédiate, plus aucune tâche planifiée pour l'appli : la collecte horaire n'est pas programmée.");
      return `Collecte horaire programmée auprès d'Android (${taches.length} tâche(s)) ; collecte immédiate au redémarrage de la supervision : « ${ligne.app_label ?? JEU} » ${secondes} s, ${ligne.launch_count} ouverture(s).`;
    });

    await verifier("S02.4", async () => {
      const ligne = await jusqua(() => dernierEtat(avant), { delai: 60_000, pas: 3_000, quoi: "un nouvel état de l'appareil" });
      exiger(ligne.battery_level !== null && ligne.storage_total_bytes > 0, "Batterie ou stockage absents de l'état de l'appareil.");
      exiger(ligne.perm_usage_access === true && ligne.perm_overlay === true, `Autorisations accordées non reflétées : usage=${ligne.perm_usage_access}, écran de pause=${ligne.perm_overlay}.`);
      return `Batterie ${ligne.battery_level} %, stockage connu, autorisations « temps d'écran » et « écran de pause » vues comme accordées.`;
    });

    await verifier("S02.5", async () => {
      const collecte = await base.compter("public.usage_daily", `device_id = '${appareil}'`);
      exiger(collecte > 0, "Aucune collecte de temps d'écran n'a eu lieu : impossible de prouver que rien d'avant l'appairage n'est remonté.");
      const video = await base.lignes(`select total_foreground_ms, launch_count, last_used_at, day from public.usage_daily where device_id = '${appareil}' and package_name = '${VIDEO}'`);
      exiger(video.length === 0, `La vidéo regardée AVANT l'appairage apparaît dans le temps d'écran : ${JSON.stringify(video)} (appairage à ${new Date(etat.appairageTel * 1000).toISOString()}, heure du téléphone).`);
      const [{ premier }] = await base.lignes(`select extract(epoch from min(last_used_at))::bigint as premier from public.usage_daily where device_id = '${appareil}'`);
      exiger(!premier || premier >= etat.appairageTel - 10, "Une ligne de temps d'écran porte une date antérieure à l'appairage.");
      const autres = await base.collecte(appareil);
      for (const table of ["comm_events", "location_fixes", "geofence_events", "domain_events", "safety_signals"]) {
        exiger(autres[table] === 0, `${autres[table]} ligne(s) inattendue(s) dans ${table} alors que rien n'a été activé.`);
      }
      return "La « Vidéo fictive » regardée 25 s avant l'appairage n'apparaît nulle part ; aucune position, aucun appel, aucun site, aucun signal.";
    });
  },
};
