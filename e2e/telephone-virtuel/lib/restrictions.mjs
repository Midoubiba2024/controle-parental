/**
 * Restrictions réellement en vigueur pour le propriétaire du téléphone (utilisateur 0), lues dans
 * « dumpsys user ». Le reste de cette sortie ne compte pas : Android y écrit aussi les restrictions
 * PAR DÉFAUT des autres types d'utilisateur (un invité n'a ni appels ni SMS).
 */
export function restrictionsEnVigueur(sortie) {
  const lignes = sortie.split(/\r?\n/);
  const debut = lignes.findIndex((l) => /^ {2}UserInfo\{0:/.test(l));
  const suivant = lignes.findIndex((l, i) => i > debut && /^ {0,2}\S/.test(l));
  const bloc = debut < 0 ? [] : lignes.slice(debut + 1, suivant < 0 ? undefined : suivant);
  const titre = bloc.findIndex((l) => /^ {4}Effective restrictions:/.test(l));
  if (titre < 0) throw new Error(`Restrictions illisibles dans « dumpsys user » : ${sortie.slice(0, 400)}`);
  const fin = bloc.findIndex((l, i) => i > titre && !/^ {6}\S/.test(l));
  return bloc.slice(titre + 1, fin < 0 ? undefined : fin).map((l) => l.trim()).filter((r) => r !== "none" && r !== "null");
}
