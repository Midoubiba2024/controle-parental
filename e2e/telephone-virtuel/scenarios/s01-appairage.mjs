import { APPLI } from "../lib/telephone.mjs";
import { ConsoleParent } from "../lib/console.mjs";
import { Parent, appairerParApi } from "../lib/parent.mjs";
import { avecFenetreInscription } from "../lib/inscriptions.mjs";
import { codeInvente, jusqua, dormir } from "../lib/outils.mjs";
import { exiger, repondreDemandeNotifications, saisirCode, notificationSupervision, supervisionLisibleDansLeVolet, attendreEcranPrincipal } from "./commun.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, egal, estTexte, existe } from "../lib/textes.mjs";

/** Date de naissance (AAAA-MM-JJ) d'un enfant qui a `ans` ans aujourd'hui. */
export function nePour(ans) {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - ans);
  d.setUTCMonth(d.getUTCMonth() - 2);
  return d.toISOString().slice(0, 10);
}

export default {
  id: "S01",
  titre: "Appairage du téléphone de l'enfant",
  fonctions: {
    "S01.1": "Le parent crée son compte, la famille DURAND et l'enfant Léa dans la console web",
    "S01.2": "La console affiche un code d'appairage de 10 caractères",
    "S01.3": "Un code inventé est refusé (« Code introuvable »)",
    "S01.4": "Un code expiré est refusé",
    "S01.5": "Un code déjà utilisé par un autre appareil est refusé",
    "S01.6": "Après cinq essais ratés, l'appairage est bloqué temporairement",
    "S01.7": "Le code affiché par la console, saisi sur le téléphone, relie l'appareil",
    "S01.8": "L'appareil apparaît dans la base et dans le journal d'audit de la famille",
    "S01.9": "La console du parent montre l'appareil relié",
    "S01.10": "La notification « Supervision parentale active » est visible dès l'appairage",
  },

  async executer(ctx) {
    const { tel, base, reglages, verifier, etape, etat } = ctx;
    const { url, cle } = reglages;

    // ----- Le parent, dans la vraie console web --------------------------------
    const pret = await verifier("S01.1", async () => {
      ctx.console = await ConsoleParent.ouvrir({
        dist: reglages.consoleDist, modules: reglages.consoleModules, navigateur: reglages.navigateur,
        dossier: tel.dossier, journal: ctx.journal,
      });
      await ctx.console.capture("connexion", "Console parent : écran de connexion", "S01");
      // LOT 22 : inscriptions sur invitation. Le parent fictif n'a pas d'invitation : le banc
      // ouvre EXPLICITEMENT la fenêtre d'inscription le temps de créer son compte (journal).
      await avecFenetreInscription(ctx, "création du compte de parent@exemple.fr dans la console (S01)",
        () => ctx.console.creerCompte(reglages.parentEmail, reglages.parentMotDePasse));
      await ctx.console.creerFamille("DURAND");
      await ctx.console.ajouterEnfant("Léa", nePour(6));
      await ctx.console.capture("famille", "Console parent : la famille DURAND et l'enfant Léa", "S01");
      const [famille] = await base.lignes("select id, name from public.families where name = 'DURAND'");
      exiger(famille, "La famille DURAND n'existe pas dans la base après sa création dans la console.");
      const [enfant] = await base.lignes(`select id, display_name, age_profile, birth_date from public.children where family_id = '${famille.id}' and display_name = 'Léa'`);
      exiger(enfant, "L'enfant Léa n'existe pas dans la base après son ajout dans la console.");
      exiger(enfant.age_profile === "young_child", `Profil d'âge inattendu pour une enfant de 6 ans : ${enfant.age_profile}`);
      etat.familleId = famille.id;
      etat.lea = { familleId: famille.id, enfantId: enfant.id };
      // Le même parent, par l'API, pour les réglages et commandes des scénarios suivants.
      etat.parent = await Parent.connecter(url, cle, reglages.parentEmail, reglages.parentMotDePasse);
      return "Compte parent@exemple.fr, famille DURAND et Léa (6 ans, profil « jeune enfant ») créés depuis la console.";
    });
    if (!pret) throw new Error("Le parent n'a pas pu préparer la famille : la suite de l'appairage est impossible.");
    const parent = etat.parent;

    let premierCode = null;
    await verifier("S01.2", async () => {
      premierCode = await ctx.console.genererCode("Léa");
      await ctx.console.capture("code", "Console parent : le code d'appairage affiché", "S01");
      exiger(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/.test(premierCode.affiche), `Code affiché inattendu : « ${premierCode.affiche} »`);
      const actifs = await base.compter("public.pairing_codes", `child_id = '${etat.lea.enfantId}' and consumed_at is null and expires_at > now()`);
      exiger(actifs === 1, `${actifs} code(s) actif(s) en base au lieu de 1.`);
      const [code] = await base.lignes(`select code_hash, round(extract(epoch from (expires_at - created_at)) / 60) as minutes from public.pairing_codes where child_id = '${etat.lea.enfantId}' order by created_at desc limit 1`);
      const [{ empreinte }] = await base.lignes(`select count(*)::int as empreinte from public.pairing_codes where child_id = '${etat.lea.enfantId}' and code_hash = app.pairing_code_hash('${premierCode.code}', false)`);
      exiger(empreinte === 1, "L'empreinte stockée ne correspond pas au code affiché.");
      const [{ clair }] = await base.lignes(`select count(*)::int as clair from public.pairing_codes pc where pc::text ilike '%${premierCode.code}%' or pc::text ilike '%${premierCode.affiche}%'`);
      exiger(clair === 0, "Le code figure en clair dans la table des codes.");
      return `Code de la forme XXXXX-XXXXX, valable ${code.minutes} minutes, stocké sous forme d'empreinte (jamais en clair).`;
    });

    // ----- Codes refusés (l'appareil n'est pas encore relié) ----------------------
    const refus = async (code, attendu) => {
      await saisirCode(tel, code);
      await tel.attendreTexte(attendu, { paquet: APPLI, delai: 25_000 });
    };
    let essaisRates = 0;

    await verifier("S01.3", async () => {
      await refus(codeInvente([premierCode?.code]), M("pairing_error_not_found"));
      essaisRates += 1;
      await tel.capture("code-introuvable", "Un code inventé est refusé");
      return `Message affiché à l'enfant : « ${T("pairing_error_not_found")} »`;
    });

    await verifier("S01.4", async () => {
      exiger(premierCode, "Pas de code à faire expirer.");
      // On avance la date d'expiration du code (il vit normalement 10 minutes).
      await base.executer(`update public.pairing_codes set expires_at = now() - interval '1 second' where child_id = '${etat.lea.enfantId}' and consumed_at is null`);
      await refus(premierCode.code, M("pairing_error_expired"));
      essaisRates += 1;
      return `Message affiché : « ${T("pairing_error_expired")} »`;
    });

    await verifier("S01.5", async () => {
      const code = await parent.genererCode(etat.lea.familleId, etat.lea.enfantId);
      const tablette = await appairerParApi(url, cle, code.code, "Tablette fictive");
      exiger(tablette.resultat.device_id, `La tablette fictive n'a pas pu utiliser le code : ${JSON.stringify(tablette.resultat)}`);
      etat.tablette = { appareilId: tablette.resultat.device_id, lire: tablette.lire };
      await refus(code.code, M("pairing_error_already_used"));
      essaisRates += 1;
      // La tablette fictive ne sert qu'à consommer le code : le parent la retire aussitôt.
      await parent.retirerAppareil(etat.tablette.appareilId);
      return "Un second appareil (tablette fictive) a consommé le code ; le téléphone reçoit « Ce code a déjà été utilisé ».";
    });

    await verifier("S01.6", async () => {
      let bloqueApres = null;
      for (let i = 0; i < 4 && bloqueApres === null; i++) {
        if (await tel.visible(M("pairing_error_too_many_attempts"), { paquet: APPLI })) { bloqueApres = essaisRates; break; }
        await saisirCode(tel, codeInvente());
        essaisRates += 1;
        await jusqua(async () => (await tel.visible(M("pairing_error_not_found"), { paquet: APPLI })) || (await tel.visible(M("pairing_error_too_many_attempts"), { paquet: APPLI })),
          { delai: 25_000, quoi: "la réponse au code erroné" });
        await dormir(800);
        if (await tel.visible(M("pairing_error_too_many_attempts"), { paquet: APPLI })) bloqueApres = essaisRates;
      }
      exiger(bloqueApres !== null, `Aucun blocage après ${essaisRates} essais ratés.`);
      await tel.capture("trop-d-essais", "Après plusieurs codes faux, l'appairage est bloqué un moment");
      const message = tel.textesAffiches(APPLI).find((t) => estTexte(t, "pairing_error_too_many_attempts")) ?? "";
      exiger(bloqueApres <= 6, `Blocage trop tardif : au ${bloqueApres}ᵉ essai.`);
      // Le blocage doit être RÉEL : même le bon code est refusé tant qu'il dure.
      const avantBonCode = await base.maintenant();
      const bon = await parent.genererCode(etat.lea.familleId, etat.lea.enfantId);
      const bouton = (await tel.lireEcran()).find((e) => e.paquet === APPLI && egal(e.texte, "pairing_submit"));
      ctx.journal(`      bouton « Associer » pendant le blocage : ${bouton ? (bouton.actif ? "actif" : "grisé") : "absent"}`);
      const grise = bouton && !bouton.actif;
      await saisirCode(tel, bon.code, { exigerActif: false });   // le doigt touche « Associer », grisé ou non
      await dormir(8_000);
      exiger(!(await tel.visible(M("nav_home"), { paquet: APPLI })), "Pendant le blocage, un code valide a quand même relié l'appareil.");
      const consomme = await base.compter("public.pairing_codes", `child_id = '${etat.lea.enfantId}' and consumed_at > '${avantBonCode}'`);
      exiger(consomme === 0, "Pendant le blocage, un code valide a été consommé.");
      const [{ n }] = await base.lignes("select count(*)::int as n from app.pairing_attempts where not succeeded");
      exiger(grise, "Pendant le blocage, le bouton « Associer » reste utilisable (le code valide a toutefois été refusé par le serveur).");
      return `Après ${bloqueApres - 1} essais ratés, l'essai suivant est refusé (« ${message} »), le bouton « Associer » est grisé et même un code valide n'est plus accepté ; ${n} échec(s) enregistré(s) côté serveur.`;
    });

    // ----- Avant l'appairage : l'enfant regarde une vidéo (rien ne devra en remonter) ------
    etape("avant l'appairage, l'enfant regarde la « Vidéo fictive » pendant 25 secondes");
    await tel.lancerVideo();
    await dormir(25_000);
    await tel.accueil();

    // ----- Appairage réussi -------------------------------------------------------
    let debutAppairage = null;
    const relie = await verifier("S01.7", async () => {
      etape("le parent efface les données de l'appli (comme une réinstallation) pour repartir d'un téléphone neuf");
      await tel.effacerDonneesAppli();
      await tel.lancerAppli();
      await repondreDemandeNotifications(tel, true);
      await tel.attendreTexte(M("pairing_title"), { paquet: APPLI, delai: 30_000 });
      const code = await ctx.console.genererCode("Léa");
      await ctx.console.capture("code-final", "Console parent : le code que l'enfant va saisir", "S01");
      debutAppairage = await base.maintenant();
      etat.appairageLe = debutAppairage;
      etat.dernierCodeLea = code.code;
      etat.appairageTel = await tel.secondes();   // heure du TÉLÉPHONE à l'appairage
      await saisirCode(tel, code.code);
      await attendreEcranPrincipal(tel, { delai: 40_000 });
      await tel.capture("mes-donnees", "Appairage réussi : l'accueil de l'appli enfant (SOS, appel d'urgence, onglets « Mes règles », « Mes données », « Réglages »)");
      return `Code ${code.affiche.replace(/[0-9A-Z]/g, "•")} lu dans la console et saisi sur le téléphone : l'appli enfant s'affiche (onglets, SOS).`;
    });
    if (!relie) throw new Error("L'appairage a échoué : les vérifications suivantes n'ont pas de sens.");

    await verifier("S01.8", async () => {
      const appareils = await jusqua(async () => {
        const l = await base.lignes(`select id, platform, mode, model, os_version, enrolled_at, revoked_at, auth_user_id is not null as session from public.devices where child_id = '${etat.lea.enfantId}' and id <> '${etat.tablette?.appareilId ?? "00000000-0000-0000-0000-000000000000"}'`);
        return l.length ? l : null;
      }, { delai: 15_000, quoi: "la ligne de l'appareil dans la base" });
      exiger(appareils.length === 1, `${appareils.length} appareils créés pour Léa au lieu d'un seul.`);
      const a = appareils[0];
      exiger(a.revoked_at === null && a.session, "L'appareil n'est pas actif ou n'a pas de session propre.");
      exiger(a.platform === "android" && a.mode === "standard", `Plateforme/mode inattendus : ${a.platform}/${a.mode}`);
      etat.lea.appareilId = a.id;
      etat.lea.paquet = "fr.controleparental.essais.jeufictif";
      const audit = await base.lignes(`select action, actor_role from public.audit_log where family_id = '${etat.familleId}' and action = 'device.enrolled' and target_id = '${a.id}'`);
      exiger(audit.length === 1, `Journal d'audit : ${audit.length} entrée(s) « device.enrolled » pour cet appareil au lieu d'une.`);
      const consommes = await base.compter("public.pairing_codes", `child_id = '${etat.lea.enfantId}' and consumed_at >= '${debutAppairage}'`);
      exiger(consommes === 1, "Le code utilisé n'est pas marqué comme consommé.");
      return `Appareil « ${a.model} » (${a.os_version}) enregistré pour Léa, mode Standard ; entrée « device.enrolled » dans le journal d'audit ; code consommé (usage unique).`;
    });

    await verifier("S01.9", async () => {
      const [a] = await base.lignes(`select coalesce(nullif(label, ''), model) as nom from public.devices where id = '${etat.lea.appareilId}'`);
      let texte = "";
      const vu = await jusqua(async () => { texte = await ctx.console.texteVueFamille(); return texte.includes(a.nom); },
        { delai: 30_000, pas: 3_000, quoi: `l'appareil « ${a.nom} » dans la console` }).catch(() => false);
      await ctx.console.capture("appareil-relie", "Console parent : l'appareil de Léa apparaît, ainsi que le journal d'audit", "S01");
      exiger(vu, `La console n'affiche pas l'appareil « ${a.nom} » (texte de la vue : ${texte.slice(0, 400)}).`);
      return `La vue « Famille » de la console affiche l'appareil « ${a.nom} ».`;
    });

    await verifier("S01.10", async () => {
      const n = await jusqua(() => notificationSupervision(tel), { delai: 20_000, quoi: "la notification de supervision" });
      exiger(egal(n.titre, "supervision_notification_title"), `Titre inattendu : « ${n.titre} »`);
      await tel.accueil();
      await supervisionLisibleDansLeVolet(tel, "notification-supervision", "La notification permanente « Supervision parentale active », visible par l'enfant");
      return `Notification permanente « ${n.titre} — ${n.texte} » présente et lisible dans le volet.`;
    });
  },
};
