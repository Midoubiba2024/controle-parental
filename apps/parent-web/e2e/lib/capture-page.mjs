import assert from "node:assert/strict";

/** Après un clic sur une ligne basse, le bandeau collant masquerait le milieu de la capture. */
export async function capturerPage(page, path) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  assert.equal(await page.evaluate(() => window.scrollY), 0, "Le bandeau doit être en haut de la capture");
  await page.screenshot({ path, fullPage: true, animations: "disabled" });
}
