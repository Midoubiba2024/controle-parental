import { APPLI } from "../lib/telephone.mjs";
import { jusqua, dormir, NonVerifiable } from "../lib/outils.mjs";
import { exiger, refuserSiDemande, relireLesRegles } from "./commun.mjs";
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
  // LOT 14 : l'appel d'urgence est proposé en permanence à côté du SOS, jamais masqué
  // (vérifié avant ET après l'envoi ; aucun appel n'est passé ici).
  const boutonUrgence = async (quand) => {
    if (!existe("sos_call_emergency")) return;
    const appel = await tel.attendreTexte(M("sos_call_emergency"), { paquet: APPLI, delai: 30_000 }).catch(() => null);
    exiger(appel && /112/.test(appel.texte), `Le bouton « ${T("sos_call_emergency", "112")} » n'est pas proposé ${quand} le SOS.`);
  };
  await boutonUrgence("avant");
  await tel.toucherPoint(bouton.x, bouton.y);
  const etat = await tel.attendreTexte(motifParmi(...SOS_PARTI, "sos_failed"), { paquet: APPLI, delai: 40_000 });
  exiger(!estTexte(etat.texte, "sos_failed"), `L'appli annonce que le SOS n'est pas parti : « ${etat.texte} »`);
  await boutonUrgence("après");
  return etat.texte;
}

/**
 * Sur le banc, aucun téléphone de parent n'est abonné aux alertes : l'appli ne doit JAMAIS
 * dire à l'enfant que ses parents sont prévenus ou ont vu son SOS, et (LOT 14) doit lui
 * conseiller tout de suite d'appeler. Rend la phrase de conseil lue, ou null (version sans ce conseil).
 */
export async function aucunParentPretendu(tel) {
  const conseil = existe("sos_advice_no_device")
    ? await tel.attendreTexte(M("sos_advice_no_device"), { paquet: APPLI, delai: 45_000 }).catch(() => null)
    : null;
  // Sans les états du LOT 14, « SOS envoyé. Tes parents sont prévenus… » est la seule phrase
  // affichée : elle affirme ce que rien ne garantit.
  const mensonges = ["sos_stage_notified", "sos_stage_seen", "sos_stage_help",
    ...(existe("sos_stage_checking") ? [] : ["sos_sent"])].filter(existe);
  if (mensonges.length) {
    const lu = await tel.chercher(motifParmi(...mensonges), { paquet: APPLI });
    exiger(!lu.length, `L'appli affirme « ${lu[0]?.texte} » alors qu'aucun téléphone de parent ne peut recevoir l'alerte.`);
  }
  if (existe("sos_advice_no_device")) exiger(conseil, `Aucun téléphone de parent ne peut recevoir l'alerte, et l'appli ne conseille pas d'appeler (« ${T("sos_advice_no_device", "112")} » absent).`);
  return conseil?.texte ?? null;
}

/** Clôt (côté parent) toute alerte SOS encore ouverte de cet appareil : rien ne doit diffuser la position ensuite. */
export async function cloreSos(etat, base, appareilId) {
  const ouvertes = await base.lignes(`select id from public.sos_events where device_id = '${appareilId}' and status <> 'resolved'`);
  for (const a of ouvertes) {
    await etat.parent.modifier("sos_events", `id=eq.${a.id}`, { status: "resolved", ended_at: new Date().toISOString() });
  }
  const restantes = await base.compter("public.sos_events", `device_id = '${appareilId}' and status <> 'resolved'`);
  if (restantes) throw new Error(`${restantes} alerte(s) SOS encore ouverte(s) après clôture par le parent.`);
  return ouvertes.length;
}

export default {
  id: "S10",
  titre: "SOS déclenché par l'enfant",
  fonctions: {
    "S10.1": "Un appui sur « Envoyer un SOS » crée l'alerte chez le parent, et l'appel d'urgence reste proposé",
    "S10.2": "L'appli dit la vérité à l'enfant : jamais « tes parents sont prévenus » quand aucun de leurs téléphones ne peut recevoir l'alerte, et elle lui conseille d'appeler",
    "S10.3": "Le SOS envoie la position en direct, même si le partage de position est désactivé",
    "S10.4": "Quand le parent clôt l'alerte, l'envoi de la position s'arrête",
  },

  async executer({ tel, base, verifier, etat, journal }) {
    const cible = etat.lea;
    // Partage de position désactivé par le parent (indépendamment des scénarios précédents) :
    // seul le SOS peut alors envoyer une position.
    await etat.parent.localisation(cible, { mode: "off" });
    await relireLesRegles(tel);
    const t0 = await base.maintenant();
    const sosPositions = () => base.compter("public.location_fixes", `device_id = '${cible.appareilId}' and source = 'sos' and created_at > '${t0}'`);
    let alerte = null;

    try {
      await verifier("S10.1", async () => {
        const affiche = await declencherSos(tel);
        await tel.capture("sos-envoye", "SOS déclenché : l'appli dit à l'enfant où en est son alerte");
        alerte = await jusqua(async () => (await base.lignes(`select id, status from public.sos_events where device_id = '${cible.appareilId}' and created_at > '${t0}'`))[0], { delai: 15_000, quoi: "l'alerte SOS dans la base" });
        exiger(alerte.status === "active", `Alerte dans un état inattendu : ${alerte.status}`);
        return `Alerte SOS « active » reçue par le parent ; l'enfant lit « ${affiche} » ; le bouton d'appel d'urgence reste proposé.`;
      });

      await verifier("S10.2", async () => {
        if (!alerte) throw new NonVerifiable("Le SOS n'est pas parti (S10.1) : rien à vérifier.");
        const conseil = await aucunParentPretendu(tel);
        return `Aucun téléphone de parent abonné aux alertes sur le banc : l'appli ne prétend pas les parents prévenus${conseil ? ` et conseille « ${conseil} »` : ""}.`;
      });

      await verifier("S10.3", async () => {
        const [reglage] = await base.lignes(`select mode from public.location_settings where child_id = '${cible.enfantId}'`);
        exiger(reglage?.mode === "off", `Le partage de position devait être désactivé pour cet essai (mode ${reglage?.mode}).`);
        // Une nouvelle position environ toutes les 12 s est visée ; l'appli accepte une position
        // de moins de 30 s, et la base ignore un doublon : 90 s laissent passer deux relevés distincts.
        const n = await jusqua(async () => { const c = await sosPositions(); return c >= 2 ? c : null; }, { delai: 90_000, pas: 3_000, quoi: "au moins deux positions en direct" });
        return `Partage désactivé par le parent, et pourtant ${n} positions « SOS » reçues en direct : le SOS passe toujours.`;
      });

      await verifier("S10.4", async () => {
        exiger(alerte, "Pas d'alerte à clore.");
        await etat.parent.modifier("sos_events", `id=eq.${alerte.id}`, { status: "resolved", ended_at: new Date().toISOString() });
        // LOT 14 : l'enfant voit que son SOS est terminé (l'appli relit l'état toutes les 15 s).
        if (existe("sos_stage_resolved")) await tel.attendreTexte(M("sos_stage_resolved"), { paquet: APPLI, delai: 45_000 });
        await dormir(25_000);
        const apresCloture = await sosPositions();
        await dormir(30_000);
        const plusTard = await sosPositions();
        exiger(plusTard === apresCloture, `La position continue d'être envoyée après la clôture (${apresCloture} → ${plusTard}).`);
        return `Alerte close par le parent : plus aucune position envoyée (compteur stable à ${plusTard}).`;
      });
    } finally {
      // Aucun SOS laissé ouvert : il diffuserait la position pendant S08, S11 et S12.
      await cloreSos(etat, base, cible.appareilId).catch((e) => journal(`      ⚠ ${e.message}`));
      await tel.accueil();
    }
  },
};
