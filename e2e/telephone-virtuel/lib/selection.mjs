// Choix des étapes à jouer : le parcours complet, ou un essai PARTIEL demandé par la variable
// SCENARIOS (docs/16-TELEPHONE-VIRTUEL.md, § 1). Sans accès au téléphone : essayé par
// `node --test e2e/telephone-virtuel/essais/selection.test.mjs`.

/** Forme de comparaison d'un nom : « S11:jeune enfant » et « s11:jeune-enfant » sont le même. */
const cle = (texte) => texte.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, "-");

/**
 * @param parcours   suite d'étapes : un scénario, ou [scénario, "temps"] quand il se joue en plusieurs temps
 * @param prealables raccourcis (« lea », « hugo ») : ce qu'il faut jouer avant un scénario isolé ;
 *                   ou un scénario et ceux qu'il amène avec lui (« s10 »)
 * @param demande    « lea,S10 », « S00,S01,S25:accord,S10 »… ; vide = parcours complet
 * @returns toutes : les étapes du parcours ; etapes : celles à jouer, TOUJOURS dans l'ordre du parcours ;
 *          inconnus : noms demandés qui n'existent pas ; possibles : noms acceptés ; partiel : la demande, ou null
 */
export function choisirEtapes(parcours, prealables, demande = "") {
  const toutes = parcours.map((e) => (Array.isArray(e) ? { scenario: e[0], phase: e[1] } : { scenario: e, phase: undefined }));
  const noms = (e) => [cle(e.scenario.id), ...(e.phase ? [cle(`${e.scenario.id}:${e.phase}`)] : [])];
  const demandes = demande.split(",").map(cle).filter(Boolean).flatMap((d) => (prealables[d] ?? [d]).map(cle));
  return {
    toutes,
    etapes: toutes.filter((e) => !demandes.length || noms(e).some((n) => demandes.includes(n))),
    inconnus: demandes.filter((d) => !toutes.some((e) => noms(e).includes(d))),
    possibles: [...new Set([...Object.keys(prealables), ...toutes.flatMap(noms)])],
    partiel: demandes.length ? demande.trim() : null,
  };
}

/**
 * Essai partiel d'un scénario en plusieurs temps : les vérifications d'un temps NON demandé ne sont
 * pas des échecs. Celles d'un scénario interrompu, ou jamais joué, restent « non exécutées ».
 */
export function horsDemande(resultats, { toutes, etapes }, joues, pannes) {
  const incomplets = new Set(toutes.filter((e) => !etapes.includes(e)).map((e) => e.scenario.id));
  return resultats.filter((r) => r.statut === "non_execute" && incomplets.has(r.scenario) && joues.has(r.scenario) && !pannes.has(r.scenario));
}
