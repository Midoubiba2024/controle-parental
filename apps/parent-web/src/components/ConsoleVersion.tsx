// LOT 24 — « Console v312 · 10/12/2026 23:40 » : numéro de publication et date d'édition
// (heure du commit construit par la CI, en heure locale). En pied du menu latéral et dans
// Réglages. Version de développement : pas de date.
import { useI18n } from "../i18n";
import { APP_BUILD, APP_BUILT_AT } from "../lib/appUpdate";

export function useConsoleVersionLabel(): string {
  const { t, fmt } = useI18n();
  if (!APP_BUILD) return t("dashboard.consoleVersionDev");
  if (!APP_BUILT_AT) return t("dashboard.consoleVersion", { build: APP_BUILD });
  return t("dashboard.consoleVersionDated", {
    build: APP_BUILD,
    date: fmt.date(APP_BUILT_AT, { day: "2-digit", month: "2-digit", year: "numeric" }),
    time: fmt.time(APP_BUILT_AT, { hour: "2-digit", minute: "2-digit" }),
  });
}

/**
 * LOT 31 — le numéro COURT, sans date, là où on le voit sans rien ouvrir :
 *   - « Console v312 » en tête de la ligne de date (téléphone, tablette) et à la connexion ;
 *   - « v312 » (`bare`) dans le menu de l'ordinateur, juste sous « Console parent ».
 * Toujours rattaché au mot « Console » : l'appli enfant a son propre compteur.
 * Rien dans une construction locale, sans numéro (le pied du menu dit « version de
 * développement »).
 */
export function ConsoleVersionShort({ bare = false, className }: { bare?: boolean; className?: string }) {
  const { t } = useI18n();
  if (!APP_BUILD) return null;
  return (
    <span className={className} data-testid="console-version-court">
      {t(bare ? "dashboard.consoleVersionBare" : "dashboard.consoleVersion", { build: APP_BUILD })}
    </span>
  );
}
