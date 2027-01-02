import assert from "node:assert/strict";
import { creerServeur, demarrer, jusquA } from "./lib/console-simulee.mjs";

const app = await demarrer({ nom: "liste-blanche", port: 4281 });
const bouton = (zone, name) => zone.getByRole("button", { name, exact: true });
const avertissement = "Aucun site n'est autorisé : Internet sera presque entièrement coupé sur le téléphone de Léa.";
const serveur = (nombre, actif = false) => creerServeur((tables) => {
  tables.filter_policy[0].whitelist_only = actif;
  const modele = tables.filter_rules[0];
  tables.filter_rules = [
    ...tables.filter_rules.filter((r) => r.action === "block"),
    ...Array.from({ length: nombre }, (_, i) => ({ ...modele, id: "site-" + i, domain: "site" + i + ".example" })),
  ];
});

async function rouvrir(page, s, nombre) {
  const bandeau = page.locator(".strict-warning");
  await bandeau.waitFor();
  const texte = await bandeau.innerText();
  assert.ok(texte.includes(nombre === 0 ? "Aucun site autorisé" : nombre === 1 ? "1 site autorisé" : "3 sites autorisés"), texte);
  assert.match(texte, /catégories, la recherche sécurisée et les listes/);
  const avant = structuredClone(s.tables.filter_policy[0]);
  const listes = structuredClone(s.tables.filter_rules);
  await bouton(bandeau, "Rouvrir Internet").click();
  await jusquA(() => !s.tables.filter_policy[0].whitelist_only, "mode strict levé");
  await bandeau.waitFor({ state: "hidden" });
  assert.deepEqual(s.ecritures("filter_policy").at(-1).corps, { whitelist_only: false });
  assert.deepEqual(s.tables.filter_policy[0], { ...avant, whitelist_only: false });
  assert.deepEqual(s.tables.filter_rules, listes);
}

try {
  for (const nombre of [0, 1, 3]) {
    const s = serveur(nombre);
    const { page, erreurs, fermer } = await app.ouvrir(s, "filter", { taille: { width: nombre === 3 ? 1440 : 320, height: 844 } });
    await page.locator("#filter-safesearch > summary").click();
    const caseStricte = page.getByRole("checkbox", { name: /N’autoriser que les sites/ });
    const question = page.getByRole("group", { name: /Limiter Internet/ });
    await caseStricte.press("Space");
    await question.waitFor();
    assert.equal(await caseStricte.isChecked(), false);
    assert.ok((await question.innerText()).includes(nombre === 0 ? avertissement : nombre === 1 ? "1 site autorisé" : "3 sites autorisés"));
    assert.ok(await bouton(question, "Annuler").evaluate((b) => b === document.activeElement));
    await page.keyboard.press("Enter");
    assert.ok(await caseStricte.evaluate((b) => b === document.activeElement));
    assert.equal(s.ecritures("filter_policy").length, 0);
    await caseStricte.click();
    await bouton(question, "Appliquer").click();
    await jusquA(() => s.tables.filter_policy[0].whitelist_only, "mode strict activé");
    await rouvrir(page, s, nombre);
    assert.equal(s.ecritures("filter_policy").length, 2);
    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ Confirmation au clavier, annulation, activation et réouverture avec", nombre, "site(s)");
  }
  {
    const s = serveur(0, true);
    const { page, fermer } = await app.ouvrir(s, "overview");
    await rouvrir(page, s, 0);
    await fermer();
    console.log("✓ Accueil : alerte à zéro et réouverture seule");
  }
  {
    const s = serveur(1, true);
    const { page, fermer } = await app.ouvrir(s, "filter");
    await page.locator("#filter-lists > summary").click();
    const retirer = bouton(page, "Retirer site0.example");
    await retirer.click();
    const question = page.getByRole("group", { name: /Retirer le dernier/ });
    await question.getByText(avertissement).waitFor();
    await bouton(question, "Annuler").click();
    assert.equal(s.ecritures("filter_rules").length, 0);
    await retirer.click();
    await bouton(question, "Retirer quand même").click();
    await page.locator(".strict-warning.empty").waitFor();
    await page.locator("#filter-safesearch > summary").click();
    await page.getByRole("checkbox", { name: /N’autoriser que les sites/ }).uncheck();
    await jusquA(() => !s.tables.filter_policy[0].whitelist_only, "décochage immédiat");
    await fermer();
    console.log("✓ Dernière autorisation protégée et décochage immédiat");
  }
  {
    const s = serveur(1, true);
    s.tables.filter_policy[0].enabled = false;
    const accueil = await app.ouvrir(s, "overview");
    await jusquA(() => s.recues("GET filter_policy").length > 0, "lecture du filtrage sur l’accueil");
    assert.equal(await accueil.page.locator(".strict-warning").count(), 0);
    await accueil.fermer();

    const { page, fermer } = await app.ouvrir(s, "filter");
    const activer = page.getByRole("checkbox", { name: "Activer le filtrage pour Léa" });
    await activer.waitFor();
    assert.equal(await page.locator(".strict-warning").count(), 0);
    await activer.click();
    const question = page.getByRole("group", { name: /Limiter Internet/ });
    await question.getByText(/1 site autorisé/).waitFor();
    await bouton(question, "Annuler").click();
    assert.equal(await activer.isChecked(), false);
    assert.deepEqual(s.ecritures("filter_policy"), []);
    await activer.click();
    await bouton(question, "Appliquer").click();
    await page.locator(".strict-warning").getByText(/1 site autorisé/).waitFor();
    await jusquA(() => s.tables.filter_policy[0].enabled, "filtrage réactivé");
    assert.equal(s.tables.filter_policy[0].whitelist_only, true);
    await fermer();
    console.log("✓ Filtrage arrêté : aucune alerte sur les deux pages et réactivation après confirmation");
  }
  {
    const s = serveur(3);
    const { page, fermer } = await app.ouvrir(s, "rules");
    const carte = page.getByTestId("regles-file");
    await carte.locator("> summary").click();
    const settings = { version: 1, filter: { whitelist_only: true }, sites: [{ action: "block", domain: "bloc.example" }], rules: {}, apps: [] };
    const choisir = () => carte.locator('input[type="file"]').setInputFiles({ name: "reglages.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ format: "controle-parental/reglages", child: "Léa", settings })) });
    await choisir();
    const remettre = bouton(carte, "Remettre ces réglages");
    await remettre.click();
    const question = carte.getByRole("group", { name: /Limiter Internet/ });
    await question.getByText(avertissement).waitFor();
    await bouton(question, "Annuler").click();
    assert.equal(s.recues("RPC settings_restore").length, 0);
    await remettre.click();
    await bouton(question, "Appliquer").click();
    await jusquA(() => s.recues("RPC settings_restore").length === 1, "sauvegarde confirmée");
    await carte.getByText(/^Réglages remis/).waitFor();
    settings.filter.enabled = false;
    await choisir();
    await remettre.click();
    await jusquA(() => s.recues("RPC settings_restore").length === 2, "filtrage arrêté rétabli dès l’accord ordinaire");
    assert.equal(await question.count(), 0);
    await fermer();
    console.log("✓ Sauvegarde : pas de confirmation supplémentaire si le filtrage est arrêté");
    console.log("✓ Sauvegarde : seul le nombre d’autorisations du fichier compte");
  }
} finally {
  await app.arreter();
}
