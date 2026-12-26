// Onglet « Messages » (demande du parent du 26/12/2026 : « il n'arrive pas à les lire, à les consulter,
// à les ouvrir »). Toucher la notification ne faisait rien, et l'appli déjà ouverte ne relisait jamais
// ses messages. Joué sur le téléphone de Léa (6 ans), juste après S30.
import { APPLI } from "../lib/telephone.mjs";
import { jusqua, dormir, normaliser } from "../lib/outils.mjs";
import { texteAppli as T } from "../lib/textes.mjs";
import { exiger, attendreEcranPrincipal, ouvrirOnglet } from "./commun.mjs";

const messageDe = async (base, enfant, auteur, texte) => (await base.lignes(
  `select id, read_at from public.messages where child_id = '${enfant}' and sender = '${auteur}' and body = '${texte.replaceAll("'", "''")}'`))[0] ?? null;

export default {
  id: "S35",
  titre: "Messages entre l'enfant et ses parents, dans leur onglet",
  fonctions: {
    "S35.1": "Toucher la notification d'un message ouvre l'onglet « Messages » : l'enfant lit le texte, et seulement alors le parent le voit « lu »",
    "S35.2": "Onglet « Messages » ouvert : un nouveau message du parent apparaît tout seul en moins de 20 secondes",
    "S35.3": "L'enfant répond en un appui et écrit un message : les deux arrivent chez ses parents, qui reçoivent une alerte",
    "S35.5": "« Écouter » : le téléphone lit le message à voix haute, ou dit franchement qu'il ne sait pas le faire",
    "S35.4": "Depuis l'accueil, « Ouvrir et répondre » mène au message",
  },

  async executer(ctx) {
    const { tel, base, etat, verifier } = ctx;
    const lea = etat.lea;
    const affiche = (texte) => tel.visible(texte, { paquet: APPLI });
    const dansLOnglet = async () => (await tel.lireEcran()).some((e) => e.paquet === APPLI && e.identifiant.endsWith("messages-dernier"));

    await verifier("S35.1", async () => {
      const texte = "Rendez-vous devant ecole S35";
      await tel.accueil();
      // Un premier message attend déjà : Android 16 les regroupe, et toucher le groupe doit ouvrir « Messages ».
      await etat.parent.message(lea, "Premier message S35");
      await jusqua(async () => (await tel.notifications(APPLI)).some((n) => n.texte.includes("Premier message S35")), { delai: 60_000, quoi: "la notification du premier message" });
      await etat.parent.message(lea, texte);
      await jusqua(async () => (await tel.notifications(APPLI)).some((n) => n.texte.includes(texte)), { delai: 60_000, quoi: "la notification du message" });
      await dormir(6_000);   // le bandeau est replié : l'enfant ouvre le volet
      exiger(!(await messageDe(base, lea.enfantId, "parent", texte)).read_at, "Le message est marqué « lu » alors que l'enfant ne l'a pas ouvert.");
      await tel.ouvrirVolet();
      await tel.capture("message-notification", "Le message du parent dans les notifications de l'enfant");
      const ligne = await jusqua(async () => (await tel.lireEcran()).find((e) => normaliser(e.texte).includes(normaliser(texte))), { delai: 10_000, quoi: "le message dans le volet" });
      await tel.toucherPoint(ligne.x, ligne.y);
      await jusqua(async () => (await dansLOnglet()) && (await affiche(texte)), { delai: 20_000, quoi: "le message dans l'onglet « Messages »" });
      await tel.capture("message-ouvert", "Notification touchée : l'onglet « Messages » s'ouvre sur le message, en grand");
      await jusqua(async () => (await messageDe(base, lea.enfantId, "parent", texte))?.read_at, { delai: 20_000, quoi: "« lu » côté parent" });
      return "Notification touchée → onglet « Messages », texte affiché en grand ; « lu » posé après l'ouverture seulement.";
    });

    await verifier("S35.2", async () => {
      const texte = "Deuxieme message S35";
      await tel.lancerAppli();
      await attendreEcranPrincipal(tel);
      await ouvrirOnglet(tel, "nav_messages");
      const depart = Date.now();
      await etat.parent.message(lea, texte);
      await jusqua(() => affiche(texte), { delai: 20_000, pas: 1_000, quoi: "le nouveau message dans l'onglet ouvert" });
      return `Nouveau message affiché tout seul ${Math.round((Date.now() - depart) / 1000)} s après son envoi.`;
    });

    await verifier("S35.3", async () => {
      await ouvrirOnglet(tel, "nav_messages");
      const rapide = T("messages_quick_coming");
      await tel.toucherImmobile(rapide, { paquet: APPLI });
      await jusqua(() => messageDe(base, lea.enfantId, "child", rapide), { delai: 15_000, quoi: "la réponse en un appui chez le parent" });
      await tel.capture("message-reponse", "Réponse en un appui : « Message envoyé à tes parents »");

      await ouvrirOnglet(tel, "nav_messages");
      const champ = await jusqua(async () => (await tel.lireEcran()).find((e) => e.paquet === APPLI && e.identifiant.endsWith("messages-champ")), { delai: 10_000, quoi: "le champ « Ton message »" });
      await tel.toucherPoint(champ.x, champ.y);
      await tel.saisir("BonjourS35");
      await tel.fermerClavier();
      await tel.toucherImmobile(T("messages_send"), { paquet: APPLI });
      await jusqua(() => messageDe(base, lea.enfantId, "child", "BonjourS35"), { delai: 15_000, quoi: "le message écrit chez le parent" });
      const [alerte] = await base.lignes(`select count(*)::int as n from public.parent_alerts where child_id = '${lea.enfantId}' and type = 'message' and last_occurred_at > now() - interval '3 minutes'`);
      exiger(alerte.n > 0, "Le parent n'a reçu aucune alerte pour les messages de l'enfant.");
      return `« ${rapide} » en un appui et « BonjourS35 » au clavier sont arrivés ; le parent en est alerté.`;
    });

    await verifier("S35.5", async () => {
      // Assez long pour que la lecture dure plus que deux relevés de l'écran (environ une seconde chacun).
      const texte = "Rendez-vous ce soir devant la grande porte, prends bien ton sac, ton manteau, ta gourde et ton livre";
      await etat.parent.message(lea, texte);
      await ouvrirOnglet(tel, "nav_messages");
      await jusqua(() => affiche(texte), { delai: 20_000, pas: 1_000, quoi: "le message à écouter" });
      await tel.toucherImmobile(T("message_listen"), { paquet: APPLI });
      const suite = await jusqua(async () => (await affiche(T("message_listen_unavailable"))) ? "indisponible" : (await affiche(T("message_listen_stop"))) ? "lecture" : null,
        { delai: 20_000, pas: 300, quoi: "la réponse du bouton « Écouter »" });
      await tel.capture("message-ecouter", "« Écouter » : la lecture du message à voix haute");
      if (suite === "lecture") await jusqua(async () => (await affiche(T("message_listen"))) || (await affiche(T("message_listen_unavailable"))), { delai: 40_000, quoi: "la fin de la lecture" });
      return suite === "lecture" ? "Le message a été lu, puis le bouton est revenu à « Écouter »." : "Cette image d'Android n'a pas de voix française hors ligne : l'appli le dit à l'enfant.";
    });

    await verifier("S35.4", async () => {
      await ouvrirOnglet(tel, "nav_home");
      await tel.capture("accueil-message", "Accueil : le dernier message et « Ouvrir et répondre »");
      await tel.toucherImmobile(T("home_open_messages"), { paquet: APPLI });
      await jusqua(dansLOnglet, { delai: 10_000, quoi: "l'onglet « Messages » depuis l'accueil" });
      await tel.accueil();
      return "« Ouvrir et répondre » mène à l'onglet « Messages ».";
    });
  },
};
