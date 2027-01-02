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
    "S35.6": "Pièces jointes (vraie API Storage) : envoi, MIME interdit refusé, expiration et effacement d'un message — zéro objet restant",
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
      const rapide = T("chat_quick_coming_young");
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

    await verifier("S35.6", async () => {
      // Point D : essai complet contre la VRAIE pile Supabase Storage (sans service_role).
      const parent = etat.parent;
      const jeton = await parent.jeton();
      const bucket = "message-attachments";
      // Petit JPEG minimal valide (en-tête SOI/APP0/EOI).
      const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9]);
      const storageCall = async (methode, chemin, { corps, contentType } = {}) => {
        const res = await fetch(`${parent.url}/storage/v1/object/${chemin}`, {
          method: methode,
          headers: {
            apikey: parent.cle,
            Authorization: `Bearer ${jeton}`,
            ...(contentType ? { "Content-Type": contentType } : {}),
            ...(methode === "POST" ? { "x-upsert": "false" } : {}),
          },
          body: corps,
        });
        return { statut: res.status, texte: await res.text() };
      };
      const compterObjets = (chemin) => base.compter("storage.objects", `bucket_id = '${bucket}' and name = '${chemin.replaceAll("'", "''")}'`);

      // 1) Envoi valide + expiration + effacement via Storage remove() -> zéro objet restant.
      const prep1 = await parent.rpc("attachment_prepare_upload", {
        p_child_id: lea.enfantId, p_kind: "image", p_mime_type: "image/jpeg",
        p_file_name: "essai-s35.jpg", p_size_bytes: jpeg.byteLength,
      });
      const up1 = await storageCall("POST", `${bucket}/${prep1.storage_path}`, { corps: jpeg, contentType: "image/jpeg" });
      exiger(up1.statut >= 200 && up1.statut < 300, `Téléversement Storage refusé : HTTP ${up1.statut} ${up1.texte}`);
      const [msg1] = await parent.inserer("messages", { family_id: lea.familleId, child_id: lea.enfantId, sender: "parent", body: "Photo essai S35.6 (expiration)" });
      await parent.rpc("attachment_attach_message", { p_attachment_ids: [prep1.id], p_message_id: msg1.id });
      exiger(await compterObjets(prep1.storage_path) === 1, "Objet absent de storage.objects après téléversement.");

      // MIME interdit refusé par allowed_mime_types du compartiment.
      const svgRes = await storageCall("POST", `${bucket}/${lea.familleId}/${lea.enfantId}/interdit.svg`, {
        corps: "<svg xmlns='http://www.w3.org/2000/svg'/>", contentType: "image/svg+xml",
      });
      exiger(svgRes.statut >= 400, `Un fichier SVG a été accepté par Storage (HTTP ${svgRes.statut}).`);

      // Expiration -> attachments_mark_purged refuse tant que le fichier est là, puis DELETE Storage réussit.
      await base.executer(`update public.message_attachments set expires_at = now() - interval '1 hour' where id = '${prep1.id}'`);
      const premature = await parent.rpc("attachments_mark_purged", { p_ids: [prep1.id] });
      exiger(premature === 0, `attachments_mark_purged a marqué ${premature} ligne(s) alors que le fichier existait encore.`);
      const exp1 = await parent.rpc("attachments_expired_paths", { p_family_id: lea.familleId, p_child_id: lea.enfantId });
      exiger(Array.isArray(exp1) && exp1.some((x) => x.storage_path === prep1.storage_path), "Chemin expiré absent de attachments_expired_paths.");
      const rm1 = await storageCall("DELETE", bucket, { corps: JSON.stringify({ prefixes: [prep1.storage_path] }), contentType: "application/json" });
      exiger(rm1.statut >= 200 && rm1.statut < 300, `Suppression Storage sur fichier expiré refusée : HTTP ${rm1.statut} ${rm1.texte}`);
      exiger(await compterObjets(prep1.storage_path) === 0, "Le fichier expiré existe encore dans storage.objects après DELETE.");
      const marked1 = await parent.rpc("attachments_mark_purged", { p_ids: [prep1.id] });
      exiger(marked1 === 1, `attachments_mark_purged après DELETE : ${marked1} (attendu 1).`);

      // 2) Effacement du message par le parent -> chemin mis en file -> DELETE Storage -> zéro objet restant.
      const prep2 = await parent.rpc("attachment_prepare_upload", {
        p_child_id: lea.enfantId, p_kind: "image", p_mime_type: "image/jpeg",
        p_file_name: "essai-s35-del.jpg", p_size_bytes: jpeg.byteLength,
      });
      const up2 = await storageCall("POST", `${bucket}/${prep2.storage_path}`, { corps: jpeg, contentType: "image/jpeg" });
      exiger(up2.statut >= 200 && up2.statut < 300, `2e téléversement Storage refusé : HTTP ${up2.statut} ${up2.texte}`);
      const [msg2] = await parent.inserer("messages", { family_id: lea.familleId, child_id: lea.enfantId, sender: "parent", body: "Photo essai S35.6 (effacement)" });
      await parent.rpc("attachment_attach_message", { p_attachment_ids: [prep2.id], p_message_id: msg2.id });
      await parent.rpc("history_erase", {
        p_kind: "messages", p_child_id: lea.enfantId, p_family_id: lea.familleId, p_ids: [msg2.id], p_dry_run: false,
      });
      const exp2 = await parent.rpc("attachments_expired_paths", { p_family_id: lea.familleId, p_child_id: lea.enfantId });
      const entry2 = (Array.isArray(exp2) ? exp2 : []).find((x) => x.storage_path === prep2.storage_path);
      exiger(entry2, "Après effacement du message, le fichier joint n'apparaît pas dans attachments_expired_paths.");
      const rm2 = await storageCall("DELETE", bucket, { corps: JSON.stringify({ prefixes: [prep2.storage_path] }), contentType: "application/json" });
      exiger(rm2.statut >= 200 && rm2.statut < 300, `Suppression Storage après effacement du message refusée : HTTP ${rm2.statut} ${rm2.texte}`);
      exiger(await compterObjets(prep2.storage_path) === 0, "Le fichier d'un message effacé existe encore dans storage.objects.");
      const marked2 = await parent.rpc("attachments_mark_purged", { p_ids: [entry2.id] });
      exiger(marked2 === 1, `Retrait de la file d'effacement : ${marked2} (attendu 1).`);
      return "Vraie API Storage : envoi JPEG OK, SVG refusé, fichier expiré effacé (0 reste), fichier d'un message effacé purgé via file (0 reste).";
    });
  },
};
