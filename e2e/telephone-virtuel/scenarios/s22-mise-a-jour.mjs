// LOT 18 (#41) — Mise à jour AUTOMATIQUE de l'app enfant, sans aucun appui.
//
// Le téléphone porte la version N (APK d'essai, versionCode 100). La CI a construit,
// dans la MÊME exécution et donc avec la MÊME clé de signature, la version N+1
// (versionCode 101) et son manifeste latest.json, produit par le script de
// publication de production (.github/scripts/publier-app-enfant.sh). Ce scénario les
// sert sur la machine hôte (vue par l'émulateur en http://10.0.2.2:8099), comme la
// Release « app-enfant » de GitHub en production. Personne ne touche le téléphone.
import { createServer } from "node:http";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { APPLI } from "../lib/telephone.mjs";
import { dormir, jusqua } from "../lib/outils.mjs";
import { exiger, notificationSupervision, cibleActive, attendreEcranPrincipal, ouvrirOnglet, activerFiltrage } from "./commun.mjs";
import { motifAppli as M, texteAppli as T, egal, estTexte } from "../lib/textes.mjs";

const PORT = 8099;
const NOTIF_MISE_A_JOUR = 2030;     // NotificationIds.APP_UPDATED
const NOTIF_ACTION = 2031;          // NotificationIds.APP_UPDATE_ACTION
// 2 min dans la variante e2e, dont le délai aléatoire de démarrage est réduit à 0–10 s
// (point d'essai, build.gradle.kts) ; l'APK livré attend 3 à 30 min (UpdatePolicyTest).
const LIMITE_MS = 120_000;
const ADMIN = `${APPLI}/fr.controleparental.child.service.AdminReceiver`;
const REGLAGES = "com.android.settings";
/** Interrupteur de l'écran d'Android « Installer des applis inconnues ». */
const AUTORISER_SOURCE = /^(Allow from this source|Autoriser cette source)$/i;

/** Serveur de mise à jour local : latest.json + APK N+1 ; journalise chaque requête. */
function servir(dossier, journal) {
  const requetes = [];
  const serveur = createServer((req, res) => {
    const chemin = (req.url ?? "/").split("?")[0];
    requetes.push(`${new Date().toISOString().slice(11, 19)} ${req.method} ${chemin}`);
    const fichier = join(dossier, basename(chemin));
    if (!chemin.startsWith("/") || !existsSync(fichier) || !statSync(fichier).isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, {
      "content-type": fichier.endsWith(".json") ? "application/json" : "application/vnd.android.package-archive",
      "content-length": statSync(fichier).size,
      "cache-control": "no-store",
    });
    createReadStream(fichier).pipe(res);
  });
  return new Promise((ok, ko) => {
    serveur.once("error", ko);
    serveur.listen(PORT, "0.0.0.0", () => { journal(`      serveur de mise à jour local à l'écoute (port ${PORT})`); ok({ serveur, requetes }); });
  });
}

async function versionInstallee(tel) {
  const brut = await tel.shell(`dumpsys package ${APPLI} | grep -m1 -E 'versionCode='`, { tolere: true });
  const m = /versionCode=(\d+)/.exec(brut);
  return m ? Number(m[1]) : null;
}

async function tracesMiseAJour(tel) {
  return (await tel.shell("logcat -d -v time -s MiseAJour:* | tail -12", { tolere: true })).trim().replace(/\s+/g, " ").slice(0, 1500) || "(aucune trace MiseAJour)";
}

/** Bouton de la carte « Mises à jour automatiques » (Réglages) : le premier du genre sous son titre. */
async function boutonDesMisesAJour(tel) {
  const titre = T("permission_updates_title");
  const { hauteur } = await tel.taille();
  const sous = (haut) => tel.dernierEcran
    .filter((e) => e.paquet === APPLI && egal(e.texte, "permission_enable_in_settings") && e.y > haut && e.y < hauteur * 0.9)
    .sort((a, b) => a.y - b.y)[0];
  const carte = await tel.defilerJusqua(titre, { paquet: APPLI, tentatives: 8 });
  let bouton = sous(carte.y);
  if (!bouton) {   // carte coupée par le bas de l'écran
    await tel.glisserVersLeBas();
    const [encore] = await tel.chercher(titre, { paquet: APPLI });
    bouton = sous(encore?.y ?? 0);
  }
  exiger(bouton, `Carte « ${titre} » sans bouton « ${T("permission_enable_in_settings")} » : ${tel.textesComplets()}`);
  return bouton;
}

export default {
  id: "S22",
  titre: "Mise à jour automatique de l'application, sans aucun appui",
  fonctions: {
    "S22.1": "La version installée sur le téléphone est remontée au parent",
    "S22.2": "Sans l'autorisation « Installer des applis inconnues », rien ne s'installe : l'enfant voit une notification et le parent l'état « en attente d'une autorisation »",
    "S22.3": "Une nouvelle version validée s'installe toute seule, sans aucun appui, en 2 minutes au plus",
    "S22.4": "Après la mise à jour, la supervision repart seule et l'appairage est conservé",
    "S22.5": "La nouvelle version est remontée au parent, et l'enfant est prévenu par une notification",
    "S22.6": "LOT 24 — Deux numéros, toujours nommés : celui de l'appli enfant est le MÊME dans la console (« Appli enfant : vN · à jour »), sur l'APK installé et pour l'enfant (« Version N », bas de Réglages) ; la console a le sien, en pied du menu",
    "S22.7": "LOT 24 — Toutes les autorisations nécessaires accordées : sous « Tout fonctionne », aucune carte orange « Un réglage est grisé ? » (au plus un lien discret replié)",
    "S22.8": "LOT 37 — L'autorisation « Installer des applis inconnues » se règle depuis Réglages : une carte à corriger tant qu'elle manque, dont le bouton ouvre le bon écran d'Android",
  },

  async executer(ctx) {
    const { tel, base, verifier, etat, etape, journal } = ctx;
    const cible = cibleActive(etat);
    const dossier = process.env.MAJ_DOSSIER || "";
    const manifeste = dossier && existsSync(join(dossier, "latest.json")) ? JSON.parse(readFileSync(join(dossier, "latest.json"), "utf8")) : null;
    const etatServeur = async () => (await base.lignes(
      `select version_code, version_name, state, detail, available_version_code, installed_at, previous_version_code, reported_at
         from public.app_update_status where device_id = '${cible.appareilId}'`))[0] ?? null;
    const N = await versionInstallee(tel);
    journal(`      version installée : ${N} ; manifeste publié : ${manifeste ? `${manifeste.versionCode} (${manifeste.apkUrl})` : "ABSENT"}`);

    // Le mode Standard doit être celui qu'on éprouve : S18 (mode Renforcé, joué avant) doit
    // avoir rendu le statut de propriétaire de l'appareil, sinon l'installation pourrait
    // passer par un autre chemin (propriétaire de l'appareil) et S22 ne prouverait rien.
    const proprietaires = (await tel.shell("dpm list-owners", { tolere: true })).trim();
    const resteProprietaire = Boolean(etat.resteProprietaire) || /fr\.controleparental\.child/.test(proprietaires);
    journal(`      propriétaires de l'appareil avant S22 : ${proprietaires.replace(/\s+/g, " ") || "(aucun)"}`);

    // Téléphone « au calme » : les appels simulés (S07) et le SOS (S12) joués plus tôt
    // imposeraient l'attente aléatoire de 3 à 30 min qui suit un appel (l'heure de mise à
    // jour ne doit pas dater la fin d'un appel) ; elle est propre au processus, que l'on
    // relance ici comme le ferait un redémarrage. UpdatePolicyTest couvre cette attente.
    etape("téléphone au calme : appli relancée (aucun appel ni SOS récent dans ce processus)");
    await tel.relancerAppli();

    await verifier("S22.1", async () => {
      exiger(N != null, "Version de l'appli illisible (dumpsys package).");
      exiger(!resteProprietaire, `L'appli est encore propriétaire de l'appareil après S18 (${proprietaires.replace(/\s+/g, " ")}) : S22 ne prouverait pas le mode Standard.`);
      const ligne = await jusqua(async () => {
        const r = await etatServeur();
        return r && r.version_code === N ? r : null;
      }, { delai: 120_000, pas: 5_000, quoi: `le compte rendu de version ${N} chez le parent` })
        .catch(async (e) => { throw new Error(`${e.message} — traces : ${await tracesMiseAJour(tel)}`); });
      return `Version ${ligne.version_name ?? ligne.version_code} remontée (état « ${ligne.state} »), sans action de personne.`;
    });

    exiger(manifeste && manifeste.versionCode > N, `Aucune version N+1 à publier (MAJ_DOSSIER=${dossier || "vide"}) : la suite du scénario ne prouverait rien.`);
    // « Installer des applis inconnues » refusé d'abord (cas d'un téléphone où le parent ne l'a pas encore accordé).
    await tel.shell(`appops set ${APPLI} REQUEST_INSTALL_PACKAGES deny`, { tolere: true });
    const { serveur, requetes } = await servir(dossier, journal);
    try {
      await verifier("S22.2", async () => {
        etape(`version ${manifeste.versionCode} publiée sur le serveur local ; autorisation d'installer refusée`);
        const ligne = await jusqua(async () => {
          const r = await etatServeur();
          return r && r.state === "needs_permission" ? r : null;
        }, { delai: 150_000, pas: 5_000, quoi: "l'état « en attente d'une autorisation » chez le parent" })
          .catch(async (e) => { throw new Error(`${e.message} — requêtes : ${requetes.slice(-4).join(" | ") || "aucune"} — traces : ${await tracesMiseAJour(tel)}`); });
        const n = await jusqua(async () => (await tel.notifications(APPLI)).find((x) => x.numero === NOTIF_ACTION) ?? null,
          { delai: 30_000, pas: 3_000, quoi: "la notification « Autoriser les mises à jour »" });
        exiger(M("update_permission_title").test(n.titre), `Notification inattendue : « ${n.titre} »`);
        exiger((await versionInstallee(tel)) === N, "Une version a été installée SANS l'autorisation : impossible attendu.");
        await tel.capture("maj-autorisation", "Mise à jour prête : l'enfant voit « Autoriser les mises à jour »");
        return `Rien d'installé ; l'enfant voit « ${n.titre} » ; le parent voit l'état « ${ligne.state} » (version disponible ${ligne.available_version_code}).`;
      });

      let installeeEnMs = null;
      let pidAvant = await tel.pidAppli();
      await verifier("S22.3", async () => {
        etape("autorisation « Installer des applis inconnues » accordée (une seule fois, comme le parent) — plus aucun geste ensuite");
        await tel.shell(`appops set ${APPLI} REQUEST_INSTALL_PACKAGES allow`);
        const debut = Date.now();
        await jusqua(async () => (await versionInstallee(tel)) === manifeste.versionCode, { delai: LIMITE_MS + 30_000, pas: 3_000, quoi: `la version ${manifeste.versionCode} installée` })
          .catch(async (e) => { throw new Error(`${e.message} — requêtes : ${requetes.slice(-5).join(" | ") || "aucune"} — traces : ${await tracesMiseAJour(tel)}`); });
        installeeEnMs = Date.now() - debut;
        journal(`      requêtes au serveur de mise à jour : ${requetes.join(" | ")}`);
        const devant = await tel.premierPlan().catch(() => "?");
        exiger(!/packageinstaller/i.test(devant), `L'écran de confirmation d'Android est au premier plan (${devant}) : un appui serait demandé.`);
        exiger(installeeEnMs <= LIMITE_MS, `Installée, mais en ${Math.round(installeeEnMs / 1000)} s (limite : 2 minutes).`);
        return `Version ${N} → ${manifeste.versionCode} installée en ${Math.round(installeeEnMs / 1000)} s, sans aucun appui ni écran de confirmation.`;
      });

      await verifier("S22.4", async () => {
        const n = await jusqua(() => notificationSupervision(tel), { delai: 90_000, pas: 3_000, quoi: "la notification de supervision après la mise à jour" });
        const pidApres = await tel.pidAppli();
        exiger(pidApres && pidApres !== pidAvant, `Le processus de l'appli n'a pas changé (${pidAvant} → ${pidApres}) : la mise à jour n'a pas remplacé l'appli.`);
        // Appairage conservé : l'appli ouverte montre « Mes données », pas l'écran d'appairage.
        await tel.lancerAppli();
        await tel.attendreTexte(M("mydata_title"), { paquet: APPLI, delai: 30_000 });
        exiger(!(await tel.visible(M("pairing_title"), { paquet: APPLI })), "L'appli demande un nouvel appairage après la mise à jour.");
        await tel.capture("maj-mes-donnees", "Après la mise à jour : « Mes données » (appairage conservé)");
        await tel.accueil();
        return `« ${n.titre} » visible sans rien toucher ; nouveau processus (${pidAvant} → ${pidApres}) ; appairage conservé (« Mes données »).`;
      });

      await verifier("S22.5", async () => {
        const ligne = await jusqua(async () => {
          const r = await etatServeur();
          return r && r.version_code === manifeste.versionCode && r.state === "up_to_date" ? r : null;
        }, { delai: 120_000, pas: 5_000, quoi: `le compte rendu de la version ${manifeste.versionCode} chez le parent` })
          .catch(async (e) => { throw new Error(`${e.message} — dernier état : ${JSON.stringify(await etatServeur())} — traces : ${await tracesMiseAJour(tel)}`); });
        exiger(ligne.previous_version_code === N && ligne.installed_at, `Installation non datée ou version précédente perdue : ${JSON.stringify(ligne)}`);
        const n = (await tel.notifications(APPLI)).find((x) => x.numero === NOTIF_MISE_A_JOUR);
        exiger(n, "L'enfant n'est pas prévenu : aucune notification « Supervision familiale a été mise à jour ».");
        exiger(M("update_installed_title").test(n.titre), `Notification inattendue : « ${n.titre} »`);
        await tel.ouvrirVolet();
        await tel.capture("maj-notification", "L'enfant est prévenu : « Supervision familiale a été mise à jour »");
        await tel.fermerVolet();
        return `Parent : version ${ligne.version_name} « à jour », installée à ${String(ligne.installed_at).slice(11, 19)} (précédente : ${ligne.previous_version_code}). Enfant : « ${n.titre} » — « ${n.texte.slice(0, 90)} ».`;
      });
      await verifier("S22.6", async () => {
        const installee = await versionInstallee(tel);
        exiger(installee != null, "Version de l'appli illisible (dumpsys package).");
        // Côté parent : la fiche de l'appareil, relue après le compte rendu de S22.5.
        const consoleParent = ctx.console;
        exiger(consoleParent?.page, "Console parent non ouverte (S01).");
        const page = consoleParent.page;
        await page.reload();
        await consoleParent.allerFamille();
        const lu = await jusqua(async () => {
          const textes = await page.locator('[data-testid="device-app-version"]').allInnerTexts().catch(() => []);
          return textes.find((x) => new RegExp(`v${installee}\\b`).test(x)) ?? null;
        }, { delai: 30_000, pas: 2_000, quoi: `« Appli enfant : v${installee} » dans la fiche de l'appareil` })
          .catch(async (e) => { throw new Error(`${e.message} — lu : ${JSON.stringify(await page.locator('[data-testid="device-app-version"]').allInnerTexts().catch(() => []))}`); });
        await page.locator('[data-testid="device-app-version"]').filter({ hasText: `v${installee}` }).first().scrollIntoViewIfNeeded().catch(() => {});
        await consoleParent.capture("version-appareil", `Famille : « ${lu} » — même numéro que l'APK installé`, "S22");
        exiger(/à jour/.test(lu), `La console ne dit pas « à jour » alors que la dernière version publiée est installée : « ${lu} »`);
        const pied = (await page.locator('[data-testid="console-version"]').first().innerText().catch(() => "")).trim();
        // La date garde ses espaces insécables (« 25 décembre » n'est jamais coupé) : \s les accepte.
        exiger(/^(Version\s\d+(,\ssortie\sle\s\d{1,2}\s\S+\s\d{4}\sà\s\d{2}:\d{2})?|Console\s:\sversion\sde\sdéveloppement)$/.test(pied), `Numéro de la console absent du pied du menu : « ${pied} »`);
        // LOT 24 — la date d'édition de l'APK installé (posée par la CI dans versionName) est affichée.
        const [vn] = await base.lignes(`select version_name from public.app_update_status where device_id = '${cibleActive(etat).appareilId}'`);
        const jour = /\(build \d+, (\d{4})-(\d{2})-(\d{2})\)$/.exec(vn?.version_name ?? "");
        if (jour) exiger(lu.includes(`(${jour[3]}/${jour[2]}/${jour[1]})`), `La fiche ne montre pas la date d'édition ${jour[3]}/${jour[2]}/${jour[1]} : « ${lu} »`);
        // Côté enfant : « Version N » en bas de Réglages.
        await tel.lancerAppli();
        await attendreEcranPrincipal(tel, { delai: 30_000 });
        await ouvrirOnglet(tel, "nav_settings");
        // « Version N · éditée le JJ/MM/AAAA à HH:MM » (date de la CI), ou « Version N » sans date.
        const v = await tel.defilerJusqua(new RegExp(`^Version ${installee}( · éditée le \\d{2}/\\d{2}/\\d{4} à \\d{2}:\\d{2})?$`), { paquet: APPLI, tentatives: 16 });
        exiger(!jour || /éditée le /.test(v.texte), `L'enfant ne voit pas la date d'édition : « ${v.texte} »`);
        await tel.capture("version-reglages", `Réglages : « ${v.texte} » (même numéro que la console)`);
        return `APK installé : ${installee} (${vn?.version_name ?? "?"}) ; console : « ${lu} » ; enfant : « ${v.texte} » ; pied du menu : « ${pied} ».`;
      });

      // Avant S22.7, qui accorde tout : ici, l'autorisation manque, et c'est la carte qui la donne.
      await verifier("S22.8", async () => {
        const accordee = async () => /REQUEST_INSTALL_PACKAGES: allow/.test(await tel.shell(`appops get ${APPLI} REQUEST_INSTALL_PACKAGES`));
        await tel.shell(`appops set ${APPLI} REQUEST_INSTALL_PACKAGES deny`);
        exiger(!(await accordee()), "L'autorisation d'installer n'a pas pu être retirée : l'essai ne prouverait rien.");
        await tel.relancerAppli();   // Android ferme l'appli à qui l'on retire cette autorisation
        await attendreEcranPrincipal(tel, { delai: 30_000 });
        await ouvrirOnglet(tel, "nav_settings");
        const bouton = await boutonDesMisesAJour(tel);
        await tel.capture("carte-mises-a-jour", "Réglages : la carte « Mises à jour automatiques », à corriger");
        await tel.toucherPoint(bouton.x, bouton.y);
        const interrupteur = await tel.attendreTexte(AUTORISER_SOURCE, { paquet: REGLAGES, delai: 15_000 })
          .catch((e) => { throw new Error(`${e.message} — à l'écran : ${tel.resumeEcran()}`); });
        exiger(await tel.visible(T("app_name"), { paquet: REGLAGES }), `L'écran d'Android n'est pas celui de notre appli : ${tel.resumeEcran()}`);
        await tel.toucherPoint(interrupteur.x, interrupteur.y);
        await jusqua(accordee, { delai: 10_000, pas: 1_000, quoi: "l'autorisation donnée par l'interrupteur d'Android" });
        await tel.capture("autoriser-cette-source", "Android : « Autoriser cette source », ouvert par la carte");
        await tel.retour();
        await attendreEcranPrincipal(tel, { delai: 15_000 });
        await tel.attendreDisparition(T("permission_updates_title"), { paquet: APPLI, delai: 10_000 });
        return "Sans l'autorisation : une carte à corriger ; son bouton ouvre l'écran d'Android de notre appli ; interrupteur activé, la carte est rangée dès le retour.";
      });

      await verifier("S22.7", async () => {
        // Toutes les autorisations nécessaires accordées, comme le ferait le parent à
        // l'installation (le parcours en a retiré certaines plus tôt) ; puis Réglages.
        // L'administrateur reste actif ensuite : l'appli le rend à la fin de la supervision (S25).
        for (const cmd of [
          `appops set ${APPLI} GET_USAGE_STATS allow`, `appops set ${APPLI} SYSTEM_ALERT_WINDOW allow`,
          `pm grant ${APPLI} android.permission.POST_NOTIFICATIONS`, `pm grant ${APPLI} android.permission.ACCESS_FINE_LOCATION`,
          `pm grant ${APPLI} android.permission.ACCESS_BACKGROUND_LOCATION`, `dumpsys deviceidle whitelist +${APPLI}`,
          `cmd appops set ${APPLI} RUN_ANY_IN_BACKGROUND allow`, `appops set ${APPLI} REQUEST_INSTALL_PACKAGES allow`,
          `dpm set-active-admin ${ADMIN}`,
        ]) await tel.shell(cmd, { tolere: true });
        try {
          await tel.relancerAppli();
          await attendreEcranPrincipal(tel, { delai: 30_000 });
          if (!(await tel.tunnelVpn())) await activerFiltrage(tel);   // la dernière se donne dans l'appli
          await ouvrirOnglet(tel, "nav_settings");
          const ecran = (await tel.lireEcran()).filter((e) => e.paquet === APPLI);
          if (!ecran.some((e) => estTexte(e.texte, "settings_all_ok_title"))) {
            await tel.capture("reglages-autorisations", "Réglages : une autorisation nécessaire manque encore");
            throw new Error(`« ${T("settings_all_ok_title")} » n'est pas affiché alors que toutes les autorisations nécessaires viennent d'être accordées. Textes : ${tel.textesAffiches(APPLI).slice(0, 15).join(" | ")}`);
          }
          const carte = ecran.some((e) => e.identifiant.endsWith("reglage-grise-carte"));
          const lien = (await tel.lireEcran()).some((e) => e.paquet === APPLI && e.identifiant.endsWith("reglage-grise-lien"))
            || await tel.defilerJusqua(T("restricted_settings_title"), { paquet: APPLI, tentatives: 8 }).then(() => true).catch(() => false);
          await tel.capture("reglages-tout-fonctionne", "Réglages : « Tout fonctionne », sans carte orange « Un réglage est grisé ? »");
          exiger(!carte, "La carte orange « Un réglage est grisé ? » est affichée sous « Tout fonctionne » alors que toutes les autorisations nécessaires sont accordées.");
          return `« ${T("settings_all_ok_title")} » affiché, aucune carte orange ; aide sur les paramètres restreints : ${lien ? "lien discret replié" : "absente (rien à régler)"}.`;
        } finally {
          await tel.accueil();
          await tel.shell(`appops set ${APPLI} ACTIVATE_VPN default`, { tolere: true });
          if (await tel.tunnelVpn().catch(() => false)) await tel.relancerAppli().catch((e) => journal(`      ⚠ ${e.message}`));   // ferme le tunnel
        }
      });
      if (installeeEnMs != null) journal(`      durée totale publication → installation : ${Math.round(installeeEnMs / 1000)} s`);
    } finally {
      await new Promise((r) => serveur.close(() => r()));
      await dormir(500);
    }
  },
};
