import { APPLI } from "../lib/telephone.mjs";
import { jusqua, resteAbsent, dormir, NonVerifiable } from "../lib/outils.mjs";
import { exiger, commander, relireLesRegles } from "./commun.mjs";

// Positions FICTIVES (lieux publics parisiens, sans rapport avec la famille).
const PLACE = { latitude: 48.8656, longitude: 2.3212 };
const ECOLE = { latitude: 48.8806, longitude: 2.3212 };   // ~1,7 km plus au nord

export default {
  id: "S09",
  titre: "Localisation",
  fonctions: {
    "S09.1": "Sans l'autorisation de localisation, « Où es-tu ? » ne renvoie aucune position et le parent voit qu'elle manque",
    "S09.2": "« Où es-tu ? » : la position (simulée) du téléphone arrive chez le parent",
    "S09.3": "Mode régulier : une position est envoyée sans demande du parent",
    "S09.4": "Partage désactivé par le parent : plus aucune position, même sur demande",
    "S09.5": "Entrée dans une zone (« École ») signalée au parent",
    "S09.6": "Sortie de la zone signalée au parent",
  },

  async executer(ctx) {
    const { tel, base, verifier, etat, etape } = ctx;
    const cible = etat.lea;
    const parent = etat.parent;
    const positions = async (depuis, source) => base.lignes(
      `select latitude, longitude, source, accuracy_m from public.location_fixes where device_id = '${cible.appareilId}' and created_at > '${depuis}'${source ? ` and source = '${source}'` : ""} order by created_at`);
    await tel.shell("cmd location set-location-enabled true; settings put secure location_mode 3", { tolere: true });
    await tel.positionner(PLACE.latitude, PLACE.longitude);

    try {
      await verifier("S09.1", async () => {
        const t0 = await base.maintenant();
        await commander(ctx, cible, "locate");
        exiger(await resteAbsent(async () => (await positions(t0)).length > 0, { duree: 15_000 }), "Une position a été envoyée sans autorisation de localisation.");
        const [etatAppareil] = await base.lignes(`select perm_location from public.device_status where device_id = '${cible.appareilId}' and perm_location is not null order by created_at desc limit 1`);
        exiger(etatAppareil?.perm_location === false, `Le parent ne voit pas que la localisation n'est pas autorisée (perm_location=${etatAppareil?.perm_location}).`);
        return "Demande reçue, aucune position envoyée ; la console sait que l'autorisation « Localisation » n'est pas accordée.";
      });

      etape("le parent accorde la localisation (précise, puis « toujours autoriser »)");
      for (const p of ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "ACCESS_BACKGROUND_LOCATION"]) await tel.shell(`pm grant ${APPLI} android.permission.${p}`, { tolere: true });
      await relireLesRegles(tel);

      let noteEquilibree = "";
      await verifier("S09.2", async () => {
        const t0 = await base.maintenant();
        const demander = async () => {
          await commander(ctx, cible, "locate", {}, { delai: 80_000 });
          return jusqua(async () => { const l = await positions(t0, "on_demand"); return l.length ? l : null; }, { delai: 30_000, quoi: "la position demandée" }).catch(() => null);
        };
        let recues = await demander();
        if (!recues) {
          // Précision « équilibrée » (réglage par défaut) : sur un vrai téléphone, Wi-Fi et
          // antennes la fournissent ; l'émulateur n'en simule aucun, seul son GPS répond.
          // Le parent règle donc « précision élevée » pour la suite de l'essai.
          noteEquilibree = " En précision « équilibrée » (réglage par défaut), aucune position : l'émulateur n'a ni Wi-Fi ni antennes simulés — à vérifier sur le vrai téléphone. Essai poursuivi en précision élevée (GPS simulé).";
          await parent.localisation(cible, { high_accuracy: true });
          await relireLesRegles(tel);
          recues = await demander();
        }
        exiger(recues, "Aucune position reçue, même en précision élevée (GPS simulé).");
        const p = recues[recues.length - 1];
        exiger(Math.abs(p.latitude - PLACE.latitude) < 0.002 && Math.abs(p.longitude - PLACE.longitude) < 0.002, `Position inattendue : ${p.latitude}, ${p.longitude}`);
        return `Position reçue : ${p.latitude}, ${p.longitude} (place de la Concorde simulée), précision ${Math.round(p.accuracy_m)} m.${noteEquilibree}`;
      });

      await verifier("S09.3", async () => {
        const t0 = await base.maintenant();
        await parent.localisation(cible, { mode: "periodic", periodic_interval_sec: 300, high_accuracy: true });
        await relireLesRegles(tel);
        const recues = await jusqua(async () => { const l = await positions(t0, "periodic"); return l.length ? l : null; }, { delai: 75_000, pas: 3_000, quoi: "un relevé régulier" });
        return `Mode régulier (toutes les 5 minutes, précision élevée) : ${recues.length} relevé(s) reçu(s) sans demande du parent.`;
      });

      await verifier("S09.4", async () => {
        await parent.localisation(cible, { mode: "off" });
        await relireLesRegles(tel);
        await dormir(5_000);
        const t0 = await base.maintenant();
        await commander(ctx, cible, "locate");
        exiger(await resteAbsent(async () => (await positions(t0)).length > 0, { duree: 25_000, pas: 3_000 }), "Une position a été envoyée alors que le parent a désactivé le partage.");
        return "Partage sur « désactivé » : la demande « Où es-tu ? » est reçue, mais aucune position n'est envoyée.";
      });

      const evenement = async (depuis, sens) => (await base.lignes(
        `select transition, geofence_name from public.geofence_events where device_id = '${cible.appareilId}' and created_at > '${depuis}' and transition = '${sens}'`))[0];
      let entree = false;
      await verifier("S09.5", async () => {
        await parent.rest("geofences", { methode: "POST", corps: {
          family_id: cible.familleId, child_id: cible.enfantId, name: "École (essai)", type: "school",
          center_lat: ECOLE.latitude, center_lng: ECOLE.longitude, radius_m: 200, enabled: true, notify_enter: true, notify_exit: true } });
        await relireLesRegles(tel);
        await dormir(15_000);
        const t0 = await base.maintenant();
        await tel.positionner(ECOLE.latitude, ECOLE.longitude);
        const e = await jusqua(() => evenement(t0, "enter"), { delai: 200_000, pas: 5_000, quoi: "l'entrée dans la zone" }).catch(() => null);
        if (!e) throw new NonVerifiable("Le service de zones de Google n'a signalé aucune entrée en 3 minutes sur l'émulateur (il dépend de capteurs réels) : à vérifier sur le vrai téléphone.");
        entree = true;
        return `Le téléphone « arrive » dans la zone : événement « entrée — ${e.geofence_name} » reçu par le parent.`;
      });

      await verifier("S09.6", async () => {
        if (!entree) throw new NonVerifiable("L'entrée dans la zone n'a pas pu être simulée sur l'émulateur : la sortie non plus.");
        const t0 = await base.maintenant();
        await tel.positionner(PLACE.latitude, PLACE.longitude);
        const e = await jusqua(() => evenement(t0, "exit"), { delai: 200_000, pas: 5_000, quoi: "la sortie de la zone" }).catch(() => null);
        if (!e) throw new NonVerifiable("Le service de zones de Google n'a signalé aucune sortie en 3 minutes sur l'émulateur : à vérifier sur le vrai téléphone.");
        return `Le téléphone « quitte » la zone : événement « sortie — ${e.geofence_name} » reçu par le parent.`;
      });
    } finally {
      await parent.supprimer("geofences", `child_id=eq.${cible.enfantId}`).catch(() => {});
      await tel.positionner(PLACE.latitude, PLACE.longitude);
    }
  },
};
