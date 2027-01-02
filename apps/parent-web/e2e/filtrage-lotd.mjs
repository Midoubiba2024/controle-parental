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
  await journal.locator("> summary").click();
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
  await repos(page);
  // D-4 : une fois en liste noire, une adresse protégée explique pourquoi aucun bouton n'est proposé ici.
  await ligne("google.com").getByText(/Déjà en liste noire.*adresse protégée.*Listes de sites/i).waitFor();

  // b bis) Adresses inviolables : aucun bouton et explication visible
  for (const inv of ["gstatic.com", "supabase.co"]) {
    assert.equal(await ligne(inv).getByRole("button").count(), 0, `${inv} ne propose aucun bouton`);
    await ligne(inv).getByText(/Toujours autorisé par le téléphone/).waitFor();
  }

  // d) Légende courte sous le journal (D03 : honnête, sans promesse excessive)
  const legende = page.getByTestId("journal-legend");
  await legende.waitFor();
  const txtLegende = (await legende.innerText()).replace(/\s+/g, " ");
  assert.match(txtLegende, /Liste noire.*sites interdits.*toujours autorisées par le téléphone/i);
  assert.doesNotMatch(txtLegende, /quoi qu[’']il arrive/i);
  assert.match(txtLegende, /Hors liste blanche.*Liste blanche stricte.*catégories bloquées/i);
  assert.doesNotMatch(txtLegende, /redevient accessible/i);

  // D-1 : à toutes les largeurs (1280, 1024, 768, 390, 360, 320), aucun site, bouton ni texte d'action
  // n'est rogné hors de la zone visible de la carte (notamment sur la ligne à 2 boutons et « toujours autorisé »).
  const carteJournal = journal.locator(".card").first();
  for (const width of [1280, 1024, 768, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await repos(page);
    const cardBox = await carteJournal.boundingBox();
    assert.ok(cardBox, `carte journal visible à ${width} px`);
    const debordementTable = await carteJournal.locator(".tbl-wrap").first().evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(debordementTable <= 1, `tableau journal déborde de ${debordementTable} px à ${width} px`);
    const lignes = journal.locator("tbody tr");
    const nb = await lignes.count();
    assert.ok(nb >= 6, `au moins 6 lignes dans le journal à ${width} px`);
    for (let i = 0; i < nb; i++) {
      const tr = lignes.nth(i);
      const code = tr.locator("code").first();
      const cb = await code.boundingBox();
      assert.ok(cb && cb.x >= cardBox.x - 1 && cb.x + cb.width <= cardBox.x + cardBox.width + 1,
        `nom de site rogné ligne ${i} à ${width} px : ${JSON.stringify({ cb, cardBox })}`);
      const btns = tr.getByRole("button");
      const nBtns = await btns.count();
      for (let j = 0; j < nBtns; j++) {
        const bb = await btns.nth(j).boundingBox();
        assert.ok(bb && bb.x >= cardBox.x - 1 && bb.x + bb.width <= cardBox.x + cardBox.width + 1,
          `bouton ${j} rogné ligne ${i} à ${width} px : ${JSON.stringify({ bb, cardBox })}`);
      }
      const actionsTd = tr.locator("td.t-actions");
      const ab = await actionsTd.boundingBox();
      assert.ok(ab && ab.x >= cardBox.x - 1 && ab.x + ab.width <= cardBox.x + cardBox.width + 1,
        `colonne d'action rognée ligne ${i} à ${width} px : ${JSON.stringify({ ab, cardBox })}`);
    }
    if (width === 1280 || width === 390) {
      await capturerPage(page, join(app.captures, `p14-journal-${width}.png`));
    }
  }

  assert.deepEqual(erreurs, []);
  await fermer();
  console.log("✓ P14 — Journal : Bloquer (liste noire / retirer liste blanche), adresse protégée avec confirmation, inviolables, mixte, légende");

  // ---- P15 : Listes de sites côte à côte ----
  {
    const allowDomains = [
      "zebra.example", "alpha.example", "musique.example", "lecture.example", "ecole.example",
      "bricolage.example", "calcul.example", "dessin.example", "espace.example", "foret.example",
      "geographie.example", "histoire.example", "informatique.example", "jardin.example", "kiosque.example",
    ];
    const s15 = creerServeur((t) => {
      t.filter_rules = [
        ...allowDomains.map((d, i) => ({
          id: `ra-${i}`, family_id: FAM, child_id: CHILD, domain: d, action: "allow", note: null, created_at: il((i + 1) * MIN),
        })),
        { id: "rb-1", family_id: FAM, child_id: CHILD, domain: "reseau.example", action: "block", note: null, created_at: il(10 * MIN) },
        { id: "rb-2", family_id: FAM, child_id: CHILD, domain: "googlevideo.com", action: "block", note: null, created_at: il(11 * MIN) },
      ];
    });
    const { page: p15, erreurs: err15, fermer: fermer15 } = await app.ouvrir(s15, "filter", { taille: { width: 1280, height: 900 } });
    await p15.locator("#filter-lists > summary").click();
    const allowCard = p15.getByTestId("site-list-allow");
    const blockCard = p15.getByTestId("site-list-block");
    await allowCard.waitFor();
    await blockCard.waitFor();

    // Deux cartes côte à côte sur ordinateur
    const [bA, bB] = [await allowCard.boundingBox(), await blockCard.boundingBox()];
    assert.ok(bA && bB && bA.x < bB.x && Math.abs(bA.y - bB.y) < 12, `cartes pas côte à côte : ${JSON.stringify({ bA, bB })}`);

    // Titres complets, compteurs et effets
    await allowCard.getByRole("heading", { name: /Liste blanche — sites autorisés/ }).waitFor();
    await blockCard.getByRole("heading", { name: /Liste noire — sites interdits/ }).waitFor();
    assert.equal(await p15.locator("#filter-lists").getByRole("button", { name: /Afficher les \d+ autres/ }).count(), 0);

    // Ordre alphabétique en pastilles
    const allowCodes = await allowCard.locator(".site-pill code").allInnerTexts();
    assert.deepEqual(allowCodes, [...allowDomains].sort((a, b) => a.localeCompare(b, "fr")), "tri alphabétique");

    // Recherche présente au-delà de 12 sites, absente en dessous
    const searchAllow = allowCard.locator('input[type="search"]');
    await searchAllow.waitFor();
    assert.equal(await blockCard.locator('input[type="search"]').count(), 0, "pas de recherche sous 13 sites");
    await searchAllow.fill("musique");
    assert.deepEqual(await allowCard.locator(".site-pill code").allInnerTexts(), ["musique.example"]);
    await searchAllow.fill("");

    // Zone scrollable + bouton « Tout afficher »
    const toggleAll = allowCard.getByRole("button", { name: "Tout afficher" });
    await toggleAll.waitFor();
    await toggleAll.click();
    assert.equal(await allowCard.getByRole("button", { name: "Réduire la liste" }).count(), 1);

    // Garde-fou 1 : www. retiré et annoncé
    const inputAllow = allowCard.locator('input[type="text"]');
    await inputAllow.fill("www.nouveau.example");
    await allowCard.getByRole("button", { name: "Autoriser" }).click();
    await allowCard.getByText(/« www\. » retiré.*nouveau\.example/).waitFor();
    await jusquA(() => s15.tables.filter_rules.some((r) => r.domain === "nouveau.example" && r.action === "allow"), "nouveau.example ajouté");

    // Garde-fou 2 : conflit liste noire / liste blanche (youtube.com vs googlevideo.com)
    await inputAllow.fill("youtube.com");
    await allowCard.getByRole("button", { name: "Autoriser" }).click();
    await allowCard.getByText(/Votre liste noire bloque encore youtube\.com/).waitFor();
    await allowCard.getByRole("button", { name: /Retirer la règle et autoriser/ }).click();
    await jusquA(() => s15.tables.filter_rules.some((r) => r.domain === "youtube.com" && r.action === "allow")
      && !s15.tables.filter_rules.some((r) => r.domain === "googlevideo.com"), "conflit résolu");

    // Garde-fou 3 : adresse protégée dans la liste noire → confirmation obligatoire
    const inputBlock = blockCard.locator('input[type="text"]');
    await inputBlock.fill("google.com");
    await blockCard.getByRole("button", { name: "Bloquer" }).click();
    await blockCard.getByText(/Bloquer google\.com toucherait des adresses/).waitFor();
    assert.equal(s15.tables.filter_rules.some((r) => r.domain === "google.com"), false, "pas bloqué avant confirmation");
    await blockCard.getByRole("button", { name: "Bloquer quand même" }).click();
    await jusquA(() => s15.tables.filter_rules.some((r) => r.domain === "google.com" && r.action === "block"), "bloqué après confirmation");

    for (const width of [1280, 390]) {
      await p15.setViewportSize({ width, height: 844 });
      await repos(p15);
      // D-3 : champ d'ajout sur une ligne (jamais ~160 px de haut) et aucun nom de site tronqué dans les pastilles.
      for (const card of [allowCard, blockCard]) {
        const ib = await card.locator('.site-list-form input[type="text"]').boundingBox();
        assert.ok(ib && ib.height >= 44 && ib.height <= 60,
          `D-3 : champ d'ajout trop haut à ${width} px : ${JSON.stringify(ib)}`);
      }
      const tronques = await allowCard.locator(".site-pill code").evaluateAll((els) => els
        .filter((el) => el.scrollWidth > el.clientWidth + 1 || getComputedStyle(el).textOverflow === "ellipsis")
        .map((el) => `${el.textContent} (${el.clientWidth}/${el.scrollWidth})`));
      assert.deepEqual(tronques, [], `D-3 : noms tronqués dans les pastilles à ${width} px`);
      await capturerPage(p15, join(app.captures, `p15-listes-${width}.png`));
    }
    assert.deepEqual(err15, []);
    await fermer15();
    console.log("✓ P15 — Listes de sites côte à côte, pastilles triées, recherche > 12, Tout afficher, tous les garde-fous");
  }
  // ---- D01 : garde .eq("action", ...) lors du retrait de règle (autre parent a modifié la règle entre-temps) ----
  {
    const sD01 = creerServeur((t) => {
      t.filter_policy[0].log_allowed = true;
      t.filter_rules = [
        { id: "r-flip-allow", family_id: FAM, child_id: CHILD, domain: "lumni.fr", action: "allow", note: null, created_at: il(60 * MIN) },
        { id: "r-flip-block", family_id: FAM, child_id: CHILD, domain: "googlevideo.com", action: "block", note: null, created_at: il(60 * MIN) },
      ];
      t.domain_events = [
        ev("ed1", "www.lumni.fr", "allowed", 5),
        ev("ed2", "www.youtube.com", "blocked", 6),
      ];
    });
    const { page: pD01, erreurs: errD01, fermer: fermerD01 } = await app.ouvrir(sD01, "filter", { taille: { width: 1280, height: 900 } });
    const jD01 = pD01.locator("#filter-journal");
    await jD01.locator("> summary").click();
    const rowOf = (site) => jD01.locator("tbody tr", { has: pD01.locator("code", { hasText: site }) }).first();

    // 1) Autre parent change lumni.fr de allow -> block (même id via upsert) avant clic sur « Retirer de la liste blanche »
    await rowOf("lumni.fr").getByRole("button", { name: "Bloquer lumni.fr" }).click();
    sD01.tables.filter_rules.find((r) => r.id === "r-flip-allow").action = "block";
    await jD01.getByRole("button", { name: "Retirer de la liste blanche" }).click();
    await rowOf("lumni.fr").getByText(/Cette règle a changé entre-temps/).waitFor();
    await repos(pD01);
    assert.ok(sD01.tables.filter_rules.some((r) => r.id === "r-flip-allow" && r.action === "block"),
      "D01 : le blocage posé par l'autre parent ne doit pas être supprimé");

    // 2) Autre parent change googlevideo.com de block -> allow avant confirmation d'« Autoriser » sur youtube.com
    await rowOf("youtube.com").getByRole("button", { name: "Autoriser youtube.com" }).click();
    sD01.tables.filter_rules.find((r) => r.id === "r-flip-block").action = "allow";
    await jD01.getByRole("button", { name: /Retirer la règle et autoriser/ }).click();
    await rowOf("youtube.com").getByText(/Cette règle a changé entre-temps/).waitFor();
    await repos(pD01);
    assert.ok(sD01.tables.filter_rules.some((r) => r.id === "r-flip-block" && r.action === "allow"),
      "D01 : l'autorisation posée par l'autre parent ne doit pas être supprimée");

    assert.deepEqual(errD01, []);
    await fermerD01();
    console.log("✓ D01 — Garde d'action lors du retrait de règle (liste blanche et déblocage)");
  }

  // ---- D02 : autorisation sur un sous-domaine / ancien www. détectée, nommée et retirée avec accord + normalisation ----
  {
    const sD02 = creerServeur((t) => {
      t.filter_policy[0].log_allowed = true;
      t.filter_rules = [
        { id: "r-sub-allow", family_id: FAM, child_id: CHILD, domain: "m.exemple.fr", action: "allow", note: null, created_at: il(60 * MIN) },
        { id: "r-www-allow", family_id: FAM, child_id: CHILD, domain: "www.exemple.fr", action: "allow", note: null, created_at: il(60 * MIN) },
      ];
      t.domain_events = [
        ev("ed2-1", "m.exemple.fr", "allowed", 5),
        ev("ed2-2", "www.exemple.fr", "allowed", 4),
      ];
    });
    const { page: pD02, erreurs: errD02, fermer: fermerD02 } = await app.ouvrir(sD02, "filter", { taille: { width: 1280, height: 900 } });
    const jD02 = pD02.locator("#filter-journal");
    await jD02.locator("> summary").click();
    const rowEx = jD02.locator("tbody tr", { has: pD02.locator("code", { hasText: "exemple.fr" }) }).first();
    await rowEx.getByRole("button", { name: "Bloquer exemple.fr" }).click();
    // Les deux autorisations d'hôtes contradictoires sont nommées DANS la confirmation, et « Retirer de la liste blanche » est proposé.
    const boxD02 = jD02.locator(".confirm-box");
    await boxD02.getByRole("button", { name: "Retirer de la liste blanche" }).waitFor();
    await boxD02.getByText(/m\.exemple\.fr/).waitFor();
    await boxD02.getByText(/www\.exemple\.fr/).waitFor();
    await boxD02.getByRole("button", { name: "Bloquer toujours (liste noire)" }).click();
    await jusquA(() => sD02.tables.filter_rules.some((r) => r.domain === "exemple.fr" && r.action === "block"), "exemple.fr bloqué (normalisé)");
    await repos(pD02);
    assert.equal(sD02.tables.filter_rules.filter((r) => r.action === "allow").length, 0,
      "D02 : les autorisations contradictoires (m.exemple.fr, www.exemple.fr) doivent être retirées");
    assert.equal(sD02.tables.filter_rules.filter((r) => r.domain === "www.exemple.fr").length, 0,
      "D02 : aucune ligne www.exemple.fr résiduelle");
    assert.deepEqual(errD02, []);
    await fermerD02();
    console.log("✓ D02 — Autorisations d'hôtes / www. détectées, nommées et retirées lors du blocage");
  }

  // ---- D02 (suite) : bloquer un sous-domaine garde l'autorisation du site parent en un seul geste ----
  {
    const sD02Sub = creerServeur((t) => {
      t.filter_rules = [
        { id: "r-parent-allow", family_id: FAM, child_id: CHILD, domain: "exemple.fr", action: "allow", note: null, created_at: il(60 * MIN) },
      ];
    });
    const { page: pSub, erreurs: errSub, fermer: fermerSub } = await app.ouvrir(sD02Sub, "filter", { taille: { width: 1280, height: 900 } });
    await pSub.locator("#filter-lists > summary").click();
    const blocNoire = pSub.getByTestId("site-list-block");
    await blocNoire.getByRole("textbox").fill("chat.exemple.fr");
    await blocNoire.getByRole("button", { name: "Bloquer", exact: true }).click();
    // Aucune boîte de confirmation de conflit : ajouté en un seul geste, et exemple.fr reste autorisé.
    await jusquA(() => sD02Sub.tables.filter_rules.some((r) => r.domain === "chat.exemple.fr" && r.action === "block"),
      "chat.exemple.fr ajouté en liste noire en un seul geste");
    await repos(pSub);
    assert.equal(await blocNoire.locator(".confirm-box").count(), 0,
      "aucune demande de retrait de l'autorisation parentale exemple.fr");
    assert.ok(sD02Sub.tables.filter_rules.some((r) => r.domain === "exemple.fr" && r.action === "allow"),
      "l'autorisation parentale exemple.fr reste en liste blanche");
    assert.deepEqual(errSub, []);
    await fermerSub();
    console.log("✓ D02 — Bloquer un sous-domaine garde l'autorisation du domaine parent en un geste");
  }
} finally {
  await app.arreter();
}
