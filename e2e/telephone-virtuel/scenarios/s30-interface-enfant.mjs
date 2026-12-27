// LOT 36 — Ce que l'enfant voit et entend, sur le téléphone de Léa (6 ans) :
//  - le message des parents « En grand » ou « En petit », « Avec son » ou « Sans son » : deux choix
//    indépendants, et un compte rendu qui dit ce que le téléphone a décidé (jamais pourquoi) ;
//  - le numéro de version de l'appli sur les cinq onglets, sans gêner le SOS ni le 112.
// Joué juste après S27. Les messages d'abord, téléphone sur l'accueil d'Android ; le composeur
// ensuite : il fait attendre les messages « En grand » 2 minutes. Le 112 n'est JAMAIS appelé.
// Un message SANS choix du son (console d'avant) reste vérifié par S23.
import { APPLI } from "../lib/telephone.mjs";
import { jusqua, dormir, normaliser, NonVerifiable } from "../lib/outils.mjs";
import { texteAppli as T } from "../lib/textes.mjs";
import { exiger, commander, etatCommande, STATUTS_FINAUX, relireLesRegles, attendreEcranPrincipal, ouvrirOnglet, ONGLETS } from "./commun.mjs";
import { boutonsDUrgence, estComposeur, ouvrirComposeur, verifierOnglet, versionInstallee } from "./s20-sos-onglets.mjs";

// Canaux des messages « En petit » (CommandExecutor.kt, AttentionPolicy.SmallChannel).
const CANAL_AVEC_SON = "parent_messages";
/** « Sans son », ou trop tôt après un autre son : bandeau, ni son ni vibration (27/12/2026). */
const CANAL_SANS_BRUIT = "parent_messages_quiet";
/** Appel, SOS, composeur : ni bandeau, ni son, ni vibration. */
const CANAL_CACHE = "parent_messages_silent";

/** La carte « En grand » (message, « J'ai lu », 112) telle que l'enfant la voit, ou null. */
async function carte(tel, texte) {
  const ecran = (await tel.lireEcran()).filter((e) => e.paquet === APPLI);
  const ecrit = (e, attendu) => [e.texte, e.description].some((t) => normaliser(t) === normaliser(attendu));
  const message = ecran.find((e) => normaliser(e.texte).includes(texte));
  const lu = ecran.find((e) => ecrit(e, T("attention_message_read")));
  const urgence = ecran.find((e) => ecrit(e, T("attention_emergency_call", "112")));
  return message && lu ? { message, lu, urgence } : null;
}

/** Attend la carte, la photographie, puis l'enfant touche « J'ai lu » : elle doit se fermer. */
async function lireLaCarte(tel, texte, capture, legende) {
  const vue = await jusqua(() => carte(tel, texte), { delai: 15_000, pas: 500, quoi: "la carte du message en grand" });
  await tel.capture(capture, legende);
  exiger(vue.urgence, `Bouton « ${T("attention_emergency_call", "112")} » absent de la carte : ${tel.textesComplets()}`);
  await tel.toucherPoint(vue.lu.x, vue.lu.y);
  await jusqua(async () => !(await carte(tel, texte)), { delai: 10_000, quoi: "la fermeture de la carte" });
}

/**
 * Sons que l'appli a lancés, d'après le journal du système (`dumpsys audio`) : le son d'un message
 * dure une seconde, il passe facilement entre deux lectures de `tel.sonnerie()`. Rend, pour chaque
 * lecteur de l'appli mis en marche, « alarme » (il s'entend en silencieux) ou « autre ».
 */
async function sonsLances(tel) {
  const { lecteurs } = await tel.sonnerie();   // retient aussi le numéro de l'appli (tel.uidAppli)
  const lignes = (await tel.shell("dumpsys audio", { tolere: true })).split("\n");
  const sons = new Map(lecteurs.map((l) => [/piid:(\d+)/.exec(l)?.[1], /USAGE_ALARM/.test(l) ? "alarme" : "autre"]));
  const nes = lignes.map((l) => /new player piid:(\d+) uid\/pid:(\d+)\//.exec(l)).filter((m) => m && m[2] === tel.uidAppli);
  for (const [, numero] of nes) {
    const siennes = lignes.filter((l) => new RegExp(`piid:${numero}\\b`).test(l));
    if (siennes.some((l) => /event:started/.test(l))) sons.set(numero, siennes.some((l) => /USAGE_ALARM/.test(l)) ? "alarme" : "autre");
  }
  return sons;
}

/** Envoie un message « En grand » ; `sons` : ceux que l'appli a lancés de l'envoi à 5 s après l'affichage. */
async function envoyerEnGrand(ctx, cible, message, sound, capture, legende) {
  const { tel } = ctx;
  const avant = await sonsLances(tel);
  const { resultat } = await commander(ctx, cible, "message", { message, level: "important", sound });
  // Le compte rendu part AVANT le son : on écoute encore après avoir vu la carte.
  await lireLaCarte(tel, message, capture, legende);
  const nouveaux = async () => [...await sonsLances(tel)].filter(([numero]) => !avant.has(numero)).map(([, type]) => type);
  const sons = await jusqua(async () => { const s = await nouveaux(); return s.length ? s : null; }, { delai: 5_000, pas: 500 }).catch(() => []);
  return { resultat, sons };
}

/** Envoie un message « En petit » et rend le compte rendu et la notification (canal compris). */
async function envoyerEnPetit(ctx, cible, message, choix) {
  const { resultat } = await commander(ctx, cible, "message", { message, level: "normal", ...choix });
  const notification = await jusqua(async () => (await ctx.tel.notifications(APPLI)).find((n) => n.texte.includes(message)),
    { delai: 15_000, pas: 500, quoi: "la notification du message en petit" });
  // Un bandeau reste quelques secondes en haut de l'écran : on regarde aussitôt.
  const bandeau = await ctx.tel.visible(message);
  return { resultat, canal: notification.canal, bandeau };
}

/** Le message « En petit » est bien arrivé sans bruit ni bandeau (appel, SOS, composeur), avec ce compte rendu. */
function exigerSansBruit(r, resultat) {
  exiger(r.resultat === resultat, `Compte rendu inattendu : ${r.resultat} (attendu : ${resultat}).`);
  exiger(r.canal === CANAL_CACHE, `Notification sur le canal « ${r.canal} » (attendu : « ${CANAL_CACHE} »).`);
  exiger(!r.bandeau, "La notification s'affiche en bandeau par-dessus l'écran.");
}

/**
 * Téléphone libre : le message « En petit » arrive sur le canal sans bruit, celui qui affiche un
 * bandeau sans son ni vibration (importance haute), avec ce compte rendu. Rend les réglages du canal.
 */
async function exigerBandeauSansBruit(tel, r, resultat) {
  exiger(r.resultat === resultat, `Compte rendu inattendu : ${r.resultat} (attendu : ${resultat}).`);
  exiger(r.canal === CANAL_SANS_BRUIT, `Notification sur le canal « ${r.canal} » (attendu : « ${CANAL_SANS_BRUIT} »).`);
  const canal = await canalEnregistre(tel, CANAL_SANS_BRUIT);
  // Importance 4 (haute) : Android affiche la notification en bandeau ; 2 (basse) la cachait dans le volet.
  exiger(canal.importance === 4 && canal.son === "null" && canal.vibration === "false",
    `Le canal « ${CANAL_SANS_BRUIT} » doit afficher un bandeau sans son ni vibration : ${JSON.stringify(canal)}`);
  return canal;
}

/** Réglages d'un canal de l'appli tels qu'Android les a enregistrés. */
async function canalEnregistre(tel, id) {
  const brut = await tel.shell("dumpsys notification --noredact", { tolere: true });
  const ligne = brut.split("\n").find((l) => l.includes(`mId='${id}'`)) ?? "";
  const lu = (nom) => new RegExp(`\\b${nom}=([^,}]*)`).exec(ligne)?.[1];
  return { importance: Number(lu("mImportance")), son: lu("mSound"), vibration: lu("mVibrationEnabled") };
}

/** Le téléphone sonne normalement : une notification s'y entend. Rend le mode et le volume obtenus. */
async function sonnerieNormale(tel) {
  const volume = async () => Number(/volume is (\d+)/i.exec(await tel.shell("cmd media_session volume --stream 5 --get", { tolere: true }))?.[1] ?? NaN);
  const mode = async () => (await tel.sonnerie()).mode;
  await tel.shell("cmd notification set_dnd off; cmd audio set-ringer-mode NORMAL", { tolere: true });
  for (let i = 0; i < 16 && (await mode()) !== "NORMAL"; i++) await tel.shell("cmd media_session volume --stream 2 --adj raise", { tolere: true });
  for (let i = 0; i < 16 && (await volume()) === 0; i++) await tel.shell("cmd media_session volume --stream 5 --adj raise", { tolere: true });
  return { mode: await mode(), volume: await volume() };
}

/** L'enfant ferme les cartes restées ouvertes après un échec. */
async function fermerLesCartes(tel) {
  for (let i = 0; i < 4; i++) {
    const lu = (await tel.lireEcran()).find((e) => e.paquet === APPLI && normaliser(e.texte) === normaliser(T("attention_message_read")));
    if (!lu) return;
    await tel.toucherPoint(lu.x, lu.y);
    await dormir(1_000);
  }
}

export default {
  id: "S30",
  titre: "Interface de l'enfant : message en grand ou en petit, avec ou sans son ; numéro de version (LOT 36)",
  fonctions: {
    "S30.1": "Message « En grand », « Sans son » : la carte s'affiche en grand et l'appli ne lance aucun son",
    "S30.2": "Message « En petit », « Sans son » : la notification s'affiche (canal en bandeau), sans son ni vibration, et l'appli ne lance aucun son",
    "S30.3": "Message « En grand », « Avec son » : la carte s'affiche en grand et un son se lance, que le mode silencieux ne coupe pas",
    "S30.4": "Deux messages « En petit », « Avec son » envoyés ensemble : un seul sonne (au plus un son toutes les 15 secondes) ; l'autre s'affiche quand même, sans bruit, et aucun ne remplace l'autre dans le volet",
    "S30.5": "« En petit », « Avec son », sans autre son récent : la notification arrive avec son, comme avant",
    "S30.6": "Chez une enfant de 6 ans : le SOS et l'appel d'urgence (112) sont sur l'accueil, une seule fois, à l'écran sans faire défiler, utilisables, et rien ne les recouvre ; sur les cinq onglets, le numéro de version de l'appli est écrit une fois, en haut à gauche, sans les toucher",
    "S30.7": "Composeur ouvert sur le 112 (jamais appelé) : un message « En petit » arrive sans son, sans vibration et sans bandeau, même envoyé « Avec son » ou sans choix du son",
  },

  async executer(ctx) {
    const { tel, verifier, etat, journal, etape } = ctx;
    const cible = etat.lea;
    // Déjà accordés depuis S02 dans un parcours complet ; un essai partiel (« lea,S30 ») commence ici.
    await tel.shell(`appops set ${APPLI} GET_USAGE_STATS allow; appops set ${APPLI} SYSTEM_ALERT_WINDOW allow`);
    await tel.reveiller();
    const sonnerie = await sonnerieNormale(tel);
    journal(`      sonnerie : mode ${sonnerie.mode}, volume des notifications ${sonnerie.volume}`);

    try {
      etape("l'appli repart de zéro : aucun son récent, aucune retenue après un appel d'urgence");
      await relireLesRegles(tel);

      // « Sans son » D'ABORD : juste après un autre son, la règle des 15 secondes suffirait à empêcher le son.
      await verifier("S30.1", async () => {
        const r = await envoyerEnGrand(ctx, cible, "Range ta chambre (essai S30)", false, "message-grand-sans-son", "« En grand », « Sans son » : la carte s'affiche, sans bruit");
        exiger(r.resultat === "message_fullscreen_sound_off", `Compte rendu inattendu : ${r.resultat} (attendu : message_fullscreen_sound_off).`);
        exiger(!r.sons.length, `Un son a été lancé (${r.sons.join(", ")}) alors que le parent a choisi « Sans son ».`);
        return "Carte affichée en grand puis fermée par « J'ai lu » ; aucun son lancé par l'appli ; compte rendu « sans son, comme demandé ».";
      });

      await verifier("S30.2", async () => {
        const avant = await sonsLances(tel);
        const r = await envoyerEnPetit(ctx, cible, "Mets la table (essai S30)", { sound: false });
        const canal = await exigerBandeauSansBruit(tel, r, "message_shown_sound_off");
        await tel.capture("message-petit-sans-son", "« En petit », « Sans son » : le message s'affiche, sans bruit");
        const sons = [...await sonsLances(tel)].filter(([numero]) => !avant.has(numero));
        exiger(!sons.length, `L'appli a lancé ${sons.length} son(s) pour un message « Sans son ».`);
        return `Notification sur le canal « ${CANAL_SANS_BRUIT} » (importance ${canal.importance} : bandeau${r.bandeau ? " vu à l'écran" : ""}, ni son, ni vibration), aucun son lancé par l'appli ; compte rendu « sans son, comme demandé ».`;
      });

      await verifier("S30.3", async () => {
        const r = await envoyerEnGrand(ctx, cible, "Le repas est servi (essai S30)", true, "message-grand-avec-son", "« En grand », « Avec son » : la même carte, avec un son court");
        exiger(r.resultat === "message_fullscreen_sound_on", `Compte rendu inattendu : ${r.resultat} (attendu : message_fullscreen_sound_on).`);
        exiger(r.sons.length === 1, `${r.sons.length} son(s) lancé(s) par l'appli (attendu : 1). Son des notifications du téléphone : ${(await tel.shell("settings get system notification_sound", { tolere: true })).trim()}`);
        exiger(r.sons[0] === "alarme", "Le son du message en grand est coupé par le mode silencieux du téléphone.");
        return "Carte affichée en grand et un son lancé, sur le flux des alarmes ; compte rendu « avec son ».";
      });

      await verifier("S30.4", async () => {
        if (sonnerie.mode !== "NORMAL" || !(sonnerie.volume > 0)) throw new NonVerifiable(`Le téléphone virtuel n'a pas pu être mis en sonnerie normale (mode ${sonnerie.mode}, volume ${sonnerie.volume}).`);
        await relireLesRegles(tel);   // appli relancée : aucun son récent, le premier des deux messages peut sonner
        // Envoyés ENSEMBLE, en une seule écriture : le téléphone les relève d'un coup et les traite l'un
        // après l'autre, à moins de 15 secondes d'écart quel que soit le rythme de ses relèves.
        const textes = ["Pense à tes dents (essai S30)", "Et à ton cartable (essai S30)"];
        const envoyes = await ctx.etat.parent.inserer("commands", textes.map((message) => ({
          family_id: cible.familleId, child_id: cible.enfantId, device_id: cible.appareilId, type: "message", payload: { message, level: "normal", sound: true },
        })));
        exiger(envoyes.length === 2, `Deux commandes attendues, ${envoyes.length} créée(s).`);
        const fins = await jusqua(async () => {
          const etats = await Promise.all(envoyes.map((c) => etatCommande(ctx.base, c.id)));
          return etats.every((e) => STATUTS_FINAUX.includes(e.statut)) ? etats : null;
        }, { delai: 60_000, pas: 2_000, quoi: "le compte rendu des deux messages envoyés ensemble" });
        exiger(fins.every((f) => f.statut === "acked"), `Messages envoyés ensemble : ${fins.map((f) => `${f.statut} (${f.resultat})`).join(", ")}.`);
        const resultats = fins.map((f) => f.resultat).sort();
        exiger(resultats[0] === "message_shown_sound_limited" && resultats[1] === "message_shown_sound_on",
          `Comptes rendus inattendus : ${resultats.join(", ")} (attendu : un « avec son » et un « son non joué à l'arrivée »).`);
        // Chaque message a SA notification : le second ne remplace pas le premier dans le volet (et ne
        // coupe donc pas son son). Les deux restent, chacun sur son canal.
        const texteDe = (resultat) => envoyes[fins.findIndex((f) => f.resultat === resultat)].payload.message;
        const notificationDe = (texte, quoi) => jusqua(async () => (await tel.notifications(APPLI)).find((n) => n.texte.includes(texte)),
          { delai: 15_000, pas: 500, quoi });
        const muette = await notificationDe(texteDe("message_shown_sound_limited"), "la notification du message qui n'a pas sonné");
        await exigerBandeauSansBruit(tel, { resultat: "message_shown_sound_limited", canal: muette.canal }, "message_shown_sound_limited");
        const sonore = await notificationDe(texteDe("message_shown_sound_on"), "la notification du message qui a sonné (elle ne doit pas être remplacée par l'autre)");
        exiger(sonore.canal === CANAL_AVEC_SON, `Le message qui a sonné est sur le canal « ${sonore.canal} » (attendu : « ${CANAL_AVEC_SON} »).`);
        return `Deux messages « Avec son » envoyés ensemble : un seul compte rendu « avec son », sa notification reste sur « ${CANAL_AVEC_SON} » ; l'autre s'affiche à côté sur le canal « ${CANAL_SANS_BRUIT} » (bandeau, ni son ni vibration), et son compte rendu dit que le son n'a pas été joué à l'arrivée, sans dire pourquoi.`;
      });

      await verifier("S30.5", async () => {
        if (sonnerie.mode !== "NORMAL" || !(sonnerie.volume > 0)) throw new NonVerifiable(`Le téléphone virtuel n'a pas pu être mis en sonnerie normale (mode ${sonnerie.mode}, volume ${sonnerie.volume}).`);
        await relireLesRegles(tel);   // appli relancée : comme si le dernier son datait de plus de 15 secondes
        const r = await envoyerEnPetit(ctx, cible, "On part dans dix minutes (essai S30)", { sound: true });
        exiger(r.resultat === "message_shown_sound_on", `Compte rendu inattendu : ${r.resultat} (attendu : message_shown_sound_on).`);
        exiger(r.canal === CANAL_AVEC_SON, `Notification sur le canal « ${r.canal} » (attendu : « ${CANAL_AVEC_SON} »).`);
        return `Notification sur le canal ordinaire « ${CANAL_AVEC_SON} »${r.bandeau ? ", en bandeau" : ""} ; compte rendu « avec son ».`;
      });

      await verifier("S30.6", async () => {
        const version = await versionInstallee(tel);
        await tel.lancerAppli();
        await attendreEcranPrincipal(tel);
        const lus = [];
        for (const nom of ONGLETS) lus.push(await verifierOnglet(tel, nom, version, "interface-lea"));
        return `Sur les 5 onglets de Léa : ${lus.join(" ; ")}.`;
      });

      await verifier("S30.7", async () => {
        await relireLesRegles(tel);   // appli relancée, aucun son récent : seul le composeur impose le silence
        await tel.lancerAppli();
        await ouvrirOnglet(tel, "nav_home");
        const { urgence } = await boutonsDUrgence(tel);
        exiger(urgence, "Accueil : l'appel d'urgence (112) n'est pas à l'écran.");
        const composeur = await ouvrirComposeur(tel, urgence, "interface-lea-composeur", "Accueil de Léa : le composeur s'ouvre avec 112 pré-rempli (l'essai n'appelle jamais)", async () => {
          etape("deux messages « En petit » arrivent pendant que le composeur est ouvert");
          exigerSansBruit(await envoyerEnPetit(ctx, cible, "Où es-tu (essai S30)", { sound: true }), "message_shown_sound_limited");
          exigerSansBruit(await envoyerEnPetit(ctx, cible, "Rappelle-moi (essai S30)", {}), "message_shown");
          await tel.capture("message-petit-composeur", "Composeur ouvert : les messages « En petit » n'affichent rien par-dessus");
          exiger(estComposeur(await tel.premierPlan()), "Le composeur n'est plus au premier plan.");
        });
        return `Composeur (${composeur}) ouvert avec « 112 » saisi, aucun appel ; deux messages reçus, l'un « Avec son », l'autre sans choix du son : canal « ${CANAL_CACHE} », aucun bandeau, composeur toujours devant.`;
      });
    } finally {
      await fermerLesCartes(tel).catch(() => {});
      // Le composeur vient d'être vu : sans relance, l'appli ferait attendre 2 minutes les messages
      // en grand des scénarios suivants. Relancée, elle retire aussi les notifications de l'essai.
      await relireLesRegles(tel).catch((e) => journal(`      ⚠ ${e.message}`));
      await tel.accueil().catch(() => {});
    }
  },
};
