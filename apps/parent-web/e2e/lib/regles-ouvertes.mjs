// Page « Règles d'accès » : ses parties s'ouvrent repliées (demande du parent du 27/12/2026).
// Les parcours qui vérifient autre chose que ce rangement les déplient toutes avant le chargement.
export const PARTIES_REGLES = "time categories apps guards schedules file history";

/** À appeler avant d'ouvrir la page : toutes les parties de « Règles d'accès » seront dépliées. */
export async function deplierLesRegles(context) {
  await context.addInitScript((parties) => sessionStorage.setItem("cp.rules.open", parties), PARTIES_REGLES);
}
