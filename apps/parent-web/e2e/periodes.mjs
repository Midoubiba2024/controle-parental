import assert from "node:assert/strict";
import { join } from "node:path";
import { creerServeur, demarrer } from "./lib/console-simulee.mjs";

const app = await demarrer({ nom: "periodes", port: 4196 });
try {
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
