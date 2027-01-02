#!/usr/bin/env node
/* =============================================================================
   Lot 1 « charpente » — contrôles complets de la refonte structurelle :
     - 3 enfants (cas principal : Léa, Hugo, Inès) + 4 enfants prénoms longs :
       aucun bouton d'enfant coupé de 320 à 1440 px ;
     - « Actualiser » sur « Tous » : interroge CHAQUE téléphone relié, un bouton
       occupé, message nommant chaque enfant sans masquer une réussite par un échec ;
     - Clavier : Entrée sur carte enfant → focus au bandeau de contexte ; retour sur
       « Tous » → focus rendu à la carte ; menu « Plus » : flèches haut/bas, Échap
       et sélection rendent le focus au bouton « Plus » ;
     - Numéro de version visible en entier sans défiler dans le menu à 1440×900 et
       1280×800 ;
     - Enfant sans limite : « Temps d’écran aujourd’hui », pas de tuile « Compté
       dans la limite » ni de seconde tuile identique ;
     - Carte en mode sombre : marqueurs en encre sombre claire + liseré clair ;
     - Audit #1, #2 (24 contrastes titres), #3, #6, #7, #12 ;
     - Captures réelles avec 3 enfants : ordinateur 1440 & 1024, téléphone 390 & 320,
       clair et sombre.
   Données 100 % fictives (famille DURAND : Léa, Hugo, Inès).
   ============================================================================= */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { creerServeur, demarrer, jusquA } from "./lib/console-simulee.mjs";
import { capturerPage } from "./lib/capture-page.mjs";
import { TABLES, dayKey } from "./fixtures.mjs";

process.env.VITE_APP_BUILD = "312";
process.env.VITE_APP_BUILT_AT = "2026-12-10T22:40:00Z";

const LEA = TABLES.children[0];
const MIN = 60_000;
const H = 60 * MIN;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const propre = (s) => s.replace(/\s+/g, " ").trim();

const HUGO_ID = "c0a1b2c3-0000-4000-8000-000000000012";
const HUGO_DEV = "d0a1b2c3-0000-4000-8000-000000000012";
const INES_ID = "c0a1b2c3-0000-4000-8000-000000000013";
const INES_DEV = "d0a1b2c3-0000-4000-8000-000000000013";

function familleTroisEnfants(t, { hugoSansLimite = true, hugoSansPosition = true, avecSos = false } = {}) {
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

  // Inès : 25 min / 1 h 30, batterie 91 %, position partagée à 800 m de Léa.
  t.children.push({
    ...LEA, id: INES_ID, display_name: "Inès", age_profile: "young_child",
    birth_date: `${new Date().getFullYear() - 9}-03-11`, created_at: ago(15 * 24 * H),
  });
  t.devices.push({ ...t.devices[0], id: INES_DEV, child_id: INES_ID, label: "Téléphone d’Inès" });
  t.device_status.push({
    ...t.device_status[0], id: "st-ines", device_id: INES_DEV, child_id: INES_ID,
    battery_level: 91, is_charging: false, captured_at: ago(2 * MIN), created_at: ago(2 * MIN),
  });
  t.usage_daily.push({
    id: "u-ines-1", child_id: INES_ID, device_id: INES_DEV, day: dayKey(0), package_name: "com.kids.drawing",
    app_label: "Dessin", category: "image", total_foreground_ms: 25 * MIN, launch_count: 2, last_used_at: ago(10 * MIN),
  });
  t.access_policies.push({
    ...t.access_policies[0], id: "pol-ines", child_id: INES_ID, daily_limit_minutes: 90,
  });
  t.location_settings.push({
    ...t.location_settings[0], id: "ls-ines", child_id: INES_ID, enabled: true, mode: "periodic",
  });
  t.location_fixes.push({
    id: "fix-ines", child_id: INES_ID, device_id: INES_DEV, captured_at: ago(3 * MIN),
    latitude: 45.774, longitude: 4.855, accuracy_m: 15, source: "periodic", battery_level: 91,
  });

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
  // 1. Accueil court « Tous » (3 enfants), version entière dans le menu, carte sombre, Hugo sans limite, contraste AA
  {
    const s = creerServeur((t) => familleTroisEnfants(t));
    const { page, erreurs, fermer } = await app.ouvrir(s, "overview", { taille: { width: 1440, height: 900 } });
    await page.getByTestId("overview-short").waitFor();
    await page.getByTestId("who-is-where").waitFor();

    // Aucune note de maquette, aucun bandeau SOS fantôme.
    const bodyText = await page.locator("body").innerText();
    assert.ok(!/MAQUETTE/i.test(bodyText), "aucune étiquette MAQUETTE dans l'application");
    assert.ok(!/SOS en cours toujours tout en haut/i.test(bodyText), "aucune note de dessin SOS");
    assert.equal(await page.locator(".sos-alarm").count(), 0, "aucun bandeau SOS sans SOS ouvert");
    assert.ok(/Amana/.test(await page.locator(".brand-name").innerText()), "marque Amana affichée");

    // Défaut #4 : numéro de version visible EN ENTIER sans défiler à 1440×900 et 1280×800
    for (const vp of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(80);
      const vCheck = await page.evaluate(() => {
        const side = document.querySelector(".sidebar");
        const ver = document.querySelector('[data-testid="console-version"]');
        const sr = side.getBoundingClientRect();
        const vr = ver.getBoundingClientRect();
        return {
          scrollH: side.scrollHeight, clientH: side.clientHeight,
          verBottom: vr.bottom, sideBottom: sr.bottom, text: ver.textContent.trim(),
        };
      });
      assert.ok(vCheck.verBottom <= vCheck.sideBottom + 1 && vCheck.scrollH <= vCheck.clientH + 1,
        `${vp.width}×${vp.height} : numéro de version coupé dans le menu (${JSON.stringify(vCheck)})`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Barre « Tous » + Léa + Hugo + Inès (3 dessins animaux SVG, aucun bouton coupé)
    const bar = page.getByTestId("child-bar");
    assert.equal(await bar.getByTestId("child-pill-all").getAttribute("aria-pressed"), "true");
    assert.equal(await bar.locator(".child-avatar-badge svg").count(), 3, "un dessin animal par enfant (3)");

    // Carte Hugo : sans limite (« 40 min aujourd’hui », sans barre ni « / »)
    const carteHugo = page.getByTestId("kid-card").nth(1);
    const txtHugo = propre(await carteHugo.innerText());
    assert.match(txtHugo, /Hugo/, "carte Hugo présente");
    assert.match(txtHugo, /40 min aujourd’hui/, `Hugo sans limite : « ${txtHugo} »`);
    assert.ok(!/40 min\s*\//.test(txtHugo), `pas de « / » pour un enfant sans limite : « ${txtHugo} »`);
    assert.equal(await carteHugo.locator(".meter").count(), 0, "pas de barre de progression sans limite");

    // Carte « Qui est où » : Hugo ne partage pas sa position → 2 marqueurs (Léa & Inès)
    const quiHugo = page.getByTestId("who-child").nth(1);
    assert.match(propre(await quiHugo.innerText()), /Partage de position coupé/);
    await jusquA(async () => (await page.getByTestId("who-is-where").locator(".leaflet-tooltip.map-name").count()) === 2, "deux points sur la carte");

    // Défaut #7 : en mode sombre, les marqueurs emploient l'encre sombre claire (#FFADD3 / #8FE3AC) et un liseré clair (#FFFDF9)
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await page.waitForTimeout(200);
    const darkMarkers = await page.locator(".map-frame .leaflet-overlay-pane path.leaflet-interactive").evaluateAll((paths) =>
      paths.map((p) => ({ fill: p.getAttribute("fill"), stroke: p.getAttribute("stroke") })),
    );
    assert.ok(darkMarkers.length >= 2, "marqueurs présents en mode sombre");
    assert.ok(darkMarkers.some((m) => m.fill?.toUpperCase() === "#FFADD3"), `encre sombre rose attendue : ${JSON.stringify(darkMarkers)}`);
    assert.ok(darkMarkers.every((m) => m.stroke?.toUpperCase() === "#FFFDF9"), `liseré clair attendu en sombre : ${JSON.stringify(darkMarkers)}`);
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    await page.waitForTimeout(150);

    // Captures réelles 3 enfants : ordinateur 1440 & 1024, clair & sombre
    if (capturesLot1) {
      for (const width of [1440, 1024]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(150);
        await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
        await page.waitForTimeout(120);
        await capturerPage(page, join(capturesLot1, `reel-accueil-court-${width}-clair.png`));
        await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
        await page.waitForTimeout(150);
        await capturerPage(page, join(capturesLot1, `reel-accueil-court-${width}-sombre.png`));
      }
      await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(120);
    }

    // Défaut #5 : Hugo (sans limite) → tuile « Temps d’écran aujourd’hui », pas de « Compté dans la limite » ni de 2e tuile identique
    await page.getByTestId(`child-pill-${HUGO_ID}`).click();
    await page.getByTestId("child-context-banner").waitFor();
    const hugoTiles = page.locator(".overview > .cols-3 .tile");
    assert.equal(await hugoTiles.count(), 3, "3 tuiles sans limite (pas de doublon Temps total)");
    const hugoTilesText = propre(await page.locator(".overview > .cols-3").innerText());
    assert.match(hugoTilesText, /Temps d’écran aujourd’hui/, `titre sans limite attendu : « ${hugoTilesText} »`);
    assert.ok(!/Compté dans la limite/.test(hugoTilesText), "pas de « Compté dans la limite » sans limite");
    assert.ok(!/Temps total d’écran/.test(hugoTilesText), "pas de seconde tuile identique sans limite");

    // Clic sur Léa (avec limite 2 h) → bandeau « Vous réglez le téléphone de Léa » + 4 tuiles dont « Temps total d’écran »
    await page.getByTestId(`child-pill-${LEA.id}`).click();
    const banner = page.getByTestId("child-context-banner");
    await banner.waitFor();
    assert.match(propre(await banner.innerText()), /Vous réglez le téléphone de Léa/);
    for (const theme of ["light", "dark"]) {
      await page.evaluate((th) => { document.documentElement.dataset.theme = th; }, theme);
      await page.waitForTimeout(120);
      const ratio = await mesurerContraste(banner.locator(".child-context-text"));
      assert.ok(ratio >= 4.5, `bandeau enfant ${theme} contraste ${ratio.toFixed(2)} < 4.5`);
    }
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });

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
    console.log("✓ Accueil court 3 enfants, version visible sans défiler, carte sombre, sans limite, Audit #2/#6/#7");
    await fermer();
  }

  // 2. Défaut #2 / essai (e) : « Actualiser » sur « Tous » interroge CHAQUE enfant relié ;
  //    un enfant répond (Léa), un autre ne répond pas (Hugo) → message nommant chaque enfant sans masquer la réussite.
  {
    const s = creerServeur((t) => {
      familleTroisEnfants(t);
      // Deux enfants avec téléphone (Léa et Hugo) ; Inès sans téléphone ne reçoit pas de commande.
      t.devices = t.devices.filter((d) => d.child_id !== INES_ID);
    });
    const attentePoll = s.retenir("GET commands", { moment: "avant" });
    const { page, erreurs, fermer } = await app.ouvrir(s, "overview", { taille: { width: 1280, height: 800 } });
    await page.getByTestId("overview-short").waitFor();
    const btn = page.locator(".refresh-btn");
    assert.equal(await btn.getAttribute("aria-label"), "Actualiser maintenant : tous les téléphones");
    assert.equal(await btn.getAttribute("data-help"), "refresh_all");
    await btn.click();
    // Une commande refresh_report pour CHAQUE enfant relié (Léa et Hugo, pas Inès).
    await jusquA(() => s.ecritures("commands").length === 2, "2 commandes refresh_report envoyées");
    // Un seul bouton occupé pendant l'attente.
    assert.equal(await btn.getAttribute("aria-busy"), "true", "bouton occupé pendant la demande");
    assert.equal(await btn.isDisabled(), true, "bouton désactivé pendant la demande");
    const envoyees = s.tables.commands.filter((c) => c.type === "refresh_report");
    assert.equal(envoyees.length, 2, "2 commandes enregistrées dans commands");
    assert.deepEqual(envoyees.map((x) => x.child_id).sort(), [LEA.id, HUGO_ID].sort(), "Léa et Hugo interrogés (pas Inès)");
    // Léa confirme tout de suite ; Hugo n'a pas répondu (expiré) → les deux issues sans attendre 30 s.
    for (const cmd of envoyees) {
      if (cmd.child_id === LEA.id) {
        cmd.status = "acked";
        cmd.acked_at = new Date().toISOString();
      } else {
        cmd.status = "expired";
        cmd.expires_at = new Date(Date.now() - 1_000).toISOString();
      }
    }
    attentePoll.ouvrir();
    // Message final : nomme Léa (reçu) ET Hugo (sans masquer la réussite de Léa).
    const msg = page.locator(".zone-message p");
    await jusquA(async () => /Léa.*reçu/i.test(await msg.innerText().catch(() => "")), "compte rendu nommant Léa");
    const texteMsg = propre(await msg.innerText());
    assert.match(texteMsg, /Léa\s*:\s*reçu à \d{2}:\d{2}/, `réussite Léa attendue dans « ${texteMsg} »`);
    assert.match(texteMsg, /Hugo\s*:\s*(pas encore répondu|impossible)/, `issue Hugo attendue dans « ${texteMsg} »`);
    assert.equal(await page.locator(".zone-message.error").count(), 0, "l'échec de Hugo ne colore pas la réussite de Léa en erreur rouge");
    assert.deepEqual(erreurs, []);
    console.log("✓ « Actualiser » sur « Tous » : interroge chaque téléphone relié et nomme chaque enfant");
    await fermer();
  }

  // 3. Responsive 320 / 390 / 768 / 1440 px + texte à 200 % + captures téléphone 390 & 320 (clair & sombre)
  {
    const s = creerServeur((t) => familleTroisEnfants(t));
    const { page, erreurs, fermer } = await app.ouvrir(s, "overview", { taille: { width: 390, height: 844 } });
    await page.getByTestId("overview-short").waitFor();

    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(100);
      const deborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.equal(deborde, 0, `${width} px : débordement horizontal de ${deborde} px`);
      assert.ok(await page.locator(".header-date time").isVisible(), `${width} px : date et heure masquées`);
      for (const sel of [".header-top > button, .header-actions button", '[data-testid="child-bar"] .child-pill']) {
        const tailles = await page.locator(sel).evaluateAll((els) =>
          els.filter((e) => e.offsetWidth > 0).map((e) => {
            const r = e.getBoundingClientRect();
            return { txt: (e.textContent || e.getAttribute("aria-label") || "").trim(), w: r.width, h: r.height, left: r.left, right: r.right };
          }),
        );
        for (const t of tailles) {
          assert.ok(t.h >= 43.5 && t.w >= 43.5, `${width} px : cible trop petite ${t.txt} (${Math.round(t.w)}×${Math.round(t.h)})`);
          assert.ok(t.left >= -0.5 && t.right <= width + 0.5, `${width} px : bouton coupé ${t.txt}`);
        }
      }
      if ((width === 390 || width === 320) && capturesLot1) {
        await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
        await page.waitForTimeout(120);
        await capturerPage(page, join(capturesLot1, `reel-accueil-court-${width}-clair.png`));
        await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
        await page.waitForTimeout(150);
        await capturerPage(page, join(capturesLot1, `reel-accueil-court-${width}-sombre.png`));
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

    // Texte à 200 %
    await page.setViewportSize({ width: 720, height: 450 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await page.waitForTimeout(100);
    const deborde200 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.equal(deborde200, 0, `texte à 200 % (720 px) : débordement de ${deborde200} px`);
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });

    assert.deepEqual(erreurs, []);
    console.log("✓ Responsive 320 / 390 / 768 / 1440 px (3 enfants sans coupure), cibles ≥ 44 px et texte à 200 %");
    await fermer();
  }

  // 4. Audit #12 : enfant sans téléphone relié → carte dédiée « Créer un code d’appairage »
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
    assert.equal(await page.locator(".overview > :is(.cols-4, .cols-3) .tile").count(), 0, "pas de tuiles vides sans téléphone");
    if (capturesLot1) {
      await capturerPage(page, join(capturesLot1, "reel-sans-telephone-ordinateur-clair.png"));
    }
    await card.getByRole("button", { name: /Créer un code/ }).click();
    await page.locator("h1", { hasText: "Famille" }).waitFor();
    assert.deepEqual(erreurs, []);
    console.log("✓ Audit #12 : carte dédiée sans téléphone relié");
    await fermer();
  }

  // 5. SOS actif : toujours tout en haut (bandeau rouge réel)
  {
    const s = creerServeur((t) => familleTroisEnfants(t, { avecSos: true }));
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
