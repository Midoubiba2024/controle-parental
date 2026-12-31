import { defineConfig, type Plugin } from "vite";
import { zipSync } from "fflate";
import react from "@vitejs/plugin-react";
import { build as esbuildBuild, transform as esbuildTransform } from "esbuild";
import { readdirSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Précharge la police de TEXTE (Figtree, sous-ensemble latin) : sans cela, le
 * navigateur ne la découvre qu'après avoir analysé la CSS → texte affiché d'abord
 * en police système (font-display: swap), puis saut visuel. Le fichier haché est
 * retrouvé dans le bundle au moment du build ; chemin RELATIF (base "./").
 */
function preloadTextFont(): Plugin {
  return {
    name: "preload-text-font",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const file = Object.keys(ctx.bundle ?? {}).find((f) => /figtree-latin-wght-normal.*\.woff2$/.test(f));
        if (!file) return [];
        return [{
          tag: "link",
          attrs: { rel: "preload", as: "font", type: "font/woff2", href: `./${file}`, crossorigin: "" },
          injectTo: "head",
        }];
      },
    },
  };
}

/**
 * LOT 14 — Service worker des notifications (src/sw/sw.ts → sw.js, à la racine
 * du site, nom stable). Construit À PART, en un seul fichier classique (pas de
 * module : compatible avec tous les navigateurs qui savent recevoir un push).
 * Les textes des notifications viennent du catalogue i18n : la section `push`
 * de chaque langue est injectée à la construction (aucun texte en dur).
 */
const here = dirname(fileURLToPath(import.meta.url));
async function pushMessages(): Promise<Record<string, unknown>> {
  const dir = join(here, "src/i18n/locales");
  const out: Record<string, unknown> = {};
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
    const js = (await esbuildTransform(readFileSync(join(dir, file), "utf8"), { loader: "ts", format: "esm" })).code;
    const mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`) as { default: { push?: unknown } };
    if (mod.default.push) out[file.replace(/\.ts$/, "")] = mod.default.push;
  }
  return out;
}
async function buildServiceWorker(minify: boolean): Promise<string> {
  const res = await esbuildBuild({
    entryPoints: [join(here, "src/sw/sw.ts")], bundle: true, format: "iife", write: false, minify,
    target: "es2019", legalComments: "none",
    define: { __PUSH_MESSAGES__: JSON.stringify(await pushMessages()), __DEFAULT_LOCALE__: JSON.stringify("fr") },
  });
  return res.outputFiles[0].text;
}
function serviceWorker(): Plugin {
  return {
    name: "cp-service-worker",
    // Développement : /sw.js construit à la volée.
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if ((req.url ?? "").split("?")[0] !== "/sw.js") { next(); return; }
        buildServiceWorker(false).then((code) => {
          res.setHeader("Content-Type", "text/javascript; charset=utf-8");
          res.setHeader("Cache-Control", "no-cache");
          res.end(code);
        }).catch(next);
      });
    },
    async generateBundle() {
      this.emitFile({ type: "asset", fileName: "sw.js", source: await buildServiceWorker(true) });
    },
  };
}

/**
 * LOT 18 (#42) — Version de la console : identifiant du commit (GITHUB_SHA en CI,
 * VITE_APP_VERSION pour forcer, « dev » sinon). Injectée dans le code
 * (__APP_VERSION__) ET publiée dans `version.json` à côté de la console : une console
 * déjà ouverte compare les deux chaque minute et se met à jour seule
 * (src/lib/appUpdate.ts). « dev » : jamais de rechargement automatique.
 */
const APP_VERSION = (process.env.VITE_APP_VERSION || process.env.GITHUB_SHA || "dev").trim().slice(0, 64);
/**
 * LOT 24 — Date d'édition REPRODUCTIBLE : VITE_APP_BUILT_AT pour forcer, sinon en CI
 * (GitHub Actions) l'heure du commit construit ; jamais l'horloge locale au hasard.
 * En local : vide (« version de développement »).
 */
function commitTime(): string {
  if (process.env.GITHUB_ACTIONS !== "true") return "";
  try {
    const iso = execSync("git log -1 --format=%cI", { windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return Number.isNaN(Date.parse(iso)) ? "" : new Date(iso).toISOString();
  } catch { return ""; }
}
const APP_BUILT_AT = (process.env.VITE_APP_BUILT_AT || commitTime()).trim();
/**
 * LOT 24 — Numéro de version LISIBLE de la console : numéro d'exécution du workflow de
 * publication (GITHUB_RUN_NUMBER, VITE_APP_BUILD pour forcer), affiché « Console v312 ».
 * L'appli enfant a son PROPRE compteur (« Appli enfant : v295 », numéro d'exécution d'un autre
 * workflow) : les deux ne se comparent pas. Vide hors CI.
 */
const APP_BUILD = (process.env.VITE_APP_BUILD || process.env.GITHUB_RUN_NUMBER || "").trim();
const APP_BUILD_SAFE = /^[0-9]{1,9}$/.test(APP_BUILD) ? APP_BUILD : "";
function versionFile(): Plugin {
  return {
    name: "cp-version-file",
    apply: "build",
    generateBundle() {
      this.emitFile({
        type: "asset", fileName: "version.json",
        source: JSON.stringify({ version: APP_VERSION, build: APP_BUILD_SAFE || null, builtAt: APP_BUILT_AT || null }) + "\n",
      });
    },
  };
}

export default defineConfig({
  // Chemins d'actifs RELATIFS : le build fonctionne aussi bien à la racine d'un
  // domaine qu'à un sous-chemin (ex. GitHub Pages projet : /controle-parental/).
  base: "./",
  plugins: [react(), assistantWindows(), preloadTextFont(), serviceWorker(), versionFile()],
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __APP_BUILT_AT__: JSON.stringify(APP_BUILT_AT),
    __APP_BUILD__: JSON.stringify(APP_BUILD_SAFE),
  },
  server: { port: 5173 },
  build: {
    rollupOptions: {
      output: {
        // Leaflet (carte LOT 3) dans un chunk dédié : meilleur cache et bundle
        // principal allégé (il n'est chargé que pour les vues Localisation/Sécurité).
        manualChunks: (id) => {
          if (id.includes("/node_modules/leaflet/")) return "leaflet";
          // Bibliothèques stables dans des chunks « vendor » (cache long terme).
          // Les aides CommonJS de Rollup vont avec React : sinon elles atterrissent
          // dans le chunk leaflet, que le bundle principal importerait alors
          // STATIQUEMENT (Leaflet téléchargé dès la connexion).
          if (id.includes("commonjsHelpers") || /\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "react";
          if (id.includes("/node_modules/@supabase/")) return "supabase";
          // Catalogue français (source + repli, toujours chargé) dans son propre
          // chunk : les textes évoluent sans invalider le cache du code (LOT 9).
          if (id.endsWith("/src/i18n/locales/fr.ts")) return "i18n-fr";
          return undefined;
        },
      },
    },
  },
});

/** Liste fermée pour que ni adb, ni les APK temporaires, ni les essais ne soient livrés. */
function assistantWindows(): Plugin {
  // Date fixe : la même source donne toujours exactement la même archive.
  const mtime = new Date(2026, 0, 1);
  const archive = () => zipSync(Object.fromEntries(
    ["Activer-ModeRenforce.cmd", "Activer-ModeRenforce.ps1", "LISEZ-MOI.md"].map(name => {
      const source = readFileSync(new URL("../../outils/mode-renforce/" + name, import.meta.url));
      // cmd.exe attend des fins de ligne Windows, que le dépôt n'impose pas.
      const contenu = name.endsWith(".cmd") ? Buffer.from(source.toString("utf8").replace(/\r?\n/g, "\r\n")) : source;
      return [name, [new Uint8Array(contenu), { mtime }]];
    }),
  ));
  return {
    name: "assistant-windows",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "mode-renforce.zip", source: archive() });
    },
    configureServer(server) {
      server.middlewares.use("/mode-renforce.zip", (_req, res) => {
        res.setHeader("Content-Type", "application/zip");
        res.end(archive());
      });
    },
  };
}
