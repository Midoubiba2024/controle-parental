import assert from "node:assert/strict";
import { creerServeur, demarrer } from "./lib/console-simulee.mjs";

const app = await demarrer({ nom: "protection-filtre", port: 4248 });
const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();
function preparer(t) {
  const d = t.devices[0];
  const base = { family_id: d.family_id, child_id: d.child_id, device_id: d.id };
  t.filter_state_events = [
    { ...base, devices: d, event_id: "court", state: "interrupted", reason: "upstream_unreachable",
      received_at: ago(400), duration_seconds: 12, recovery: "automatic" },
    { ...base, devices: d, event_id: "long", state: "interrupted", reason: "revoked",
      received_at: ago(900), duration_seconds: 100, recovery: "manual" },
  ];
  t.parent_alerts = [{ ...base, id: "alerte", parent_alert_reads: [], type: "protection_off", source_table: "filter_state_events",
    source_id: "long", detail: { reason: "revoked", restored: true, duration_seconds: 100, recovery: "manual" },
    severity: "info", repeat_count: 1, occurred_at: ago(900), last_occurred_at: ago(810), created_at: ago(810) }];
}
try {
  for (const vue of ["filter", "alerts"]) {
    for (const theme of ["light", "dark"]) {
      const s = creerServeur(preparer);
      const { page, erreurs, fermer } = await app.ouvrir(s, vue, {
        initialiser: (ctx) => ctx.addInitScript((v) => localStorage.setItem("cp.theme", v), theme),
      });
      const h = page.getByTestId("filter-history");
      await h.locator("summary").click();
      assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
      assert.equal(await h.locator("li").count(), 2);
      assert.match(await h.innerText(), /rétablie automatiquement/);
      assert.match(await h.innerText(), /12\s*s/);
      assert.match(await h.innerText(), /Android a retiré l’accès au VPN/);
      if (vue === "alerts") {
        assert.match(await page.locator(".alert-item").innerText(), /Protection rétablie/);
        assert.equal(await page.locator(".alert-item").count(), 1);
      }
      for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        assert.ok(await h.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 &&
          el.getBoundingClientRect().right <= innerWidth + 1), vue + " " + theme + " " + width);
      }
      await h.locator("summary").focus();
      await page.keyboard.press("Enter");
      assert.equal(await h.locator("li").first().isVisible(), false);
      assert.deepEqual(erreurs, []);
      await fermer();
    }
    const ancien = creerServeur();
    ancien.refuser("GET filter_state_events", { statut: 404, code: "PGRST205" });
    const { page, erreurs, fermer } = await app.ouvrir(ancien, vue);
    assert.ok(ancien.recues("GET filter_state_events").length);
    assert.equal(await page.locator('[data-testid="filter-history"], .msg.error').count(), 0);
    assert.deepEqual(erreurs, []);
    await fermer();
  }
  const famille = creerServeur((t) => {
    const d = t.devices[0];
    d.mode = "reinforced";
    t.devices.push({ ...d, id: "deux", label: "Téléphone de Léa", mode: "standard" },
      { ...d, id: "trois", label: "Autre tablette" });
    t.device_status = Array.from({ length: 205 }, (_, i) =>
      ({ device_id: d.id, is_device_owner: false, created_at: ago(i) }));
    t.device_status.push({ device_id: "deux", is_device_owner: true, created_at: ago(300) },
      { device_id: "trois", is_device_owner: null, created_at: ago(400) });
  });
  const { page, fermer } = await app.ouvrir(famille, "family");
  await page.getByText(/Mode non confirmé/).first().waitFor();
  assert.match(await page.locator("main").innerText(), /Standard \(le mode renforcé demandé/);
  assert.match(await page.locator(".device-item").filter({ hasText: "Téléphone de Léa" }).innerText(), /Renforcé/);
  assert.match(await page.locator(".device-item").filter({ hasText: "Autre tablette" }).innerText(), /Mode non confirmé/);
  await fermer();
  console.log("✓ Modes par appareil, historique, clavier, thèmes et serveur antérieur à 0118");
} finally { await app.arreter(); }
