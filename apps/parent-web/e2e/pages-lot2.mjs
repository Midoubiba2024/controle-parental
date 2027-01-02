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
    { id: "fs-lea", child_id: LEA.id, device_id: t.devices[0].id, vpn_active: true, last_active_at: ago(3 * MIN), updated_at: ago(3 * MIN), devices: { id: t.devices[0].id, label: "Téléphone de Léa", model: "Téléphone de Léa", revoked_at: null } },
    { id: "fs-ines", child_id: INES_ID, device_id: INES_DEV, vpn_active: true, last_active_at: ago(2 * MIN), updated_at: ago(2 * MIN), devices: { id: INES_DEV, label: "Téléphone d’Inès", model: "Téléphone d’Inès", revoked_at: null } },
    { id: "fs-hugo", child_id: HUGO_ID, device_id: HUGO_DEV, vpn_active: true, last_active_at: ago(1 * MIN), updated_at: ago(1 * MIN), devices: { id: HUGO_DEV, label: "Téléphone d’Hugo", model: "Téléphone d’Hugo", revoked_at: null } },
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
    // Relecture #8 : barre « Tous / Léa / Inès / Hugo » masquée sur ordinateur sur Famille.
    assert.equal(await page.getByTestId("child-bar").count(), 0, "barre d'enfants masquée sur Famille (ordinateur)");
    // Relecture #1 : la requête device_push_tokens ne demande NI endpoint NI token dans select.
    const wakeReqs = s.recues("GET device_push_tokens");
    assert.ok(wakeReqs.length >= 1, "device_push_tokens lu");
    for (const req of wakeReqs) {
      const sel = req.params.get("select") ?? "";
      assert.ok(!/\bendpoint\b|\btoken\b/.test(sel), `secret demandé dans select : « ${sel} »`);
    }
    const heroText = propre(await page.getByTestId("family-hero").innerText());
    assert.match(heroText, /3 appareils en forme, 1 à vérifier/, `synthèse attendue : « ${heroText} »`);
    const cards = page.getByTestId("device-card");
    assert.equal(await cards.count(), 4, "4 appareils affichés");
    assert.match(propre(await cards.first().innerText()), /Tablette de Léa/, "Tablette de Léa à vérifier en premier");
    assert.match(propre(await cards.nth(1).innerText()), /Téléphone de Léa/, "Téléphone de Léa sain en second");
    // Relecture #9 : « Relié le » (jamais « Appairé le ») ; « Relier un appareil » neutre si l'enfant a déjà un appareil.
    assert.match(propre(await cards.first().innerText()), /Relié le /);
    assert.ok(!/Appairé le /.test(await page.locator("main").innerText()), "« Appairé le » ne doit plus apparaître");
    const pairBtnClass = await page.getByTestId("pair-device").first().getAttribute("class");
    assert.ok(pairBtnClass?.includes("ghost") && !pairBtnClass?.includes("primary"), `Relier un appareil neutre avec appareils : « ${pairBtnClass} »`);
    // Relecture #7 : pas de pastille « actif » en doublon à côté de « En ligne · relevé … ».
    assert.equal(await page.locator(".device-card-meta .badge").count(), 0, "pas de pastille actif redondante");
    // Relecture #6 : « Réglages de cet enfant » replié par défaut, phrase d'appairage masquée avant appui.
    const settingsDrawers = page.getByTestId("child-settings-drawer");
    assert.equal(await settingsDrawers.count(), 3, "3 replis Réglages de cet enfant");
    for (let i = 0; i < 3; i++) assert.equal(await settingsDrawers.nth(i).getAttribute("open"), null, `repli enfant #${i} fermé par défaut`);
    assert.equal(await page.getByText(/L’appairage se fait toujours en mode Standard/).count(), 0, "phrase d'appairage masquée tant qu'on n'a pas cliqué Relier");
    // Relecture #5 : « v624 · Mise à jour prête » en orange (--c-warning), jamais rouge (--c-danger).
    const warnColors = await page.locator(".device-metric-v.tone-warn").first().evaluate((el) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--c-warning)";
      document.body.appendChild(probe);
      const warnColor = getComputedStyle(probe).color;
      probe.style.color = "var(--c-danger)";
      const dangerColor = getComputedStyle(probe).color;
      probe.remove();
      return { actual: getComputedStyle(el).color, warnColor, dangerColor };
    });
    assert.equal(warnColors.actual, warnColors.warnColor, `couleur attendue orange (${warnColors.warnColor}), obtenue ${warnColors.actual}`);
    assert.notEqual(warnColors.actual, warnColors.dangerColor, "jamais rouge pour une mise à jour prête");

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

  // Page 1 (relecture #2, #3, #9) : veille Android 1 h 10 neutre, filtre éteint par choix pas signalé, enfant sans appareil = bouton bleu nuit.
  {
    const s = creerServeur((t) => {
      familleLot2(t, { avecTabletteMuette: false });
      // Téléphone de Léa en veille Android normale (1 h 10) : neutre, pas un problème.
      t.devices[0].last_seen_at = ago(70 * MIN);
      t.app_update_status[0].reported_at = ago(70 * MIN);
      // Filtre Internet désactivé par choix pour Inès (enabled = false, vpn_active = false) : pas à vérifier.
      t.filter_policy = [
        ...t.filter_policy,
        { ...t.filter_policy[0], id: "fp-ines", child_id: INES_ID, enabled: false },
      ];
      t.filter_status.find((x) => x.device_id === INES_DEV).vpn_active = false;
      // Hugo n'a aucun appareil : « Relier un appareil » passe en bleu nuit (primary).
      t.devices = t.devices.filter((d) => d.child_id !== HUGO_ID);
    });
    const { page, erreurs, fermer } = await app.ouvrir(s, "family", { taille: { width: 1440, height: 900 } });
    await page.getByTestId("family-hero").waitFor();
    const heroText = propre(await page.getByTestId("family-hero").innerText());
    assert.match(heroText, /2 appareils en forme/, `veille 1 h 10 et filtre en pause ne comptent pas comme problèmes : « ${heroText} »`);
    assert.ok(!/à vérifier/i.test(heroText), `aucun appareil à vérifier attendu : « ${heroText} »`);
    assert.match(propre(await page.getByTestId("device-card").first().innerText()), /Dernier relevé il y a 1\s*h/, "veille normale libellée en neutre");
    assert.match(propre(await page.getByTestId("device-card").nth(1).innerText()), /Filtre en pause/, "filtre coupé par choix = en pause");
    // Hugo sans appareil → bouton « Relier un appareil » en bleu nuit (primary).
    const hugoCard = page.locator("article.child-card", { hasText: "Hugo" });
    const hugoBtnClass = await hugoCard.getByTestId("pair-device").getAttribute("class");
    assert.ok(hugoBtnClass?.includes("primary"), `Hugo sans appareil : bouton bleu nuit attendu, lu « ${hugoBtnClass} »`);
    assert.deepEqual(erreurs, []);
    console.log("✓ Page 1 Famille & appareils (relecture) : veille 1 h 10 neutre, filtre en pause non signalé, bouton bleu nuit si 0 appareil");
    await fermer();
  }

  // === PAGE 2 : Internet & sites (Audit #4, r04) — tiroirs repliés, hauteur mobile compacte, captures ===
  {
    const s = creerServeur((t) => familleLot2(t));
    const { page, erreurs, fermer } = await app.ouvrir(s, "filter", { taille: { width: 1440, height: 900 } });
    await page.getByTestId("filter-drawer-categories").waitFor();

    // Relecture #1 Page 2 : étiquette d'état « Filtrage actif » en haut à droite (vert, icône + libellé).
    const pill = page.getByTestId("filter-status-pill");
    assert.equal(propre(await pill.innerText()), "Filtrage actif", "étiquette Filtrage actif en haut à droite");
    assert.match(await pill.getAttribute("class") ?? "", /\bsage\b/, "étiquette active en vert (sage)");

    // Les 5 tiroirs de contenu sont repliés par défaut (aucune demande en attente ici).
    for (const id of ["filter-drawer-categories", "filter-drawer-lists", "filter-drawer-safesearch", "filter-drawer-journal", "filter-drawer-requests"]) {
      assert.equal(await page.getByTestId(id).getAttribute("open"), null, `tiroir ${id} replié par défaut`);
    }
    // Résumés vivants lisibles dans chaque en-tête replié.
    assert.match(propre(await page.getByTestId("filter-drawer-categories").innerText()), /6 catégories bloquées/);
    assert.match(propre(await page.getByTestId("filter-drawer-lists").innerText()), /2 sites autorisés.*2 sites interdits.*1 conflit à vérifier/);
    assert.match(propre(await page.getByTestId("filter-drawer-safesearch").innerText()), /Recherche sécurisée activée.*YouTube/);

    assert.equal(propre(await page.getByTestId("filter-journal-badge").innerText()), "10 aujourd’hui", "étiquette du jour avant le chevron");

    // Stabilité verticale à 390 px : cocher/décocher une catégorie ou ajouter/retirer un site ne fait jamais bouger le tiroir.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(80);
    const docY = (loc) => loc.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    await page.locator("#filter-categories > summary").click();
    const catCheck = page.locator("#filter-categories input[type=checkbox]").first();
    const catHBefore = (await page.locator("#filter-categories > summary").boundingBox()).height;
    const catYBefore = await docY(catCheck);
    await catCheck.click();
    await page.waitForTimeout(120);
    assert.ok(Math.abs((await page.locator("#filter-categories > summary").boundingBox()).height - catHBefore) <= 0.5, "Catégories 390 px : hauteur du résumé stable");
    assert.ok(Math.abs((await docY(catCheck)) - catYBefore) <= 1, "Catégories 390 px : la case n'a pas bougé");
    await catCheck.click();
    await page.locator("#filter-categories > summary").click();

    await page.locator("#filter-lists > summary").click();
    const listInput = page.locator("#filter-lists input[type=text]").first();
    const listHBefore = (await page.locator("#filter-lists > summary").boundingBox()).height;
    const listYBefore = await docY(listInput);
    await listInput.fill("exemple-stable.fr");
    await page.locator("#filter-lists button[type=submit]").first().click();
    await page.locator("#filter-lists").getByText("exemple-stable.fr").waitFor();
    assert.ok(Math.abs((await page.locator("#filter-lists > summary").boundingBox()).height - listHBefore) <= 0.5, "Listes 390 px (ajout) : hauteur du résumé stable");
    assert.ok(Math.abs((await docY(listInput)) - listYBefore) <= 1, "Listes 390 px (ajout) : le champ n'a pas bougé");
    // Retrait du site ajouté : la hauteur reste identique.
    await page.locator("#filter-lists").getByRole("button", { name: /exemple-stable\.fr/ }).click();
    await page.locator("#filter-lists").getByText("exemple-stable.fr").waitFor({ state: "detached" });
    assert.ok(Math.abs((await page.locator("#filter-lists > summary").boundingBox()).height - listHBefore) <= 0.5, "Listes 390 px (retrait) : hauteur du résumé stable");
    assert.ok(Math.abs((await docY(listInput)) - listYBefore) <= 1, "Listes 390 px (retrait) : le champ n'a pas bougé");
    await page.locator("#filter-lists > summary").click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(80);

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

  // Page 2 (relecture #1, #2, #3, #4) : demande en attente (tiroir ouvert en tête + capture),
  // troncature « plus de N sites aujourd'hui », échec de lecture (« Pas lu » + Réessayer), et états d'étiquette.
  {
    const s = creerServeur((t) => {
      familleLot2(t);
      // 1 demande d'accès en attente : le tiroir s'ouvre tout seul et passe en tête.
      t.requests = [
        {
          id: "req-browse-lot2", family_id: t.families[0].id, child_id: LEA.id, device_id: t.devices[0].id,
          kind: "browse", payload: { domain: "scratch.mit.edu" }, status: "pending",
          child_note: "Pour le club de code à l’école", parent_note: null, decided_by: null, decided_at: null,
          created_at: ago(8 * MIN),
        },
      ];
      // 505 événements aujourd'hui (> JOURNAL_PAGE_SIZE = 500) → le titre annonce « plus de N sites aujourd'hui ».
      t.domain_events = Array.from({ length: 505 }, (_, i) => ({
        id: `de-lot2-${i}`, family_id: t.families[0].id, child_id: LEA.id, device_id: t.devices[0].id,
        domain: `site${i % 40}.exemple.fr`, category: null, action: "allowed",
        occurred_at: ago((i + 1) * 1000),
      }));
    });
    const { page, erreurs, fermer } = await app.ouvrir(s, "filter", { taille: { width: 1440, height: 900 } });
    const reqDrawer = page.getByTestId("filter-drawer-requests");
    await reqDrawer.waitFor();
    assert.equal(await reqDrawer.evaluate((d) => d.open), true, "demande en attente : tiroir ouvert automatiquement");
    const [yReq, yCat] = await Promise.all([
      reqDrawer.boundingBox().then((b) => b.y),
      page.getByTestId("filter-drawer-categories").boundingBox().then((b) => b.y),
    ]);
    assert.ok(yReq < yCat, `tiroir Demandes attendu au-dessus de Catégories (${yReq} < ${yCat})`);
    assert.match(propre(await page.getByTestId("filter-journal-badge").innerText()), /^plus de \d+ aujourd’hui$/,
      "journal tronqué : étiquette « plus de N aujourd’hui » avant le chevron");

    if (capturesLot2) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(120);
      await capturerPage(page, join(capturesLot2, "reel-internet-demande-390-clair.png"));
    }
    assert.deepEqual(erreurs, []);
    await fermer();
  }

  // Page 2 (relecture #2) : échec de lecture → « Pas lu » + « Réessayer », jamais de zéros supposés.
  {
    const s = creerServeur((t) => familleLot2(t));
    s.refuser("GET filter_policy", { statut: 503, message: "service indisponible" });
    s.refuser("GET filter_rules", { statut: 503, message: "service indisponible" });
    s.refuser("GET requests", { statut: 503, message: "service indisponible" });
    s.refuser("GET domain_events", { statut: 503, message: "service indisponible" });
    const { page, erreurs, fermer } = await app.ouvrir(s, "filter", { taille: { width: 1280, height: 900 } });
    await page.getByTestId("filter-read-error").waitFor();
    assert.equal(await page.getByTestId("filter-read-error").getByRole("button", { name: "Réessayer" }).count(), 1, "bouton Réessayer présent");
    for (const id of ["filter-drawer-categories", "filter-drawer-lists", "filter-drawer-safesearch", "filter-drawer-journal", "filter-drawer-requests"]) {
      const txt = propre(await page.getByTestId(id).innerText());
      assert.match(txt, /Pas lu/, `tiroir ${id} doit dire « Pas lu » en échec : « ${txt} »`);
      assert.ok(!/Aucun site|Aucune demande|Aucune catégorie/i.test(txt), `tiroir ${id} ne doit jamais supposer zéro : « ${txt} »`);
    }
    assert.equal(propre(await page.getByTestId("filter-status-pill").innerText()), "Pas lu", "étiquette en haut dit Pas lu en échec");
    assert.deepEqual(erreurs, []);
    console.log("✓ Page 2 Internet & sites (relecture) : étiquette d'état, demande ouverte en tête, « plus de N », échec « Pas lu »");
    await fermer();
  }

  // === PAGE 3 : Position & trajets (Audit #11, r11) — carte en tête, 3 tiroirs, cases 44 px, échec « Pas lu », captures ===
  {
    const s = creerServeur((t) => {
      familleLot2(t);
      const fam = t.families[0].id;
      const maison = [t.geofences[0].center_lat, t.geofences[0].center_lng];
      t.location_fixes = [
        { id: "fix-lot2-1", family_id: fam, child_id: LEA.id, device_id: t.devices[0].id, captured_at: ago(4 * MIN), latitude: maison[0], longitude: maison[1], accuracy_m: 12, source: "periodic", battery_level: 76 },
        { id: "fix-lot2-2", family_id: fam, child_id: LEA.id, device_id: t.devices[0].id, captured_at: ago(25 * MIN), latitude: maison[0] + 0.001, longitude: maison[1] + 0.001, accuracy_m: 16, source: "periodic", battery_level: 78 },
      ];
      t.geofence_events = [
        { id: "ge-lot2-1", family_id: fam, child_id: LEA.id, device_id: t.devices[0].id, geofence_id: t.geofences[0].id, geofence_name: "Maison", transition: "enter", occurred_at: ago(15 * MIN), created_at: ago(15 * MIN) },
        { id: "ge-lot2-2", family_id: fam, child_id: LEA.id, device_id: t.devices[0].id, geofence_id: t.geofences[1].id, geofence_name: "École des Tilleuls", transition: "exit", occurred_at: ago(35 * MIN), created_at: ago(35 * MIN) },
      ];
    });
    const { page, erreurs, fermer } = await app.ouvrir(s, "location", { taille: { width: 1440, height: 900 } });
    await page.getByTestId("location-locate-card").waitFor();

    // Bloc principal en tête : « Où est Léa ? », sous-titre zone + batterie + précision, bouton bleu nuit, adresse exacte + transparence.
    const hero = propre(await page.getByTestId("location-locate-card").innerText());
    assert.match(hero, /Où est Léa \?/);
    assert.match(hero, /Maison/);
    assert.match(hero, /précision ±12 m/);
    assert.match(hero, /batterie 76 %/);
    assert.match(hero, /Partage transparent · visible par Léa/);
    const askBtn = page.getByRole("button", { name: "Demander la position" });
    assert.match(await askBtn.getAttribute("class") ?? "", /\bprimary\b/, "Demander la position en bleu nuit");

    // 3 tiroirs repliés par défaut + étiquette droite « 2 aujourd'hui » sur Zones.
    for (const id of ["location-drawer-settings", "location-drawer-history", "location-drawer-zones"]) {
      assert.equal(await page.getByTestId(id).getAttribute("open"), null, `tiroir ${id} replié par défaut`);
    }
    assert.match(propre(await page.getByTestId("location-zones-badge").innerText()), /2 aujourd’hui/);

    // Captures 1440 px clair & sombre.
    if (capturesLot2) {
      await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
      await page.waitForTimeout(150);
      await capturerPage(page, join(capturesLot2, "reel-position-1440-clair.png"));
      await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
      await page.waitForTimeout(150);
      await capturerPage(page, join(capturesLot2, "reel-position-1440-sombre.png"));
      await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    }

    // Cases à cocher ≥ 44 × 44 px dans les tiroirs (Audit #11).
    await page.locator("#location-history-drawer > summary").click();
    const checkBox = await page.locator("#positions-history .row-check-hit").first().boundingBox();
    assert.ok(checkBox && checkBox.width >= 43.5 && checkBox.height >= 43.5, `case positions < 44 px : ${JSON.stringify(checkBox)}`);
    await page.locator("#location-history-drawer > summary").click();

    await page.locator("#location-zones-drawer > summary").click();
    const zoneCheck = await page.locator("#location-zones-drawer .row-check-hit").first().boundingBox();
    assert.ok(zoneCheck && zoneCheck.width >= 43.5 && zoneCheck.height >= 43.5, `case zones < 44 px : ${JSON.stringify(zoneCheck)}`);
    await page.locator("#location-zones-drawer > summary").click();

    // Captures 390 px clair & sombre + responsive 320→1440 px + AA + 200 %.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(120);
    if (capturesLot2) {
      await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
      await page.waitForTimeout(150);
      await capturerPage(page, join(capturesLot2, "reel-position-390-clair.png"));
      await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
      await page.waitForTimeout(150);
      await capturerPage(page, join(capturesLot2, "reel-position-390-sombre.png"));
      await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    }

    for (const theme of ["light", "dark"]) {
      await page.evaluate((th) => { document.documentElement.dataset.theme = th; }, theme);
      await page.waitForTimeout(80);
      const ratio = await mesurerContraste(page.locator("#location-settings-drawer .filter-drawer-txt strong"));
      assert.ok(ratio >= 4.5, `Position titre tiroir (${theme}) contraste ${ratio.toFixed(2)} < 4.5`);
    }
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });

    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(80);
      const deborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.equal(deborde, 0, `Position ${width} px : débordement de ${deborde} px`);
    }
    await page.setViewportSize({ width: 720, height: 450 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await page.waitForTimeout(80);
    const deborde200 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.equal(deborde200, 0, `Position 200 % : débordement de ${deborde200} px`);
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });

    assert.deepEqual(erreurs, []);
    console.log("✓ Page 3 Position & trajets : carte en tête, 3 tiroirs, cases 44 px, AA clair/sombre, 320→1440 px & 200 %");
    await fermer();
  }

  // Page 3 (échec de lecture) : « Pas lu » + « Réessayer », jamais de zéros supposés.
  {
    const s = creerServeur((t) => familleLot2(t));
    s.refuser("GET location_settings", { statut: 503, message: "service indisponible" });
    s.refuser("GET location_fixes", { statut: 503, message: "service indisponible" });
    s.refuser("GET geofence_events", { statut: 503, message: "service indisponible" });
    const { page, erreurs, fermer } = await app.ouvrir(s, "location", { taille: { width: 1280, height: 900 } });
    await page.getByTestId("location-read-error").waitFor();
    assert.equal(await page.getByTestId("location-read-error").getByRole("button", { name: "Réessayer" }).count(), 1);
    for (const id of ["location-drawer-settings", "location-drawer-history", "location-drawer-zones"]) {
      const txt = propre(await page.getByTestId(id).innerText());
      assert.match(txt, /Pas lu/, `tiroir ${id} doit dire Pas lu en échec : « ${txt} »`);
      assert.ok(!/Aucun passage|Partage coupé/i.test(txt), `tiroir ${id} ne doit pas supposer un état : « ${txt} »`);
    }
    assert.deepEqual(erreurs, []);
    console.log("✓ Page 3 Position & trajets (échec de lecture) : « Pas lu » + « Réessayer »");
    await fermer();
  }
} finally {
  await app.arreter();
}
