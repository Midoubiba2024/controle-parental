import assert from "node:assert/strict";
import { creerServeur, demarrer, jusquA } from "./lib/console-simulee.mjs";

const app = await demarrer({ nom: "lectures-alertes", port: 4261 });
const rpc = "RPC alerts_mark_read";
const date = new Date().toISOString();
function famille(type, table, source, preparer = () => {}) {
  return creerServeur(t => {
    t.requests = [t.requests.find(r => r.id === "req-1")];
    t.messages = [{ ...t.messages[1], created_at: date }];
    t.parent_alerts = [{ ...t.parent_alerts[0], id: "alerte", type, source_table: table, source_id: source,
      last_occurred_at: date, created_at: date }];
    preparer(t);
  });
}

async function cloche(page, n) {
  await page.waitForFunction(count => {
    const bell = document.querySelector(".bell-btn");
    return bell && Number(bell.querySelector(".menu-count")?.textContent ?? 0) === count;
  }, n, { timeout: 8000 });
}
async function verifier(serveur, vue, width, test, initialiser) {
  const { page, erreurs, fermer } = await app.ouvrir(serveur, vue, { taille: { width, height: 900 }, initialiser });
  try {
    await test(page);
    assert.deepEqual(erreurs, []);
  } finally { await fermer(); }
}

try {
  for (const width of [390, 1280]) {
    const demandes = famille("request", "requests", "req-1");
    const attente = demandes.retenir(rpc, { moment: "avant" });
    await verifier(demandes, "requests", width, async page => {
      await page.getByText("Je finis mon dessin animé", { exact: false }).first().waitFor();
      await attente.attendre();
      await cloche(page, 0); // La RPC n’a pas encore répondu.
      await page.locator(".requests-pending").getByRole("button", { name: /Approuver/ }).first().click();
      await jusquA(() => demandes.tables.requests[0].status === "approved", "demande approuvée");
      attente.ouvrir();
      await jusquA(() => demandes.tables.parent_alerts[0].parent_alert_reads.length, "lecture enregistrée");
      await cloche(page, 0);
      assert.deepEqual(demandes.recues(rpc).map(r => r.corps), [{ p_ids: ["alerte"], p_seen_last: date }]);
    });

    const messages = famille("message", "messages", "msg-1");
    await verifier(messages, "messages", width, async page => {
      await page.locator('[data-msg-id="msg-1"]').scrollIntoViewIfNeeded();
      await jusquA(() => messages.recues(rpc).length === 1, "message affiché et alerte lue");
      await cloche(page, 0);
    });

    const sos = famille("sos", "sos_events", "episode");
    await verifier(sos, "overview", width, async page => {
      await cloche(page, 1);
      assert.equal(sos.recues(rpc).length, 0);
      await page.evaluate(a => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
        data: { type: "cp-open-alert", alertType: a.type, familyId: a.family_id, childId: a.child_id, alertId: a.id },
      })), sos.tables.parent_alerts[0]);
      await jusquA(() => sos.recues(rpc).length === 1, "ouverture de la notification SOS");
      await cloche(page, 0);
    });
    console.log("✓ " + width + " px — demande affichée puis approuvée, message, SOS conservé jusqu’à sa notification");
  }

  const ancien = famille("request", "requests", "req-1", t => {
    t.requests[0].status = "approved";
    t.parent_alerts.unshift(...Array.from({ length: 151 }, (_, i) => ({
      ...t.parent_alerts[0], id: "deja-lue-" + i, type: "message", parent_alert_reads: [{ read_at: date }],
      created_at: new Date(Date.now() + i + 1).toISOString(),
    })));
  });
  await verifier(ancien, "overview", 390, async page => {
    await jusquA(() => ancien.recues(rpc).length === 1, "ancienne demande traitée par l’autre parent");
    assert.deepEqual(ancien.recues(rpc)[0].corps.p_ids, ["alerte"]);
    await cloche(page, 0);
  });

  const refus = famille("message", "messages", "msg-1");
  refus.refuser(rpc, { statut: 403, code: "42501" });
  await verifier(refus, "messages", 390, async page => {
    await page.locator('[data-msg-id="msg-1"]').scrollIntoViewIfNeeded();
    await jusquA(() => refus.recues(rpc).length === 1, "lecture refusée");
    await cloche(page, 1);
    await jusquA(() => refus.recues("RPC alerts_unread_count").length >= 2, "compteur revérifié");
    assert.equal(refus.recues(rpc).length, 1);
  });
  console.log("✓ Ancienne demande hors des 150 dernières alertes et compteur rétabli après refus");

  const cache = famille("message", "messages", "msg-1");
  await verifier(cache, "messages", 390, async page => {
    await page.locator('[data-msg-id="msg-1"]').scrollIntoViewIfNeeded();
    await cloche(page, 1);
    assert.equal(cache.recues(rpc).length, 0);
    assert.equal(cache.ecritures("messages").length, 0);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await jusquA(() => cache.recues(rpc).length === 1, "conversation revenue au premier plan");
    await cloche(page, 0);
  }, ctx => ctx.addInitScript(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  }));

  const repetition = famille("message", "messages", "msg-1");
  const porte = repetition.retenir(rpc, { moment: "avant", fois: 1 });
  repetition.rpc.alerts_mark_read = ({ p_seen_last }, t) => {
    assert.equal(p_seen_last, date);
    assert.ok(t.parent_alerts[0].last_occurred_at > p_seen_last);
    return 0; // 0041 refuse une occurrence plus récente que celle affichée.
  };
  await verifier(repetition, "messages", 1280, async page => {
    await porte.attendre();
    await cloche(page, 0);
    Object.assign(repetition.tables.parent_alerts[0], { repeat_count: 2, last_occurred_at: new Date().toISOString() });
    porte.ouvrir();
    await jusquA(() => repetition.recues("GET parent_alerts").length >= 2, "répétition relue");
    await cloche(page, 1);
    assert.equal(repetition.recues(rpc).length, 1);
  });
  console.log("✓ Onglet masqué et répétition arrivée pendant la lecture");
} finally { await app.arreter(); }
