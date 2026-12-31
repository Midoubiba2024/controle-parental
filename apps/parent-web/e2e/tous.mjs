#!/usr/bin/env node
/* =============================================================================
   Lance TOUS les parcours Playwright de la console.
                                        npm run e2e:tous
                                        npm run e2e:tous -- alerts effacer
   Un parcours = un fichier e2e/<sujet>.mjs autonome : il construit la console,
   simule le réseau (e2e/fixtures.mjs), affiche une ligne « ✓ … » ou « OK … » par contrôle
   réussi et sort avec un code non nul s'il échoue. Sans aucune de ces lignes, il est en échec.
   Un nouveau fichier est pris en compte tout seul : rien à ajouter dans
   package.json ni dans la CI. Ne sont pas des parcours : fixtures.mjs (données),
   visual.mjs (captures de référence, lancé à part) et ce fichier. Un module
   partagé entre parcours se range dans e2e/lib/ (les sous-dossiers ne sont pas lus).

   Plusieurs parcours tournent en même temps (E2E_PARALLELE, sinon selon le nombre
   de processeurs) ; chacun prend un port libre (preview, strictPort: false) et
   construit dans son propre dossier. Le journal de chaque parcours est affiché
   d'un bloc quand il se termine. Tous sont lancés même si l'un échoue ; le bilan
   est à la fin. Avec E2E_CAPTURES=<dossier>, chaque parcours écrit ses captures
   dans <dossier>/<sujet>/ (données fictives).
   ============================================================================= */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
const PAS_DES_PARCOURS = new Set(["fixtures", "visual", "tous"]);
/** Lancé en premier : il attend de vrais délais (plusieurs minutes) sans occuper la machine. */
const LONGS = ["mise-a-jour"];
/** Un parcours bloqué (page qui n'arrive jamais) ne doit pas retenir la CI. */
const DELAI_MAX_MS = 15 * 60_000;

const tous = readdirSync(dir, { withFileTypes: true })
  .filter((f) => f.isFile() && f.name.endsWith(".mjs"))
  .map((f) => f.name.slice(0, -".mjs".length))
  .filter((nom) => !PAS_DES_PARCOURS.has(nom))
  .sort();

// Un fichier mal nommé (.js, .ts…) ne serait jamais lancé : on le refuse au lieu de l'ignorer.
const intrus = readdirSync(dir, { withFileTypes: true }).filter((f) => f.isFile() && !f.name.startsWith(".") && !f.name.endsWith(".mjs"));
if (intrus.length) {
  console.error(`Fichier(s) jamais lancé(s) dans e2e/ : ${intrus.map((f) => f.name).join(", ")}. Un parcours s'appelle <sujet>.mjs.`);
  process.exit(2);
}

const demandes = process.argv.slice(2);
const inconnus = demandes.filter((nom) => !tous.includes(nom));
if (inconnus.length) {
  console.error(`Parcours inconnu(s) : ${inconnus.join(", ")}. Parcours présents : ${tous.join(", ")}.`);
  process.exit(2);
}
const choisis = demandes.length ? tous.filter((nom) => demandes.includes(nom)) : tous;
if (!choisis.length) {
  console.error("Aucun parcours trouvé dans e2e/ : rien n'a été vérifié.");
  process.exit(2);
}

const demande = Number.parseInt(process.env.E2E_PARALLELE ?? "", 10);
const enParallele = demande > 0 ? demande : Math.max(1, Math.min(3, availableParallelism() - 1));
const base = process.env.E2E_CAPTURES ? resolve(process.env.E2E_CAPTURES) : null;
const trait = "=".repeat(78);

/** Ne viser que les parcours lancés ici, tant que leur processus existe. */
const enCours = new Set();
function arreter(enfant) {
  if (!enCours.has(enfant) || !enfant.pid || enfant.exitCode !== null || enfant.signalCode !== null) return;
  if (process.platform === "win32") {
    // Synchrone pour que Ctrl-C ne ferme pas le lanceur avant la fin de taskkill.
    spawnSync("taskkill.exe", ["/PID", String(enfant.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } else {
    try { process.kill(-enfant.pid, "SIGKILL"); } catch { /* déjà terminé */ }
  }
}

for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(s, () => {
    for (const enfant of enCours) arreter(enfant);
    process.exit(130);
  });
}

/** Lance un parcours ; rend sa durée et, s'il a échoué, la raison. */
function lancer(nom) {
  // Le navigateur ne joint que cette machine : une requête qui échappe aux réponses simulées
  // échoue aussitôt, au lieu de partir vers une vraie adresse (le port 9 n'écoute pas).
  const coupe = "http://127.0.0.1:9";
  const env = {
    ...process.env, http_proxy: coupe, https_proxy: coupe, HTTP_PROXY: coupe, HTTPS_PROXY: coupe,
    no_proxy: "127.0.0.1,localhost", NO_PROXY: "127.0.0.1,localhost",
  };
  if (base) {
    // Deux noms de variable cohabitent dans les parcours existants.
    env.E2E_CAPTURES = env.SHOTS_DIR = join(base, nom);
    mkdirSync(env.E2E_CAPTURES, { recursive: true });
  }
  return new Promise((fini) => {
    const debut = Date.now();
    const journal = [];
    let delaiDepasse = false;
    // Sous Windows, un groupe détaché ouvre une nouvelle console malgré windowsHide.
    const enfant = spawn(process.execPath, [join(dir, `${nom}.mjs`)], {
      cwd: resolve(dir, ".."), env, stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32", windowsHide: true,
    });
    enCours.add(enfant);
    const minuteur = setTimeout(() => {
      delaiDepasse = true;
      arreter(enfant);
    }, DELAI_MAX_MS);
    enfant.stdout.on("data", (d) => journal.push(d));
    enfant.stderr.on("data", (d) => journal.push(d));
    const terminer = (raison) => {
      clearTimeout(minuteur);
      enCours.delete(enfant);
      const secondes = Math.round((Date.now() - debut) / 1000);
      console.log(`\n${trait}\n${raison ? "✗" : "✓"} ${nom} (${secondes} s)${raison ? ` — ${raison}` : ""}\n${trait}`);
      process.stdout.write(Buffer.concat(journal));
      fini({ nom, secondes, raison });
    };
    enfant.once("error", (e) => terminer(e.message));
    enfant.once("close", (code, signal) => terminer(
      delaiDepasse ? `arrêté après ${DELAI_MAX_MS / 60_000} min`
        : signal ? `interrompu (${signal})`
          : code !== 0 ? `code ${code}`
            : /^\s*(✓|OK\s)/m.test(Buffer.concat(journal).toString()) ? null : "aucun contrôle (aucune ligne « ✓ » ou « OK »)"));
  });
}

console.log(`${choisis.length} parcours, ${enParallele} à la fois : ${choisis.join(", ")}`);
const attente = [...choisis.filter((n) => LONGS.includes(n)), ...choisis.filter((n) => !LONGS.includes(n))];
const bilan = [];
await Promise.all(Array.from({ length: enParallele }, async () => {
  for (let nom = attente.shift(); nom; nom = attente.shift()) bilan.push(await lancer(nom));
}));

console.log(`\n${trait}\nBilan : ${bilan.length} parcours\n${trait}`);
for (const { nom, secondes, raison } of bilan.sort((a, b) => a.nom.localeCompare(b.nom))) {
  console.log(`${raison ? "✗" : "✓"} ${nom.padEnd(24)} ${String(secondes).padStart(4)} s${raison ? `   ${raison}` : ""}`);
}
const echecs = bilan.filter((b) => b.raison);
if (echecs.length) {
  console.error(`\n${echecs.length} parcours en échec : ${echecs.map((b) => b.nom).join(", ")}.`);
  process.exitCode = 1; // process.exit() couperait la fin du journal
} else console.log("\n✓ Tous les parcours sont passés.");
