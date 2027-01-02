import { capturerPage } from "./lib/capture-page.mjs";
import assert from "node:assert/strict";
import { join } from "node:path";
import { creerServeur, demarrer } from "./lib/console-simulee.mjs";

const app = await demarrer({ nom: "periodes", port: 4196 });

async function verifierRangee(page, selector) {
  const mesure = await page.locator(selector).evaluate((el) => {
    const boutons = [...el.querySelectorAll(":scope > button, :scope > .period-more-wrap > button")];
    const actif = el.querySelector("[aria-pressed=true]")?.getBoundingClientRect();
    const cadre = el.getBoundingClientRect();
    return {
      lignes: new Set(boutons.map((b) => Math.round(b.getBoundingClientRect().y))).size,
      hauteurs: boutons.map((b) => b.getBoundingClientRect().height),
      deborde: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      actifVisible: !!actif && actif.left >= Math.max(0, cadre.left) - 1 && actif.right <= Math.min(innerWidth, cadre.right) + 1,
    };
  });
  assert.equal(mesure.lignes, 1, `${selector} reste sur une rangée (${mesure.lignes} lignes)`);
  assert.ok(mesure.hauteurs.every((h) => h >= 44), `${selector} garde des cibles de 44 px (${mesure.hauteurs})`);
  assert.ok(mesure.actifVisible, `${selector} garde le choix actif visible`);
  assert.equal(mesure.deborde, 0, `${selector} ne fait pas déborder la page`);
}

async function choisirDansPlus(scope, period) {
  await scope.getByTestId("period-more-btn").click();
  const menu = scope.getByTestId("period-more-menu");
  await menu.waitFor();
  const item = menu.locator(`[data-period="${period}"]`);
  assert.ok((await item.boundingBox()).height >= 44, `menu Plus (${period}) ≥ 44 px`);
  await item.click();
}

/** Contraste (WCAG) de chaque texte d'un bloc, sur les couleurs réellement superposées. */
const contrastes = (bloc) => bloc.evaluate((racine) => {
  const toile = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  const pixel = (couleurs) => {
    toile.clearRect(0, 0, 1, 1);
    for (const c of couleurs) { toile.fillStyle = c; toile.fillRect(0, 0, 1, 1); }
    return toile.getImageData(0, 0, 1, 1).data;
  };
  const clarte = ([r, v, b]) => {
    const [x, y, z] = [r, v, b].map((n) => n / 255).map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  };
  return [racine, ...racine.querySelectorAll("*")]
    .filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && el.checkVisibility())
    .map((el) => {
      const fonds = [];
      for (let p = el; p; p = p.parentElement) fonds.unshift(getComputedStyle(p).backgroundColor);
      const [min, max] = [pixel(["white", ...fonds]), pixel(["white", ...fonds, getComputedStyle(el).color])].map(clarte).sort((a, b) => a - b);
      return { texte: el.textContent.trim(), rapport: (max + 0.05) / (min + 0.05) };
    });
});

try {
  {
    const s = creerServeur((tables) => {
      tables.time_grants.push({ family_id: tables.families[0].id, child_id: tables.children[0].id,
        grant_date: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date()), bonus_minutes: 17 });
    });
    const panne = s.refuser("GET time_grants", { statut: 403 });
    const { page, fermer } = await app.ouvrir(s, "requests");
    const resume = page.getByTestId("requests-summary");
    assert.match(await resume.innerText(), /Impossible de charger les bonus/);
    panne.retirer();
    const lectures = s.recues("GET requests").length;
    await resume.getByRole("button", { name: "Réessayer" }).click();
    await resume.getByText(/Bonus sur toutes les limites · 17.min/).waitFor();
    assert.equal(await resume.getByRole("alert").count(), 0);
    assert.equal(s.recues("GET requests").length, lectures);
    await fermer();
    console.log("✓ Échec puis reprise de la seule lecture des bonus du jour");
  }
  for (const [anciennete, periode] of [[1, "Hier"], [45, "Tout"], [null, null]]) {
    const s = creerServeur((tables) => {
      const now = new Date();
      const modele = tables.requests[2];
      const alerte = tables.parent_alerts[0];
      tables.parent_alerts = [{ ...alerte, source_table: "requests", source_id: modele.id }];
      tables.requests = Array.from({ length: 100 }, (_, i) => ({
        ...modele, id: `autre-${i}`, decided_at: now.toISOString(), created_at: now.toISOString(),
      }));
      if (anciennete) {
        const jour = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
        const date = new Date(Date.parse(jour + "T12:00:00Z") - anciennete * 86400000).toISOString();
        tables.requests.push({ ...modele, created_at: date, decided_at: date, parent_note: "Séance de dessin" });
      }
    });
    const { page, fermer } = await app.ouvrir(s, "alerts");
    // L'alerte d'une demande déjà traitée est lue d'office : « Toutes » la montre encore.
    await page.getByRole("button", { name: "Toutes", exact: true }).click();
    await page.locator(".alert-item .alert-text").click();
    if (periode) {
      const cible = page.locator(".request-history .step-source");
      await cible.waitFor();
      assert.match(await cible.innerText(), /Séance de dessin/);
      assert.equal(await page.locator(".request-history [aria-pressed=true]").innerText(), periode);
      await page.locator(".request-history .screen-periods button").first().click();
      assert.equal(await cible.count(), 0);
    } else {
      await page.getByText("La demande de cette alerte n’est plus disponible.").waitFor();
    }
    assert.ok(s.recues("GET requests").some((r) => r.params.get("id") === "eq.req-3"));
    await fermer();
    console.log("✓ Demande au-delà des 100 dernières depuis une alerte", periode ?? "introuvable");
  }
  for (const enrichi of [true, false]) {
    const s = creerServeur((tables) => {
      const appel = tables.comm_events[0];
      tables.comm_events = Array.from({ length: 501 }, (_, i) => ({ ...appel, id: `appel-${i}` }));
    });
    if (enrichi) s.rpc.calls_list_with_numbers = ({ p_limit }, tables) => tables.comm_events.slice(0, p_limit);
    else s.refuser("RPC calls_list_with_numbers", { statut: 404 });
    const { page, fermer } = await app.ouvrir(s, "calls");
    for (const period of ["30d", "all"]) {
      await choisirDansPlus(page.locator(".screen-periods"), period);
      assert.equal(await page.locator(".calls tbody tr").count(), 500);
      assert.equal(await page.getByText(/500 appels les plus récents/).count(), 1);
    }
    await fermer();
    console.log("✓ Plafond des appels annoncé sur 30 jours et Tout, lecture enrichie", enrichi);
  }
  {
    const s = creerServeur((tables) => {
      const now = new Date().toISOString();
      tables.requests.push({ ...tables.requests[1], id: "accord", status: "approved", decided_at: now });
      tables.time_grants.push({ family_id: tables.families[0].id, child_id: tables.children[0].id,
        grant_date: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date()), bonus_minutes: 22 });
    });
    const { page, fermer } = await app.ouvrir(s, "requests");
    assert.equal(await page.locator(".request-history .alert-item").count(), 1);
    assert.match(await page.getByTestId("requests-summary").innerText(), /Bonus sur toutes les limites · 22.min/);
    assert.match(await page.locator(".bonus-form").innerText(), /\+ 15 min sur toutes les limites aujourd’hui/);
    assert.equal(await page.getByRole("heading", { name: "Offrir un bonus", exact: true }).count(), 1);
    assert.equal(await page.getByRole("heading", { name: "Octroyer un bonus", exact: true }).count(), 0);
    await page.getByRole("button", { name: /7.jours/ }).click();
    assert.equal(await page.locator(".request-history .alerts-day-head").count(), 2);
    for (const width of [1280, 390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      if (width < 390) await choisirDansPlus(page.locator(".request-history .screen-periods"), "30d");
      if (width <= 390) await verifierRangee(page, ".request-history .screen-periods");
      const attente = await page.locator(".requests-pending").boundingBox();
      const historique = await page.locator(".request-history").boundingBox();
      assert.ok(attente.y + attente.height <= historique.y);
      if (width === 1280) assert.ok(attente.width > historique.width);
      await capturerPage(page, join(app.captures, `demandes-${width}.png`));
    }
    await fermer();
    console.log("✓ Demandes, résumé du jour et regroupement des décisions");
  }
  for (const limite of [60, null]) {
    const s = creerServeur((tables) => {
      tables.access_policies[0].daily_limit_minutes = limite;
      tables.usage_daily = tables.usage_daily.slice(0, 2);
      tables.usage_daily[0].total_foreground_ms = 9 * 60000;
      tables.usage_daily[1].total_foreground_ms = 30 * 60000;
      const child_id = tables.children[0].id;
      const grant_date = tables.usage_daily[0].day; // Même jour que le relevé, quel que soit le fuseau de la CI.
      tables.time_grants = [null, "org.khanacademy.kids"].map((scope_package) =>
        ({ child_id, grant_date, scope_package, bonus_minutes: 15 }));
    });
    const { page, fermer } = await app.ouvrir(s, "overview");
    const tuile = page.locator(".overview .tile").first();
    const texte = (await tuile.innerText()).replace(/\s+/g, " ");
    assert.match(texte, limite ? /30 min \/ 1 h 15/ : /30 min.*Aucune limite/);
    assert.match(texte, /9 min non comptées/);
    // Carte foncée dans les deux thèmes : chaque ligne doit s'y lire (rapport de contraste WCAG AA).
    for (const palette of ["clarte", "cocon", "jardin"]) for (const theme of ["light", "dark"]) {
      await page.evaluate((choix) => Object.assign(document.documentElement.dataset, choix), { palette, theme });
      await page.waitForTimeout(250); // Fin des transitions de couleur.
      for (const c of await contrastes(tuile)) {
        assert.ok(c.rapport >= 4.5, `${palette} ${theme} : « ${c.texte} » illisible sur la carte (${c.rapport.toFixed(2)})`);
      }
      if (limite) await tuile.screenshot({ path: join(app.captures, `temps-du-jour-${palette}-${theme}.png`) });
    }
    if (limite) assert.equal(await tuile.locator(".meter span").evaluate((el) => el.style.width), "40%");
    console.log("✓ Accueil avec temps hors limite et bonus", limite);
    await fermer();
  }
  for (const vue of ["apps", "screen", "overview", "calls"]) {
    const { page, erreurs, fermer } = await app.ouvrir(creerServeur(), vue);
    const bar = page.locator(".screen-periods");
    const primaires = bar.locator(":scope > button, :scope > .period-more-wrap > button");
    assert.deepEqual((await primaires.allInnerTexts()).map((s) => s.replaceAll(" ", " ").trim()),
      ["Aujourd’hui", "7 jours", "Ce mois", "Plus"], vue);
    assert.equal(await primaires.first().getAttribute("aria-pressed"), "true");
    // Menu « Plus » : Hier, 15 jours, 30 jours (+ De… à… / Tout selon la page), clavier flèches + Échap + retour focus.
    const moreBtn = bar.getByTestId("period-more-btn");
    await moreBtn.click();
    const menuItems = bar.getByTestId("period-more-menu").getByRole("menuitemradio");
    const secondaires = ["Hier", "15 jours", "30 jours"];
    if (vue === "screen") secondaires.push("De… à…");
    if (vue === "calls") secondaires.push("Tout");
    assert.deepEqual((await menuItems.allInnerTexts()).map((s) => s.replaceAll(" ", " ").trim()), secondaires, `${vue} menu Plus`);
    // Navigation clavier dans le menu (flèches bas/haut) et retour du focus au bouton « Plus » sur Échap.
    await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-period")), "15d", `${vue} ArrowDown`);
    await page.keyboard.press("ArrowUp");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-period")), "yesterday", `${vue} ArrowUp`);
    await page.keyboard.press("Escape");
    assert.equal(await moreBtn.evaluate((b) => b === document.activeElement), true, `${vue} Échap rend le focus à Plus`);
    for (const width of [1280, 390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      if (width <= 390) {
        await verifierRangee(page, ".screen-periods");
      }
      await capturerPage(page, join(app.captures, `${vue}-${width}.png`));
      if (width === 360) {
        await page.evaluate(() => { document.documentElement.dir = "rtl"; });
        await primaires.first().click();
        await verifierRangee(page, ".screen-periods");
        await choisirDansPlus(bar, "yesterday");
        await verifierRangee(page, ".screen-periods");
        await page.evaluate(() => { document.documentElement.dir = "ltr"; });
      }
    }
    await choisirDansPlus(bar, "15d");
    assert.equal(await bar.getByTestId("period-more-btn").getAttribute("aria-pressed"), "true");
    assert.equal(await bar.getByTestId("period-more-btn").evaluate((b) => b === document.activeElement), true, `${vue} choix rend le focus à Plus`);
    assert.equal((await bar.getByTestId("period-more-btn").innerText()).replaceAll(" ", " ").trim(), "15 jours");
    if (vue === "apps") {
      assert.match(await page.locator(".app-row").first().innerText(), /ouverture/);
      const barres = page.locator(".app-days button");
      assert.equal(await barres.count(), 15);
      await barres.nth(4).click();
      assert.equal(await barres.nth(4).getAttribute("aria-pressed"), "true");
    }
    assert.deepEqual(erreurs, []);
    console.log("✓ Périodes et captures", vue);
    await fermer();
  }
} finally {
  await app.arreter();
}
