import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { I18nProvider, initI18n } from "./i18n";
import { initAppearance } from "./lib/theme";
import { startAppUpdateWatch } from "./lib/appUpdate";
import { hasDirtyInput, installInputGuard, onInputSettled } from "./lib/inputGuard";
import { hasReloadHold, onReloadHoldReleased } from "./lib/reloadHold";
import "./styles.css";

// LOT 18 (#42), LOT 35 — Mise à jour automatique de la console, même déjà ouverte : jamais
// pendant une saisie en cours (brouillon gardé), un formulaire modifié, un écran retenu
// (code affiché une seule fois, inscription MFA, zone en édition), un SOS que l'on suit
// encore, ni sans réseau. Code d'une page disparu après une publication : Dashboard.
installInputGuard();
startAppUpdateWatch({
  isDirty: hasDirtyInput,
  isHeld: hasReloadHold,
  onSettled: (fn) => { onInputSettled(fn); onReloadHoldReleased(fn); },
});

// Palette et mode (déjà posés par le script d'index.html) : theme-color et
// polices de l'identité choisie (chargées à la demande, hors Cocon).
initAppearance();

// La langue (et son catalogue, chargé paresseusement hors français) est résolue
// AVANT le premier rendu : pas de flash de texte dans une autre langue.
void initI18n().finally(() => {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <I18nProvider>
        <App />
      </I18nProvider>
    </React.StrictMode>,
  );
});
