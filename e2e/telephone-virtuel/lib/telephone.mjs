// Le TÉLÉPHONE VIRTUEL : pilotage de l'émulateur Android par adb, comme le ferait une
// personne (toucher, saisir, regarder l'écran). Outils de test uniquement : rien de tout
// cela n'existe dans l'application livrée.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lancer, dormir, jusqua, contient, normaliser } from "./outils.mjs";
import { egal } from "./textes.mjs";

export const APPLI = "fr.coconfamilial.enfant";
export const JEU = "fr.controleparental.essais.jeufictif";
export const VIDEO = "fr.controleparental.essais.jeufictif.video";
/** Adresse « trou noir » rendue par certains filtres pour un nom bloqué. */
const estTrouNoir = (adresse) => /^(0\.0\.0\.0|::|0:0:0:0:0:0:0:0)$/.test(adresse);
export const ACTIVITE_FICTIVE = "fr.controleparental.essais.jeufictif.JeuFictifActivity";
const ROBOT = "fr.controleparental.essais.robot";

const ENTITES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decoder = (s) => s.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (tout, nom) => {
  if (nom[0] === "#") return String.fromCodePoint(nom[1] === "x" ? parseInt(nom.slice(2), 16) : parseInt(nom.slice(1), 10));
  return ENTITES[nom] ?? tout;
});

/**
 * Transforme la description XML de l'écran (UI Automator) en liste d'éléments.
 * L'imbrication compte : avec Compose, le texte « Associer » est un nœud ENFANT du
 * bouton ; c'est le bouton (ancêtre cliquable) qui porte l'état grisé / actif.
 */
export function analyserEcran(xml) {
  const elements = [];
  const pile = [];
  for (const m of xml.matchAll(/<node\b([^>]*?)(\/?)>|<\/node>/g)) {
    if (m[0] === "</node>") { pile.pop(); continue; }
    const attributs = {};
    for (const a of m[1].matchAll(/([\w:-]+)="([^"]*)"/g)) attributs[a[1]] = decoder(a[2]);
    const b = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(attributs.bounds || "");
    const propre = { cliquable: attributs.clickable === "true", actif: attributs.enabled !== "false" };
    // Ancêtre cliquable le plus proche (ou le nœud lui-même) : c'est lui que le doigt actionne.
    const porteur = propre.cliquable ? propre : [...pile].reverse().find((n) => n.cliquable) ?? null;
    if (b) {
      const [gauche, haut, droite, bas] = b.slice(1).map(Number);
      elements.push({
        texte: attributs.text || "", description: attributs["content-desc"] || "",
        identifiant: attributs["resource-id"] || "", classe: attributs.class || "", paquet: attributs.package || "",
        cliquable: Boolean(porteur), actif: porteur ? porteur.actif && propre.actif : propre.actif,
        gauche, haut, droite, bas, x: Math.round((gauche + droite) / 2), y: Math.round((haut + bas) / 2),
      });
    }
    if (m[2] !== "/") pile.push(propre);
  }
  return elements;
}

/** Tâches de « am stack list » : [{ id, paquet, visible, cadre }] ; cadre = [gauche, haut, droite, bas] ou null. */
export const taches = (brut) => [...String(brut).matchAll(/taskId=(\d+):\s*([\w.]+)\/\S+(.*)/g)]
  .map(([, id, paquet, reste]) => ({ id: Number(id), paquet, visible: /visible=true/.test(reste),
    cadre: /bounds=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(reste)?.slice(1).map(Number) ?? null }));
export const tachesVisibles = (brut) => taches(brut).filter((t) => t.visible);
/**
 * Android a-t-il accepté l'appel entrant (« Répondre » touché) avant que le modem SIMULÉ ne le perde
 * de lui-même ? `evenements` : ceux de « dumpsys telecom ». Vrai seulement si, pour le dernier appel,
 * l'acceptation est suivie en moins d'une seconde d'une coupure venue du réseau, sans que l'appel ait
 * commencé ni que quiconque ait raccroché. Un « Répondre » recouvert ou manqué ne donne jamais cela.
 */
export function perduParLeModem(evenements) {
  const suite = [...evenements.matchAll(/^\s*(\d+):(\d+):(\d+)\.(\d+) - (\w+)(.*)$/gm)]
    .map(([, h, m, s, ms, nom, detail]) => ({ t: ((+h * 60 + +m) * 60 + +s) * 1000 + +ms, nom, detail }));
  const appel = suite.slice(suite.findLastIndex((e) => e.nom === "START_CONNECTION") + 1);
  const accepte = appel.findIndex((e) => e.nom === "SET_ANSWERED");
  const coupe = appel.findIndex((e, i) => i > accepte && e.nom === "SET_DISCONNECTED");
  if (accepte < 0 || coupe < 0) return false;
  if (appel.some((e, i) => i < coupe && /^(SET_ACTIVE|REQUEST_DISCONNECT|REQUEST_REJECT)$/.test(e.nom))) return false;
  const attente = appel[coupe].t - appel[accepte].t;
  return /INCOMING_MISSED/.test(appel[coupe].detail) && attente >= 0 && attente < 1_000;
}

/**
 * Ces applis se partagent-elles VRAIMENT l'écran ? « Visibles » ne suffit pas : pendant le passage de l'une
 * à l'autre, les deux le sont un instant, chacune en plein écran (S34.2, 25/12/2026 : le jeu était seul, et
 * l'essai accusait à tort l'écran de pause de recouvrir le composeur). Leurs cadres ne doivent pas se recouvrir.
 */
export function coteACote(brut, paquets) {
  const cadres = paquets.map((p) => tachesVisibles(brut).find((t) => t.paquet === p)?.cadre);
  if (cadres.some((c) => !c)) return false;
  const separes = (a, b) => a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];
  return cadres.every((a, i) => cadres.slice(i + 1).every((b) => separes(a, b)));
}

/**
 * Le volet des notifications est-il réellement déroulé (d'après « dumpsys window windows ») ?
 * Un simple bandeau furtif (heads-up) rend NotificationShade visible mais garde NOT_FOCUSABLE ;
 * le volet déroulé retire ce drapeau et s'affiche à l'écran (Android 14, 15 et 16).
 */
export function voletOuvert(brut) {
  return String(brut).split(/\n\s*Window #\d+ /).some((bloc) =>
    (/NotificationShade/.test(bloc) || /ty=(?:NOTIFICATION_SHADE|2040)\b/.test(bloc)) &&
    /isOnScreen=true/.test(bloc) &&
    !/isVisible=false/.test(bloc) &&
    !/\bNOT_FOCUSABLE\b/.test(bloc));
}

/**
 * Jusqu'où le doigt peut toucher `element` sans risque. Une barre fixe (onglets, secours) coupe la
 * page : d'une ligne dont deux pixels dépassent, on lit le texte, mais l'appui tombe à côté
 * (S25.6, Android 14, 1er janvier 2027). Le contenu de la barre elle-même n'est pas concerné.
 */
function basUtile(ecran, element, hauteur) {
  const barres = ecran.filter((e) => e.paquet === element.paquet && /(onglet-accueil|barre-secours)$/.test(e.identifiant) && element.haut < e.haut);
  return Math.min(hauteur * 0.9, ...barres.map((e) => e.haut - 24));
}

export class Telephone {
  constructor({ dossier, journal = () => {} }) {
    this.dossier = dossier;
    this.journal = journal;
    this.captures = [];
    this.redemarragesBrutaux = 0;
    this.numeroCapture = 0;
    mkdirSync(join(dossier, "captures"), { recursive: true });
    mkdirSync(join(dossier, "journaux"), { recursive: true });
  }

  async adb(args, options = {}) { return (await lancer("adb", args, options)).sortie; }
  async shell(commande, options = {}) { return (await lancer("adb", ["shell", commande], options)).sortie.replace(/\r/g, ""); }

  // --- Regarder l'écran ---------------------------------------------------------

  /** Une lecture par le robot : la description XML de l'écran, ou `null` s'il n'a rien rendu (`sortie` dit pourquoi). */
  async lectureDuRobot() {
    const { sortie } = await lancer("adb", ["shell", "am", "instrument", "-w", "-r", "-e", "class", `${ROBOT}.Robot#lireEcran`,
      `${ROBOT}.test/androidx.test.runner.AndroidJUnitRunner`], { delai: 90_000, tolere: true });
    const m = /INSTRUMENTATION_STATUS: ecran=(\S+)/.exec(sortie);
    return { xml: m ? Buffer.from(m[1], "base64").toString("utf8") : null, sortie };
  }

  /**
   * Tous les éléments affichés, toutes fenêtres confondues (appli, écran de pause, volet, dialogues).
   * Une lecture sans AUCUN élément n'est pas un écran vide : un téléphone allumé montre au moins
   * sa barre d'état. Le robot n'a rien vu, on relit. Sinon un essai accuse l'appli à tort (S18.2),
   * ou pire, un essai « rien ne doit s'afficher » réussit à l'aveugle.
   */
  async lireEcran({ pas = 2_000 } = {}) {
    const debut = Date.now();
    for (let essai = 1; ; essai++) {
      const { xml, sortie } = await this.lectureDuRobot();
      const ecran = xml === null ? [] : analyserEcran(xml);
      if (ecran.length || (xml !== null && essai >= 3)) {
        this.dernierEcranXml = xml;
        this.dernierEcran = ecran;
        this.dureeLecture = Date.now() - debut;
        return ecran;
      }
      if (essai >= 3) throw new Error(`Le robot n'a pas pu lire l'écran : ${sortie.slice(-600)}`);
      if (xml !== null) this.journal(`      (le robot n'a vu aucun élément à l'écran, lecture ${essai} : nouvelle lecture)`);
      await dormir(pas);
    }
  }

  /** Éléments dont le texte (ou la description) contient `motif`. `paquet` restreint à une appli. */
  async chercher(motif, options) {
    return this.chercherDans(await this.lireEcran(), motif, options);
  }

  chercherDans(ecran, motif, { paquet, identifiant } = {}) {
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

  /** Tous les textes d'une appli à l'écran, en entier (diagnostic détaillé dans le journal du job). */
  textesComplets(paquet = APPLI) {
    return (this.dernierEcran || []).filter((e) => e.paquet === paquet && (e.texte || e.description))
      .map((e) => `${normaliser(e.texte || e.description)}${e.cliquable && !e.actif ? " [grisé]" : ""}`).join(" ¦ ");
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
          execFile("adb", ["exec-out", "screencap", "-p"], { windowsHide: true, encoding: "buffer", maxBuffer: 32 * 1024 * 1024, timeout: 30_000 },
            (e, so) => (e ? rejeter(e) : resoudre({ stdout: so }))));
      });
      writeFileSync(join(this.dossier, "captures", fichier), stdout);
      this.captures.push({ fichier, legende, scenario: this.scenarioCourant });
    } catch (e) {
      this.journal(`(capture ${nom} impossible : ${e.message})`);
    }
    return fichier;
  }

  /** Dernières lignes du journal d'Android qui contiennent `motif`, pour expliquer un échec dans le journal du job. */
  async traces(motif, lignes = 20) {
    const brut = await this.shell(`logcat -d -v time -b main,system,events | grep -E '${motif}' | tail -${lignes}`, { tolere: true, delai: 30_000 });
    return brut.split("\n").map((l) => l.trim().slice(0, 240)).filter(Boolean).join("\n        ") || "(aucune trace)";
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

  /**
   * Comme `toucher`, mais attend que l'élément soit loin des bords et ne bouge plus. Une carte qui se
   * complète (« Appeler Papa » s'ajoute au-dessus du bouton) le pousse entre la lecture de l'écran et
   * l'appui : le doigt tombe à côté. UN seul appui : un bouton qui ne répond pas reste un échec.
   */
  async toucherImmobile(motif, options = {}) {
    let avant = null;
    const element = await jusqua(async () => {
      const vu = await this.defilerJusqua(motif, options);
      const immobile = avant && avant.x === vu.x && avant.y === vu.y;
      avant = vu;
      return immobile ? vu : null;
    }, { delai: 20_000, pas: 300, quoi: `« ${motif} » immobile à l'écran` });
    await this.toucherPoint(element.x, element.y);
    return element;
  }

  async touche(code) { await this.shell(`input keyevent ${code}`); await dormir(500); }
  // Android peut encore traiter Accueil après le démarrage suivant et
  // masquer l'appli. Attendre le lanceur sans jamais relancer l'appli.
  async accueil({ delai = 10_000, pas = 250 } = {}) {
    await this.touche("KEYCODE_HOME");
    let minuterie, dernier, expire = false;
    // Borner aussi l'attente si la lecture du premier plan par adb se bloque.
    const fin = new Promise((resolve) => {
      minuterie = setTimeout(() => { expire = true; resolve(); }, delai);
    });
    try {
      while (!expire) {
        const paquet = await Promise.race([fin, this.premierPlan().catch(() => null)]);
        if (paquet) dernier = paquet;
        if (/\.(?:nexuslauncher|launcher\d*)$/i.test(paquet)) return;
        await Promise.race([fin, dormir(pas)]);
      }
    } finally { clearTimeout(minuterie); }
    this.journal(`      Accueil : lanceur non vu après ${delai} ms (premier plan : ${dernier ?? "illisible"}), le scénario continue.`);
  }
  retour() { return this.touche("KEYCODE_BACK"); }

  async glisserPage(debut, fin, duree) {
    const { largeur, hauteur } = await this.taille();
    const x = Math.round(largeur / 2);
    await this.shell(`input swipe ${x} ${Math.round(hauteur * debut)} ${x} ${Math.round(hauteur * fin)} ${duree}`);
    await dormir(800);
  }

  glisserVersLeBas() { return this.glisserPage(0.72, 0.32, 400); }

  /** Deux descentes au plus. Une carte déplacée ou sautée peut réapparaître, un bouton absent reste un échec. */
  async defilerJusqua(motif, { tentatives = 14, ...options } = {}) {
    const { hauteur } = await this.taille();
    const trace = [];
    // Le texte ET sa position distinguent deux vues d'une même grande carte.
    // Deux glissements sans mouvement confirment le bord, même si le premier a été perdu.
    const parcourir = async (phase, limite, glisser, chercher = true) => {
      let avant = null, immobile = 0;
      for (let i = 0; i <= limite; i++) {
        const ecran = await this.lireEcran();
        const vue = ecran
          .filter((e) => !options.paquet || e.paquet === options.paquet)
          .map((e) => {
            const texte = [e.texte, e.description].filter(Boolean).map(normaliser).join(" / ") || e.identifiant;
            return texte && `[${e.haut}–${e.bas}] ${texte}`;
          }).filter(Boolean).join(" ¦ ");
        trace.push(`${phase} ${i + 1} : ${vue || "(aucun texte)"}`);
        if (chercher) {
          const element = this.chercherDans(ecran, motif, options).find((e) => e.y > hauteur * 0.12 && e.y < basUtile(ecran, e, hauteur));
          if (element) return element;
        }
        immobile = vue && vue === avant ? immobile + 1 : 0;
        if (immobile >= 2 || i === limite) break;
        avant = vue;
        await glisser();
      }
      return null;
    };
    try {
      const trouve = await parcourir("descente 1", tentatives, () => this.glisserVersLeBas());
      if (trouve) return trouve;
      this.journal(`      « ${motif} » non trouvé : retour en haut et seconde lecture à petits pas.`);
      // La première lecture a pu commencer au milieu de la page. Garder assez
      // de marge pour la reprendre en entier, avec des zones qui se recouvrent.
      const longueur = Math.max(14, tentatives) + 2;
      await parcourir("remontée", longueur, () => this.glisserPage(0.28, 0.76, 400), false);
      const seconde = await parcourir("descente 2", longueur * 2, () => this.glisserPage(0.65, 0.45, 700));
      if (seconde) return seconde;
      throw new Error(`« ${motif} » introuvable en faisant défiler l'écran. Textes visibles : ${this.textesAffiches(options.paquet).slice(0, 25).join(" | ")}`);
    } catch (erreur) {
      for (const ligne of trace) this.journal(`      ${ligne}`);
      throw erreur;
    }
  }

  /**
   * Repères (testTag) d'une page qui défile, en descendant tant qu'un repère ATTENDU manque.
   * Le robot ne voit que ce qui est à l'écran : selon l'endroit où le défilement s'est arrêté, le
   * dernier bouton d'une page peut se trouver juste sous le bord (S25.9, une fois sur 34). Les
   * lectures sont réunies : un bouton qui n'existe pas reste introuvable, et un bouton qui ne
   * devrait plus être là est signalé dès qu'une seule lecture le montre.
   */
  async reperesVus(attendus, { paquet = APPLI, descentes = 3 } = {}) {
    const vus = new Set();
    const vu = (repere) => [...vus].some((identifiant) => identifiant.endsWith(repere));
    for (let i = 0; ; i++) {
      for (const e of await this.lireEcran()) if (e.paquet === paquet && e.identifiant) vus.add(e.identifiant);
      if (i >= descentes || attendus.every(vu)) return vu;
      await this.glisserVersLeBas();
    }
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

  async lancerAppli() { await this.shell(`am start -n ${APPLI}/fr.controleparental.child.MainActivity`); await dormir(1_500); }
  /**
   * Collecte immédiate, comme au redémarrage de la supervision. Depuis le LOT 13d, la collecte
   * immédiate ne part qu'au PREMIER démarrage d'une instance du service (pas à chaque ouverture
   * de l'appli) : l'appli est donc relancée. Mais pas trop tôt : l'appli exclut, par prudence,
   * le temps écoulé depuis son dernier battement de visibilité (toutes les 60 s) quand son
   * processus s'arrête. On attend donc 65 s après `depuis` (fin de l'usage à faire remonter).
   */
  async collecterApres(depuis) {
    await this.accueil();   // l'usage à faire remonter est terminé : plus d'appli au premier plan
    const attente = depuis + 65_000 - Date.now();
    if (attente > 0) await dormir(attente);
    await this.relancerAppli();
  }
  async lancerJeu() { await this.shell(`am start -n ${JEU}/${ACTIVITE_FICTIVE}`); await dormir(1_500); }
  async lancerVideo() { await this.shell(`am start -n ${VIDEO}/${ACTIVITE_FICTIVE}`); await dormir(1_500); }
  /** Le jeu fictif publie une notification (titre + texte) comme le ferait une messagerie. */
  async notifierDepuisJeu(titre, texte, numero) {
    // adb recolle les arguments et le shell du téléphone les relit : chaque texte est
    // protégé par des apostrophes droites (les apostrophes du texte sont échappées).
    const q = (v) => `'${String(v).replace(/'/g, "'\\''")}'`;
    await lancer("adb", ["shell", `am start -n ${JEU}/${ACTIVITE_FICTIVE} --es titre ${q(titre)} --es texte ${q(texte)} --ei numero ${Number(numero)}`]);
    await dormir(1_500);
  }
  async arreterAppli() { await this.shell(`am force-stop ${APPLI}`); await dormir(800); }
  async pidAppli() { return (await this.shell(`pidof ${APPLI}`, { tolere: true })).trim(); }

  /**
   * L'enfant ferme puis rouvre l'appli : la supervision relit aussitôt les règles et relance
   * la collecte. Android IGNORE l'arrêt forcé d'une appli « propriétaire de l'appareil »
   * (mode Renforcé) : on vérifie que le processus a vraiment changé, sinon on le termine
   * avec les droits d'administration de l'émulateur. Rend vrai si l'appli a redémarré.
   */
  async relancerAppli() {
    const avant = await this.pidAppli();
    await this.arreterAppli();
    if (avant && (await this.pidAppli()) === avant) {
      await this.shell(`su 0 kill -9 ${avant}`, { tolere: true });
      await dormir(1_500);
    }
    await this.lancerAppli();
    const apres = await this.pidAppli();
    if (avant && apres === avant) {
      const trace = (await this.shell("logcat -d | grep -m1 -i 'force stop protected'", { tolere: true })).trim();
      throw new Error(`L'appli n'a pas redémarré (processus ${avant} inchangé) : règles non relues, essai non probant.${trace ? ` Android : ${trace.slice(-160)}` : ""}`);
    }
    return true;
  }
  async effacerDonneesAppli() { await this.shell(`pm clear ${APPLI}`); await dormir(1_000); }

  async premierPlan() {
    const activites = await this.shell("dumpsys activity activities | grep -E 'topResumedActivity|mResumedActivity|ResumedActivity' | head -3", { tolere: true });
    let m = /\s([\w.]+)\/[\w.$]+/.exec(activites);
    if (!m) {
      const fenetres = await this.shell("dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' | head -2", { tolere: true });
      m = /\s([\w.]+)\/[\w.$]+/.exec(fenetres);
    }
    if (!m) throw new Error("Premier plan illisible (ni activité reprise, ni fenêtre focalisée).");
    this.dernierPremierPlan = m[1];
    return this.dernierPremierPlan;
  }

  // --- Écran partagé ---------------------------------------------------------------

  /** Tâches affichées à l'écran, d'après Android : [{ id, paquet }]. */
  async tachesVisibles() {
    return tachesVisibles(await this.shell("am stack list", { tolere: true }));
  }

  async ecranPartageEntre(paquets) {
    return coteACote(await this.shell("am stack list", { tolere: true }), paquets);
  }

  /**
   * Écran partagé : `premiere` puis, à côté, `seconde` (commandes « am start », sans leur préfixe).
   * Deux façons de faire, essayées dans l'ordre : l'ouverture « à côté » d'Android (12L et plus), puis la
   * commande d'essai de son interface. Rend les paquets affichés, ou null si l'écran ne se partage pas.
   */
  async partagerEcran(premiere, seconde, paquets) {
    const partage = async () => ((await this.ecranPartageEntre(paquets)) ? paquets : null);
    const attendre = (quoi) => jusqua(partage, { delai: 10_000, pas: 1_000, quoi }).catch(() => null);
    await this.accueil();
    await this.shell(`am start ${premiere}`);
    await dormir(2_500);
    await this.shell(`am start -f 0x10001000 ${seconde}`);   // NEW_TASK | LAUNCH_ADJACENT
    const direct = await attendre("les deux applis côte à côte");
    if (direct) return direct;
    const tache = taches(await this.shell("am stack list", { tolere: true })).find((t) => t.paquet === paquets[0]);
    if (tache) {
      for (const interprete of ["wm shell", "dumpsys activity service SystemUIService WMShell"]) {
        const reponse = await this.shell(`${interprete} splitscreen moveToSideStage ${tache.id} 0`, { tolere: true });
        this.journal?.(`      écran partagé par « ${interprete} » : ${reponse.trim().slice(0, 160) || "(aucune réponse)"}`);
        const force = await attendre("les deux applis côte à côte");
        if (force) return force;
      }
    }
    this.journal?.(`      écran non partagé : ${(await this.shell("am stack list", { tolere: true })).trim().slice(0, 1_500)}`);
    return null;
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
      liste.push({ numero: Number(entete[2]), titre: titre ? titre[1] : "", texte: texte ? texte[1] : "", canal: canal ? canal[1] : "",
        drapeaux: /^\s*flags=(\S+)/m.exec(bloc)?.[1] ?? "?", groupe: /^\s*groupKey=(\S+)/m.exec(bloc)?.[1] ?? "?" });
    }
    return liste;
  }

  /**
   * Déroule le volet des notifications et vérifie qu'il est réellement affiché.
   * Sur Android 16 (S35.1), si « cmd statusbar expand-notifications » arrive au moment exact
   * où un bandeau (heads-up) se replie, SystemUI peut ignorer la commande sans erreur :
   * on vérifie via le gestionnaire de fenêtres et on recommence une fois si besoin.
   */
  async ouvrirVolet({ pauseMs = 1_500, reessaiMs = 800 } = {}) {
    for (let essai = 1; essai <= 2; essai++) {
      await this.shell("cmd statusbar expand-notifications");
      await dormir(pauseMs);
      if (voletOuvert(await this.shell("dumpsys window windows", { tolere: true }))) return;
      if (essai === 1) {
        this.journal("      (le volet des notifications ne s'est pas ouvert : nouvel essai)");
        await dormir(reessaiMs);
      }
    }
  }
  async fermerVolet() { await this.shell("cmd statusbar collapse"); await dormir(800); }

  // --- Fenêtre de pause -------------------------------------------------------------

  /** L'écran de pause est-il réellement posé par-dessus (d'après le gestionnaire de fenêtres) ? */
  async fenetrePausePosee() {
    const brut = await this.shell("dumpsys window windows", { tolere: true });
    return brut.split(/\n\s*Window #\d+ /).some((bloc) =>
      bloc.includes(`package=${APPLI}`) && /ty=APPLICATION_OVERLAY/.test(bloc) && /isOnScreen=true/.test(bloc) && !/isVisible=false/.test(bloc));
  }

  /** Ce que l'enfant voit de l'écran de pause (titre « Pause » appartenant à l'appli de supervision). */
  async ecranPause() {
    const ecran = await this.lireEcran();
    const titre = ecran.find((e) => e.paquet === APPLI && egal(e.texte, "block_title"));
    if (!titre) return null;
    const elements = ecran.filter((e) => e.paquet === APPLI && e.texte);
    // Les éléments sont rendus avec leurs coordonnées : on peut toucher un bouton de CETTE
    // lecture sans relire l'écran (l'écran de pause peut être éphémère, défaut connu S03.3).
    return { textes: elements.map((e) => normaliser(e.texte)), elements };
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
    // Calcul sur l'heure RÉELLE (celle du serveur), pas sur l'horloge reculée du téléphone.
    const heureUtc = new Date().getUTCHours();
    const decalage = Math.max(-12, Math.min(12, 10 - heureUtc));
    const fuseau = decalage === 0 ? "Etc/UTC" : `Etc/GMT${decalage > 0 ? "-" : "+"}${Math.abs(decalage)}`;
    const actuel = async () => (await this.shell("getprop persist.sys.timezone", { tolere: true })).trim();
    await this.shell(`cmd alarm set-timezone ${fuseau}`, { tolere: true });
    if ((await actuel()) !== fuseau) await this.shell(`service call alarm 3 s16 ${fuseau}`, { tolere: true });
    if ((await actuel()) !== fuseau) await this.shell(`su 0 setprop persist.sys.timezone ${fuseau}`, { tolere: true });
    if ((await actuel()) !== fuseau) throw new Error(`Fuseau horaire non appliqué (voulu ${fuseau}, obtenu « ${await actuel()} »).`);
    return `${fuseau} (décalage ${(await this.shell("date +%z")).trim()})`;
  }

  /** Date locale du téléphone (AAAA-MM-JJ), avec un décalage en jours. */
  async jour(decalageJours = 0) {
    const [date] = (await this.shell("date +%F")).trim().split("\n");
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + decalageJours);
    return d.toISOString().slice(0, 10);
  }

  /**
   * Comportement NORMAL d'Android face aux changements d'heure (correction de l'historique
   * d'usage), comme sur un vrai téléphone. Une image ou un passage précédent qui l'aurait
   * désactivée est remis d'aplomb (propriété lue au démarrage : redémarrage).
   *
   * Constaté : avec cette correction désactivée, après un saut d'heure, Android date les
   * nouveaux événements d'usage sur l'heure du démarrage ; l'appli ne voit plus quelle appli
   * est au premier plan (aucun écran de pause). Le parcours ne change donc JAMAIS l'heure,
   * sauf S19, en dernier, qui éprouve justement ce cas.
   */
  async correctionHeureNormale() {
    if ((await this.shell("getprop persist.debug.time_correction", { tolere: true })).trim() !== "false") return "normale (celle d'Android)";
    await this.shell("su 0 setprop persist.debug.time_correction true", { tolere: true });
    if ((await this.shell("getprop persist.debug.time_correction", { tolere: true })).trim() === "false") throw new Error("correction de l'heure désactivée sur cette image, et impossible à rétablir");
    await this.redemarrer();
    return "rétablie (téléphone redémarré)";
  }
  /** Tâches WorkManager de l'appli connues du planificateur d'Android (numéro, espace de noms éventuel). */
  async tachesPlanifiees() {
    let brut = await this.shell(`dumpsys jobscheduler ${APPLI}`, { tolere: true });
    if (!brut.includes(`${APPLI}/androidx.work`)) brut = await this.shell("dumpsys jobscheduler", { tolere: true, delai: 30_000 });
    const taches = new Map();
    for (const ligne of brut.split("\n")) {
      if (!ligne.includes("JOB ") || !ligne.includes(`${APPLI}/androidx.work`)) continue;
      const m = /JOB (?:@(\S+?)@)?#u\d+a\d+\/(\d+)/.exec(ligne);
      if (m) taches.set(`${m[1] ?? ""}/${m[2]}`, { espace: m[1] ?? null, numero: m[2] });
    }
    if (!taches.size) {
      const indices = brut.split("\n").filter((l) => l.includes(APPLI)).slice(0, 12).map((l) => l.trim().slice(0, 200));
      this.journal(`      aucune tâche WorkManager repérée ; lignes du planificateur qui citent l'appli : ${indices.join(" ¦ ") || "(aucune)"}`);
    }
    return [...taches.values()];
  }

  // --- Réseau, appels, son, redémarrage ---------------------------------------------

  /** Résolution d'un nom de domaine vue du téléphone (donc à travers le filtre s'il est actif). */
  async resoudre(domaine) {
    const { sortie, erreur } = await lancer("adb", ["shell", `ping -c 1 -W 2 ${domaine}`], { tolere: true, delai: 30_000 });
    const m = /PING \S+ \(([0-9a-fA-F.:]+)\)/.exec(sortie);
    // Une réponse « trou noir » (0.0.0.0, ::) est un blocage, pas une résolution.
    const adresse = m && !estTrouNoir(m[1]) ? m[1] : null;
    return { resolu: Boolean(adresse), adresse, message: (sortie + erreur).trim().split("\n")[0] };
  }

  /**
   * Résolution faite par une VRAIE appli (le Jeu fictif, uid d'appli, résolveur d'Android) :
   * c'est ce que vit un navigateur. Une réponse illisible n'est jamais prise pour un blocage.
   */
  async resoudreCommeAppli(domaine) {
    await (this.jeuDispense ??= this.dispenserJeuDeLaCoupure());
    const { sortie, erreur } = await lancer("adb", ["shell",
      `am broadcast -f 0x20 -n ${JEU}/fr.controleparental.essais.jeufictif.ResolutionReceiver --es nom ${domaine}`], { tolere: true, delai: 45_000 });
    const m = /Broadcast completed: result=(-?\d+), data="([^"]*)"/.exec(sortie);
    if (!m) throw new Error(`Résolution par le Jeu fictif illisible : ${(sortie + erreur).trim().slice(-300)}`);
    const r = /^RESOLU (\S+)/.exec(m[2]);
    // Seul « nom inconnu » (NXDOMAIN, refus du résolveur) vaut « non résolu » ; toute autre erreur
    // du récepteur (autorisation, plantage) rendrait un blocage illusoire.
    if (!r && !/^ECHEC (UnknownHostException|aucune adresse IPv4)/.test(m[2])) throw new Error(`Résolution par le Jeu fictif non concluante : ${m[2]}`);
    const adresse = r && !estTrouNoir(r[1]) ? r[1] : null;
    return { resolu: Boolean(adresse), adresse, message: m[2] };
  }

  /**
   * Android 15 et suivants coupent le réseau d'une appli quelques secondes après son passage en
   * arrière-plan, et une diffusion la réveille sans attendre la réouverture : la PREMIÈRE résolution
   * après une pause échouait parfois tout de suite, filtre ou pas (S08.5 : docs/16, § 4). Le Jeu
   * fictif joue ici un navigateur, qui est à l'écran quand il cherche un nom : il est dispensé de
   * cette coupure. Seule cette appli d'essai l'est, jamais l'appli enfant.
   */
  async dispenserJeuDeLaCoupure() {
    try {
      const liste = await this.shell(`cmd package list packages -U ${JEU}`, { tolere: true });
      const uid = liste.split("\n").map((l) => /^package:(\S+) uid:(\d+)/.exec(l)).find((m) => m?.[1] === JEU)?.[2];
      const reseau = async () => /blocked_state=\{[^}]*\}/.exec(
        await this.shell(`dumpsys netpolicy | grep 'UID=${uid} ' | grep blocked_state`, { tolere: true }))?.[0] ?? "état non affiché";
      const avant = await reseau();
      const reponse = (await this.shell(`cmd deviceidle whitelist +${JEU}`, { tolere: true })).trim();
      // Android applique la dispense avec un léger retard : on l'attend avant la première résolution.
      const apres = await jusqua(async () => { const e = await reseau(); return /effective=NONE|non affiché/.test(e) && e; }, { delai: 8_000, pas: 500 })
        .catch(async () => `⚠ TOUJOURS COUPÉ ${await reseau()}`);
      this.journal(`      réseau du Jeu fictif en arrière-plan : ${avant} ; dispensé de la coupure (${reponse || "sans réponse"}) : ${apres}`);
    } catch (e) { this.journal(`      ⚠ Jeu fictif non dispensé de la coupure du réseau en arrière-plan : ${e.message}`); }
  }

  /**
   * L'émulateur atteint-il la machine d'essai (10.0.2.2), donc le serveur local ? Demandé AVANT
   * d'installer l'appli : aucun de ses défauts ne peut être caché ici. Vu une fois (Android 15,
   * 25 décembre 2026) : Wi-Fi « sans Internet » dès le démarrage, et 19 vérifications accusaient
   * l'appli. Le Wi-Fi est relancé une fois. « injoignable » seulement si l'erreur le dit clairement.
   */
  async reseauDuTelephone({ port = 54321, delai = 40_000, pas = 2_000 } = {}) {
    const sonder = async () => {
      const brut = (await this.shell(`echo | timeout 8 toybox nc -w 4 10.0.2.2 ${port} 2>&1 >/dev/null; echo sonde=$?`, { tolere: true, delai: 15_000 })).trim();
      if (/sonde=(0|124|143)$/.test(brut)) return "joignable";
      return /time(d )?out|unreachable|refused|no route/i.test(brut) ? "" : `état illisible (${brut.replace(/\s+/g, " ").slice(0, 120)})`;
    };
    const attendre = () => jusqua(sonder, { delai, pas }).catch(() => "injoignable");
    const etat = await attendre();
    if (etat !== "injoignable") return etat;
    await this.shell("svc wifi disable; sleep 3; svc wifi enable", { tolere: true, delai: 20_000 });
    const apres = await attendre();
    return apres === "injoignable" ? apres : `${apres}, après avoir relancé le Wi-Fi de l'émulateur`;
  }

  /** Le Jeu fictif s'ouvre et garde le GPS simulé allumé (comme une appli de cartes ouverte). */
  async garderGpsActif() {
    for (const p of ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION"]) await this.shell(`pm grant ${JEU} android.permission.${p}`, { tolere: true });
    await this.shell(`am start -n ${JEU}/${ACTIVITE_FICTIVE} --ez gps true`);
    await dormir(1_500);
  }

  /** Place le téléphone à une position GPS simulée, et l'y maintient (un relevé toutes les 3 s). */
  async positionner(latitude, longitude) {
    this.arreterPosition();
    const envoyer = async () => {
      const r = await lancer("adb", ["emu", "geo", "fix", String(longitude), String(latitude)], { tolere: true, delai: 10_000 }).catch(() => null);
      const refus = r && /^KO.*/m.exec(`${r.sortie}\n${r.erreur}`);
      if (refus && !this.gpsRefuse) { this.gpsRefuse = true; this.journal(`      l'émulateur refuse la position simulée : ${refus[0].trim()}`); }
    };
    await envoyer();
    this.suiviPosition = setInterval(envoyer, 3_000);
  }
  arreterPosition() { if (this.suiviPosition) clearInterval(this.suiviPosition); this.suiviPosition = null; }

  /** Un VPN est-il connecté ? (L'interface tun n'est pas visible du shell : on interroge le système.) */
  async tunnelVpn() {
    const brut = await this.shell("dumpsys connectivity", { tolere: true, delai: 30_000 });
    // Une ligne par réseau (« NetworkAgentInfo{… ni{WIFI CONNECTED …} … nc{[ Transports: WIFI
    // Capabilities: …&NOT_VPN&…]} »). Attention : « NOT_VPN » et « DISCONNECTED » ne
    // doivent pas faire croire à un VPN connecté.
    const reseaux = brut.split("\n").filter((l) => /NetworkAgentInfo\s*[{[]/.test(l));
    if (!reseaux.length) throw new Error(`dumpsys connectivity sans aucun réseau lisible : ${brut.slice(0, 300)}`);
    return reseaux.some((l) => /ni\{VPN CONNECTED/.test(l) || (/Transports: VPN\b/.test(l) && /\bCONNECTED\b/.test(l)));
  }

  /** Un appel est-il en cours ? Deux sources : la téléphonie d'Android et le modem simulé de l'émulateur. */
  async appelEnCours() {
    const sortie = await this.shell("dumpsys telephony.registry | grep -m1 mCallState", { tolere: true });
    const m = /mCallState=(\d)/.exec(sortie);
    if (!m) throw new Error(`État d'appel illisible : ${sortie.slice(0, 200)}`);
    return m[1] !== "0";
  }
  async etatAppel() {
    const sortie = await this.shell("dumpsys telephony.registry | grep -m1 mCallState", { tolere: true });
    const m = /mCallState=(\d)/.exec(sortie);
    if (!m) throw new Error(`État d'appel illisible : ${sortie.slice(0, 200)}`);
    return Number(m[1]);   // 0 : aucun appel ; 1 : ça sonne ; 2 : appel décroché ou en cours
  }
  async appelsDuModem() {
    const r = await lancer("adb", ["emu", "gsm", "list"], { tolere: true, delai: 10_000 });
    return `${r.sortie}\n${r.erreur}`.split("\n").map((l) => l.trim()).filter((l) => l && !/^OK$/i.test(l));
  }
  /** Appel ENTRANT simulé par le modem de l'émulateur (numéro fictif). */
  async appelEntrant(numero) { await lancer("adb", ["emu", "gsm", "call", numero], { delai: 10_000 }); }
  /** Raccroche un appel simulé ; ne touche à rien s'il n'y a pas d'appel (la touche « fin d'appel » éteindrait l'écran). */
  async raccrocher(numero) {
    if (numero) await lancer("adb", ["emu", "gsm", "cancel", numero], { tolere: true, delai: 10_000 });
    await dormir(1_500);
    if (await this.appelEnCours().catch(() => false)) { await this.shell("input keyevent KEYCODE_ENDCALL", { tolere: true }); await dormir(1_500); }
    await this.reveiller();
  }
  async reveiller() { await this.shell("input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard", { tolere: true }); }

  /** Lecteurs audio actifs de l'appli de supervision (pour la commande « faire sonner »). */
  async sonnerie() {
    const brut = await this.shell("dumpsys audio", { tolere: true });
    this.uidAppli ??= /uid:(\d+)/.exec(await this.shell(`cmd package list packages -U ${APPLI}`, { tolere: true }))?.[1];
    const uid = this.uidAppli;
    const lecteurs = brut.split("\n").filter((l) => /state:started/.test(l) && uid && new RegExp(`u/pid:${uid}/`).test(l));
    const reglage = (await this.shell("settings get global mode_ringer", { tolere: true })).trim();
    const mode = { 0: "SILENT", 1: "VIBRATE", 2: "NORMAL" }[reglage] ?? /- mode \(internal\) = (\w+)/.exec(brut)?.[1] ?? "?";
    return { lecteurs, alarme: lecteurs.some((l) => /USAGE_ALARM/.test(l)), mode };
  }

  /**
   * Redémarrage PROPRE, comme l'enfant depuis le menu marche/arrêt : Android diffuse
   * ACTION_SHUTDOWN (l'appli y clôt sa mesure de l'heure, ClockRebase — sans quoi elle
   * suppose le pire au démarrage suivant). `adb reboot` équivaut à une batterie arrachée
   * (aucune diffusion) : il ne sert plus que de repli si le redémarrage propre ne part pas.
   */
  async redemarrer() {
    const ancien = (await this.shell("cat /proc/sys/kernel/random/boot_id", { tolere: true })).trim();
    await this.shell("svc power reboot", { tolere: true });
    const parti = await lancer("adb", ["wait-for-disconnect"], { tolere: true, delai: 90_000 });
    if (parti.code !== 0) {
      console.log("(redémarrage propre sans effet : repli sur « adb reboot »)");
      // Mémorisé : un redémarrage brutal empêche S19.1 de prouver la borne d'appairage.
      this.redemarragesBrutaux = (this.redemarragesBrutaux ?? 0) + 1;
      await this.adb(["reboot"], { tolere: true });
      await lancer("adb", ["wait-for-disconnect"], { tolere: true, delai: 60_000 });
    }
    await this.adb(["wait-for-device"], { delai: 300_000 });
    await jusqua(async () => {
      const id = (await this.shell("cat /proc/sys/kernel/random/boot_id", { tolere: true })).trim();
      return id && id !== ancien && (await this.shell("getprop sys.boot_completed", { tolere: true })).trim() === "1";
    }, { delai: 300_000, pas: 3_000, quoi: "la fin du redémarrage du téléphone" });
    await dormir(5_000);
    this.uidAppli = undefined;
    this.tailleEcran = null;
    await this.reveiller();
  }

  /** Met le téléphone en silencieux (plusieurs méthodes selon la version d'Android) ; rend le mode obtenu. */
  async silencieux() {
    const mode = async () => (await this.sonnerie()).mode;
    await this.shell("cmd notification set_dnd off", { tolere: true });
    await this.shell("cmd audio set-ringer-mode SILENT", { tolere: true });
    if ((await mode()) !== "SILENT") await this.shell("cmd audio set-ringer-mode silent", { tolere: true });
    if ((await mode()) !== "SILENT") {
      // Comme un doigt sur le volume de la SONNERIE (flux 2) : minimum, vibreur, puis silence.
      for (let i = 0; i < 16 && (await mode()) !== "SILENT"; i++) await this.shell("cmd media_session volume --stream 2 --adj lower", { tolere: true });
    }
    return mode();
  }

  async heure() {
    const [jour, heure, minute] = (await this.shell("date '+%w %H %M'")).trim().split(" ").map(Number);
    return { jour, minuteDuJour: heure * 60 + minute };
  }
}
