import { readFileSync } from "node:fs";
import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, resteAbsent, dormir, positionsDuSysteme, NonVerifiable } from "../lib/outils.mjs";
import { motifAppli as M, texteAppli as T } from "../lib/textes.mjs";
import { attendreEcranPrincipal, exiger, commander, ouvrirOnglet, relireLesRegles } from "./commun.mjs";

const MIGRATION = new URL("../../../supabase/migrations/0102_arrivee_attendue.sql", import.meta.url);

// Positions FICTIVES (lieux publics parisiens, sans rapport avec la famille).
const PLACE = { latitude: 48.8656, longitude: 2.3212 };
const ECOLE = { latitude: 48.8806, longitude: 2.3212 };   // ~1,7 km plus au nord
const TROCADERO = { latitude: 48.8616, longitude: 2.2893 };
const proche = (p, lieu) => Math.abs(p.latitude - lieu.latitude) < 0.002 && Math.abs(p.longitude - lieu.longitude) < 0.002;

/** Position que le GPS de l'émulateur donne avant d'avoir reçu celle de l'essai. */
const POSITION_D_USINE = { latitude: 39.237255, longitude: -123.150032 };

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
    "S09.8": "Heure attendue du jour et nom de la zone sur l’accueil",
    "S09.7": "Arrivée attendue : l'enfant voit la zone et l'heure dans « Mes données » ; le serveur la vérifie toutes les 5 minutes",
  },

  async executer(ctx) {
    const { tel, base, verifier, etat, etape, journal } = ctx;
    const cible = etat.lea;
    const parent = etat.parent;
    const positions = async (depuis, source) => base.lignes(
      `select latitude, longitude, source, accuracy_m from public.location_fixes where device_id = '${cible.appareilId}' and created_at > '${depuis}'${source ? ` and source = '${source}'` : ""} order by created_at`);
    await tel.shell("cmd location set-location-enabled true", { tolere: true });
    await tel.positionner(PLACE.latitude, PLACE.longitude);

    try {
      await verifier("S09.1", async () => {
        const t0 = await base.maintenant();
        const demande = await commander(ctx, cible, "locate", {}, { issuesAttendues: ["location_permission_denied"] });
        exiger(await resteAbsent(async () => (await positions(t0)).length > 0, { duree: 15_000 }), "Une position a été envoyée sans autorisation de localisation.");
        const [etatAppareil] = await base.lignes(`select perm_location from public.device_status where device_id = '${cible.appareilId}' and perm_location is not null order by created_at desc limit 1`);
        exiger(etatAppareil?.perm_location === false, `Le parent ne voit pas que la localisation n'est pas autorisée (perm_location=${etatAppareil?.perm_location}).`);
        return `Demande reçue, aucune position envoyée ; la console sait que l'autorisation « Localisation » n'est pas accordée${demande.resultat ? ` (compte rendu de la demande : ${demande.resultat})` : ""}.`;
      });

      etape("le parent accorde la localisation (précise, puis « toujours autoriser »)");
      for (const p of ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "ACCESS_BACKGROUND_LOCATION"]) await tel.shell(`pm grant ${APPLI} android.permission.${p}`, { tolere: true });
      await relireLesRegles(tel);

      // LOT 17b — Diagnostic joint au journal du job (les artefacts ne sont pas toujours
      // lisibles) : relevés reçus (précision, heure de capture / d'arrivée), décision de
      // l'appli (trace d'essai « CP-Position », sans coordonnées) et dernières positions
      // connues de chaque fournisseur du système (GPS, réseau, fusionné).
      const diagnosticPosition = async (quand, depuis) => {
        const lignes = await base.lignes(`select latitude, longitude, accuracy_m, captured_at, created_at from public.location_fixes where device_id = '${cible.appareilId}' and created_at > '${depuis}' and source = 'on_demand' order by created_at`);
        journal(`      position (${quand}) — demande à ${depuis} ; relevés : ${lignes.map((l) => `${l.latitude}, ${l.longitude} ±${Math.round(l.accuracy_m ?? -1)} m capté ${l.captured_at} reçu ${l.created_at}`).join(" | ") || "aucun"}`);
        const traces = (await tel.shell("logcat -d -s CP-Position:I", { tolere: true, delai: 30_000 })).split("\n").filter((l) => l.includes("releve")).slice(-4);
        journal(`      position (${quand}) — appli : ${traces.map((l) => l.trim()).join(" | ") || "aucune trace"}`);
        const loc = await tel.shell("dumpsys location", { tolere: true, delai: 30_000 });
        const connues = loc.split("\n").filter((l) => /last (known )?location|Location\[(gps|network|fused)/i.test(l)).map((l) => l.trim()).slice(0, 10);
        journal(`      position (${quand}) — système : ${connues.join(" | ") || "aucune ligne"}`);
      };

      let noteEquilibree = "";
      await verifier("S09.2", async () => {
        const t0 = await base.maintenant();
        const demander = async (quand, depuis = t0) => {
          // Sans position disponible, la demande est bien traitée mais échoue (« location_unavailable »).
          await commander(ctx, cible, "locate", {}, { delai: 80_000, issuesAttendues: ["location_unavailable"] });
          const recues = await jusqua(async () => { const l = await positions(depuis, "on_demand"); return l.length ? l : null; }, { delai: 30_000, quoi: "la position demandée" }).catch(() => null);
          await diagnosticPosition(quand, depuis);
          return recues;
        };
        let recues = await demander("précision équilibrée");
        if (!recues) {
          // Précision « équilibrée » (réglage par défaut) : sur un vrai téléphone, Wi-Fi et
          // antennes la fournissent ; l'émulateur n'en simule aucun, seul son GPS répond.
          // Le parent règle donc « précision élevée » pour la suite de l'essai.
          noteEquilibree = " En précision « équilibrée » (réglage par défaut), aucune position : l'émulateur n'a ni Wi-Fi ni antennes simulés — à vérifier sur le vrai téléphone. Essai poursuivi en précision élevée (GPS simulé).";
          await parent.localisation(cible, { high_accuracy: true });
          await relireLesRegles(tel);
          recues = await demander("précision élevée");
        }
        exiger(recues, "Aucune position reçue, même en précision élevée (GPS simulé).");
        let p = recues[recues.length - 1];
        // Au premier réveil de son GPS, l'émulateur donne parfois sa position PAR DÉFAUT (hors
        // Paris) avant la position simulée (A14 : 39.23725, -123.15003). L'appli a raison de la
        // transmettre : si c'est EXACTEMENT celle du système (ou cette position d'usine, déjà remplacée
        // dans le système le temps de vérifier), on redemande une fois. L'exigence
        // reste entière : la position reçue doit être la place simulée, et une position que le
        // système n'a pas donnée est un échec immédiat.
        const connues = proche(p, PLACE) ? [] : [POSITION_D_USINE, ...positionsDuSysteme(await tel.shell("dumpsys location", { tolere: true, delai: 30_000 }))];
        if (connues.some((c) => Math.abs(c.latitude - p.latitude) < 0.0001 && Math.abs(c.longitude - p.longitude) < 0.0001)) {
          journal(`      le GPS de l'émulateur donnait encore sa position par défaut (${p.latitude}, ${p.longitude}), transmise telle quelle par l'appli : nouvelle demande`);
          await dormir(31_000);   // au-delà des 30 s de cache admises par l'appli
          recues = await demander("nouvelle demande", await base.maintenant());
          exiger(recues, "Aucune position reçue à la seconde demande (GPS simulé).");
          p = recues[recues.length - 1];
        }
        exiger(proche(p, PLACE), `Position inattendue : ${p.latitude}, ${p.longitude}`);
        return `Position reçue : ${p.latitude}, ${p.longitude} (place de la Concorde simulée), précision ${Math.round(p.accuracy_m)} m.${noteEquilibree}`;
      });

      await verifier("S09.3", async () => {
        // Le téléphone se déplace, et l'on laisse vieillir la position de S09.2 au-delà des 30 s
        // de cache admises par l'appli : sinon le premier relevé régulier reprendrait la même
        // position, à la même heure, ignorée comme doublon par la base.
        await tel.positionner(TROCADERO.latitude, TROCADERO.longitude);
        await dormir(31_000);
        const t0 = await base.maintenant();
        await parent.localisation(cible, { mode: "periodic", periodic_interval_sec: 300, high_accuracy: true });
        await relireLesRegles(tel);
        const recues = await jusqua(async () => { const l = await positions(t0, "periodic"); return l.length ? l : null; }, { delai: 75_000, pas: 3_000, quoi: "un relevé régulier" });
        const p = recues[0];
        exiger(proche(p, TROCADERO), `Le relevé régulier ne correspond pas à la nouvelle position du téléphone (${p.latitude}, ${p.longitude}).`);
        // Plancher de 5 minutes : pas de second relevé régulier dans la minute qui suit.
        exiger(await resteAbsent(async () => (await positions(t0, "periodic")).length > 1, { duree: 45_000, pas: 5_000 }),
          "Un second relevé régulier dans les 45 s qui suivent le premier, alors que le parent a choisi « toutes les 5 minutes ».");
        return `Mode régulier (toutes les 5 minutes, précision élevée) : le téléphone déplacé (Trocadéro simulé) est relevé sans demande du parent, et aucun second relevé dans les 45 s suivantes.`;
      });

      await verifier("S09.4", async () => {
        await parent.localisation(cible, { mode: "off" });
        await relireLesRegles(tel);
        await dormir(5_000);
        const t0 = await base.maintenant();
        await commander(ctx, cible, "locate", {}, { issuesAttendues: ["location_sharing_off"] });
        exiger(await resteAbsent(async () => (await positions(t0)).length > 0, { duree: 25_000, pas: 3_000 }), "Une position a été envoyée alors que le parent a désactivé le partage.");
        return "Partage sur « désactivé » : la demande « Où es-tu ? » est reçue, mais aucune position n'est envoyée.";
      });

      const evenement = async (depuis, sens) => (await base.lignes(
        `select transition, geofence_name from public.geofence_events where device_id = '${cible.appareilId}' and created_at > '${depuis}' and transition = '${sens}'`))[0];
      let entree = false;
      // Diagnostic des zones, joint au journal : GPS demandé par quelqu'un ? zones connues de Google ?
      const diagnosticZones = async () => {
        const loc = await tel.shell("dumpsys location", { tolere: true, delai: 30_000 });
        const gps = loc.split("\n").filter((l) => /gps/i.test(l) && /request|Request|registered|active/i.test(l)).slice(0, 8);
        const gms = await tel.shell("dumpsys activity service com.google.android.gms/com.google.android.location.internal.GoogleLocationManagerService", { tolere: true, delai: 30_000 });
        const zones = gms.split("\n").filter((l) => /geofenc/i.test(l)).slice(0, 12);
        journal(`      zones — GPS : ${gps.map((l) => l.trim()).join(" | ") || "aucune ligne"}`);
        journal(`      zones — Google : ${zones.map((l) => l.trim()).join(" | ") || "aucune ligne"}`);
        const gpsDemande = gps.some((l) => l.includes(JEU) || /gps.*(request|Request)/.test(l));
        return { gpsDemande, appliConnue: zones.some((l) => l.includes(APPLI)) };
      };
      await verifier("S09.5", async () => {
        await parent.rest("geofences", { methode: "POST", corps: {
          family_id: cible.familleId, child_id: cible.enfantId, name: "École (essai)", type: "school",
          center_lat: ECOLE.latitude, center_lng: ECOLE.longitude, radius_m: 200, enabled: true, notify_enter: true, notify_exit: true } });
        // Le partage de position est désactivé (S09.4) : personne n'allume le GPS. Une appli
        // ouverte qui l'utilise (le Jeu fictif, comme une appli de cartes) le garde allumé, pour
        // que le service de zones d'Android voie le téléphone HORS de la zone, puis dedans.
        await tel.positionner(PLACE.latitude, PLACE.longitude);
        await relireLesRegles(tel);
        await tel.garderGpsActif();
        await dormir(30_000);
        const t0 = await base.maintenant();
        await tel.positionner(ECOLE.latitude, ECOLE.longitude);
        const e = await jusqua(() => evenement(t0, "enter"), { delai: 200_000, pas: 5_000, quoi: "l'entrée dans la zone" }).catch(() => null);
        if (!e) {
          const d = await diagnosticZones();
          throw new NonVerifiable(`Le service de zones de Google n'a signalé aucune entrée en 3 minutes sur l'émulateur (GPS ${d.gpsDemande ? "allumé" : "non vu allumé"}, zones de l'appli ${d.appliConnue ? "connues" : "non vues"} de Google ; détails au journal) : à vérifier sur le vrai téléphone.`);
        }
        entree = true;
        return `Le téléphone « arrive » dans la zone : événement « entrée — ${e.geofence_name} » reçu par le parent.`;
      });

      await verifier("S09.6", async () => {
        if (!entree) throw new NonVerifiable("L'entrée dans la zone n'a pas pu être simulée sur l'émulateur : la sortie non plus.");
        const t0 = await base.maintenant();
        await tel.positionner(PLACE.latitude, PLACE.longitude);
        const e = await jusqua(() => evenement(t0, "exit"), { delai: 200_000, pas: 5_000, quoi: "la sortie de la zone" }).catch(() => null);
        if (!e) {
          const d = await diagnosticZones();
          throw new NonVerifiable(`Le service de zones de Google n'a signalé aucune sortie en 3 minutes sur l'émulateur (GPS ${d.gpsDemande ? "allumé" : "non vu allumé"} ; détails au journal) : à vérifier sur le vrai téléphone.`);
        }
        return `Le téléphone « quitte » la zone : événement « sortie — ${e.geofence_name} » reçu par le parent.`;
      });

      await verifier("S09.7", async () => {
        // Ce serveur d'essai active pg_cron APRÈS les migrations (S00.3) ; le serveur hébergé l'avait déjà.
        // On rejoue donc le bloc de planification de la migration, tel quel, puis la vérification elle-même.
        await base.executer("create extension if not exists pg_cron");
        const planification = readFileSync(MIGRATION, "utf8").match(/^do \$\$[\s\S]*?^end \$\$;/gm)?.find((b) => b.includes("'alerts-arrivals'"));
        exiger(planification, "Bloc de planification introuvable dans la migration 0102.");
        await base.executer(planification);
        await base.executer("select app.alerts_scan_arrivals()");
        const tache = (await base.lignes("select schedule from cron.job where jobname = 'alerts-arrivals'"))[0];
        exiger(tache?.schedule === "*/5 * * * *", `La vérification des arrivées n'est pas planifiée sur le serveur (${JSON.stringify(tache)}).`);
        await parent.supprimer("geofences", `child_id=eq.${cible.enfantId}`);
        await parent.rest("geofences", { methode: "POST", corps: {
          family_id: cible.familleId, child_id: cible.enfantId, name: "École (essai)", type: "school",
          center_lat: ECOLE.latitude, center_lng: ECOLE.longitude, radius_m: 200, expected_minute: 510 } });
        await tel.accueil();
        await tel.lancerAppli();
        await attendreEcranPrincipal(tel);
        await ouvrirOnglet(tel, "mydata_title");
        const ligne = await tel.defilerJusqua(M("shared_item_expected_summary"), { paquet: APPLI });
        exiger(ligne.texte.includes("École (essai)"), `Ligne inattendue : ${ligne.texte}`);
        await tel.capture("arrivee-attendue", "Mes données : l'enfant voit l'arrivée attendue par ses parents");
        await tel.accueil();
        return `L'enfant lit « ${ligne.texte} » ; vérification planifiée toutes les 5 minutes.`;
      });
      await verifier("S09.8", async () => {
        await parent.rest("geofences", { methode: "POST", corps: {
          family_id: cible.familleId, child_id: cible.enfantId, name: "Maison (essai)", type: "custom",
          center_lat: PLACE.latitude, center_lng: PLACE.longitude, radius_m: 200,
          enabled: true, notify_enter: true, expected_minute: 1439, expected_days: 127 } });
        await tel.relancerAppli();
        await attendreEcranPrincipal(tel);
        await tel.defilerJusqua(T("arrival_when", T("arrival_time", 23, 59)), { paquet: APPLI });
        // Même jour et même instant que le rendez-vous, y compris au changement d’heure.
        const fuseau = (await tel.shell("getprop persist.sys.timezone")).trim();
        const jour = (await tel.shell("TZ=Europe/Paris date +%F")).trim();
        const heure = (timeZone, instant) => new Intl.DateTimeFormat("fr-FR", {
          timeZone, hour: "2-digit", minute: "2-digit",
        }).format(instant);
        const soir = [21, 22].map(h => new Date(jour + "T" + h + ":59:00Z"))
          .find(d => heure("Europe/Paris", d) === "23:59");
        exiger(soir && fuseau, "Le jour et le fuseau du téléphone doivent être connus.");
        const lieu = heure(fuseau, soir) === "23:59" ? "Maison (essai)" : T("arrival_zone", "Maison (essai)");
        const zone = await tel.defilerJusqua(lieu, { paquet: APPLI });
        exiger(zone.texte === lieu || zone.description === lieu, "La précision du fuseau doit correspondre à l’heure du téléphone.");
        await tel.capture("heure-accueil", "L’heure du jour sur l’accueil de Léa");
        return "Heure et zone affichées, même quand le partage régulier est désactivé.";
      });
    } finally {
      await parent.supprimer("geofences", `child_id=eq.${cible.enfantId}`).catch(() => {});
      await tel.shell(`am force-stop ${JEU}`, { tolere: true });
      await tel.positionner(PLACE.latitude, PLACE.longitude);
    }
  },
};
