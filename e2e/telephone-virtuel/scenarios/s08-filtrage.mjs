import { APPLI } from "../lib/telephone.mjs";
import { jusqua, dormir, normaliser } from "../lib/outils.mjs";
import { exiger } from "./commun.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, egal, estTexte, existe } from "../lib/textes.mjs";

const SITE_INTERDIT = "example.org";      // mis en liste noire par le parent pour l'essai
const SITE_TEMOIN = "example.com";        // jamais bloqué : prouve que le reste d'Internet fonctionne
const SITE_JEUX_ARGENT = "pmu.fr";        // présent dans la liste embarquée « jeux d'argent »
const SITE_AUTORISE = "wikipedia.org";    // seul site de la liste blanche
// Android garde en cache les réponses DNS du réseau VPN : pour prouver un blocage APRÈS un
// changement de règle, on interroge un nom jamais demandé auparavant sur ce réseau.
const SITE_NON_LISTE = "example.net";
const TOUJOURS_JOIGNABLES = ["google.com", "www.google.com", "bing.com", "youtube.com", "www.youtube.com"];

export default {
  id: "S08",
  titre: "Filtrage du web",
  fonctions: {
    "S08.1": "Le filtre web s'active sur le téléphone et le parent le voit actif",
    "S08.2": "L'enfant voit que le filtrage est actif (notification permanente et écran « Mes données »)",
    "S08.3": "Un site mis en liste noire par le parent ne s'ouvre pas, et le blocage est signalé au parent",
    "S08.4": "Un site d'une catégorie interdite (jeux d'argent) ne s'ouvre pas",
    "S08.5": "google.com, bing.com et youtube.com restent toujours joignables, recherche sécurisée comprise",
    "S08.6": "Mode liste blanche : seuls les sites autorisés par le parent s'ouvrent",
    "S08.7": "Filtre coupé sur le téléphone : l'enfant voit que c'est signalé, et le parent est prévenu",
  },

  async executer({ tel, base, verifier, etat, etape, journal }) {
    const cible = etat.lea;
    const parent = etat.parent;
    const resolu = async (domaine) => (await tel.resoudre(domaine)).resolu;
    const statut = async () => (await base.lignes(`select vpn_active, last_active_at, last_revoked_at from public.filter_status where device_id = '${cible.appareilId}'`))[0];

    // Témoin AVANT d'activer quoi que ce soit : Internet doit répondre depuis l'émulateur.
    const avant = {};
    for (const d of [SITE_TEMOIN, SITE_INTERDIT, "google.com"]) avant[d] = await tel.resoudre(d);
    journal(`      résolution sans filtre : ${Object.entries(avant).map(([d, r]) => `${d}=${r.resolu ? r.adresse : "ÉCHEC"}`).join(", ")} (résolveur amont de l'appli : ${process.env.DNS_AMONT || "9.9.9.9"})`);
    const internet = avant[SITE_TEMOIN].resolu && avant[SITE_INTERDIT].resolu;

    await parent.filtrage(cible, { enabled: true, blocked_categories: ["adult", "gambling"], safe_search: true, youtube_restriction: "moderate", whitelist_only: false, log_allowed: false });
    await parent.regleSite(cible, SITE_INTERDIT, "block");

    const actif = await verifier("S08.1", async () => {
      exiger(internet, `L'émulateur ne résout pas les noms de domaine avant même d'activer le filtre (${avant[SITE_TEMOIN].message}) : essai impossible.`);
      etape("consentement VPN accordé (comme en acceptant la demande de connexion d'Android), puis « Activer le filtrage »");
      await tel.shell(`appops set ${APPLI} ACTIVATE_VPN allow`);
      await tel.lancerAppli();
      const bouton = await tel.defilerJusqua(T("permission_filter_action"), { paquet: APPLI });
      await tel.toucherPoint(bouton.x, bouton.y);
      await dormir(1_500);
      const [accepter] = await tel.chercher(null, { identifiant: "android:id/button1" });
      if (accepter) await tel.toucherPoint(accepter.x, accepter.y);
      await jusqua(() => tel.tunnelVpn(), { delai: 20_000, quoi: "l'ouverture du tunnel local du filtre" });
      const s = await jusqua(async () => { const l = await statut(); return l?.vpn_active ? l : null; }, { delai: 45_000, pas: 3_000, quoi: "l'état « filtre actif » dans la base" });
      return `Filtre local démarré sur le téléphone ; le parent voit « actif » (depuis ${String(s.last_active_at).slice(11, 19)} UTC).`;
    });
    if (!actif) throw new Error("Le filtre web n'a pas démarré : les vérifications suivantes n'ont pas de sens.");

    await verifier("S08.2", async () => {
      const n = await jusqua(async () => (await tel.notifications(APPLI)).find((x) => x.numero === 1002), { delai: 10_000, quoi: "la notification du filtre" });
      exiger(egal(n.titre, "filter_notification_title"), `Titre inattendu : « ${n.titre} »`);
      await tel.lancerAppli();
      await tel.defilerJusqua(T("permission_filter_title"), { paquet: APPLI });
      await tel.capture("filtre-actif", "« Mes données » : le filtrage du web est indiqué comme activé, avec son explication");
      exiger((await tel.lireEcran()).some((e) => e.paquet === APPLI && egal(e.texte, "permission_enabled")), "L'écran « Mes données » n'indique pas que le filtrage est activé.");
      await tel.accueil();
      return `Notification permanente « ${n.titre} » et mention « Activé » dans « Mes données ».`;
    });

    await verifier("S08.3", async () => {
      await jusqua(async () => !(await resolu(SITE_INTERDIT)), { delai: 40_000, pas: 4_000, quoi: `le blocage de ${SITE_INTERDIT}` });
      exiger(await resolu(SITE_TEMOIN), `Le site témoin ${SITE_TEMOIN} ne se résout plus : le filtre bloque tout (résolveur amont injoignable ?).`);
      const evenement = await jusqua(async () => (await base.lignes(
        `select domain, action from public.domain_events where device_id = '${cible.appareilId}' and domain = '${SITE_INTERDIT}' and action = 'blocked' limit 1`))[0],
        { delai: 60_000, pas: 4_000, quoi: "le blocage signalé au parent" });
      const journalises = await base.compter("public.domain_events", `device_id = '${cible.appareilId}' and domain = '${SITE_TEMOIN}'`);
      exiger(journalises === 0, "Un site AUTORISÉ a été noté alors que le parent n'a pas activé ce réglage.");
      return `${SITE_INTERDIT} ne se résout plus (le témoin ${SITE_TEMOIN} oui) ; le parent voit « ${evenement.domain} — bloqué ». Les sites autorisés ne sont pas notés.`;
    });

    await verifier("S08.4", async () => {
      exiger(!(await resolu(SITE_JEUX_ARGENT)), `${SITE_JEUX_ARGENT} (jeux d'argent) se résout malgré la catégorie interdite.`);
      exiger(await resolu(SITE_TEMOIN), `Le site témoin ${SITE_TEMOIN} ne se résout plus.`);
      return `${SITE_JEUX_ARGENT} ne se résout pas ; le témoin ${SITE_TEMOIN} reste joignable.`;
    });

    await verifier("S08.5", async () => {
      const resultats = [];
      for (const d of TOUJOURS_JOIGNABLES) resultats.push([d, await tel.resoudre(d)]);
      const injoignables = resultats.filter(([, r]) => !r.resolu).map(([d]) => d);
      exiger(injoignables.length === 0, `Avec le filtre actif (recherche sécurisée par défaut), ne se résolvent plus : ${injoignables.join(", ")}. Le témoin ${SITE_TEMOIN} ${(await resolu(SITE_TEMOIN)) ? "reste joignable" : "ne répond plus non plus"}.`);
      return `Tous joignables avec le filtre actif : ${resultats.map(([d, r]) => `${d} → ${r.adresse}`).join(", ")}.`;
    });

    await verifier("S08.6", async () => {
      await parent.regleSite(cible, SITE_AUTORISE, "allow");
      await parent.filtrage(cible, { whitelist_only: true });
      try {
        // Le filtre relit ses réglages toutes les 2 minutes environ.
        // Le filtre relit sa politique environ toutes les 2 minutes : on attend ce délai sans
        // rien demander, puis on interroge des noms encore jamais résolus.
        await dormir(150_000);
        exiger(!(await resolu(SITE_NON_LISTE)), `En liste blanche, ${SITE_NON_LISTE} (non listé) se résout encore.`);
        exiger(await resolu(SITE_AUTORISE), `${SITE_AUTORISE}, seul site autorisé, ne se résout pas.`);
        return `En liste blanche : ${SITE_AUTORISE} (autorisé) se résout, ${SITE_NON_LISTE} (non listé) ne se résout pas.`;
      } finally {
        await parent.filtrage(cible, { whitelist_only: false });
      }
    });

    await verifier("S08.7", async () => {
      etape("l'enfant coupe le filtre dans Réglages → VPN");
      const t0 = await base.maintenant();
      await tel.shell("am start -a android.settings.VPN_SETTINGS");
      const REGLAGES = "com.android.settings";
      const COUPER = ["disconnect", "déconnecter", "forget vpn", "oublier le vpn", "forget", "oublier", "ok"];
      const ligne = await tel.attendreTexte(T("app_name"), { paquet: REGLAGES, delai: 15_000 });
      await tel.toucherPoint(ligne.x, ligne.y);
      let roue = false;
      for (let tour = 0; tour < 5 && (await tel.tunnelVpn()); tour++) {
        await dormir(1_500);
        const ecran = await tel.lireEcran();
        const bouton = ecran.find((e) => e.paquet === REGLAGES && e.cliquable && COUPER.includes(normaliser(e.texte).toLowerCase()));
        if (bouton) { await tel.toucherPoint(bouton.x, bouton.y); continue; }
        // Pas de boîte de dialogue : roue dentée de la ligne (« Settings » / « Paramètres »), page de gestion du VPN.
        const engrenage = !roue && ecran.find((e) => e.paquet === REGLAGES && /^(settings|paramètres|réglages)$/i.test(e.description) && Math.abs(e.y - ligne.y) < 120);
        if (engrenage) { roue = true; await tel.toucherPoint(engrenage.x, engrenage.y); continue; }
        journal(`      réglages VPN : ${tel.resumeEcran()}`);
        break;
      }
      await jusqua(async () => !(await tel.tunnelVpn()), { delai: 15_000, quoi: "la coupure du filtre depuis les réglages VPN d'Android" });
      await tel.accueil();
      const n = await jusqua(async () => (await tel.notifications(APPLI)).find((x) => x.numero === 2003), { delai: 15_000, quoi: "la notification « Filtrage du web désactivé »" });
      await tel.ouvrirVolet();
      await tel.capture("filtre-coupe", "Filtre coupé : l'enfant est informé que ses parents sont prévenus");
      await tel.fermerVolet();
      const s = await jusqua(async () => { const l = await statut(); return l && (!l.vpn_active || (l.last_revoked_at && l.last_revoked_at > t0)) ? l : null; },
        { delai: 60_000, pas: 4_000, quoi: "l'état « filtre coupé » dans la base (le parent n'est pas prévenu)" });
      exiger(await resolu(SITE_TEMOIN), "Après la coupure du filtre, Internet ne fonctionne plus sur le téléphone.");
      return `Notification « ${n.titre} — ${n.texte} » ; le parent voit le filtre coupé (vpn_active=${s.vpn_active}).`;
    });
    await tel.accueil();
  },
};
