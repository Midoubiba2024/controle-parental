import { APPLI } from "../lib/telephone.mjs";
import { jusqua, dormir } from "../lib/outils.mjs";
import { exiger, refuserSiDemande } from "./commun.mjs";

/** L'enfant ouvre l'appli et appuie sur « Envoyer un SOS » (aucune confirmation n'est demandée). */
export async function declencherSos(tel) {
  await tel.lancerAppli();
  await refuserSiDemande(tel);
  await tel.attendreTexte("Mes données", { paquet: APPLI, delai: 20_000 });
  const bouton = await tel.defilerJusqua("Envoyer un SOS", { paquet: APPLI });
  await tel.toucherPoint(bouton.x, bouton.y);
  await tel.attendreTexte("SOS envoyé", { paquet: APPLI, delai: 40_000 });
}

export default {
  id: "S10",
  titre: "SOS déclenché par l'enfant",
  fonctions: {
    "S10.1": "Un appui sur « Envoyer un SOS » prévient le parent",
    "S10.2": "Le SOS envoie la position en direct, même si le partage de position est désactivé",
    "S10.3": "Quand le parent clôt l'alerte, l'envoi de la position s'arrête",
  },

  async executer({ tel, base, verifier, etat }) {
    const cible = etat.lea;
    const t0 = await base.maintenant();
    const sosPositions = () => base.compter("public.location_fixes", `device_id = '${cible.appareilId}' and source = 'sos' and created_at > '${t0}'`);
    let alerte = null;

    await verifier("S10.1", async () => {
      await declencherSos(tel);
      await tel.capture("sos-envoye", "SOS envoyé : l'enfant est informé que ses parents sont prévenus");
      alerte = await jusqua(async () => (await base.lignes(`select id, status from public.sos_events where device_id = '${cible.appareilId}' and created_at > '${t0}'`))[0], { delai: 15_000, quoi: "l'alerte SOS dans la base" });
      exiger(alerte.status === "active", `Alerte dans un état inattendu : ${alerte.status}`);
      return "Alerte SOS « active » reçue par le parent ; l'enfant lit « SOS envoyé. Tes parents sont prévenus… ».";
    });

    await verifier("S10.2", async () => {
      const [reglage] = await base.lignes(`select mode from public.location_settings where child_id = '${cible.enfantId}'`);
      exiger(reglage?.mode === "off", `Le partage de position devait être désactivé pour cet essai (mode ${reglage?.mode}).`);
      const n = await jusqua(async () => { const c = await sosPositions(); return c >= 2 ? c : null; }, { delai: 60_000, pas: 3_000, quoi: "au moins deux positions en direct" });
      return `Partage désactivé par le parent, et pourtant ${n} positions « SOS » reçues en direct : le SOS passe toujours.`;
    });

    await verifier("S10.3", async () => {
      exiger(alerte, "Pas d'alerte à clore.");
      await etat.parent.modifier("sos_events", `id=eq.${alerte.id}`, { status: "resolved", ended_at: new Date().toISOString() });
      await dormir(25_000);
      const apresCloture = await sosPositions();
      await dormir(30_000);
      const plusTard = await sosPositions();
      exiger(plusTard === apresCloture, `La position continue d'être envoyée après la clôture (${apresCloture} → ${plusTard}).`);
      return `Alerte close par le parent : plus aucune position envoyée (compteur stable à ${plusTard}).`;
    });
    await tel.accueil();
  },
};
