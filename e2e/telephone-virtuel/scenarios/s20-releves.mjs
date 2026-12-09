import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, dormir } from "../lib/outils.mjs";
import { motifAppli as M } from "../lib/textes.mjs";
import { exiger, commander, etatCommande, STATUTS_FINAUX, ouvrirEtAttendrePause, ouvrirSansPause } from "./commun.mjs";

// LOT 17 (#40, #37) — fréquence des relevés réglable, « Actualiser maintenant »,
// envois immédiats sur changement d'autorisation, règles appliquées en < 15 s.
export default {
  id: "S20",
  titre: "Relevés : fréquence choisie, « Actualiser maintenant », envois immédiats",
  fonctions: {
    "S20.1": "Fréquence réglée à 1 minute : un nouveau relevé complet arrive en 90 secondes au plus, puis chaque minute",
    "S20.2": "L'enfant voit la fréquence des relevés et l'heure du dernier envoi dans « Mes données »",
    "S20.3": "« Actualiser maintenant » : relevé complet reçu en 30 secondes au plus (fréquence 60 min)",
    "S20.4": "Autorisation retirée puis remise : l'état de l'appareil est à jour chez le parent en 30 secondes au plus",
    "S20.5": "Accès au temps d'écran redonné : relevé COMPLET immédiat, pas seulement l'autorisation",
    "S20.6": "Fréquence de 60 min : les commandes (message du parent) arrivent toujours en moins de 30 secondes",
    "S20.7": "Règle modifiée par le parent écran éteint : appliquée en moins de 15 secondes (écran de pause dès le réveil)",
  },

  async executer(ctx) {
    const { tel, base, verifier, etat, etape } = ctx;
    const cible = { ...etat.lea, paquet: JEU };
    const parent = etat.parent;
    const appareil = cible.appareilId;
    // Relevés COMPLETS (batterie connue) arrivés après `depuis`, du plus ancien au plus récent.
    const complets = (depuis) => base.lignes(
      `select captured_at, created_at, perm_usage_access, perm_overlay from public.device_status
        where device_id = '${appareil}' and created_at > '${depuis}' and battery_level is not null order by created_at`);
    const regler = (minutes) => parent.rpc("set_report_interval", { p_child: cible.enfantId, p_minutes: minutes });
    // Le téléphone relit la fréquence à chaque relève des commandes (~15 s).
    const laisserAppliquer = () => dormir(20_000);

    try {
      await verifier("S20.1", async () => {
        etape("le parent règle la fréquence des relevés à 1 minute");
        await regler(1);
        const t0 = await base.maintenant();
        const debut = Date.now();
        const premier = await jusqua(async () => (await complets(t0))[0], { delai: 90_000, pas: 3_000, quoi: "un relevé complet après le passage à 1 minute" });
        const delai1 = Math.round((Date.now() - debut) / 1000);
        const second = await jusqua(async () => (await complets(premier.created_at))[0], { delai: 90_000, pas: 3_000, quoi: "le relevé suivant (1 minute plus tard)" });
        const ecart = Math.round((Date.parse(second.created_at) - Date.parse(premier.created_at)) / 1000);
        exiger(ecart >= 45 && ecart <= 90, `Deux relevés à ${ecart} s d'écart pour une fréquence d'une minute.`);
        return `Premier relevé ${delai1} s après le réglage, le suivant ${ecart} s plus tard.`;
      });

      await verifier("S20.2", async () => {
        await tel.lancerAppli();
        const ligne = await tel.defilerJusqua(M("report_cadence_every_minute"), { paquet: APPLI });
        const envoi = await tel.defilerJusqua(M("report_cadence_last_today"), { paquet: APPLI });
        await tel.capture("releves-transparence", "Mes données : fréquence des relevés et dernier envoi");
        await tel.accueil();
        return `« ${ligne.texte ?? "fréquence affichée"} » — « ${envoi.texte ?? "dernier envoi affiché"} ».`;
      });

      etape("le parent repasse à 60 minutes : seuls les événements déclenchent un relevé");
      await regler(60);
      await laisserAppliquer();

      await verifier("S20.3", async () => {
        const t0 = await base.maintenant();
        const debut = Date.now();
        const commande = await commander(ctx, cible, "refresh_report", {}, { delai: 30_000 });
        const duree = Math.round((Date.now() - debut) / 1000);
        exiger(commande.resultat === "report_sent", `Compte rendu inattendu : ${commande.resultat}`);
        const ligne = (await complets(t0))[0];
        exiger(ligne, "Le téléphone dit avoir envoyé son relevé, mais aucun état complet n'est arrivé.");
        return `Commande « Actualiser maintenant » exécutée en ${duree} s ; relevé complet reçu (batterie, autorisations).`;
      });

      await verifier("S20.4", async () => {
        const dernier = async (depuis, champ, valeur) => (await base.lignes(
          `select ${champ}, created_at from public.device_status where device_id = '${appareil}' and created_at > '${depuis}' and ${champ} = ${valeur} order by created_at desc limit 1`))[0];
        etape("l'autorisation « affichage par-dessus les autres applis » est retirée");
        const t0 = await base.maintenant();
        let debut = Date.now();
        await tel.shell(`appops set ${APPLI} SYSTEM_ALERT_WINDOW deny`);
        await jusqua(() => dernier(t0, "perm_overlay", false), { delai: 30_000, pas: 2_000, quoi: "l'autorisation retirée chez le parent" });
        const retrait = Math.round((Date.now() - debut) / 1000);
        etape("l'autorisation est remise");
        const t1 = await base.maintenant();
        debut = Date.now();
        await tel.shell(`appops set ${APPLI} SYSTEM_ALERT_WINDOW allow`);
        await jusqua(() => dernier(t1, "perm_overlay", true), { delai: 30_000, pas: 2_000, quoi: "l'autorisation remise chez le parent" });
        const remise = Math.round((Date.now() - debut) / 1000);
        return `Retrait vu par le parent en ${retrait} s, remise en ${remise} s (fréquence des relevés : 60 min).`;
      });

      await verifier("S20.5", async () => {
        await tel.shell(`appops set ${APPLI} GET_USAGE_STATS deny`);
        await dormir(25_000);   // retrait signalé ; le prochain événement attend 20 s au plus
        const t0 = await base.maintenant();
        const debut = Date.now();
        await tel.shell(`appops set ${APPLI} GET_USAGE_STATS allow`);
        const ligne = await jusqua(async () => (await complets(t0)).find((l) => l.perm_usage_access === true),
          { delai: 30_000, pas: 2_000, quoi: "un relevé COMPLET avec l'accès au temps d'écran" });
        exiger(ligne, "Aucun relevé complet.");
        return `Relevé complet (batterie, stockage, temps d'écran) reçu ${Math.round((Date.now() - debut) / 1000)} s après l'octroi.`;
      });

      await verifier("S20.6", async () => {
        const debut = Date.now();
        const commande = await commander(ctx, cible, "message", { message: "À table, Léa !" }, { delai: 30_000 });
        exiger(commande.statut === "acked", `Message : ${commande.statut}`);
        await tel.shell(`cmd notification cancel_all ${APPLI}`, { tolere: true });
        return `Message du parent affiché en ${Math.round((Date.now() - debut) / 1000)} s alors que les relevés sont réglés à 60 min.`;
      });

      await verifier("S20.7", async () => {
        await tel.accueil();
        etape("écran éteint, le parent bloque le jeu");
        await tel.shell("input keyevent KEYCODE_SLEEP");
        await dormir(3_000);
        const debut = Date.now();
        await parent.regleAppli(cible, "block");
        try {
          await dormir(15_000);
          etape("15 s plus tard, l'enfant rallume l'écran et ouvre le jeu");
          await tel.reveiller();
          await dormir(1_000);
          await ouvrirEtAttendrePause(tel, { delai: 8_000 });
          return `Règle appliquée : écran de pause ${Math.round((Date.now() - debut) / 1000)} s après la modification (téléphone resté écran éteint 15 s).`;
        } finally {
          await parent.retirerRegleAppli(cible);
          await tel.accueil();
        }
      });

      // Le jeu se rouvre normalement (règle retirée, appliquée elle aussi en < 15 s).
      await dormir(18_000);
      await ouvrirSansPause(tel, { duree: 8_000 }).catch((e) => ctx.journal(`      !! après S20.7 : ${e.message}`));
      await tel.accueil();
    } finally {
      // Retour au défaut (15 min) pour les scénarios suivants.
      await regler(15).catch(() => {});
      // Aucune commande laissée en suspens.
      const ouvertes = await base.lignes(`select id from public.commands where device_id = '${appareil}' and status::text in ('pending','delivered')`);
      for (const { id } of ouvertes) {
        const e = await etatCommande(base, id);
        if (!STATUTS_FINAUX.includes(e.statut)) ctx.journal(`      commande encore ouverte après S20 : ${id} (${e.statut})`);
      }
    }
  },
};
