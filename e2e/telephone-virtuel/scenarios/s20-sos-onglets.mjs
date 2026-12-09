// LOT 16 — Le SOS et l'appel d'urgence (112) restent à UN appui depuis chaque onglet de la
// nouvelle interface (Accueil, Mes règles, Mes données, Réglages), jamais masqués ni recouverts.
// L'essai ne compose JAMAIS le 112 : il vérifie seulement que le composeur s'ouvre avec le
// numéro pré-rempli, puis le referme.
import { APPLI } from "../lib/telephone.mjs";
import { jusqua, dormir } from "../lib/outils.mjs";
import { exiger, refuserSiDemande, attendreEcranPrincipal, ouvrirOnglet, ONGLETS, cibleActive } from "./commun.mjs";
import { texteAppli as T, motifParmi, egal, estTexte } from "../lib/textes.mjs";
import { SOS_PARTI, cloreSos } from "./s10-sos.mjs";

const estComposeur = (paquet) => /dialer|incallui|telecom|phone/.test(paquet);

/** Boutons SOS et 112 lisibles à l'écran (sans défiler), avec leur état. */
async function boutonsDUrgence(tel) {
  const { hauteur } = await tel.taille();
  const ecran = (await tel.lireEcran()).filter((e) => e.paquet === APPLI && e.y > hauteur * 0.03 && e.y < hauteur * 0.9);
  // Gros bouton de l'accueil (« Alerter mes parents ») ou barre épinglée (« SOS ») : le plus
  // haut à l'écran (l'onglet « Mes données » contient aussi une ligne intitulée « SOS »).
  const premier = (liste) => liste.sort((a, b) => a.y - b.y)[0];
  const sos = premier(ecran.filter((e) => e.cliquable && (estTexte(e.texte, "sos_button") || egal(e.texte, "sos_button_big"))));
  const urgence = premier(ecran.filter((e) => e.cliquable && estTexte(e.texte, "sos_call_emergency") && /112/.test(e.texte)));
  return { sos, urgence, hauteur };
}

export default {
  id: "S20",
  titre: "SOS et appel d'urgence à un appui depuis chaque onglet",
  fonctions: {
    "S20.1": "Sur chaque onglet (Accueil, Mes règles, Mes données, Réglages), le bouton SOS et l'appel d'urgence (112) sont à l'écran sans faire défiler, utilisables, et rien ne les recouvre",
    "S20.2": "Depuis un autre onglet que l'accueil, l'appel d'urgence ouvre le composeur avec le 112 pré-rempli, sans appeler",
    "S20.3": "Depuis un autre onglet que l'accueil, un seul appui sur SOS envoie l'alerte, et l'accueil montre aussitôt où elle en est",
    "S20.4": "Accueil défilé jusqu'en bas : le SOS et l'appel d'urgence restent à l'écran (barre épinglée)",
  },

  async executer({ tel, base, verifier, etat, journal }) {
    const cible = cibleActive(etat);
    await tel.lancerAppli();
    await refuserSiDemande(tel);
    await attendreEcranPrincipal(tel);

    await verifier("S20.1", async () => {
      const lus = [];
      for (const nom of ONGLETS) {
        await ouvrirOnglet(tel, nom);
        const { sos, urgence } = await boutonsDUrgence(tel);
        await tel.capture(`sos-onglet-${nom.replace("nav_", "").replace("mydata_title", "mes-donnees")}`, `Onglet « ${T(nom)} » : le SOS et l'appel d'urgence ${T("sos_call_emergency", "112")} sont à l'écran`);
        exiger(sos, `Onglet « ${T(nom)} » : aucun bouton SOS à l'écran sans défiler. Textes : ${tel.textesAffiches(APPLI).slice(0, 20).join(" | ")}`);
        exiger(urgence, `Onglet « ${T(nom)} » : l'appel d'urgence (112) n'est pas à l'écran sans défiler.`);
        exiger(sos.cliquable && sos.actif, `Onglet « ${T(nom)} » : le bouton SOS n'est pas utilisable.`);
        exiger(urgence.cliquable && urgence.actif, `Onglet « ${T(nom)} » : l'appel d'urgence n'est pas utilisable.`);
        exiger(!(await tel.ecranPause()), `Onglet « ${T(nom)} » : l'écran de pause recouvre l'appli.`);
        // « Mes données » (nom des notices légales et de la console) : l'écran de transparence.
        if (nom === "mydata_title") {
          exiger(await tel.visible(T("shared_screen_title"), { paquet: APPLI }), `L'onglet « ${T(nom)} » n'affiche pas « ${T("shared_screen_title")} ».`);
          const ligne = await tel.defilerJusqua(T("shared_item_usage"), { paquet: APPLI, tentatives: 4 }).catch(() => null);
          exiger(ligne, `L'onglet « ${T(nom)} » n'annonce pas « ${T("shared_item_usage")} ».`);
        }
        lus.push(`${T(nom)} (« ${sos.texte} » à ${sos.y} px, « ${urgence.texte} » à ${urgence.y} px)`);
      }
      return `SOS et 112 à l'écran, utilisables, sur les 4 onglets : ${lus.join(" ; ")}.`;
    });

    await verifier("S20.2", async () => {
      await ouvrirOnglet(tel, "nav_settings");
      const { urgence } = await boutonsDUrgence(tel);
      exiger(urgence, "Onglet « Réglages » : l'appel d'urgence n'est pas à l'écran.");
      await tel.toucherPoint(urgence.x, urgence.y);
      const devant = await jusqua(async () => { const p = await tel.premierPlan(); return estComposeur(p) ? p : null; },
        { delai: 15_000, quoi: "l'ouverture du composeur téléphonique" });
      const numero = await jusqua(async () => (await tel.lireEcran()).find((e) => estComposeur(e.paquet) && e.texte.replace(/\D/g, "") === "112"),
        { delai: 12_000, pas: 1_000, quoi: "le numéro 112 dans le composeur" }).catch(() => null);
      await tel.capture("sos-onglet-composeur", "Depuis « Réglages » : le composeur s'ouvre avec 112 pré-rempli (l'essai n'appelle jamais)");
      const appel = await tel.appelEnCours();
      await tel.shell(`am force-stop ${devant}`, { tolere: true });   // on ne laisse pas « 112 » saisi
      exiger(numero, `Le 112 n'est pas pré-rempli dans le composeur. Textes : ${tel.textesAffiches().slice(0, 12).join(" | ")}`);
      exiger(!appel, "Un appel a été lancé automatiquement : l'appli ne doit qu'ouvrir le composeur.");
      return `Depuis « ${T("nav_settings")} » : composeur (${devant}) ouvert avec « 112 » saisi, aucun appel lancé.`;
    });

    const t0 = await base.maintenant();
    try {
      await verifier("S20.3", async () => {
        await tel.lancerAppli();
        await ouvrirOnglet(tel, "nav_rules");
        const { sos } = await boutonsDUrgence(tel);
        exiger(sos && egal(sos.texte, "sos_button_big"), "Onglet « Mes règles » : la barre SOS épinglée est absente.");
        await tel.toucherPoint(sos.x, sos.y);
        const etatSos = await tel.attendreTexte(motifParmi(...SOS_PARTI, "sos_failed"), { paquet: APPLI, delai: 40_000 });
        await tel.capture("sos-onglet-envoye", "SOS lancé depuis « Mes règles » : l'accueil montre où en est l'alerte");
        exiger(!estTexte(etatSos.texte, "sos_failed"), `L'appli annonce que le SOS n'est pas parti : « ${etatSos.texte} »`);
        const alerte = await jusqua(async () => (await base.lignes(`select id, status from public.sos_events where device_id = '${cible.appareilId}' and created_at > '${t0}'`))[0],
          { delai: 15_000, quoi: "l'alerte SOS dans la base" });
        exiger(alerte.status === "active", `Alerte dans un état inattendu : ${alerte.status}`);
        const { urgence } = await boutonsDUrgence(tel);
        exiger(urgence, "Après le SOS, l'appel d'urgence n'est plus à l'écran.");
        return `Un appui sur « ${T("sos_button_big")} » depuis « ${T("nav_rules")} » : alerte « active » chez le parent, l'accueil affiche « ${etatSos.texte} » et l'appel d'urgence reste proposé.`;
      });
    } finally {
      // Aucun SOS laissé ouvert : il diffuserait la position pendant les scénarios suivants.
      await cloreSos(etat, base, cible.appareilId).catch((e) => journal(`      ⚠ ${e.message}`));
    }

    await verifier("S20.4", async () => {
      await tel.lancerAppli();
      await ouvrirOnglet(tel, "nav_home");
      for (let i = 0; i < 4; i++) await tel.glisserVersLeBas();
      await dormir(800);
      const { sos, urgence } = await boutonsDUrgence(tel);
      await tel.capture("sos-accueil-defile", "Accueil défilé jusqu'en bas : le SOS et le 112 restent à l'écran");
      exiger(sos && sos.cliquable && sos.actif, "Accueil défilé : plus aucun bouton SOS à l'écran.");
      exiger(urgence && urgence.cliquable && urgence.actif, "Accueil défilé : l'appel d'urgence n'est plus à l'écran.");
      return `Accueil défilé : « ${sos.texte} » et « ${urgence.texte} » toujours à l'écran.`;
    });
    await tel.accueil();
  },
};
