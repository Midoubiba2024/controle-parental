import { readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { APPLI } from "../lib/telephone.mjs";
import { exiger, repondreDemandeNotifications } from "./commun.mjs";

const migrations = resolve(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations");

export default {
  id: "S00",
  titre: "Mise en place du serveur de test et du téléphone virtuel",
  fonctions: {
    "S00.1": "Le serveur de test démarre à neuf avec toutes les migrations du dépôt",
    "S00.2": "L'application enfant s'installe et s'ouvre sur l'écran d'appairage",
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
      const demande = await repondreDemandeNotifications(tel, true);
      await tel.attendreTexte("Associer cet appareil", { paquet: APPLI, delai: 30_000 });
      await tel.capture("ecran-appairage", "Première ouverture : l'écran d'appairage, qui annonce que rien n'est caché");
      const bouton = (await tel.lireEcran()).find((e) => e.paquet === APPLI && e.texte === "Associer");
      journal(`      bouton « Associer » sans code saisi : ${bouton ? (bouton.actif ? "actif" : "grisé") : "absent"}`);
      exiger(bouton && !bouton.actif, `Sans code saisi, le bouton « Associer » devrait être grisé (${bouton ? "il est actif" : "il est absent"}).`);
      const transparence = await tel.visible("Rien n'est caché", { paquet: APPLI });
      exiger(transparence, "L'écran d'appairage n'affiche pas la mention de transparence « Rien n'est caché ».");
      return `Écran « Associer cet appareil » affiché${demande ? ", après la question d'Android sur les notifications (acceptée)" : ""}.`;
    });
  },
};
