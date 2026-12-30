// LOT 19 — Message des parents en plein écran (#38) et arrêt de la sonnerie (#39).
// Joué sur le téléphone de Léa, juste après les commandes (S06) et les appels (S07).
// Règle n° 3 : l'essai ne compose JAMAIS le 112 ; l'appel simulé vise un numéro fictif.
import { APPLI } from "../lib/telephone.mjs";
import { jusqua, dormir, resteAbsent, normaliser, NonVerifiable } from "../lib/outils.mjs";
import { exiger, etatCommande, STATUTS_FINAUX } from "./commun.mjs";
import { texteAppli as T, motifAppli as M } from "../lib/textes.mjs";

// Numéro FICTIF (tranche 01 99 00 réservée par l'ARCEP aux œuvres de fiction). Jamais le 112.
const NUMERO_FICTIF = "0199001234";

/** Envoie une commande au nom du parent et attend son compte rendu (sans exiger « exécutée »). */
async function envoyer(ctx, cible, type, charge = {}, delai = 50_000) {
  const [commande] = await ctx.etat.parent.commande(cible, type, charge);
  const fin = await jusqua(async () => { const e = await etatCommande(ctx.base, commande.id); return STATUTS_FINAUX.includes(e.statut) ? e : null; },
    { delai, pas: 1_500, quoi: `le compte rendu de la commande « ${type} »` });
  return { id: commande.id, ...fin };
}

/** Accusé de l'appareil (« J'ai lu », fin de la sonnerie) tel que le serveur l'a enregistré. */
async function accuse(base, id) {
  const [l] = await base.lignes(`select read_at, ring_ended_at, ring_end_reason from public.command_receipts where command_id = '${id}'`);
  return l ?? null;
}

/** La carte du message (texte du parent + « J'ai lu ») telle que l'enfant la voit. */
async function carte(tel, texte) {
  const ecran = await tel.lireEcran();
  const message = ecran.find((e) => e.paquet === APPLI && normaliser(e.texte).includes(texte));
  const lu = ecran.find((e) => e.paquet === APPLI && normaliser(e.texte) === normaliser(T("attention_message_read")));
  const urgence = ecran.find((e) => e.paquet === APPLI &&
    [e.texte, e.description].some((t) => normaliser(t) === normaliser(T("attention_emergency_call", "112"))));
  return message && lu ? { message, lu, urgence } : null;
}

/** Le grand bouton « Arrêter la sonnerie » de l'appli (jamais celui de la notification du système). */
async function boutonArreter(tel) {
  const ecran = await tel.lireEcran();
  const bouton = ecran.find((e) => e.paquet === APPLI && normaliser(e.description) === normaliser(T("attention_ring_stop_description")));
  if (!bouton) return null;
  const rebours = ecran.find((e) => e.paquet === APPLI && M("attention_ring_countdown").test(normaliser(e.texte)));
  return { bouton, rebours };
}

/** État de veille de l'écran (Awake, Asleep, Dozing…). */
async function veille(tel) {
  return /mWakefulness=(\w+)/.exec(await tel.shell("dumpsys power | grep -m1 mWakefulness=", { tolere: true }))?.[1] ?? "?";
}

/** L'écran de verrouillage est-il affiché ? (null si illisible sur cette version d'Android) */
async function verrouAffiche(tel) {
  const brut = await tel.shell("dumpsys window | grep -iE 'mKeyguardShowing|KeyguardShowing=|isKeyguardShowing' | head -3", { tolere: true });
  const m = /keyguardShowing[=:]\s*(true|false)/i.exec(brut);
  return m ? m[1] === "true" : null;
}

/**
 * Ce que dit le système quand un plein écran n'apparaît pas par-dessus l'écran verrouillé. À lire
 * AVANT de déverrouiller : la lecture faite ensuite par le lanceur montre déjà un autre écran.
 */
async function noterVerrou(ctx) {
  const { tel } = ctx;
  const lire = async (commande) => (await tel.shell(commande, { tolere: true, delai: 30_000 }))
    .split("\n").map((l) => l.trim().slice(0, 200)).filter(Boolean).join(" ¦ ") || "(rien)";
  ctx.journal(`      écran verrouillé — veille : ${await veille(tel)} ; verrou : ${await verrouAffiche(tel)} ; écran lu : ${tel.resumeEcran(25) || "(vide)"}`);
  ctx.journal(`      écran verrouillé — activités : ${await lire("dumpsys activity activities | grep -E 'AttentionActivity|mSleeping=|KeyguardShowing=|AodShowing=|Occluded=|ResumedActivity' | head -14")}`);
  ctx.journal(`      écran verrouillé — alimentation : ${await lire("dumpsys power | grep -E 'mWakefulness=|mLastWakeTime=|mLastSleepTime=|mLastSleepReason=|mStayOn=' | head -8")}`);
  ctx.journal(`      écran verrouillé — décision de l'interface d'Android : ${await lire("dumpsys activity service com.android.systemui/.SystemUIService NotifInterruptLog | grep -iE 'fsi|full' | tail -6")}`);
  // « SILENT » sur une alerte : Android l'a regroupée d'office, elle n'a ni son, ni bandeau, ni plein écran.
  const notifs = (await tel.notifications(APPLI)).map((n) => `${n.numero} ${n.canal} [${n.drapeaux}] groupe ${n.groupe}`);
  ctx.journal(`      écran verrouillé — nos notifications : ${notifs.join(" ¦ ") || "(aucune)"}`);
  ctx.journal(`      écran verrouillé — journal d'Android :\n        ${await tel.traces("AttentionActivity|FSI |sysui_fullscreen_notification|notification_autogrouped|Waking up|Going to sleep|screen_toggled|[Bb]ackground activity (launch|start)|KeyguardViewMediator.*(cclud|dismiss)", 32)}`);
}

/**
 * Un message non lu attend dans le volet. Android 16 rend silencieuse toute alerte sans groupe qui
 * arrive dans ce cas : l'écran restait éteint pendant la sonnerie (S23.6, vu le 25 décembre 2026).
 */
async function messageEnAttente(ctx, cible) {
  const present = async () => (await ctx.tel.notifications(APPLI)).some((n) => n.canal === "parent_messages");
  if (await present()) return;
  await envoyer(ctx, cible, "message", { message: "Message en attente essai S23", level: "normal" });
  await jusqua(present, { delai: 15_000, quoi: "un message non lu dans le volet" });
}

/** Volume du flux ALARME (rétabli après chaque sonnerie). */
async function volumeAlarme(tel) {
  const sortie = await tel.shell("cmd media_session volume --stream 4 --get", { tolere: true });
  const m = /volume is (\d+)/i.exec(sortie);
  return m ? Number(m[1]) : null;
}

/** Remet un écran de verrouillage (balayage) et éteint l'écran, comme un appui sur marche/arrêt. */
async function verrouiller(tel) {
  await tel.shell("locksettings set-disabled false", { tolere: true });
  await tel.shell("input keyevent KEYCODE_SLEEP", { tolere: true });
  const etat = await jusqua(async () => { const v = await veille(tel); return v !== "Awake" ? v : null; }, { delai: 10_000, quoi: "l'extinction de l'écran" })
    .catch(() => null);
  if (!etat) throw new NonVerifiable("L'écran du téléphone virtuel n'a pas pu être éteint (KEYCODE_SLEEP sans effet) : à vérifier sur le vrai téléphone, écran verrouillé.");
  return etat;
}

/** Rétablit le téléphone d'essai : sans écran de verrouillage, écran allumé. */
async function deverrouiller(tel) {
  await tel.shell("locksettings set-disabled true", { tolere: true });
  await tel.reveiller();
  await dormir(1_000);
  await tel.reveiller();
}

/** Ferme toute carte de message restée ouverte (l'enfant touche « J'ai lu »), arrête toute sonnerie. */
async function nettoyer(ctx) {
  const { tel } = ctx;
  for (let i = 0; i < 8; i++) {
    const ecran = await tel.lireEcran().catch(() => []);
    const lu = ecran.find((e) => e.paquet === APPLI && normaliser(e.texte) === normaliser(T("attention_message_read")));
    const ouvrir = ecran.find((e) => e.paquet === APPLI && normaliser(e.texte) === normaliser(T("attention_locked_open")));
    const arreter = ecran.find((e) => e.paquet === APPLI && normaliser(e.description) === normaliser(T("attention_ring_stop_description")));
    const cible = lu ?? ouvrir ?? arreter;
    if (!cible) break;
    await tel.toucherPoint(cible.x, cible.y);
    await dormir(1_500);
  }
}

export default {
  id: "S23",
  titre: "Message des parents en grand et arrêt de la sonnerie (LOT 19)",
  fonctions: {
    "S23.1": "Message « Important », écran allumé : affiché en grand au milieu de l'écran, avec « J'ai lu » et « Appel d'urgence 112 »",
    "S23.2": "« J'ai lu » ferme la carte ; le parent voit « Lu à … » dans la console",
    "S23.3": "Message « Normal » : notification ordinaire, comme avant (aucun plein écran)",
    "S23.4": "Écran éteint : le message « Important » s'affiche en plein écran par-dessus l'écran verrouillé, SANS son texte tant que le téléphone est verrouillé ; « Lire le message » puis « J'ai lu »",
    "S23.5": "Pendant un appel (numéro fictif), le message « Important » n'est jamais posé par-dessus : il s'affiche après l'appel",
    "S23.6": "« Faire sonner », écran verrouillé : grand bouton « Arrêter la sonnerie » visible sans déverrouiller, avec le compte à rebours, et il arrête la sonnerie",
    "S23.7": "« Faire sonner » : le parent arrête la sonnerie depuis la console ; état « arrêtée par vous »",
    "S23.8": "« Faire sonner » : un bouton de volume arrête la sonnerie",
    "S23.9": "Le volume d'alarme est rétabli après chaque sonnerie arrêtée",
    "S23.10": "Bouton « Appel d'urgence 112 » de la carte : le composeur s'ouvre avec 112 pré-rempli (sans appeler) et rien n'est reposé par-dessus pendant 2 minutes",
    "S23.11": "Message de 500 caractères, texte du téléphone à 200 %, écran de 360 × 640 dp : « Appel d'urgence 112 » et « J'ai lu » entièrement visibles et cliquables sans défiler",
    "S23.12": "Bouton « Appel d'urgence 112 » de l'écran « Arrêter la sonnerie » : la sonnerie s'arrête AVANT l'ouverture du composeur (112 pré-rempli, jamais appelé) ; une nouvelle « Faire sonner » pendant le composeur est refusée sans aucun son",
  },

  async executer(ctx) {
    const { tel, base, verifier, etat } = ctx;
    const cible = { ...etat.lea };
    const volumes = [];   // [avant, après] de chaque sonnerie
    await tel.shell("cmd notification set_dnd off", { tolere: true });
    await deverrouiller(tel);
    await tel.accueil();

    // Android 14+ : accès « notifications plein écran ». L'essai ne l'accorde PAS : il se joue avec le
    // réglage d'usine, celui d'un téléphone où personne n'est allé dans les Réglages.
    const acces = (await tel.shell(`appops get ${APPLI} USE_FULL_SCREEN_INTENT`, { tolere: true })).trim();
    ctx.journal(`      accès « notifications plein écran », réglage d'usine : ${acces || "(illisible)"}`);

    try {
      // --- Message Important, écran allumé ------------------------------------------------
      let premier = null;
      await verifier("S23.1", async () => {
        const texte = "Viens diner, c est pret (essai S23)";
        premier = await envoyer(ctx, cible, "message", { message: texte, level: "important" });
        exiger(premier.statut === "acked", `Message Important : ${premier.statut}${premier.resultat ? ` (${premier.resultat})` : ""}.`);
        const vue = await jusqua(() => carte(tel, texte), { delai: 15_000, pas: 1_000, quoi: "la carte du message en grand" });
        exiger(await tel.fenetrePausePosee(), "La carte est lue par le robot mais aucune fenêtre en superposition n'est posée : incohérence.");
        await tel.capture("message-important", "Message Important : en grand au milieu de l'écran, « J'ai lu » et « Appel d'urgence 112 »");
        exiger(vue.urgence, `Bouton « ${T("attention_emergency_call", "112")} » absent de la carte : ${tel.textesComplets()}`);
        exiger(premier.resultat === "message_fullscreen", `Compte rendu inattendu : ${premier.resultat}`);
        return `Carte affichée en grand (« ${texte} », « ${T("attention_message_read")} », « ${T("attention_emergency_call", "112")} ») ; compte rendu « affiché en grand ».`;
      });

      await verifier("S23.2", async () => {
        exiger(premier?.id, "Pas de message Important affiché (S23.1).");
        const vue = await carte(tel, "essai S23");
        exiger(vue, "La carte n'est plus à l'écran avant « J'ai lu ».");
        await tel.toucherPoint(vue.lu.x, vue.lu.y);
        await jusqua(async () => !(await carte(tel, "essai S23")), { delai: 10_000, quoi: "la fermeture de la carte" });
        const lu = await jusqua(async () => (await accuse(base, premier.id))?.read_at, { delai: 30_000, quoi: "l'accusé de lecture côté serveur" });
        let console = "console non ouverte dans cet essai : accusé vérifié en base seulement";
        if (ctx.console) {
          const p = ctx.console.page;
          await p.reload();
          await p.locator("nav button, nav a, aside button, aside a").filter({ hasText: /Règles & pauses|Règles d’accès|Règles d'accès/ }).first().click();
          const hist = p.getByTestId("regles-history");
          await hist.waitFor({ timeout: 20_000 });
          if ((await hist.getAttribute("open")) === null) await hist.locator("> summary").click();
          await hist.getByText(/Lu à \d/).first().waitFor({ timeout: 40_000 });
          await ctx.console.capture("message-lu", "Console : le message Important est « Lu à … »", "S23");
          console = `console : « ${(await hist.getByText(/Lu à \d/).first().innerText()).trim()} »`;
        }
        return `Carte fermée ; lecture enregistrée à ${new Date(lu).toISOString().slice(11, 19)} (UTC) ; ${console}.`;
      });

      await verifier("S23.3", async () => {
        const texte = "Message normal essai S23";
        const r = await envoyer(ctx, cible, "message", { message: texte, level: "normal" });
        exiger(r.statut === "acked" && r.resultat === "message_shown", `Message Normal : ${r.statut} (${r.resultat}).`);
        const notif = await jusqua(async () => (await tel.notifications(APPLI)).find((n) => n.texte.includes(texte)), { delai: 15_000, quoi: "la notification du message Normal" });
        const rien = await resteAbsent(() => carte(tel, texte), { duree: 8_000, pas: 2_000 });
        exiger(rien, "Un message Normal s'est affiché en grand : il doit rester une notification.");
        return `Notification « ${notif.titre} — ${notif.texte} », aucune carte plein écran.`;
      });

      // --- Écran verrouillé ------------------------------------------------------------------
      await verifier("S23.4", async () => {
        const texte = "Message ecran verrouille essai S23";
        await nettoyer(ctx).catch(() => {});
        await messageEnAttente(ctx, cible);
        try {
          await verrouiller(tel);
          const r = await envoyer(ctx, cible, "message", { message: texte, level: "important" });
          exiger(r.statut === "acked", `Message Important écran éteint : ${r.statut} (${r.resultat}).`);
          exiger(r.resultat === "message_fullscreen", `Compte rendu inattendu écran éteint : ${r.resultat} (en notification : l'accès « plein écran » est refusé d'usine).`);
          // Écran rallumé sur la carte VERROUILLÉE : le texte du parent n'y est pas.
          const ouvrir = await jusqua(async () => (await tel.lireEcran()).find((e) => e.paquet === APPLI &&
            normaliser(e.texte) === normaliser(T("attention_locked_open"))), { delai: 20_000, pas: 1_000, quoi: "la carte « Lire le message » par-dessus l'écran verrouillé" });
          const allume = await veille(tel);
          const verrou = await verrouAffiche(tel);
          const consigne = tel.textesAffiches(APPLI).some((t) => t === normaliser(T("attention_locked_hint")));
          const fuite = tel.textesAffiches().some((t) => t.includes(texte));
          await tel.capture("message-verrouille", "Écran éteint : la carte s'affiche par-dessus l'écran verrouillé, sans le texte (« Déverrouille ton téléphone pour le lire »)");
          exiger(allume === "Awake", `L'écran ne s'est pas allumé pour le message (${allume}).`);
          exiger(consigne, `Consigne « ${T("attention_locked_hint")} » absente : ${tel.textesComplets()}`);
          exiger(!fuite, "Le texte du message est lisible sur l'écran verrouillé (confidentialité).");
          // Preuve du verrou : la carte VERROUILLÉE n'est rendue que si l'appli lit elle-même
          // KeyguardManager.isKeyguardLocked = vrai. La lecture dumpsys n'est qu'un indice noté.
          if (verrou !== true) ctx.journal(`      lecture dumpsys du verrou : ${verrou === null ? "illisible" : "non affiché"} (l'appli, elle, affiche la carte verrouillée)`);
          // « Lire le message » : déverrouillage demandé (écran de verrouillage sans code ici), puis la carte.
          await tel.toucherPoint(ouvrir.x, ouvrir.y);
          const vue = await jusqua(() => carte(tel, texte), { delai: 20_000, pas: 1_000, quoi: "la carte complète après le déverrouillage" });
          await tel.toucherPoint(vue.lu.x, vue.lu.y);
          const lu = await jusqua(async () => (await accuse(base, r.id))?.read_at, { delai: 30_000, quoi: "l'accusé de lecture" });
          return `Écran rallumé, carte par-dessus l'écran verrouillé (verrou lu par l'appli${verrou === true ? " et par le système" : ""}) sans le texte ; « Lire le message » → déverrouillage → texte → « J'ai lu » enregistré (${new Date(lu).toISOString().slice(11, 19)} UTC).`;
        } catch (e) {
          await noterVerrou(ctx).catch(() => {});
          throw e;
        } finally {
          await deverrouiller(tel);
          await nettoyer(ctx).catch(() => {});   // un échec ne laisse aucune carte pour les essais suivants
        }
      });

      // --- Pendant un appel -------------------------------------------------------------------
      await verifier("S23.5", async () => {
        const texte = "Message pendant appel essai S23";
        await nettoyer(ctx).catch(() => {});
        await tel.accueil();
        await tel.shell(`am start -a android.intent.action.CALL -d tel:${NUMERO_FICTIF}`);
        let r;
        try {
          await jusqua(() => tel.appelEnCours(), { delai: 15_000, quoi: "le début de l'appel simulé" });
          r = await envoyer(ctx, cible, "message", { message: texte, level: "important" });
          exiger(r.statut === "acked", `Message pendant l'appel : ${r.statut} (${r.resultat}).`);
          const libre = await resteAbsent(async () => (await carte(tel, texte)) || (await tel.fenetrePausePosee()), { duree: 12_000, pas: 2_000 });
          await tel.capture("message-pendant-appel", "Appel en cours (numéro fictif) : le message Important attend, l'écran d'appel reste libre");
          exiger(libre, "Le message a été posé par-dessus l'écran d'appel.");
          exiger(r.resultat === "message_waiting", `Compte rendu inattendu pendant l'appel : ${r.resultat} (attendu : message_waiting).`);
        } finally {
          await tel.raccrocher(NUMERO_FICTIF);
        }
        await tel.accueil();
        // L'écran d'appel au premier plan arme la retenue « urgence » (on ne sait pas quel
        // numéro a été appelé) : le message revient au plus tard 2 minutes après l'appel.
        const vue = await jusqua(() => carte(tel, texte), { delai: 160_000, pas: 3_000, quoi: "l'affichage du message après l'appel (retenue de 2 minutes)" });
        await tel.capture("message-apres-appel", "Après l'appel : le message Important s'affiche");
        await tel.toucherPoint(vue.lu.x, vue.lu.y);
        await jusqua(async () => (await accuse(base, r.id))?.read_at, { delai: 30_000, quoi: "l'accusé de lecture après l'appel" });
        return `Pendant l'appel vers ${NUMERO_FICTIF} : rien par-dessus (compte rendu « en attente ») ; affiché après l'appel (retenue de 2 minutes), puis lu.`;
      });

      // --- Bouton 112 de la carte (règle n° 3) -------------------------------------------------
      await verifier("S23.10", async () => {
        const texte = "Message bouton urgence essai S23";
        const estComposeur = (paquet) => /dialer|incallui|telecom|phone/.test(paquet);
        await nettoyer(ctx).catch(() => {});
        await tel.accueil();
        const r = await envoyer(ctx, cible, "message", { message: texte, level: "important" });
        exiger(r.statut === "acked", `Message Important : ${r.statut} (${r.resultat}).`);
        const vue = await jusqua(() => carte(tel, texte), { delai: 15_000, pas: 1_000, quoi: "la carte du message" });
        exiger(vue.urgence, "Bouton « Appel d'urgence 112 » absent de la carte.");
        await tel.toucherPoint(vue.urgence.x, vue.urgence.y);
        const appui = Date.now();
        let composeur = null;
        try {
          composeur = await jusqua(async () => { const p = await tel.premierPlan(); return estComposeur(p) ? p : null; }, { delai: 15_000, quoi: "l'ouverture du composeur" });
          const numero = await jusqua(async () => (await tel.lireEcran()).find((e) => estComposeur(e.paquet) && e.texte.replace(/\D/g, "") === "112"),
            { delai: 12_000, pas: 1_000, quoi: "le numéro 112 dans le composeur" }).catch(() => null);
          await tel.capture("message-bouton-112", "Bouton 112 de la carte : composeur ouvert, 112 pré-rempli (l'essai n'appelle jamais)");
          exiger(numero, `Le 112 n'est pas pré-rempli dans le composeur : ${tel.textesAffiches().slice(0, 12).join(" | ")}`);
          exiger(!(await tel.appelEnCours()), "Un appel a été lancé automatiquement : l'appli ne doit qu'ouvrir le composeur.");
          // 2 min 10 s depuis l'appui : la carte ne revient jamais par-dessus le composeur.
          const duree = Math.max(10_000, appui + 130_000 - Date.now());
          const libre = await resteAbsent(async () => (await carte(tel, texte)) || (await tel.fenetrePausePosee()), { duree, pas: 5_000 });
          exiger(libre, "La carte du message est revenue par-dessus le composeur d'urgence.");
          exiger(estComposeur(await tel.premierPlan()), "Le composeur n'est plus au premier plan.");
        } finally {
          if (composeur) await tel.shell(`am force-stop ${composeur}`, { tolere: true });   // on ne laisse pas « 112 » saisi
          await tel.accueil();
        }
        // Composeur fermé, retenue écoulée : le message revient, l'enfant le lit.
        // La retenue court encore 2 minutes après la dernière fois où le composeur était vu.
        const apres = await jusqua(() => carte(tel, texte), { delai: 160_000, pas: 3_000, quoi: "le retour de la carte une fois le composeur fermé" });
        await tel.toucherPoint(apres.lu.x, apres.lu.y);
        await jusqua(async () => (await accuse(base, r.id))?.read_at, { delai: 30_000, quoi: "l'accusé de lecture" });
        return `Composeur (${composeur}) ouvert avec « 112 » saisi, aucun appel ; rien par-dessus pendant ${Math.round((Date.now() - appui) / 1000)} s ; le message revient après, puis est lu.`;
      });

      // --- Grande police, petit écran, message long : le 112 ne défile jamais --------------------
      await verifier("S23.11", async () => {
        const debut = "Message long essai S23";
        const phrase = " Léa, pense à ranger ta chambre puis à préparer ton sac pour demain matin.";
        let texte = debut;
        while (texte.length + phrase.length <= 500) texte += phrase;
        texte = texte.padEnd(500, ".");
        await nettoyer(ctx).catch(() => {});
        const police = (await tel.shell("settings get system font_scale", { tolere: true })).trim();
        // Géométrie imposée par le banc (executer.mjs : wm size / wm density) : à rétablir
        // TELLE QUELLE ensuite. Un « reset » rendrait la géométrie d'usine de l'émulateur et
        // fausserait les scénarios suivants (S11 lisait la carte bien-être hors de l'écran).
        const tailleAvant = (await tel.shell("wm size", { tolere: true })).match(/Override size:\s*(\d+x\d+)/)?.[1];
        const densiteAvant = (await tel.shell("wm density", { tolere: true })).match(/Override density:\s*(\d+)/)?.[1];
        try {
          await tel.shell("settings put system font_scale 2.0");
          await tel.shell("wm size 720x1280");
          await tel.shell("wm density 320");     // 720 × 1280 px à 320 dpi = 360 × 640 dp
          tel.tailleEcran = null;
          await dormir(3_000);
          await tel.accueil();
          const { largeur, hauteur } = await tel.taille();
          const r = await envoyer(ctx, cible, "message", { message: texte, level: "important" });
          exiger(r.statut === "acked", `Message Important : ${r.statut} (${r.resultat}).`);
          const vue = await jusqua(() => carte(tel, debut), { delai: 20_000, pas: 1_000, quoi: "la carte du message long" });
          await tel.capture("message-long-police-200", "Message de 500 caractères, texte à 200 %, écran 360 × 640 dp : « J'ai lu » et « Appel d'urgence 112 » visibles sans défiler");
          const entier = (e) => e && e.haut >= 0 && e.gauche >= 0 && e.bas <= hauteur && e.droite <= largeur && (e.bas - e.haut) >= 48 * 2 && e.cliquable && e.actif;
          exiger(vue.urgence, `Bouton « Appel d'urgence 112 » absent de l'écran (sans défiler) : ${tel.textesComplets()}`);
          exiger(entier(vue.urgence), `Bouton 112 rogné ou non cliquable : [${vue.urgence.gauche},${vue.urgence.haut}][${vue.urgence.droite},${vue.urgence.bas}] sur ${largeur}×${hauteur}.`);
          exiger(entier(vue.lu), `Bouton « J'ai lu » rogné ou non cliquable : [${vue.lu.gauche},${vue.lu.haut}][${vue.lu.droite},${vue.lu.bas}] sur ${largeur}×${hauteur}.`);
          await tel.toucherPoint(vue.lu.x, vue.lu.y);
          await jusqua(async () => (await accuse(base, r.id))?.read_at, { delai: 30_000, quoi: "l'accusé de lecture du message long" });
          return `Écran ${largeur}×${hauteur} px (360 × 640 dp), texte à 200 %, message de ${texte.length} caractères : 112 en [${vue.urgence.haut}–${vue.urgence.bas}] et « J'ai lu » en [${vue.lu.haut}–${vue.lu.bas}], entiers et cliquables sans défiler ; lu.`;
        } finally {
          await tel.shell(`settings put system font_scale ${/^\d/.test(police) ? police : "1.0"}`, { tolere: true });
          await tel.shell(tailleAvant ? `wm size ${tailleAvant}` : "wm size reset", { tolere: true });
          await tel.shell(densiteAvant ? `wm density ${densiteAvant}` : "wm density reset", { tolere: true });
          ctx.journal(`      géométrie rétablie : ${(await tel.shell("wm size", { tolere: true })).trim().replace(/\s+/g, " ")} ; ${(await tel.shell("wm density", { tolere: true })).trim().replace(/\s+/g, " ")} ; police ${(await tel.shell("settings get system font_scale", { tolere: true })).trim()}`);
          tel.tailleEcran = null;
          await dormir(2_000);
          await nettoyer(ctx).catch(() => {});
          await tel.accueil().catch(() => {});
        }
      });

      // --- Sonnerie, écran verrouillé -----------------------------------------------------------
      await verifier("S23.6", async () => {
        await messageEnAttente(ctx, cible);
        const avant = await volumeAlarme(tel);
        let r;
        try {
          await verrouiller(tel);
          r = await envoyer(ctx, cible, "ring");
          exiger(r.statut === "acked" && r.resultat === "ringing", `« Faire sonner » : ${r.statut} (${r.resultat}).`);
          const vue = await jusqua(() => boutonArreter(tel), { delai: 20_000, pas: 1_000, quoi: "le grand bouton « Arrêter la sonnerie » par-dessus l'écran verrouillé" });
          const verrou = await verrouAffiche(tel);
          await tel.capture("sonnerie-verrouille", "« Faire sonner », écran verrouillé : grand bouton « Arrêter la sonnerie » et compte à rebours");
          exiger(vue.rebours, `Compte à rebours absent : ${tel.textesComplets()}`);
          await tel.toucherPoint(vue.bouton.x, vue.bouton.y);
          const fin = await jusqua(async () => (await accuse(base, r.id))?.ring_end_reason, { delai: 30_000, quoi: "la fin de la sonnerie rapportée au parent" });
          const silence = await jusqua(async () => (await tel.sonnerie()).lecteurs.length === 0, { delai: 10_000, quoi: "l'arrêt du son" }).catch(() => false);
          exiger(silence, "Le son continue après l'appui sur « Arrêter la sonnerie ».");
          exiger(fin === "child_button", `Raison rapportée : ${fin} (attendu : child_button).`);
          return `Bouton visible ${verrou === false ? "(verrou illisible ou levé)" : "par-dessus l'écran verrouillé"} avec « ${normaliser(vue.rebours.texte)} » ; un appui arrête la sonnerie ; le parent lit « arrêtée par l'enfant ».`;
        } catch (e) {
          await noterVerrou(ctx).catch(() => {});
          throw e;
        } finally {
          await deverrouiller(tel);
          volumes.push([avant, await volumeAlarme(tel)]);
        }
      });

      // --- Sonnerie arrêtée depuis la console -----------------------------------------------------
      await verifier("S23.7", async () => {
        await tel.accueil();
        const avant = await volumeAlarme(tel);
        try {
          const r = await envoyer(ctx, cible, "ring");
          exiger(r.statut === "acked" && r.resultat === "ringing", `« Faire sonner » : ${r.statut} (${r.resultat}).`);
          await jusqua(() => boutonArreter(tel), { delai: 15_000, pas: 1_000, quoi: "l'écran « Arrêter la sonnerie » (écran déverrouillé)" });
          await tel.capture("sonnerie-ecran", "« Faire sonner », écran allumé : grand bouton « Arrêter la sonnerie »");
          let comment;
          if (ctx.console) {
            const p = ctx.console.page;
            await p.reload();
            await p.locator("nav button, nav a, aside button, aside a").filter({ hasText: /Règles & pauses|Règles d’accès|Règles d'accès/ }).first().click();
            const instant = p.getByTestId("regles-instant");
            await instant.waitFor({ timeout: 20_000 });
            if ((await instant.getAttribute("open")) === null) await instant.locator("> summary").click();
            const bouton = instant.getByRole("button", { name: "Arrêter la sonnerie" });
            await bouton.waitFor({ timeout: 20_000 });
            await bouton.click();
            comment = "bouton « Arrêter la sonnerie » de la console";
          } else {
            await ctx.etat.parent.commande(cible, "ring_stop");
            comment = "commande « ring_stop » (console non ouverte dans cet essai)";
          }
          const fin = await jusqua(async () => (await accuse(base, r.id))?.ring_end_reason, { delai: 45_000, quoi: "l'arrêt de la sonnerie demandé par le parent" });
          exiger(fin === "parent", `Raison rapportée : ${fin} (attendu : parent).`);
          // Le téléphone rapporte la fin de la sonnerie, PUIS le compte rendu de « Arrêter » : deux envois
          // distincts. Lu entre les deux, « Arrêter » est encore « reçue » (Android 14, une fois).
          const lireArret = async () => (await base.lignes(`select status::text as statut, result_code from public.commands where device_id = '${cible.appareilId}' and type = 'ring_stop' order by created_at desc limit 1`))[0];
          const arret = await jusqua(async () => { const c = await lireArret(); return c && c.statut !== "pending" && c.statut !== "delivered" ? c : null; },
            { delai: 20_000, pas: 500, quoi: "le compte rendu de la commande « Arrêter »" });
          exiger(arret?.statut === "acked" && arret?.result_code === "ring_stopped", `Commande « Arrêter » : ${arret?.statut} (${arret?.result_code}).`);
          if (ctx.console) {
            await ctx.console.page.getByText("Sonnerie arrêtée par vous.").first().waitFor({ timeout: 30_000 });
            await ctx.console.capture("sonnerie-arretee", "Console : « Sonnerie arrêtée par vous. »", "S23");
          }
          await jusqua(async () => !(await boutonArreter(tel)), { delai: 10_000, quoi: "le retrait de l'écran « Arrêter la sonnerie »" });
          return `Arrêt par le ${comment} : sonnerie arrêtée, écran retiré, la console affiche « arrêtée par vous ».`;
        } finally {
          volumes.push([avant, await volumeAlarme(tel)]);
        }
      });

      // --- Touche de volume --------------------------------------------------------------------
      await verifier("S23.8", async () => {
        await tel.accueil();
        const avant = await volumeAlarme(tel);
        try {
          const r = await envoyer(ctx, cible, "ring");
          exiger(r.statut === "acked" && r.resultat === "ringing", `« Faire sonner » : ${r.statut} (${r.resultat}).`);
          await jusqua(() => boutonArreter(tel), { delai: 15_000, pas: 1_000, quoi: "l'écran « Arrêter la sonnerie »" });
          await tel.shell("input keyevent KEYCODE_VOLUME_DOWN");
          const fin = await jusqua(async () => (await accuse(base, r.id))?.ring_end_reason, { delai: 30_000, quoi: "l'arrêt de la sonnerie par la touche de volume" });
          exiger(fin === "child_key", `Raison rapportée : ${fin} (attendu : child_key).`);
          return "Un appui sur « volume − » arrête la sonnerie ; le parent lit « arrêtée par l'enfant (bouton du téléphone) ».";
        } finally {
          volumes.push([avant, await volumeAlarme(tel)]);
        }
      });

      // --- 112 de l'écran de sonnerie : l'alarme se tait AVANT le composeur (règle n° 3) --------
      await verifier("S23.12", async () => {
        const estComposeur = (paquet) => /dialer|incallui|telecom|phone/.test(paquet);
        await tel.accueil();
        const avant = await volumeAlarme(tel);
        let composeur = null;
        try {
          const r = await envoyer(ctx, cible, "ring");
          exiger(r.statut === "acked" && r.resultat === "ringing", `« Faire sonner » : ${r.statut} (${r.resultat}).`);
          await jusqua(() => boutonArreter(tel), { delai: 15_000, pas: 1_000, quoi: "l'écran « Arrêter la sonnerie »" });
          const urgence = (await tel.lireEcran()).find((e) => e.paquet === APPLI &&
            [e.texte, e.description].some((t) => normaliser(t) === normaliser(T("attention_emergency_call", "112"))));
          exiger(urgence, `Bouton « Appel d'urgence 112 » absent de l'écran de sonnerie : ${tel.textesComplets()}`);
          await tel.toucherPoint(urgence.x, urgence.y);
          composeur = await jusqua(async () => { const p = await tel.premierPlan(); return estComposeur(p) ? p : null; }, { delai: 15_000, pas: 500, quoi: "l'ouverture du composeur" });
          // Dès que le composeur est là, plus aucun son d'alarme.
          const lecteurs = (await tel.sonnerie()).lecteurs;
          await tel.capture("sonnerie-bouton-112", "Bouton 112 de l'écran de sonnerie : sonnerie coupée, composeur ouvert avec 112 (l'essai n'appelle jamais)");
          exiger(lecteurs.length === 0, `La sonnerie joue encore dans le composeur d'urgence : ${JSON.stringify(lecteurs)}`);
          const numero = await jusqua(async () => (await tel.lireEcran()).find((e) => estComposeur(e.paquet) && e.texte.replace(/\D/g, "") === "112"),
            { delai: 12_000, pas: 1_000, quoi: "le numéro 112 dans le composeur" }).catch(() => null);
          exiger(numero, `Le 112 n'est pas pré-rempli dans le composeur : ${tel.textesAffiches().slice(0, 12).join(" | ")}`);
          exiger(!(await tel.appelEnCours()), "Un appel a été lancé automatiquement : l'appli ne doit qu'ouvrir le composeur.");
          const fin = await jusqua(async () => (await accuse(base, r.id))?.ring_end_reason, { delai: 30_000, quoi: "la fin de la sonnerie rapportée au parent" });
          exiger(fin === "child_button", `Raison rapportée : ${fin} (attendu : child_button).`);
          // Le parent relance « Faire sonner » alors que l'enfant est encore sur le composeur
          // (retenue de 2 minutes) : refus, avec le code NEUTRE « appel en cours », et aucun son.
          const relance = await envoyer(ctx, cible, "ring");
          let sonRepart = false;
          await resteAbsent(async () => { if ((await tel.sonnerie()).lecteurs.length) sonRepart = true; return sonRepart; }, { duree: 8_000, pas: 1_000 });
          await tel.capture("sonnerie-refusee-composeur", "Nouvelle « Faire sonner » pendant le composeur d'urgence : refusée, aucun son");
          exiger(relance.statut === "failed" && relance.resultat === "ring_in_call",
            `Nouvelle sonnerie pendant le composeur : ${relance.statut} (${relance.resultat}) ; attendu : refusée « ring_in_call ».`);
          exiger(!sonRepart, "Une sonnerie est repartie par-dessus le composeur d'urgence.");
          exiger(estComposeur(await tel.premierPlan()), "Le composeur n'est plus au premier plan.");
          return `Appui sur « Appel d'urgence 112 » pendant la sonnerie : silence dès l'ouverture du composeur (${composeur}), 112 pré-rempli, aucun appel ; le parent lit « arrêtée par l'enfant » ; une nouvelle « Faire sonner » est refusée (« ring_in_call »), sans aucun son.`;
        } finally {
          if (composeur) await tel.shell(`am force-stop ${composeur}`, { tolere: true });   // on ne laisse pas « 112 » saisi
          await tel.accueil().catch(() => {});
          volumes.push([avant, await volumeAlarme(tel)]);
        }
      });

      await verifier("S23.9", async () => {
        const lisibles = volumes.filter(([a, b]) => a != null && b != null);
        if (!lisibles.length) throw new NonVerifiable(`Volume d'alarme illisible sur ce téléphone virtuel (${JSON.stringify(volumes)}).`);
        const ecarts = lisibles.filter(([a, b]) => a !== b);
        exiger(!ecarts.length, `Volume d'alarme non rétabli après la sonnerie : ${ecarts.map(([a, b]) => `${a} → ${b}`).join(", ")}.`);
        return `Volume d'alarme rétabli après chaque arrêt (${lisibles.map(([a, b]) => `${a} → ${b}`).join(", ")}).`;
      });
    } finally {
      await nettoyer(ctx).catch(() => {});
      await deverrouiller(tel).catch(() => {});
      await tel.accueil().catch(() => {});
    }
  },
};
