#!/usr/bin/env node
// LOT 13c — Contrôle rapide (sans émulateur) : chaque notification de l'appli enfant a son
// propre numéro (voir lib/notifications.mjs). Usage : node garde-fous-notifications.mjs [racine des sources]
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inventaireNotifications } from "./lib/notifications.mjs";

const ici = dirname(fileURLToPath(import.meta.url));
const racine = resolve(process.argv[2] || resolve(ici, "../../apps/child-android/app/src/main/java"));
const { numeros, doublons } = inventaireNotifications(racine);
for (const n of numeros.sort((a, b) => a.valeur - b.valeur)) console.log(`   ${String(n.valeur).padStart(5)}${n.plage > 1 ? `…${n.valeur + n.plage - 1}` : "     "}  ${n.nom}  (${n.fichier})`);
for (const d of doublons) console.log(`::error title=Numéro de notification partagé::${d} — l'une remplacerait ou effacerait l'autre chez l'enfant.`);
if (!numeros.length) { console.log("::error::Aucun numéro de notification trouvé : contrôle inopérant."); process.exit(1); }
console.log(doublons.length ? `${doublons.length} conflit(s).` : `${numeros.length} numéros de notification, tous distincts.`);
process.exit(doublons.length ? 1 : 0);
