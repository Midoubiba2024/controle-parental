// Arrêts brutaux de l'application enfant, lus dans le journal système enregistré pendant tout
// l'essai. Android relance aussitôt le service : sans ce contrôle, un plantage bref passerait
// inaperçu. Essayé par `node --test e2e/telephone-virtuel/essais/arrets.test.mjs`.

/** @returns une ligne lisible par arrêt : heure, puis l'erreur et l'endroit du code. */
export function arretsBrutaux(journalSysteme, appli) {
  const lignes = journalSysteme.split("\n");
  const arrets = [];
  for (const [i, ligne] of lignes.entries()) {
    const heure = ligne.slice(0, 18);
    if (/ F\/DEBUG\b/.test(ligne) && ligne.includes(`>>> ${appli} <<<`)) arrets.push(`${heure} : arrêt dans du code natif`);
    const java = /E\/AndroidRuntime\(\s*(\d+)\): Process: (\S+), PID/.exec(ligne);
    if (java?.[2] !== appli) continue;
    const suite = lignes.slice(i + 1, i + 40).filter((l) => l.includes("AndroidRuntime(") && l.includes(`${java[1]}): `)).map((l) => l.slice(l.indexOf("): ") + 3).trim());
    const endroit = suite.find((l) => l.startsWith("at fr.controleparental."));
    arrets.push(`${heure} : ${(suite[0] ?? "erreur illisible").slice(0, 200)}${endroit ? `, ${endroit}` : ""}`);
  }
  return [...new Set(arrets)];
}
