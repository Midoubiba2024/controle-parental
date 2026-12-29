import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, dormir, resteAbsent, NonVerifiable } from "../lib/outils.mjs";
import { exiger, commander, etatCommande, STATUTS_FINAUX, ouvrirEtAttendrePause, ouvrirSansPause } from "./commun.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, egal, estTexte } from "../lib/textes.mjs";

const ADMIN = `${APPLI}/fr.controleparental.child.service.AdminReceiver`;

export default {
  id: "S06",
  titre: "Commandes envoyées par le parent",
  fonctions: {
    "S06.1": "Commande « pause » : l'écran de pause s'affiche",
    "S06.2": "Commande « reprise » : l'écran de pause disparaît",
    "S06.10": "« À table ! » : une seule demande met en pause tous les appareils de la famille, puis « Fin de la pause » les libère",
    "S06.3": "Verrouillage sans administrateur de l'appareil : remplacé par l'écran de pause, visible",
    "S06.4": "Verrouillage avec administrateur de l'appareil : l'écran se verrouille",
    "S06.5": "Commande « faire sonner » : reçue par le téléphone",
    "S06.6": "La sonnerie retentit même si le téléphone est en silencieux",
    "S06.9": "LOT 37 — L'enfant arrête la sonnerie depuis le volet : le bouton « Arrêter la sonnerie » y est visible",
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

    await verifier("S06.10", async () => {
      const famille = { p_family: cible.familleId };
      const appeler = async (rpc, corps) => {
        const r = await etat.parent.rest(`rpc/${rpc}`, { methode: "POST", brut: true, corps });
        exiger(r.statut < 300 && r.donnees >= 1, `${rpc} : HTTP ${r.statut} ${JSON.stringify(r.donnees)}`);
        return r.donnees;
      };
      const appareils = await appeler("family_pause", { ...famille, p_minutes: 30, p_message: null });
      try {
        await tel.lancerJeu();
        await jusqua(() => tel.ecranPause(), { delai: 60_000, pas: 1_000, quoi: "l'écran de pause familiale" });
        await tel.capture("pause-familiale", "« À table ! » : le téléphone de Léa est en pause comme les autres");
      } finally {
        await appeler("family_resume", famille);
      }
      await jusqua(async () => (await base.compter("public.commands", `device_id = '${cible.appareilId}' and type = 'resume' and status = 'acked' and created_at > (select max(p.created_at) from public.commands p where p.device_id = '${cible.appareilId}' and p.type = 'pause')`)) > 0,
        { delai: 60_000, quoi: "la fin de la pause reçue par le téléphone" });
      await ouvrirSansPause(tel);
      return `Une demande, ${appareils} appareil(s) en pause ; « Fin de la pause » rouvre le jeu.`;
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
        await tel.reveiller();
        await dormir(1_500);
        await tel.shell(`dpm remove-active-admin ${ADMIN}`, { tolere: true });
        const encore = /fr\.controleparental\.child/.test(await tel.shell("dumpsys device_policy | grep -i -A2 'Active admin'", { tolere: true }));
        if (encore) ctx.journal("      !! l'administrateur de l'appareil n'a pas pu être retiré après S06.4");
        await commander(ctx, cible, "resume").catch(() => {});
      }
    });

    let sonnerie = null;
    await verifier("S06.5", async () => {
      await tel.shell("cmd notification set_dnd off", { tolere: true });
      const modeObtenu = await tel.silencieux();
      const avant = await tel.sonnerie();
      etat.modeSonnerie = avant.mode;
      if (modeObtenu !== "SILENT") ctx.journal(`      silencieux impossible à obtenir (mode : ${modeObtenu}) ; extrait : ${(await tel.shell("dumpsys audio | grep -i -A2 'ringer mode'", { tolere: true })).replace(/\s+/g, " ").slice(0, 300)}`);
      const [commande] = await etat.parent.commande(cible, "ring");
      // On écoute pendant que la commande arrive : la sonnerie peut être brève.
      await jusqua(async () => {
        const s = await tel.sonnerie();
        if (s.lecteurs.length) sonnerie = s;
        return STATUTS_FINAUX.includes((await etatCommande(base, commande.id)).statut);
      }, { delai: 50_000, pas: 1_000, quoi: "le compte rendu de « faire sonner »" });
      const fin = await etatCommande(base, commande.id);
      exiger(fin.statut === "acked", `Commande « faire sonner » : ${fin.statut}${fin.resultat ? ` (${fin.resultat})` : ""}.`);
      for (let i = 0; i < 6 && !sonnerie; i++) { const s = await tel.sonnerie(); if (s.lecteurs.length) sonnerie = s; else await dormir(700); }
      return `Commande reçue et acquittée par le téléphone (mode de sonnerie au moment de l'essai : ${avant.mode}).`;
    });

    await verifier("S06.6", async () => {
      if (etat.modeSonnerie !== "SILENT") throw new NonVerifiable(`Le téléphone virtuel n'a pas pu être mis en silencieux (mode ${etat.modeSonnerie}) : à vérifier à l'oreille sur le vrai téléphone, en silencieux.`);
      exiger(sonnerie, "Téléphone en silencieux : aucun son n'a été joué par l'appli à la réception de « faire sonner ».");
      exiger(sonnerie.alarme, `Un son est lancé, mais sur un canal coupé par le mode silencieux : ${sonnerie.lecteurs[0]?.trim().slice(0, 160)}`);
      return "Un son d'alarme est joué malgré le mode silencieux. (Le volume réel reste à vérifier à l'oreille sur le vrai téléphone.)";
    });

    // Android 16 range les alertes sans résumé de groupe, trois secondes après leur arrivée, dans un
    // groupe replié où l'on ne voit plus leurs boutons. Avant la remise en mode normal ci-dessous :
    // un changement de volume arrête aussi la sonnerie.
    await verifier("S06.9", async () => {
      const sonne = async () => (await tel.sonnerie()).lecteurs.length > 0;
      try {
        exiger(await sonne(), "Le téléphone ne sonne déjà plus : essai non probant.");
        await dormir(3_500);
        await tel.ouvrirVolet();
        const lire = async () => (await tel.lireEcran()).find((e) => e.paquet === "com.android.systemui" && egal(e.texte, "ring_stop_action"));
        const bouton = await jusqua(lire, { delai: 6_000, quoi: "le bouton du volet" }).catch(() => null);
        await tel.capture("arreter-sonnerie-volet", "Pendant la sonnerie, le volet montre « Arrêter la sonnerie »");
        exiger(bouton, `Le volet ne montre pas le bouton « ${T("ring_stop_action")} ». Nos notifications : ${(await tel.notifications(APPLI)).map((n) => `${n.numero} ${n.canal} [${n.drapeaux}] groupe ${n.groupe}`).join(" ¦ ")}`);
        await tel.toucherPoint(bouton.x, bouton.y);
        await jusqua(async () => !(await sonne()), { delai: 8_000, pas: 500, quoi: "le silence après l'appui sur le bouton du volet" });
        return `Volet ouvert pendant la sonnerie : bouton « ${T("ring_stop_action")} » visible ; un appui, et le téléphone se tait.`;
      } finally {
        await tel.fermerVolet();
        // Le téléphone se tait dans tous les cas : le grand écran de sonnerie couvrirait le jeu de S06.8.
        if (await sonne()) await tel.touche("KEYCODE_VOLUME_DOWN");
        await tel.shell("cmd notification set_dnd off; cmd audio set-ringer-mode NORMAL", { tolere: true });
        for (let i = 0; i < 16 && (await tel.sonnerie()).mode !== "NORMAL"; i++) await tel.shell("cmd media_session volume --stream 2 --adj raise", { tolere: true });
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
      // Commande « pause » créée il y a 3 heures et périmée depuis 1 heure (le téléphone était
      // éteint). Insertion puis mise à jour dans la même transaction (avec le LOT 13d, un
      // déclencheur fixe l'échéance à l'insertion), AU NOM DU PARENT de la famille : les
      // garde-fous du serveur ne laissent modifier une commande qu'à un parent (main) ou au
      // serveur (LOT 13d) ; le parent passe dans les deux cas. Vérifié sur les deux schémas.
      await base.executer(`begin;
        select set_config('request.jwt.claims', json_build_object('sub',
          (select m.user_id::text from public.memberships m where m.family_id = '${cible.familleId}' and m.role in ('owner', 'parent', 'guardian') limit 1),
          'role', 'authenticated')::text, true);
        insert into public.commands (family_id, child_id, device_id, type, payload, created_at)
          values ('${cible.familleId}', '${cible.enfantId}', '${cible.appareilId}', 'pause', '{}', now() - interval '3 hours');
        update public.commands set expires_at = now() - interval '1 hour', status = 'pending'
          where device_id = '${cible.appareilId}' and type = 'pause' and created_at < now() - interval '2 hours';
        commit;`);
      const lire = async () => (await base.lignes(`select id, status::text as statut, expires_at < now() as echue from public.commands where device_id = '${cible.appareilId}' and type = 'pause' and created_at < now() - interval '2 hours' order by created_at desc limit 1`))[0];
      try {
        exiger((await lire())?.echue, "La commande n'est pas périmée en base : essai non probant.");
        // Une commande « reprise » toute neuve : quand elle est exécutée, le téléphone a forcément relevé ses commandes.
        await commander(ctx, cible, "resume");
        await dormir(4_000);
        const finale = await lire();
        if (finale.statut === "acked") {
          const bloque = await tel.accueil().then(() => tel.lancerJeu()).then(() => jusqua(() => tel.ecranPause(), { delai: 12_000 })).then(() => true).catch(() => false);
          throw new Error(`La commande « pause » périmée depuis une heure a été exécutée${bloque ? " : le jeu est mis en pause" : ""}.`);
        }
        exiger(finale.statut === "expired", `Commande périmée dans l'état « ${finale.statut} » : ni exécutée, ni marquée expirée.`);
        await ouvrirSansPause(tel, { duree: 8_000 });
        return "Commande périmée relevée par le téléphone, non exécutée et marquée « expirée » (le parent le voit).";
      } finally {
        await base.executer(`delete from public.commands where device_id = '${cible.appareilId}' and created_at < now() - interval '2 hours'`);
        await commander(ctx, cible, "resume").catch(() => {});
      }
    });
  },
};
