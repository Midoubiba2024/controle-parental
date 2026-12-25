import { APPLI } from "../lib/telephone.mjs";
import { dormir, NonVerifiable } from "../lib/outils.mjs";
import { exiger, notificationSupervision } from "./commun.mjs";

const POSITION = ["ACCESS_BACKGROUND_LOCATION", "ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION"];

export default {
  id: "S14",
  titre: "Android 15 et plus : durée maximale des services de synchronisation (6 heures par jour)",
  fonctions: {
    "S14.1": "Quand Android atteint la durée maximale du service, l'application ne plante pas",
    "S14.2": "Après cette limite, la supervision reste visible (ou se relance) sans intervention",
  },

  async executer({ tel, verifier, reglages, etape, journal }) {
    if (Number(reglages.niveauApi) < 35) {
      const raison = "Cette limite n'existe qu'à partir d'Android 15 : vérifiée sur les téléphones virtuels Android 15 et 16.";
      await verifier("S14.1", async () => { throw new NonVerifiable(raison); });
      await verifier("S14.2", async () => { throw new NonVerifiable(raison); });
      return;
    }

    const types = (await tel.shell(`dumpsys activity services ${APPLI} | grep -i -E 'types=|foregroundServiceType' | head -3`, { tolere: true })).trim();
    // « types=0x00000001 » : masque des types de service ; le bit 0x1 est « synchronisation »
    // (ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC). Constaté : l'ancien motif « 0x1 » ne
    // reconnaissait pas « 0x00000001 » et concluait à tort « plus de synchronisation ».
    // Seule la ligne du service de SUPERVISION compte (notification 1001) : le filtre web a
    // son propre service au premier plan, d'un autre type.
    const ligneSupervision = types.split("\n").find((l) => /foregroundId=1001\b/.test(l)) ?? "";
    const masque = /types=0x([0-9a-f]+)/i.exec(ligneSupervision);
    const synchronisation = masque ? (parseInt(masque[1], 16) & 0x1) !== 0 : /dataSync|DATA_SYNC/i.test(types);
    journal(`      types du service de supervision : ${types.replace(/\s+/g, " ").slice(0, 160) || "(service introuvable)"} → synchronisation : ${synchronisation ? "oui" : "non"}`);
    if (types && !synchronisation) {
      const raison = `Le service de supervision n'est plus de type « synchronisation » (${types.replace(/\s+/g, " ").slice(0, 120)}) : la limite de 6 heures d'Android 15 ne le concerne pas.`;
      await verifier("S14.1", async () => raison);
      await verifier("S14.2", async () => raison);
      return;
    }
    // La limite vaut pour tout service qui porte le type « synchronisation », même combiné à la
    // localisation. Retirer la localisation arrête l'appli (Android la tue) : le service repart
    // APRÈS le réglage de test qui ramène la limite de 6 heures à 40 secondes.
    etape("localisation retirée, limite de 6 h ramenée à 40 s (réglage de test d'Android), appli rouverte");
    for (const p of POSITION) await tel.shell(`pm revoke ${APPLI} android.permission.${p}`, { tolere: true });
    await tel.shell("device_config set_sync_disabled_for_tests persistent; device_config put activity_manager data_sync_fgs_timeout_duration 40000; device_config put activity_manager fgs_crash_extra_wait_duration 10000", { tolere: true });
    await tel.shell("logcat -c; logcat -b crash -c", { tolere: true });
    let declenchee = "";
    let plantage = "";
    try {
      await tel.lancerAppli();
      await dormir(6_000);
      exiger(await notificationSupervision(tel), "La supervision n'a pas démarré avant l'essai de la limite.");
      await tel.accueil();
      await dormir(75_000);
      plantage = (await tel.shell(`logcat -d -b crash | grep -E '${APPLI}|ForegroundService' | head -6`, { tolere: true })).trim();
      // Selon l'image, Android signale le dépassement sans arrêter l'appli de force : c'est le
      // même manquement (l'appli n'arrête pas son service quand la durée maximale est atteinte).
      if (!plantage) plantage = (await tel.shell("logcat -d | grep -m3 -i 'did not stop within its timeout'", { tolere: true })).trim();
      declenchee = (await tel.shell("logcat -d | grep -i -E 'fgs timeout|onTimeout|time limit|DidNotStopInTime|Timed out' | grep -v ' logcat' | head -6", { tolere: true })).trim();
      journal(`      limite Android 15 — journal système : ${(declenchee || "(rien)").replace(/\s+/g, " ").slice(0, 500)} ¦ plantages : ${(plantage || "(aucun)").replace(/\s+/g, " ").slice(0, 400)}`);

      await verifier("S14.1", async () => {
        if (!plantage && !declenchee) throw new NonVerifiable("La limite raccourcie ne s'est pas déclenchée sur cet émulateur (aucune trace dans le journal système) : à surveiller sur le vrai téléphone après 6 heures d'utilisation.");
        exiger(!plantage, `Android a arrêté l'application de force quand la durée maximale du service a été atteinte : ${plantage.replace(/\s+/g, " ").slice(0, 300)}`);
        return "Durée maximale atteinte (limite ramenée à 40 s) : aucun plantage de l'application.";
      });

      await verifier("S14.2", async () => {
        if (!plantage && !declenchee) throw new NonVerifiable("La limite raccourcie ne s'est pas déclenchée sur cet émulateur.");
        await dormir(20_000);
        const n = await notificationSupervision(tel);
        const vivant = (await tel.shell(`pidof ${APPLI}`, { tolere: true })).trim();
        exiger(n, `Une fois la durée maximale atteinte, la notification de supervision a disparu${vivant ? "" : " et l'application ne tourne plus"} : la supervision s'arrête sans prévenir jusqu'à la prochaine ouverture de l'appli.`);
        return "Après la limite, la notification de supervision est toujours visible.";
      });
    } finally {
      await tel.shell("device_config delete activity_manager data_sync_fgs_timeout_duration; device_config delete activity_manager fgs_crash_extra_wait_duration; device_config set_sync_disabled_for_tests none", { tolere: true });
      for (const p of [...POSITION].reverse()) await tel.shell(`pm grant ${APPLI} android.permission.${p}`, { tolere: true });
      await tel.lancerAppli();
      await dormir(4_000);
      await tel.accueil();
    }
  },
};
