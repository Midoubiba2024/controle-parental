// LOT 23 — Fiabilité du filtre DNS (incident du 10/12/2026 : tunnel établi, plus aucune
// résolution DNS pour tout le téléphone jusqu'au redémarrage). Joué juste après S08.
//
// Les pannes sont provoquées par les crochets d'essai de la variante « e2e » (jamais dans
// l'APK livré : garde-fous-apk.mjs) : amont rendu muet (192.0.2.1, adresse réservée qui ne
// répond jamais), erreurs de lecture du tunnel, boucle de lecture figée.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { APPLI } from "../lib/telephone.mjs";
import { jusqua, dormir, lancer, NonVerifiable, resteAbsent } from "../lib/outils.mjs";
import { boutonsDUrgence, ouvrirComposeur } from "./s20-sos-onglets.mjs";
import { exiger, ouvrirOnglet, deconnecterVpn, notificationSupervision } from "./commun.mjs";
import { texteAppli as T, egal } from "../lib/textes.mjs";

const RECEPTEUR = `${APPLI}/fr.controleparental.child.e2e.RecepteurEssaiFiltre`;
const SITE_INTERDIT = "example.org";   // liste noire du parent
const SITE_TEMOIN = "example.com";     // jamais bloqué
const ID_ALERTE_FILTRE = 2003;         // NotificationIds.FILTER_ALERT
const ID_ETAT_FILTRE = 1002;           // NotificationIds.FILTER_STATUS
// Noms réels jamais demandés auparavant à travers le filtre (Android garde un cache DNS par
// réseau, et le filtre ses réponses) : chacun ne sert qu'une fois.
const NOMS_NEUFS = [
  "iana.org", "www.iana.org", "ietf.org", "www.ietf.org", "www.rfc-editor.org", "rfc-editor.org",
  "www.w3.org", "w3.org", "www.icann.org", "icann.org", "www.example.net", "www.example.edu",
];

// Un nom neuf à chaque sonde évite les caches. Seule la règle reconnue par le
// VPN prouve le blocage, jamais l'échec de résolution d'un nom fictif.
export async function mesurerRetour({ tel, parent, cible, ordre, journal, verifierInternet, verifierUrgence }) {
  // Une règle qui serait restée après une interruption ne peut pas suffire.
  const domaine = `retour-s28-${Date.now()}.example.com`;
  const etat = () => ordre("mesure-retour");
  const erreurs = [];
  let mesure = "";
  let ajout = false;
  const controler = async (action) => {
    try { await action(); } catch (e) { erreurs.push(e.message); }
  };
  await controler(async () => {
    exiger(await tel.tunnelVpn() && /^OK phase=RUNNING enService=true/.test(await ordre("etat")),
      "Filtre inactif avant la coupure.");
    exiger(await ordre("suivre-retour", `--es nom ${domaine}`) === "OK", "Chronomètre indisponible.");
    await jusqua(async () => await etat() === "CONNECTE", { quoi: "le réseau d'origine avant la coupure" });
    try {
      await tel.shell("svc wifi disable && svc data disable");
      await jusqua(async () => await etat() === "COUPE", { pas: 250, quoi: "la perte de tous les réseaux hors VPN" });
      await parent.regleSite(cible, domaine, "block");
      ajout = true;
      exiger(await etat() === "COUPE", "Le réseau est revenu avant la fin du changement de règle.");
    } finally {
      // Même si l'un des deux ordres échoue, essayer aussi l'autre.
      try { await tel.shell("svc wifi enable"); } finally { await tel.shell("svc data enable"); }
    }

    let lecture = await jusqua(async () => {
      const retour = await etat();
      return /^RETOUR \d+$/.test(retour) && retour;
    }, { delai: 30_000, pas: 150, quoi: "le retour d'un réseau hors VPN" });
    let numero = 0;
    // Une résolution lancée trop tôt peut attendre l'amont. Continuer à
    // sonder sans attendre son expiration, avec trois requêtes au maximum.
    let enCours = 0;
    const fin = Date.now() + 20_000;
    while (/^RETOUR \d+$/.test(lecture) && Number(lecture.slice(7)) <= 15_000) {
      exiger(Date.now() < fin, `Chronomètre sans progression : ${lecture}.`);
      if (enCours < 3) {
        enCours++;
        void tel.resoudreCommeAppli(`sonde-${++numero}.${domaine}`)
          .catch((e) => journal(`      Sonde DNS sans réponse : ${e.message}`))
          .finally(() => { enCours--; });
      }
      await dormir(200);
      lecture = await etat();
    }
    const resultat = /^(BLOQUE|RETOUR) (\d+)$/.exec(lecture);
    exiger(resultat, `Chronomètre illisible : ${lecture}`);
    const ms = Number(resultat[2]);
    const bloque = resultat[1] === "BLOQUE";
    mesure = bloque ? `Premier blocage après ${ms} ms${ms > 5_000 ? " (objectif de 5 s dépassé)" : ""}.`
      : `Aucun blocage après ${ms} ms.`;
    journal(`      ${mesure}`);
    exiger(bloque && ms <= 15_000, "Limite de 15 s dépassée.");
    exiger(await tel.tunnelVpn(), "Le tunnel a disparu après le retour du réseau.");
  });
  // Exécuter les deux vérifications même si la mesure ou le nettoyage échoue.
  if (ajout) await controler(() => parent.supprimer("filter_rules", `child_id=eq.${cible.enfantId}&domain=eq.${domaine}`));
  await controler(verifierInternet);
  await controler(verifierUrgence);
  exiger(!erreurs.length, [mesure, ...erreurs].filter(Boolean).join(" "));
  return `${mesure} Internet fonctionne. Composeur ouvert sur le 112 puis refermé sans appel.`;
}

// Ne pas envoyer de commande à l’appli ni ouvrir son écran : Android doit la relancer seul.
export async function redemarrerSansOuvrir(tel, revoque) {
  await tel.accueil();
  const avant = await tel.pidAppli();
  exiger(/^[1-9]\d*$/.test(avant), "Processus enfant absent ou ambigu.");
  const debut = Date.now();
  await tel.shell(`su 0 kill -9 ${avant}`);
  await jusqua(async () => {
    const pid = await tel.pidAppli();
    return pid && pid !== avant && await notificationSupervision(tel) && (revoque || await tel.tunnelVpn());
  }, { delai: revoque ? 90_000 : 30_000, pas: 500, quoi: revoque ? "le retour de la supervision seule" : "le retour du filtre et de la supervision" });
  const ms = Date.now() - debut;
  if (!revoque) exiger(ms < 30_000, `Retour après ${ms} ms, limite de 30 s dépassée.`);
  if (revoque) exiger(!(await tel.tunnelVpn()), "Le filtre révoqué est revenu au démarrage.");
  exiger(await tel.premierPlan() !== APPLI, "L’application s’est ouverte pendant la reprise.");
  return ms;
}

export default {
  id: "S28",
  titre: "Fiabilité du filtre DNS (LOT 23)",
  fonctions: {
    "S28.1": "Notre appli est hors du tunnel : elle résout encore les noms quand l'amont du filtre est muet (synchro, rapports et SOS ne dépendent pas du filtre)",
    "S28.2": "Amont muet alors qu'Internet marche : le filtrage est SUSPENDU visiblement (notification à l'enfant, « suspendu » chez le parent), Internet continue de marcher",
    "S28.3": "L'amont revient : le filtrage repart tout seul, sans geste ni redémarrage",
    "S28.4": "Erreurs de lecture du tunnel : la boucle continue, le filtre sert toujours, sans redémarrage",
    "S28.5": "Boucle de lecture figée : la veille la relance toute seule, sur le même tunnel, sans redémarrage",
    "S28.7": "Coupure DNS de moins de 90 secondes : historique seul, aucune alerte",
    "S28.8": "Coupure DNS prolongée : une seule alerte avec le motif et la durée",
    "S28.9": "Reprise automatique : même alerte rétablie, sans nouveau son",
    "S28.10": "Processus arrêté : retour automatique du filtre en moins de 30 s, blocage vérifié et aucune alerte",
    "S28.11": "Après révocation, le filtre ne repart pas au redémarrage du processus ni à la veille suivante",
    "S28.6": "Règle ajoutée hors ligne : délai entre le retour du réseau et le premier blocage, Internet et bouton 112 utilisables",
  },

  async executer({ tel, base, verifier, etat, etape, journal }) {
    const cible = etat.lea;
    const parent = etat.parent;
    const noms = [...NOMS_NEUFS];
    const neuf = () => {
      const n = noms.shift();
      if (!n) throw new Error("Plus de nom neuf disponible pour l'essai.");
      return n;
    };

    /** Ordre aux crochets d'essai ; renvoie la réponse (« OK … », « RESOLU … », « ECHEC … »). */
    const ordre = async (o, extras = "") => {
      const { sortie, erreur } = await lancer("adb", ["shell", `am broadcast -f 0x20 -n ${RECEPTEUR} --es ordre ${o} ${extras}`], { tolere: true, delai: 45_000 });
      const m = /Broadcast completed: result=(-?\d+)(?:, data="([^"]*)")?/.exec(sortie);
      const data = m?.[2] ?? `(illisible : ${(sortie + erreur).trim().slice(-200)})`;
      journal(`      ordre d'essai « ${o}${extras ? ` ${extras}` : ""} » → ${data}`);
      return data;
    };
    const etatFiltre = async () => (await ordre("etat"));
    const resolu = async (domaine) => (await tel.resoudreCommeAppli(domaine)).resolu;
    const statut = async (depuis = "-infinity") => (await base.lignes(
      `select vpn_active, updated_at, updated_at > '${depuis}' as recent, to_jsonb(f)->>'bypass_reason' as raison from public.filter_status f where device_id = '${cible.appareilId}'`))[0];
    // La perte d’un réseau secondaire remet les échecs à zéro. Un nom neuf toutes les
    // 9 à 10 s entretient le trafic sans que l’attente du DNS retarde les contrôles.
    const attendreSuspension = (lire, options) => {
      let prochaineSonde = 0;
      return jusqua(async () => {
        const suspension = await lire();
        const maintenant = Date.now();
        if (!suspension && maintenant >= prochaineSonde) {
          prochaineSonde = maintenant + 9_000;
          void tel.resoudreCommeAppli(`essai-${maintenant}.example.com`)
            .catch((e) => journal(`      Sonde DNS sans réponse : ${e.message}`));
        }
        return suspension;
      }, options);
    };
    const journalFiltre = async () => tel.shell("logcat -d -v time -s FiltreDns:* FiltreDnsEssai:*", { tolere: true, delai: 30_000 });
    const compter = (texte, motif) => (texte.match(motif) ?? []).length;
    const sauverJournal = async (nom) => {
      const texte = await journalFiltre();
      try { if (tel.dossier) writeFileSync(join(tel.dossier, "journaux", `s28-${nom}.txt`), texte); } catch { /* journal du rapport suffisant */ }
      return texte;
    };
    const reseau = async () => (await tel.shell("dumpsys connectivity | grep -E 'NetworkAgentInfo' | head -5", { tolere: true })).replace(/\s+/g, " ").slice(0, 600);

    // Un échec recopie le journal technique du filtre (aucun nom demandé par l'enfant) dans
    // le journal du job : la cause se lit sans télécharger d'artefact.
    const verifierS28 = async (id, corps) => {
      const ok = await verifier(id, corps);
      if (!ok) {
        const lignes = String(await journalFiltre().catch(() => "")).split("\n").filter((l) => / [WE]\/FiltreDns|relance|reconstruction|SUSPENDU/.test(l)).slice(-25);
        for (const l of lignes) journal(`      journal du filtre (${id}) : ${l.slice(0, 300)}`);
        journal(`      filtre (${id}) : ${await etatFiltre().catch((e) => e.message)}`);
      }
      return ok;
    };
    try {
      await verifierS28("S28.1", async () => {
        etape("filtrage réactivé pour l'essai (liste noire : example.org)");
        await parent.filtrage(cible, { enabled: true, blocked_categories: ["adult", "gambling"], safe_search: true, youtube_restriction: "moderate", whitelist_only: false, log_allowed: false });
        await parent.regleSite(cible, SITE_INTERDIT, "block");
        await ordre("remise-a-zero");
        await tel.shell(`appops set ${APPLI} ACTIVATE_VPN allow`);
        await tel.lancerAppli();
        await ouvrirOnglet(tel, "nav_settings");
        const bouton = await tel.defilerJusqua(T("permission_filter_action"), { paquet: APPLI });
        await tel.toucherPoint(bouton.x, bouton.y);
        await dormir(1_500);
        const [accepter] = await tel.chercher(null, { identifiant: "android:id/button1", paquet: "com.android.vpndialogs" });
        if (accepter) await tel.toucherPoint(accepter.x, accepter.y);
        await jusqua(() => tel.tunnelVpn(), { delai: 20_000, quoi: "l'ouverture du tunnel local du filtre" });
        await jusqua(async () => (await statut())?.vpn_active, { delai: 45_000, pas: 3_000, quoi: "l'état « filtre actif » dans la base" });
        await tel.accueil();
        // Le service repart sur la DERNIÈRE politique en cache (ici celle de S08.6, en liste
        // blanche, coupée 15 s plus tard en S08.7 : jamais resynchronisée) jusqu'à sa première
        // synchro. « example.org ne se résout pas » est vrai dans les deux cas : seul le témoin
        // qui se résout prouve que la politique COURANTE est appliquée (attente bornée, mesurée).
        const t0 = Date.now();
        await jusqua(() => resolu(SITE_TEMOIN), { delai: 30_000, pas: 2_000, quoi: `la résolution du témoin ${SITE_TEMOIN} (politique courante appliquée)` });
        journal(`      témoin ${SITE_TEMOIN} résolu ${Date.now() - t0} ms après la mise en service du filtre`);
        exiger(!(await resolu(SITE_INTERDIT)), `${SITE_INTERDIT} se résout avec le filtre actif : la liste noire n'est pas appliquée.`);
        journal(`      filtre : ${await etatFiltre()} ; réseaux : ${await reseau()}`);

        etape("l'amont du filtre devient muet (crochet d'essai)");
        await ordre("amont-muet");
        const parFiltre = neuf();
        const viaFiltre = await tel.resoudreCommeAppli(parFiltre);
        exiger(!viaFiltre.resolu, `Le Jeu fictif résout encore ${parFiltre} (${viaFiltre.adresse}) alors que l'amont est muet : l'essai ne prouverait rien.`);
        const parAppli = neuf();
        const viaAppli = await ordre("resoudre", `--es nom ${parAppli}`);
        exiger(/^RESOLU /.test(viaAppli), `Notre appli ne résout plus ${parAppli} quand l'amont du filtre est muet (${viaAppli}) : elle passe encore par son propre filtre.`);
        return `Amont du filtre muet : une appli ordinaire ne résout plus ${parFiltre} (${viaFiltre.message}), mais notre appli résout ${parAppli} (${viaAppli.slice(7)}) : elle est hors du tunnel.`;
      });

      let t0 = null;
      await verifierS28("S28.2", async () => {
        exiger(/^OK amont muet/.test(await ordre("amont-muet")), "Les crochets d'essai ne répondent pas.");
        t0 ??= await base.maintenant();
        const s = await attendreSuspension(async () => {
          const l = await statut(t0);
          return l && !l.vpn_active && l.raison === "upstream_unreachable" && l.recent ? l : null;
        }, { delai: 180_000, pas: 5_000, quoi: "l'état « suspendu (amont injoignable) » remonté au parent" });
        exiger(!(await tel.tunnelVpn()), "Le parent voit « suspendu » mais le tunnel est toujours établi sur le téléphone.");
        const n = await jusqua(async () => (await tel.notifications(APPLI)).find((x) => x.numero === ID_ALERTE_FILTRE), { delai: 15_000, quoi: "l'alerte « filtrage suspendu » de l'enfant" });
        exiger(egal(n.titre, "filter_suspended_upstream_title"), `Alerte inattendue : « ${n.titre} »`);
        const permanente = (await tel.notifications(APPLI)).find((x) => x.numero === ID_ETAT_FILTRE);
        exiger(!permanente || egal(permanente.titre, "filter_suspended_upstream_title"),
          `La notification permanente du filtre dit encore « ${permanente?.titre} » pendant la suspension.`);
        await tel.ouvrirVolet();
        await tel.capture("filtre-suspendu-amont", "Amont muet : l'enfant lit que le filtrage est suspendu un moment, qu'aucun site n'est filtré et que ses parents le voient");
        await tel.fermerVolet();
        const internet = await jusqua(() => resolu(neuf()), { delai: 30_000, pas: 3_000, quoi: "Internet pendant la suspension" }).catch(() => false);
        exiger(internet, "Filtrage suspendu, mais Internet ne fonctionne plus : un nom neuf ne se résout pas.");
        journal(`      filtre : ${await etatFiltre()}`);
        await sauverJournal("suspension");
        return `Suspendu à ${String(s.updated_at).slice(11, 19)} UTC (vpn_active=false, bypass_reason=upstream_unreachable) ; l'enfant lit « ${n.titre} » ; Internet marche (nom neuf résolu).`;
      });

      await verifierS28("S28.3", async () => {
        const pid = await tel.pidAppli();
        const t1 = await base.maintenant();
        etape("l'amont répond de nouveau");
        await ordre("amont-normal");
        await jusqua(() => tel.tunnelVpn(), { delai: 120_000, pas: 5_000, quoi: "la reprise du tunnel (essai toutes les 30 s)" });
        const s = await jusqua(async () => {
          const l = await statut(t1);
          return l && l.vpn_active && !l.raison && l.recent ? l : null;
        }, { delai: 60_000, pas: 4_000, quoi: "l'état « actif » remonté au parent après la reprise" });
        await jusqua(async () => !(await resolu(SITE_INTERDIT)), { delai: 40_000, pas: 4_000, quoi: `le blocage de ${SITE_INTERDIT} après la reprise` });
        exiger(await resolu(SITE_TEMOIN), `Le témoin ${SITE_TEMOIN} ne se résout pas après la reprise.`);
        const alerte = (await tel.notifications(APPLI)).find((x) => x.numero === ID_ALERTE_FILTRE);
        exiger(!alerte || !egal(alerte.titre, "filter_suspended_upstream_title"), "L'alerte « filtrage suspendu » est restée affichée après la reprise.");
        exiger((await tel.pidAppli()) === pid, "L'appli a redémarré : la reprise devait se faire sans redémarrage.");
        await sauverJournal("reprise");
        return `Tunnel rétabli seul ; le parent voit « actif » (${String(s.updated_at).slice(11, 19)} UTC) ; ${SITE_INTERDIT} de nouveau bloqué, ${SITE_TEMOIN} joignable ; même processus (pid ${pid}).`;
      });

      await verifierS28("S28.4", async () => {
        exiger(await tel.tunnelVpn(), "Le filtre ne tourne pas : rien à éprouver.");
        const pid = await tel.pidAppli();
        const avant = compter(await journalFiltre(), /lecture en échec/g);
        etape("cinq erreurs de lecture du tunnel d'affilée (crochet d'essai)");
        await ordre("erreur-lecture", "--ei nombre 5");
        await dormir(3_000);
        const nom = neuf();
        exiger(await resolu(nom), `Après des erreurs de lecture, ${nom} ne se résout plus : la boucle de lecture s'est arrêtée.`);
        exiger(!(await resolu(SITE_INTERDIT)), `Après des erreurs de lecture, ${SITE_INTERDIT} se résout : le filtre ne filtre plus.`);
        const texte = await sauverJournal("erreurs-lecture");
        const erreurs = compter(texte, /lecture en échec/g) - avant;
        exiger(erreurs >= 5, `Les erreurs de lecture simulées n'apparaissent pas au journal (${erreurs} au lieu de 5) : l'essai ne prouverait rien.`);
        exiger(/OK phase=RUNNING enService=true/.test(await etatFiltre()), "Le filtre ne se dit plus en service après les erreurs de lecture.");
        exiger((await tel.pidAppli()) === pid, "L'appli a redémarré.");
        return `${erreurs} erreurs de lecture journalisées, la boucle a continué : ${nom} résolu, ${SITE_INTERDIT} toujours bloqué, même processus (pid ${pid}).`;
      });

      await verifierS28("S28.5", async () => {
        exiger(await tel.tunnelVpn(), "Le filtre ne tourne pas : rien à éprouver.");
        const pid = await tel.pidAppli();
        const t2 = await base.maintenant();
        // LOT 23b : une boucle FIGÉE est relancée sur le MÊME tunnel (réseau VPN inchangé).
        const REPARATION = /relance de la boucle de lecture \(figée\) sur le même tunnel/g;
        const avant = compter(await journalFiltre(), REPARATION);
        etape("la boucle de lecture du tunnel se fige (crochet d'essai)");
        await ordre("gel-lecture");
        await jusqua(async () => compter(await journalFiltre(), REPARATION) > avant,
          { delai: 75_000, pas: 5_000, quoi: "la relance de la boucle de lecture par la veille" });
        await jusqua(async () => /enService=true/.test(await etatFiltre()), { delai: 20_000, pas: 2_000, quoi: "le nouveau tunnel en service" });
        const nom = neuf();
        const t1 = Date.now();
        await jusqua(() => resolu(nom), { delai: 15_000, pas: 1_500, quoi: `la résolution de ${nom} après la réparation` });
        journal(`      ${nom} résolu ${Date.now() - t1} ms après la réparation de la boucle`);
        exiger(!(await resolu(SITE_INTERDIT)), `Après la réparation, ${SITE_INTERDIT} se résout : le filtre ne filtre plus.`);
        exiger(await tel.tunnelVpn(), "Plus de tunnel après la réparation.");
        const s = await statut(t2);
        exiger(s?.vpn_active, "Le parent voit le filtre coupé après une simple réparation de la boucle.");
        exiger((await tel.pidAppli()) === pid, "L'appli a redémarré.");
        await sauverJournal("reconstruction");
        return `Boucle figée détectée et relancée par la veille sur le même tunnel, sans redémarrage (pid ${pid}) : ${nom} résolu, ${SITE_INTERDIT} bloqué, le parent voit toujours « actif ».`;
      });

      await verifierS28("S28.6", () => mesurerRetour({
        tel, parent, cible, ordre, journal,
        verifierInternet: () => jusqua(() => resolu(neuf()), {
          delai: 15_000, pas: 3_000, quoi: "la résolution d'un nom neuf après la reconnexion",
        }),
        verifierUrgence: async () => {
          await tel.lancerAppli();
          await ouvrirOnglet(tel, "nav_home");
          const bouton = await jusqua(async () => {
            const { urgence } = await boutonsDUrgence(tel);
            return urgence?.actif && urgence;
          }, { quoi: "le bouton d'appel d'urgence après la reconnexion" });
          await ouvrirComposeur(tel, bouton, "retour-112", "Après la reconnexion, le 112 est prérempli sans appel.");
        },
      }));
      // Observer les deux épisodes du téléphone, jamais une autre protection
      // ou un ancien essai. Le robot ne déclenche pas la tâche serveur.
      const episodes = async (depuis) => base.lignes(
        `select e.event_id, e.duration_seconds, e.recovery, a.id, a.push_round, a.detail,
                a.repeat_count, a.last_occurred_at, floor(extract(epoch from e.received_end_at - e.received_at)) as duree_serveur, a.created_at >= e.received_at + interval '90 seconds' as a_temps
           from public.filter_state_events e left join public.parent_alerts a
             on a.source_table='filter_state_events' and a.source_id=e.event_id and a.device_id=e.device_id
          where e.device_id='${cible.appareilId}' and e.state='interrupted' and e.reason='upstream_unreachable'
            and e.received_at >= '${depuis}'`);
      await verifierS28("S28.7", async () => {
        const lignes = await episodes(t0);
        const court = lignes[0];
        exiger(lignes.length === 1 && court.duration_seconds != null && court.duration_seconds < 90 &&
          court.recovery === "automatic" && !court.id, "La brève suspension de S28.2–3 doit rester dans l’historique seul.");
        return `Retour automatique après ${court.duration_seconds} s, aucune alerte.`;
      });
      const debut = await base.maintenant();
      let alerte;
      await verifierS28("S28.8", async () => {
        exiger(/^OK amont muet/.test(await ordre("amont-muet")), "Le service DNS doit être muet.");
        await attendreSuspension(async () => (await episodes(debut)).length,
          { delai: 180_000, pas: 3_000, quoi: "la seconde suspension du filtre" });
        alerte = await jusqua(async () => {
          const [e] = await episodes(debut);
          return e?.id && e;
        }, { delai: 150_000, pas: 3_000, quoi: "l’alerte du serveur après 90 secondes (vérification toutes les 30 secondes)" });
        exiger(alerte.a_temps && alerte.repeat_count === 1 && alerte.detail.duration_seconds >= 90 &&
          alerte.detail.reason === "upstream_unreachable" && alerte.detail.restored === false,
          "Délai, nombre ou raison de l’alerte incorrect.");
        return `Une alerte après ${alerte.detail.duration_seconds} s, service DNS sans réponse.`;
      });
      await verifierS28("S28.9", async () => {
        await ordre("amont-normal");
        if (!alerte) throw new NonVerifiable("Aucune alerte observée en S28.8. Impossible de vérifier son rétablissement.");
        await jusqua(async () => (await episodes(debut))[0]?.detail?.restored,
          { delai: 180_000, pas: 3_000, quoi: "la protection rétablie dans la même alerte" });
        const lignes = await episodes(debut);
        const fin = lignes[0];
        exiger(lignes.length === 1 && fin.id === alerte?.id && fin.push_round === alerte.push_round &&
          fin.last_occurred_at === alerte.last_occurred_at && fin.repeat_count === 1 && fin.recovery === "automatic" &&
          fin.duration_seconds != null && fin.duree_serveur === fin.detail.duration_seconds && await tel.tunnelVpn(), "Retour ou notification supplémentaire inattendus.");
        return "Même alerte rétablie, sans nouvelle notification.";
      });

      const appareil = `device_id = '${cible.appareilId}'`;
      await verifierS28("S28.10", async () => {
        exiger(await tel.tunnelVpn() && (await statut())?.vpn_active, "Filtre inactif avant l’arrêt du processus.");
        const depuis = await base.maintenant();
        const ms = await redemarrerSansOuvrir(tel, false);
        exiger(!(await resolu(SITE_INTERDIT)), "Le site interdit reste accessible après le redémarrage.");
        const sonde = `reprise-${Date.now()}.${SITE_INTERDIT}`;
        exiger(!(await resolu(sonde)), "Le site interdit se résout après le redémarrage.");
        exiger(await resolu(SITE_TEMOIN), "Le site témoin ne se résout pas non plus.");
        await jusqua(() => base.compter("public.domain_events",
          `${appareil} and domain = '${sonde}' and action = 'blocked' and created_at >= '${depuis}'`),
          { delai: 60_000, pas: 3_000, quoi: "la preuve du blocage par le filtre après le changement de processus" });
        // La preuve du blocage et l'historique partent par deux envois indépendants : le
        // blocage peut arriver avant la reprise. Attendre la reprise reçue par le serveur,
        // puis vérifier pendant 30 s qu'aucune autre interruption ne suit.
        const interruptions = () => base.lignes(
          `select reason, recovery, received_end_at < received_at + interval '90 seconds' as bref
             from public.filter_state_events where ${appareil} and state = 'interrupted' and received_at >= '${depuis}'`);
        await jusqua(async () => (await interruptions()).some((i) => i.bref !== null),
          { delai: 60_000, pas: 1_000, quoi: "la fin de l'interruption, envoyée par le téléphone" });
        await resteAbsent(async () => (await interruptions()).length > 1, { duree: 30_000, pas: 3_000 });
        const lignes = await interruptions();
        exiger(lignes.length === 1 && lignes[0].reason === "restart" &&
          lignes[0].recovery === "automatic" && lignes[0].bref && (await statut())?.vpn_active,
          `Il faut une seule interruption brève pour redémarrage, rétablie automatiquement. Reçu : ${JSON.stringify(lignes)}.`);
        exiger(!await base.compter("public.parent_alerts",
          `${appareil} and type = 'protection_off' and created_at >= '${depuis}'`), "Alerte après une reprise brève.");
        return `Reprise en ${ms} ms sans ouvrir l’application. Blocage confirmé, aucune alerte.`;
      });

      await verifierS28("S28.11", async () => {
        exiger(await tel.tunnelVpn(), "Pas de tunnel à révoquer.");
        const depuis = await base.maintenant();
        await deconnecterVpn(tel, journal);
        await jusqua(() => base.compter("public.filter_state_events",
          `${appareil} and reason = 'revoked' and received_at >= '${depuis}'`),
          { delai: 45_000, quoi: "la révocation constatée par Android" });
        await redemarrerSansOuvrir(tel, true);
        exiger(await resteAbsent(() => tel.tunnelVpn(), { duree: 40_000, pas: 1_000 }),
          "Le VPN a redémarré sans geste malgré la révocation.");
        exiger(!await base.compter("public.filter_state_events",
          `${appareil} and reason = 'revoked' and received_at >= '${depuis}' and received_end_at is not null`),
          "L’historique indique une reprise malgré la révocation.");
        exiger(await notificationSupervision(tel) && (await statut())?.vpn_active === false,
          "La supervision doit rester visible et le parent doit voir le filtre coupé.");
        return "Après révocation et changement de processus, seule la supervision est revenue.";
      });
    } finally {
      await ordre("remise-a-zero").catch(() => null);
      await sauverJournal("complet").catch(() => null);
      await parent.filtrage(cible, { enabled: false, whitelist_only: false }).catch((e) => journal(`      ⚠ remise en état du filtrage : ${e.message}`));
      await tel.shell(`appops set ${APPLI} ACTIVATE_VPN default`, { tolere: true });
      if (await tel.tunnelVpn().catch(() => false)) {
        journal("      tunnel du filtre encore ouvert après S28 : l'appli est relancée pour le fermer");
        await tel.relancerAppli().catch((e) => journal(`      ⚠ ${e.message}`));
      }
    }
    await tel.accueil();
  },
};
