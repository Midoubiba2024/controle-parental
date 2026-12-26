// LOT 20 — SOS enrichi : relais SMS / WhatsApp vers le parent (prestataire SIMULÉ local),
// message de l'enfant ajouté APRÈS le SOS, bouton « Appeler papa / maman ».
import { tmpdir } from "node:os";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { APPLI } from "../lib/telephone.mjs";
import { dormir, jusqua } from "../lib/outils.mjs";
import { motifAppli as M, texteAppli as T } from "../lib/textes.mjs";
import { RelaisSimule, adresseHoteDocker } from "../lib/relais-simule.mjs";
import { exiger, relireLesRegles, attendreEcranPrincipal, ouvrirOnglet } from "./commun.mjs";
import { declencherSos, cloreSos } from "./s10-sos.mjs";

// Numéro de la plage réservée à la fiction (ARCEP : 06 39 98 xx xx).
const NUMERO = "+33639980001";
// LOT 26 : ligne Free FICTIVE et identifiants Free INVENTÉS (fausse API Free du banc).
const NUMERO_FREE = "+33639980026";
const FREE_USER = "26262626";
const FREE_KEY = "CleFictiveBancS24";

export default {
  id: "S24",
  titre: "SOS enrichi : relais SMS / WhatsApp, message de l'enfant, « Appeler papa »",
  fonctions: {
    "S24.1": "Relais configuré vers un prestataire simulé : la console affiche SMS et WhatsApp « configurés »",
    "S24.2": "Le parent ajoute son numéro dans Réglages → « Être prévenu d'un SOS » et le vérifie avec le code reçu par SMS ; « Envoyer un test » arrive",
    "S24.3": "SOS de l'enfant : enregistré tout de suite, puis SMS et WhatsApp reçus (prénom, heure, lien) sans position ; 112 toujours proposé",
    "S24.4": "L'enfant ajoute un message rapide et un texte libre APRÈS le SOS : visibles sur la fiche du SOS dans la console, et relayés par SMS",
    "S24.5": "« Appeler Papa » ouvre le composeur avec le numéro pré-rempli, sans lancer d'appel",
    "S24.6": "L'enfant joint une photo (sélecteur du système) : elle arrive SANS métadonnées EXIF, gardée en base, visible du parent sur la fiche du SOS ; après la purge des 30 jours, plus lisible",
    "S24.7": "Numéro Free : le parent choisit l'opérateur, saisit identifiant et clé (fictifs) ; code et SMS d'essai arrivent par la fausse API Free (route signée v2) ; la clé n'est jamais réaffichée ni gardée en clair",
  },

  async executer({ tel, base, verifier, etat, journal, console: consoleParent }) {
    const cible = etat.lea;
    const [{ secret }] = await base.lignes("select hmac_secret as secret from app.relay_config");
    const relais = await RelaisSimule.demarrer({ secret, dossier: process.env.DOSSIER_SORTIE || tmpdir(), journal });
    const hote = await adresseHoteDocker();
    journal(`      relais simulé : http://${hote}:${relais.port}/sos-relay`);
    const page = consoleParent?.page;
    const vue = async (v) => {
      await page.evaluate((x) => localStorage.setItem("cp.view", x), v);
      await page.reload();
      // LOT 32 : les parties de Réglages sont fermées à l'arrivée.
      if (v === "settings") {
        const { ouvrirReglages } = await import("../../../apps/parent-web/e2e/lib/reglages.mjs");
        await ouvrirReglages(page, "sos");
      }
    };
    const tick = () => base.executer("select app.relay_tick()").catch(() => {});
    // LOT 16 : la carte des compléments est dans la section SOS de l'onglet Accueil ;
    // l'onglet est rouvert depuis son haut (passage par un autre onglet).
    const accueil = async () => {
      await tel.lancerAppli();
      await attendreEcranPrincipal(tel, { delai: 20_000 });
      await ouvrirOnglet(tel, "nav_home");
    };
    let sos = null;

    try {
      await verifier("S24.1", async () => {
        await base.executer(`update app.relay_config set function_url = 'http://${hote}:${relais.port}/sos-relay',
          console_url = '${consoleParent?.adresse ?? "http://127.0.0.1/"}', enabled = true,
          probed_at = null, probe_request_id = null, probe_error = null`);
        const pret = await jusqua(async () => {
          await tick();
          const [c] = await base.lignes("select sms_ready, whatsapp_ready, probe_error from app.relay_config");
          return c.sms_ready && c.whatsapp_ready ? c : null;
        }, { delai: 60_000, pas: 2_000, quoi: "la réponse de la sonde d'état (pg_net → fonction de relais)" });
        exiger(page, "Console parent non ouverte (S01).");
        await vue("settings");
        await page.getByTestId("relay-channel-sms").getByText(/Configuré/).waitFor({ timeout: 20_000 });
        await page.getByTestId("relay-channel-whatsapp").getByText(/Configuré/).waitFor({ timeout: 5_000 });
        await page.getByTestId("sos-relay-settings").scrollIntoViewIfNeeded();
        await consoleParent.capture("relais-configure", "Réglages → « Être prévenu d'un SOS » : SMS et WhatsApp configurés", "S24");
        return `Sonde signée lue par la base (SMS ${pret.sms_ready}, WhatsApp ${pret.whatsapp_ready}) ; la console affiche les deux canaux « configurés ».`;
      });

      await verifier("S24.2", async () => {
        const t0 = Date.now();
        await page.getByTestId("relay-new-phone").fill("06 39 98 00 01");
        await page.getByTestId("relay-new-label").fill("Papa");
        await page.getByTestId("relay-add").click();
        const code = await jusqua(async () => {
          await tick();
          const m = relais.recus({ canal: "sms", a: NUMERO, depuis: t0 }).find((x) => /code/i.test(x.texte ?? ""));
          return m ? /\b(\d{6})\b/.exec(m.texte)?.[1] : null;
        }, { delai: 45_000, pas: 1_500, quoi: "le SMS du code de vérification chez le prestataire simulé" });
        await page.getByTestId("relay-code").fill(code);
        await page.getByTestId("relay-verify").click();
        await page.getByText(/Vérifié/).first().waitFor({ timeout: 15_000 });
        // WhatsApp activé pour ce numéro, puis un essai SMS.
        // Case pilotée par le serveur (réglage enregistré puis relu) : on clique, puis on
        // attend qu'elle soit cochée — check() de Playwright exige un changement immédiat.
        await page.getByTestId("relay-toggle-whatsapp").click();
        await jusqua(async () => (await page.getByTestId("relay-toggle-whatsapp").isChecked()) || null,
          { delai: 15_000, pas: 500, quoi: "la case WhatsApp cochée" });
        const t1 = Date.now();
        await page.getByTestId("relay-test-sms").click();
        const essai = await jusqua(async () => { await tick(); return relais.recus({ canal: "sms", a: NUMERO, depuis: t1 })[0]; },
          { delai: 45_000, pas: 1_500, quoi: "le SMS d'essai chez le prestataire simulé" });
        await page.getByTestId("relay-notice").waitFor({ timeout: 20_000 });
        await consoleParent.capture("relais-numero-verifie", "Numéro vérifié par code, WhatsApp activé, essai envoyé", "S24");
        const [ligne] = await base.lignes(`select verified_at is not null as ok, whatsapp_enabled from public.parent_phones where phone = '${NUMERO}'`);
        exiger(ligne?.ok && ligne.whatsapp_enabled, "Numéro non vérifié ou WhatsApp non activé en base.");
        return `Code reçu par SMS (simulé) et saisi dans la console : numéro vérifié ; essai reçu « ${RelaisSimule.texte(essai).slice(0, 60)}… ».`;
      });

      await verifier("S24.3", async () => {
        await relireLesRegles(tel);
        const avant = await base.maintenant();
        const t0 = Date.now();
        const affiche = await declencherSos(tel);
        sos = await jusqua(async () => (await base.lignes(`select id, created_at from public.sos_events
            where device_id = '${cible.appareilId}' and created_at > '${avant}'`))[0], { delai: 15_000, quoi: "le SOS dans la base" });
        const retard = (Date.parse(sos.created_at) - Date.parse(avant)) / 1000;
        exiger(retard < 20, `Le SOS a mis ${retard.toFixed(1)} s à être enregistré.`);
        const recus = await jusqua(async () => {
          await tick();
          const s = relais.recus({ a: NUMERO, depuis: t0 }).filter((m) => /SOS de/.test(RelaisSimule.texte(m)));
          return s.some((m) => m.canal === "sms") && s.some((m) => m.canal === "whatsapp") ? s : null;
        }, { delai: 60_000, pas: 1_500, quoi: "le SMS et le WhatsApp du SOS chez le prestataire simulé" });
        exiger(recus.filter((m) => m.canal === "sms").length === 1, `${recus.filter((m) => m.canal === "sms").length} SMS reçus pour un SOS (attendu : 1).`);
        const [premier] = await base.lignes(`select min(created_at) as t from app.sos_relay_outbox where sos_id = '${sos.id}'`);
        exiger(Date.parse(premier.t) >= Date.parse(sos.created_at), "Un relais a été créé avant le SOS lui-même.");
        for (const m of recus) {
          const texte = RelaisSimule.texte(m);
          exiger(/Léa/.test(texte) && /\d{2}:\d{2}/.test(texte), `Message sans prénom ni heure : ${texte}`);
          // SMS : un seul message, sans lien (demande du parent, 26/12/2026). WhatsApp : lien court.
          if (m.canal === "sms") exiger(!/https?:/.test(texte) && /Ouvrez l'application parent\.$/.test(texte), `SMS du SOS avec un lien, ou sans consigne : ${texte}`);
          else exiger(texte.includes(`?alert=sos&sos=${sos.id.slice(0, 8)}`), `Lien court vers la fiche du SOS absent : ${texte}`);
          exiger(!/\b\d{1,2}\.\d{4,}\b/.test(texte), `Une position semble figurer dans le message : ${texte}`);
        }
        // L'enfant lit la vérité : le SMS a été accepté → « l'alerte est partie vers tes parents ».
        const etatLu = await tel.attendreTexte(M("sos_stage_notified"), { paquet: APPLI, delai: 45_000 }).catch(() => null);
        await tel.capture("sos-relaye", "SOS relayé par SMS et WhatsApp : l'enfant voit que l'alerte est partie, le 112 reste proposé");
        exiger(etatLu, `L'enfant ne lit pas « ${T("sos_stage_notified")} » alors que le SMS a été accepté.`);
        await ouvrirOnglet(tel, "nav_home", { depuisLeHaut: false });   // ramène le SOS et le 112 à l'écran
        exiger(await tel.visible(M("sos_call_emergency"), { paquet: APPLI }), "Le bouton d'appel d'urgence n'est plus proposé.");
        return `SOS enregistré en ${retard.toFixed(1)} s ; ${recus.length} message(s) reçu(s) (SMS et WhatsApp) avec prénom et heure, sans position (un seul SMS, sans lien) ; l'enfant lit « ${affiche} » puis « tes parents prévenus ».`;
      });

      await verifier("S24.4", async () => {
        exiger(sos, "Pas de SOS (S24.3).");
        const t0 = Date.now();
        const ajout = await tel.toucherImmobile(M("sos_extras_add_message"), { paquet: APPLI });
        await tel.attendreDisparition(M("sos_extras_add_message"), { paquet: APPLI, delai: 8_000 }).catch(async () => {
          const [reste] = await tel.chercher(M("sos_extras_add_message"), { paquet: APPLI });
          throw new Error(`Le doigt a touché « ${T("sos_extras_add_message")} » en (${ajout.x}, ${ajout.y}), mais les messages rapides ne s'ouvrent pas ; bouton maintenant en (${reste?.x}, ${reste?.y}).`);
        });
        await tel.defilerJusqua(M("sos_quick_lost"), { paquet: APPLI });
        await tel.toucher(M("sos_quick_lost"), { paquet: APPLI });
        await tel.defilerJusqua(M("sos_extras_text_label"), { paquet: APPLI });
        await tel.toucher(M("sos_extras_text_label"), { paquet: APPLI });
        await tel.saisir("gare");
        await tel.fermerClavier();
        await tel.defilerJusqua(M("sos_extras_send"), { paquet: APPLI });
        await tel.toucher(M("sos_extras_send"), { paquet: APPLI });
        const notes = await jusqua(async () => {
          const n = await base.lignes(`select quick_code, body from public.sos_notes where sos_id = '${sos.id}' order by created_at`);
          return n.length >= 2 ? n : null;
        }, { delai: 45_000, quoi: "les deux messages de l'enfant dans la base" });
        exiger(notes[0].quick_code === "lost" && notes[1].body === "gare", `Messages inattendus : ${JSON.stringify(notes)}`);
        await tel.defilerJusqua(M("sos_extras_state_sent"), { paquet: APPLI }).catch(() => {});
        await tel.capture("sos-message", "Messages ajoutés au SOS : l'enfant voit qu'ils sont envoyés à ses parents");
        const sms = await jusqua(async () => {
          await tick();
          return relais.recus({ canal: "sms", a: NUMERO, depuis: t0 }).find((m) => /Message de Léa/.test(m.texte ?? ""));
        }, { delai: 75_000, pas: 2_000, quoi: "le SMS portant le message de l'enfant" });
        exiger(/Je suis perdu\(e\)/.test(sms.texte) && /gare/.test(sms.texte), `SMS sans les messages : ${sms.texte}`);
        await vue("security");
        await page.getByText("« Je suis perdu(e) »").first().waitFor({ timeout: 25_000 });
        await page.getByText("« gare »").first().waitFor({ timeout: 10_000 });
        await page.getByTestId("sos-details").first().scrollIntoViewIfNeeded();
        await consoleParent.capture("fiche-sos", "Fiche du SOS : messages de l'enfant et SMS / WhatsApp envoyés", "S24");
        return `Message rapide et texte libre enregistrés après le SOS, visibles sur la fiche du SOS de la console et relayés : « ${sms.texte.split("\n")[0]} ».`;
      });

      await verifier("S24.5", async () => {
        const estComposeur = (paquet) => /dialer|incallui|telecom|phone/.test(paquet);
        await accueil();
        // Texte EXACT « Appeler Papa » : le motif générique « Appeler … » reconnaîtrait aussi
        // « Appeler le 112 », placé au-dessus (et l'essai ne doit jamais toucher ce bouton-là).
        const appelerPapa = new RegExp(`^${T("sos_extras_call_parent", "Papa").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
        await tel.defilerJusqua(appelerPapa, { paquet: APPLI });
        await tel.toucher(appelerPapa, { paquet: APPLI });
        const devant = await jusqua(async () => { const p = await tel.premierPlan(); return estComposeur(p) ? p : null; },
          { delai: 15_000, quoi: "l'ouverture du composeur" });
        const numero = await jusqua(async () => (await tel.lireEcran()).find((e) => estComposeur(e.paquet) && e.texte.replace(/\D/g, "").endsWith("639980001")),
          { delai: 12_000, pas: 1_000, quoi: "le numéro de Papa dans le composeur" }).catch(() => null);
        await tel.capture("appeler-papa", "« Appeler Papa » : composeur ouvert, numéro pré-rempli, aucun appel lancé");
        exiger(numero, `Numéro de Papa non pré-rempli. Textes : ${tel.textesAffiches().slice(0, 12).join(" | ")}`);
        exiger(!(await tel.appelEnCours()), "Un appel a été lancé automatiquement.");
        await tel.shell(`am force-stop ${devant}`, { tolere: true });
        return `Composeur (${devant}) ouvert avec le numéro de Papa ; aucun appel lancé.`;
      });

      await verifier("S24.6", async () => {
        exiger(sos, "Pas de SOS (S24.3).");
        // Photo FICTIVE avec une EXIF portant une « position » : elle ne doit jamais sortir du téléphone.
        const jpeg = avecExif(await page.screenshot({ type: "jpeg", quality: 80 }), "POSITION-FICTIVE 48.8566 2.3522");
        const local = join(process.env.DOSSIER_SORTIE || tmpdir(), "photo-fictive-exif.jpg");
        writeFileSync(local, jpeg);
        await tel.adb(["push", local, "/sdcard/Pictures/sos-photo-fictive.jpg"]);
        await tel.shell("am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/sos-photo-fictive.jpg", { tolere: true });
        await tel.shell("content call --uri content://media --method scan_volume --arg external_primary", { tolere: true });
        await dormir(3_000);
        const t0 = Date.now();
        await accueil();
        await tel.defilerJusqua(M("sos_photos_choose"), { paquet: APPLI });
        await tel.toucher(M("sos_photos_choose"), { paquet: APPLI });
        // Sélecteur de photos DU SYSTÈME : l'enfant touche la photo, puis « Ajouter » (« Terminé » sur Android 16).
        const estSelecteur = (e) => /providers\.media|photopicker|documentsui/.test(e.paquet);
        // En cas d'échec seulement : resté ouvert, il recouvrirait l'appli dans tous les scénarios suivants.
        const fermerSelecteur = async () => {
          const ouvert = async () => estSelecteur({ paquet: await tel.premierPlan().catch(() => "") });
          const reste = await ouvert();
          for (let i = 0; i < 3 && (await ouvert()); i++) await tel.retour();
          return reste;
        };
        const vignette = await jusqua(async () => (await tel.lireEcran()).find((e) => estSelecteur(e) &&
          (/icon_thumbnail|thumbnail/.test(e.identifiant) || /^(Photo|Image)\b/i.test(e.description))), { delai: 30_000, quoi: "une vignette dans le sélecteur de photos du système" })
          .catch(async (e) => { await fermerSelecteur(); throw e; });
        await tel.capture("selecteur-photos", "Sélecteur de photos du système (aucune autorisation demandée à l'appli)");
        await tel.toucherPoint(vignette.x, vignette.y);
        const ajouter = await jusqua(async () => (await tel.lireEcran()).find((e) => estSelecteur(e) &&
          (/button_add/.test(e.identifiant) || /^(Add|Ajouter|Done|Terminé|OK)(\W|$)/i.test(e.texte))), { delai: 8_000, quoi: "le bouton « Ajouter » du sélecteur" }).catch(() => null);
        if (ajouter) await tel.toucherPoint(ajouter.x, ajouter.y);
        else ctx.journal(`      sélecteur de photos : aucun bouton de validation reconnu — écran : ${tel.resumeEcran(30)}`);
        const photo = await jusqua(async () => (await base.lignes(`select id, width, height from public.sos_photos
            where sos_id = '${sos.id}'`))[0], { delai: 60_000, pas: 2_000, quoi: "la photo dans la base" })
          .catch(async (e) => {
            const reste = await fermerSelecteur();
            const illisible = await tel.visible(M("sos_photos_unreadable"), { paquet: APPLI }).catch(() => false);
            throw new Error(`${e.message} — ${reste ? "le sélecteur de photos était encore ouvert ; " : ""}l'appli dit « photo illisible » : ${illisible}`);
          });
        // Lecture par le parent (RPC : autorité parentale vérifiée, consultation journalisée).
        const lue = await etat.parent.rpc("sos_photo_get", { p_photo: photo.id });
        exiger(lue?.jpeg_base64, `Le parent ne peut pas lire la photo : ${JSON.stringify(lue).slice(0, 200)}`);
        const recu = Buffer.from(String(lue.jpeg_base64).replace(/\s/g, ""), "base64");
        exiger(recu[0] === 0xff && recu[1] === 0xd8, "L'image reçue n'est pas un JPEG.");
        const brut = recu.toString("latin1");
        exiger(!brut.includes("Exif") && !brut.includes("POSITION-FICTIVE"), "Des métadonnées EXIF sont encore dans la photo envoyée.");
        exiger(Math.max(photo.width, photo.height) <= 1600, `Photo non réduite : ${photo.width}×${photo.height}.`);
        const journal = await base.compter("public.audit_log", `action = 'view.sos_photo' and subject_child_id = '${cible.enfantId}'`);
        exiger(journal >= 1, "La consultation de la photo n'est pas inscrite au journal.");
        const sms = await jusqua(async () => {
          await tick();
          return relais.recus({ canal: "sms", a: NUMERO, depuis: t0 }).find((m) => /photo/.test(m.texte ?? ""));
        }, { delai: 75_000, pas: 2_000, quoi: "le SMS annonçant la photo" });
        exiger(!/\.jpg|storage/.test(sms.texte), `Le SMS contient un lien vers la photo : ${sms.texte}`);
        await tel.capture("sos-photo-envoyee", "Photo jointe au SOS : l'enfant voit qu'elle est envoyée");
        await vue("security");
        await page.getByTestId("sos-photos").first().locator("img").first().waitFor({ timeout: 30_000 });
        await page.getByTestId("sos-photos").first().scrollIntoViewIfNeeded();
        await consoleParent.capture("fiche-sos-photo", "Fiche du SOS : photo jointe par l'enfant (lue en base, consultation journalisée)", "S24");
        // Effacement automatique à 30 jours : la photo est vieillie puis la purge quotidienne passe.
        await base.executer(`update public.sos_photos set created_at = now() - interval '31 days' where id = '${photo.id}'`);
        const purge = (await base.lignes("select to_regprocedure('app.run_data_retention()') is not null as commune"))[0]?.commune;
        await base.executer(purge ? "select app.run_data_retention()" : "select app.run_sos_photo_retention()");
        const apres = await etat.parent.rpc("sos_photo_get", { p_photo: photo.id });
        exiger(apres?.error === "not_found" && !(await base.compter("app.sos_photo_blobs", `photo_id = '${photo.id}'`)),
          `Après la purge des 30 jours, la photo est encore lisible : ${JSON.stringify(apres).slice(0, 120)}`);
        return `Photo choisie dans le sélecteur du système, reçue en ${photo.width}×${photo.height} sans EXIF (${recu.length} octets) ; visible sur la fiche du SOS, consultation journalisée ; plus lisible après la purge des 30 jours ; SMS : « ${sms.texte.split("\n")[0]} ».`;
      });
      await verifier("S24.7", async () => {
        relais.lignesFree.set(FREE_USER, { pass: FREE_KEY, numero: NUMERO_FREE });
        const [c] = await base.lignes("select free_ready from app.relay_config");
        exiger(c?.free_ready, "La sonde de la fonction n'annonce pas la route Free.");
        // La page est prête quand sa première lecture des numéros est revenue : arrivée après l'ajout,
        // cette lecture trop ancienne effacerait de l'écran le numéro qui vient d'être ajouté.
        const numerosLus = page.waitForResponse((r) => r.url().includes("/rpc/sos_relay_overview"), { timeout: 30_000 });
        numerosLus.catch(() => {});   // un échec est signalé plus bas, jamais en promesse perdue
        await vue("settings");
        await numerosLus;
        const t0 = Date.now();
        await page.getByTestId("relay-new-phone").fill("06 39 98 00 26");
        await page.getByTestId("relay-new-label").fill("Papa Free");
        await page.getByTestId("relay-new-carrier").selectOption("free");
        await page.getByTestId("relay-new-free-user").fill(FREE_USER);
        await page.getByTestId("relay-new-free-key").fill(FREE_KEY);
        await page.getByTestId("relay-add").click();
        const code = await jusqua(async () => {
          await tick();
          const m = relais.recus({ canal: "sms", a: NUMERO_FREE, depuis: t0 }).find((x) => x.route === "free" && /code/i.test(x.texte ?? ""));
          return m ? /\b(\d{6})\b/.exec(m.texte)?.[1] : null;
        }, { delai: 45_000, pas: 1_500, quoi: "le code de vérification par la fausse API Free" });
        const ligne = page.getByTestId("relay-phone").filter({ hasText: "Papa Free" });
        await ligne.getByTestId("relay-code").fill(code);
        // Dans les 30 s qui suivent un chargement, la console remet les brouillons dans les champs vides.
        // Le code déjà utilisé en S24.2 revenait ainsi, parfois, à la place de celui qu'on tape, et le
        // numéro restait « non vérifié » (cause trouvée par le LOT 37, corrigée dans inputGuard.ts, LOT 35).
        const saisi = await ligne.getByTestId("relay-code").inputValue();
        exiger(saisi === code, `La console a remis dans le champ du code un ancien brouillon (${saisi}) à la place du code tapé (${code}) : défaut d'inputGuard.ts, LOT 35.`);
        await ligne.getByTestId("relay-verify").click();
        // « free-stored » signifie « identifiants enregistrés » (affiché dès l'ajout du numéro),
        // pas « numéro vérifié » : on attend la fin de la vérification EN BASE avant l'essai,
        // sinon l'essai et le contrôle de verified_at courent contre verifyPhone (A15, #58).
        const tv = Date.now();
        try {
          await jusqua(async () => (await base.lignes(
            `select verified_at is not null as ok from public.parent_phones where phone = '${NUMERO_FREE}'`))[0]?.ok,
            { delai: 30_000, pas: 1_000, quoi: "la vérification du numéro Free en base (verified_at)" });
        } catch (e) {
          // Diagnostic (sans changer le verdict) : ce que la console a affiché, les codes reçus
          // par la fausse API Free et l'état du numéro / du code en base.
          const avis = await page.getByTestId("relay-notice").textContent({ timeout: 2_000 }).catch(() => "(aucun avis)");
          const codes = relais.recus({ a: NUMERO_FREE, depuis: t0 }).map((m) => `${m.route}:${/\b(\d{6})\b/.exec(m.texte ?? "")?.[1] ?? "-"}`);
          const etatNumero = await base.lignes(`select p.verified_at, p.carrier, p.created_at,
              v.created_at as code_cree, v.expires_at as code_expire, v.attempts as essais_code
            from public.parent_phones p left join app.phone_verifications v on v.phone_id = p.id
            where p.phone = '${NUMERO_FREE}'`).catch((x) => [{ erreur: x.message }]);
          journal(`      S24.7 diagnostic : avis console « ${avis} » ; code saisi ${code} ; SMS reçus ${JSON.stringify(codes)} ; numéro ${JSON.stringify(etatNumero)}`);
          throw e;
        }
        journal(`      numéro Free vérifié en base après ${Date.now() - tv} ms`);
        await ligne.getByTestId("free-stored").waitFor({ timeout: 15_000 });
        const t1 = Date.now();
        await ligne.getByTestId("free-test").click();
        const essai = await jusqua(async () => { await tick(); return relais.recus({ a: NUMERO_FREE, depuis: t1 }).find((x) => x.route === "free"); },
          { delai: 45_000, pas: 1_500, quoi: "le SMS d'essai par la fausse API Free" });
        const html = await page.content();
        const champs = await page.evaluate(() => [...document.querySelectorAll("input")].map((i) => i.value).join("|"));
        exiger(!html.includes(FREE_KEY) && !champs.includes(FREE_KEY), "La clé Free est réaffichée dans la console.");
        const [cred] = await base.lignes(`select c.backend, position(convert_to('${FREE_KEY}', 'UTF8') in coalesce(c.ciphertext, ''::bytea)) as en_clair
          from app.parent_phone_credentials c join public.parent_phones p on p.id = c.phone_id where c.provider = 'free' and p.phone = '${NUMERO_FREE}'`);
        exiger(cred && Number(cred.en_clair) === 0, `Identifiants absents ou en clair : ${JSON.stringify(cred)}`);
        const [v] = await base.lignes(`select verified_at is not null as ok from public.parent_phones where phone = '${NUMERO_FREE}'`);
        exiger(v?.ok, "Numéro Free non vérifié en base.");
        exiger(!JSON.stringify(relais.messages).includes(FREE_KEY), "La clé apparaît dans le journal des messages reçus.");
        await ligne.scrollIntoViewIfNeeded();
        await consoleParent.capture("relais-free", "Numéro Free : clé enregistrée (jamais réaffichée), code et essai reçus par Free", "S24");
        return `Code reçu par la fausse API Free et saisi ; essai reçu « ${essai.texte.slice(0, 50)}… » ; identifiants chiffrés (${cred.backend}), clé jamais réaffichée.`;
      });
    } finally {
      await tel.shell("rm -f /sdcard/Pictures/sos-photo-fictive.jpg", { tolere: true }).catch(() => {});
      if (sos) await cloreSos(etat, base, cible.appareilId).catch((e) => journal(`      ⚠ ${e.message}`));
      for (const n of [NUMERO, NUMERO_FREE]) {
        await etat.parent?.rpc("parent_phone_delete", { p_id: (await base.lignes(`select id from public.parent_phones where phone = '${n}'`))[0]?.id ?? null }).catch(() => {});
      }
      await base.executer("update app.relay_config set function_url = null, sms_ready = false, whatsapp_ready = false, probe_request_id = null").catch(() => {});
      await relais.arreter().catch(() => {});
      await tel.accueil().catch(() => {});
    }
  },
};

/** Insère après SOI un segment APP1 « Exif » valide (TIFF, une description ASCII). */
function avecExif(jpeg, texte) {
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
