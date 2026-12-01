import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, dormir } from "../lib/outils.mjs";
import { exiger, notificationSupervision, refuserSiDemande } from "./commun.mjs";
import { declencherSos } from "./s10-sos.mjs";

export default {
  id: "S12",
  titre: "Transparence : pas de supervision invisible",
  fonctions: {
    "S12.1": "Notification de supervision balayée par l'enfant : elle reste (ou revient) à l'écran",
    "S12.2": "Notifications coupées : l'enfant voit un bandeau qui explique comment rétablir la supervision",
    "S12.3": "Notifications coupées : le parent est prévenu (« protection coupée »)",
    "S12.4": "Pendant la coupure, plus rien n'est collecté ni analysé",
    "S12.5": "Pendant la coupure, le SOS de l'enfant passe quand même",
    "S12.6": "Notifications rétablies : la supervision redevient visible, sans rattraper ce qui s'est passé pendant la coupure",
  },

  async executer({ tel, base, verifier, etat, etape }) {
    const cible = etat.hugo ?? etat.lea;
    const parent = etat.parent;
    const tempsJeu = async () => Number((await base.lignes(`select coalesce(sum(total_foreground_ms), 0)::bigint as ms from public.usage_daily where device_id = '${cible.appareilId}' and package_name = '${JEU}'`))[0].ms);
    const collecter = async () => {
      const t = await base.maintenant();
      await tel.relancerAppli();
      await jusqua(async () => (await base.compter("public.device_status", `device_id = '${cible.appareilId}' and created_at > '${t}' and battery_level is not null`)) > 0, { delai: 75_000, pas: 3_000, quoi: "une collecte complète" });
      await dormir(3_000);
      await tel.accueil();
    };

    await verifier("S12.1", async () => {
      await tel.accueil();
      await tel.ouvrirVolet();
      const [ligne] = await tel.chercher("Supervision parentale active");
      exiger(ligne, "La notification de supervision n'est pas dans le volet.");
      const { largeur } = await tel.taille();
      await tel.shell(`input swipe ${Math.round(largeur * 0.2)} ${ligne.y} ${Math.round(largeur * 0.95)} ${ligne.y} 200`);
      await dormir(1_000);
      await tel.fermerVolet();
      await dormir(6_000);
      const n = await jusqua(() => notificationSupervision(tel), { delai: 15_000, quoi: "la notification de supervision après le balayage" });
      return `Après un balayage par l'enfant, « ${n.titre} » est toujours affichée.`;
    });

    etape("collecte de référence, puis l'enfant coupe les notifications de l'appli (Réglages → Notifications)");
    await collecter();
    const avantCoupure = await tempsJeu();
    const t0 = await base.maintenant();
    await tel.shell(`pm revoke ${APPLI} android.permission.POST_NOTIFICATIONS`);
    await dormir(2_000);

    try {
      await verifier("S12.2", async () => {
        await tel.lancerAppli();
        await refuserSiDemande(tel);
        await tel.attendreTexte("Active les notifications", { paquet: APPLI, delai: 25_000 });
        await tel.capture("notifications-coupees", "Notifications coupées : un bandeau explique à l'enfant comment rétablir la supervision");
        exiger(await tel.visible("Ouvrir les réglages des notifications", { paquet: APPLI }), "Le bouton vers les réglages n'est pas proposé.");
        exiger(!(await notificationSupervision(tel)), "La notification de supervision est encore listée alors que les notifications sont coupées.");
        return "Bandeau « Active les notifications : elles indiquent que la supervision est en cours. » avec un bouton vers les réglages.";
      });

      await verifier("S12.3", async () => {
        const ligne = await jusqua(async () => (await base.lignes(
          `select perm_notifications, battery_level from public.device_status where device_id = '${cible.appareilId}' and created_at > '${t0}' and perm_notifications = false limit 1`))[0],
          { delai: 60_000, pas: 3_000, quoi: "le signalement « notifications coupées » au parent" });
        return `Le parent reçoit l'état « notifications : coupées »${ligne.battery_level === null ? ", sans aucune autre donnée (ni batterie, ni stockage)" : ""}.`;
      });

      await verifier("S12.4", async () => {
        const t1 = await base.maintenant();
        await tel.lancerJeu();
        await dormir(15_000);
        await tel.notifierDepuisJeu("Camille", "Tu habites ou exactement ZEBRE", 31);
        await tel.accueil();
        await parent.commande(cible, "locate");
        await tel.relancerAppli();          // rouvrir l'appli déclenche normalement une collecte
        await refuserSiDemande(tel);
        await dormir(40_000);
        const lignes = await base.collecte(cible.appareilId, t1);
        const complets = await base.compter("public.device_status", `device_id = '${cible.appareilId}' and created_at > '${t1}' and battery_level is not null`);
        const majUsage = await base.compter("public.usage_daily", `device_id = '${cible.appareilId}' and updated_at > '${t1}'`);
        const interdits = { ...lignes, device_status: complets, usage_daily: Math.max(lignes.usage_daily, majUsage) };
        const fautifs = Object.entries(interdits).filter(([, n]) => n > 0).map(([t, n]) => `${t} : ${n}`);
        exiger(fautifs.length === 0, `Données collectées sans notification de supervision visible — ${fautifs.join(", ")}`);
        return "15 s de jeu, une notification inquiétante, une demande « Où es-tu ? » et une réouverture de l'appli : aucune ligne de temps d'écran, d'état complet, de position ni de signal.";
      });

      await verifier("S12.5", async () => {
        const t2 = await base.maintenant();
        await declencherSos(tel);
        const alerte = await jusqua(async () => (await base.lignes(`select id from public.sos_events where device_id = '${cible.appareilId}' and created_at > '${t2}'`))[0], { delai: 20_000, quoi: "l'alerte SOS dans la base" });
        await dormir(15_000);
        const positions = await base.compter("public.location_fixes", `device_id = '${cible.appareilId}' and source = 'sos' and created_at > '${t2}'`);
        await parent.modifier("sos_events", `id=eq.${alerte.id}`, { status: "resolved", ended_at: new Date().toISOString() });
        await tel.accueil();
        return `Même sans notification de supervision, l'alerte SOS arrive chez le parent (${positions} position(s) en direct).`;
      });
    } finally {
      etape("l'enfant réautorise les notifications");
      await tel.shell(`pm grant ${APPLI} android.permission.POST_NOTIFICATIONS`, { tolere: true });
    }

    await verifier("S12.6", async () => {
      await dormir(20_000);                 // laisse se terminer la diffusion du SOS clos
      await tel.relancerAppli();
      const n = await jusqua(() => notificationSupervision(tel), { delai: 25_000, quoi: "le retour de la notification de supervision" });
      await collecter();
      const apres = await tempsJeu();
      exiger(apres - avantCoupure <= 6_000, `Le temps de jeu passé PENDANT la coupure a été remonté après coup (+${Math.round((apres - avantCoupure) / 1000)} s).`);
      const [etatAppareil] = await base.lignes(`select perm_notifications from public.device_status where device_id = '${cible.appareilId}' and battery_level is not null order by created_at desc limit 1`);
      exiger(etatAppareil.perm_notifications === true, "Le parent ne voit pas que les notifications sont rétablies.");
      return `« ${n.titre} » de nouveau visible, collecte reprise ; les 15 s de jeu de la coupure ne sont pas rattrapées (temps de jeu inchangé à ${Math.round(apres / 1000)} s).`;
    });
  },
};
