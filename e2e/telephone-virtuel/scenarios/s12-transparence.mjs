import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, dormir } from "../lib/outils.mjs";
import { collecteComplete, exiger, notificationSupervision, refuserSiDemande, cibleActive } from "./commun.mjs";
import { declencherSos, cloreSos } from "./s10-sos.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, egal, estTexte, existe } from "../lib/textes.mjs";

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

  async executer(ctx) {
    const { tel, base, verifier, etat, etape } = ctx;
    const cible = cibleActive(etat);
    const parent = etat.parent;
    const tempsJeu = async () => Number((await base.lignes(`select coalesce(sum(total_foreground_ms), 0)::bigint as ms from public.usage_daily where device_id = '${cible.appareilId}' and package_name = '${JEU}'`))[0].ms);
    const collecter = async () => {
      await collecteComplete(ctx, cible.appareilId);
      await dormir(3_000);
      await tel.accueil();
    };

    await verifier("S12.1", async () => {
      await tel.accueil();
      await tel.ouvrirVolet();
      const [ligne] = await tel.chercher(T("supervision_notification_title"));
      exiger(ligne, "La notification de supervision n'est pas dans le volet.");
      const { largeur } = await tel.taille();
      await tel.shell(`input swipe ${Math.round(largeur * 0.2)} ${ligne.y} ${Math.round(largeur * 0.95)} ${ligne.y} 200`);
      await dormir(1_000);
      await tel.fermerVolet();
      await dormir(6_000);
      const n = await jusqua(() => notificationSupervision(tel), { delai: 15_000, quoi: "la notification de supervision après le balayage" });
      return `Après un balayage par l'enfant, « ${n.titre} » est toujours affichée.`;
    });

    // La localisation est accordée ici aussi (S09 le fait dans le parcours complet) : sans elle, « aucune
    // position pendant la coupure » (S12.4) ne prouverait rien, et le SOS n'aurait aucune position à joindre (S12.5).
    for (const p of ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "ACCESS_BACKGROUND_LOCATION"]) await tel.shell(`pm grant ${APPLI} android.permission.${p}`, { tolere: true });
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
        await tel.attendreTexte(M("notifications_off_banner"), { paquet: APPLI, delai: 25_000 });
        await tel.capture("notifications-coupees", "Notifications coupées : un bandeau explique à l'enfant comment rétablir la supervision");
        exiger(await tel.visible(T("notifications_off_button"), { paquet: APPLI }), "Le bouton vers les réglages n'est pas proposé.");
        exiger(!(await notificationSupervision(tel)), "La notification de supervision est encore listée alors que les notifications sont coupées.");
        return `Bandeau « ${T("notifications_off_banner")} » avec un bouton vers les réglages.`;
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
        const interdits = { ...lignes, device_status: complets };
        const fautifs = Object.entries(interdits).filter(([, n]) => n > 0).map(([t, n]) => `${t} : ${n}`);
        exiger(fautifs.length === 0, `Données collectées sans notification de supervision visible — ${fautifs.join(", ")}`);
        return "15 s de jeu, une notification inquiétante, une demande « Où es-tu ? » et une réouverture de l'appli : aucune ligne de temps d'écran, d'état complet, de position ni de signal.";
      });

      await verifier("S12.5", async () => {
        const t2 = await base.maintenant();
        await declencherSos(tel);
        try {
          await jusqua(async () => (await base.lignes(`select id from public.sos_events where device_id = '${cible.appareilId}' and created_at > '${t2}'`))[0], { delai: 20_000, quoi: "l'alerte SOS dans la base" });
          // Le SOS doit garder sa position même sans supervision visible (seule exception à l'invariant b).
          const positions = await jusqua(async () => { const n = await base.compter("public.location_fixes", `device_id = '${cible.appareilId}' and source = 'sos' and created_at > '${t2}'`); return n >= 1 ? n : null; },
            { delai: 40_000, pas: 3_000, quoi: "une position SOS en direct pendant la coupure" });
          return `Même sans notification de supervision, l'alerte SOS arrive chez le parent avec ${positions} position(s) en direct.`;
        } finally {
          await cloreSos(etat, base, cible.appareilId);
          await tel.accueil();
        }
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
      // La notification inquiétante reçue PENDANT la coupure ne doit pas être analysée après coup.
      const tardifs = await base.compter("public.safety_signals", `device_id = '${cible.appareilId}' and created_at > '${t0}'`);
      exiger(tardifs === 0, `${tardifs} signal(s) de bien-être émis après la coupure pour une notification reçue pendant celle-ci.`);
      await tel.shell(`am start -n fr.controleparental.essais.jeufictif/fr.controleparental.essais.jeufictif.JeuFictifActivity --ez annuler true --ei numero 31`, { tolere: true });
      // Témoin : 15 s de jeu APRÈS le rétablissement remontent bien. Sans lui, « temps de jeu
      // inchangé » ne prouverait rien (une collecte en panne donnerait le même chiffre).
      // La supervision est relancée une minute après la partie (voir Telephone.collecterApres).
      await tel.lancerJeu();
      await dormir(15_000);
      await tel.accueil();
      await tel.collecterApres(Date.now());
      const temoin = await jusqua(async () => { const v = await tempsJeu(); return v - apres >= 8_000 ? v : null; },
        { delai: 75_000, pas: 3_000, quoi: "le temps de jeu joué APRÈS le rétablissement (témoin)" });
      exiger(temoin - apres <= 25_000, `Le témoin remonte ${Math.round((temoin - apres) / 1000)} s pour 15 s jouées : le temps de jeu de la coupure a été rattrapé.`);
      await tel.accueil();
      return `« ${n.titre} » de nouveau visible ; les 15 s de jeu de la coupure ne sont pas rattrapées (temps de jeu inchangé à ${Math.round(apres / 1000)} s), alors que 15 s jouées après le rétablissement remontent bien (${Math.round(apres / 1000)} → ${Math.round(temoin / 1000)} s).`;
    });
  },
};
