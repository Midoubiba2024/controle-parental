// Le TÉLÉPHONE VIRTUEL : pilotage de l'émulateur Android par adb, comme le ferait une
// personne (toucher, saisir, regarder l'écran). Outils de test uniquement : rien de tout
// cela n'existe dans l'application livrée.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lancer, dormir, jusqua, contient, normaliser } from "./outils.mjs";

export const APPLI = "fr.controleparental.child";
export const JEU = "fr.controleparental.essais.jeufictif";
export const VIDEO = "fr.controleparental.essais.jeufictif.video";
const ACTIVITE_FICTIVE = "fr.controleparental.essais.jeufictif.JeuFictifActivity";
const ROBOT = "fr.controleparental.essais.robot";

const ENTITES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decoder = (s) => s.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (tout, nom) => {
  if (nom[0] === "#") return String.fromCodePoint(nom[1] === "x" ? parseInt(nom.slice(2), 16) : parseInt(nom.slice(1), 10));
  return ENTITES[nom] ?? tout;
});

/** Transforme la description XML de l'écran (UI Automator) en liste d'éléments. */
export function analyserEcran(xml) {
  const elements = [];
  for (const m of xml.matchAll(/<node\b([^>]*)>/g)) {
    const attributs = {};
    for (const a of m[1].matchAll(/([\w:-]+)="([^"]*)"/g)) attributs[a[1]] = decoder(a[2]);
    const b = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(attributs.bounds || "");
    if (!b) continue;
    const [gauche, haut, droite, bas] = b.slice(1).map(Number);
    elements.push({
      texte: attributs.text || "", description: attributs["content-desc"] || "",
      identifiant: attributs["resource-id"] || "", classe: attributs.class || "", paquet: attributs.package || "",
      cliquable: attributs.clickable === "true", actif: attributs.enabled !== "false",
      gauche, haut, droite, bas, x: Math.round((gauche + droite) / 2), y: Math.round((haut + bas) / 2),
    });
  }
  return elements;
}

export class Telephone {
  constructor({ dossier, journal = () => {} }) {
    this.dossier = dossier;
    this.journal = journal;
    this.captures = [];
    this.numeroCapture = 0;
    mkdirSync(join(dossier, "captures"), { recursive: true });
    mkdirSync(join(dossier, "journaux"), { recursive: true });
  }

  async adb(args, options = {}) { return (await lancer("adb", args, options)).sortie; }
  async shell(commande, options = {}) { return (await lancer("adb", ["shell", commande], options)).sortie.replace(/\r/g, ""); }

  // --- Regarder l'écran ---------------------------------------------------------

  /** Tous les éléments affichés, toutes fenêtres confondues (appli, écran de pause, volet, dialogues). */
  async lireEcran() {
    for (let essai = 1; ; essai++) {
      const { sortie } = await lancer("adb", ["shell", "am", "instrument", "-w", "-r", "-e", "class", `${ROBOT}.Robot#lireEcran`,
        `${ROBOT}.test/androidx.test.runner.AndroidJUnitRunner`], { delai: 90_000, tolere: true });
      const m = /INSTRUMENTATION_STATUS: ecran=(\S+)/.exec(sortie);
      if (m) {
        this.dernierEcranXml = Buffer.from(m[1], "base64").toString("utf8");
        this.dernierEcran = analyserEcran(this.dernierEcranXml);
        return this.dernierEcran;
      }
      if (essai >= 3) throw new Error(`Le robot n'a pas pu lire l'écran : ${sortie.slice(-600)}`);
      await dormir(2_000);
    }
  }

  /** Éléments dont le texte (ou la description) contient `motif`. `paquet` restreint à une appli. */
  async chercher(motif, { paquet, identifiant } = {}) {
    const ecran = await this.lireEcran();
    return ecran.filter((e) =>
      (identifiant ? e.identifiant.endsWith(identifiant) : (contient(e.texte, motif) || contient(e.description, motif))) &&
      (!paquet || e.paquet === paquet));
  }

  async visible(motif, options) { return (await this.chercher(motif, options)).length > 0; }

  attendreTexte(motif, { delai = 20_000, ...options } = {}) {
    return jusqua(async () => (await this.chercher(motif, options))[0], { delai, pas: 1_000, quoi: `« ${motif} » à l'écran` });
  }

  attendreDisparition(motif, { delai = 20_000, ...options } = {}) {
    return jusqua(async () => !(await this.visible(motif, options)), { delai, pas: 1_000, quoi: `la disparition de « ${motif} »` });
  }

  /** Textes actuellement affichés (pour les journaux et les messages d'erreur). */
  textesAffiches(paquet) {
    return (this.dernierEcran || []).filter((e) => (e.texte || e.description) && (!paquet || e.paquet === paquet))
      .map((e) => normaliser(e.texte || e.description)).filter(Boolean);
  }

  /** Résumé de l'écran pour le journal du job (diagnostic sans télécharger l'artefact). */
  resumeEcran(limite = 45) {
    return (this.dernierEcran || []).filter((e) => e.texte || e.description || e.identifiant.includes("button"))
      .slice(0, limite).map((e) => `[${e.paquet.split(".").pop()}${e.actif ? "" : " GRISÉ"}] ${normaliser(e.texte || e.description || e.identifiant).slice(0, 70)}`).join(" ¦ ");
  }

  /** Capture d'écran rangée dans le rapport, avec sa légende en français. */
  async capture(nom, legende) {
    this.numeroCapture += 1;
    const fichier = `${String(this.numeroCapture).padStart(3, "0")}-${nom}.png`;
    try {
      const { stdout } = await new Promise((resoudre, rejeter) => {
        import("node:child_process").then(({ execFile }) =>
          execFile("adb", ["exec-out", "screencap", "-p"], { encoding: "buffer", maxBuffer: 32 * 1024 * 1024, timeout: 30_000 },
            (e, so) => (e ? rejeter(e) : resoudre({ stdout: so }))));
      });
      writeFileSync(join(this.dossier, "captures", fichier), stdout);
      this.captures.push({ fichier, legende, scenario: this.scenarioCourant });
    } catch (e) {
      this.journal(`(capture ${nom} impossible : ${e.message})`);
    }
    return fichier;
  }

  /** Note de diagnostic : état de l'écran + fenêtres, écrit dans journaux/. */
  async diagnostic(nom) {
    try {
      if (this.dernierEcranXml) writeFileSync(join(this.dossier, "journaux", `${nom}-ecran.xml`), this.dernierEcranXml);
      writeFileSync(join(this.dossier, "journaux", `${nom}-fenetres.txt`), await this.shell("dumpsys window windows", { tolere: true }));
      writeFileSync(join(this.dossier, "journaux", `${nom}-notifications.txt`), await this.shell("dumpsys notification --noredact", { tolere: true }));
      writeFileSync(join(this.dossier, "journaux", `${nom}-services.txt`), await this.shell(`dumpsys activity services ${APPLI}`, { tolere: true }));
    } catch (e) { this.journal(`(diagnostic ${nom} incomplet : ${e.message})`); }
  }

  // --- Agir comme un doigt ------------------------------------------------------

  async toucherPoint(x, y) { await this.shell(`input tap ${x} ${y}`); await dormir(600); }

  async toucher(motif, options = {}) {
    const element = await this.attendreTexte(motif, options);
    await this.toucherPoint(element.x, element.y);
    return element;
  }

  async touche(code) { await this.shell(`input keyevent ${code}`); await dormir(500); }
  accueil() { return this.touche("KEYCODE_HOME"); }
  retour() { return this.touche("KEYCODE_BACK"); }

  async glisserVersLeBas() {
    const { largeur, hauteur } = await this.taille();
    await this.shell(`input swipe ${Math.round(largeur / 2)} ${Math.round(hauteur * 0.72)} ${Math.round(largeur / 2)} ${Math.round(hauteur * 0.32)} 400`);
    await dormir(800);
  }

  /** Fait défiler l'écran jusqu'à voir `motif`. */
  async defilerJusqua(motif, { tentatives = 14, ...options } = {}) {
    const { hauteur } = await this.taille();
    for (let i = 0; i < tentatives; i++) {
      const element = (await this.chercher(motif, options)).find((e) => e.y > hauteur * 0.12 && e.y < hauteur * 0.9);
      if (element) return element;
      await this.glisserVersLeBas();
    }
    throw new Error(`« ${motif} » introuvable en faisant défiler l'écran. Textes visibles : ${this.textesAffiches().slice(0, 25).join(" | ")}`);
  }

  async taille() {
    if (!this.tailleEcran) {
      // « Override size » (taille imposée pour les essais) l'emporte sur la taille physique.
      const tailles = [...(await this.shell("wm size")).matchAll(/(\d+)x(\d+)/g)];
      const m = tailles[tailles.length - 1];
      this.tailleEcran = { largeur: Number(m[1]), hauteur: Number(m[2]) };
    }
    return this.tailleEcran;
  }

  async clavierOuvert() { return /mInputShown=true/.test(await this.shell("dumpsys input_method", { tolere: true })); }
  async fermerClavier() { if (await this.clavierOuvert()) await this.retour(); }

  /** Saisit un texte simple (lettres et chiffres) dans le champ qui a le focus. */
  async saisir(texte) { await this.shell(`input text ${texte}`); await dormir(700); }

  // --- Applications --------------------------------------------------------------

  async installer(apk, { remplacer = true } = {}) {
    await this.adb(["install", ...(remplacer ? ["-r"] : []), "-t", apk], { delai: 240_000 });
  }

  async lancerAppli() { await this.shell(`am start -n ${APPLI}/.MainActivity`); await dormir(1_500); }
  async lancerJeu() { await this.shell(`am start -n ${JEU}/${ACTIVITE_FICTIVE}`); await dormir(1_500); }
  async lancerVideo() { await this.shell(`am start -n ${VIDEO}/${ACTIVITE_FICTIVE}`); await dormir(1_500); }
  /** Le jeu fictif publie une notification (titre + texte) comme le ferait une messagerie. */
  async notifierDepuisJeu(titre, texte, numero) {
    await lancer("adb", ["shell", "am", "start", "-n", `${JEU}/${ACTIVITE_FICTIVE}`, "--es", "titre", `'${titre}'`, "--es", "texte", `'${texte}'`, "--ei", "numero", String(numero)]);
    await dormir(1_500);
  }
  async arreterAppli() { await this.shell(`am force-stop ${APPLI}`); await dormir(800); }
  /** L'enfant ferme puis rouvre l'appli : la supervision relit aussitôt les règles et relance la collecte. */
  async relancerAppli() { await this.arreterAppli(); await this.lancerAppli(); }
  async effacerDonneesAppli() { await this.shell(`pm clear ${APPLI}`); await dormir(1_000); }

  async premierPlan() {
    const sortie = await this.shell("dumpsys activity activities | grep -E 'topResumedActivity|mResumedActivity|ResumedActivity' | head -3", { tolere: true });
    const m = /\s([\w.]+)\/[\w.$]+/.exec(sortie);
    this.dernierPremierPlan = m ? m[1] : "";
    return this.dernierPremierPlan;
  }

  // --- Notifications ---------------------------------------------------------------

  /** Notifications ACTIVES d'une appli (d'après le système). */
  async notifications(paquet = APPLI) {
    const brut = await this.shell("dumpsys notification --noredact", { tolere: true });
    const debut = brut.indexOf("Notification List:");
    const zone = debut >= 0 ? brut.slice(debut) : brut;
    const liste = [];
    for (const bloc of zone.split(/NotificationRecord\(/).slice(1)) {
      const entete = /pkg=(\S+) user=\S+ id=(-?\d+)/.exec(bloc);
      if (!entete || entete[1] !== paquet) continue;
      const titre = /android\.title=\w+ \((.*)\)/.exec(bloc);
      const texte = /android\.text=\w+ \((.*)\)/.exec(bloc);
      const canal = /channel=(\S+)/.exec(bloc);
      liste.push({ numero: Number(entete[2]), titre: titre ? titre[1] : "", texte: texte ? texte[1] : "", canal: canal ? canal[1] : "" });
    }
    return liste;
  }

  async ouvrirVolet() { await this.shell("cmd statusbar expand-notifications"); await dormir(1_500); }
  async fermerVolet() { await this.shell("cmd statusbar collapse"); await dormir(800); }

  // --- Fenêtre de pause -------------------------------------------------------------

  /** L'écran de pause est-il réellement posé par-dessus (d'après le gestionnaire de fenêtres) ? */
  async fenetrePausePosee() {
    const brut = await this.shell("dumpsys window windows", { tolere: true });
    return brut.split(/\n\s*Window #\d+ /).some((bloc) =>
      bloc.includes(`package=${APPLI}`) && /ty=APPLICATION_OVERLAY/.test(bloc) && /isOnScreen=true|mHasSurface=true/.test(bloc));
  }

  /** Ce que l'enfant voit de l'écran de pause (titre « Pause » appartenant à l'appli de supervision). */
  async ecranPause() {
    const ecran = await this.lireEcran();
    const titre = ecran.find((e) => e.paquet === APPLI && normaliser(e.texte) === "Pause");
    if (!titre) return null;
    const textes = ecran.filter((e) => e.paquet === APPLI && e.texte).map((e) => normaliser(e.texte));
    return { textes };
  }

  // --- Horloge du téléphone ----------------------------------------------------------

  async secondes() { return Number((await this.shell("date +%s")).trim()); }

  /** Règle l'horloge du téléphone (secondes depuis 1970), comme dans Réglages → Date et heure. */
  async reglerHorloge(secondes) {
    await this.shell("settings put global auto_time 0; settings put global auto_time_zone 0", { tolere: true });
    await this.shell(`su 0 date @${Math.round(secondes)}`, { tolere: true });
    if (Math.abs((await this.secondes()) - secondes) > 20) await this.shell(`cmd alarm set-time ${Math.round(secondes) * 1000}`, { tolere: true });
    const ecart = Math.abs((await this.secondes()) - secondes);
    if (ecart > 20) throw new Error(`Impossible de régler l'horloge du téléphone (écart restant : ${ecart} s).`);
    await dormir(1_500);
  }
  async avancerHorloge(minutes) { await this.reglerHorloge((await this.secondes()) + minutes * 60); }

  /** Fuseau horaire choisi pour qu'il soit environ 10 h du matin sur le téléphone (loin de minuit). */
  async fuseauDuMatin() {
    const heureUtc = new Date((await this.secondes()) * 1000).getUTCHours();
    const decalage = Math.max(-12, Math.min(12, 10 - heureUtc));
    const fuseau = decalage === 0 ? "Etc/UTC" : `Etc/GMT${decalage > 0 ? "-" : "+"}${Math.abs(decalage)}`;
    await this.shell(`cmd alarm set-timezone ${fuseau}`, { tolere: true });
    if (!(await this.shell("getprop persist.sys.timezone")).includes(fuseau)) await this.shell(`su 0 setprop persist.sys.timezone ${fuseau}`, { tolere: true });
    return fuseau;
  }

  /** Date locale du téléphone (AAAA-MM-JJ), avec un décalage en jours. */
  async jour(decalageJours = 0) {
    const [date] = (await this.shell("date +%F")).trim().split("\n");
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + decalageJours);
    return d.toISOString().slice(0, 10);
  }

  /**
   * Déclenche la TÂCHE HORAIRE de collecte sans attendre une heure : l'horloge du
   * téléphone est avancée de 61 minutes (l'échéance est alors atteinte), puis le
   * planificateur d'Android est prié d'exécuter tout de suite les tâches de l'appli.
   */
  async declencherTacheHoraire() {
    await this.avancerHorloge(61);
    const taches = await this.tachesPlanifiees();
    for (const t of taches) {
      await this.shell(`cmd jobscheduler run -f ${t.espace ? `-n ${t.espace} ` : ""}${APPLI} ${t.numero}`, { tolere: true });
    }
    return taches.map((t) => t.numero);
  }
  /** Tâches WorkManager de l'appli connues du planificateur d'Android (numéro, espace de noms éventuel). */
  async tachesPlanifiees() {
    const brut = await this.shell(`dumpsys jobscheduler ${APPLI}`, { tolere: true });
    const taches = new Map();
    for (const ligne of brut.split("\n")) {
      if (!ligne.includes("JOB ") || !ligne.includes(`${APPLI}/androidx.work`)) continue;
      const m = /JOB (?:@(\S+?)@)?#u\d+a\d+\/(\d+)/.exec(ligne);
      if (m) taches.set(`${m[1] ?? ""}/${m[2]}`, { espace: m[1] ?? null, numero: m[2] });
    }
    return [...taches.values()];
  }

  // --- Réseau, appels, son, redémarrage ---------------------------------------------

  /** Résolution d'un nom de domaine vue du téléphone (donc à travers le filtre s'il est actif). */
  async resoudre(domaine) {
    const { sortie, erreur } = await lancer("adb", ["shell", `ping -c 1 -W 2 ${domaine}`], { tolere: true, delai: 30_000 });
    const m = /PING \S+ \(([0-9a-fA-F.:]+)\)/.exec(sortie);
    return { resolu: Boolean(m), adresse: m ? m[1] : null, message: (sortie + erreur).trim().split("\n")[0] };
  }

  /** Place le téléphone à une position GPS simulée, et l'y maintient (un relevé toutes les 3 s). */
  async positionner(latitude, longitude) {
    this.arreterPosition();
    const envoyer = () => lancer("adb", ["emu", "geo", "fix", String(longitude), String(latitude)], { tolere: true, delai: 10_000 }).catch(() => {});
    await envoyer();
    this.suiviPosition = setInterval(envoyer, 3_000);
  }
  arreterPosition() { if (this.suiviPosition) clearInterval(this.suiviPosition); this.suiviPosition = null; }

  async tunnelVpn() { return /tun\d+/.test(await this.shell("ip -o link show", { tolere: true })); }

  async appelEnCours() { return !/mCallState=0/.test(await this.shell("dumpsys telephony.registry | grep -m1 mCallState", { tolere: true })); }
  async raccrocher() { await this.shell("input keyevent KEYCODE_ENDCALL", { tolere: true }); await dormir(1_500); }

  /** Lecteurs audio actifs de l'appli de supervision (pour la commande « faire sonner »). */
  async sonnerie() {
    const brut = await this.shell("dumpsys audio", { tolere: true });
    const uid = /userId=(\d+)/.exec(await this.shell(`dumpsys package ${APPLI} | grep -m1 userId=`, { tolere: true }))?.[1];
    const lecteurs = brut.split("\n").filter((l) => /state:started/.test(l) && uid && new RegExp(`u/pid:${uid}/`).test(l));
    const mode = /ringer mode[^\n]*?(SILENT|VIBRATE|NORMAL)/i.exec(brut)?.[1] ?? /- mode \(internal\) = (\w+)/.exec(brut)?.[1] ?? "?";
    return { lecteurs, alarme: lecteurs.some((l) => /USAGE_ALARM/.test(l)), mode };
  }

  async redemarrer() {
    await this.adb(["reboot"], { tolere: true });
    await dormir(10_000);
    await this.adb(["wait-for-device"], { delai: 300_000 });
    await jusqua(async () => (await this.shell("getprop sys.boot_completed", { tolere: true })).trim() === "1", { delai: 300_000, pas: 3_000, quoi: "la fin du redémarrage du téléphone" });
    await dormir(5_000);
    await this.shell("input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard", { tolere: true });
  }

  async heure() {
    const [jour, heure, minute] = (await this.shell("date '+%w %H %M'")).trim().split(" ").map(Number);
    return { jour, minuteDuJour: heure * 60 + minute };
  }
}
