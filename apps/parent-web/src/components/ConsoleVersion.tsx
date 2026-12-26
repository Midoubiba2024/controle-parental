// LOT 24 — « Version 312, sortie le 10 décembre 2026 à 23:40 » : numéro de publication et date d'édition
// (heure du commit construit par la CI, en heure locale). En pied du menu latéral et dans
// Réglages. Version de développement : pas de date.
import { useI18n } from "../i18n";
import { APP_BUILD, APP_BUILT_AT } from "../lib/appUpdate";

const RELEASE_DAY = { day: "numeric", month: "long", year: "numeric" } as const;

export function useConsoleVersionLabel(): string {
  const { t, fmt } = useI18n();
  if (!APP_BUILD) return t("dashboard.consoleVersionDev");
  if (!APP_BUILT_AT) return t("dashboard.consoleVersion", { build: APP_BUILD });
  return t("dashboard.consoleVersionDated", {
    build: APP_BUILD,
    date: fmt.date(APP_BUILT_AT, RELEASE_DAY),
    time: fmt.time(APP_BUILT_AT, { hour: "2-digit", minute: "2-digit" }),
  });
}

/**
 * LOT 31 — le numéro là où on le voit sans rien ouvrir :
 *   - « Version 312 » en tête de la ligne de date (téléphone, tablette) et à la connexion ;
 *   - avec `released`, dans le menu sous « Console parent » : « Version 312 » puis
 *     « sortie le 10 décembre 2026 » (demande du parent du 25/12/2026).
 * Rien dans une construction locale, sans numéro (le pied du menu dit « version de
 * développement »).
 */
export function ConsoleVersionShort({ released = false, className }: { released?: boolean; className?: string }) {
  const { t, fmt } = useI18n();
  if (!APP_BUILD) return null;
  return (
    <span className={className} data-testid="console-version-court">
      <span>{t("dashboard.consoleVersion", { build: APP_BUILD })}</span>
      {released && APP_BUILT_AT && <>{" "}<span>{t("dashboard.consoleReleased", { date: fmt.date(APP_BUILT_AT, RELEASE_DAY) })}</span></>}
    </span>
  );
}
