#!/usr/bin/env node
/* =============================================================================
   Lot A10 — Contrôle automatique : chaque bouton de l'application parent a une
   explication non vide dans `buttonHelp` (src/i18n/locales/fr.ts).
   Refuse tout bouton sans explication ou toute clé manquante.
   ============================================================================= */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = mkdtempSync(join(tmpdir(), "check-button-help-"));
process.on("exit", () => rmSync(tmp, { recursive: true, force: true }));

async function loadTs(rel) {
  const out = join(tmp, `${rel.replace(/[\\/]/g, "_")}.mjs`);
  writeFileSync(out, ts.transpileModule(readFileSync(join(root, rel), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText);
  return import(pathToFileURL(out).href);
}

const fr = (await loadTs("src/i18n/locales/fr.ts")).default;
const { helpKeyForButton } = await loadTs("src/lib/buttonHelp.ts");

const items = fr.buttonHelp?.items ?? {};
assert.ok(Object.keys(items).length >= 40, "catalogue buttonHelp.items trop court");
for (const [key, text] of Object.entries(items)) {
  assert.equal(typeof text, "string", `buttonHelp.items.${key} doit être un texte`);
  assert.ok(text.trim().length >= 15, `buttonHelp.items.${key} trop court : « ${text} »`);
}
assert.ok(typeof fr.buttonHelp?.generic === "string" && fr.buttonHelp.generic.includes("{label}"),
  "buttonHelp.generic doit contenir {label}");

// Vérifie que chaque bouton clé de l'application parent résout une explication dédiée.
const SAMPLES = [
  "Accueil", "Alertes", "Temps d’écran", "Applications", "Appels",
  "Règles & pauses", "Internet & sites", "Position & trajets", "Urgence SOS", "Bien-être",
  "Demandes", "Messagerie", "Famille", "Vie privée", "Réglages",
  "Actualiser", "Déconnexion", "Verrouiller l’écran maintenant", "Bloquer le téléphone",
  "Débloquer le téléphone", "Mettre en pause", "Reprendre", "Faire sonner",
  "Arrêter la sonnerie", "Mettre tout le monde en pause", "Demander la position",
  "Envoyer", "Tout marquer comme lu", "Sélectionner", "Tout effacer…", "Enregistrer",
  "Approuver", "Refuser", "Ouvrir la page",
];
for (const label of SAMPLES) {
  const key = helpKeyForButton({ label });
  assert.notEqual(key, "generic", `bouton sans explication dédiée : « ${label} »`);
  assert.ok(items[key] && items[key].trim().length > 0, `texte manquant pour ${key} (« ${label} »)`);
}
// Même un bouton spécifique ou dynamique ne reste jamais sans explication.
assert.equal(helpKeyForButton({ label: "Bouton particulier" }), "generic");

console.log(`✓ button-help : ${Object.keys(items).length} explications dédiées, ${SAMPLES.length} boutons contrôlés.`);
