// LOT 24 — « Console v312 · 10/12/2026 23:40 » : numéro de publication et date d'édition
// (heure du commit construit par la CI, en heure locale). En pied du menu latéral, en haut
// de la Vue d'ensemble et dans Réglages. Version de développement : pas de date.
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
