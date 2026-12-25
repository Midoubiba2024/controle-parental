/**
 * Fuseau où il est à peu près midi maintenant. Les pages écrivent « à 14:05 », mais « hier à 23:50 »
 * ou « le 26 déc. à 00:10 » de part et d'autre de minuit : à l'heure de Paris, un essai lancé tard
 * le soir échouait sans défaut. À midi, une heure passée ou à venir reste celle du jour, quelle que
 * soit l'heure à laquelle l'essai tourne. (« Etc/GMT-3 » est en avance de 3 h : signe inversé.)
 */
export function fuseauDeMidi(maintenant = new Date()) {
  const avance = 12 - maintenant.getUTCHours();
  return avance === 0 ? "Etc/GMT" : `Etc/GMT${avance > 0 ? "-" : "+"}${Math.abs(avance)}`;
}
