import { readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { APPLI } from "../lib/telephone.mjs";
import { NonVerifiable } from "../lib/outils.mjs";
import { exiger, repondreDemandeNotifications, attendreEnAutorisantNotifications } from "./commun.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, egal, estTexte, existe } from "../lib/textes.mjs";

const migrations = resolve(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations");

export default {
  id: "S00",
  titre: "Mise en place du serveur de test et du téléphone virtuel",
  fonctions: {
    "S00.1": "Le serveur de test démarre à neuf avec toutes les migrations du dépôt",
    "S00.2": "L'application enfant s'installe et s'ouvre sur l'écran d'appairage",
    "S00.3": "Les tâches d'entretien du serveur (effacement selon les durées de conservation, purge des comptes d'appareil orphelins) se planifient et s'exécutent",
  },

  async executer({ tel, base, reglages, verifier, etape, journal }) {
    await verifier("S00.1", async () => {
      const fichiers = readdirSync(migrations).filter((f) => f.endsWith(".sql"));
      const [{ present }] = await base.lignes("select to_regclass('supabase_migrations.schema_migrations') is not null as present");
      const [{ rpc }] = await base.lignes("select count(*)::int as rpc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('pairing_start','pairing_complete','create_family')");
      exiger(rpc >= 3, `Fonctions d'appairage absentes de la base (${rpc}/3) : les migrations ne se sont pas appliquées.`);
      if (!present) return `${fichiers.length} migrations appliquées (base de mise au point, sans registre de migrations).`;
      const appliquees = await base.compter("supabase_migrations.schema_migrations");
      exiger(appliquees === fichiers.length, `${appliquees} migration(s) appliquée(s) sur ${fichiers.length} fichiers.`);
      return `${appliquees} migrations appliquées sur une base neuve, sans erreur.`;
    });

    await verifier("S00.3", async () => {
      // Comme le propriétaire l'a fait sur le serveur hébergé (docs/12, SETUP.md) : pg_cron puis deux planifications.
      try {
        await base.executer("create extension if not exists pg_cron");
      } catch (e) {
        throw new NonVerifiable(`L'extension pg_cron n'est pas activable sur ce serveur local (${e.message.split("\n")[1] ?? e.message}) : la planification reste à vérifier sur le serveur hébergé.`);
      }
      await base.executer("select cron.schedule('data-retention-daily', '15 3 * * *', $c$ select app.run_data_retention(); $c$)");
      await base.executer("select cron.schedule('purge-orphan-device-users', '30 3 * * *', $c$ select app.purge_orphan_device_users(); $c$)");
      const taches = (await base.lignes("select jobname from cron.job order by jobname")).map((t) => t.jobname);
      exiger(taches.includes("data-retention-daily") && taches.includes("purge-orphan-device-users"), `Planifications absentes : ${taches.join(", ")}`);
      const [{ retention }] = await base.lignes("select app.run_data_retention()::text as retention");
      const [{ purge }] = await base.lignes("select app.purge_orphan_device_users()::text as purge");
      return `pg_cron activé, deux tâches planifiées (${taches.join(", ")}) ; exécutées à la main sans erreur (conservation : ${String(retention).slice(0, 120)} ; purge : ${String(purge).slice(0, 60)}).`;
    });

    await verifier("S00.2", async () => {
      etape("installation du jeu fictif, du robot et de l'application enfant (variante d'essai)");
      await tel.installer(reglages.apkJeu);
      await tel.installer(reglages.apkVideo);
      await tel.installer(reglages.apkRobot);
      await tel.installer(reglages.apkRobotTest);
      await tel.shell(`pm grant fr.controleparental.essais.jeufictif android.permission.POST_NOTIFICATIONS`, { tolere: true });
      await tel.shell(`pm uninstall ${APPLI}`, { tolere: true });
      await tel.installer(reglages.apkAppli, { remplacer: false });
      await tel.accueil();
      await tel.lancerAppli();
      const demandeImmediate = await repondreDemandeNotifications(tel, true);
      // La question peut aussi arriver APRÈS ces 8 s (émulateur lent) : on y répond pendant
      // toute l'attente de l'écran d'appairage (même délai, réponse écrite au journal).
      const { repondu } = await attendreEnAutorisantNotifications(tel, M("pairing_title"), { delai: 30_000 });
      const demande = demandeImmediate || repondu;
      await tel.capture("ecran-appairage", "Première ouverture : l'écran d'appairage, qui annonce que rien n'est caché");
      const bouton = (await tel.lireEcran()).find((e) => e.paquet === APPLI && egal(e.texte, "pairing_submit"));
      journal(`      bouton « Associer » sans code saisi : ${bouton ? (bouton.actif ? "actif" : "grisé") : "absent"}`);
      exiger(bouton && !bouton.actif, `Sans code saisi, le bouton « Associer » devrait être grisé (${bouton ? "il est actif" : "il est absent"}).`);
      // Texte permanent de cet écran, absent d'une lecture et présent dans la suivante (vu une fois, Android 16).
      const transparence = await tel.attendreTexte(M("pairing_transparency"), { paquet: APPLI, delai: 8_000 }).catch(() => null);
      exiger(transparence, `L'écran d'appairage n'affiche pas la mention de transparence « ${T("pairing_transparency")} ».`);
      return `Écran « Associer cet appareil » affiché${demande ? ", après la question d'Android sur les notifications (acceptée)" : ""}.`;
    });
  },
};
