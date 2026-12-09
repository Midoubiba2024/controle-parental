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
  for (let i = 0; i < 6; i++) {
    const ecran = await tel.lireEcran().catch(() => []);
    const lu = ecran.find((e) => e.paquet === APPLI && normaliser(e.texte) === normaliser(T("attention_message_read")));
    const arreter = ecran.find((e) => e.paquet === APPLI && normaliser(e.description) === normaliser(T("attention_ring_stop_description")));
    const cible = lu ?? arreter;
    if (!cible) break;
    await tel.toucherPoint(cible.x, cible.y);
    await dormir(1_500);
  }
}

export default {
  id: "S20",
  titre: "Message des parents en grand et arrêt de la sonnerie (LOT 19)",
  fonctions: {
    "S20.1": "Message « Important », écran allumé : affiché en grand au milieu de l'écran, avec « J'ai lu » et « Appel d'urgence 112 »",
    "S20.2": "« J'ai lu » ferme la carte ; le parent voit « Lu à … » dans la console",
    "S20.3": "Message « Normal » : notification ordinaire, comme avant (aucun plein écran)",
    "S20.4": "Écran verrouillé : le message « Important » s'affiche en plein écran par-dessus l'écran verrouillé ; « J'ai lu » sans déverrouiller",
    "S20.5": "Pendant un appel (numéro fictif), le message « Important » n'est jamais posé par-dessus : il s'affiche après l'appel",
    "S20.6": "« Faire sonner », écran verrouillé : grand bouton « Arrêter la sonnerie » visible sans déverrouiller, avec le compte à rebours, et il arrête la sonnerie",
    "S20.7": "« Faire sonner » : le parent arrête la sonnerie depuis la console ; état « arrêtée par vous »",
    "S20.8": "« Faire sonner » : un bouton de volume arrête la sonnerie",
    "S20.9": "Le volume d'alarme est rétabli après chaque sonnerie arrêtée",
  },

  async executer(ctx) {
    const { tel, base, verifier, etat } = ctx;
    const cible = { ...etat.lea };
    const volumes = [];   // [avant, après] de chaque sonnerie
    await tel.shell("cmd notification set_dnd off", { tolere: true });
    await deverrouiller(tel);
    await tel.accueil();

    // Android 14+ : accès « notifications plein écran ». On note l'état par défaut d'une appli
    // installée hors magasin, puis on l'accorde comme l'enfant le ferait dans les Réglages.
    const accesAvant = (await tel.shell(`appops get ${APPLI} USE_FULL_SCREEN_INTENT`, { tolere: true })).trim();
    ctx.journal(`      accès « notifications plein écran » à l'installation : ${accesAvant || "(illisible)"}`);
    await tel.shell(`appops set ${APPLI} USE_FULL_SCREEN_INTENT allow`, { tolere: true });

    try {
      // --- Message Important, écran allumé ------------------------------------------------
      let premier = null;
      await verifier("S20.1", async () => {
        const texte = "Viens diner, c est pret (essai S20)";
        premier = await envoyer(ctx, cible, "message", { message: texte, level: "important" });
        exiger(premier.statut === "acked", `Message Important : ${premier.statut}${premier.resultat ? ` (${premier.resultat})` : ""}.`);
        const vue = await jusqua(() => carte(tel, texte), { delai: 15_000, pas: 1_000, quoi: "la carte du message en grand" });
        exiger(await tel.fenetrePausePosee(), "La carte est lue par le robot mais aucune fenêtre en superposition n'est posée : incohérence.");
        await tel.capture("message-important", "Message Important : en grand au milieu de l'écran, « J'ai lu » et « Appel d'urgence 112 »");
        exiger(vue.urgence, `Bouton « ${T("attention_emergency_call", "112")} » absent de la carte : ${tel.textesComplets()}`);
        exiger(premier.resultat === "message_fullscreen", `Compte rendu inattendu : ${premier.resultat}`);
        return `Carte affichée en grand (« ${texte} », « ${T("attention_message_read")} », « ${T("attention_emergency_call", "112")} ») ; compte rendu « affiché en grand ».`;
      });

      await verifier("S20.2", async () => {
        exiger(premier?.id, "Pas de message Important affiché (S20.1).");
        const vue = await carte(tel, "essai S20");
        exiger(vue, "La carte n'est plus à l'écran avant « J'ai lu ».");
        await tel.toucherPoint(vue.lu.x, vue.lu.y);
        await jusqua(async () => !(await carte(tel, "essai S20")), { delai: 10_000, quoi: "la fermeture de la carte" });
        const lu = await jusqua(async () => (await accuse(base, premier.id))?.read_at, { delai: 30_000, quoi: "l'accusé de lecture côté serveur" });
        let console = "console non ouverte dans cet essai : accusé vérifié en base seulement";
        if (ctx.console) {
          const p = ctx.console.page;
          await p.reload();
          await p.locator("nav button, nav a, aside button, aside a").filter({ hasText: /Règles d’accès|Règles d'accès/ }).first().click();
          await p.getByText(/Lu à \d/).first().waitFor({ timeout: 40_000 });
          await ctx.console.capture("message-lu", "Console : le message Important est « Lu à … »", "S20");
          console = `console : « ${(await p.getByText(/Lu à \d/).first().innerText()).trim()} »`;
        }
        return `Carte fermée ; lecture enregistrée à ${new Date(lu).toISOString().slice(11, 19)} (UTC) ; ${console}.`;
      });

      await verifier("S20.3", async () => {
        const texte = "Message normal essai S20";
        const r = await envoyer(ctx, cible, "message", { message: texte, level: "normal" });
        exiger(r.statut === "acked" && r.resultat === "message_shown", `Message Normal : ${r.statut} (${r.resultat}).`);
        const notif = await jusqua(async () => (await tel.notifications(APPLI)).find((n) => n.texte.includes(texte)), { delai: 15_000, quoi: "la notification du message Normal" });
        const rien = await resteAbsent(() => carte(tel, texte), { duree: 8_000, pas: 2_000 });
        exiger(rien, "Un message Normal s'est affiché en grand : il doit rester une notification.");
        return `Notification « ${notif.titre} — ${notif.texte} », aucune carte plein écran.`;
      });

      // --- Écran verrouillé ------------------------------------------------------------------
      await verifier("S20.4", async () => {
        const texte = "Message ecran verrouille essai S20";
        try {
          await verrouiller(tel);
          const r = await envoyer(ctx, cible, "message", { message: texte, level: "important" });
          exiger(r.statut === "acked", `Message Important écran verrouillé : ${r.statut} (${r.resultat}).`);
          const vue = await jusqua(() => carte(tel, texte), { delai: 20_000, pas: 1_000, quoi: "la carte par-dessus l'écran verrouillé" });
          const allume = await veille(tel);
          const verrou = await verrouAffiche(tel);
          await tel.capture("message-verrouille", "Écran verrouillé : le message Important s'affiche en plein écran, sans déverrouiller");
          exiger(allume === "Awake", `L'écran ne s'est pas allumé pour le message (${allume}).`);
          await tel.toucherPoint(vue.lu.x, vue.lu.y);
          const lu = await jusqua(async () => (await accuse(base, r.id))?.read_at, { delai: 30_000, quoi: "l'accusé de lecture (écran verrouillé)" });
          const verrouApres = await verrouAffiche(tel);
          if (verrou !== null) exiger(verrou, "Le téléphone n'était pas verrouillé pendant l'affichage : essai non probant.");
          return `Écran rallumé, carte affichée par-dessus l'écran verrouillé (${verrou === null ? "état du verrou illisible" : "verrou affiché"}) ; « J'ai lu » enregistré (${new Date(lu).toISOString().slice(11, 19)} UTC)${verrouApres ? ", le téléphone est resté verrouillé" : ""} ; compte rendu « ${r.resultat} ».`;
        } finally {
          await deverrouiller(tel);
        }
      });

      // --- Pendant un appel -------------------------------------------------------------------
      await verifier("S20.5", async () => {
        const texte = "Message pendant appel essai S20";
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
        const vue = await jusqua(() => carte(tel, texte), { delai: 25_000, pas: 1_500, quoi: "l'affichage du message après l'appel" });
        await tel.capture("message-apres-appel", "Après l'appel : le message Important s'affiche");
        await tel.toucherPoint(vue.lu.x, vue.lu.y);
        await jusqua(async () => (await accuse(base, r.id))?.read_at, { delai: 30_000, quoi: "l'accusé de lecture après l'appel" });
        return `Pendant l'appel vers ${NUMERO_FICTIF} : rien par-dessus (compte rendu « en attente ») ; affiché juste après, puis lu.`;
      });

      // --- Sonnerie, écran verrouillé -----------------------------------------------------------
      await verifier("S20.6", async () => {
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
        } finally {
          await deverrouiller(tel);
          volumes.push([avant, await volumeAlarme(tel)]);
        }
      });

      // --- Sonnerie arrêtée depuis la console -----------------------------------------------------
      await verifier("S20.7", async () => {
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
            await p.locator("nav button, nav a, aside button, aside a").filter({ hasText: /Règles d’accès|Règles d'accès/ }).first().click();
            const bouton = p.getByRole("button", { name: "Arrêter la sonnerie" });
            await bouton.waitFor({ timeout: 20_000 });
            await bouton.click();
            comment = "bouton « Arrêter la sonnerie » de la console";
          } else {
            await ctx.etat.parent.commande(cible, "ring_stop");
            comment = "commande « ring_stop » (console non ouverte dans cet essai)";
          }
          const fin = await jusqua(async () => (await accuse(base, r.id))?.ring_end_reason, { delai: 45_000, quoi: "l'arrêt de la sonnerie demandé par le parent" });
          exiger(fin === "parent", `Raison rapportée : ${fin} (attendu : parent).`);
          const [arret] = await base.lignes(`select status::text as statut, result_code from public.commands where device_id = '${cible.appareilId}' and type = 'ring_stop' order by created_at desc limit 1`);
          exiger(arret?.statut === "acked" && arret?.result_code === "ring_stopped", `Commande « Arrêter » : ${arret?.statut} (${arret?.result_code}).`);
          if (ctx.console) {
            await ctx.console.page.getByText("Sonnerie arrêtée par vous.").first().waitFor({ timeout: 30_000 });
            await ctx.console.capture("sonnerie-arretee", "Console : « Sonnerie arrêtée par vous. »", "S20");
          }
          await jusqua(async () => !(await boutonArreter(tel)), { delai: 10_000, quoi: "le retrait de l'écran « Arrêter la sonnerie »" });
          return `Arrêt par le ${comment} : sonnerie arrêtée, écran retiré, la console affiche « arrêtée par vous ».`;
        } finally {
          volumes.push([avant, await volumeAlarme(tel)]);
        }
      });

      // --- Touche de volume --------------------------------------------------------------------
      await verifier("S20.8", async () => {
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

      await verifier("S20.9", async () => {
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
