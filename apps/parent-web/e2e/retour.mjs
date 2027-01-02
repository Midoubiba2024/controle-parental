import assert from "node:assert/strict";
import { join } from "node:path";
import { creerServeur, demarrer } from "./lib/console-simulee.mjs";

const app = await demarrer({ nom: "retour", port: 4197 });
const retour = (page) => page.locator(".topbar").getByRole("button", { name: "Retour", exact: true });
try {
  for (const width of [390, 1280]) {
    const { page, erreurs, fermer } = await app.ouvrir(creerServeur(), "apps", { taille: { width, height: 844 } });
    const url = page.url();
    const profondeur = () => page.evaluate(() => history.length);
    const depart = await profondeur();
    assert.equal(await retour(page).count(), 0);
    await page.locator('.screen-periods [data-period="7d"]').click();
    const jour = page.locator(".app-days button").nth(2);
    await jour.click();
    assert.equal(await profondeur(), depart + 1);
    const ligne = page.locator(".app-row").nth(1);
    await ligne.click();
    assert.equal(await profondeur(), depart + 2);
    assert.equal(page.url(), url);
    assert.deepEqual(await page.evaluate(() => Object.keys(history.state).sort()), ["consoleStep", "consoleToken"]);
    await page.screenshot({ path: join(app.captures, `retour-${width}.png`) });
    await retour(page).click();
    await page.locator(".app-row").nth(1).and(page.locator('[aria-pressed=false]')).waitFor();
    assert.equal(await jour.getAttribute("aria-pressed"), "true");
    await page.goBack();
    await retour(page).waitFor({ state: "detached" });
    assert.equal(await jour.getAttribute("aria-pressed"), "false");
    assert.equal(await page.locator('.screen-periods [data-period="7d"]').getAttribute("aria-pressed"), "true");
    await page.goForward();
    await retour(page).waitFor();
    assert.equal(await jour.getAttribute("aria-pressed"), "true");
    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ Une entrée par jour et par fiche, retour, geste navigateur et avance", width);
  }
  {
    const { page, fermer } = await app.ouvrir(creerServeur(), "overview");
    await page.locator(".t-open").click();
    await page.getByRole("dialog").waitFor();
    await page.goBack();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.equal(await retour(page).count(), 0);
    await fermer();
    console.log("✓ Retour du navigateur depuis la fenêtre de transparence");
  }
  // L’horloge de l’en-tête est autonome : fixer la date avant son premier affichage.
  const { page, fermer } = await app.ouvrir(creerServeur(), "rules", {
    initialiser: (context) => context.clock.setFixedTime(new Date("2026-09-30T12:00:00+02:00")),
  });
  const carte = page.getByTestId("regles-time");
  await carte.locator("summary").click();
  assert.match(await page.locator(".date-longue").textContent(), /Mercredi 30\sseptembre · 12:00/);
  for (const width of [320, 360, 390, 600, 667, 700, 768, 901, 1024, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const problemes = await page.locator(".header-top").evaluate((barre) => {
      const boites = Array.from(barre.querySelectorAll("button, .header-date > *, .page-name-pill"))
        .filter((e) => e.offsetWidth).map((e) => e.getBoundingClientRect());
      return boites.filter((a, i) => a.left < 0 || a.right > innerWidth || boites.slice(i + 1).some((b) =>
        a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top));
    });
    assert.deepEqual(problemes, [], `Bandeau avec Retour à ${width} px`);
  }
  await retour(page).click();
  await carte.locator(".reglages-corps").waitFor({ state: "hidden" });
  assert.equal(await retour(page).count(), 0);
  await fermer();
  console.log("✓ Fermeture de la carte par Retour");
} finally {
  await app.arreter();
}
