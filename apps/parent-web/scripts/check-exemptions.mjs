#!/usr/bin/env node
/* =============================================================================
   LOT 13a, revue V10 — La jauge « Aujourd'hui » de la console reprend les
   exclusions FIXES du téléphone (exécuté en CI via npm run check:devices).

   Lit apps/child-android/.../enforce/SystemExemptions.kt, extrait les ensembles
   TELEPHONY, EMERGENCY_FIXED et SYSTEM_CORE (littéraux "…" de chaque
   `val NOM = setOf(...)`), ajoute le paquet de l'appli enfant, puis compare à
   NOT_COUNTED_SYSTEM_PACKAGES de src/lib/rules.ts et à app.not_counted_package
   du serveur (lus par expression régulière,
   sans importer de TypeScript). Échoue si un paquet manque d'un côté ou de
   l'autre. Les exclusions résolues sur l'appareil (composeur, lanceur par
   défaut, gestionnaires d'urgence du système) ne sont pas vérifiables ici.
   Sans dépendance.
   ============================================================================= */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(webRoot, "..", "..");
const KOTLIN = join(repoRoot, "apps/child-android/app/src/main/java/fr/controleparental/child/enforce/SystemExemptions.kt");
const TS = join(webRoot, "src/lib/rules.ts");
const MIGRATIONS = join(repoRoot, "supabase/migrations");
const SELF_PACKAGES = ["fr.controleparental.child", "fr.coconfamilial.enfant"];
const KOTLIN_SETS = ["TELEPHONY", "EMERGENCY_FIXED", "SYSTEM_CORE"];

const rel = (p) => relative(repoRoot, p);
const errors = [];

/** Retire les commentaires // et /* … *\/ (hors chaînes) : un paquet commenté ne compte pas. */
function stripComments(src) {
  let out = "";
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j;
    } else if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 1;
      out += " ";
    } else {
      out += c;
    }
  }
  return out;
}

const literals = (body) => [...body.matchAll(/"([^"\\]*)"/g)].map((m) => m[1]);

function read(path) {
  try {
    return stripComments(readFileSync(path, "utf8"));
  } catch (e) {
    console.error(`✗ exemptions : lecture impossible de ${rel(path)} (${e.code ?? e.message})`);
    process.exit(1);
  }
}

// --- Côté téléphone (Kotlin) ---------------------------------------------------
const kt = read(KOTLIN);
const phone = new Map(); // paquet → ensemble Kotlin d'origine
for (const name of KOTLIN_SETS) {
  const m = kt.match(new RegExp(`\\bval\\s+${name}\\s*=\\s*setOf\\(([^)]*)\\)`));
  if (!m) { errors.push(`${rel(KOTLIN)} : ensemble « val ${name} = setOf(...) » introuvable`); continue; }
  const pkgs = literals(m[1]);
  if (pkgs.length === 0) errors.push(`${rel(KOTLIN)} : ensemble ${name} vide`);
  for (const p of pkgs) phone.set(p, name);
}
for (const p of SELF_PACKAGES) phone.set(p, "appli enfant");

// --- Côté console (TypeScript) ------------------------------------------------
const ts = read(TS);
const tm = ts.match(/\bNOT_COUNTED_SYSTEM_PACKAGES\b[^=]*=\s*\[([^\]]*)\]/);
if (!tm) errors.push(`${rel(TS)} : liste NOT_COUNTED_SYSTEM_PACKAGES introuvable`);
const web = new Set(tm ? literals(tm[1]) : []);

// --- Comparaison ----------------------------------------------------------------
if (tm && phone.size > 0) {
  for (const [p, from] of phone) {
    if (!web.has(p)) {
      errors.push(`« ${p} » (${from}, SystemExemptions.kt) manque dans NOT_COUNTED_SYSTEM_PACKAGES : la jauge le compterait alors que le téléphone ne le compte pas`);
    }
  }
  for (const p of web) {
    if (!phone.has(p)) {
      errors.push(`« ${p} » (NOT_COUNTED_SYSTEM_PACKAGES) n'est dans aucun ensemble fixe de SystemExemptions.kt (${KOTLIN_SETS.join(", ")}) : la jauge l'exclurait alors que le téléphone peut le compter`);
    }
  }
}

// --- Côté serveur (SQL, 0119) : temps relevé avant un nouvel appairage ------------
// La DERNIÈRE migration qui définit la fonction fait foi.
const sqlFile = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()
  .filter((f) => readFileSync(join(MIGRATIONS, f), "utf8").includes("function app.not_counted_package(")).pop();
const sql = sqlFile ? readFileSync(join(MIGRATIONS, sqlFile), "utf8") : "";
const sm = sql.match(/function app\.not_counted_package\([^]*?array\[([^\]]*)\]/);
if (!sm) errors.push("supabase/migrations : fonction app.not_counted_package introuvable");
else {
  const server = new Set([...sm[1].matchAll(/'([^']*)'/g)].map((m) => m[1]));
  for (const p of web) if (!server.has(p)) errors.push(`« ${p} » manque dans app.not_counted_package (${sqlFile}) : après un nouvel appairage, le téléphone et la console ne compteraient pas pareil`);
  for (const p of server) if (!web.has(p)) errors.push(`« ${p} » (app.not_counted_package, ${sqlFile}) n'est pas dans NOT_COUNTED_SYSTEM_PACKAGES`);
}

if (errors.length) {
  errors.forEach((e) => console.error(`✗ exemptions : ${e}`));
  console.error(`\n${errors.length} écart(s) entre ${rel(TS)} et ${rel(KOTLIN)}.`);
  process.exit(1);
}
console.log(`✓ exemptions : NOT_COUNTED_SYSTEM_PACKAGES = ${KOTLIN_SETS.join(" + ")} + appli enfant = serveur (${phone.size} paquets)`);
