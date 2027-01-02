#!/usr/bin/env node
/* =============================================================================
   Lot 2 « pages » — contrôles E2E et captures réelles (3 enfants : Léa, Hugo, Inès)
   Page 1 : Famille & appareils (2a + Audit #5)
   Données 100 % fictives (famille DURAND : Léa, Hugo et Inès, parent@exemple.fr).
   ============================================================================= */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { creerServeur, demarrer } from "./lib/console-simulee.mjs";
import { capturerPage } from "./lib/capture-page.mjs";
import { TABLES } from "./fixtures.mjs";

process.env.VITE_APP_BUILD = "312";
process.env.VITE_APP_BUILT_AT = "2027-01-02T10:15:00Z";

const LEA = TABLES.children[0];
const MIN = 60_000;
const H = 60 * MIN;
const J = 24 * H;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const propre = (s) => s.replace(/\s+/g, " ").trim();

const HUGO_ID = "c0a1b2c3-0000-4000-8000-000000000012";
const HUGO_DEV = "d0a1b2c3-0000-4000-8000-000000000012";
const INES_ID = "c0a1b2c3-0000-4000-8000-000000000013";
const INES_DEV = "d0a1b2c3-0000-4000-8000-000000000013";
const LEA_TAB = "d0a1b2c3-0000-4000-8000-000000000014";

function familleLot2(t, { avecTabletteMuette = true, avecSos = false } = {}) {
  const FAM = t.families[0].id;
  t.children = [
    { ...LEA, display_name: "Léa", age_profile: "young_child", birth_date: `${new Date().getFullYear() - 6}-03-14` },
    { ...LEA, id: INES_ID, display_name: "Inès", age_profile: "preteen", birth_date: `${new Date().getFullYear() - 9}-05-10`, created_at: ago(25 * J) },
    { ...LEA, id: HUGO_ID, display_name: "Hugo", age_profile: "preteen", birth_date: `${new Date().getFullYear() - 12}-06-15`, created_at: ago(20 * J) },
  ];
  // Attestations valides pour les 3 enfants.
  const baseConsents = t.consents.filter((c) => c.child_id === LEA.id);
  for (const cid of [INES_ID, HUGO_ID]) {
    for (const c of baseConsents) t.consents.push({ ...c, id: `${c.id}-${cid}`, child_id: cid });
  }

  t.devices = [
    {
      id: t.devices[0].id, family_id: FAM, child_id: LEA.id, platform: "android", mode: "reinforced",
      label: "Téléphone de Léa", model: "Téléphone de Léa", enrolled_at: ago(51 * J), last_seen_at: ago(3 * MIN), revoked_at: null,
    },
    ...(avecTabletteMuette ? [{
      id: LEA_TAB, family_id: FAM, child_id: LEA.id, platform: "android", mode: "standard",
      label: "Tablette de Léa", model: "Tablette de Léa", enrolled_at: ago(51 * J), last_seen_at: ago(18 * J), revoked_at: null,
    }] : []),
    {
      id: INES_DEV, family_id: FAM, child_id: INES_ID, platform: "android", mode: "reinforced",
      label: "Téléphone d’Inès", model: "Téléphone d’Inès", enrolled_at: ago(44 * J), last_seen_at: ago(2 * MIN), revoked_at: null,
    },
    {
      id: HUGO_DEV, family_id: FAM, child_id: HUGO_ID, platform: "android", mode: "reinforced",
      label: "Téléphone d’Hugo", model: "Téléphone d’Hugo", enrolled_at: ago(1 * J), last_seen_at: ago(1 * MIN), revoked_at: null,
    },
  ];

  t.device_status = [
    { ...t.device_status[0], id: "st-lea", device_id: t.devices[0].id, child_id: LEA.id, battery_level: 84, is_charging: false, is_device_owner: true, captured_at: ago(3 * MIN), created_at: ago(3 * MIN) },
    ...(avecTabletteMuette ? [{ ...t.device_status[0], id: "st-tab", device_id: LEA_TAB, child_id: LEA.id, battery_level: 22, is_charging: false, is_device_owner: false, captured_at: ago(18 * J), created_at: ago(18 * J) }] : []),
    { ...t.device_status[0], id: "st-ines", device_id: INES_DEV, child_id: INES_ID, battery_level: 91, is_charging: false, is_device_owner: true, captured_at: ago(2 * MIN), created_at: ago(2 * MIN) },
    { ...t.device_status[0], id: "st-hugo", device_id: HUGO_DEV, child_id: HUGO_ID, battery_level: 61, is_charging: false, is_device_owner: true, captured_at: ago(1 * MIN), created_at: ago(1 * MIN) },
  ];

  t.app_update_status = [
    { device_id: t.devices[0].id, family_id: FAM, version_code: 632, version_name: "0.1.0 (build 632, 2027-01-02)", available_version_code: 632, available_version_name: null, available_since: null, state: "up_to_date", detail: null, installed_at: ago(6 * H), previous_version_code: 624, reported_at: ago(3 * MIN) },
    ...(avecTabletteMuette ? [{ device_id: LEA_TAB, family_id: FAM, version_code: 624, version_name: "0.1.0 (build 624, 2026-12-15)", available_version_code: 632, available_version_name: null, available_since: ago(10 * J), state: "update_available", detail: null, installed_at: ago(25 * J), previous_version_code: 610, reported_at: ago(18 * J) }] : []),
    { device_id: INES_DEV, family_id: FAM, version_code: 632, version_name: "0.1.0 (build 632, 2027-01-02)", available_version_code: 632, available_version_name: null, available_since: null, state: "up_to_date", detail: null, installed_at: ago(5 * H), previous_version_code: 624, reported_at: ago(2 * MIN) },
    { device_id: HUGO_DEV, family_id: FAM, version_code: 632, version_name: "0.1.0 (build 632, 2027-01-02)", available_version_code: 632, available_version_name: null, available_since: null, state: "up_to_date", detail: null, installed_at: ago(4 * H), previous_version_code: 624, reported_at: ago(1 * MIN) },
  ];

  t.filter_status = [
    { id: "fs-lea", child_id: LEA.id, device_id: t.devices[0].id, vpn_active: true, last_active_at: ago(3 * MIN), updated_at: ago(3 * MIN) },
    { id: "fs-ines", child_id: INES_ID, device_id: INES_DEV, vpn_active: true, last_active_at: ago(2 * MIN), updated_at: ago(2 * MIN) },
    { id: "fs-hugo", child_id: HUGO_ID, device_id: HUGO_DEV, vpn_active: true, last_active_at: ago(1 * MIN), updated_at: ago(1 * MIN) },
  ];

  // Réveil instantané : Léa et Inès « Actif », Hugo en ligne sans jeton → « En cours », Tablette muette → « En attente ».
  t.device_push_tokens = [
    { id: "wt-lea", device_id: t.devices[0].id, provider: "webpush", endpoint: "https://fcm.googleapis.com/fcm/send/lea", updated_at: ago(3 * H), last_wake_at: ago(12 * MIN) },
    { id: "wt-ines", device_id: INES_DEV, provider: "webpush", endpoint: "https://fcm.googleapis.com/fcm/send/ines", updated_at: ago(3 * H), last_wake_at: ago(25 * MIN) },
  ];

  if (avecSos) {
    t.sos_events.push({
      ...t.sos_events[0], id: "sos-lot2", status: "active", started_at: ago(2 * MIN),
      acked_at: null, acked_by: null, ended_at: null, children: { display_name: "Léa" },
    });
  }
}

async function mesurerContraste(locator) {
  return locator.evaluate((el) => {
    const ctx = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
    const px = (colors) => {
      ctx.clearRect(0, 0, 1, 1);
      for (const c of colors) { ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); }
      return [...ctx.getImageData(0, 0, 1, 1).data];
    };
    const lum = ([r, g, b]) => {
      const [x, y, z] = [r, g, b].map((n) => n / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * x + 0.7152 * y + 0.0722 * z;
    };
    const bgs = [];
    for (let p = el; p; p = p.parentElement) bgs.unshift(getComputedStyle(p).backgroundColor);
    const [lo, hi] = [px(["white", ...bgs]), px(["white", ...bgs, getComputedStyle(el).color])].map(lum).sort((a, b) => a - b);
    return (hi + 0.05) / (lo + 0.05);
  });
}

const app = await demarrer({ nom: "pages-lot2", port: 4224 });
const capturesLot2 = process.env.LOT2_CAPTURES || "";
if (capturesLot2) mkdirSync(capturesLot2, { recursive: true });

try {
  // === PAGE 1 : Famille & appareils — Ordinateur (1440 / 1024 / 768) & Téléphone (390 / 320) ===
  {
    const s = creerServeur((t) => familleLot2(t));
    s.rpc.family_members = () => [
      { user_id: "8d1f5b8e-1d7b-4c3e-9a51-6f0c2b7e4a11", role: "owner", display_name: "Maman", email: "parent@exemple.fr", joined_at: ago(40 * J), is_self: true, mfa_enabled: true },
      { user_id: "5c0b7a1e-2f4d-4e8a-9b3c-0d1e2f3a4b5c", role: "parent", display_name: "Papa", email: "parent2@exemple.fr", joined_at: ago(38 * J), is_self: false, mfa_enabled: true },
    ];
    const { page, erreurs, fermer } = await app.ouvrir(s, "family", { taille: { width: 1440, height: 900 } });
    await page.getByTestId("family-hero").waitFor();

    // 1. Ordinateur (≥ 768 px) : grandes fiches par enfant, Tablette de Léa (« À vérifier ») en premier.
    assert.equal(await page.getByTestId("family-mobile-tabs").count(), 0, "pas d'onglets mobile sur ordinateur");
    const heroText = propre(await page.getByTestId("family-hero").innerText());
    assert.match(heroText, /3 appareils en forme, 1 à vérifier/, `synthèse attendue : « ${heroText} »`);
    const cards = page.getByTestId("device-card");
    assert.equal(await cards.count(), 4, "4 appareils affichés");
    assert.match(propre(await cards.first().innerText()), /Tablette de Léa/, "Tablette de Léa à vérifier en premier");
    assert.match(propre(await cards.nth(1).innerText()), /Téléphone de Léa/, "Téléphone de Léa sain en second");

    // 2. Réveil instantané : « En attente », « Actif » et « En cours » tous lisibles + contraste AA clair & sombre.
    const wakes = await page.getByTestId("device-wake").allInnerTexts();
    const wakeJoined = wakes.map(propre).join(" | ");
    assert.match(wakeJoined, /En attente/, `réveil En attente manquant : ${wakeJoined}`);
    assert.match(wakeJoined, /Actif/, `réveil Actif manquant : ${wakeJoined}`);
    assert.match(wakeJoined, /En cours/, `réveil En cours manquant : ${wakeJoined}`);
    for (const theme of ["light", "dark"]) {
      await page.evaluate((th) => { document.documentElement.dataset.theme = th; }, theme);
      await page.waitForTimeout(100);
      for (let i = 0; i < 4; i++) {
        const badge = page.getByTestId("device-wake").nth(i).locator(".badge");
        const ratio = await mesurerContraste(badge);
        assert.ok(ratio >= 4.5, `réveil #${i} (${theme}) contraste ${ratio.toFixed(2)} < 4.5`);
      }
      const heroRatio = await mesurerContraste(page.locator(".family-hero-title"));
      assert.ok(heroRatio >= 4.5, `hero titre (${theme}) contraste ${heroRatio.toFixed(2)} < 4.5`);
    }
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });

    // 3. Bouton « Retirer » caché tant que « Détails & options » est fermé.
    assert.equal(await page.getByRole("button", { name: /^Retirer l’appareil/ }).count(), 0, "Retirer caché par défaut");
    await cards.first().getByTestId("device-details-toggle").click();
    assert.equal(await page.getByRole("button", { name: /^Retirer l’appareil Tablette de Léa/ }).count(), 1, "Retirer accessible dans Détails");
    await cards.first().getByTestId("device-details-toggle").click();

    // Captures ordinateur 1440 px clair & sombre.
    if (capturesLot2) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
      await page.waitForTimeout(120);
      await capturerPage(page, join(capturesLot2, "reel-famille-1440-clair.png"));
      await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
      await page.waitForTimeout(120);
      await capturerPage(page, join(capturesLot2, "reel-famille-1440-sombre.png"));
      await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    }

    // 4. Responsive 1440 / 1024 / 768 / 390 / 320 px + cibles ≥ 44 px + texte à 200 %.
    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(100);
      const deborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.equal(deborde, 0, `Famille ${width} px : débordement horizontal de ${deborde} px`);
      if (width < 768) {
        await page.getByTestId("family-mobile-tabs").waitFor();
        assert.match(propre(await page.getByTestId("device-card").first().innerText()), /Tablette de Léa/, `${width} px : Tablette à vérifier en premier`);
        const filterAtt = page.getByTestId("filter-attention");
        assert.ok(await filterAtt.isVisible(), `${width} px : filtre « À vérifier » visible`);
        // Cibles ≥ 44 px pour les onglets, filtres et boutons Détails.
        const petites = await page.locator(".family-tab-btn, .family-filter-pill, .mobile-details-cta").evaluateAll((els) =>
          els.filter((e) => e.offsetWidth > 0).map((e) => {
            const r = e.getBoundingClientRect();
            return { txt: e.textContent.trim(), w: r.width, h: r.height };
          }).filter((x) => x.h < 43.5 || x.w < 43.5),
        );
        assert.deepEqual(petites, [], `${width} px : cibles < 44 px : ${JSON.stringify(petites)}`);
      }
      if (width === 390 && capturesLot2) {
        await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
        await page.waitForTimeout(120);
        await capturerPage(page, join(capturesLot2, "reel-famille-390-clair.png"));
        await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
        await page.waitForTimeout(120);
        await capturerPage(page, join(capturesLot2, "reel-famille-390-sombre.png"));
        await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
      }
    }

    // Filtre « À vérifier (1) » sur mobile.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("filter-attention").click();
    assert.equal(await page.getByTestId("device-card").count(), 1, "filtre À vérifier ne garde que la tablette");
    await page.getByRole("button", { name: /^Tous \(4\)/ }).click();
    assert.equal(await page.getByTestId("device-card").count(), 4, "retour à Tous : 4 appareils");

    // Texte à 200 % sans débordement horizontal.
    await page.setViewportSize({ width: 720, height: 450 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await page.waitForTimeout(100);
    const deborde200 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.equal(deborde200, 0, `Famille 200 % : débordement de ${deborde200} px`);
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });

    assert.deepEqual(erreurs, []);
    console.log("✓ Page 1 Famille & appareils : 2a ordinateur/téléphone, à vérifier en premier, réveil Actif/En cours/En attente, Retirer dans Détails, AA clair/sombre, 320→1440 px & 200 %");
    await fermer();
  }

  // Page 1 : sans anomalie → filtre « À vérifier » masqué sur mobile ; SOS en cours reste tout en haut.
  {
    const s = creerServeur((t) => familleLot2(t, { avecTabletteMuette: false, avecSos: true }));
    const { page, erreurs, fermer } = await app.ouvrir(s, "family", { taille: { width: 390, height: 844 } });
    await page.getByTestId("family-mobile-tabs").waitFor();
    assert.equal(await page.getByTestId("filter-attention").count(), 0, "sans anomalie : filtre À vérifier masqué");
    const alarm = page.locator(".sos-alarm");
    await alarm.waitFor();
    const aBox = await alarm.boundingBox();
    const tBox = await page.getByTestId("family-mobile-tabs").boundingBox();
    assert.ok(aBox && tBox && aBox.y < tBox.y, "SOS en cours tout en haut sur Famille");
    assert.deepEqual(erreurs, []);
    console.log("✓ Page 1 Famille & appareils : sans anomalie (filtre allégé) et SOS toujours tout en haut");
    await fermer();
  }

  // === PAGE 2 : Internet & sites (Audit #4, r04) — tiroirs repliés, hauteur mobile compacte, captures ===
  {
    const s = creerServeur((t) => familleLot2(t));
    const { page, erreurs, fermer } = await app.ouvrir(s, "filter", { taille: { width: 1440, height: 900 } });
    await page.getByTestId("filter-drawer-categories").waitFor();

    // Les 4 tiroirs de contenu sont repliés par défaut (sauf Demandes si en attente).
    for (const id of ["filter-drawer-categories", "filter-drawer-lists", "filter-drawer-safesearch", "filter-drawer-journal", "filter-drawer-requests"]) {
      assert.equal(await page.getByTestId(id).getAttribute("open"), null, `tiroir ${id} replié par défaut`);
    }
    // Résumés vivants lisibles dans chaque en-tête replié.
    assert.match(propre(await page.getByTestId("filter-drawer-categories").innerText()), /6 catégories bloquées/);
    assert.match(propre(await page.getByTestId("filter-drawer-lists").innerText()), /2 sites autorisés.*2 sites interdits.*1 conflit à vérifier/);
    assert.match(propre(await page.getByTestId("filter-drawer-safesearch").innerText()), /Recherche sécurisée activée.*YouTube/);

    // Captures 1440 px clair & sombre.
    if (capturesLot2) {
      await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
      await page.waitForTimeout(120);
      await capturerPage(page, join(capturesLot2, "reel-internet-1440-clair.png"));
      await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
      await page.waitForTimeout(120);
      await capturerPage(page, join(capturesLot2, "reel-internet-1440-sombre.png"));
      await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    }

    // Hauteur drastiquement réduite sur téléphone (avant : 8 565 px ; avec tiroirs : < 1 500 px).
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);
    const hauteurMobile = await page.evaluate(() => document.documentElement.scrollHeight);
    assert.ok(hauteurMobile < 1600, `Internet 390 px trop haut : ${hauteurMobile} px`);

    if (capturesLot2) {
      await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
      await page.waitForTimeout(120);
      await capturerPage(page, join(capturesLot2, "reel-internet-390-clair.png"));
      await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
      await page.waitForTimeout(120);
      await capturerPage(page, join(capturesLot2, "reel-internet-390-sombre.png"));
      await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    }

    // Contraste AA clair & sombre des en-têtes de tiroirs + cibles ≥ 44 px + responsive 320→1440 + 200 %.
    for (const theme of ["light", "dark"]) {
      await page.evaluate((th) => { document.documentElement.dataset.theme = th; }, theme);
      await page.waitForTimeout(80);
      const ratio = await mesurerContraste(page.locator(".filter-drawer-txt strong").first());
      assert.ok(ratio >= 4.5, `Internet titre tiroir (${theme}) contraste ${ratio.toFixed(2)} < 4.5`);
    }
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });

    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(80);
      const deborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.equal(deborde, 0, `Internet ${width} px : débordement de ${deborde} px`);
      const petites = await page.locator(".filter-drawer-summary, .filter-hero-card .presets > button").evaluateAll((els) =>
        els.filter((e) => e.offsetWidth > 0).map((e) => {
          const r = e.getBoundingClientRect();
          return { txt: e.textContent.trim().slice(0, 30), h: r.height };
        }).filter((x) => x.h < 43.5),
      );
      assert.deepEqual(petites, [], `Internet ${width} px : cibles < 44 px : ${JSON.stringify(petites)}`);
    }

    await page.setViewportSize({ width: 720, height: 450 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await page.waitForTimeout(80);
    const deborde200 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.equal(deborde200, 0, `Internet 200 % : débordement de ${deborde200} px`);
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });

    assert.deepEqual(erreurs, []);
    console.log(`✓ Page 2 Internet & sites : tiroirs repliés (${hauteurMobile} px à 390 px), AA clair/sombre, 320→1440 px & 200 %`);
    await fermer();
  }
} finally {
  await app.arreter();
}
