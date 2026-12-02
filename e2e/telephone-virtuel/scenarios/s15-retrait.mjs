import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, dormir } from "../lib/outils.mjs";
import { exiger, commander, saisirCode, ouvrirEtAttendrePause, ouvrirSansPause, notificationSupervision } from "./commun.mjs";
import { nePour } from "./s01-appairage.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, egal, estTexte, existe } from "../lib/textes.mjs";

export default {
  id: "S15",
  titre: "Retrait de l'appareil par le parent, puis nouvel appairage",
  fonctions: {
    "S15.1": "Le parent retire l'appareil depuis la console ; le retrait est inscrit au journal d'audit",
    "S15.2": "Sans aucune action de l'enfant, l'appli s'aperçoit du retrait en moins de 3 minutes et l'en informe",
    "S15.3": "Quand l'enfant ouvre l'appli, elle lui dit que l'appareil a été retiré (notification et écran d'appairage)",
    "S15.4": "L'application lève toutes les restrictions (le jeu bloqué et mis en pause s'ouvre de nouveau)",
    "S15.5": "La notification de supervision disparaît et plus rien n'est collecté",
    "S15.6": "L'ancien code ne permet pas de relier l'appareil à nouveau",
    "S15.7": "Un nouveau code relie l'appareil (au profil de Hugo, 12 ans) sans rien reprendre de l'ancien appairage",
  },

  async executer(ctx) {
    const { tel, base, verifier, etat, etape } = ctx;
    const parent = etat.parent;
    const lea = { ...etat.lea, paquet: JEU };

    etape("avant le retrait : le jeu est bloqué et une pause est en cours");
    await parent.regleAppli(lea, "block");
    await commander(ctx, lea, "pause");
    await tel.relancerAppli();
    await dormir(7_000);
    await ouvrirEtAttendrePause(tel);
    await tel.accueil();

    await verifier("S15.1", async () => {
      const [a] = await base.lignes(`select coalesce(nullif(label, ''), model) as nom from public.devices where id = '${lea.appareilId}'`);
      await ctx.console.retirerAppareil("Léa", a.nom);
      await ctx.console.capture("appareil-retire", "Console parent : l'appareil vient d'être retiré", "S15");
      const retire = await jusqua(async () => (await base.lignes(`select revoked_at from public.devices where id = '${lea.appareilId}' and revoked_at is not null`))[0], { delai: 15_000, quoi: "le retrait dans la base" });
      const audit = await base.compter("public.audit_log", `family_id = '${lea.familleId}' and action = 'device.revoked' and target_id = '${lea.appareilId}'`);
      exiger(audit === 1, `Journal d'audit : ${audit} entrée(s) « device.revoked » au lieu d'une.`);
      etat.retraitLe = await base.maintenant();
      return `Appareil « ${a.nom} » retiré depuis la console (${String(retire.revoked_at).slice(11, 19)} UTC) ; entrée « device.revoked » au journal d'audit.`;
    });

    const arret = (liste) => liste.find((n) => n.numero === 2010);
    await verifier("S15.2", async () => {
      // Le téléphone reste posé : personne n'ouvre l'appli.
      const debut = Date.now();
      const n = await jusqua(async () => arret(await tel.notifications(APPLI)), { delai: 180_000, pas: 5_000, quoi: "la notification « Supervision arrêtée » (sans action de l'enfant)" })
        .catch(async () => {
          const pause = await tel.accueil().then(() => tel.lancerJeu()).then(() => jusqua(() => tel.ecranPause(), { delai: 10_000 })).then(() => true).catch(() => false);
          await tel.accueil();
          throw new Error(`Trois minutes après le retrait, l'appli ne s'en est pas aperçue : notification de supervision toujours affichée${pause ? ", jeu toujours mis en pause" : ""}, rien n'est dit à l'enfant. Le retrait n'est détecté que si l'enfant rouvre l'appli ou qu'une écriture est refusée (jusqu'à une heure).`);
        });
      return `L'appli s'aperçoit seule du retrait en ${Math.round((Date.now() - debut) / 1000)} s et affiche « ${n.titre} ».`;
    });

    await verifier("S15.3", async () => {
      // Retrait déjà vu par l'appli (S15.2, LOT 13d) : l'enfant ouvre simplement l'appli. Un arrêt
      // forcé effacerait la notification déjà affichée (Android retire alors toutes celles de
      // l'appli). Sinon, démarrage « à froid », comme après une fermeture : c'est là qu'elle
      // vérifie l'appareil.
      if (arret(await tel.notifications(APPLI))) await tel.lancerAppli();
      else await tel.relancerAppli();
      // LOT 13d : si l'appli ne contrôle plus du tout l'appareil, le message ajoute « tu peux
      // désinstaller l'application » (pairing_device_removed_released). L'un ou l'autre.
      const message = await tel.attendreTexte(motifParmi("pairing_device_revoked", "pairing_device_removed_released"), { paquet: APPLI, delai: 40_000 });
      await tel.capture("appareil-retire-enfant", "L'enfant est informé : l'appareil a été retiré, retour à l'écran d'appairage");
      const n = await jusqua(async () => arret(await tel.notifications(APPLI)), { delai: 40_000, quoi: "la notification « Supervision arrêtée »" })
        .catch(async (e) => { ctx.journal(`      notifications de l'appli : ${JSON.stringify(await tel.notifications(APPLI))}`); throw e; });
      exiger(egal(n.titre, "unenroll_notification_title"), `Titre inattendu : « ${n.titre} »`);
      return `Notification « ${n.titre} » et message « ${message.texte} » sur l'écran d'appairage.`;
    });

    await verifier("S15.4", async () => {
      await ouvrirSansPause(tel, { duree: 14_000, supervisionAttendue: false });
      return "La règle « bloquer » et la pause existent toujours côté serveur, mais le téléphone retiré ne les applique plus : le jeu s'ouvre.";
    });

    await verifier("S15.5", async () => {
      await tel.accueil();
      await jusqua(async () => !(await notificationSupervision(tel)), { delai: 20_000, quoi: "la disparition de la notification de supervision" });
      const t0 = await base.maintenant();
      await tel.lancerJeu();
      await dormir(25_000);
      await tel.accueil();
      const lignes = await base.collecte(lea.appareilId, t0, { etats: true });
      const total = Object.values(lignes).reduce((a, b) => a + b, 0);
      exiger(total === 0, `Des données ont encore été envoyées après le retrait : ${JSON.stringify(lignes)}`);
      // Preuves côté téléphone (le serveur refuserait de toute façon ces écritures) : plus de service, plus de tâche planifiée.
      const services = await tel.shell(`dumpsys activity services ${APPLI} | grep -c SupervisionService`, { tolere: true });
      exiger(Number(services.trim() || 0) === 0, "Le service de supervision tourne encore sur le téléphone retiré.");
      const taches = await tel.tachesPlanifiees();
      exiger(taches.length === 0, `Des tâches de collecte restent planifiées sur le téléphone retiré (${taches.map((t) => t.numero).join(", ")}).`);
      return "Plus de notification de supervision ; 25 secondes de jeu plus tard, aucune ligne nouvelle dans la base.";
    });

    await verifier("S15.6", async () => {
      exiger(etat.dernierCodeLea, "Ancien code inconnu.");
      await tel.lancerAppli();
      await saisirCode(tel, etat.dernierCodeLea);
      await tel.attendreTexte(M("pairing_error_already_used"), { paquet: APPLI, delai: 25_000 });
      return `Le code du premier appairage est refusé : « ${T("pairing_error_already_used")} »`;
    });

    await verifier("S15.7", async () => {
      etat.hugoEnfant ??= await parent.creerEnfant(lea.familleId, "Hugo", nePour(12), "preteen");
      const code = await parent.genererCode(lea.familleId, etat.hugoEnfant.id);
      const t0 = await base.maintenant();
      await saisirCode(tel, code.code);
      await tel.attendreTexte(M("mydata_title"), { paquet: APPLI, delai: 40_000 });
      const appareil = await jusqua(async () => (await base.lignes(`select id from public.devices where child_id = '${etat.hugoEnfant.id}' and revoked_at is null and created_at > '${t0}'`))[0], { delai: 15_000, quoi: "le nouvel appareil dans la base" });
      etat.hugo = { familleId: lea.familleId, enfantId: etat.hugoEnfant.id, appareilId: appareil.id };
      etat.appairageHugoTel = await tel.secondes();
      await jusqua(() => notificationSupervision(tel), { delai: 20_000, quoi: "la notification de supervision après le nouvel appairage" });
      // Ni la pause, ni la règle, ni le temps d'écran de l'ancien appairage ne suivent.
      await ouvrirSansPause(tel, { duree: 12_000 });
      // La supervision redémarre (Telephone.collecterApres) : une collecte part, et les 12 s de
      // jeu d'après l'appairage doivent y figurer.
      await tel.collecterApres(Date.now());
      await tel.accueil();
      const jeu = await jusqua(async () => {
        const [u] = await base.lignes(`select coalesce(sum(total_foreground_ms), 0)::bigint as ms from public.usage_daily where device_id = '${appareil.id}' and package_name = '${JEU}'`);
        return Number(u.ms) >= 8_000 ? Number(u.ms) : null;
      }, { delai: 75_000, pas: 3_000, quoi: "le temps de jeu du nouvel appairage (12 s)" });
      await dormir(4_000);
      const [usage] = await base.lignes(`select coalesce(sum(total_foreground_ms), 0)::bigint as ms from public.usage_daily where device_id = '${appareil.id}'`);
      exiger(usage.ms < 90_000, `Le nouvel appairage remonte ${Math.round(usage.ms / 1000)} s de temps d'écran : des données de l'ancien appairage ont suivi.`);
      const video = await base.compter("public.usage_daily", `device_id = '${appareil.id}' and package_name = 'fr.controleparental.essais.jeufictif.video'`);
      exiger(video === 0, "La « Vidéo fictive », utilisée seulement pendant l'appairage de Léa, apparaît dans le temps d'écran de Hugo.");
      const anciennes = await base.collecte(lea.appareilId, etat.retraitLe, { etats: true });
      exiger(Object.values(anciennes).every((n) => n === 0), `L'ancien appareil reçoit encore des données : ${JSON.stringify(anciennes)}`);
      return `Nouvel appareil relié à Hugo (12 ans, profil « préado ») ; le jeu s'ouvre sans pause ; seul le temps d'écran d'après ce nouvel appairage est remonté (jeu : ${Math.round(jeu / 1000)} s ; total : ${Math.round(usage.ms / 1000)} s).`;
    });
  },
};
