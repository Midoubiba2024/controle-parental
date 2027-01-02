// Nouvelle messagerie de l'enfant (docs/31-MESSAGERIE-ENFANT.md) : recevoir, répondre à un message
// précis, réagir, chercher, effacer un message puis tout, envoyer une image. « Effacer » côté enfant masque : le parent
// garde sa copie. Joué sur le téléphone de Léa (6 ans), juste après S35 ; ses messages sont retirés
// de la base à la fin.
import { APPLI } from "../lib/telephone.mjs";
import { jusqua, resteAbsent } from "../lib/outils.mjs";
import { texteAppli as T, motifAppli as M } from "../lib/textes.mjs";
import { exiger, ouvrirOnglet, avecExif, deposerPhoto, choisirPhotoDuSysteme } from "./commun.mjs";

const QUESTION = "Tu viens a la piscine S38";
const SAC = "Prends ton maillot S38";
const REPONSE = "OuiS38";
const ARRIVE = "Encore un mot S38";
const PHOTO = "PhotoS38";

export default {
  id: "S38",
  titre: "Messagerie de l'enfant : répondre, réagir, chercher, effacer",
  fonctions: {
    "S38.1": "L'enfant reçoit les messages de ses parents dans la conversation",
    "S38.2": "Il réagit à un message : le parent voit la réaction",
    "S38.3": "Il répond à un message précis : le parent voit la réponse et le message cité",
    "S38.4": "Il cherche un mot sur son téléphone, puis revoit le message dans la conversation",
    "S38.5": "Il efface un message après la confirmation : plus sur le téléphone, toujours chez le parent",
    "S38.6": "Il efface tout : un message arrivé pendant la confirmation reste ; le parent garde tout",
    "S38.7": "Il envoie une image choisie dans sa galerie : le parent la reçoit, réduite et sans métadonnées",
  },

  async executer(ctx) {
    const { tel, base, etat, verifier } = ctx;
    const lea = etat.lea;
    const parent = etat.parent;
    const affiche = (texte) => tel.visible(texte, { paquet: APPLI });
    const disparu = (texte) => jusqua(async () => !(await affiche(texte)), { delai: 20_000, pas: 1_000, quoi: `« ${texte} » retiré du téléphone` });
    const toucher = (texte) => tel.toucherImmobile(texte, { paquet: APPLI });
    const onglet = () => ouvrirOnglet(tel, "nav_messages");
    const masque = async (id) => (await base.lignes(`select child_hidden_at is not null as oui from public.messages where id = '${id}'`))[0]?.oui;
    const chezLeParent = (filtre) => parent.rest(`messages?child_id=eq.${lea.enfantId}&${filtre}&select=id,body,reply_to`);
    const ecrireEtEnvoyer = async (texte) => {
      const champ = await jusqua(async () => (await tel.lireEcran()).find((e) => e.paquet === APPLI && e.identifiant.endsWith("messages-champ")), { delai: 10_000, quoi: "le champ « Ton message »" });
      await tel.toucherPoint(champ.x, champ.y);
      await tel.saisir(texte);
      await tel.fermerClavier();
      await toucher(T("messages_send"));
    };
    let question;
    let sac;

    try {
      await verifier("S38.1", async () => {
        await tel.lancerAppli();
        await onglet();
        [question] = await parent.message(lea, QUESTION);
        [sac] = await parent.message(lea, SAC);
        await jusqua(async () => (await affiche(QUESTION)) && (await affiche(SAC)), { delai: 20_000, pas: 1_000, quoi: "les deux messages dans la conversation" });
        await tel.capture("messagerie-recus", "La conversation : les deux messages des parents");
        return "Les deux messages sont affichés.";
      });

      await verifier("S38.2", async () => {
        await toucher(QUESTION);
        const pouce = T("chat_react", "👍");
        await toucher(pouce);
        await jusqua(async () => (await parent.rest(`message_reactions?message_id=eq.${question.id}&select=emoji,author_kind`))
          .some((r) => r.author_kind === "child" && r.emoji === "👍"), { delai: 15_000, quoi: "la réaction chez le parent" });
        await tel.capture("messagerie-reaction", "Réaction posée sur la question");
        return "Le parent voit 👍 de l'enfant.";
      });

      await verifier("S38.3", async () => {
        await toucher(QUESTION);
        await toucher(T("chat_reply"));
        await ecrireEtEnvoyer(REPONSE);
        const [reponse] = await jusqua(async () => { const l = await chezLeParent(`body=eq.${REPONSE}`); return l.length ? l : null; },
          { delai: 15_000, quoi: "la réponse chez le parent" });
        exiger(reponse.reply_to === question.id, `La réponse ne cite pas la question : ${reponse.reply_to}`);
        await tel.capture("messagerie-reponse", "Réponse à un message précis, citation comprise");
        return "La réponse arrive chez le parent, avec le message cité.";
      });

      await verifier("S38.4", async () => {
        await onglet();
        await toucher(T("chat_more"));
        await toucher(T("chat_search"));
        await toucher(T("chat_search"));
        await tel.saisir("maillot");
        await tel.fermerClavier();
        await jusqua(async () => (await affiche(SAC)) && !(await affiche(REPONSE)) && (await tel.visible(M("chat_results"), { paquet: APPLI })),
          { delai: 10_000, quoi: "le seul message qui contient le mot" });
        await tel.capture("messagerie-recherche", "Recherche faite sur le téléphone : un seul message");
        await toucher(T("chat_jump"));
        await jusqua(async () => (await affiche(SAC)) && (await affiche(REPONSE)), { delai: 10_000, quoi: "le retour dans la conversation" });
        return "Le mot est trouvé, puis le message est revu dans la conversation.";
      });

      await verifier("S38.5", async () => {
        await onglet();
        await toucher(SAC);
        await toucher(T("chat_delete"));
        await jusqua(async () => (await affiche(T("chat_warning"))) && (await affiche(T("chat_warning_copy"))), { delai: 10_000, quoi: "la confirmation" });
        await tel.capture("messagerie-confirmation", "Avant d'effacer : ce qui part et ce que les parents gardent");
        await toucher(T("chat_confirm"));
        await disparu(SAC);
        await jusqua(() => masque(sac.id), { delai: 15_000, quoi: "le message masqué côté serveur" });
        exiger((await chezLeParent(`id=eq.${sac.id}`)).length === 1, "Le parent n'a plus le message effacé par l'enfant.");
        await tel.relancerAppli();
        await onglet();
        await jusqua(() => affiche(QUESTION), { delai: 20_000, pas: 1_000, quoi: "la conversation relue après redémarrage" });
        exiger(await resteAbsent(() => affiche(SAC), { duree: 8_000 }), "Le message effacé réapparaît après redémarrage.");
        return "Retiré du téléphone (même après redémarrage), gardé par le parent.";
      });

      await verifier("S38.6", async () => {
        await onglet();
        await toucher(T("chat_more"));
        // Le bas du menu doit rester au-dessus de la barre d'Android : « Fermer » répond au doigt.
        await tel.capture("messagerie-plus", "Le menu « Plus » en entier, avec « Fermer » tout en bas");
        await tel.toucher(T("chat_close"), { paquet: APPLI });
        await disparu(T("chat_delete_all"));
        await toucher(T("chat_more"));
        await toucher(T("chat_delete_all"));
        await jusqua(() => affiche(T("chat_confirm_all")), { delai: 10_000, quoi: "la confirmation de « Tout effacer »" });
        const [tard] = await parent.message(lea, ARRIVE);
        await toucher(T("chat_confirm"));
        await disparu(QUESTION);
        await jusqua(() => affiche(ARRIVE), { delai: 20_000, pas: 1_000, quoi: "le message arrivé pendant la confirmation" });
        await jusqua(() => masque(question.id), { delai: 15_000, quoi: "la question masquée côté serveur" });
        exiger(!(await masque(tard.id)), "Le message arrivé pendant la confirmation a été effacé avec le reste.");
        await tel.capture("messagerie-tout-efface", "Tout effacé : seul le message arrivé ensuite reste");
        const gardes = await chezLeParent("body=like.*S38*");
        exiger(gardes.length === 4, `Le parent devrait garder 4 messages de cet essai, il en a ${gardes.length}.`);
        const reactions = await parent.rest(`message_reactions?message_id=eq.${question.id}&select=emoji`);
        exiger(reactions.some((r) => r.emoji === "👍"), "Le parent ne voit plus la réaction.");
        return "Tout est retiré du téléphone sauf le dernier arrivé ; le parent garde les quatre messages, la réponse et la réaction.";
      });

      await verifier("S38.7", async () => {
        const page = ctx.console?.page;
        exiger(page, "Pas de console ouverte pour fabriquer l'image fictive.");
        const jpeg = avecExif(await page.screenshot({ type: "jpeg", quality: 80 }), "POSITION-FICTIVE 48.8566 2.3522");
        await deposerPhoto(tel, jpeg, "message-photo-fictive.jpg");
        await tel.lancerAppli();
        await onglet();
        await toucher(T("chat_attach"));
        await toucher(T("chat_image"));
        const fermerSelecteur = await choisirPhotoDuSysteme(tel, ctx.journal);
        await jusqua(() => affiche(T("messages_attach_remove")), { delai: 30_000, pas: 1_000, quoi: "l'image prête à partir" })
          .catch(async (e) => {
            const reste = await fermerSelecteur();
            throw new Error(`${e.message} — ${reste ? "le sélecteur de photos était encore ouvert ; " : ""}l'appli refuse l'image : ${await affiche(T("messages_attach_err_type"))}`);
          });
        await tel.capture("messagerie-image-prete", "Image choisie, prête à partir, avec « Retirer »");
        await ecrireEtEnvoyer(PHOTO);
        const [envoye] = await jusqua(async () => { const l = await chezLeParent(`body=eq.${PHOTO}`); return l.length ? l : null; },
          { delai: 30_000, quoi: "le message avec l'image chez le parent" });
        const [piece] = await jusqua(async () => {
          const l = await parent.rest(`message_attachments?message_id=eq.${envoye.id}&select=kind,mime_type,size_bytes,storage_path,sender_role`);
          return l.length ? l : null;
        }, { delai: 30_000, quoi: "l'image rattachée au message" });
        exiger(piece.kind === "image" && piece.mime_type === "image/jpeg" && piece.sender_role === "child", `Pièce inattendue : ${JSON.stringify(piece)}`);
        const reponse = await fetch(`${parent.url}/storage/v1/object/message-attachments/${piece.storage_path}`, {
          headers: { apikey: parent.cle, Authorization: `Bearer ${await parent.jeton()}` },
        });
        exiger(reponse.ok, `Le parent ne peut pas lire l'image : HTTP ${reponse.status}`);
        const recu = Buffer.from(await reponse.arrayBuffer());
        exiger(recu[0] === 0xff && recu[1] === 0xd8, "L'image reçue n'est pas un JPEG.");
        const brut = recu.toString("latin1");
        exiger(!brut.includes("Exif") && !brut.includes("POSITION-FICTIVE"), "Des métadonnées EXIF sont encore dans l'image envoyée.");
        exiger(recu.length <= 600 * 1024, `Image trop lourde : ${recu.length} octets.`);
        await jusqua(() => affiche(PHOTO), { delai: 20_000, pas: 1_000, quoi: "l'image dans la conversation" });
        await tel.capture("messagerie-image-envoyee", "L'image envoyée, dans la conversation de l'enfant");
        return `Image reçue par le parent (${Math.round(recu.length / 1024)} Ko), sans métadonnées.`;
      });
    } finally {
      // Nettoyage : les messages et réactions de cet essai quittent la base (les réactions suivent).
      await base.executer(`delete from public.messages where child_id = '${lea.enfantId}' and body like '%S38'`);
      await tel.accueil();
    }
  },
};
