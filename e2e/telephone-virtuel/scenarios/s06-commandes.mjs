import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, dormir, resteAbsent, NonVerifiable } from "../lib/outils.mjs";
import { exiger, commander, ouvrirEtAttendrePause, ouvrirSansPause } from "./commun.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, egal, estTexte, existe } from "../lib/textes.mjs";

const ADMIN = `${APPLI}/.service.AdminReceiver`;

export default {
  id: "S06",
  titre: "Commandes envoyées par le parent",
  fonctions: {
    "S06.1": "Commande « pause » : l'écran de pause s'affiche",
    "S06.2": "Commande « reprise » : l'écran de pause disparaît",
    "S06.3": "Verrouillage sans administrateur de l'appareil : remplacé par l'écran de pause, visible",
    "S06.4": "Verrouillage avec administrateur de l'appareil : l'écran se verrouille",
    "S06.5": "Commande « faire sonner » : reçue par le téléphone",
    "S06.6": "La sonnerie retentit même si le téléphone est en silencieux",
    "S06.7": "Commande « message » : le message du parent s'affiche en notification",
    "S06.8": "Une commande ancienne (téléphone resté éteint plusieurs heures) ne s'exécute pas",
  },

  async executer(ctx) {
    const { tel, base, verifier, etat } = ctx;
    const cible = { ...etat.lea, paquet: JEU };

    await verifier("S06.1", async () => {
      await commander(ctx, cible, "pause");
      const pause = await ouvrirEtAttendrePause(tel);
      await tel.capture("pause-parent", "Pause envoyée par le parent");
      exiger(pause.textes.some((t) => estTexte(t, "block_reason_paused")), `Explication inattendue : ${pause.textes.join(" | ")}`);
      return `Commande reçue en moins de 50 s ; écran de pause « ${T("block_reason_paused")} »`;
    });

    await verifier("S06.2", async () => {
      await commander(ctx, cible, "resume");
      await ouvrirSansPause(tel);
      return "Commande « reprise » reçue : le jeu s'ouvre normalement.";
    });

    await verifier("S06.3", async () => {
      await commander(ctx, cible, "lock_now");
      const pause = await ouvrirEtAttendrePause(tel);
      exiger(pause.textes.some((t) => estTexte(t, "block_reason_paused")), `Explication inattendue : ${pause.textes.join(" | ")}`);
      await commander(ctx, cible, "resume");
      return "Sans le droit d'administrateur, l'appli ne peut pas éteindre l'écran : elle affiche l'écran de pause à la place (rien de caché).";
    });

    await verifier("S06.4", async () => {
      await tel.shell(`dpm set-active-admin ${ADMIN}`);
      try {
        await commander(ctx, cible, "lock_now");
        const etatEcran = await jusqua(async () => {
          const m = /mWakefulness=(\w+)/.exec(await tel.shell("dumpsys power | grep -m1 mWakefulness="));
          return m && m[1] !== "Awake" ? m[1] : null;
        }, { delai: 20_000, quoi: "l'extinction de l'écran" });
        return `Avec le droit d'administrateur (accordé comme dans Réglages → Sécurité) : écran verrouillé (${etatEcran}).`;
      } finally {
        await tel.shell("input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard", { tolere: true });
        await dormir(1_500);
        await tel.shell(`dpm remove-active-admin ${ADMIN}`, { tolere: true });
        await commander(ctx, cible, "resume").catch(() => {});
      }
    });

    let sonnerie = null;
    await verifier("S06.5", async () => {
      await tel.shell("cmd notification set_dnd off", { tolere: true });
      const modeObtenu = await tel.silencieux();
      const avant = await tel.sonnerie();
      if (modeObtenu !== "SILENT") ctx.journal(`      silencieux impossible à obtenir (mode : ${modeObtenu}) ; extrait : ${(await tel.shell("dumpsys audio | grep -i -A2 'ringer mode'", { tolere: true })).replace(/\s+/g, " ").slice(0, 300)}`);
      const [commande] = await etat.parent.commande(cible, "ring");
      // On écoute pendant que la commande arrive : la sonnerie peut être brève.
      await jusqua(async () => {
        const s = await tel.sonnerie();
        if (s.lecteurs.length) sonnerie = s;
        return (await base.lignes(`select status from public.commands where id = '${commande.id}'`))[0]?.status === "acked";
      }, { delai: 50_000, pas: 1_000, quoi: "l'accusé de réception de « faire sonner »" });
      for (let i = 0; i < 6 && !sonnerie; i++) { const s = await tel.sonnerie(); if (s.lecteurs.length) sonnerie = s; else await dormir(700); }
      etat.modeSonnerie = avant.mode;
      return `Commande reçue et acquittée par le téléphone (mode de sonnerie au moment de l'essai : ${avant.mode}).`;
    });

    await verifier("S06.6", async () => {
      try {
        if (etat.modeSonnerie !== "SILENT") throw new NonVerifiable(`Le téléphone virtuel n'a pas pu être mis en silencieux (mode ${etat.modeSonnerie}) : à vérifier à l'oreille sur le vrai téléphone, en silencieux.`);
        exiger(sonnerie, "Téléphone en silencieux : aucun son n'a été joué par l'appli à la réception de « faire sonner ».");
        exiger(sonnerie.alarme, `Un son est lancé, mais sur un canal coupé par le mode silencieux : ${sonnerie.lecteurs[0]?.trim().slice(0, 160)}`);
        return "Un son d'alarme est joué malgré le mode silencieux. (Le volume réel reste à vérifier à l'oreille sur le vrai téléphone.)";
      } finally {
        await tel.shell("cmd audio set-ringer-mode NORMAL", { tolere: true });
      }
    });

    await verifier("S06.7", async () => {
      await commander(ctx, cible, "message", { message: "Rentre pour le diner, bisous" });
      const notification = await jusqua(async () => (await tel.notifications(APPLI)).find((n) => n.texte.includes("Rentre pour le diner")), { delai: 15_000, quoi: "la notification du message" });
      await tel.accueil();
      await tel.ouvrirVolet();
      await tel.capture("message-parent", "Le message du parent arrive en notification");
      await tel.fermerVolet();
      return `Notification « ${notification.titre} — ${notification.texte} » affichée.`;
    });

    await verifier("S06.8", async () => {
      // Commande « pause » créée il y a 3 heures et périmée depuis 1 heure (le téléphone était éteint).
      await base.executer(`insert into public.commands (family_id, child_id, device_id, type, payload, status, created_at, expires_at)
        values ('${cible.familleId}', '${cible.enfantId}', '${cible.appareilId}', 'pause', '{}', 'pending', now() - interval '3 hours', now() - interval '1 hour')`);
      const lire = async () => (await base.lignes(`select id, status from public.commands where device_id = '${cible.appareilId}' and type = 'pause' and created_at < now() - interval '2 hours' order by created_at desc limit 1`))[0];
      try {
        const ignoree = await resteAbsent(async () => (await lire()).status === "acked", { duree: 30_000, pas: 3_000 });
        if (!ignoree) {
          const bloque = await tel.accueil().then(() => tel.lancerJeu()).then(() => jusqua(() => tel.ecranPause(), { delai: 12_000 })).then(() => true).catch(() => false);
          throw new Error(`La commande « pause » périmée depuis une heure a été exécutée${bloque ? " : le jeu est mis en pause" : ""}.`);
        }
        await ouvrirSansPause(tel, { duree: 8_000 });
        return `Commande périmée ignorée (état final : ${(await lire()).status}).`;
      } finally {
        await base.executer(`delete from public.commands where device_id = '${cible.appareilId}' and created_at < now() - interval '2 hours'`);
        await commander(ctx, cible, "resume").catch(() => {});
      }
    });
  },
};
