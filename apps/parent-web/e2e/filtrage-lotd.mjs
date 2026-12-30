#!/usr/bin/env node
/* =============================================================================
   Lot D — Filtrage : P14 (journal : Bloquer / Retirer / adresse protégée /
   inviolable / légende) et P15 (listes de sites côte à côte).
   Données 100 % fictives (famille DURAND, Léa).
   ============================================================================= */
import assert from "node:assert/strict";
import { join } from "node:path";
import { creerServeur, demarrer, jusquA, pause } from "./lib/console-simulee.mjs";
import { capturerPage } from "./lib/capture-page.mjs";
import { TABLES } from "./fixtures.mjs";

const FAM = TABLES.families[0].id;
const CHILD = TABLES.children[0].id;
const DEV = TABLES.devices[0].id;
const MIN = 60_000;
const il = (ms) => new Date(Date.now() - ms).toISOString();

const ev = (id, domain, action, minutesAgo, category = null) => ({
  id, child_id: CHILD, device_id: DEV, domain, category, action, occurred_at: il(minutesAgo * MIN),
});

const app = await demarrer({ nom: "filtrage-lotd", port: 4199 });

async function repos(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await pause(60);
}

try {
  // ---- P14 : Journal des sites ----
  const s = creerServeur((t) => {
    t.filter_policy[0].log_allowed = true;
    t.filter_rules = [
      { id: "r-allow-lumni", family_id: FAM, child_id: CHILD, domain: "lumni.fr", action: "allow", note: null, created_at: il(120 * MIN) },
    ];
    t.domain_events = [
      // 1) Site ordinaire autorisé PAR une règle de la liste blanche
      ev("e1", "www.lumni.fr", "allowed", 5),
      // 2) Site ordinaire autorisé SANS règle de liste blanche
      ev("e2", "www.wikipedia.org", "allowed", 10),
      // 3) Site à la fois bloqué et contacté le même jour
      ev("e3a", "www.mixte.example", "blocked", 15, "social"),
      ev("e3b", "cdn.mixte.example", "allowed", 14),
      // 4) Adresse protégée (essentielle) : confirmation obligatoire, jamais en un clic
      ev("e4", "www.google.com", "rewritten", 20),
      // 5) Adresse inviolable (toujours autorisée par le téléphone) : aucun bouton, raison dite
      ev("e5", "connectivitycheck.gstatic.com", "allowed", 25),
      ev("e6", "demo.supabase.co", "allowed", 26),
    ];
  });

  const { page, erreurs, fermer } = await app.ouvrir(s, "filter", { taille: { width: 1280, height: 900 } });
  const journal = page.locator("#filter-journal");
  const ligne = (site) => journal.locator("tbody tr", { has: page.locator("code", { hasText: site }) }).first();

  await ligne("lumni.fr").waitFor();

  // a) Site ordinaire autorisé par liste blanche : « Bloquer » ouvre 2 choix (liste noire + retirer de la liste blanche)
  const btnLumni = ligne("lumni.fr").getByRole("button", { name: "Bloquer lumni.fr" });
  await btnLumni.click();
  assert.equal(await btnLumni.getAttribute("aria-expanded"), "true");
  await journal.getByRole("button", { name: "Bloquer toujours (liste noire)" }).waitFor();
  const retirerWl = journal.getByRole("button", { name: "Retirer de la liste blanche" });
  await retirerWl.waitFor();
  await retirerWl.click();
  await jusquA(() => !s.tables.filter_rules.some((r) => r.domain === "lumni.fr"), "règle liste blanche retirée");
  await repos(page);

  // a bis) Site ordinaire autorisé SANS règle de liste blanche : pas de « Retirer de la liste blanche », seulement « Bloquer toujours (liste noire) »
  const btnWiki = ligne("wikipedia.org").getByRole("button", { name: "Bloquer wikipedia.org" });
  await btnWiki.click();
  assert.equal(await journal.getByRole("button", { name: "Retirer de la liste blanche" }).count(), 0);
  await journal.getByRole("button", { name: "Bloquer toujours (liste noire)" }).click();
  await jusquA(() => s.tables.filter_rules.some((r) => r.domain === "wikipedia.org" && r.action === "block"), "site ajouté en liste noire");
  await repos(page);

  // c) Site à la fois bloqué et contacté : LES DEUX boutons (Autoriser + Bloquer)
  await ligne("mixte.example").getByRole("button", { name: "Autoriser mixte.example" }).waitFor();
  await ligne("mixte.example").getByRole("button", { name: "Bloquer mixte.example" }).waitFor();

  // b) Adresse protégée (google.com) : « Bloquer… » ouvre la confirmation (jamais en un clic)
  const avantGoogle = s.tables.filter_rules.filter((r) => r.domain === "google.com").length;
  const btnGoogle = ligne("google.com").getByRole("button", { name: "Bloquer google.com" });
  assert.equal((await btnGoogle.innerText()).trim(), "Bloquer…");
  await btnGoogle.click();
  await repos(page);
  assert.equal(s.tables.filter_rules.filter((r) => r.domain === "google.com").length, avantGoogle, "jamais bloqué en un clic");
  await journal.getByText(/Bloquer google\.com toucherait des adresses dont le téléphone a besoin/).waitFor();
  await journal.getByText(/notifications des applis, le Play Store/).waitFor();
  await journal.getByText(/Ces adresses indispensables restent ouvertes quoi qu’il arrive/).waitFor();
  await journal.getByRole("button", { name: "Bloquer quand même" }).click();
  await jusquA(() => s.tables.filter_rules.some((r) => r.domain === "google.com" && r.action === "block"), "bloqué après confirmation");

  // b bis) Adresses inviolables : aucun bouton et explication visible
  for (const inv of ["gstatic.com", "supabase.co"]) {
    assert.equal(await ligne(inv).getByRole("button").count(), 0, `${inv} ne propose aucun bouton`);
    await ligne(inv).getByText(/Toujours autorisé par le téléphone/).waitFor();
  }

  // d) Légende courte sous le journal
  const legende = page.getByTestId("journal-legend");
  await legende.waitFor();
  const txtLegende = (await legende.innerText()).replace(/\s+/g, " ");
  assert.match(txtLegende, /Liste noire.*sites interdits.*quoi qu’il arrive/);
  assert.match(txtLegende, /Hors liste blanche.*Liste blanche stricte.*désactivez/);

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await repos(page);
    await capturerPage(page, join(app.captures, `p14-journal-${width}.png`));
  }

  assert.deepEqual(erreurs, []);
  await fermer();
  console.log("✓ P14 — Journal : Bloquer (liste noire / retirer liste blanche), adresse protégée avec confirmation, inviolables, mixte, légende");
} finally {
  await app.arreter();
}
