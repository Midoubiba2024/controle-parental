#!/usr/bin/env node
/* =============================================================================
   P2 — Le retour d'une étape (useStepValue) dans les trois onglets du lot D :
   - Internet & sites : liste de sites ouverte en entier (« Tout afficher ») →
     bouton « Retour » du bandeau + Précédent/Suivant du navigateur ; les boîtes
     de confirmation gardent leur bouton Annuler.
   - Position & trajets : trajet ouvert sur la carte depuis « Historique des
     trajets » ET arrêt/trajet ouvert depuis « Arrêts et trajets » → « Retour »
     + Précédent du navigateur.
   - Messagerie : recherche ouverte dans la conversation ET jour choisi dans
     « Applications de messagerie » → « Retour » + Précédent/Suivant.
   Captures 1280 px et 390 px. Données 100 % fictives (famille DURAND, Léa).
   ============================================================================= */
import assert from "node:assert/strict";
import { join } from "node:path";
import { creerServeur, demarrer, pause } from "./lib/console-simulee.mjs";
import { capturerPage } from "./lib/capture-page.mjs";
import { TABLES, dayKey } from "./fixtures.mjs";

const FAM = TABLES.families[0].id;
const CHILD = TABLES.children[0].id;
const DEV = TABLES.devices[0].id;
const MAISON = [TABLES.geofences[0].center_lat, TABLES.geofences[0].center_lng];
const ECOLE = [TABLES.geofences[1].center_lat, TABLES.geofences[1].center_lng];
const entre = (a, b, part) => [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part];
const FUSEAU = "Europe/Paris";
const cle = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: FUSEAU, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
function jour(n) {
  const [a, m, j] = cle(new Date()).split("-").map(Number);
  return cle(new Date(Date.UTC(a, m - 1, j - n, 12)));
}
function a(n, heures, minutes = 0) {
  const [h, min] = [heures + Math.floor(minutes / 60), minutes % 60];
  const [an, m, j] = jour(n).split("-").map(Number);
  for (const decalage of [1, 2]) {
    const t = new Date(Date.UTC(an, m - 1, j, h - decalage, min));
    const lu = new Intl.DateTimeFormat("fr-FR", { timeZone: FUSEAU, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t);
    if (cle(t) === jour(n) && lu === `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`) return t.toISOString();
  }
  throw new Error(`heure introuvable : ${jour(n)} ${h}:${min}`);
}

async function repos(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await pause(60);
}

const app = await demarrer({ nom: "retour-lotd", port: 4204 });
const retour = (page) => page.locator(".topbar").getByRole("button", { name: "Retour", exact: true });

try {
  // 1. Internet & sites : liste ouverte en entier + confirmation garde son bouton Annuler
  {
    const s = creerServeur((t) => {
      t.filter_rules = Array.from({ length: 15 }, (_, i) => ({
        id: `ra-${i}`, family_id: FAM, child_id: CHILD,
        domain: `site-${String(i + 1).padStart(2, "0")}.exemple`, action: "allow", note: null,
        created_at: new Date().toISOString(),
      }));
    });
    const { page, erreurs, fermer } = await app.ouvrir(s, "filter", { taille: { width: 1280, height: 900 } });
    await page.locator("#filter-lists > summary").click();
    const carteBlanche = page.getByTestId("site-list-allow");
    const toutAfficher = carteBlanche.getByRole("button", { name: "Tout afficher" });
    await toutAfficher.waitFor();
    assert.equal(await retour(page).count(), 0, "pas de Retour au départ");

    // Ouvrir la liste en entier → étape poussée, bouton Retour visible
    await toutAfficher.click();
    await retour(page).waitFor();
    await carteBlanche.getByRole("button", { name: "Réduire la liste" }).waitFor();
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await repos(page);
      await capturerPage(page, join(app.captures, `p2-retour-filtrage-${width}.png`));
    }
    await page.setViewportSize({ width: 1280, height: 900 });

    // Retour du bandeau referme la liste
    await retour(page).click();
    await retour(page).waitFor({ state: "detached" });
    await toutAfficher.waitFor();

    // Suivant / Précédent du navigateur rouvre puis referme
    await page.goForward();
    await retour(page).waitFor();
    await carteBlanche.getByRole("button", { name: "Réduire la liste" }).waitFor();
    await page.goBack();
    await retour(page).waitFor({ state: "detached" });
    await toutAfficher.waitFor();

    // Une confirmation (adresse protégée) garde son bouton Annuler et n'ajoute pas d'étape Retour
    const carteNoire = page.getByTestId("site-list-block");
    await carteNoire.getByRole("textbox").fill("google.com");
    await carteNoire.getByRole("button", { name: "Bloquer" }).click();
    const confirm = carteNoire.locator(".confirm-box");
    await confirm.waitFor();
    assert.equal(await retour(page).count(), 0, "une confirmation garde son propre bouton Annuler");
    await confirm.getByRole("button", { name: "Annuler" }).click();
    await confirm.waitFor({ state: "detached" });

    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ P2 — Internet & sites : liste affichée en entier sur useStepValue, confirmations inchangées");
  }

  // 2. Position & trajets : trajet de l'historique ET étape d'Arrêts et trajets
  {
    let n = 0;
    const pos = (quand, [latitude, longitude]) => ({
      id: `f-p2-${++n}`, family_id: FAM, child_id: CHILD, device_id: DEV, captured_at: quand,
      latitude, longitude, accuracy_m: 12, source: "periodic", battery_level: 80,
    });
    const fixes = [
      pos(a(1, 7, 0), MAISON), pos(a(1, 7, 15), MAISON), pos(a(1, 7, 30), MAISON),
      pos(a(1, 7, 45), entre(MAISON, ECOLE, 0.5)),
      pos(a(1, 8, 0), ECOLE), pos(a(1, 8, 15), ECOLE), pos(a(1, 8, 30), ECOLE),
      pos(a(0, 0, 1), MAISON),
    ];
    const s = creerServeur((t) => { t.location_fixes = fixes; });
    s.rpc.location_days = () => [
      { day: jour(0), count: 1, first_at: a(0, 0, 1), last_at: a(0, 0, 1) },
      { day: jour(1), count: 7, first_at: a(1, 7, 0), last_at: a(1, 8, 30) },
    ];
    s.rpc.location_track = (args) => {
      const [from, to] = [Date.parse(args.p_from), Date.parse(args.p_to)];
      const pts = fixes.filter((f) => Date.parse(f.captured_at) >= from && Date.parse(f.captured_at) < to)
        .sort((x, y) => x.captured_at.localeCompare(y.captured_at))
        .map((f) => ({ t: f.captured_at, lat: f.latitude, lng: f.longitude, acc: f.accuracy_m, src: f.source, dev: 0 }));
      return { step_sec: 0, truncated: false, devices: [DEV], points: pts };
    };
    const { page, erreurs, fermer } = await app.ouvrir(s, "location", { taille: { width: 1280, height: 900 } });

    // 2a. Étape dans « Arrêts et trajets » (jour d'hier)
    await page.getByRole("group", { name: "Période affichée sur la carte" }).getByRole("button", { name: "Hier", exact: true }).click();
    const arret = page.getByRole("button", { name: /Arrêt — École des Tilleuls/ });
    await arret.waitFor();
    await arret.click();
    assert.equal(await arret.getAttribute("aria-pressed"), "true", "arrêt sélectionné");
    await retour(page).waitFor();
    await page.goBack();
    await retour(page).waitFor({ state: "detached" });
    assert.equal(await arret.getAttribute("aria-pressed"), "false", "Précédent désélectionne l'arrêt");

    // 2b. Trajet dans « Historique des trajets »
    await page.locator("#location-history-drawer > summary").click();
    const carteTrajets = page.getByTestId("trips-history-card");
    await carteTrajets.getByTestId("period-more-btn").click();
    await carteTrajets.getByTestId("period-more-menu").locator('[data-period="yesterday"]').click();
    const ligneTrajet = carteTrajets.locator(".trip-history-item").first();
    await ligneTrajet.waitFor();
    await ligneTrajet.click();
    assert.equal(await ligneTrajet.getAttribute("aria-pressed"), "true");
    await retour(page).waitFor();
    await retour(page).click();
    await retour(page).waitFor({ state: "detached" });
    assert.equal(await ligneTrajet.getAttribute("aria-pressed"), "false", "Retour ferme le trajet affiché");

    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ P2 — Position & trajets : arrêt et trajet de l'historique sur useStepValue");
  }

  // 3. Messagerie : recherche ouverte + jour sélectionné dans Applications de messagerie
  {
    const s = creerServeur((t) => {
      t.usage_daily = [
        ...t.usage_daily,
        { id: "msg-d0", child_id: CHILD, device_id: DEV, day: dayKey(0), package_name: "com.whatsapp", app_label: "WhatsApp", category: "social", total_foreground_ms: 15 * 60_000, launch_count: 4, last_used_at: new Date().toISOString() },
        { id: "msg-d1", child_id: CHILD, device_id: DEV, day: dayKey(1), package_name: "com.whatsapp", app_label: "WhatsApp", category: "social", total_foreground_ms: 25 * 60_000, launch_count: 6, last_used_at: new Date(Date.now() - 86_400_000).toISOString() },
      ];
    });
    const { page, erreurs, fermer } = await app.ouvrir(s, "messages", { taille: { width: 1280, height: 900 } });

    // 3a. Recherche dans la conversation
    await page.getByTestId("chat-search-toggle").click();
    await page.locator("#chat-search-bar").waitFor();
    await retour(page).waitFor();
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await repos(page);
      await capturerPage(page, join(app.captures, `p2-retour-messagerie-${width}.png`));
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goBack();
    await page.locator("#chat-search-bar").waitFor({ state: "detached" });
    await retour(page).waitFor({ state: "detached" });

    // 3b. Jour choisi dans « Applications de messagerie »
    const carteApps = page.getByTestId("messaging-apps-card");
    await carteApps.getByRole("group", { name: "Période des applications de messagerie" })
      .getByRole("button", { name: "7 jours", exact: true }).click();
    const secondJour = carteApps.locator(".msg-day-btn").nth(1);
    await secondJour.waitFor();
    await secondJour.click();
    assert.equal(await secondJour.getAttribute("aria-pressed"), "true");
    await retour(page).waitFor();
    await retour(page).click();
    await retour(page).waitFor({ state: "detached" });
    assert.equal(await secondJour.getAttribute("aria-pressed"), "false");

    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ P2 — Messagerie : recherche et jour des applications de messagerie sur useStepValue");
  }
} finally {
  await app.arreter();
}
