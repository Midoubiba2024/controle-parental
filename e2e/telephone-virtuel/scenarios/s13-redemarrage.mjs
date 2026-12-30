import { APPLI } from "../lib/telephone.mjs";
import { jusqua, dormir } from "../lib/outils.mjs";
import { notificationSupervision, cibleActive, attendreEcranPrincipal } from "./commun.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, egal, estTexte, existe } from "../lib/textes.mjs";

/** Ce que le journal système dit du démarrage de la supervision après le redémarrage. */
async function tracesDuDemarrage(tel) {
  // La ligne « Background started FGS » dit POURQUOI Android a permis le démarrage (champ code:).
  const brut = await tel.shell(`logcat -d -v time | grep -E "${APPLI}" | grep -i -E "Background started FGS|not allowed|ForegroundServiceStartNotAllowed|BOOT_COMPLETED" | tail -3`, { tolere: true });
  return brut.trim().replace(/\s+/g, " ").slice(0, 900) || "(aucune trace)";
}

export default {
  id: "S13",
  titre: "Redémarrage du téléphone",
  fonctions: {
    "S13.1": "Après un redémarrage, la supervision repart toute seule (notification visible sans ouvrir l'appli)",
    "S13.2": "Après un redémarrage, la collecte reprend toute seule",
    "S13.3": "En rouvrant l'appli après un redémarrage, la supervision est de nouveau visible et la collecte reprend",
    "S13.4": "Sans l'autorisation « affichage par-dessus les autres applis » non plus, la supervision repart seule après un redémarrage",
    "S13.5": "Pour un ado qui a accordé l'accès aux notifications, la supervision repart seule après un redémarrage",
  },

  async executer(ctx) {
    const { tel, base, verifier, etat, etape, journal } = ctx;
    const cible = cibleActive(etat);
    const collecteDepuis = (t) => base.compter("public.device_status", `device_id = '${cible.appareilId}' and created_at > '${t}' and battery_level is not null`);
    const redemarrer = async () => { await tel.redemarrer(); await ctx.reprendreJournalSysteme?.(); };

    // L'accès aux notifications (accordé en S11) fait relier l'appli par le système dès le
    // démarrage, ce qui la dispense des restrictions de démarrage d'Android 15 : S13.1 à
    // S13.4 le coupent, pour éprouver le cas d'un enfant sans cette autorisation ; S13.5 le
    // rétablit.
    const ECOUTEUR = `${APPLI}/fr.controleparental.child.safety.SafetyNotificationListener`;
    await tel.shell(`cmd notification disallow_listener ${ECOUTEUR}`, { tolere: true });
    const t0 = await base.maintenant();
    etape("redémarrage du téléphone virtuel (accès aux notifications coupé)");
    await redemarrer();

    let seule = false;
    await verifier("S13.1", async () => {
      const n = await jusqua(() => notificationSupervision(tel), { delai: 120_000, pas: 5_000, quoi: "la notification de supervision après le redémarrage (sans ouvrir l'appli)" })
        .catch(async () => { throw new Error(`Deux minutes après le redémarrage, aucune notification de supervision : la supervision ne repart pas seule. Journal système : ${await tracesDuDemarrage(tel)}`); });
      seule = true;
      journal(`      démarrage après redémarrage — journal système : ${await tracesDuDemarrage(tel)}`);
      return `Sans aucune action, « ${n.titre} » est de retour après le redémarrage.`;
    });

    await verifier("S13.2", async () => {
      if (!seule) throw new Error("La supervision n'ayant pas redémarré seule, aucune collecte ne reprend tant que l'enfant n'ouvre pas l'appli.");
      await jusqua(async () => (await collecteDepuis(t0)) > 0, { delai: 150_000, pas: 5_000, quoi: "une collecte après le redémarrage" });
      return "Un nouvel état de l'appareil est arrivé chez le parent sans ouvrir l'appli.";
    });

    await verifier("S13.3", async () => {
      const t1 = await base.maintenant();
      await tel.lancerAppli();
      await attendreEcranPrincipal(tel, { delai: 30_000 });
      const n = await jusqua(() => notificationSupervision(tel), { delai: 30_000, quoi: "la notification de supervision après ouverture de l'appli" });
      await jusqua(async () => (await collecteDepuis(seule ? t0 : t1)) > 0, { delai: 120_000, pas: 5_000, quoi: "une collecte après ouverture de l'appli" });
      await tel.accueil();
      return `Appli rouverte : « ${n.titre} » visible et collecte reprise.`;
    });

    // Une appli qui détient « affichage par-dessus les autres applis » est dispensée de
    // certaines restrictions de démarrage en arrière-plan d'Android. Sans elle (cas d'un
    // parent qui ne l'a pas accordée), la supervision repart-elle encore seule ?
    await verifier("S13.4", async () => {
      etape("redémarrage sans l'autorisation « affichage par-dessus les autres applis »");
      await tel.shell(`appops set ${APPLI} SYSTEM_ALERT_WINDOW deny`);
      try {
        await redemarrer();
        const n = await jusqua(() => notificationSupervision(tel), { delai: 120_000, pas: 5_000, quoi: "la notification de supervision après le redémarrage" })
          .catch(async () => { throw new Error(`Sans l'autorisation « affichage par-dessus », la supervision ne repart pas seule après un redémarrage. Journal système : ${await tracesDuDemarrage(tel)}`); });
        return `Sans cette autorisation aussi, « ${n.titre} » revient seule après le redémarrage.`;
      } finally {
        await tel.shell(`appops set ${APPLI} SYSTEM_ALERT_WINDOW allow`, { tolere: true });
        await tel.lancerAppli();
        await dormir(5_000);
        await tel.accueil();
      }
    });

    await verifier("S13.5", async () => {
      etape("redémarrage avec l'accès aux notifications rétabli (profil ado)");
      await tel.shell(`cmd notification allow_listener ${ECOUTEUR}`, { tolere: true });
      await redemarrer();
      const n = await jusqua(() => notificationSupervision(tel), { delai: 120_000, pas: 5_000, quoi: "la notification de supervision après le redémarrage" })
        .catch(async () => { throw new Error(`Même avec l'accès aux notifications, la supervision ne repart pas seule. Journal système : ${await tracesDuDemarrage(tel)}`); });
      journal(`      démarrage (accès aux notifications accordé) — journal système : ${await tracesDuDemarrage(tel)}`);
      return `Avec l'accès aux notifications, « ${n.titre} » revient seule après le redémarrage.`;
    });
  },
};
