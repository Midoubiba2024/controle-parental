#!/usr/bin/env node
/* =============================================================================
   LOT 35 — Après une publication : le site sert-il vraiment la version publiée ?
     node scripts/verifier-publication.mjs <adresse du site> <version attendue> [délai en s] [pause en s]

   Les consoles déjà ouvertes se mettent à jour d'après ce que sert le site : si GitHub
   Pages garde l'ancienne version en cache (10 minutes), elles attendent sans rien dire.
   Ce contrôle relit donc le site comme elles le font, avec un paramètre unique (jamais
   une réponse déjà en cache) :
     1. version.json porte la version attendue (identifiant du commit) ;
     2. la page appelle un code d'entrée qui répond, et qui est celui de cette version.
   Il recommence jusqu'au délai (10 minutes), note les en-têtes de cache de chaque
   lecture, puis échoue en disant ce que le site sert encore.
   ============================================================================= */

const [adresse, attendue, delai = "600", pauseEntreEssais = "15"] = process.argv.slice(2);
if (!adresse || !attendue || !(Number(delai) >= 0) || !(Number(pauseEntreEssais) >= 0)) {
  console.error("Utilisation : node scripts/verifier-publication.mjs <adresse du site> <version attendue> [délai en s] [pause en s]");
  process.exit(2);
}
const site = new URL(adresse.endsWith("/") ? adresse : `${adresse}/`);
const REPONSE_MS = 10_000;
const EN_TETES = ["cache-control", "age", "expires", "etag", "last-modified", "x-cache"];

/** Lecture bornée dans le temps ; lève une erreur lisible si le site ne répond pas comme il faut. */
async function lire(url) {
  let reponse, texte;
  try {
    reponse = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(REPONSE_MS) });
    texte = await reponse.text();
  } catch (e) {
    throw new Error(`${url.pathname} ne répond pas (${e.cause?.code ?? e.name})`);
  }
  const cache = EN_TETES.filter((nom) => reponse.headers.has(nom)).map((nom) => `${nom}: ${reponse.headers.get(nom)}`);
  console.log(`  ${url.pathname} : HTTP ${reponse.status} — ${cache.join(" ; ") || "aucun en-tête de cache"}`);
  if (!reponse.ok) throw new Error(`${url.pathname} : HTTP ${reponse.status}`);
  return texte;
}

/** Rend null si le site sert la version attendue, sinon ce qui ne va pas. */
async function defaut(essai) {
  const unique = `${Date.now()}-${essai}`;
  try {
    const fichier = await lire(new URL(`version.json?t=${unique}`, site));
    let version;
    try { version = JSON.parse(fichier).version; } catch { return "version.json est illisible"; }
    if (version !== attendue) return `version.json annonce encore ${version}`;
    const page = await lire(new URL(`?v=${encodeURIComponent(attendue)}&t=${unique}`, site));
    const entree = page.match(/<script[^>]*type="module"[^>]*src="([^"]+)"/)?.[1];
    if (!entree) return "la page n'est pas celle de la console";
    if (!(await lire(new URL(entree, site))).includes(attendue)) return "la page appelle encore le code d'une autre version";
    return null;
  } catch (e) { return e.message; }
}

const fin = Date.now() + Number(delai) * 1_000;
for (let essai = 1; ; essai += 1) {
  console.log(`Essai ${essai} — ${new Date().toISOString()}`);
  const probleme = await defaut(essai);
  if (!probleme) {
    console.log(`OK : ${site.href} sert la version ${attendue}.`);
    break;
  }
  console.log(`  → ${probleme}`);
  if (Date.now() + Number(pauseEntreEssais) * 1_000 > fin) {
    const message = `La version ${attendue} n'est pas en ligne sur ${site.href} après ${delai} s : ${probleme}.`;
    // Affiché en tête de l'exécution dans GitHub Actions.
    console.error(process.env.GITHUB_ACTIONS === "true" ? `::error title=Publication non vérifiée::${message}` : `ÉCHEC : ${message}`);
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, Number(pauseEntreEssais) * 1_000));
}
