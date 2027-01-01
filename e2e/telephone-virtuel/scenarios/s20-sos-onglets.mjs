// Le SOS et l'appel d'urgence (112) sont sur l'accueil, UNE seule fois (demande du parent du
// 25/12/2026), entiers sans faire défiler ; les autres onglets n'en ont pas, et « Accueil » les
// ramène à l'écran en un appui.
// L'essai ne compose JAMAIS le 112 : il vérifie seulement que le composeur s'ouvre avec le
// numéro pré-rempli, puis le referme.
import { APPLI } from "../lib/telephone.mjs";
import { jusqua, dormir, lectureStable, normaliser } from "../lib/outils.mjs";
import { exiger, refuserSiDemande, attendreEcranPrincipal, ouvrirOnglet, ONGLETS, cibleActive } from "./commun.mjs";
import { texteAppli as T, motifParmi, egal, estTexte } from "../lib/textes.mjs";
import { SOS_PARTI, cloreSos } from "./s10-sos.mjs";

export const estComposeur = (paquet) => /dialer|incallui|telecom|phone/.test(paquet);

/**
 * Boutons SOS et 112 lisibles à l'écran (sans défiler), avec leur état. `cadres` : la place que
 * prennent ces deux boutons entiers (`sos` et `urgence` sont leurs textes) ; `versions` : les
 * lignes de version (LOT 36) ; `bord` : le bord gauche du contenu. Le tout d'une SEULE lecture.
 */
export async function boutonsDUrgence(tel) {
  const { hauteur } = await tel.taille();
  const appli = (await tel.lireEcran()).filter((e) => e.paquet === APPLI);
  const accueil = appli.find((e) => e.identifiant.endsWith("onglet-accueil") || egal(e.texte, "nav_home"));
  const ecran = appli.filter((e) => e.y > hauteur * 0.03 && e.y < (accueil?.haut ?? hauteur));
  const premier = (liste) => liste.sort((a, b) => a.y - b.y)[0];
  // « SOS » seul ne suffit pas : Android doit aussi transmettre ce que fait le bouton (lecteur d'écran).
  const sos = premier(ecran.filter((e) => e.cliquable && estTexte(e.texte, "sos_button")));
  const urgence = premier(ecran.filter((e) => e.cliquable && estTexte(e.texte, "sos_call_emergency") && /112/.test(e.texte)));
  const reperes = (motif) => ecran.filter((e) => motif.test(e.identifiant));
  const bord = Math.min(...ecran.filter((e) => e.texte).map((e) => e.gauche));
  return { sos, urgence, accueil, hauteur, cadres: reperes(/(sos|urgence)-bouton$/), versions: reperes(/version-appli$/), bord };
}

/** Place des deux boutons et des lignes de version, pour savoir si l'écran bouge encore. */
const position = ({ cadres, versions }) =>
  JSON.stringify([...cadres, ...versions].map((e) => [e.identifiant, e.gauche, e.haut, e.droite, e.bas]));

/** Numéro de l'appli installée, d'après Android. */
export async function versionInstallee(tel) {
  const m = /versionCode=(\d+)/.exec(await tel.shell(`dumpsys package ${APPLI} | grep -m1 versionCode=`, { tolere: true }));
  exiger(m, "Numéro de l'appli installée illisible (dumpsys package).");
  return Number(m[1]);
}

/**
 * Ouvre l'onglet `nom` et vérifie, sans faire défiler. Accueil : un SOS et un 112, utilisables, et
 * rien ne les recouvre. Autres onglets : aucun des deux. Partout : le numéro de version (LOT 36)
 * écrit UNE fois, à gauche, au-dessus des boutons. L'écran est jugé une fois immobile. Rend ce
 * qui a été lu.
 */
export async function verifierOnglet(tel, nom, version, capture) {
  const onglet = `Onglet « ${T(nom)} »`;
  const accueil = nom === "nav_home";
  await ouvrirOnglet(tel, nom);
  const { lecture, stable } = await lectureStable(() => boutonsDUrgence(tel), position);
  const { sos, urgence, cadres, versions, bord } = lecture;
  await tel.capture(`${capture}-${nom.replace("nav_", "").replace("mydata_title", "mes-donnees")}`,
    accueil ? `${onglet} : un seul SOS, un seul appel d'urgence ${T("sos_call_emergency", "112")}, et le numéro de version` : `${onglet} : le numéro de version, sans SOS ni 112 en double`);
  exiger(!(await tel.ecranPause()), `${onglet} : l'écran de pause recouvre l'appli.`);
  exiger(stable, `${onglet} : le SOS, l'appel d'urgence ou la ligne de version changent encore de place après 10 s.`);
  const places = cadres.map((b) => `${b.identifiant.split("/").pop()} [${b.gauche}–${b.droite}] × [${b.haut}–${b.bas}]`).join(", ");
  if (accueil) {
    exiger(sos, `${onglet} : aucun bouton SOS à l'écran sans défiler. Textes : ${tel.textesAffiches(APPLI).slice(0, 20).join(" | ")}`);
    exiger(urgence, `${onglet} : l'appel d'urgence (112) n'est pas à l'écran sans défiler.`);
    exiger(sos.cliquable && sos.actif, `${onglet} : le bouton SOS n'est pas utilisable.`);
    exiger(urgence.cliquable && urgence.actif, `${onglet} : l'appel d'urgence n'est pas utilisable.`);
  }
  exiger(cadres.length === (accueil ? 2 : 0), `${onglet} : ${cadres.length} bouton(s) SOS ou 112 à l'écran (attendu : ${accueil ? "un de chaque" : "aucun, ils sont sur l'accueil"}) : ${places}.`);
  if (accueil) {
    const gauche = cadres.find((e) => e.identifiant.endsWith("sos-bouton"));
    const droite = cadres.find((e) => e.identifiant.endsWith("urgence-bouton"));
    exiger(gauche && droite && gauche.droite < droite.gauche && gauche.haut === droite.haut && gauche.bas === droite.bas,
      `${onglet} : secours mal alignés ou superposés (${places}).`);
    exiger(lecture.accueil && gauche.bas < lecture.accueil.haut && gauche.bas > lecture.hauteur / 2,
      `${onglet} : les secours doivent rester en bas, au-dessus des onglets (${places}).`);
  }
  exiger(versions.length === 1, `${onglet} : ${versions.length} ligne(s) de version à l'écran sans défiler (attendu : 1).`);
  const [ligne] = versions;
  exiger([T("app_version_named", version), T("app_version_short", version)].map(normaliser).includes(normaliser(ligne.texte)),
    `${onglet} : la ligne de version dit « ${ligne.texte} » alors que l'appli installée est la ${version}.`);
  const { largeur } = await tel.taille();
  // Sur tablette, le contenu est une colonne centrée : « à gauche » se juge depuis le bord de la colonne.
  exiger(ligne.gauche < bord + largeur * 0.15,
    `${onglet} : la ligne de version n'est pas à gauche (${ligne.gauche} px sur ${largeur}) : [${ligne.gauche}–${ligne.droite}] × [${ligne.haut}–${ligne.bas}] ; ${places}.`);
  exiger(cadres.every((b) => ligne.bas <= b.haut),
    `${onglet} : la ligne de version [${ligne.haut}–${ligne.bas}] touche le SOS ou l'appel d'urgence, ou n'est pas à sa place : ${places}.`);
  return accueil ? `${T(nom)} (« ${sos.texte} » à ${sos.y} px, « ${urgence.texte} » à ${urgence.y} px, « ${ligne.texte} » à ${ligne.y} px)` : `${T(nom)} (« ${ligne.texte} » à ${ligne.y} px)`;
}

/**
 * Touche « Appel d'urgence 112 » et attend le composeur, « 112 » saisi ; fait `pendant` tant qu'il
 * est ouvert, puis le referme TOUJOURS. Règle n° 3 : l'essai n'appelle JAMAIS le 112, et vérifie
 * que l'appli ne lance pas l'appel non plus. Rend le nom du composeur.
 */
export async function ouvrirComposeur(tel, urgence, capture, legende, pendant = async () => {}) {
  await tel.toucherPoint(urgence.x, urgence.y);
  const composeur = await jusqua(async () => { const p = await tel.premierPlan(); return estComposeur(p) ? p : null; },
    { delai: 15_000, quoi: "l'ouverture du composeur téléphonique" });
  try {
    const numero = await jusqua(async () => (await tel.lireEcran()).find((e) => estComposeur(e.paquet) && e.texte.replace(/\D/g, "") === "112"),
      { delai: 12_000, pas: 1_000, quoi: "le numéro 112 dans le composeur" }).catch(() => null);
    await tel.capture(capture, legende);
    const appel = await tel.appelEnCours();
    exiger(numero, `Le 112 n'est pas pré-rempli dans le composeur. Textes : ${tel.textesAffiches().slice(0, 12).join(" | ")}`);
    exiger(!appel, "Un appel a été lancé automatiquement : l'appli ne doit qu'ouvrir le composeur.");
    await pendant(composeur);
  } finally {
    await tel.shell(`am force-stop ${composeur}`, { tolere: true });   // on ne laisse pas « 112 » saisi
  }
  return composeur;
}

export default {
  id: "S20",
  titre: "SOS et appel d'urgence : une seule fois, sur l'accueil",
  fonctions: {
    "S20.1": "Accueil : un seul bouton SOS et un seul appel d'urgence (112), à l'écran sans faire défiler, utilisables, et rien ne les recouvre ; Mes règles, Mes données, Réglages : aucun des deux ; sur chaque page, le numéro de version de l'appli est écrit une fois, en haut à gauche",
    "S20.2": "Depuis « Réglages », un appui sur « Accueil » montre l'appel d'urgence, qui ouvre le composeur avec le 112 pré-rempli, sans appeler",
    "S20.3": "Depuis « Mes règles », un appui sur « Accueil » puis un sur SOS envoient l'alerte, et l'accueil montre aussitôt où elle en est",
    "S20.4": "Accueil défilé jusqu'en bas : le SOS et le 112 restent visibles, même après le retour en haut",
  },

  async executer({ tel, base, verifier, etat, journal }) {
    const cible = cibleActive(etat);
    await tel.lancerAppli();
    await refuserSiDemande(tel);
    await attendreEcranPrincipal(tel);

    await verifier("S20.1", async () => {
      const version = await versionInstallee(tel);
      const lus = [];
      for (const nom of ONGLETS) {
        lus.push(await verifierOnglet(tel, nom, version, "sos-onglet"));
        // « Mes données » (nom des notices légales et de la console) : l'écran de transparence.
        if (nom === "mydata_title") {
          exiger(await tel.visible(T("shared_screen_title"), { paquet: APPLI }), `L'onglet « ${T(nom)} » n'affiche pas « ${T("shared_screen_title")} ».`);
          const ligne = await tel.defilerJusqua(T("shared_item_usage"), { paquet: APPLI, tentatives: 4 }).catch(() => null);
          exiger(ligne, `L'onglet « ${T(nom)} » n'annonce pas « ${T("shared_item_usage")} ».`);
        }
      }
      return `SOS et 112 une seule fois, sur l'accueil ; numéro de version à sa place sur chaque page : ${lus.join(" ; ")}.`;
    });

    await verifier("S20.2", async () => {
      await ouvrirOnglet(tel, "nav_settings");
      await ouvrirOnglet(tel, "nav_home", { depuisLeHaut: false });
      const { urgence } = await boutonsDUrgence(tel);
      exiger(urgence, "Accueil, ouvert depuis « Réglages » : l'appel d'urgence n'est pas à l'écran.");
      const composeur = await ouvrirComposeur(tel, urgence, "sos-onglet-composeur", "Depuis « Réglages », puis « Accueil » : le composeur s'ouvre avec 112 pré-rempli (l'essai n'appelle jamais)");
      return `Depuis « ${T("nav_settings")} », puis « ${T("nav_home")} » : composeur (${composeur}) ouvert avec « 112 » saisi, aucun appel lancé.`;
    });

    const t0 = await base.maintenant();
    try {
      await verifier("S20.3", async () => {
        await tel.lancerAppli();
        await ouvrirOnglet(tel, "nav_rules");
        await ouvrirOnglet(tel, "nav_home", { depuisLeHaut: false });
        const { sos } = await boutonsDUrgence(tel);
        exiger(sos?.actif, "Accueil, ouvert depuis « Mes règles » : aucun bouton SOS utilisable à l'écran.");
        await tel.toucherPoint(sos.x, sos.y);
        const etatSos = await tel.attendreTexte(motifParmi(...SOS_PARTI, "sos_failed"), { paquet: APPLI, delai: 40_000 });
        await tel.capture("sos-onglet-envoye", "SOS lancé depuis l'accueil : il montre où en est l'alerte");
        exiger(!estTexte(etatSos.texte, "sos_failed"), `L'appli annonce que le SOS n'est pas parti : « ${etatSos.texte} »`);
        const alerte = await jusqua(async () => (await base.lignes(`select id, status from public.sos_events where device_id = '${cible.appareilId}' and created_at > '${t0}'`))[0],
          { delai: 15_000, quoi: "l'alerte SOS dans la base" });
        exiger(alerte.status === "active", `Alerte dans un état inattendu : ${alerte.status}`);
        await ouvrirOnglet(tel, "nav_home", { depuisLeHaut: false });
        const { urgence } = await boutonsDUrgence(tel);
        exiger(urgence, "Après le SOS, l'appel d'urgence n'est plus à l'écran.");
        return `Depuis « ${T("nav_rules")} », « ${T("nav_home")} » puis « ${T("sos_button_big")} » : alerte « active » chez le parent, l'accueil affiche « ${etatSos.texte} » et l'appel d'urgence reste proposé.`;
      });
    } finally {
      // Aucun SOS laissé ouvert : il diffuserait la position pendant les scénarios suivants.
      await cloreSos(etat, base, cible.appareilId).catch((e) => journal(`      ⚠ ${e.message}`));
    }

    await verifier("S20.4", async () => {
      await tel.lancerAppli();
      await ouvrirOnglet(tel, "nav_home");
      const avant = await boutonsDUrgence(tel);
      const placeBarre = (vue) => position({ cadres: vue.cadres, versions: [] });
      for (let i = 0; i < 4; i++) await tel.glisserVersLeBas();
      await dormir(800);
      await tel.capture("sos-accueil-defile", "Accueil défilé jusqu'en bas, les secours restent fixes");
      const bas = await boutonsDUrgence(tel);
      exiger(bas.sos?.actif && bas.urgence?.actif && bas.cadres.length === 2, "Les deux secours doivent rester utilisables en bas de page.");
      exiger(placeBarre(avant) === placeBarre(bas), "Les secours se sont déplacés pendant le défilement.");
      await ouvrirOnglet(tel, "nav_home", { depuisLeHaut: false });
      const { sos, urgence, cadres } = await boutonsDUrgence(tel);
      exiger(placeBarre(bas) === placeBarre({ cadres }), "Les secours ont bougé au retour en haut.");
      await tel.capture("sos-accueil-ramene", "Retour en haut, les deux secours restent fixes");
      exiger(sos?.actif, "Accueil défilé, puis « Accueil » : aucun bouton SOS à l'écran.");
      exiger(urgence?.actif, "Accueil défilé, puis « Accueil » : l'appel d'urgence n'est pas à l'écran.");
      exiger(cadres.length === 2, `Accueil : ${cadres.length} boutons SOS ou 112 (attendu : un de chaque).`);
      return `Accueil défilé, puis « ${T("nav_home")} » : « ${sos.texte} » et « ${urgence.texte} » toujours à l'écran.`;
    });
    await tel.accueil();
  },
};
