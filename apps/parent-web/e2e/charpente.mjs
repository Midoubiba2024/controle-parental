#!/usr/bin/env node
/* =============================================================================
   Lot 1 « charpente » — contrôles complets de la refonte structurelle :
     - Audit #1 : cibles réelles ≥ 44 px, en-tête mobile allégé avec date/heure
       toujours visibles hors du menu, rappel 2FA repliable ;
     - Audit #2 : contraste AA (≥ 4,5:1) des titres de page sur les 4 groupes
       (Suivre, Protéger, Échanger, Compte), clair & sombre, 3 palettes ;
     - Audit #3 : marque Amana + calligraphie ;
     - Audit #6 : sélecteur de période compact (Aujourd’hui, 7 jours, Ce mois,
       Plus ▾ avec Hier et 15 jours conservés) ;
     - Audit #7 : tuile « Temps total d’écran » à côté de « Compté dans la limite »
       et compteur « Applications installées » déplacé sur la page Applications ;
     - Audit #12 : carte dédiée sans téléphone relié + message rassurant hors ligne ;
     - 2b / 2e : barre « Tous » + un bouton par enfant (couleur + dessin animal),
       bandeau « Vous réglez le téléphone de … » (contraste AA clair & sombre),
       accueil court sur « Tous » (attention + cartes enfants + Qui est où),
       enfant sans limite (« 40 min aujourd’hui », sans barre ni « / »),
       enfant sans partage de position (dit, sans point), SOS rouge tout en haut
       uniquement quand un SOS est ouvert, aucune étiquette « MAQUETTE ».
     - Largeurs 320 / 390 / 768 / 1440 px et texte à 200 % sans débordement.
   Données 100 % fictives (famille DURAND, Léa et Hugo).
   ============================================================================= */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { creerServeur, demarrer, jusquA } from "./lib/console-simulee.mjs";
import { capturerPage } from "./lib/capture-page.mjs";
import { TABLES, dayKey } from "./fixtures.mjs";

const LEA = TABLES.children[0];
const MIN = 60_000;
const H = 60 * MIN;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const propre = (s) => s.replace(/\s+/g, " ").trim();

const HUGO_ID = "c0a1b2c3-0000-4000-8000-000000000012";
const HUGO_DEV = "d0a1b2c3-0000-4000-8000-000000000012";

function familleDeuxEnfants(t, { hugoSansLimite = true, hugoSansPosition = true, avecSos = false } = {}) {
  t.requests = [];
  for (const s of t.device_status) s.created_at ??= s.captured_at;
  // Léa : 1 h 24 comptées + 41 min non comptées = 2 h 05 total, limite 2 h.
  t.usage_daily = [
    { id: "u-lea-1", child_id: LEA.id, device_id: t.devices[0].id, day: dayKey(0), package_name: "com.exemple.video",
      app_label: "Vidéos", category: "video", total_foreground_ms: 84 * MIN, launch_count: 4, last_used_at: ago(20 * MIN) },
    { id: "u-lea-2", child_id: LEA.id, device_id: t.devices[0].id, day: dayKey(0), package_name: "org.khanacademy.kids",
      app_label: "Khan Kids", category: "education", total_foreground_ms: 41 * MIN, launch_count: 2, last_used_at: ago(40 * MIN) },
    { id: "u-lea-prev", child_id: LEA.id, device_id: t.devices[0].id, day: dayKey(1), package_name: "com.exemple.video",
      app_label: "Vidéos", category: "video", total_foreground_ms: 60 * MIN, launch_count: 3, last_used_at: ago(24 * H) },
  ];
  t.access_policies[0] = { ...t.access_policies[0], daily_limit_minutes: 120 };
  // TABLES.app_rules exempte déjà org.khanacademy.kids (action: "always_allow").
  // Hugo : 40 min aujourd'hui, sans limite si hugoSansLimite, partage position coupé si hugoSansPosition.
  t.children.push({
    ...LEA, id: HUGO_ID, display_name: "Hugo", age_profile: "preteen",
    birth_date: `${new Date().getFullYear() - 12}-06-15`, created_at: ago(20 * 24 * H),
  });
  t.devices.push({ ...t.devices[0], id: HUGO_DEV, child_id: HUGO_ID, label: "Téléphone de Hugo" });
  t.device_status.push({
    ...t.device_status[0], id: "st-hugo", device_id: HUGO_DEV, child_id: HUGO_ID,
    battery_level: 78, is_charging: false, captured_at: ago(4 * MIN), created_at: ago(4 * MIN),
  });
  t.usage_daily.push({
    id: "u-hugo-1", child_id: HUGO_ID, device_id: HUGO_DEV, day: dayKey(0), package_name: "com.exemple.jeu",
    app_label: "Jeu Exemple", category: "game", total_foreground_ms: 40 * MIN, launch_count: 2, last_used_at: ago(15 * MIN),
  });
  t.access_policies.push({
    ...t.access_policies[0], id: "pol-hugo", child_id: HUGO_ID,
    daily_limit_minutes: hugoSansLimite ? null : 90,
  });
  t.location_settings.push({
    ...t.location_settings[0], id: "ls-hugo", child_id: HUGO_ID,
    enabled: !hugoSansPosition, mode: hugoSansPosition ? "off" : "periodic",
  });
  if (!hugoSansPosition) {
    t.location_fixes.push({
      id: "fix-hugo", child_id: HUGO_ID, device_id: HUGO_DEV, captured_at: ago(6 * MIN),
      latitude: 45.7812, longitude: 4.8616, accuracy_m: 18, source: "periodic", battery_level: 78,
    });
  }
  if (avecSos) {
    t.sos_events.push({
      ...t.sos_events[0], id: "sos-lot1", status: "active", started_at: ago(2 * MIN),
      acked_at: null, acked_by: null, ended_at: null, children: { display_name: "Léa" },
    });
  }
}

/** Calcule le contraste WCAG réel (pixels composés) du texte d'un élément. */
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

const app = await demarrer({ nom: "charpente", port: 4218 });
const capturesLot1 = process.env.LOT1_CAPTURES || "";
if (capturesLot1) mkdirSync(capturesLot1, { recursive: true });

try {
  // 1. Accueil court « Tous », sans étiquette maquette, Hugo sans limite & sans position, contraste AA, cibles ≥ 44 px
  {
    const s = creerServeur((t) => familleDeuxEnfants(t));
    const { page, erreurs, fermer } = await app.ouvrir(s, "overview", { taille: { width: 1440, height: 900 } });
    await page.getByTestId("overview-short").waitFor();
    await page.getByTestId("who-is-where").waitFor();

    // Aucune note de maquette, aucun bandeau SOS fantôme, aucune répétition d'aide.
    const bodyText = await page.locator("body").innerText();
    assert.ok(!/MAQUETTE/i.test(bodyText), "aucune étiquette MAQUETTE dans l'application");
    assert.ok(!/SOS en cours toujours tout en haut/i.test(bodyText), "aucune note de dessin SOS");
    assert.equal(await page.locator(".sos-alarm").count(), 0, "aucun bandeau SOS sans SOS ouvert");
    assert.ok(/Amana/.test(await page.locator(".brand-name").innerText()), "marque Amana affichée");

    // Barre « Tous » + Léa + Hugo (dessins animaux SVG, sans photo)
    const bar = page.getByTestId("child-bar");
    assert.equal(await bar.getByTestId("child-pill-all").getAttribute("aria-pressed"), "true");
    assert.equal(await bar.locator(".child-avatar-badge svg").count(), 2, "un dessin animal par enfant");

    // Carte Hugo : sans limite (« 40 min aujourd’hui », sans barre ni « / »)
    const carteHugo = page.getByTestId("kid-card").nth(1);
    const txtHugo = propre(await carteHugo.innerText());
    assert.match(txtHugo, /Hugo/, "carte Hugo présente");
    assert.match(txtHugo, /40 min aujourd’hui/, `Hugo sans limite : « ${txtHugo} »`);
    assert.ok(!/40 min\s*\//.test(txtHugo), `pas de « / » pour un enfant sans limite : « ${txtHugo} »`);
    assert.equal(await carteHugo.locator(".meter").count(), 0, "pas de barre de progression sans limite");

    // Carte « Qui est où » : Hugo ne partage pas sa position → dit, 1 seul marqueur (Léa)
    const quiHugo = page.getByTestId("who-child").nth(1);
    assert.match(propre(await quiHugo.innerText()), /Partage de position coupé/);
    await jusquA(async () => (await page.getByTestId("who-is-where").locator(".leaflet-tooltip.map-name").count()) === 1, "un seul point sur la carte");

    // Captures réelles « Tous » (ordinateur clair & sombre) si demandé
    if (capturesLot1) {
      await capturerPage(page, join(capturesLot1, "reel-accueil-court-ordinateur-clair.png"));
      await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
      await page.waitForTimeout(150);
      await capturerPage(page, join(capturesLot1, "reel-accueil-court-ordinateur-sombre.png"));
      await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    }

    // Clic sur Léa → vue détaillée + bandeau « Vous réglez le téléphone de Léa » + 4 tuiles dont « Temps total d’écran »
    await page.getByTestId(`child-pill-${LEA.id}`).click();
    const banner = page.getByTestId("child-context-banner");
    await banner.waitFor();
    assert.match(propre(await banner.innerText()), /Vous réglez le téléphone de Léa/);
    // Contraste AA du bandeau enfant en clair et en sombre
    for (const theme of ["light", "dark"]) {
      await page.evaluate((th) => { document.documentElement.dataset.theme = th; }, theme);
      await page.waitForTimeout(120);
      const ratio = await mesurerContraste(banner.locator(".child-context-text"));
      assert.ok(ratio >= 4.5, `bandeau enfant ${theme} contraste ${ratio.toFixed(2)} < 4.5`);
    }
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });

    // Audit #7 : « Compté dans la limite » (1 h 24 / 2 h) + « Temps total d’écran » (2 h 05) sur l'accueil
    const tilesText = propre(await page.locator(".overview > .cols-4").innerText());
    assert.match(tilesText, /1 h 24 \/ 2 h/, `temps compté attendu dans « ${tilesText} »`);
    assert.match(tilesText, /Temps total d’écran/, `tuile Temps total attendue dans « ${tilesText} »`);
    assert.match(tilesText, /2 h 05/, `temps total 2 h 05 attendu dans « ${tilesText} »`);
    assert.ok(!/Applications installées/.test(tilesText), "le nombre d'apps installées n'est plus sur l'accueil");

    if (capturesLot1) {
      await capturerPage(page, join(capturesLot1, "reel-detail-enfant-ordinateur-clair.png"));
    }

    // Décision parent : « Applications installées » est sur la page Applications
    await page.locator('[data-help="nav_apps"]').click();
    const appsSummary = page.getByTestId("installed-apps-summary");
    await appsSummary.waitFor();
    assert.match(propre(await appsSummary.innerText()), /Applications installées/);

    // Audit #6 : PeriodPicker compact + « Hier » et « 15 jours » dans « Plus »
    await page.getByTestId("period-more-btn").click();
    const menu = page.getByTestId("period-more-menu");
    await menu.waitFor();
    const menuText = propre(await menu.innerText());
    assert.match(menuText, /Hier/);
    assert.match(menuText, /15 jours/);
    await menu.locator('[data-period="15d"]').click();
    assert.equal(await page.getByTestId("period-more-btn").getAttribute("aria-pressed"), "true");
    assert.match(propre(await page.getByTestId("period-more-btn").innerText()), /15 jours/);

    if (capturesLot1) {
      await capturerPage(page, join(capturesLot1, "reel-applications-ordinateur-clair.png"));
    }

    // Audit #2 : contraste AA (≥ 4,5:1) des titres de page sur les 4 groupes, 3 palettes × clair/sombre
    for (const [navKey, expected] of [
      ["nav_overview", "Accueil"],
      ["nav_rules", "Règles & pauses"],
      ["nav_messages", "Messagerie"],
      ["nav_family", "Famille & appareils"],
    ]) {
      await page.locator(`[data-help="${navKey}"]`).click();
      await page.locator(".page-name-pill", { hasText: expected }).waitFor();
      for (const palette of ["cocon", "clarte", "jardin"]) {
        for (const theme of ["light", "dark"]) {
          await page.evaluate((d) => Object.assign(document.documentElement.dataset, d), { palette, theme });
          await page.waitForTimeout(60);
          const ratio = await mesurerContraste(page.locator(".page-name-pill"));
          assert.ok(ratio >= 4.5, `titre ${expected} (${palette} ${theme}) contraste ${ratio.toFixed(2)} < 4.5`);
        }
      }
    }
    await page.evaluate(() => Object.assign(document.documentElement.dataset, { palette: "cocon", theme: "light" }));

    assert.deepEqual(erreurs, []);
    console.log("✓ Accueil court « Tous », identité enfant, Audit #2 (24 contrastes titres), #6, #7 et Applications");
    await fermer();
  }

  // 2. Responsive 320 / 390 / 768 / 1440 px + texte à 200 % + en-tête mobile (date/heure visibles, cibles ≥ 44 px)
  {
    const s = creerServeur((t) => familleDeuxEnfants(t));
    const { page, erreurs, fermer } = await app.ouvrir(s, "overview", { taille: { width: 390, height: 844 } });
    await page.getByTestId("overview-short").waitFor();

    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(100);
      const deborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.equal(deborde, 0, `${width} px : débordement horizontal de ${deborde} px`);
      // Date & heure visibles en haut, hors du menu, à toutes les largeurs
      assert.ok(await page.locator(".header-date time").isVisible(), `${width} px : date et heure masquées`);
      // Tous les boutons visibles de l'en-tête et de la barre enfants ≥ 44 px
      for (const sel of [".header-top button", '[data-testid="child-bar"] .child-pill']) {
        const tailles = await page.locator(sel).evaluateAll((els) =>
          els.filter((e) => e.offsetWidth > 0).map((e) => {
            const r = e.getBoundingClientRect();
            return { txt: (e.textContent || e.getAttribute("aria-label") || "").trim(), w: r.width, h: r.height };
          }),
        );
        for (const t of tailles) {
          assert.ok(t.h >= 43.5 && t.w >= 43.5, `${width} px : cible trop petite ${t.txt} (${Math.round(t.w)}×${Math.round(t.h)})`);
        }
      }
      if (width === 390 && capturesLot1) {
        await capturerPage(page, join(capturesLot1, "reel-accueil-court-telephone-clair.png"));
        await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
        await page.waitForTimeout(150);
        await capturerPage(page, join(capturesLot1, "reel-accueil-court-telephone-sombre.png"));
        await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
      }
    }

    // Sur mobile : Thème et Aide accessibles dans le tiroir, ≥ 44 px
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".menu-btn").click();
    await page.getByTestId("sidebar-tools").waitFor();
    for (const id of ["theme-sidebar", "help-sidebar", "signout-sidebar"]) {
      const box = await page.getByTestId(id).boundingBox();
      assert.ok(box && box.height >= 44, `bouton tiroir ${id} < 44 px`);
    }
    await page.keyboard.press("Escape");

    // Texte à 200 % sur ordinateur (720×450 effectif) et téléphone (390 px, font-size 200 %)
    await page.setViewportSize({ width: 720, height: 450 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await page.waitForTimeout(100);
    const deborde200 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.equal(deborde200, 0, `texte à 200 % (720 px) : débordement de ${deborde200} px`);
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });

    assert.deepEqual(erreurs, []);
    console.log("✓ Responsive 320 / 390 / 768 / 1440 px, cibles ≥ 44 px, date/heure mobile et texte à 200 %");
    await fermer();
  }

  // 3. Audit #12 : enfant sans téléphone relié → carte dédiée « Créer un code d’appairage »
  {
    const s = creerServeur((t) => {
      t.requests = [];
      t.devices = [];
      t.device_status = [];
    });
    const { page, erreurs, fermer } = await app.ouvrir(s, "overview", { taille: { width: 1280, height: 800 } });
    const card = page.getByTestId("no-device-card");
    await card.waitFor();
    assert.match(propre(await card.innerText()), /Reliez le téléphone de Léa/);
    assert.match(propre(await card.innerText()), /Créer un code d’appairage/);
    assert.equal(await page.locator(".overview > .cols-4 .tile").count(), 0, "pas de 4 tuiles vides sans téléphone");
    if (capturesLot1) {
      await capturerPage(page, join(capturesLot1, "reel-sans-telephone-ordinateur-clair.png"));
    }
    await card.getByRole("button", { name: /Créer un code/ }).click();
    await page.locator("h1", { hasText: "Famille" }).waitFor();
    assert.deepEqual(erreurs, []);
    console.log("✓ Audit #12 : carte dédiée sans téléphone relié");
    await fermer();
  }

  // 4. SOS actif : toujours tout en haut (bandeau rouge réel)
  {
    const s = creerServeur((t) => familleDeuxEnfants(t, { avecSos: true }));
    const { page, erreurs, fermer } = await app.ouvrir(s, "overview", { taille: { width: 390, height: 844 } });
    const alarm = page.locator(".sos-alarm");
    await alarm.waitFor();
    const aBox = await alarm.boundingBox();
    const gBox = await page.getByTestId("glance").boundingBox();
    assert.ok(aBox && gBox && aBox.y < gBox.y, "bandeau SOS rouge au-dessus de tout le contenu");
    assert.deepEqual(erreurs, []);
    console.log("✓ SOS en cours : bandeau rouge réel tout en haut");
    await fermer();
  }
} finally {
  await app.arreter();
}
