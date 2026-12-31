import assert from "node:assert/strict";
import { creerServeur, demarrer } from "./lib/console-simulee.mjs";

process.env.VITE_APP_BUILD = "312";
const app = await demarrer({ nom: "heure-entete", port: 4282 });
const largeurs = [320, 360, 390, 768, 1024, 1440];
const depart = Date.parse("2026-09-30T23:59:58.500+02:00");

try {
  const { page, erreurs, fermer } = await app.ouvrir(creerServeur(), "overview", {
    initialiser: async (context) => {
      await context.clock.install({ time: depart - 60_000 });
      await context.clock.pauseAt(depart);
    },
  });
  const date = page.locator(".header-date time");
  await date.waitFor();
  assert.equal(await date.getAttribute("aria-live"), "off");

  async function mesures(court, long) {
    const positions = [];
    for (const width of largeurs) {
      await page.setViewportSize({ width, height: 800 });
      await page.locator(width >= 1024 ? ".header-top.wide" : ".header-top:not(.wide)").waitFor();
      await page.evaluate(() => document.fonts.ready);
      const m = await date.evaluate((time) => {
        const range = document.createRange();
        range.selectNodeContents(time.querySelector(".date-courte").offsetWidth ? time.firstElementChild : time.lastElementChild);
        const r = range.getBoundingClientRect();
        const boutons = [...document.querySelectorAll(".header-top button")].filter((b) => b.offsetWidth)
          .map((b) => b.getBoundingClientRect().toJSON());
        return {
          texte: time.innerText.replace(/\s/g, " "),
          lignes: range.getClientRects().length,
          chiffres: getComputedStyle(time).fontVariantNumeric,
          gauche: r.left, droite: r.right, haut: r.top, boutons,
          collision: boutons.some((b) => b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top),
        };
      });
      assert.equal(m.texte, width === 1440 ? long : court);
      assert.equal(m.lignes, 1);
      assert.equal(m.chiffres, "tabular-nums");
      assert.ok(!m.collision && m.gauche >= 0 && m.droite <= width, width + " px : " + JSON.stringify(m));
      positions.push([width, m.gauche, m.haut, m.boutons]);
    }
    return positions;
  }

  const avant = await mesures("30/09 · 23:59", "Mercredi 30 septembre · 23:59");
  await page.clock.runFor(1499);
  assert.match(await date.innerText(), /23:59$/);
  await page.clock.runFor(1);
  const apres = await mesures("01/10 · 00:00", "Jeudi 1 octobre · 00:00");
  assert.deepEqual(apres, avant);
  console.log("✓ Minuit à la milliseconde prévue, sans déplacement ni chevauchement à", largeurs.join(", "), "px");

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(125_000);
  assert.match(await date.innerText(), /00:00$/);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert.match(await date.innerText(), /00:02$/);
  await page.clock.runFor(55_000);
  assert.match(await date.innerText(), /00:03$/);
  assert.deepEqual(erreurs, []);
  console.log("✓ Retour sur l’onglet et recalage sur la minute suivante");
  await fermer();
} finally {
  await app.arreter();
}
