import { APPLI } from "../lib/telephone.mjs";
import { jusqua, dormir, normaliser, contient, NonVerifiable } from "../lib/outils.mjs";
import { exiger, ouvrirOnglet, carteAutorisation } from "./commun.mjs";
import { texteAppli as T, motifAppli as M, motifParmi, egal, estTexte, existe } from "../lib/textes.mjs";

const SITE_INTERDIT = "example.org";      // mis en liste noire par le parent pour l'essai
const SITE_TEMOIN = "example.com";        // jamais bloqué : prouve que le reste d'Internet fonctionne
const SITE_JEUX_ARGENT = "pmu.fr";        // présent dans la liste embarquée « jeux d'argent »
const SITE_AUTORISE = "wikipedia.org";    // seul site de la liste blanche
// Android garde en cache les réponses DNS du réseau VPN : pour prouver un blocage APRÈS un
// changement de règle, on interroge un nom jamais demandé auparavant sur ce réseau.
const SITE_NON_LISTE = "example.net";
const TOUJOURS_JOIGNABLES = ["google.com", "www.google.com", "bing.com", "youtube.com", "www.youtube.com"];
const REGLAGES = "com.android.settings";

export default {
  id: "S08",
  titre: "Filtrage du web",
  fonctions: {
    "S08.1": "Le filtre web s'active sur le téléphone et le parent le voit actif",
    "S08.2": "L'enfant voit que le filtrage est actif (notification permanente et onglet « Réglages » de l’appli)",
    "S08.3": "Un site mis en liste noire par le parent ne s'ouvre pas, et le blocage est signalé au parent",
    "S08.4": "Un site d'une catégorie interdite (jeux d'argent) ne s'ouvre pas",
    "S08.5": "google.com, bing.com et youtube.com restent toujours joignables, recherche sécurisée comprise",
    "S08.6": "Mode liste blanche : seuls les sites autorisés par le parent s'ouvrent",
    "S08.7": "Filtre coupé sur le téléphone : l'enfant voit que c'est signalé",
    "S08.8": "Filtre coupé sur le téléphone : le parent le voit",
  },

  async executer({ tel, base, verifier, etat, etape, journal }) {
    const cible = etat.lea;
    const parent = etat.parent;
    // Le verdict vient d'une VRAIE appli (le Jeu fictif : uid d'appli, résolveur d'Android),
    // comme un navigateur ; le `ping` du shell sert de second témoin, et un désaccord entre
    // les deux est noté au journal.
    const resolu = async (domaine) => {
      const appli = await tel.resoudreCommeAppli(domaine);
      const shell = await tel.resoudre(domaine).catch(() => null);
      if (shell && shell.resolu !== appli.resolu) journal(`      ⚠ ${domaine} : appli ${appli.adresse ?? appli.message} ≠ shell ${shell.adresse ?? shell.message}`);
      return appli.resolu;
    };
    // `updated_at` est posé par le serveur : on le compare à l'heure du serveur (jamais à celle du téléphone).
    const statut = async (depuis = "-infinity") => (await base.lignes(
      `select vpn_active, last_active_at, last_revoked_at, updated_at, updated_at > '${depuis}' as recent, to_jsonb(f)->>'bypass_reason' as contournement from public.filter_status f where device_id = '${cible.appareilId}'`))[0];
    const bloqueSignale = (domaine, { categorie, depuis } = {}) => base.lignes(
      `select domain, category from public.domain_events where device_id = '${cible.appareilId}' and action = 'blocked' and domain = '${domaine}'` +
      `${categorie ? ` and category = '${categorie}'` : ""}${depuis ? ` and created_at > '${depuis}'` : ""} limit 1`).then((l) => l[0]);

    // Témoins AVANT d'activer quoi que ce soit : chaque nom utilisé par l'essai doit se résoudre
    // sans filtre, sinon un « bloqué » ne prouverait rien. (Chaque réseau a son propre cache DNS :
    // ces résolutions ne masquent rien une fois le tunnel du filtre ouvert.)
    const avant = {};
    for (const d of [SITE_TEMOIN, SITE_INTERDIT, SITE_JEUX_ARGENT, SITE_AUTORISE, SITE_NON_LISTE, "google.com"]) {
      avant[d] = await tel.resoudreCommeAppli(d).catch((e) => ({ resolu: false, message: e.message }));
    }
    journal(`      résolution sans filtre (par le Jeu fictif) : ${Object.entries(avant).map(([d, r]) => `${d}=${r.resolu ? r.adresse : `ÉCHEC (${r.message})`}`).join(", ")} (résolveur amont de l'appli : ${process.env.DNS_AMONT || "9.9.9.9"})`);
    const internet = avant[SITE_TEMOIN].resolu && avant[SITE_INTERDIT].resolu;
    const temoinPropre = (d) => {
      if (!avant[d]?.resolu) throw new NonVerifiable(`${d} ne se résolvait déjà pas AVANT le filtre (${avant[d]?.message}) : son blocage ne prouverait rien (réseau de l'émulateur).`);
    };

    // La remise en état (finally) couvre aussi S08.1 : un filtre démarré mais mal vu du parent
    // ne doit pas rester actif, ni le consentement VPN donné par le banc.
    try {
      await parent.filtrage(cible, { enabled: true, blocked_categories: ["adult", "gambling"], safe_search: true, youtube_restriction: "moderate", whitelist_only: false, log_allowed: false });
      await parent.regleSite(cible, SITE_INTERDIT, "block");

      const actif = await verifier("S08.1", async () => {
        exiger(internet, `L'émulateur ne résout pas les noms de domaine avant même d'activer le filtre (${avant[SITE_TEMOIN].message}) : essai impossible.`);
        etape("consentement VPN accordé (comme en acceptant la demande de connexion d'Android), puis « Activer le filtrage »");
        await tel.shell(`appops set ${APPLI} ACTIVATE_VPN allow`);
        await tel.lancerAppli();
        // LOT 16 : les autorisations sont dans l'onglet « Réglages » (à corriger en premier).
        await ouvrirOnglet(tel, "nav_settings");
        const bouton = await tel.defilerJusqua(T("permission_filter_action"), { paquet: APPLI });
        await tel.toucherPoint(bouton.x, bouton.y);
        await dormir(1_500);
        // Demande de connexion d'Android (si le consentement n'était pas déjà acquis).
        const [accepter] = await tel.chercher(null, { identifiant: "android:id/button1", paquet: "com.android.vpndialogs" });
        if (accepter) await tel.toucherPoint(accepter.x, accepter.y);
        await jusqua(() => tel.tunnelVpn(), { delai: 20_000, quoi: "l'ouverture du tunnel local du filtre" });
        const s = await jusqua(async () => { const l = await statut(); return l?.vpn_active ? l : null; }, { delai: 45_000, pas: 3_000, quoi: "l'état « filtre actif » dans la base" });
        exiger(!s.contournement, `Le parent voit le filtre actif mais contourné (${s.contournement}).`);
        return `Filtre local démarré sur le téléphone ; le parent voit « actif » (depuis ${String(s.last_active_at).slice(11, 19)} UTC).`;
      });
      if (!actif) throw new Error("Le filtre web n'a pas démarré : les vérifications suivantes n'ont pas de sens.");

      await verifier("S08.2", async () => {
        const n = await jusqua(async () => (await tel.notifications(APPLI)).find((x) => x.numero === 1002), { delai: 10_000, quoi: "la notification du filtre" });
        exiger(egal(n.titre, "filter_notification_title"), `Titre inattendu : « ${n.titre} »`);
        await tel.lancerAppli();
        // LOT 16 : une autorisation accordée est rangée sous « Tout fonctionne » / « déjà activés ».
        await carteAutorisation(tel, "permission_filter_title");
        await tel.capture("filtre-actif", "« Réglages » : le filtrage du web est indiqué comme activé, avec son explication");
        // L'état se lit sur la carte « Filtrage du web » elle-même (pastille sur la même ligne que
        // son titre, relus ensemble) : les autres cartes affichent aussi « Activé ».
        const ecran = (await tel.lireEcran()).filter((e) => e.paquet === APPLI);
        const titre = ecran.find((e) => egal(e.texte, "permission_filter_title"));
        exiger(titre, `La carte « ${T("permission_filter_title")} » n'est plus à l'écran.`);
        const pastille = ecran.find((e) => egal(e.texte, "permission_granted") && Math.abs(e.y - titre.y) < 60);
        exiger(pastille, `La carte « ${T("permission_filter_title")} » n'indique pas que le filtrage est actif (pastille « ${T("permission_granted")} » absente).`);
        exiger(!ecran.some((e) => egal(e.texte, "permission_filter_action")), `Le bouton « ${T("permission_filter_action")} » est encore proposé alors que le filtre tourne.`);
        await tel.accueil();
        return `Notification permanente « ${n.titre} » ; carte « ${T("permission_filter_title")} » marquée « ${pastille.texte} » dans l’onglet « Réglages ».`;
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
        temoinPropre(SITE_JEUX_ARGENT);
        exiger(!(await resolu(SITE_JEUX_ARGENT)), `${SITE_JEUX_ARGENT} (jeux d'argent) se résout malgré la catégorie interdite.`);
        exiger(await resolu(SITE_TEMOIN), `Le site témoin ${SITE_TEMOIN} ne se résout plus.`);
        const e = await jusqua(() => bloqueSignale(SITE_JEUX_ARGENT, { categorie: "gambling" }), { delai: 60_000, pas: 4_000, quoi: "le blocage « jeux d'argent » signalé au parent" });
        return `${SITE_JEUX_ARGENT} ne se résout pas (le témoin ${SITE_TEMOIN} oui) ; le parent voit « ${e.domain} — bloqué (catégorie ${e.category}) ».`;
      });

      await verifier("S08.5", async () => {
        const resultats = [];
        for (const d of TOUJOURS_JOIGNABLES) resultats.push([d, await tel.resoudreCommeAppli(d)]);
        const injoignables = resultats.filter(([, r]) => !r.resolu).map(([d]) => d);
        if (injoignables.length) {
          // Diagnostic pour la prochaine fois (le verdict ne change pas) : réponse exacte du
          // résolveur, second essai, état du DNS privé et du VPN, journal Android filtré.
          await diagnosticDns(tel, journal, resultats.filter(([, r]) => !r.resolu));
          const temoin = await resolu(SITE_TEMOIN).catch(() => null);
          throw new Error(`Avec le filtre actif (recherche sécurisée par défaut), ne se résolvent plus : ${injoignables.join(", ")}. Le témoin ${SITE_TEMOIN} ${temoin === null ? "est illisible" : temoin ? "reste joignable" : "ne répond plus non plus"}. Déjà vu 7 fois sur Android 15 en décembre 2026, sur le seul premier nom (docs/16, § 4) : le Jeu fictif est depuis dispensé de la coupure du réseau en arrière-plan. Si l'échec revient, cette piste ne suffit pas : lire plus haut la raison et la durée données par Android, puis journaux/s08-5-dns.txt et journaux/s28-*.txt.`);
        }
        return `Tous joignables avec le filtre actif : ${resultats.map(([d, r]) => `${d} → ${r.adresse}`).join(", ")}.`;
      });

      await verifier("S08.6", async () => {
        temoinPropre(SITE_NON_LISTE);
        temoinPropre(SITE_AUTORISE);
        await parent.regleSite(cible, SITE_AUTORISE, "allow");
        const t0 = await base.maintenant();
        await parent.filtrage(cible, { whitelist_only: true });
        try {
          // Le filtre relit sa politique environ toutes les 2 minutes. Plutôt qu'une attente fixe,
          // une sonde : un nom toujours nouveau (donc jamais en cache), jusqu'à ce que le parent
          // le voie bloqué — la liste blanche est alors appliquée.
          await jusqua(async () => {
            await tel.resoudreCommeAppli(`sonde-${Date.now().toString(36)}.${SITE_NON_LISTE}`);
            return (await base.lignes(`select 1 as ok from public.domain_events where device_id = '${cible.appareilId}' and action = 'blocked' and domain like 'sonde-%.${SITE_NON_LISTE}' and created_at > '${t0}' limit 1`))[0];
          }, { delai: 240_000, pas: 15_000, quoi: "l'application de la liste blanche (nom-sonde bloqué)" });
          exiger(!(await resolu(SITE_NON_LISTE)), `En liste blanche, ${SITE_NON_LISTE} (non listé) se résout encore.`);
          exiger(await resolu(SITE_AUTORISE), `${SITE_AUTORISE}, seul site autorisé, ne se résout pas.`);
          return `En liste blanche : ${SITE_AUTORISE} (autorisé) se résout, ${SITE_NON_LISTE} (non listé) ne se résout pas.`;
        } finally {
          await parent.filtrage(cible, { whitelist_only: false });
        }
      });

      let coupure = null;
      await verifier("S08.7", async () => {
        etape("l'enfant coupe le filtre dans Réglages → VPN");
        coupure = await base.maintenant();
        await tel.shell("am start -a android.settings.VPN_SETTINGS");
        await tel.attendreTexte(T("app_name"), { paquet: REGLAGES, delai: 15_000 });
        // La liste des VPN se rafraîchit chaque seconde : l'écran est relu à chaque tour (jamais de
        // coordonnées périmées). Toucher l'appli connectée ouvre « Déconnecter ce VPN ? » (bouton
        // principal : « Déconnecter ») ; à défaut, roue dentée → « Supprimer le VPN » → confirmer.
        const COUPER = ["disconnect", "déconnecter", "forget vpn", "supprimer le vpn", "forget", "supprimer"];
        await dormir(1_500);
        for (let tour = 0; tour < 6 && (await tel.tunnelVpn()); tour++) {
          const ecran = await tel.lireEcran();
          journal(`      réglages VPN (tour ${tour}) : ${tel.resumeEcran()}`);
          const bouton = ecran.find((e) => e.paquet === REGLAGES && e.identifiant.endsWith("android:id/button1")) ??
            ecran.find((e) => e.paquet === REGLAGES && e.cliquable && COUPER.includes(normaliser(e.texte).toLowerCase()));
          const ligne = ecran.find((e) => e.paquet === REGLAGES && contient(e.texte, T("app_name")));
          const roue = ecran.find((e) => e.paquet === REGLAGES &&
            (e.identifiant.endsWith("settings_button") || /^(settings|paramètres|réglages)$/i.test(e.description)));
          const cible = bouton ?? (tour < 3 ? ligne : roue) ?? ligne;
          if (!cible) break;
          await tel.toucherPoint(cible.x, cible.y);
          await dormir(1_500);
        }
        await jusqua(async () => !(await tel.tunnelVpn()), { delai: 20_000, quoi: "la coupure du filtre depuis les réglages VPN d'Android" });
        await tel.accueil();
        const n = await jusqua(async () => (await tel.notifications(APPLI)).find((x) => x.numero === 2003), { delai: 15_000, quoi: "la notification « Filtrage du web désactivé »" });
        await tel.ouvrirVolet();
        await tel.capture("filtre-coupe", "Filtre coupé : l'enfant est informé que ses parents sont prévenus");
        await tel.fermerVolet();
        // Le temps qu'Android rende à chaque appli son réseau d'origine (quelques secondes).
        const internet = await jusqua(() => resolu(SITE_TEMOIN), { delai: 30_000, pas: 3_000, quoi: "Internet après la coupure du filtre" }).catch(() => false);
        exiger(internet, "Après la coupure du filtre, Internet ne fonctionne plus sur le téléphone (30 s plus tard, une appli ne résout toujours aucun nom).");
        return `Tunnel du filtre fermé depuis les réglages d'Android ; l'enfant lit « ${n.titre} — ${n.texte} », et Internet fonctionne toujours.`;
      });

      await verifier("S08.8", async () => {
        if (!coupure || await tel.tunnelVpn()) throw new NonVerifiable("Le filtre n'a pas pu être coupé sur le téléphone (S08.7) : rien à vérifier côté parent.");
        const s = await jusqua(async () => {
          const l = await statut(coupure);
          return l && !l.vpn_active && l.recent ? l : null;
        }, { delai: 60_000, pas: 4_000, quoi: "l'état « filtre coupé » dans la base (le parent n'est pas prévenu)" });
        return `Le parent voit le filtre coupé (vpn_active=false, mis à jour à ${String(s.updated_at).slice(11, 19)} UTC).`;
      });
    } finally {
      // Remise en état : plus de filtre, plus de consentement VPN donné par le banc.
      await parent.filtrage(cible, { enabled: false, whitelist_only: false }).catch((e) => journal(`      ⚠ remise en état du filtrage : ${e.message}`));
      await tel.shell(`appops set ${APPLI} ACTIVATE_VPN default`, { tolere: true });
      if (await tel.tunnelVpn().catch(() => false)) {
        journal("      tunnel du filtre encore ouvert après S08 : l'appli est relancée pour le fermer");
        await tel.relancerAppli().catch((e) => journal(`      ⚠ ${e.message}`));
      }
    }
    await tel.accueil();
  },
};

/** Diagnostic d'un nom non résolu alors qu'il devrait l'être (S08.5) : écrit dans journaux/. */
async function diagnosticDns(tel, journal, echecs) {
  const lignes = [];
  for (const [d, r] of echecs) {
    lignes.push(`${d} : ${r.message}`);
    await dormir(2_000);
    const encore = await tel.resoudreCommeAppli(d).catch((e) => ({ resolu: false, message: e.message }));
    lignes.push(`${d} (second essai, 2 s après) : ${encore.resolu ? `RÉSOLU ${encore.adresse}` : encore.message}`);
  }
  const sh = (c) => tel.shell(c, { tolere: true }).catch((e) => `(échec : ${e.message})`);
  const blocs = {
    "DNS privé (mode, nom)": await sh("settings get global private_dns_mode; settings get global private_dns_specifier"),
    "propriétés DNS": await sh("getprop | grep -iE 'dns|net\\.' | head -20"),
    "connectivité (VPN, DNS)": await sh("dumpsys connectivity | grep -iE 'VPN|DnsAddresses|PrivateDns|dns' | head -40"),
    "journal Android (filtre, DNS)": await sh("logcat -d -t 600 | grep -iE 'LocalDns|Vpn|dns|controleparental' | tail -80"),
  };
  const texte = [...lignes, "", ...Object.entries(blocs).map(([t, v]) => `== ${t}\n${String(v).trim()}`)].join("\n");
  try {
    const { writeFileSync, mkdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    if (tel.dossier) {
      mkdirSync(join(tel.dossier, "journaux"), { recursive: true });
      writeFileSync(join(tel.dossier, "journaux", "s08-5-dns.txt"), texte);
    }
  } catch { /* le résumé ci-dessous suffit */ }
  for (const l of lignes) journal(`      diagnostic DNS : ${l}`);
  // LOT 23 : journal technique du filtre (issues amont serveur par serveur, cibles de réécriture
  // introuvables — jamais un nom demandé par l'enfant) recopié dans le journal du job.
  const filtre = String(await sh("logcat -d -v time -s FiltreDns:W | tail -25")).trim();
  const lignesFiltre = filtre.split("\n").filter((l) => l && !l.startsWith("-----"));
  if (!lignesFiltre.length) journal("      journal du filtre : aucune ligne W/E (aucun échec amont, aucune cible introuvable, aucun refus pour saturation)");
  for (const l of lignesFiltre) journal(`      journal du filtre : ${l.slice(0, 300)}`);
  // Côté Android (résolveur du système, réseau refusé à une appli…) : recopié dans le journal du job,
  // l'artefact n'étant pas toujours lisible.
  const systeme = String(await sh("logcat -d -v time | grep -iE 'DnsResolver|resolv|netd|NetworkPolicy|firewall' | tail -15")).trim();
  for (const l of systeme.split("\n").filter(Boolean)) journal(`      journal Android (DNS) : ${l.slice(0, 300)}`);
  journal(`      diagnostic DNS privé : ${String(blocs["DNS privé (mode, nom)"]).replace(/\s+/g, " ").trim()}`);
}
