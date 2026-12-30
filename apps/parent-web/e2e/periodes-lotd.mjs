#!/usr/bin/env node
/* =============================================================================
   P1 — « Aujourd'hui » par défaut dans les trois onglets du lot D :
   - Internet & sites : journal des sites (modèle partagé + « Tout ») ;
   - Position & trajets : sélecteur de la carte (Aujourd'hui par défaut, aligné
     sur le modèle partagé, avec Récent et flèches) + historique des trajets ;
   - Messagerie : historique de la conversation + applications de messagerie.
   Données 100 % fictives (famille DURAND, Léa).
   ============================================================================= */
import assert from "node:assert/strict";
import { join } from "node:path";
import { creerServeur, demarrer, pause } from "./lib/console-simulee.mjs";
import { capturerPage } from "./lib/capture-page.mjs";

const app = await demarrer({ nom: "periodes-lotd", port: 4203 });
const norm = (list) => list.map((s) => s.replaceAll("\u00A0", " ").trim());
const COMMUNS = ["Aujourd’hui", "Hier", "7 jours", "15 jours", "Ce mois-ci", "30 jours"];

async function repos(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await pause(60);
}

try {
  // 1. Internet & sites : journal des sites
  {
    const { page, erreurs, fermer } = await app.ouvrir(creerServeur(), "filter", { taille: { width: 1280, height: 900 } });
    const grp = page.getByRole("group", { name: "Période du journal des sites" });
    await grp.waitFor();
    const btns = grp.getByRole("button");
    assert.deepEqual(norm(await btns.allInnerTexts()), [...COMMUNS, "Tout"]);
    assert.equal(await btns.first().getAttribute("aria-pressed"), "true", "journal : Aujourd'hui par défaut");
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await repos(page);
      await capturerPage(page, join(app.captures, `p1-filtrage-${width}.png`));
    }
    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ P1 — Internet & sites : journal sur Aujourd'hui par défaut (modèle partagé)");
  }

  // 2. Messagerie : conversation + applications de messagerie
  {
    const { page, erreurs, fermer } = await app.ouvrir(creerServeur(), "messages", { taille: { width: 1280, height: 900 } });
    const convGrp = page.getByRole("group", { name: "Période de la conversation" });
    await convGrp.waitFor();
    assert.deepEqual(norm(await convGrp.getByRole("button").allInnerTexts()), [...COMMUNS, "Tout"]);
    assert.equal(await convGrp.getByRole("button").first().getAttribute("aria-pressed"), "true", "conversation : Aujourd'hui par défaut");

    const appsGrp = page.getByRole("group", { name: "Période des applications de messagerie" });
    await appsGrp.waitFor();
    assert.deepEqual(norm(await appsGrp.getByRole("button").allInnerTexts()), COMMUNS);
    assert.equal(await appsGrp.getByRole("button").first().getAttribute("aria-pressed"), "true", "applis messagerie : Aujourd'hui par défaut");
    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ P1 — Messagerie : conversation et applications sur Aujourd'hui par défaut (modèle partagé)");
  }

  // 3. Position & trajets : sélecteur de la carte + historique des trajets
  {
    const s = creerServeur();
    s.rpc.location_days = () => [{ day: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date()), count: 2, first_at: new Date().toISOString(), last_at: new Date().toISOString() }];
    s.rpc.location_track = () => ({ step_sec: 0, truncated: false, devices: ["d1"], points: [] });
    const { page, erreurs, fermer } = await app.ouvrir(s, "location", { taille: { width: 1280, height: 900 } });
    const mapGrp = page.getByRole("group", { name: "Période affichée sur la carte" });
    await mapGrp.waitFor();
    assert.deepEqual(norm(await mapGrp.getByRole("button").allInnerTexts()),
      ["Aujourd’hui", "Hier", "Semaine", "Ce mois-ci", "De… à…", "Récent"]);
    assert.equal(await mapGrp.getByRole("button").first().getAttribute("aria-pressed"), "true", "carte : Aujourd'hui par défaut");
    await page.getByRole("button", { name: "Jour précédent" }).waitFor();

    const tripsGrp = page.getByRole("group", { name: "Période de l’historique des trajets" });
    await tripsGrp.waitFor();
    assert.deepEqual(norm(await tripsGrp.getByRole("button").allInnerTexts()), COMMUNS);
    assert.equal(await tripsGrp.getByRole("button").first().getAttribute("aria-pressed"), "true", "trajets : Aujourd'hui par défaut");

    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await repos(page);
      await capturerPage(page, join(app.captures, `p1-position-${width}.png`));
    }
    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ P1 — Position & trajets : carte (Aujourd'hui par défaut + Récent + flèches) et trajets");
  }
} finally {
  await app.arreter();
}
