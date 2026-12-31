import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, resteAbsent, dormir, lancer, normaliser, contient } from "../lib/outils.mjs";
import { exiger, ecouteurRelie, attendreEcranPrincipal, ouvrirOnglet } from "./commun.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, egal, estTexte, existe } from "../lib/textes.mjs";

const ECOUTEUR = `${APPLI}/fr.controleparental.child.safety.SafetyNotificationListener`;
// Mot-témoin glissé dans la notification : il ne doit JAMAIS sortir du téléphone.
const TEMOIN = "ZEBRE";

/** Puce d'état de la carte bien-être, lue dans la DERNIÈRE lecture d'écran (même rangée que le titre). */
function lirePuce(tel) {
  const ETATS = ["safety_status_active", "safety_status_not_enabled", "safety_status_paused", "safety_status_needs_access"];
  return (tel.dernierEcran || []).find((e) => e.paquet === APPLI && ETATS.some((n) => egal(e.texte, n))) ?? null;
}

/**
 * Fait défiler « Mes données » jusqu'à la carte « Analyse de bien-être » ET sa puce d'état.
 * defilerJusqua s'arrête dès que le CENTRE du titre est à l'écran ; or le titre tient sur deux
 * lignes et la puce est centrée sur la rangée : selon l'endroit où s'arrête le défilement, le
 * titre est lisible alors que la puce est encore sous le bord de la zone visible. On avance alors
 * par petits pas jusqu'à voir la puce. Rend la puce (ou null) ; journalise les positions.
 */
async function carteBienEtre(tel, journal) {
  const titre = await tel.defilerJusqua(T("safety_title"), { paquet: APPLI });
  const { largeur, hauteur } = await tel.taille();
  const positions = [`titre [${titre.haut}–${titre.bas}] sur ${hauteur} px`];
  for (let pas = 0; pas < 4; pas++) {
    await tel.lireEcran();
    const puce = lirePuce(tel);
    if (puce && puce.y > hauteur * 0.12 && puce.y < hauteur * 0.9) {
      journal(`      carte bien-être : ${positions.join(" ; ")} ; puce « ${puce.texte} » [${puce.haut}–${puce.bas}] après ${pas} petit(s) défilement(s)`);
      return puce;
    }
    const t = (tel.dernierEcran || []).find((e) => e.paquet === APPLI && contient(e.texte, T("safety_title")));
    positions.push(`pas ${pas} : titre ${t ? `[${t.haut}–${t.bas}]` : "hors écran"}, puce ${puce ? `[${puce.haut}–${puce.bas}]` : "absente"}`);
    await tel.shell(`input swipe ${Math.round(largeur / 2)} ${Math.round(hauteur * 0.6)} ${Math.round(largeur / 2)} ${Math.round(hauteur * 0.45)} 400`);
    await dormir(800);
  }
  journal(`      carte bien-être : puce d'état introuvable après défilement — ${positions.join(" ; ")} ; textes : ${tel.textesComplets()}`);
  return null;
}

/** Le bouton de pause (LOT 36), ce qu'il dit, et l'heure où cela a été lu. */
async function boutonPause(tel) {
  const ecran = (await tel.lireEcran()).filter((e) => e.paquet === APPLI);
  const bouton = ecran.find((e) => e.identifiant.endsWith("pause-bouton"));
  exiger(bouton, `Le bouton de pause n'est pas à l'écran : ${tel.textesComplets()}`);
  const libelle = ecran.find((e) => e.texte && e.x > bouton.gauche && e.x < bouton.droite && e.y > bouton.haut && e.y < bouton.bas);
  return { ...bouton, libelle: libelle?.texte ?? "", luA: Date.now() };
}

/**
 * Appuie sur le bouton de pause (« Mettre en pause » ou « Reprendre l'analyse », selon `appui`) et
 * vérifie que l'appli a réagi. La page peut bouger entre la lecture
 * de l'écran et l'appui (une ligne au-dessus du bouton change, par exemple le rythme des envois quand
 * la console se ferme) : le doigt tombe alors à côté. SEUL ce cas, constaté par la nouvelle position
 * du bouton, autorise un second appui. Un bouton qui n'a pas bougé et n'a pas réagi est un défaut.
 */
async function appuyerSurPause(tel, journal, appui) {
  for (let essai = 1; ; essai++) {
    const avant = await boutonPause(tel);
    exiger(egal(avant.libelle, appui), `Le bouton dit « ${avant.libelle} » (attendu : « ${T(appui)} »).`);
    await tel.toucherPoint(avant.x, avant.y);
    const apres = await boutonPause(tel);
    if (!egal(apres.libelle, appui)) return;
    const aCote = avant.y <= apres.haut || avant.y >= apres.bas;
    const constat = `appui à ${avant.y} px, bouton lu en [${avant.haut}–${avant.bas}] avant et en [${apres.haut}–${apres.bas}] après ; textes : ${tel.textesComplets()}`;
    exiger(aCote && essai < 3, `« ${T(appui)} » n'a pas réagi : ${constat}`);
    journal(`      la page a bougé pendant l'appui, qui est tombé à côté du bouton : ${constat}`);
  }
}

/**
 * Un serveur LENT, comme avec un mauvais réseau : pendant 6 s la base n'enregistre aucune pause, et
 * pendant 12 s aucun état de l'analyse (tables fermées en écriture, rouvertes toutes seules). Rend
 * la main une fois les deux tables fermées ; `reponse` : l'heure où la pause s'enregistre enfin ;
 * `fin` : l'état de l'analyse peut partir à son tour.
 */
async function ralentirServeur(base) {
  const fermer = (table, secondes) => base.executer(`begin; lock table public.${table} in exclusive mode; select pg_sleep(${secondes}); commit;`);
  const fermees = "granted and mode = 'ExclusiveLock' and relation in ('public.privacy_pauses'::regclass, 'public.safety_status'::regclass)";
  const reponse = fermer("privacy_pauses", 6).then(() => Date.now());
  const fin = fermer("safety_status", 12);
  for (const attente of [reponse, fin]) attente.catch(() => {});   // une panne est dite par celui qui attend
  await jusqua(async () => (await base.compter("pg_locks", fermees)) === 2, { delai: 4_000, pas: 100, quoi: "le ralentissement du serveur d'essai" });
  return { reponse, fin };
}

/** L'ado (ou le parent) accorde « Accès aux notifications » dans les réglages d'Android. */
async function accorderAccesNotifications(tel) {
  await tel.shell(`cmd notification disallow_listener ${ECOUTEUR}`, { tolere: true });
  await dormir(1_000);
  await tel.shell(`cmd notification allow_listener ${ECOUTEUR}`);
  await dormir(4_000);
}

export default {
  id: "S11",
  titre: "Analyse de bien-être (profils préado et ado uniquement)",
  fonctions: {
    "S11.1": "Profil jeune enfant (Léa, 6 ans) : le serveur refuse d'activer l'analyse, et le téléphone n'analyse aucune notification",
    "S11.2": "Profil préado (Hugo, 12 ans) : une notification inquiétante produit un signal chez le parent (catégorie et gravité)",
    "S11.3": "Le texte de la notification ne quitte jamais le téléphone (ni dans la base, ni dans les échanges avec le serveur)",
    "S11.4": "L'ado voit dans son appli que l'analyse est active et peut la mettre en pause",
    "S11.5": "Pendant la pause de confidentialité, rien n'est analysé ; le parent voit seulement qu'une pause est en cours",
    "S11.6": "Quand l'ado revient sur l'onglet « Mes données » sans fermer l'appli, l'état de l'analyse affiché est à jour",
    "S11.7": "« Mettre en pause » puis « Reprendre l'analyse », serveur lent : « Envoi… » s'affiche aussitôt, un second appui ne relance rien, l'écran change moins de 5 secondes après la réponse du serveur sans attendre que l'état soit envoyé aux parents, et ceux-ci ne reçoivent aucune fausse alerte « protection coupée »",
  },

  async executer({ tel, base, verifier, etat, journal }, phase) {
    const parent = etat.parent;
    const signaux = (appareil, depuis) => base.lignes(
      `select category, severity, source_app, occurrence_count from public.safety_signals where device_id = '${appareil}' and created_at > '${depuis}'`);

    if (phase === "jeune enfant") {
      await verifier("S11.1", async () => {
        const lea = etat.lea;
        // LOT 15 (0047) : le SERVEUR refuse l'analyse pour un jeune enfant (même par l'API) :
        // elle ne peut plus être « activée par erreur ». On vérifie le refus, puis le téléphone.
        const refus = await parent.rest("safety_settings?on_conflict=child_id", {
          methode: "POST", brut: true, prefer: "resolution=merge-duplicates",
          corps: { family_id: lea.familleId, child_id: lea.enfantId, analysis_enabled: true },
        });
        exiger(refus.statut >= 400 && refus.donnees?.message === "wellbeing_not_allowed_for_profile",
          `Le serveur accepte l'analyse de bien-être pour une enfant de 6 ans (HTTP ${refus.statut} ${JSON.stringify(refus.donnees)}).`);
        await accorderAccesNotifications(tel);
        await tel.lancerAppli();
        await dormir(4_000);
        // LOT 16 : la carte vivrait dans l'onglet « Mes données » — on le parcourt en entier.
        await attendreEcranPrincipal(tel);
        await ouvrirOnglet(tel, "mydata_title");
        const carte = await tel.defilerJusqua(T("safety_title"), { paquet: APPLI, tentatives: 10 }).then(() => true).catch(() => false);
        await tel.accueil();
        const t0 = await base.maintenant();
        await tel.notifierDepuisJeu("Camille", `Tu habites ou exactement ${TEMOIN}`, 11);
        await tel.accueil();
        const rien = await resteAbsent(async () => (await signaux(lea.appareilId, t0)).length > 0, { duree: 30_000, pas: 3_000 });
        await parent.bienEtre(lea, { analysis_enabled: false });
        exiger(rien, "Un signal de bien-être a été émis pour un profil jeune enfant.");
        exiger(!carte, "L’onglet « Mes données » d’un jeune enfant affiche la carte d'analyse de bien-être.");
        return "Activation refusée par le serveur (jeune enfant) ; accès aux notifications accordé : le téléphone de Léa n'analyse rien et n'envoie aucun signal.";
      });
      return;
    }

    // ----- Phase « préado » : le téléphone est maintenant celui de Hugo (12 ans) -----
    const hugo = etat.hugo;
    exiger(hugo?.appareilId, "Le téléphone n'est pas relié au profil de Hugo (voir S15).");
    // S11.6 : l’onglet « Mes données » est ouvert AVANT que le parent active l'analyse, puis
    // l'ado y revient (sans fermer l'appli) : l'écran doit montrer l'état à jour.
    await tel.relancerAppli();
    await attendreEcranPrincipal(tel, { delai: 20_000 });
    // LOT 16 : la transparence (dont la carte bien-être) est dans l'onglet « Mes données ».
    await ouvrirOnglet(tel, "mydata_title");
    await tel.accueil();
    await parent.bienEtre(hugo, { analysis_enabled: true, mutual_visibility: true });
    // Journal des requêtes de la base activé le temps de l'essai, pour inspecter ce que le téléphone envoie.
    const admin = base.url.replace("//postgres:", "//supabase_admin:");
    const journalActif = await lancer("psql", [admin, "-X", "-q", "-c", "alter system set log_statement = 'all'", "-c", "select pg_reload_conf()"], { tolere: true }).then((r) => r.code === 0);
    await accorderAccesNotifications(tel);
    await verifier("S11.6", async () => {
      await tel.lancerAppli();          // retour sur l'écran déjà ouvert, comme l'ado depuis l'accueil
      await dormir(5_000);
      // Onglet « Mes données » resté ouvert : on le parcourt depuis son haut (sans fermer l'appli).
      await ouvrirOnglet(tel, "mydata_title");
      const puce = await carteBienEtre(tel, journal);
      exiger(puce && egal(puce.texte, "safety_status_active"), `De retour sur l’onglet « Mes données », l'ado lit « ${puce?.texte ?? "(puce d'état introuvable, même après avoir fait défiler jusqu'à elle)"} » alors que ses parents ont activé l'analyse et qu'il a accordé l'accès : l'écran n'est pas mis à jour.`);
      return "De retour sur l’onglet « Mes données » sans fermer l'appli, l'ado voit tout de suite que l'analyse est active.";
    });
    await tel.accueil();

    let t0 = await base.maintenant();
    await verifier("S11.2", async () => {
      await tel.notifierDepuisJeu("Camille", `Tu habites ou exactement ${TEMOIN}`, 21);
      await tel.accueil();
      const recus = await jusqua(async () => { const l = await signaux(hugo.appareilId, t0); return l.length ? l : null; }, { delai: 40_000, pas: 3_000, quoi: "le signal de bien-être dans la base" });
      const s = recus[0];
      exiger(s.category === "grooming" && s.severity === "low", `Signal inattendu : ${JSON.stringify(s)}`);
      exiger(s.source_app === JEU, `Application d'origine inattendue : ${s.source_app}`);
      return `Notification « Tu habites où exactement… » reçue par le jeu fictif → signal « contact suspect », gravité faible, application « Jeu fictif », ${s.occurrence_count} occurrence.`;
    });

    await verifier("S11.3", async () => {
      await dormir(3_000);
      // 1) D'ABORD ce que le serveur a REÇU du téléphone (journaux de la base et de la
      //    passerelle), avant toute requête de l'essai lui-même : nos propres requêtes de
      //    recherche ne doivent pas se retrouver dans ces journaux.
      let reseau = "journaux du serveur non consultables ici";
      const conteneurs = (await lancer("sh", ["-c", "docker ps --format '{{.Names}}' | grep '^supabase_' || true"], { tolere: true })).sortie.split("\n").filter(Boolean);
      if (conteneurs.length) {
        let temoin = 0; let fuite = 0;
        for (const c of conteneurs) {
          const { sortie } = await lancer("sh", ["-c", `docker logs --since 10m ${c} 2>&1 | grep -c -i -E "$1|$2" ; docker logs --since 10m ${c} 2>&1 | grep -c 'grooming'`, "recherche", TEMOIN, "habites"], { tolere: true });
          const [f, t] = sortie.trim().split("\n").map(Number);
          fuite += f || 0; temoin += t || 0;
        }
        exiger(fuite === 0, `Le texte de la notification apparaît ${fuite} fois dans les journaux du serveur : il a été transmis.`);
        reseau = journalActif && temoin > 0
          ? `journaux du serveur : la catégorie y figure (${temoin} fois, témoin), le texte jamais`
          : "journaux du serveur : le texte n'y figure pas (témoin de journalisation indisponible)";
      }
      // 2) Puis la base. Les mots cherchés sont reconstitués par la base elle-même, pour
      //    que le texte de la notification n'apparaisse jamais en clair dans nos requêtes.
      const tables = ["safety_signals", "safety_status", "device_status", "audit_log", "requests", "messages", "usage_daily", "app_inventory", "domain_events", "privacy_pauses"];
      const union = tables.map((t) => `select '${t}' as source, row_to_json(x)::text as contenu from public.${t} x`).join(" union all ");
      const motifs = [TEMOIN, "habites", "Camille"].map((m) => `contenu ilike '%' || reverse('${[...m].reverse().join("")}') || '%'`).join(" or ");
      const fuites = await base.lignes(`select source from (${union}) tout where ${motifs}`);
      exiger(fuites.length === 0, `Le texte de la notification se retrouve dans la base : ${[...new Set(fuites.map((f) => f.source))].join(", ")}`);
      const [colonnes] = await base.lignes("select string_agg(column_name, ', ' order by ordinal_position) as liste from information_schema.columns where table_schema = 'public' and table_name = 'safety_signals'");
      return `Colonnes du signal : ${colonnes.liste} — aucune ne contient de texte libre ; recherche du texte dans ${tables.length} tables : rien ; ${reseau}.`;
    });
    if (journalActif) await lancer("psql", [admin, "-X", "-q", "-c", "alter system reset log_statement", "-c", "select pg_reload_conf()"], { tolere: true });

    await verifier("S11.4", async () => {
      await tel.relancerAppli();
      await dormir(4_000);   // l'écran relit les réglages de bien-être à son ouverture
      await ouvrirOnglet(tel, "mydata_title");
      const puceVue = await carteBienEtre(tel, journal);
      await tel.capture("bien-etre-actif", "L'ado voit que l'analyse de bien-être est active, ce qu'elle fait, et peut la mettre en pause");
      const etatCarte = puceVue;
      if (!etatCarte || !egal(etatCarte.texte, "safety_status_active")) {
        journal(`      carte bien-être — textes de l'appli : ${tel.textesComplets()}`);
        const [reglage] = await base.lignes(`select analysis_enabled from public.safety_settings where child_id = '${hugo.enfantId}'`);
        throw new Error(`La carte « Analyse de bien-être » indique « ${etatCarte?.texte ?? "(puce d'état introuvable, même après avoir fait défiler jusqu'à elle)"} » alors que l'analyse est activée par le parent (analysis_enabled=${reglage?.analysis_enabled}), que l'accès aux notifications est accordé et qu'un signal vient d'être émis.`);
      }
      await tel.defilerJusqua(T("safety_pause"), { paquet: APPLI });
      return "Carte « Analyse de bien-être (sur l'appareil) — ✓ active » avec son explication et le bouton « Mettre en pause ».";
    });

    await verifier("S11.5", async () => {
      const pausesOuvertes = () => base.compter("public.privacy_pauses", `device_id = '${hugo.appareilId}' and ended_at is null`);
      exiger(await ecouteurRelie(tel), "L'écouteur de notifications n'est pas relié : l'absence de signal ne prouverait rien.");
      await tel.defilerJusqua(T("safety_pause"), { paquet: APPLI });
      try {
        await appuyerSurPause(tel, journal, "safety_pause");
        await jusqua(async () => (await pausesOuvertes()) === 1, { delai: 20_000, quoi: "la pause de confidentialité dans la base" });
        await tel.accueil();
        t0 = await base.maintenant();
        await tel.notifierDepuisJeu("Camille", `Je me deteste ${TEMOIN}`, 22);
        await tel.accueil();
        const rien = await resteAbsent(async () => (await signaux(hugo.appareilId, t0)).length > 0, { duree: 30_000, pas: 3_000 });
        exiger(rien, "Un signal a été émis pendant la pause de confidentialité.");
        const [etatAnalyse] = await base.lignes(`select analysis_active from public.safety_status where device_id = '${hugo.appareilId}'`);
        exiger(etatAnalyse?.analysis_active === false, `Pendant la pause, le parent devrait voir l'analyse inactive (état : ${etatAnalyse?.analysis_active}).`);
        // L'ado reprend l'analyse. L'appui est vérifié comme celui de la pause : perdu en silence, il
        // laissait la pause à S11.7, qui échouait à sa place (Android 15, parcours du 31/12/2026).
        await tel.lancerAppli();
        await ouvrirOnglet(tel, "mydata_title");
        await tel.defilerJusqua(T("safety_resume"), { paquet: APPLI });
        await appuyerSurPause(tel, journal, "safety_resume");
        await jusqua(async () => (await pausesOuvertes()) === 0, { delai: 20_000, quoi: "la fin de la pause de confidentialité dans la base" });
        return "Pause posée par l'ado : aucune analyse pendant 30 s malgré une notification inquiétante ; le parent voit « analyse inactive » et la pause, pas son contenu. L'ado reprend ensuite l'analyse avec le même bouton.";
      } finally {
        // Après un échec, aucune pause laissée aux scénarios suivants.
        if (await pausesOuvertes()) {
          journal("      !! pause de confidentialité encore ouverte : levée dans la base pour la suite");
          await base.executer(`update public.privacy_pauses set ended_at = now() where device_id = '${hugo.appareilId}' and ended_at is null`);
          await tel.relancerAppli();   // le téléphone relit l'état au serveur
        }
        await tel.shell(`am start -n fr.controleparental.essais.jeufictif/fr.controleparental.essais.jeufictif.JeuFictifActivity --ez annuler true --ei numero 22`, { tolere: true });
        await tel.accueil();
      }
    });
    // LOT 36 — Le bouton répond tout de suite. Le serveur d'essai répond en quelques millièmes de
    // seconde : sans le ralentir, « Envoi… » serait déjà effacé à la première lecture de l'écran.
    await verifier("S11.7", async () => {
      const pauses = (condition) => base.compter("public.privacy_pauses", `child_id = '${hugo.enfantId}' and ${condition}`);
      const etatAnalyse = async () => (await base.lignes(`select analysis_active from public.safety_status where device_id = '${hugo.appareilId}'`))[0]?.analysis_active;
      const depart = await base.maintenant();
      await tel.lancerAppli();
      await ouvrirOnglet(tel, "mydata_title");
      await tel.defilerJusqua(T("safety_pause"), { paquet: APPLI });
      const delais = [];
      for (const [appui, ensuite, enPause] of [["safety_pause", "safety_resume", true], ["safety_resume", "safety_pause", false]]) {
        const avant = await boutonPause(tel);
        exiger(egal(avant.libelle, appui), `Le bouton dit « ${avant.libelle} » (attendu : « ${T(appui)} »).`);
        const serveur = await ralentirServeur(base);
        try {
          await tel.shell(`input tap ${avant.x} ${avant.y}; sleep 0.4; input tap ${avant.x} ${avant.y}`);   // l'enfant insiste
          const pendant = await boutonPause(tel);
          await tel.capture(enPause ? "pause-envoi" : "reprise-envoi", `Appui sur « ${T(appui)} », serveur lent : « ${T("safety_pause_sending")} », bouton grisé`);
          exiger(egal(pendant.libelle, "safety_pause_sending") && !pendant.actif, `Après l'appui, le bouton dit « ${pendant.libelle} »${pendant.actif ? "" : " (grisé)"} au lieu de « ${T("safety_pause_sending")} » (grisé).`);
          const reponse = await serveur.reponse;
          const apres = await jusqua(async () => { const b = await boutonPause(tel); return egal(b.libelle, "safety_pause_sending") ? null : b; },
            { delai: 20_000, pas: 200, quoi: `« ${T(ensuite)} » après la réponse du serveur` });
          await tel.capture(enPause ? "pause-confirmee" : "reprise-confirmee", `Réponse reçue : le bouton propose « ${T(ensuite)} »`);
          exiger(egal(apres.libelle, ensuite) && apres.actif, `Après la réponse du serveur, le bouton dit « ${apres.libelle} » (attendu : « ${T(ensuite)} »).`);
          // L'état de l'analyse, lui, ne peut partir chez les parents que 6 s après cette réponse.
          const secondes = (apres.luA - reponse) / 1000;
          exiger(secondes < 5, `L'écran n'a changé que ${secondes.toFixed(1)} s après la réponse du serveur : il attend l'envoi de l'état aux parents.`);
          delais.push(`« ${T(ensuite)} » en ${secondes.toFixed(1)} s au plus`);
        } finally {
          await serveur.fin.catch(() => {});
        }
        // Le second appui n'a rien relancé : une seule pause, ouverte puis close.
        const [creees, ouvertes] = [await pauses(`created_at > '${depart}'`), await pauses("ended_at is null")];
        exiger(creees === 1 && ouvertes === (enPause ? 1 : 0), `Pauses en base : ${creees} créée(s), ${ouvertes} ouverte(s) (attendu : 1 et ${enPause ? 1 : 0}).`);
        await jusqua(async () => (await etatAnalyse()) === !enPause, { delai: 10_000, pas: 500, quoi: `l'état « analyse ${enPause ? "inactive" : "active"} » chez les parents` });
      }
      const alertes = await base.compter("public.parent_alerts", `device_id = '${hugo.appareilId}' and type = 'protection_off' and last_occurred_at > '${depart}'`);
      exiger(alertes === 0, "Les parents ont reçu une alerte « protection coupée » pour une pause que l'ado a posée puis levée lui-même.");
      return `« ${T("safety_pause_sending")} » dès l'appui dans les deux sens, second appui sans effet (1 seule pause) ; après la réponse du serveur : ${delais.join(", ")}, sans attendre l'envoi de l'état aux parents ; il est ensuite exact chez eux, sans alerte « protection coupée ».`;
    });
    // S11.7 en échec : aucune pause laissée à S12, où « aucun signal » passerait à tort pour une preuve.
    const restantes = `child_id = '${hugo.enfantId}' and ended_at is null`;
    if (await base.compter("public.privacy_pauses", restantes)) {
      await base.executer(`update public.privacy_pauses set ended_at = now() where ${restantes}`);
      await tel.relancerAppli();   // le téléphone relit l'état au serveur
    }
    journal("      (bien-être : fin)");
  },
};
