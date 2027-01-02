// Gestes communs à plusieurs scénarios.
import { tmpdir } from "node:os";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { APPLI } from "../lib/telephone.mjs";
import { dormir, jusqua, resteAbsent, normaliser, contient } from "../lib/outils.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, egal, estTexte, existe } from "../lib/textes.mjs";

export const exiger = (condition, message) => { if (!condition) throw new Error(message); };

const BOUTONS_ACCEPTER = { ids: ["permission_allow_button"], textes: ["Allow", "Autoriser"] };
const BOUTONS_REFUSER = { ids: ["permission_deny_button", "permission_deny_and_dont_ask_again_button"], textes: ["Don't allow", "Don’t allow", "Ne pas autoriser", "Refuser"] };

/** Bouton de la question d'Android « Autoriser … à envoyer des notifications ? », s'il est affiché. */
export async function boutonDemande(tel, accepter) {
  const voulu = accepter ? BOUTONS_ACCEPTER : BOUTONS_REFUSER;
  const ecran = await tel.lireEcran();
  return ecran.find((e) => /permissioncontroller|packageinstaller/.test(e.paquet) &&
    (voulu.ids.some((id) => e.identifiant.endsWith(id)) || voulu.textes.includes(e.texte))) ?? null;
}

/**
 * À la première ouverture (et après un retrait de l'autorisation), Android demande :
 * « Autoriser Amana à envoyer des notifications ? ». `accepter` : on
 * touche « Autoriser » ; sinon « Ne pas autoriser ». Rend vrai si la question a été posée.
 */
export async function repondreDemandeNotifications(tel, accepter, { delai = 8_000 } = {}) {
  const fin = Date.now() + delai;
  while (Date.now() < fin) {
    const bouton = await boutonDemande(tel, accepter);
    if (bouton) { await tel.toucherPoint(bouton.x, bouton.y); await dormir(1_000); return true; }
    await dormir(800);
  }
  return false;
}

/**
 * Appli neuve : l'enfant répond « Autoriser ». Vu le 1er janvier 2027 sur Android 16 : juste après
 * l'effacement des données de l'appli, Android retire parfois sa question au bout d'une seconde, sans
 * réponse. L'enfant rouvre alors l'appli, qui la repose. S01.10 juge ensuite le résultat.
 */
export async function autoriserNotificationsAuDepart(tel, options) {
  if (await repondreDemandeNotifications(tel, true, options)) return;
  const accordee = /POST_NOTIFICATIONS: granted=true/.test(await tel.shell(`dumpsys package ${APPLI} | grep POST_NOTIFICATIONS`, { tolere: true }));
  if (accordee) return;
  tel.journal?.("      question d'Android « envoyer des notifications ? » retirée sans réponse : l'appli est rouverte, elle la repose");
  await tel.arreterAppli();
  await tel.lancerAppli();
  await repondreDemandeNotifications(tel, true, options);
}

/**
 * Attend `motif` dans l'appli en répondant « Autoriser » à la question d'Android sur les
 * notifications si elle arrive PENDANT l'attente (émulateur lent : elle peut venir après
 * les 8 s de repondreDemandeNotifications et rester au premier plan). Ni le délai ni ce qui
 * est attendu ne changent ; chaque réponse est écrite au journal. Rend { element, repondu }.
 */
export async function attendreEnAutorisantNotifications(tel, motif, { delai = 30_000 } = {}) {
  let repondu = false;
  const element = await jusqua(async () => {
    const bouton = await boutonDemande(tel, true);
    if (bouton) {
      tel.journal?.("      question d'Android « envoyer des notifications ? » affichée pendant l'attente : « Autoriser » touché");
      await tel.toucherPoint(bouton.x, bouton.y);
      await dormir(1_000);
      repondu = true;
      return null;
    }
    return (await tel.chercher(motif, { paquet: APPLI }))[0];
  }, { delai, pas: 1_000, quoi: `« ${motif} » à l'écran` });
  return { element, repondu };
}

/** L'enfant saisit un code dans le champ d'appairage puis touche « Associer ». */
export async function saisirCode(tel, code, { exigerActif = true } = {}) {
  // Question d'Android sur les notifications restée au premier plan (émulateur lent) :
  // on y répond d'abord, et on l'écrit au journal, avant de chercher le champ.
  const question = await boutonDemande(tel, true);
  if (question) {
    tel.journal?.("      question d'Android « envoyer des notifications ? » au premier plan avant la saisie du code : « Autoriser » touché");
    await tel.toucherPoint(question.x, question.y);
    await dormir(1_000);
  }
  const champ = await jusqua(async () => (await tel.lireEcran()).find((e) => e.paquet === APPLI && e.classe === "android.widget.EditText"),
    { delai: 20_000, quoi: "le champ « Code d'appairage »" });
  await tel.toucherPoint(champ.x, champ.y);
  // Champ vidé (un essai précédent a pu y laisser un code) : fin de ligne puis effacements.
  await tel.shell("input keyevent KEYCODE_MOVE_END");
  await tel.shell(`input keyevent ${Array(12).fill("KEYCODE_DEL").join(" ")}`);
  await tel.saisir(code);
  await tel.fermerClavier();
  const ecran = await tel.lireEcran();
  // La saisie a-t-elle vraiment eu lieu ? (le champ affiche le code groupé « XXXXX-XXXXX »)
  const saisi = ecran.find((e) => e.paquet === APPLI && e.classe === "android.widget.EditText");
  exiger(saisi && normaliser(saisi.texte).replace(/[-\s]/g, "").toUpperCase() === code.toUpperCase(),
    `Le code n'a pas pu être saisi dans le champ (contenu : « ${saisi?.texte ?? "?"} ») : l'essai ne prouverait rien.`);
  const bouton = ecran.find((e) => e.paquet === APPLI && egal(e.texte, "pairing_submit"));
  exiger(bouton, "Bouton « Associer » introuvable.");
  if (exigerActif) exiger(bouton.actif, `Le bouton « Associer » est resté grisé après la saisie du code (${tel.textesComplets()})`);
  await tel.toucherPoint(bouton.x, bouton.y);
  return { boutonActif: bouton.actif };
}

/** Notification de supervision (id 1001) telle que le système la connaît. */
export async function notificationSupervision(tel) {
  return (await tel.notifications(APPLI)).find((n) => n.numero === 1001) ?? null;
}

/**
 * Rouvre l'appli et attend un relevé complet, postérieur à cet appel. L'appli est arrêtée de force :
 * si cela coupe un envoi déjà reçu par le serveur, elle le renvoie à l'identique au démarrage
 * (jamais de doublon), et aucune ligne NOUVELLE n'arrive. Une seconde ouverture lève ce cas ; elle
 * est écrite dans le journal, pour ne jamais passer inaperçue.
 */
export async function collecteComplete({ tel, base, journal }, appareilId, { delai = 75_000, apresOuverture = async () => {} } = {}) {
  const debut = await base.maintenant();
  const recue = async () => (await base.compter("public.device_status", `device_id = '${appareilId}' and created_at > '${debut}' and battery_level is not null`)) > 0;
  await tel.relancerAppli();
  await apresOuverture();
  try { await jusqua(recue, { delai: 45_000, pas: 3_000, quoi: "une collecte complète" }); return; }
  catch (e) { journal?.(`      collecte complète absente après une ouverture, seconde ouverture : ${e.message}`); }
  await tel.relancerAppli();
  await apresOuverture();
  await jusqua(recue, { delai, pas: 3_000, quoi: "une collecte complète, après deux ouvertures de l'appli" });
}

/** Ouvre le volet, vérifie que la notification de supervision s'y LIT, capture, referme. */
export async function supervisionLisibleDansLeVolet(tel, nomCapture, legende) {
  await tel.ouvrirVolet();
  try {
    const vue = await jusqua(async () => (await tel.chercher(T("supervision_notification_title")))[0], { delai: 12_000, quoi: "la notification de supervision dans le volet" });
    if (nomCapture) await tel.capture(nomCapture, legende);
    return vue;
  } finally {
    await tel.fermerVolet();
  }
}

// --- Règles et écran de pause -----------------------------------------------------

/** L'enfant ferme puis rouvre l'appli de supervision : elle relit aussitôt les règles du parent. */
export async function relireLesRegles(tel) {
  await tel.relancerAppli();
  // La supervision doit être relancée : sinon un « pas d'écran de pause » ne prouverait rien.
  await jusqua(() => notificationSupervision(tel), { delai: 25_000, quoi: "la supervision relancée après réouverture de l'appli" });
  await dormir(5_000);   // la boucle relit les règles avant sa première évaluation
  await tel.accueil();
}

/** Ouvre le jeu (ou la vidéo) depuis l'accueil et attend l'écran de pause ; rend ses textes. */
export async function ouvrirEtAttendrePause(tel, { video = false, delai = 25_000 } = {}) {
  await tel.accueil();
  await (video ? tel.lancerVideo() : tel.lancerJeu());
  return jusqua(() => tel.ecranPause(), { delai, pas: 1_000, quoi: "l'écran de pause" });
}

/** Ouvre le jeu (ou la vidéo) et vérifie qu'AUCUN écran de pause n'apparaît pendant `duree`. */
export async function ouvrirSansPause(tel, { video = false, duree = 12_000, supervisionAttendue = true } = {}) {
  await tel.accueil();
  await (video ? tel.lancerVideo() : tel.lancerJeu());
  const tranquille = await resteAbsent(() => tel.ecranPause(), { duree, pas: 2_000 });
  exiger(tranquille, `Un écran de pause s'est affiché alors que rien ne devait bloquer : ${tel.textesAffiches(APPLI).join(" | ")}`);
  const titre = video ? "Vidéo fictive" : "Jeu fictif";
  exiger(await tel.visible(`${titre} — partie en cours`), `L'appli « ${titre} » n'est pas à l'écran.`);
  // Double preuve d'absence : ni le robot ni le gestionnaire de fenêtres ne voient l'écran de pause…
  exiger(!(await tel.fenetrePausePosee()), "Le gestionnaire de fenêtres montre l'écran de pause alors que le robot ne le lit pas : incohérence, essai non probant.");
  // … et la supervision tournait bien pendant l'observation (sauf appareil retiré, où elle doit être arrêtée).
  if (supervisionAttendue) exiger(await notificationSupervision(tel), "La supervision ne tourne plus : l'absence d'écran de pause ne prouve rien.");
}

/** Envoie une commande du parent et attend que le téléphone en accuse réception. */
export const STATUTS_FINAUX = ["acked", "failed", "expired", "cancelled"];

/** État d'une commande ; `resultat` vient de result_code (LOT 13d) s'il existe. */
export async function etatCommande(base, id) {
  const [l] = await base.lignes(`select status::text as statut, to_jsonb(c) ->> 'result_code' as resultat from public.commands c where id = '${id}'`);
  return l ?? { statut: null, resultat: null };
}

/** Envoie une commande du parent et attend que le téléphone l'ait EXÉCUTÉE (statut « acked »). */
/**
 * Envoie une commande et attend son compte rendu. `issuesAttendues` : codes de résultat d'un
 * refus VOULU (LOT 13d : « Où es-tu ? » sans autorisation → location_permission_denied) — la
 * commande est alors bien traitée, et le parent sait pourquoi rien ne vient.
 */
export async function commander(ctx, cible, type, charge = {}, { delai = 50_000, issuesAttendues = [] } = {}) {
  const [commande] = await ctx.etat.parent.commande(cible, type, charge);
  const fin = await jusqua(async () => { const e = await etatCommande(ctx.base, commande.id); return STATUTS_FINAUX.includes(e.statut) ? e : null; },
    { delai, pas: 2_000, quoi: `le compte rendu de la commande « ${type} »` });
  const attendue = fin.statut !== "acked" && issuesAttendues.includes(fin.resultat);
  exiger(fin.statut === "acked" || attendue, `Commande « ${type} » : ${fin.statut}${fin.resultat ? ` (${fin.resultat})` : ""}.`);
  commande.statut = fin.statut;
  commande.resultat = fin.resultat;
  return commande;
}

/** Si Android redemande « Autoriser les notifications ? », l'enfant répond non (essais de coupure). */
export function refuserSiDemande(tel) { return repondreDemandeNotifications(tel, false, { delai: 6_000 }); }

/**
 * Appareil actuellement relié : Hugo après le nouvel appairage (S15.7), sinon Léa tant
 * qu'elle n'a pas été retirée. Si le téléphone n'est plus relié à personne (S15.7 en
 * échec), les scénarios suivants n'ont pas d'objet : on le dit au lieu d'enchaîner des échecs.
 */
export function cibleActive(etat) {
  if (etat.hugo?.appareilId) return etat.hugo;
  if (etat.lea?.appareilId && !etat.retraitLe) return etat.lea;
  throw new Error("Le téléphone n'est plus relié à aucun enfant (nouvel appairage de S15 en échec) : scénario sans objet.");
}

/** L'écouteur de notifications de l'appli est-il relié par le système ? */
export async function ecouteurRelie(tel) {
  const brut = await tel.shell("dumpsys notification", { tolere: true, delai: 30_000 });
  const zone = brut.split(/Live notification listeners/i)[1]?.split(/\n\s*\n/)[0] ?? "";
  return /SafetyNotificationListener/.test(zone);
}

// --- LOT 16 : interface en onglets (Accueil, Messages, Mes règles, Mes données, Réglages) -----------

/** Noms (strings.xml) des pages de l'appli enfant : cinq onglets, et « Appareil », ouvert par la roue du haut. */
export const ONGLETS = ["nav_home", "nav_messages", "nav_coran", "nav_rules", "mydata_title", "nav_settings"];

/** L'écran principal de l'appli (après l'appairage) est affiché : sa barre d'onglets est là. */
export function attendreEcranPrincipal(tel, { delai = 30_000 } = {}) {
  return tel.attendreTexte(M("nav_home"), { paquet: APPLI, delai });
}

/** L'onglet `nom` (élément de l'appli dont le texte, ou la description pour la roue, est EXACTEMENT son libellé). */
async function onglet(tel, nom) {
  return jusqua(async () => (await tel.lireEcran()).find((e) => e.paquet === APPLI && (egal(e.texte, nom) || egal(e.description, nom))),
    { delai: 15_000, quoi: `l'onglet « ${T(nom)} » à l'écran` });
}

/**
 * Ouvre l'onglet `nom` (« nav_home », « nav_messages », « nav_rules », « mydata_title », « nav_settings »), affiché
 * depuis son HAUT : on passe d'abord par un autre onglet (chaque onglet repart en haut quand
 * on y revient), pour que la recherche en faisant défiler voie tout son contenu.
 */
export async function ouvrirOnglet(tel, nom, { depuisLeHaut = true } = {}) {
  if (depuisLeHaut) {
    const autre = await onglet(tel, nom === "nav_rules" ? "nav_home" : "nav_rules");
    await tel.toucherPoint(autre.x, autre.y);
    await dormir(600);
  }
  const cible = await onglet(tel, nom);
  await tel.toucherPoint(cible.x, cible.y);
  await dormir(900);
  return cible;
}

/** L'enfant active le filtre web depuis sa carte de « Réglages » ; le tunnel local s'ouvre. */
export async function activerFiltrage(tel) {
  await tel.shell(`appops set ${APPLI} ACTIVATE_VPN allow`);   // comme en acceptant la demande de connexion d'Android
  await ouvrirOnglet(tel, "nav_settings");
  const bouton = await tel.defilerJusqua(T("permission_filter_action"), { paquet: APPLI });
  await tel.toucherPoint(bouton.x, bouton.y);
  await dormir(1_500);
  // Demande de connexion d'Android (si le consentement n'était pas déjà acquis).
  const [accepter] = await tel.chercher(null, { identifiant: "android:id/button1", paquet: "com.android.vpndialogs" });
  if (accepter) await tel.toucherPoint(accepter.x, accepter.y);
  await jusqua(() => tel.tunnelVpn(), { delai: 20_000, quoi: "l'ouverture du tunnel local du filtre" });
}

/**
 * Carte d'une autorisation dans « Réglages » (`titre` : nom de son titre dans strings.xml).
 * Une autorisation déjà accordée est rangée sous « Tout fonctionne » / « déjà activés » :
 * on déplie alors le détail (rien n'est caché, seulement rangé).
 */
export async function carteAutorisation(tel, titre) {
  await ouvrirOnglet(tel, "nav_settings");
  const trouvee = await tel.defilerJusqua(T(titre), { paquet: APPLI, tentatives: 6 }).catch(() => null);
  if (trouvee) return trouvee;
  await ouvrirOnglet(tel, "nav_settings");
  const detail = await tel.defilerJusqua(motifParmi("settings_show_detail", "settings_granted_show"), { paquet: APPLI, tentatives: 10 });
  await tel.toucherPoint(detail.x, detail.y);
  await dormir(900);
  return tel.defilerJusqua(T(titre), { paquet: APPLI });
}

/** Déconnexion réelle dans les réglages Android, sans simuler le rappel du VPN. */
export async function deconnecterVpn(tel, journal) {
  const REGLAGES = "com.android.settings";
  await tel.shell("am start -a android.settings.VPN_SETTINGS");
  await tel.attendreTexte(T("app_name"), { paquet: REGLAGES, delai: 15_000 });
  // La liste des VPN se rafraîchit chaque seconde : l'écran est relu à chaque tour (jamais de
  // coordonnées périmées). Toucher l'appli connectée ouvre « Déconnecter ce VPN ? » (bouton
  // principal : « Déconnecter ») ; à défaut, roue dentée → « Supprimer le VPN » → confirmer.
  const COUPER = ["disconnect", "déconnecter", "forget vpn", "supprimer le vpn", "forget", "supprimer"];
  await dormir(1_500);
  for (let tour = 0; tour < 6 && (await tel.tunnelVpn()); tour++) {
    const ecran = await tel.lireEcran();
    journal(`      réglages VPN (tour ${tour}) : ${tel.resumeEcran()}`);
    const bouton = ecran.find((e) => e.paquet === REGLAGES && e.identifiant.endsWith("android:id/button1")) ??
      ecran.find((e) => e.paquet === REGLAGES && e.cliquable && COUPER.includes(normaliser(e.texte).toLowerCase()));
    const ligne = ecran.find((e) => e.paquet === REGLAGES && contient(e.texte, T("app_name")));
    const roue = ecran.find((e) => e.paquet === REGLAGES &&
      (e.identifiant.endsWith("settings_button") || /^(settings|paramètres|réglages)$/i.test(e.description)));
    const cible = bouton ?? (tour < 3 ? ligne : roue) ?? ligne;
    if (!cible) break;
    await tel.toucherPoint(cible.x, cible.y);
    await dormir(1_500);
  }
  await jusqua(async () => !(await tel.tunnelVpn()), { delai: 20_000, quoi: "la coupure du filtre depuis les réglages VPN d'Android" });
  await tel.accueil();
}

/** Insère après SOI un segment APP1 « Exif » valide (TIFF, une description ASCII). */
export function avecExif(jpeg, texte) {
  const chaine = Buffer.from(texte + "\0", "latin1");
  const tiff = Buffer.alloc(26 + chaine.length);
  tiff.write("II*\0", 0, "latin1"); tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);                                    // une entrée
  tiff.writeUInt16LE(0x010e, 10); tiff.writeUInt16LE(2, 12);   // ImageDescription, ASCII
  tiff.writeUInt32LE(chaine.length, 14); tiff.writeUInt32LE(26, 18);
  tiff.writeUInt32LE(0, 22);                                   // pas d'IFD suivant
  chaine.copy(tiff, 26);
  const contenu = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const entete = Buffer.from([0xff, 0xe1, (contenu.length + 2) >> 8, (contenu.length + 2) & 0xff]);
  return Buffer.concat([jpeg.subarray(0, 2), entete, contenu, jpeg.subarray(2)]);
}

/** Dépose une photo fictive dans la galerie du téléphone et la fait connaître au sélecteur. */
export async function deposerPhoto(tel, jpeg, nom) {
  const local = join(process.env.DOSSIER_SORTIE || tmpdir(), nom);
  writeFileSync(local, jpeg);
  await tel.adb(["push", local, `/sdcard/Pictures/${nom}`]);
  await tel.shell(`am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/${nom}`, { tolere: true });
  await tel.shell("content call --uri content://media --method scan_volume --arg external_primary", { tolere: true });
  await dormir(3_000);
}

/**
 * Sélecteur de photos DU SYSTÈME, déjà demandé par l'appli : l'enfant touche la première photo, puis
 * « Ajouter » (« Terminé » sur Android 16). Rend la fonction qui le ferme s'il est resté ouvert (il
 * recouvrirait l'appli dans tous les scénarios suivants) et dit s'il l'était.
 */
export async function choisirPhotoDuSysteme(tel, journal) {
  const estSelecteur = (e) => /providers\.media|photopicker|documentsui/.test(e.paquet);
  const fermer = async () => {
    const ouvert = async () => estSelecteur({ paquet: await tel.premierPlan().catch(() => "") });
    const reste = await ouvert();
    for (let i = 0; i < 3 && (await ouvert()); i++) await tel.retour();
    return reste;
  };
  const vignette = await jusqua(async () => (await tel.lireEcran()).find((e) => estSelecteur(e) &&
    (/icon_thumbnail|thumbnail/.test(e.identifiant) || /^(Photo|Image)\b/i.test(e.description))), { delai: 30_000, quoi: "une vignette dans le sélecteur de photos du système" })
    .catch(async (e) => { await fermer(); throw e; });
  await tel.capture("selecteur-photos", "Sélecteur de photos du système (aucune autorisation demandée à l'appli)");
  await tel.toucherPoint(vignette.x, vignette.y);
  const ajouter = await jusqua(async () => (await tel.lireEcran()).find((e) => estSelecteur(e) &&
    (/button_add/.test(e.identifiant) || /^(Add|Ajouter|Done|Terminé|OK)(\W|$)/i.test(e.texte))), { delai: 8_000, quoi: "le bouton « Ajouter » du sélecteur" }).catch(() => null);
  if (ajouter) await tel.toucherPoint(ajouter.x, ajouter.y);
  else journal(`      sélecteur de photos : aucun bouton de validation reconnu — écran : ${tel.resumeEcran(30)}`);
  return fermer;
}
