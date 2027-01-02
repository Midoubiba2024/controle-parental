import assert from "node:assert/strict";
import { join } from "node:path";
import { creerServeur, demarrer, jusquA, pause } from "./lib/console-simulee.mjs";

const app = await demarrer({ nom: "vocaux", port: 4205, microFactice: true });

async function scenario(palette) {
  const s = creerServeur((tables) => {
    tables.children.push({ ...tables.children[0], id: "autre-enfant", display_name: "Zoé" });
  });
  const avant = s.tables.messages.length;
  const prepares = [], lies = [], transferts = [];
  s.rpc.attachment_prepare_upload = (args) => {
    prepares.push(args);
    return { id: "vocal", storage_path: "famille/vocal" };
  };
  s.rpc.attachment_attach_message = (args) => lies.push(args);
  const { page, erreurs, fermer } = await app.ouvrir(s, "messages", {
    taille: { width: 1280, height: 900 },
    initialiser: async (context) => {
      await context.route("**/storage/v1/object/message-attachments/famille/vocal", (route) => {
        if (route.request().method() === "POST") transferts.push(route.request().postDataBuffer().toString("latin1"));
        return route.fulfill({ json: { Key: "famille/vocal" } });
      });
      // Avant le premier script de la console, observer les vraies pistes du micro factice.
      await context.addInitScript((apparence) => {
        localStorage.setItem("cp.palette", apparence);
        const obtenir = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        window.micro = { appels: [], pistes: [] };
        navigator.mediaDevices.getUserMedia = async (contraintes) => {
          micro.appels.push(contraintes);
          if (micro.erreur) throw new DOMException("", micro.erreur);
          const flux = await obtenir(contraintes);
          micro.pistes.push(...flux.getTracks());
          if (micro.attendre) await new Promise((resolve) => { micro.autoriser = resolve; });
          return flux;
        };
        if (apparence === "jardin") {
          const supporte = MediaRecorder.isTypeSupported.bind(MediaRecorder);
          MediaRecorder.isTypeSupported = (type) => type.startsWith("audio/webm") && supporte(type);
        }
      }, palette);
    },
  });
  const form = page.locator(".unified-composer");
  const bouton = (name) => form.getByRole("button", { name, exact: true });
  const debut = bouton("Enregistrer un vocal");
  const fin = bouton("Terminer");
  const ecoute = form.locator("audio");
  const libre = async () => {
    await page.waitForFunction(() => micro.pistes.length && micro.pistes.every((p) => p.readyState === "ended"));
  };
  async function verifier(etat) {
    for (const width of [195, 320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await form.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.evaluate(() => document.fonts.ready);
      assert.equal(await form.evaluate((el) => [...el.querySelectorAll("button, audio")].every((b) => {
        const r = b.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth + 1 && b.scrollWidth <= b.clientWidth + 1;
      })), true, palette + " " + etat + " " + width);
      if (width >= 390 && palette === "cocon") await page.screenshot({ path: join(app.captures, etat + "-" + width + ".png") });
    }
  }
  await debut.waitFor();
  assert.equal(await page.locator("html").getAttribute("data-palette"), palette);
  await page.getByTestId("composer-mode-toggle").click();
  assert.equal(await debut.count(), 0);
  await page.getByTestId("composer-mode-toggle").click();
  await verifier("depart");
  await form.locator("input[type=file]").setInputFiles({ name: "liste.txt", mimeType: "text/plain", buffer: Buffer.from("Pommes") });
  await page.getByTestId("pending-attachments").waitFor();
  assert.ok(await debut.isDisabled());
  await bouton("Retirer liste.txt").click();
  assert.deepEqual(await page.evaluate(() => micro.appels), []);
  await debut.press("Enter");
  await fin.waitFor();
  assert.deepEqual(await page.evaluate(() => micro.appels), [{ audio: true }]);
  assert.ok(await form.locator("[type=submit]").isDisabled());
  await verifier("enregistrement");
  await pause(900);
  await fin.press("Enter");
  await libre();
  await ecoute.waitFor();
  assert.equal(await bouton("Joindre").count(), 0);
  await ecoute.evaluate((a) => a.play());
  await page.waitForFunction(() => document.querySelector("form audio").currentTime > 0);
  await verifier("ecoute");
  assert.equal(s.tables.messages.length, avant);
  assert.equal(prepares.length, 0);
  await bouton("Envoyer").click();
  await jusquA(() => lies.length === 1, "vocal rattaché au message");
  assert.equal(s.tables.messages.length, avant + 1);
  assert.equal(prepares.length, 1);
  const type = prepares[0].p_mime_type;
  assert.equal(type, await page.evaluate(() => MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4" : "audio/webm"));
  assert.ok(prepares[0].p_duration_sec > 0 && prepares[0].p_duration_sec <= 60);
  assert.equal(transferts.length, 1);
  assert.ok(transferts[0].includes("Content-Type: " + type + "\r\n"));
  console.log("✓ " + palette + " — clavier, affichage, écoute et envoi volontaire " + type);
  if (palette === "cocon") {
    await debut.click();
    await fin.waitFor();
    await bouton("Annuler").click();
    await libre();
    assert.equal(await ecoute.count(), 0);
    await page.clock.install();
    await debut.click();
    await fin.waitFor();
    await pause(450);
    await page.clock.fastForward(55_000);
    assert.ok(await page.evaluate(() => micro.pistes.at(-1).readyState === "live"));
    await page.clock.fastForward(5_000);
    await libre();
    await ecoute.waitFor();
    await form.getByText("60 s", { exact: false }).first().waitFor();
    await bouton("Recommencer").click();
    await fin.waitFor();
    await pause(450);
    await fin.click();
    await libre();
    await bouton("Retirer").click();
    for (const [erreur, texte] of [["NotAllowedError", "refusé"], ["NotFoundError", "Aucun micro"], ["NotReadableError", "occupé"]]) {
      await page.evaluate((e) => { micro.erreur = e; }, erreur);
      await debut.click();
      await page.getByRole("alert").filter({ hasText: texte }).waitFor();
      assert.ok(await bouton("Joindre").isEnabled());
      await libre();
    }
    await page.evaluate(() => { micro.erreur = null; micro.attendre = true; });
    await debut.click();
    await page.waitForFunction(() => !!micro.autoriser);
    await bouton("Annuler").click();
    await page.evaluate(() => { micro.attendre = false; micro.autoriser(); });
    await libre();
    await page.evaluate(() => {
      const Recorder = window.MediaRecorder;
      window.MediaRecorder = undefined;
      micro.restaurer = () => { window.MediaRecorder = Recorder; };
    });
    await debut.click();
    await page.getByRole("alert").filter({ hasText: "navigateur" }).waitFor();
    assert.ok(await bouton("Joindre").isEnabled());
    await page.evaluate(() => micro.restaurer());
    await debut.click();
    await fin.waitFor();
    await page.evaluate(() => micro.pistes.at(-1).dispatchEvent(new Event("ended")));
    await libre();
    await page.getByRole("alert").filter({ hasText: "Impossible" }).waitFor();
    await debut.click();
    await fin.waitFor();
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
      delete document.hidden;
    });
    await libre();
    await debut.click();
    await fin.waitFor();
    await page.locator('[data-testid="child-bar"] [data-child-id]').nth(1).click();
    await libre();
    await debut.click();
    await fin.waitFor();
    await page.locator(".nav-item[data-help=nav_overview]").click();
    await libre();
    await page.locator(".nav-item[data-help=nav_messages]").click();
    await debut.click();
    await fin.waitFor();
    page.on("dialog", (d) => d.accept());
    await page.getByTestId("signout-header").click();
    await libre();
    assert.equal(s.tables.messages.length, avant + 1);
    assert.equal(prepares.length, 1);
    console.log("✓ Annulation, 60 s, reprise, refus, autorisation tardive, masquage, enfant, page et déconnexion");
  }
  assert.deepEqual(erreurs, []);
  await fermer();
}
try {
  for (const palette of ["cocon", "clarte", "jardin"]) await scenario(palette);
} finally { await app.arreter(); }
