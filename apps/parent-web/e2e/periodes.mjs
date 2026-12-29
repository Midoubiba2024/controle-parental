import assert from "node:assert/strict";
import { join } from "node:path";
import { creerServeur, demarrer } from "./lib/console-simulee.mjs";

const app = await demarrer({ nom: "periodes", port: 4196 });
try {
  for (const limite of [60, null]) {
    const s = creerServeur((tables) => {
      tables.access_policies[0].daily_limit_minutes = limite;
      tables.usage_daily = tables.usage_daily.slice(0, 2);
      tables.usage_daily[0].total_foreground_ms = 9 * 60000;
      tables.usage_daily[1].total_foreground_ms = 30 * 60000;
      const child_id = tables.children[0].id;
      const grant_date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
      tables.time_grants = [null, "org.khanacademy.kids"].map((scope_package) =>
        ({ child_id, grant_date, scope_package, bonus_minutes: 15 }));
    });
    const { page, fermer } = await app.ouvrir(s, "overview");
    const tuile = page.locator(".overview .tile").first();
    const texte = (await tuile.innerText()).replace(/\s+/g, " ");
    assert.match(texte, limite ? /30 min \/ 1 h 15/ : /30 min.*Aucune limite/);
    assert.match(texte, /9 min hors limite/);
    if (limite) assert.equal(await tuile.locator(".meter span").evaluate((el) => el.style.width), "40%");
    console.log("✓ Accueil avec temps hors limite et bonus", limite);
    await fermer();
  }
  for (const vue of ["apps", "screen", "overview", "calls"]) {
    const { page, erreurs, fermer } = await app.ouvrir(creerServeur(), vue);
    const choix = page.locator(".screen-periods button");
    const attendus = ["Aujourd’hui", "Hier", "7 jours", "15 jours", "Ce mois-ci", "30 jours"];
    if (vue === "screen") attendus.push("De… à…");
    if (vue === "calls") attendus.push("Tout");
    assert.deepEqual((await choix.allInnerTexts()).map((s) => s.replaceAll(" ", " ")), attendus, vue);
    assert.equal(await choix.first().getAttribute("aria-pressed"), "true");
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.screenshot({ path: join(app.captures, `${vue}-${width}.png`), fullPage: true });
    }
    await choix.nth(3).click();
    assert.equal(await choix.nth(3).getAttribute("aria-pressed"), "true");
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
