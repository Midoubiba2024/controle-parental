#!/usr/bin/env node
// LOT 35 — Notifications de la console (src/sw/sw.ts), sans navigateur : des messages
// presque simultanés s'affichent dans leur ordre d'arrivée (npm run test:logic).
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "logic-notifications-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

const EPISODE = "11111111-2222-3333-4444-555555555555";
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Service worker chargé dans un faux navigateur ; `lectures` : durée de chaque lecture de la langue. */
let copies = 0;
async function serviceWorker(lectures) {
  const ecouteurs = {};
  const affichees = new Map();   // une étiquette = une notification à l'écran
  Object.assign(globalThis, {
    __PUSH_MESSAGES__: { fr: { fallbackName: "votre enfant", title: { sos: "SOS de {name}", sos_ended: "SOS de {name} terminé" }, body: "", sosBody: "", genericTitle: "Nouvelle alerte", testTitle: "Essai", testBody: "" } },
    __DEFAULT_LOCALE__: "fr",
    caches: { open: async () => ({ match: async () => { const ms = lectures.shift() ?? 0; if (ms < 0) throw new Error("lecture impossible"); await pause(ms); return undefined; } }) },
    self: {
      addEventListener: (type, fn) => { ecouteurs[type] = fn; },
      registration: { scope: "http://local/", showNotification: async (titre, o) => {
        if (titre.includes("illisible")) throw new Error("affichage refusé");
        affichees.set(o.tag, titre);
      } },
    },
  });
  const { outputText } = ts.transpileModule(readFileSync(join(root, "src/sw/sw.ts"), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } });
  const fichier = join(work, `sw-${++copies}.mjs`);
  writeFileSync(fichier, outputText);
  await import(pathToFileURL(fichier).href);
  /** Reçoit un message ; rend la promesse que le navigateur attend avant d'arrêter le service worker. */
  const recevoir = (message) => {
    let fin;
    ecouteurs.push({ data: { json: () => message }, waitUntil: (p) => { fin = p; } });
    return fin;
  };
  return { recevoir, affichees };
}
const sos = (type) => ({ kind: "alert", type, episode: EPISODE, child_name: "Léa" });

test("« SOS » puis « SOS terminé » presque ensemble : « SOS terminé » reste affiché", async () => {
  const { recevoir, affichees } = await serviceWorker([40, 0]);   // la première lecture traîne
  await Promise.all([recevoir(sos("sos")), recevoir(sos("sos_ended"))]);
  assert.deepEqual([...affichees.values()], ["SOS de Léa terminé"]);
});

test("une notification refusée par le navigateur n'empêche pas les suivantes", async () => {
  const { recevoir, affichees } = await serviceWorker([]);
  const refusee = recevoir({ ...sos("sos"), child_name: "illisible" });
  const suivante = recevoir(sos("sos"));
  await assert.rejects(refusee);
  await suivante;
  assert.deepEqual([...affichees.values()], ["SOS de Léa"]);
});
