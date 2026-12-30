import { APPLI, JEU, perduParLeModem } from "../lib/telephone.mjs";
import { jusqua, resteAbsent, normaliser, mots, NonVerifiable } from "../lib/outils.mjs";
import { exiger, commander, ouvrirEtAttendrePause } from "./commun.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, egal, estTexte, existe } from "../lib/textes.mjs";

// Numéro FICTIF (tranche 01 99 00 réservée par l'ARCEP aux œuvres de fiction). Jamais le 112.
const NUMERO_FICTIF = "0199001234";

export default {
  id: "S07",
  titre: "Appels pendant une pause et appel d'urgence",
  fonctions: {
    "S07.1": "Le bouton « Appel d'urgence » ouvre le composeur avec le 112 déjà saisi, sans lancer l'appel",
    "S07.2": "Le composeur d'urgence n'est jamais recouvert par l'écran de pause",
    "S07.3": "Pendant une pause, un appel (vers un numéro fictif) n'est jamais recouvert par l'écran de pause",
    "S07.4": "Pendant une pause, un appel ENTRANT (numéro fictif) peut être pris : le bouton « Répondre » n'est pas recouvert, l'écran d'appel non plus",
    "S07.5": "Composeur déjà ouvert en arrière-plan : le 112 est quand même pré-rempli",
  },

  async executer(ctx) {
    const { tel, verifier, etat } = ctx;
    const cible = { ...etat.lea, paquet: JEU };
    await commander(ctx, cible, "pause");
    const estComposeur = (paquet) => /dialer|incallui|telecom|phone/.test(paquet);

    try {
      let composeurOuvert = false;
      let appui = Date.now();
      await verifier("S07.1", async () => {
        await ouvrirEtAttendrePause(tel);
        await tel.toucher(M("block_emergency_call"), { paquet: APPLI, delai: 5_000 });
        appui = Date.now();
        const devant = await jusqua(async () => { const p = await tel.premierPlan(); return estComposeur(p) ? p : null; }, { delai: 15_000, quoi: "l'ouverture du composeur téléphonique" });
        composeurOuvert = true;
        const numero = await jusqua(async () => (await tel.lireEcran()).find((e) => estComposeur(e.paquet) && e.texte.replace(/\D/g, "") === "112"),
          { delai: 12_000, pas: 1_000, quoi: "le numéro 112 dans le composeur" }).catch(() => null);
        await tel.capture("urgence-composeur", "« Appel d'urgence » : le composeur s'ouvre avec 112 pré-rempli (l'essai n'appelle jamais)");
        exiger(numero, `Le 112 n'est pas pré-rempli dans le composeur. Textes : ${tel.textesAffiches().slice(0, 12).join(" | ")}`);
        exiger(!(await tel.appelEnCours()), "Un appel a été lancé automatiquement : l'appli ne doit qu'ouvrir le composeur.");
        return `Composeur (${devant}) ouvert avec « 112 » saisi ; aucun appel lancé (l'essai ne compose jamais le 112).`;
      });

      await verifier("S07.2", async () => {
        exiger(composeurOuvert, "Le composeur ne s'est pas ouvert.");
        // Au moins 25 s depuis l'appui : au-delà de toute retenue temporaire de l'écran de pause.
        const duree = Math.max(12_000, appui + 25_000 - Date.now());
        const libre = await resteAbsent(async () => (await tel.ecranPause()) || (await tel.fenetrePausePosee()), { duree, pas: 2_000 });
        exiger(libre, "L'écran de pause est venu recouvrir le composeur d'urgence.");
        const devant = await tel.premierPlan();
        exiger(estComposeur(devant), "Le composeur n'est plus au premier plan.");
        await tel.shell(`am force-stop ${devant}`, { tolere: true });   // on ne laisse pas « 112 » saisi
        return `${Math.round((Date.now() - appui) / 1000)} s après l'appui : le composeur reste entièrement utilisable pendant la pause (puis refermé, sans appel).`;
      });
      await tel.accueil();

      await verifier("S07.3", async () => {
        await ouvrirEtAttendrePause(tel);
        await tel.shell(`am start -a android.intent.action.CALL -d tel:${NUMERO_FICTIF}`);
        try {
          await jusqua(() => tel.appelEnCours(), { delai: 15_000, quoi: "le début de l'appel simulé" });
          ctx.journal(`      modem simulé : ${(await tel.appelsDuModem()).join(" ¦ ") || "(aucun appel listé)"}`);
          const libre = await resteAbsent(() => tel.ecranPause(), { duree: 15_000, pas: 2_000 });
          await tel.capture("appel-pendant-pause", "Appel vers un numéro fictif pendant une pause : l'écran d'appel reste visible");
          exiger(libre, "L'écran de pause a recouvert l'écran d'appel.");
          return `Appel simulé vers le numéro fictif ${NUMERO_FICTIF} : l'écran d'appel reste visible et utilisable pendant toute la pause.`;
        } finally {
          await tel.raccrocher(NUMERO_FICTIF);
          await tel.accueil();
        }
      });

      // Rend `null` si le modem simulé a perdu l'appel alors qu'Android avait accepté « Répondre ».
      const prendreAppelEntrant = async () => {
        await ouvrirEtAttendrePause(tel);
        await tel.appelEntrant(NUMERO_FICTIF);
        try {
          await jusqua(async () => (await tel.etatAppel()) === 1, { delai: 15_000, quoi: "la sonnerie de l'appel entrant simulé" });
          // Comme l'enfant : il touche « Répondre » là où il le voit. Si l'écran de pause le
          // recouvrait, le doigt toucherait l'écran de pause et l'appel ne serait pas pris.
          const chercherRepondre = async () => (await tel.lireEcran()).find((e) => e.paquet !== APPLI &&
            /^(answer|répondre|décrocher|accept|accepter)$/i.test(mots(e.texte || e.description)));
          let repondre = await jusqua(chercherRepondre, { delai: 12_000, quoi: "le bouton « Répondre » de l'appel entrant" }).catch(() => null);
          if (!repondre) {
            // Bandeau d'appel déjà replié : l'enfant ouvre le volet des notifications, comme sur un vrai téléphone.
            await tel.ouvrirVolet();
            repondre = await jusqua(chercherRepondre, { delai: 8_000, quoi: "le bouton « Répondre » dans le volet" }).catch(() => null);
          }
          await tel.capture("appel-entrant-pendant-pause", "Appel entrant (numéro fictif) pendant une pause : le bouton « Répondre » reste accessible");
          exiger(repondre, `Bouton « Répondre » introuvable pendant la sonnerie. Écran : ${tel.resumeEcran(30)}`);
          // Le bandeau d'appel glisse à l'écran : le doigt attend que le bouton soit immobile, comme un enfant.
          const vus = [repondre];
          repondre = await jusqua(async () => {
            const b = await chercherRepondre();
            if (b) vus.push(b);
            const [avant, apres] = vus.slice(-2);
            return b && avant !== apres && avant.x === apres.x && avant.y === apres.y ? b : null;
          }, { delai: 8_000, pas: 300, quoi: "le bouton « Répondre » immobile" }).catch(() => vus.at(-1));
          await tel.toucherPoint(repondre.x, repondre.y);
          const etats = [];
          const pris = await jusqua(async () => { etats.push(await tel.etatAppel()); return etats.at(-1) === 2; }, { delai: 12_000, pas: 700, quoi: "l'appel décroché" }).catch(() => false);
          if (!pris) {
            ctx.journal(`      appel entrant non décroché — bouton vu en ${vus.map((b) => `(${b.x}, ${b.y})`).join(" puis ")} ; états d'appel : ${etats.join(", ")} ; écran : ${tel.resumeEcran(30)} ; modem : ${(await tel.appelsDuModem()).join(" ¦ ")}`);
            const evenements = (await tel.shell("dumpsys telecom | grep -E '^ *[0-9:.]+ - ' | tail -28", { tolere: true, delai: 30_000 })).trim();
            ctx.journal(`      appel entrant non décroché — événements d'Android :\n        ${evenements.replace(/\n\s*/g, "\n        ")}`);
            if (perduParLeModem(evenements)) return null;
          }
          exiger(pris, `Le doigt a touché « ${repondre.texte || repondre.description} », mais l'appel n'a pas été pris (état d'appel : ${await tel.etatAppel()}).`);
          const libre = await resteAbsent(() => tel.ecranPause(), { duree: 12_000, pas: 2_000 });
          exiger(libre, "Pendant l'appel décroché, l'écran de pause est revenu par-dessus.");
          return `Appel entrant du numéro fictif ${NUMERO_FICTIF} : « Répondre » touché et l'appel pris malgré la pause ; aucun écran de pause pendant l'appel.`;
        } finally {
          await tel.raccrocher(NUMERO_FICTIF);
          await tel.accueil();
        }
      };
      await verifier("S07.4", async () => {
        const premier = await prendreAppelEntrant();
        if (premier) return premier;
        // « Répondre » a bien été accepté par Android, puis le modem de l'émulateur a perdu l'appel : reste à
        // voir l'écran PENDANT l'appel. Un seul nouvel appel ; tout autre échec est déjà rouge ci-dessus.
        ctx.journal("      « Répondre » accepté par Android, puis appel perdu par le modem simulé : un second appel, un seul.");
        const second = await prendreAppelEntrant();
        exiger(second, "Deux appels de suite acceptés par Android puis perdus par le modem simulé.");
        return `${second} (Second appel : le modem simulé avait perdu le premier, juste après son acceptation par Android.)`;
      });

      await verifier("S07.5", async () => {
        let composeur;
        try {
          await tel.shell("am start -a android.intent.action.DIAL");
          composeur = await jusqua(async () => { const p = await tel.premierPlan(); return estComposeur(p) ? p : null; },
            { delai: 15_000, quoi: "le composeur ouvert sans numéro" });
          await tel.accueil();

          await ouvrirEtAttendrePause(tel);
          await tel.toucher(M("block_emergency_call"), { paquet: APPLI, delai: 5_000 });
          const numero = () => jusqua(async () => (await tel.lireEcran()).find((e) => estComposeur(e.paquet) && e.texte.replace(/\D/g, "") === "112"),
            { delai: 12_000, pas: 1_000, quoi: "le numéro 112 dans le composeur déjà ouvert" });
          exiger(await numero().catch(() => null), `Le 112 n'est pas pré-rempli après réutilisation du composeur. Textes : ${tel.textesAffiches().slice(0, 12).join(" | ")}`);
          exiger(!(await tel.appelEnCours()), "Un appel a été lancé automatiquement.");
          await tel.capture("urgence-composeur-deja-ouvert", "Le composeur était déjà ouvert sans numéro : le 112 est pré-rempli, sans appel");

          const avant = (await tel.shell(`pidof ${composeur}`, { tolere: true })).trim();
          if (!avant) throw new NonVerifiable(`Le processus du composeur ${composeur} n'a pas de PID lisible : impossible d'éprouver sa recréation.`);
          const sortieKill = (await tel.shell(`su 0 kill -9 ${avant}`, { tolere: true })).trim();
          const apres = await jusqua(async () => {
            const pid = (await tel.shell(`pidof ${composeur}`, { tolere: true })).trim();
            return pid && pid !== avant ? pid : null;
          }, { delai: 15_000, pas: 1_000, quoi: "la recréation du processus du composeur" }).catch(() => null);
          if (!apres) {
            const restant = (await tel.shell(`pidof ${composeur}`, { tolere: true })).trim();
            if (restant === avant) {
              throw new NonVerifiable(`L'image ne permet pas de tuer le composeur au premier plan (PID ${avant})${sortieKill ? ` : ${sortieKill.slice(0, 180)}` : "."}`);
            }
            throw new NonVerifiable(`Le processus du composeur a été tué, mais Android ne l'a pas recréé : impossible de vérifier le numéro après recréation.`);
          }
          exiger(await numero().catch(() => null), `Le 112 a disparu après recréation du composeur (PID ${avant} → ${apres}). Textes : ${tel.textesAffiches().slice(0, 12).join(" | ")}`);
          exiger(!(await tel.appelEnCours()), "Un appel a été lancé après recréation du composeur.");
          await tel.capture("urgence-composeur-recree", "Après mort et recréation du composeur, le 112 est toujours pré-rempli, sans appel");
          return `Composeur ${composeur} ouvert vide puis réutilisé : 112 affiché avant et après recréation du processus (${avant} → ${apres}), sans appel.`;
        } finally {
          if (composeur) await tel.shell(`am force-stop ${composeur}`, { tolere: true });
          await tel.accueil();
        }
      });
    } finally {
      await commander(ctx, cible, "resume").catch(() => {});
    }
  },
};
