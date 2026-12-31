#!/usr/bin/env node
// Fabrique les listes de sites par catégorie embarquées dans l'application enfant.
//
//   git clone https://github.com/StevenBlack/hosts /chemin/hosts     (à la révision de sources.json)
//   node apps/child-android/listes-sites/generer.mjs /chemin/hosts
//
// Entrées : sources.json (listes publiques, révision figée), base/<catégorie>.txt (tenues à
// la main), jamais-bloques.txt (garde-fou), et les adresses protégées lues dans le code Kotlin.
// Sorties : app/src/main/resources/listes-sites/<catégorie>.bin (empreintes) et
// apps/parent-web/src/lib/filterLists.ts (nombre de sites, affiché au parent).
//
// FORMAT .bin (gros-boutiste) : « LDS1 », nombre d'entrées (32 bits), puis les empreintes
// FNV-1a 64 bits des domaines, triées par ordre croissant (signé). Lu par DomainPrints.kt.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ICI = dirname(fileURLToPath(import.meta.url));
const KOTLIN = join(ICI, "../app/src/main/java/fr/controleparental/child/filter");
const SORTIE = join(ICI, "../app/src/main/resources/listes-sites");
const CONSOLE = join(ICI, "../../parent-web/src/lib/filterLists.ts");
const ADRESSES = new Set(["0.0.0.0", "127.0.0.1", "::", "::1"]);

export const CATEGORIES = [
  "adult", "violence", "gambling", "drugs", "weapons", "hate",
  "dating", "social", "ai_assistants", "piracy", "malware", "ads_trackers",
];

/** Nom de domaine nu (mêmes règles que DomainRules.normalizeRule), ou null. */
export function normaliser(brut) {
  let h = brut.trim().toLowerCase().replace(/^\*\./, "").replace(/\.+$/, "");
  if (h.startsWith("www.") && h.indexOf(".", 4) > 0) h = h.slice(4);
  if (h.length > 253 || !h.includes(".") || /^[\d.]+$/.test(h)) return null;
  return h.split(".").every((e) => /^[a-z0-9_-]{1,63}$/.test(e)) ? h : null;
}

/** Un domaine par ligne, ou format « hosts » ; « # » commence un commentaire. */
export function lire(texte) {
  const s = new Set();
  for (const ligne of texte.split("\n")) {
    const mots = ligne.split("#")[0].trim().split(/\s+/).filter(Boolean);
    const noms = ADRESSES.has(mots[0]) ? mots.slice(1) : mots.length === 1 ? mots : [];
    for (const n of noms) { const d = normaliser(n); if (d) s.add(d); }
  }
  return s;
}

/** Le domaine et tous ses parents : a.b.fr → a.b.fr, b.fr. */
const suffixes = (d) => { const e = d.split("."); return e.slice(0, -1).map((_, i) => e.slice(i).join(".")); };
const couvert = (ensemble, d) => suffixes(d).some((s) => ensemble.has(s));

/** Retire les sous-domaines déjà couverts par leur domaine. */
export const reduire = (s) => new Set([...s].filter((d) => !suffixes(d).slice(1).some((p) => s.has(p))));

/** Entrées importées sans risque : ni couvertes par le garde-fou, ni couvrant une adresse protégée. */
export function assainir(importes, garde, proteges) {
  const interdits = new Set([...proteges].flatMap(suffixes));
  return new Set([...importes].filter((d) => !couvert(garde, d) && !interdits.has(d) && !/\.(gov|edu|mil)$/.test(d)));
}

export function empreinte(d) {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < d.length; i++) h = BigInt.asUintN(64, (h ^ BigInt(d.charCodeAt(i))) * 0x100000001b3n);
  return BigInt.asIntN(64, h);
}

export function encoder(domaines) {
  const e = [...new Set([...domaines].map(empreinte))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const b = Buffer.alloc(8 + 8 * e.length);
  b.write("LDS1", 0, "latin1");
  b.writeInt32BE(e.length, 4);
  e.forEach((v, i) => b.writeBigInt64BE(v, 8 + 8 * i));
  return b;
}

/** Noms de domaine cités dans une déclaration du code Kotlin (sources de vérité du téléphone). */
function citesDans(fichier, ...declarations) {
  const src = readFileSync(join(KOTLIN, fichier), "utf8");
  return declarations.flatMap((d) => {
    const debut = src.indexOf(d);
    if (debut < 0) throw new Error(`« ${d} » introuvable dans ${fichier}`);
    const noms = [...src.slice(debut, src.indexOf("\n    )", debut)).matchAll(/"([a-z0-9.-]+\.[a-z]{2,})"/g)].map((m) => m[1]);
    if (!noms.length) throw new Error(`aucun domaine lu pour « ${d} »`);
    return noms;
  });
}

function principal() {
  const depot = process.argv[2];
  const sources = JSON.parse(readFileSync(join(ICI, "sources.json"), "utf8"));
  if (!depot || !existsSync(join(depot, ".git"))) throw new Error("Usage : generer.mjs <clone de StevenBlack/hosts>");
  const rev = execFileSync("git", ["-C", depot, "rev-parse", "HEAD"], { windowsHide: true, encoding: "utf8" }).trim();
  if (rev !== sources.revision) throw new Error(`Révision ${rev} ≠ ${sources.revision} (sources.json).`);

  const garde = lire(readFileSync(join(ICI, "jamais-bloques.txt"), "utf8"));
  const proteges = new Set([
    ...citesDans("DomainLists.kt", "val INVIOLABLE", "val ESSENTIAL", "val YOUTUBE_HOSTS", "val COMPANIONS"),
    ...["google.com", "google.fr", "bing.com", "duckduckgo.com", "search.brave.com", "ecosia.org", "qwant.com", "youtube.com"],
  ]);

  mkdirSync(SORTIE, { recursive: true });
  const nombres = {};
  for (const c of CATEGORIES) {
    const importes = new Set((sources.categories[c] ?? []).flatMap((s) => [...lire(readFileSync(join(depot, s.chemin), "utf8"))]));
    const base = lire(readFileSync(join(ICI, `base/${c}.txt`), "utf8"));
    const total = reduire(new Set([...base, ...assainir(importes, garde, proteges)]));
    writeFileSync(join(SORTIE, `${c}.bin`), encoder(total));
    nombres[c] = total.size;
    console.log(`${c.padEnd(13)} ${String(total.size).padStart(6)} sites`);
  }
  writeFileSync(CONSOLE, `// FICHIER GÉNÉRÉ par apps/child-android/listes-sites/generer.mjs — ne pas modifier à la main.
// Nombre de sites connus par catégorie dans l'application enfant (listes du ${sources.date}).
import type { FilterCategory } from "./types";

export const FILTER_LIST_DATE = "${sources.date}";
export const FILTER_LIST_SIZES: Readonly<Record<FilterCategory, number>> = {
${CATEGORIES.map((c) => `  ${c}: ${nombres[c]},`).join("\n")}
};
`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) principal();
