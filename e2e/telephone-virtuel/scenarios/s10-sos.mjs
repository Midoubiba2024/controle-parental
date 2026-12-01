import { APPLI } from "../lib/telephone.mjs";
import { jusqua, dormir } from "../lib/outils.mjs";
import { exiger, refuserSiDemande } from "./commun.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, estTexte, existe } from "../lib/textes.mjs";

/**
 * Ce que l'appli dit à l'enfant une fois le SOS parti. Selon la version : « SOS envoyé »
 * (main), ou une suite d'états vrais (LOT 14 : « On vérifie que ton SOS est bien arrivé… »,
 * puis « SOS enregistré »…).
 */
const SOS_PARTI = ["sos_sent", "sos_stage_checking", "sos_stage_recorded", "sos_stage_recorded_sending", "sos_stage_notified", "sos_stage_seen", "sos_stage_help"];

/** L'enfant ouvre l'appli et appuie sur « Envoyer un SOS » (aucune confirmation n'est demandée). Rend le texte affiché. */
export async function declencherSos(tel) {
  await tel.lancerAppli();
  await refuserSiDemande(tel);
  await tel.attendreTexte(M("mydata_title"), { paquet: APPLI, delai: 20_000 });
  const bouton = await tel.defilerJusqua(M("sos_button"), { paquet: APPLI });
  await tel.toucherPoint(bouton.x, bouton.y);
  const etat = await tel.attendreTexte(motifParmi(...SOS_PARTI), { paquet: APPLI, delai: 40_000 });
  // LOT 14 : un bouton d'appel d'urgence accompagne le conseil d'appeler (aucun appel n'est passé ici).
  if (existe("sos_call_emergency")) {
    const appel = await tel.attendreTexte(M("sos_call_emergency"), { paquet: APPLI, delai: 30_000 }).catch(() => null);
    exiger(appel && /112/.test(appel.texte), `Le bouton « ${T("sos_call_emergency", "112")} » n'est pas proposé après le SOS.`);
  }
  return etat.texte;
}

/** Clôt (côté parent) toute alerte SOS encore ouverte de cet appareil : rien ne doit diffuser la position ensuite. */
export async function cloreSos(etat, base, appareilId) {
  const ouvertes = await base.lignes(`select id from public.sos_events where device_id = '${appareilId}' and status <> 'resolved'`);
  for (const a of ouvertes) {
    await etat.parent.modifier("sos_events", `id=eq.${a.id}`, { status: "resolved", ended_at: new Date().toISOString() }).catch(() => {});
  }
  return ouvertes.length;
}

export default {
  id: "S10",
  titre: "SOS déclenché par l'enfant",
  fonctions: {
    "S10.1": "Un appui sur « Envoyer un SOS » prévient le parent, et l'appli dit à l'enfant où en est l'alerte",
    "S10.2": "Le SOS envoie la position en direct, même si le partage de position est désactivé",
    "S10.3": "Quand le parent clôt l'alerte, l'envoi de la position s'arrête",
  },

  async executer({ tel, base, verifier, etat }) {
    const cible = etat.lea;
    const t0 = await base.maintenant();
    const sosPositions = () => base.compter("public.location_fixes", `device_id = '${cible.appareilId}' and source = 'sos' and created_at > '${t0}'`);
    let alerte = null;

    try {
      await verifier("S10.1", async () => {
        const affiche = await declencherSos(tel);
        await tel.capture("sos-envoye", "SOS déclenché : l'appli dit à l'enfant où en est son alerte");
        alerte = await jusqua(async () => (await base.lignes(`select id, status from public.sos_events where device_id = '${cible.appareilId}' and created_at > '${t0}'`))[0], { delai: 15_000, quoi: "l'alerte SOS dans la base" });
        exiger(alerte.status === "active", `Alerte dans un état inattendu : ${alerte.status}`);
        exiger(!estTexte(affiche, "sos_failed"), `L'appli annonce un échec : « ${affiche} »`);
        return `Alerte SOS « active » reçue par le parent ; l'enfant lit « ${affiche} ».`;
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
    } finally {
      // Aucun SOS laissé ouvert : il diffuserait la position pendant S08, S11 et S12.
      await cloreSos(etat, base, cible.appareilId);
      await tel.accueil();
    }
  },
};
