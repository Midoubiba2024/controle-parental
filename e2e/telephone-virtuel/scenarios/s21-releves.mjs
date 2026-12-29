import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, dormir, NonVerifiable } from "../lib/outils.mjs";
import { motifAppli as M, texteAppli as T } from "../lib/textes.mjs";
import { exiger, commander, etatCommande, STATUTS_FINAUX, ouvrirEtAttendrePause, ouvrirSansPause, notificationSupervision, refuserSiDemande, attendreEcranPrincipal, ouvrirOnglet } from "./commun.mjs";

// LOT 17 (#40, #37) — fréquence des relevés réglable, « Actualiser maintenant »,
// envois immédiats sur changement d'autorisation, règles appliquées en < 15 s.
export default {
  id: "S21",
  titre: "Relevés : fréquence choisie, « Actualiser maintenant », envois immédiats",
  fonctions: {
    "S21.1": "Fréquence réglée à 1 minute : le téléphone l'accuse, un nouveau relevé arrive en 90 secondes au plus, puis chaque minute",
    "S21.2": "L'enfant voit la fréquence des relevés et l'heure du dernier envoi dans « Mes données »",
    "S21.3": "« Actualiser maintenant » : relevé complet reçu en 30 secondes au plus (fréquence 60 min)",
    "S21.4": "Autorisation retirée puis remise : l'état de l'appareil est à jour chez le parent en 30 secondes au plus",
    "S21.5": "Accès au temps d'écran redonné : relevé COMPLET immédiat, pas seulement l'autorisation",
    "S21.6": "Fréquence de 60 min : les commandes (message du parent) arrivent toujours en moins de 30 secondes",
    "S21.7": "Règle modifiée par le parent écran éteint : appliquée en moins de 15 secondes (écran de pause dès le réveil)",
    "S21.8": "Notifications coupées : « Actualiser maintenant » échoue avec sa raison et aucun relevé complet ne part",
    "S21.9": "Bilan de la semaine dernière : l'enfant lit les mêmes chiffres que ses parents",
    "S21.10": "Lot B1 — Réveil instantané : avec une clé VAPID configurée, l'appareil s'enregistre auprès de Google et affiche « Réveil instantané : Actif » dans « Appareil »",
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
      // Ce scénario juge la fréquence CHOISIE par le parent. Console ouverte, le relevé part de
      // toute façon chaque minute (LOT 30, jugé par S31) : elle est quittée le temps de l'essai.
      etape("la console est quittée : le téléphone suit la fréquence choisie");
      await ctx.console?.page.goto("about:blank");
      await jusqua(async () => await base.compter("app.parent_watch", `child_id = '${cible.enfantId}' and live_until > now()`) === 0,
        { delai: 100_000, pas: 3_000, quoi: "la fin du mode direct (90 secondes au plus après avoir quitté la console)" });

      await verifier("S21.1", async () => {
        etape("le parent règle la fréquence des relevés à 1 minute");
        await regler(1);
        const t0 = await base.maintenant();
        const debut = Date.now();
        // Un relevé sans changement n'ajoute pas de ligne d'état : l'accusé de l'appareil
        // (device_report_state.last_report_at) fait foi.
        const etatAppareil = async () => (await base.lignes(
          `select applied_interval_min, last_report_at from public.device_report_state where device_id = '${appareil}'`))[0];
        await jusqua(async () => (await etatAppareil())?.applied_interval_min === 1, { delai: 30_000, pas: 2_000, quoi: "l'accusé de la fréquence d'une minute" });
        const accuse = Math.round((Date.now() - debut) / 1000);
        const releve = async (depuis) => { const e = await etatAppareil(); return e?.last_report_at && Date.parse(e.last_report_at) > Date.parse(depuis) ? e.last_report_at : null; };
        const premier = await jusqua(() => releve(t0), { delai: 90_000, pas: 3_000, quoi: "un relevé après le passage à 1 minute" });
        const delai1 = Math.round((Date.now() - debut) / 1000);
        const second = await jusqua(() => releve(premier), { delai: 90_000, pas: 3_000, quoi: "le relevé suivant (1 minute plus tard)" });
        const ecart = Math.round((Date.parse(second) - Date.parse(premier)) / 1000);
        exiger(ecart >= 45 && ecart <= 90, `Deux relevés à ${ecart} s d'écart pour une fréquence d'une minute.`);
        const lignes = await base.compter("public.device_status", `device_id = '${appareil}' and created_at > '${t0}'`);
        return `Fréquence accusée en ${accuse} s ; premier relevé ${delai1} s après le réglage, le suivant ${ecart} s plus tard ; ${lignes} ligne(s) d'état ajoutée(s) (seulement si l'état change).`;
      });

      await verifier("S21.2", async () => {
        // LOT 16 : onglet « Mes données » (« Partagé »), carte « Dernier envoi ».
        await tel.lancerAppli();
        await attendreEcranPrincipal(tel);
        await ouvrirOnglet(tel, "mydata_title");
        const envoi = await tel.defilerJusqua(M("shared_last_upload"), { paquet: APPLI });
        const ligne = await tel.defilerJusqua(M("report_cadence_every_minute"), { paquet: APPLI });
        await tel.capture("releves-transparence", "Mes données : fréquence des relevés et dernier envoi");
        await tel.accueil();
        return `« ${ligne.texte ?? "fréquence affichée"} » — « ${envoi.texte ?? "dernier envoi affiché"} ».`;
      });

      etape("le parent repasse à 60 minutes : seuls les événements déclenchent un relevé");
      await regler(60);
      await laisserAppliquer();

      await verifier("S21.9", async () => {
        // Trois jours fictifs de la semaine dernière : 1 h, 2 h et 3 h de jeu (moyenne 2 h).
        // Un lundi matin (0 h–13 h Paris), le fuseau choisi pour l'émulateur peut encore être
        // au dimanche : l'usage réel des scénarios précédents tombe alors dans la semaine
        // dernière (heure de Paris) et fausse la moyenne. On le met de côté le temps de l'essai.
        const semaine = "date_trunc('week', (now() at time zone 'Europe/Paris'))::date - 7";
        const jours = `public.usage_daily where device_id = '${appareil}' and package_name = 'com.exemple.bilan'`;
        const deplaces = (await base.lignes(
          `select id from public.usage_daily
            where child_id = '${cible.enfantId}' and day between (${semaine}) and (${semaine}) + 6
              and package_name <> 'com.exemple.bilan'`)).map((r) => r.id);
        if (deplaces.length) {
          const ids = deplaces.map((id) => `'${id}'`).join(",");
          await base.executer(`update public.usage_daily set day = day - 21 where id in (${ids})`);
        }
        await base.executer(`insert into public.usage_daily (family_id, child_id, device_id, day, package_name, app_label, total_foreground_ms)
          select '${cible.familleId}', '${cible.enfantId}', '${appareil}', (${semaine}) + n, 'com.exemple.bilan', 'Jeu du bilan', n * 3600000 from generate_series(1, 3) n`);
        try {
          const bilan = await parent.rest("rpc/week_summary", { methode: "POST", corps: { p_child: cible.enfantId } });
          exiger(bilan?.avg_ms === 7_200_000, `Bilan inattendu chez le parent : ${JSON.stringify(bilan)}`);
          await tel.accueil();
          await tel.lancerAppli();
          await attendreEcranPrincipal(tel);
          await ouvrirOnglet(tel, "mydata_title");
          const ligne = await tel.defilerJusqua(M("week_top_app"), { paquet: APPLI });
          exiger(ligne.texte.includes("Jeu du bilan"), `Ligne inattendue : ${ligne.texte}`);
          await tel.capture("bilan-semaine", "Mes données : le bilan de la semaine, le même que chez les parents");
          return `L'enfant lit « ${ligne.texte} » ; moyenne de 2 h par jour chez le parent.`;
        } finally {
          await base.executer(`delete from ${jours}`);
          if (deplaces.length) {
            const ids = deplaces.map((id) => `'${id}'`).join(",");
            await base.executer(`delete from public.usage_daily u where u.id in (${ids}) and exists (
              select 1 from public.usage_daily x
               where x.child_id = u.child_id and x.device_id = u.device_id
                 and x.day = u.day + 21 and x.package_name = u.package_name)`);
            await base.executer(`update public.usage_daily set day = day + 21 where id in (${ids})`);
          }
          await tel.accueil();
        }
      });

      await verifier("S21.3", async () => {
        const t0 = await base.maintenant();
        const debut = Date.now();
        const commande = await commander(ctx, cible, "refresh_report", {}, { delai: 30_000 });
        const duree = Math.round((Date.now() - debut) / 1000);
        exiger(commande.resultat === "report_sent", `Compte rendu inattendu : ${commande.resultat}`);
        const ligne = (await complets(t0))[0];
        exiger(ligne, "Le téléphone dit avoir envoyé son relevé, mais aucun état complet n'est arrivé.");
        return `Commande « Actualiser maintenant » exécutée en ${duree} s ; relevé complet reçu (batterie, autorisations).`;
      });

      await verifier("S21.4", async () => {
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

      await verifier("S21.5", async () => {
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

      await verifier("S21.6", async () => {
        const debut = Date.now();
        const commande = await commander(ctx, cible, "message", { message: "À table, Léa !" }, { delai: 30_000 });
        exiger(commande.statut === "acked", `Message : ${commande.statut}`);
        await tel.shell(`cmd notification cancel_all ${APPLI}`, { tolere: true });
        return `Message du parent affiché en ${Math.round((Date.now() - debut) / 1000)} s alors que les relevés sont réglés à 60 min.`;
      });

      await verifier("S21.7", async () => {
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
      await ouvrirSansPause(tel, { duree: 8_000 }).catch((e) => ctx.journal(`      !! après S21.7 : ${e.message}`));
      await tel.accueil();

      await verifier("S21.8", async () => {
        etape("l'enfant coupe les notifications de l'appli, puis le parent appuie sur « Actualiser maintenant »");
        const t0 = await base.maintenant();
        await tel.shell(`pm revoke ${APPLI} android.permission.POST_NOTIFICATIONS`);
        try {
          // L'appli est arrêtée par Android au retrait de l'autorisation : l'enfant la rouvre
          // (et refuse la demande de notifications) — la supervision tourne, mais invisible.
          await tel.relancerAppli();
          await refuserSiDemande(tel);
          await tel.accueil();
          await dormir(5_000);
          const commande = await commander(ctx, cible, "refresh_report", {},
            { delai: 60_000, issuesAttendues: ["supervision_not_visible", "supervision_stopped"] });
          exiger(commande.statut === "failed", `« Actualiser maintenant » sans notification : ${commande.statut} (${commande.resultat}) au lieu d'un échec.`);
          const pleins = (await complets(t0)).length;
          exiger(pleins === 0, `${pleins} relevé(s) complet(s) envoyé(s) sans notification de supervision visible.`);
          const [reduite] = await base.lignes(`select perm_notifications from public.device_status where device_id = '${appareil}' and created_at > '${t0}' and battery_level is null order by created_at desc limit 1`);
          return `Échec rapporté au parent (« ${commande.resultat} ») ; aucun relevé complet${reduite ? ", seul l'état des autorisations est parti (notifications : coupées)" : ""}.`;
        } finally {
          etape("l'enfant réautorise les notifications");
          await tel.shell(`pm grant ${APPLI} android.permission.POST_NOTIFICATIONS`, { tolere: true });
          await tel.relancerAppli();
          await jusqua(() => notificationSupervision(tel), { delai: 30_000, quoi: "le retour de la notification de supervision" })
            .catch((e) => ctx.journal(`      !! après S21.8 : ${e.message}`));
          await tel.accueil();
        }
      });
      await verifier("S21.10", async () => {
        const avant = (await base.lignes("select function_url, vapid_public_key, push_enabled from app.push_config where id"))[0];
        // Clé publique VAPID P-256 fictive (65 octets non compressés, base64url) pour vérifier l'enregistrement FCM embarqué.
        const vapidTest = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
        await base.executer(`update app.push_config
           set function_url = coalesce(function_url, 'https://exemple.supabase.co/functions/v1/push-send'),
               vapid_public_key = '${vapidTest}',
               push_enabled = true
         where id`);
        try {
          await tel.accueil();
          await tel.relancerAppli();
          await attendreEcranPrincipal(tel);
          await ouvrirOnglet(tel, "nav_settings");
          await tel.defilerJusqua(T("settings_wake_label"), { paquet: APPLI });
          const fin = await jusqua(async () => {
            const jetons = await base.lignes(`select endpoint from public.device_push_tokens where device_id = '${appareil}' and provider = 'webpush' limit 1`);
            const textes = (await tel.lireEcran()).filter((e) => e.paquet === APPLI).map((e) => e.texte);
            if (jetons.length > 0 && textes.some((t) => t === T("settings_wake_active"))) {
              return { ok: true, endpoint: jetons[0].endpoint };
            }
            if (textes.some((t) => t === T("settings_wake_unavailable"))) {
              const raison = textes.find((t) => /secours/i.test(t)) ?? "indisponible";
              return { ok: false, raison };
            }
            return null;
          }, { delai: 35_000, pas: 2_000, quoi: "l'état du réveil instantané dans Appareil" }).catch(() => null);
          await tel.capture("reveil-instantane", "Appareil : état du réveil instantané (Lot B1)");
          if (!fin) {
            throw new NonVerifiable("Réveil instantané encore « En cours… » après 35 s sur l'émulateur CI (services Google Play sans réponse FCM dans ce réseau).");
          }
          if (!fin.ok) {
            throw new NonVerifiable(`Réveil instantané « Indisponible » sur l'émulateur CI : ${fin.raison}`);
          }
          exiger(/^https:\/\/(fcm\.googleapis\.com|jmt17\.google\.com)\//.test(fin.endpoint), `Endpoint inattendu : ${fin.endpoint}`);
          return `« ${T("settings_wake_label")} : ${T("settings_wake_active")} » affiché et abonnement Google enregistré en base (${fin.endpoint.slice(0, 42)}…).`;
        } finally {
          await base.executer(`delete from public.device_push_tokens where device_id = '${appareil}' and provider = 'webpush'`).catch(() => {});
          if (avant) {
            const fn = avant.function_url ? `'${avant.function_url.replace(/'/g, "''")}'` : "null";
            const vk = avant.vapid_public_key ? `'${avant.vapid_public_key.replace(/'/g, "''")}'` : "null";
            await base.executer(`update app.push_config set function_url = ${fn}, vapid_public_key = ${vk}, push_enabled = ${avant.push_enabled ? "true" : "false"} where id`).catch(() => {});
          }
          await tel.accueil();
        }
      });
    } finally {
      // Retour au défaut (15 min) pour les scénarios suivants.
      await regler(15).catch(() => {});
      await ctx.console?.page.goto(ctx.console.adresse);
      // Aucune commande laissée en suspens.
      const ouvertes = await base.lignes(`select id from public.commands where device_id = '${appareil}' and status::text in ('pending','delivered')`);
      for (const { id } of ouvertes) {
        const e = await etatCommande(base, id);
        if (!STATUTS_FINAUX.includes(e.statut)) ctx.journal(`      commande encore ouverte après S21 : ${id} (${e.statut})`);
      }
    }
  },
};
