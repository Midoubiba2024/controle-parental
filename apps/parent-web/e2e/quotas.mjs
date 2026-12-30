import assert from "node:assert/strict";
import { creerServeur, demarrer } from "./lib/console-simulee.mjs";

const app = await demarrer({ nom: "quotas", port: 4198 });
const jour = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

async function verifier(vue, preparer, attendu, depassement) {
  const serveur = creerServeur((tables) => {
    tables.access_policies[0].daily_limit_minutes = 60;
    tables.app_rules = [];
    tables.time_grants = [];
    tables.usage_daily = tables.usage_daily.slice(0, 2).map((u) => ({ ...u, day: jour }));
    preparer(tables);
  });
  const { page, erreurs, fermer } = await app.ouvrir(serveur, vue);
  try {
    const zone = vue === "overview" ? page.locator(".overview .tile").first() : page.getByTestId("regles-time");
    if (vue === "rules") await zone.locator("summary").click();
    const jauge = zone.locator(".meter span").first();
    await jauge.waitFor();
    assert.match((await zone.innerText()).replace(/\s+/g, " "), attendu);
    assert.equal(await jauge.evaluate((e) => e.style.background.includes("--c-danger")), depassement);
    assert.deepEqual(erreurs, []);
  } finally { await fermer(); }
}

try {
  for (const vue of ["overview", "rules"]) {
    for (const partage of [false, true]) {
      await verifier(vue, (t) => {
        t.access_policies[0].shared_limit = partage;
        const [a, b] = t.usage_daily;
        t.devices.push({ ...t.devices[0], id: "second", label: "Téléphone" });
        b.device_id = "second";
        a.total_foreground_ms = b.total_foreground_ms = 40 * 60000;
      }, partage ? /1 h 20 \/ 1 h/ : /40 min \/ 1 h.*[Aa]ppareil le plus avancé/, partage);
    }
    console.log("✓ Limite partagée ou par appareil", vue);
    for (const [cible, autre, rouge] of [[70, 0, false], [75, 0, false], [76, 0, true], [9, 61, true]]) {
      await verifier(vue, (t) => {
        const [a, b] = t.usage_daily;
        a.total_foreground_ms = cible * 60000;
        b.total_foreground_ms = autre * 60000;
        t.time_grants = [5, 10].map((bonus_minutes) => ({ child_id: a.child_id, grant_date: jour,
          scope_package: a.package_name, bonus_minutes }));
      }, /\+ ?15 min pour Khan Academy Kids/, rouge);
    }
    console.log("✓ Bonus cumulés uniquement sur leur application", vue);
  }
} finally { await app.arreter(); }
