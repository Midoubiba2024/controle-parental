// Mesure exacte des lignes de code (hors commentaires et lignes vides) et de la taille ajoutée
// au bundle web (minifié et gzip) entre Solution A (@hpke/core) et Solution B (fine couche RFC 9180).

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const racineWeb = path.resolve(__dirname, "..");

function compterLignesUtiles(chemin) {
  const contenu = fs.readFileSync(chemin, "utf-8");
  const lignes = contenu.split(/\r?\n/);
  const utiles = lignes.filter((l) => {
    const t = l.trim();
    return t.length > 0 && !t.startsWith("//");
  });
  return { total: lignes.length, utiles: utiles.length };
}

async function mesurerBundle(entree) {
  const res = await build({
    entryPoints: [path.join(racineWeb, entree)],
    bundle: true,
    minify: true,
    format: "esm",
    target: "es2022",
    write: false,
  });
  const code = res.outputFiles[0].contents;
  const gzip = zlib.gzipSync(code, { level: 9 });
  return {
    octets_minifies: code.length,
    octets_gzip: gzip.length,
  };
}

const rapport = {
  web: {
    solution_A: {
      dependance: "@hpke/core@1.11.0 (+ @hpke/common)",
      lignes_code: compterLignesUtiles(path.join(racineWeb, "src/hpke-solution-a.ts")),
      taille_ajoutee: await mesurerBundle("src/entree-bundle-a.ts"),
    },
    solution_B: {
      dependance: "aucune (WebCrypto natif)",
      lignes_code: compterLignesUtiles(path.join(racineWeb, "src/hpke-solution-b.ts")),
      taille_ajoutee: await mesurerBundle("src/entree-bundle-b.ts"),
    },
    communs: {
      format_binaire: compterLignesUtiles(path.join(racineWeb, "src/format-binaire.ts")),
      messagerie_preuve: compterLignesUtiles(path.join(racineWeb, "src/messagerie-preuve.ts")),
      stockage_idb: compterLignesUtiles(path.join(racineWeb, "src/stockage-idb.ts")),
    },
  },
};

console.log(JSON.stringify(rapport, null, 2));
