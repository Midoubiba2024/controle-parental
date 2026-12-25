// Les TEXTES de l'application enfant, lus dans son strings.xml (le même checkout que l'APK
// construit dans le même job). Les scénarios ne recopient jamais un texte de l'appli : ils
// le demandent ici par son nom. Un lot qui reformule un message ne casse donc pas l'essai ;
// un lot qui SUPPRIME un message le fait échouer franchement (nom introuvable).
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { normaliser } from "./outils.mjs";

const FICHIER = resolve(dirname(fileURLToPath(import.meta.url)), "../../../apps/child-android/app/src/main/res/values/strings.xml");

function desechapper(brut) {
  let s = brut.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) s = s.slice(1, -1);
  return s.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\n/g, "\n").replace(/\\@/g, "@").replace(/\\\?/g, "?")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

let cache = null;
export function chaines(fichier = FICHIER) {
  if (cache && fichier === FICHIER) return cache;
  if (!existsSync(fichier)) throw new Error(`Textes de l'appli introuvables : ${fichier}`);
  // Le fichier principal, plus (LOT 19) les autres values/strings_*.xml de l'appli (un lot = un fichier).
  const autres = fichier === FICHIER
    ? readdirSync(dirname(FICHIER)).filter((f) => /^strings_.+\.xml$/.test(f)).map((f) => join(dirname(FICHIER), f))
    : [];
  const xml = [fichier, ...autres].map((f) => readFileSync(f, "utf8")).join("\n").replace(/<!--[\s\S]*?-->/g, "");
  const table = new Map();
  for (const m of xml.matchAll(/<string\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/string>/g)) table.set(m[1], desechapper(m[2]));
  // Pluriel : le texte est la forme « other » ; un motif reconnaît toutes les formes (« 1 réglage », « 4 réglages »).
  table.formes = new Map();
  for (const m of xml.matchAll(/<plurals\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/plurals>/g)) {
    const formes = [...m[2].matchAll(/<item\s+quantity="(\w+)"\s*>([\s\S]*?)<\/item>/g)].map(([, quantite, texte]) => [quantite, desechapper(texte)]);
    const autre = formes.find(([quantite]) => quantite === "other");
    if (autre) { table.set(m[1], autre[1]); table.formes.set(m[1], formes.map(([, texte]) => texte)); }
  }
  if (fichier === FICHIER) cache = table;
  return table;
}

export function existe(nom) { return chaines().has(nom); }

/** Texte de l'appli, paramètres substitués (%1$s, %1$d, %2$02d…). */
export function texteAppli(nom, ...args) {
  const modele = chaines().get(nom);
  if (modele === undefined) throw new Error(`Le texte « ${nom} » n'existe plus dans l'appli (strings.xml).`);
  return modele.replace(/%(\d+)\$[-0-9]*[sd]/g, (_, n) => String(args[Number(n) - 1] ?? ""));
}

/** Motif (RegExp) qui reconnaît le texte affiché, quels que soient ses paramètres et, pour un pluriel, la quantité. */
export function motifAppli(nom) {
  const modele = chaines().get(nom);
  if (modele === undefined) throw new Error(`Le texte « ${nom} » n'existe plus dans l'appli (strings.xml).`);
  const motif = (texte) => normaliser(texte).split(/%\d+\$[-0-9]*[sd]/).map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+?");
  return new RegExp([...new Set((chaines().formes.get(nom) ?? [modele]).map(motif))].join("|"));
}

/** Le texte affiché `texte` correspond-il au texte de l'appli `nom` (paramètres compris) ? */
export function estTexte(texte, nom) { return motifAppli(nom).test(normaliser(texte)); }

/** Premier nom de la liste qui existe dans l'appli (textes renommés d'un lot à l'autre). */
export function premierExistant(...noms) { return noms.find((n) => existe(n)) ?? null; }

/** Motif qui reconnaît l'UN des textes de l'appli cités (ceux qui n'existent pas sont ignorés). */
export function motifParmi(...noms) {
  const presents = noms.filter((n) => existe(n));
  if (!presents.length) throw new Error(`Aucun des textes ${noms.join(", ")} n'existe dans l'appli.`);
  return new RegExp(presents.map((n) => `(?:${motifAppli(n).source})`).join("|"));
}

/** Le texte affiché est-il EXACTEMENT ce texte de l'appli ? */
export function egal(texte, nom, ...args) { return normaliser(texte) === normaliser(texteAppli(nom, ...args)); }

// --- Textes de la CONSOLE parent (apps/parent-web, catalogue fr.ts) -----------------
// Même principe : le scénario demande un texte par son nom de clé, jamais recopié.
const CATALOGUE_CONSOLE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../apps/parent-web/src/i18n/locales/fr.ts");

/** Texte de la console pour une clé FEUILLE de nom unique dans le catalogue (ex. « signupClosed »). */
export function texteConsole(nom) {
  if (!existsSync(CATALOGUE_CONSOLE)) throw new Error(`Catalogue de la console introuvable : ${CATALOGUE_CONSOLE}`);
  const source = readFileSync(CATALOGUE_CONSOLE, "utf8");
  const trouves = [...source.matchAll(new RegExp(`^\\s*${nom}:\\s*"((?:[^"\\\\]|\\\\.)*)",?\\s*$`, "gm"))];
  if (trouves.length !== 1) throw new Error(`Clé « ${nom} » ${trouves.length ? "ambiguë" : "introuvable"} dans le catalogue de la console.`);
  return trouves[0][1].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}
