import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, dormir, normaliser } from "../lib/outils.mjs";
import { exiger, relireLesRegles, ouvrirEtAttendrePause, ouvrirSansPause } from "./commun.mjs";
import { texteAppli as T, estTexte, egal, existe } from "../lib/textes.mjs";

/** Bouton de demande proposé par l'écran de pause (plus de temps, ou déblocage selon la version). */
function boutonDemande(pause) {
  return pause.elements.find((e) => estTexte(e.texte, "block_request_more_time") ||
    (existe("block_request_unblock") && estTexte(e.texte, "block_request_unblock")));
}

export default {
  id: "S03",
  titre: "Blocage d'une application",
  fonctions: {
    "S03.7": "L’accueil explique le blocage du jeu avant son ouverture",
    "S03.1": "Règle « bloquer » : l'écran de pause s'affiche à l'ouverture du jeu et explique pourquoi",
    "S03.2": "La demande proposée par l'écran de pause (plus de temps ou déblocage) arrive chez le parent",
    "S03.3": "L'écran de pause est toujours là 45 secondes plus tard",
    "S03.4": "L'écran de pause n'enferme pas l'enfant : « Retour à l'accueil » fonctionne, l'appel d'urgence est proposé",
    "S03.6": "« Autoriser aujourd'hui » : le jeu s'ouvre, l'enfant reçoit la réponse et sa raison ; accord retiré, l'écran de pause revient",
    "S03.5": "Règle retirée : le jeu s'ouvre de nouveau sans écran de pause",
  },

  async executer({ tel, base, verifier, etat }) {
    const cible = { ...etat.lea, paquet: JEU };
    await etat.parent.regleAppli(cible, "block");
    try {
      await relireLesRegles(tel);

      await verifier("S03.7", async () => {
        await tel.lancerAppli();
        await tel.defilerJusqua(T("play_no", "Jeu fictif"), { paquet: APPLI });
        await tel.defilerJusqua(T("block_reason_block_app"), { paquet: APPLI });
        await tel.capture("jeu-accueil", "Le même motif sur l’accueil et sur la pause");
        return "Jeu fictif indisponible, motif du moteur affiché sur l’accueil.";
      });

      await verifier("S03.1", async () => {
        const pause = await ouvrirEtAttendrePause(tel);
        await tel.capture("pause-blocage", "Le jeu est bloqué : l'écran de pause dit pourquoi et propose une demande");
        const motif = pause.textes.find((t) => estTexte(t, "block_reason_block_app"));
        exiger(motif, `Explication absente (« ${T("block_reason_block_app")} » attendu) : ${pause.textes.join(" | ")}`);
        const fenetre = await tel.fenetrePausePosee();
        return `Écran de pause « ${motif} » affiché par-dessus le jeu${fenetre ? " (fenêtre confirmée par le système)" : ""}.`;
      });

      await verifier("S03.2", async () => {
        const pause = (await tel.ecranPause()) ?? (await ouvrirEtAttendrePause(tel));
        const bouton = boutonDemande(pause);
        exiger(bouton, `Aucune demande proposée sur l'écran de pause : ${pause.textes.join(" | ")}`);
        await tel.toucherPoint(bouton.x, bouton.y);   // coordonnées de la lecture qui a vu la pause
        const deblocage = existe("block_request_unblock") && estTexte(bouton.texte, "block_request_unblock");
        const demande = await jusqua(async () => (await base.lignes(
          `select kind, status, payload from public.requests where child_id = '${cible.enfantId}' and device_id = '${cible.appareilId}' order by created_at desc limit 1`))[0],
          { delai: 20_000, quoi: "la demande dans la base" });
        exiger(demande.status === "pending", `Demande dans un état inattendu : ${JSON.stringify(demande)}`);
        exiger(demande.payload?.package_name === JEU, "La demande ne désigne pas le jeu.");
        if (deblocage) {
          exiger(demande.kind === "unblock_app", `Demande de déblocage attendue : ${JSON.stringify(demande)}`);
          return `Bouton « ${normaliser(bouton.texte)} » touché : demande de déblocage du jeu reçue par le parent, en attente.`;
        }
        exiger(demande.kind === "extra_time", `Demande de temps attendue : ${JSON.stringify(demande)}`);
        return `Bouton « ${bouton.texte} » touché : demande « ${demande.payload.minutes} min de plus pour le jeu » reçue par le parent, en attente.`;
      });

      await verifier("S03.3", async () => {
        await ouvrirEtAttendrePause(tel);
        const debut = Date.now();
        for (const seconde of [10, 20, 30, 45]) {
          await dormir(Math.max(0, debut + seconde * 1000 - Date.now()));
          if (!(await tel.ecranPause())) {
            await tel.capture("pause-disparue", `Environ ${seconde} s après : l'écran de pause a disparu, le jeu bloqué est utilisable`);
            throw new Error(`L'écran de pause a disparu au bout d'environ ${seconde} s : le jeu bloqué redevient utilisable sans rien faire.`);
          }
        }
        return "Écran de pause présent à 10, 20, 30 et 45 secondes.";
      });

      await verifier("S03.4", async () => {
        const pause = await ouvrirEtAttendrePause(tel);
        exiger(pause.textes.some((t) => egal(t, "block_emergency_call", "112")), `Le bouton « ${T("block_emergency_call", "112")} » est absent de l'écran de pause.`);
        const accueil = pause.elements.find((e) => egal(e.texte, "block_go_home"));
        exiger(accueil, `Le bouton « ${T("block_go_home")} » est absent de l'écran de pause.`);
        await tel.toucherPoint(accueil.x, accueil.y);
        await jusqua(async () => !(await tel.ecranPause()), { delai: 15_000, quoi: "la disparition de l'écran de pause après « Retour à l'accueil »" });
        const devant = await tel.premierPlan();
        exiger(devant !== JEU, "Après « Retour à l'accueil », le jeu est toujours au premier plan.");
        return `« ${T("block_go_home")} » ramène à l'accueil (${devant}) ; le bouton « ${T("block_emergency_call", "112")} » est présent.`;
      });

      await verifier("S03.6", async () => {
        const demande = (await base.lignes(
          `select id from public.requests where child_id = '${cible.enfantId}' and kind = 'unblock_app' and status = 'pending' and payload->>'package_name' = '${JEU}' order by created_at desc limit 1`))[0];
        exiger(demande, "Aucune demande de déblocage en attente (voir S03.2).");
        const raison = "Bravo pour tes devoirs";
        const reponse = await etat.parent.rpc("request_answer", { p_request: demande.id, p_approve: true, p_today: true, p_note: raison, p_message: `Oui, pour aujourd'hui seulement. ${raison}` });
        exiger(reponse.decided && reponse.told, `Réponse non enregistrée : ${JSON.stringify(reponse)}`);
        const regle = (await base.lignes(`select action from public.app_rules where child_id = '${cible.enfantId}' and target_value = '${JEU}'`))[0];
        exiger(regle?.action === "block", "La règle « Bloquer » a été modifiée : l'accord ne serait pas limité à la journée.");
        await relireLesRegles(tel);
        await ouvrirSansPause(tel);
        await tel.capture("autorise-aujourdhui", "« Autoriser aujourd'hui » : le jeu bloqué s'ouvre, la règle durable n'a pas changé");
        const message = await jusqua(async () => (await base.lignes(
          `select status from public.commands where device_id = '${cible.appareilId}' and type = 'message' and payload->>'message' like '%${raison}' and status = 'acked' limit 1`))[0],
          { delai: 60_000, pas: 3_000, quoi: "la réponse affichée sur le téléphone de l'enfant" });
        exiger(await etat.parent.rpc("request_withdraw_today", { p_request: demande.id }) === true, "L'accord de la journée n'a pas pu être retiré.");
        await relireLesRegles(tel);
        await ouvrirEtAttendrePause(tel);
        return `Jeu ouvert pour la journée, règle « Bloquer » intacte, réponse reçue par l'enfant (${message.status}) ; accord retiré : l'écran de pause revient.`;
      });

      await verifier("S03.5", async () => {
        await etat.parent.retirerRegleAppli(cible);
        await relireLesRegles(tel);
        await ouvrirSansPause(tel);
        return "Après retrait de la règle (et relecture des règles par l'appli), le jeu s'ouvre normalement.";
      });
    } finally {
      // Jamais de blocage laissé aux scénarios suivants.
      await etat.parent.retirerRegleAppli(cible).catch(() => {});
      await relireLesRegles(tel).catch(() => {});
    }
  },
};
