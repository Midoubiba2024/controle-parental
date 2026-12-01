// Ordre d'exécution des scénarios sur le téléphone virtuel. L'ordre compte : chaque
// scénario part de l'état laissé par le précédent (appareil appairé, autorisations…).
import s00 from "./scenarios/s00-preparation.mjs";
import s01 from "./scenarios/s01-appairage.mjs";
import s17 from "./scenarios/s17-garde-fous.mjs";

export const PARCOURS = [s00, s01, s17];
