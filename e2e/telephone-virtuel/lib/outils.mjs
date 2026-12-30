// Petits outils communs du banc d'essai « téléphone virtuel » (LOT 13c).
import { execFile } from "node:child_process";

/** Lance un programme et rend sa sortie. `tolere` : ne lève pas d'erreur s'il échoue. */
/** adb a momentanément perdu l'émulateur (constaté en CI : quelques secondes « device offline »). */
const ADB_HORS_LIGNE = /device offline|no devices\/emulators found|device still connecting/i;

/**
 * Lance une commande. Pour adb, si l'émulateur est momentanément hors ligne, on attend
 * qu'il revienne (adb wait-for-device, 90 s au plus) puis on refait la commande UNE fois :
 * une coupure de la liaison adb n'est ni un défaut de l'appli ni un résultat d'essai.
 */
export async function lancer(programme, args = [], options = {}) {
  const r = await lancerUneFois(programme, args, { ...options, tolere: true });
  if (programme === "adb" && r.code !== 0 && ADB_HORS_LIGNE.test(`${r.erreur}\n${r.sortie}`) && !args.includes("wait-for-device")) {
    console.log(`(liaison adb perdue pendant « adb ${args.join(" ").slice(0, 80)} » : attente de l'émulateur, puis nouvel essai)`);
    await lancerUneFois("adb", ["wait-for-device"], { delai: 90_000, tolere: true });
    await dormir(2_000);
    return lancerUneFois(programme, args, options);
  }
  if (r.code !== 0 && !options.tolere) {
    const message = `${programme} ${args.join(" ")}\n${r.erreur.trim()}\n${r.sortie.trim()}`.slice(0, 4000);
    throw new Error(`Commande en échec : ${message}`);
  }
  return r;
}

function lancerUneFois(programme, args = [], { delai = 120_000, tolere = false, entree, env } = {}) {
  return new Promise((resoudre, rejeter) => {
    const enfant = execFile(
      programme, args,
      { windowsHide: true, timeout: delai, maxBuffer: 64 * 1024 * 1024, encoding: "utf8", env: env ? { ...process.env, ...env } : process.env },
      (erreur, sortie, sortieErreur) => {
        if (erreur && !tolere) {
          const message = `${programme} ${args.join(" ")}\n${(sortieErreur || "").trim()}\n${(sortie || "").trim()}`.slice(0, 4000);
          rejeter(new Error(`Commande en échec : ${message}`));
        } else {
          resoudre({ sortie: sortie || "", erreur: sortieErreur || "", code: erreur ? (erreur.code ?? 1) : 0 });
        }
      },
    );
    if (entree !== undefined) { enfant.stdin.write(entree); enfant.stdin.end(); }
  });
}

export const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Rappelle `essai` jusqu'à ce qu'il rende une valeur « vraie », ou échoue après `delai`.
 * `quoi` décrit en français ce qu'on attend (affiché si le délai est dépassé).
 */
export async function jusqua(essai, { delai = 20_000, pas = 1_500, quoi = "la condition attendue" } = {}) {
  const fin = Date.now() + delai;
  let derniere;
  for (;;) {
    try {
      const valeur = await essai();
      if (valeur) return valeur;
      derniere = undefined;
    } catch (e) { derniere = e; }
    if (Date.now() >= fin) break;
    await dormir(pas);
  }
  throw new Error(`Délai dépassé (${Math.round(delai / 1000)} s) en attendant ${quoi}${derniere ? ` — ${derniere.message}` : ""}`);
}

/**
 * Relit avec `lire` jusqu'à obtenir deux fois de suite la même `empreinte` : un écran lu pendant qu'il
 * s'ouvre donne de fausses positions. Rend la dernière lecture ; `stable` est faux si elle change
 * encore après `delai`. Une position durablement fausse est stable : c'est à l'essai de la refuser.
 */
export async function lectureStable(lire, empreinte, { delai = 10_000, pas = 300 } = {}) {
  const fin = Date.now() + delai;
  let lecture = await lire();
  for (;;) {
    await dormir(pas);
    const suivante = await lire();
    const stable = empreinte(suivante) === empreinte(lecture);
    lecture = suivante;
    if (stable || Date.now() >= fin) return { lecture, stable };
  }
}

/** Dernières positions connues d'Android (GPS et position fusionnée), lues dans `dumpsys location`. */
export function positionsDuSysteme(dumpsys) {
  return [...dumpsys.matchAll(/Location\[(?:gps|fused) (-?\d+\.\d+),\s*(-?\d+\.\d+)/g)]
    .map(([, latitude, longitude]) => ({ latitude: Number(latitude), longitude: Number(longitude) }));
}

/** Vrai si `essai` reste « faux » pendant toute la durée (rien ne doit se produire). */
export async function resteAbsent(essai, { duree = 20_000, pas = 2_000 } = {}) {
  const fin = Date.now() + duree;
  for (;;) {
    if (await essai()) return false;
    if (Date.now() >= fin) return true;
    await dormir(pas);
  }
}

/** Compare des textes d'écran sans se soucier des apostrophes typographiques ni des espaces insécables. */
export function normaliser(texte) {
  // Les marques invisibles de sens d'écriture (isolements « ⁦…⁩ » qu'Android 15 place autour
  // des libellés de boutons d'appel, etc.) ne font pas partie du texte lu par l'enfant.
  return String(texte ?? "").normalize("NFC").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[‘’]/g, "'").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
}

/** Mots seuls d'un libellé (sans icône ni ponctuation) : « ☎ Answer » → « answer ». */
export function mots(texte) {
  return normaliser(texte).replace(/[^\p{L}\p{N}' ]/gu, " ").replace(/\s+/g, " ").trim().toLowerCase();
}

export function contient(texte, motif) {
  if (motif instanceof RegExp) return motif.test(normaliser(texte));
  return normaliser(texte).includes(normaliser(motif));
}

/** Erreur spéciale : la vérification ne peut pas être faite sur un émulateur (avec la raison). */
export class NonVerifiable extends Error {}

/** Code d'appairage au bon format (alphabet de Crockford) mais inventé, différent des codes à éviter. */
export function codeInvente(aEviter = []) {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  for (;;) {
    let code = "";
    for (let i = 0; i < 10; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
    if (!aEviter.includes(code)) return code;
  }
}

export const horodatage = () => new Date().toISOString().slice(11, 19);
