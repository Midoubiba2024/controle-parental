/* =============================================================================
   LOT 34 — Défauts des pages, essayés dans un vrai navigateur, en largeur téléphone.
                                        npm run e2e:tous -- defauts-pages
                          un seul thème : node e2e/defauts-pages.mjs "Bien-être"
   Un cas par constat :
     - un réglage n'en annule plus un autre (Bien-être, Filtrage, Sécurité) et un geste
       fait pendant un enregistrement n'est jamais perdu ;
     - un échec reste affiché à côté du contrôle touché, même après une relecture ;
     - la page ne bouge pas toute seule (Messages, Applications, après un effacement) ;
     - SOS : « Aide en route » et « Clôturer » disent ce qui s'est vraiment passé.
   L'ancrage du défilement est COUPÉ : Chromium recale la page tout seul, Safari
   (iPhone) non ; avec l'ancrage, l'essai passerait au vert à tort.
   Chaque cas a sa page et son serveur simulé : plusieurs tournent en même temps, et
   tous vont au bout même si l'un échoue.
   Données 100 % fictives, aucun accès réseau réel.
   ============================================================================= */
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { creerServeur, demarrer, jusquA, pause } from "./lib/console-simulee.mjs";
import { TABLES, USER } from "./fixtures.mjs";

const FAM = TABLES.families[0].id;
const CHILD = TABLES.children[0].id;
const DEV = TABLES.devices[0].id;
const AUTRE_PARENT = "8d1f5b8e-1d7b-4c3e-9a51-6f0c2b7e4a22";
const MIN = 60_000;
/** Texte sans espaces insécables ni doubles. */
const propre = (x) => x.replace(/\s+/g, " ").trim();
const il = (ms) => new Date(Date.now() - ms).toISOString();
/** Il y a [n] jours, à [heure] h UTC : même jour en France, été comme hiver. */
function jour(n, heure = 12, minute = 0) {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - n, heure, minute)).toISOString();
}

// Ancrage coupé ; bandeau « N éléments effacés » hors de la page (sa hauteur est le sujet du LOT 31).
const STYLE = `*, *::before, *::after { overflow-anchor: none !important; }
  [data-testid="dashboard-flash"] { position: fixed !important; inset: 0 0 auto 0; pointer-events: none; }`;
const REFUS = { statut: 403, code: "42501" };
const TEXTE_REFUS = /Accès refusé/;

const app = await demarrer({ nom: "defauts-pages", port: 4189 });
const demande = (process.argv[2] ?? "").toLowerCase();
const lesCas = [];
const echecs = [];

/** Déclare un cas ; ils sont tous lancés à la fin du fichier. */
function cas(nom, vue, preparer, essai, options = {}) {
  if (!demande || nom.toLowerCase().includes(demande)) lesCas.push({ nom, vue, preparer, essai, options });
}
/** Joue un cas dans sa propre page ; son échec est noté sans arrêter les autres. */
async function jouer({ nom, vue, preparer, essai, options }) {
  const serveur = creerServeur(preparer ?? undefined);
  if (options.avant) options.avant(serveur);
  let ouverte = null;
  try {
    ouverte = await app.ouvrir(serveur, vue, { style: STYLE, ...options });
    // Page « Internet & sites » repliée en tiroirs par défaut (Audit #4) : déplier pour les essais de contenu.
    if (vue === "filter") {
      for (const id of ["filter-categories", "filter-lists", "filter-safesearch", "filter-journal"]) {
        const s = ouverte.page.locator(`#${id}:not([open]) > summary`);
        if (await s.count()) await s.click();
      }
    }
    await essai({ s: serveur, page: ouverte.page });
    egal(ouverte.erreurs.join(" | "), "", "aucune erreur dans la page");
    console.log(`✓ ${nom}`);
  } catch (e) {
    echecs.push(nom);
    console.log(`✗ ${nom}\n    ${String(e?.message ?? e).split("\n").slice(0, 4).join("\n    ")}`);
    if (ouverte) await capture(ouverte.page, `echec-${echecs.length}`).catch(() => {});
  } finally {
    await ouverte?.fermer();
  }
}

function verifier(condition, quoi) { if (!condition) throw new Error(quoi); }
function egal(obtenu, attendu, quoi) {
  const [a, b] = [JSON.stringify(obtenu), JSON.stringify(attendu)];
  if (a !== b) throw new Error(`${quoi} : attendu ${b}, obtenu ${a}`);
}
/** Capture d'écran ; [autour] : élément amené au milieu de l'écran avant. */
async function capture(page, nom, autour) {
  if (autour) await autour.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: join(app.captures, `${nom}.png`) });
}
const colonnes = (corps) => Object.keys(corps).filter((k) => k !== "family_id" && k !== "child_id").sort();
/** Position du haut d'un élément à l'écran. */
const haut = (l) => l.evaluate((el) => el.getBoundingClientRect().top);
/** Fait défiler la fenêtre : le haut de l'élément arrive à [y] px de l'écran. */
const amener = (page, l, y) => l.evaluate((el, y) => window.scrollBy(0, el.getBoundingClientRect().top - y), y);
const defilement = (page) => page.evaluate(() => window.scrollY);
/** Laisse la page finir : réponses servies, puis deux images affichées. */
async function repos(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await pause(80);
}
async function memePlace(l, avant, quoi) {
  const apres = await haut(l);
  verifier(Math.abs(apres - avant) <= 1, `${quoi} : a bougé de ${Math.round(apres - avant)} px à l'écran`);
}
/** Le message est affiché, et près du contrôle touché (pas en haut de la page). */
async function aCote(controle, message, quoi) {
  await message.waitFor({ timeout: 4_000 }).catch(() => { throw new Error(`${quoi} : aucun message affiché`); });
  const [c, m] = [await controle.boundingBox(), await message.boundingBox()];
  const ecart = Math.round(Math.max(0, m.y - (c.y + c.height), c.y - (m.y + m.height)));
  verifier(ecart <= 160, `${quoi} : message à ${ecart} px du contrôle touché`);
}
/** En cours d'envoi : signalé aux lecteurs d'écran, jamais désactivé, focus gardé. */
async function enCours(controle, quoi) {
  await jusquA(async () => (await controle.getAttribute("aria-busy")) === "true", `${quoi} : aria-busy pendant l'envoi`, 2_000);
  verifier(await controle.isEnabled(), `${quoi} : désactivé pendant son propre enregistrement`);
}
const aLeFocus = (l) => l.evaluate((el) => el === document.activeElement);
/** Note les événements « saisie enregistrée » (mise à jour automatique, LOT 18) : champ et valeur à cet instant. */
async function ecouterEnregistre(page) {
  await page.evaluate(() => {
    window.__enregistre = [];
    document.addEventListener("cp:saisie-enregistree", (e) => window.__enregistre.push(`${e.target.tagName} « ${e.target.value} »`));
  });
  return () => page.evaluate(() => window.__enregistre);
}
/** Efface la sélection et confirme ; rend la place de la barre à l'écran juste avant l'appui final. */
async function effacerSelection(barre) {
  await barre.getByRole("button", { name: /^Supprimer/ }).click();
  const confirmer = barre.getByRole("button", { name: /^Effacer définitivement/ });
  await jusquA(() => confirmer.isEnabled(), "aperçu de l'effacement");
  // Barre entière à l'écran : coupée en haut, le retour du focus (voulu) la ramènerait.
  await barre.scrollIntoViewIfNeeded();
  const place = await haut(barre);
  await confirmer.click();
  return place;
}
/** Ouvre le mode sélection si la barre est en version compacte (« ··· Plus » → « Sélectionner »). */
async function ouvrirSelection(barre) {
  const menu = barre.locator(".more-menu");
  if (await menu.count()) {
    await menu.locator("> summary").click();
    await menu.getByRole("menuitem", { name: "Sélectionner" }).click();
  }
}
/** Efface toutes les lignes d'une liste avec sa barre d'effacement (même valeur rendue). */
async function toutEffacer(barre) {
  const menu = barre.locator(".more-menu");
  if (await menu.count()) {
    await menu.locator("> summary").click();
    await menu.getByRole("menuitem", { name: "Tout effacer…" }).click();
    const confirmer = barre.getByRole("button", { name: /^Effacer définitivement/ });
    await jusquA(() => confirmer.isEnabled(), "aperçu de l'effacement");
    await barre.scrollIntoViewIfNeeded();
    const place = await haut(barre);
    await confirmer.click();
    return place;
  }
  await barre.getByLabel("Tout sélectionner (sur ce filtre)").check();
  return effacerSelection(barre);
}
const barre = (page, sorte) => page.locator(`.erase-bar[data-erase="${sorte}"]`);

/* ================================ Bien-être ================================ */
const ado = (t) => {
  t.children[0].age_profile = "teen";
  t.safety_settings = [{ id: "ss-1", family_id: FAM, child_id: CHILD, analysis_enabled: true, mutual_visibility: true }];
};
const signaux = (t) => {
  ado(t);
  t.safety_signals = [0, 1, 2].map((i) => ({ id: `sig-${i}`, family_id: FAM, child_id: CHILD, device_id: DEV, category: "harassment",
    severity: "medium", source_app: "com.exemple.messagerie", occurrence_count: 2, occurred_at: il((i + 1) * 60 * MIN),
    acknowledged_at: null, acknowledged_by: null, created_at: il((i + 1) * 60 * MIN) }));
};
const analyse = (page) => page.getByRole("checkbox", { name: /Activer l’analyse/ });
const mutuelle = (page) => page.getByRole("checkbox", { name: /Visibilité mutuelle/ });
const reglagesAdo = (s) => { const { analysis_enabled: a, mutual_visibility: m } = s.tables.safety_settings[0]; return { a, m }; };

cas("Bien-être : l'analyse coupée reste coupée quand on touche « Visibilité mutuelle » pendant la relecture", "wellbeing", ado, async ({ s, page }) => {
  const relecture = s.retenir("GET safety_settings");
  await analyse(page).click();
  await relecture.attendre();
  await mutuelle(page).click();
  await jusquA(() => s.ecritures("safety_settings").length === 2, "les deux écritures sont parties");
  egal(s.ecritures("safety_settings").map((r) => colonnes(r.corps)), [["analysis_enabled"], ["mutual_visibility"]], "colonnes envoyées");
  egal(reglagesAdo(s), { a: false, m: false }, "réglages sur le serveur");
  relecture.ouvrir();
  await repos(page);
  egal([await analyse(page).isChecked(), await mutuelle(page).isChecked()], [false, false], "réglages à l'écran");
});

cas("Bien-être : la case change tout de suite, garde le focus, et un autre geste part après elle", "wellbeing", ado, async ({ s, page }) => {
  const envoi = s.retenir("POST safety_settings", { moment: "avant" });
  await analyse(page).focus();
  await page.keyboard.press("Space");
  await envoi.attendre();
  verifier(!(await analyse(page).isChecked()), "la case ne montre pas le geste pendant l'envoi");
  await enCours(analyse(page), "« Activer l'analyse »");
  verifier(await aLeFocus(analyse(page)), "la case a perdu le focus");
  await mutuelle(page).click({ timeout: 2_000 });
  verifier(!(await mutuelle(page).isChecked()), "la seconde case ne montre pas le geste");
  await pause(250);
  egal(envoi.nombre, 1, "la seconde écriture attend la première");
  envoi.ouvrir();
  await jusquA(() => s.ecritures("safety_settings").length === 2, "la seconde écriture part après la première");
  await repos(page);
  egal(reglagesAdo(s), { a: false, m: false }, "réglages sur le serveur");
  egal(await analyse(page).getAttribute("aria-busy"), null, "fin de l'envoi signalée");
});

cas("Bien-être : une relecture commencée avant un changement plus récent est ignorée", "wellbeing", ado, async ({ s, page }) => {
  const ancienne = s.retenir("GET safety_settings", { fois: 1 });
  await analyse(page).click();
  await ancienne.attendre();
  await mutuelle(page).click();
  await jusquA(() => s.recues("GET safety_settings").length >= 3, "relecture du second changement");
  await pause(150);
  ancienne.ouvrir();
  await pause(300);
  egal([await analyse(page).isChecked(), await mutuelle(page).isChecked()], [false, false], "réglages à l'écran après la réponse périmée");
});

cas("Bien-être : enregistrement refusé → la case revient, message à côté, gardé malgré une relecture", "wellbeing", ado, async ({ s, page }) => {
  s.refuser("POST safety_settings", { ...REFUS, fois: 1 });
  await analyse(page).click();
  const message = page.getByText(TEXTE_REFUS);
  await aCote(analyse(page), message, "échec de « Activer l'analyse »");
  verifier(await analyse(page).isChecked(), "la case est revenue à la valeur du serveur");
  await mutuelle(page).click();
  await jusquA(() => reglagesAdo(s).m === false, "second réglage enregistré");
  await repos(page);
  await aCote(analyse(page), message, "échec après une relecture");
  await capture(page, "bien-etre-echec-a-cote");
  await analyse(page).click();
  await message.waitFor({ state: "detached" });
  await jusquA(() => reglagesAdo(s).a === false, "nouvel essai enregistré");
});

cas("Bien-être : premier réglage d'un enfant (aucune ligne) → seule la colonne touchée part, la table garde ses défauts", "wellbeing",
  (t) => { ado(t); t.safety_settings = []; }, async ({ s, page }) => {
    await mutuelle(page).click();
    await jusquA(() => s.ecritures("safety_settings").length === 1, "écriture partie");
    egal(colonnes(s.ecritures("safety_settings")[0].corps), ["mutual_visibility"], "colonnes envoyées");
    egal(reglagesAdo(s), { a: false, m: false }, "ligne créée");
    await repos(page);
    egal([await analyse(page).isChecked(), await mutuelle(page).isChecked()], [false, false], "réglages à l'écran");
  });

/** Liste ouverte sur les seuls éléments non lus ; l'autre bouton rend aussi les éléments déjà lus. */
async function nonLuesPuisToutes(page, nonLus, tous, avant, apres) {
  const filtre = page.getByRole("group", { name: "Afficher", exact: true }).filter({ has: page.getByRole("button", { name: nonLus, exact: true }) });
  const lignes = page.locator("table.compact").filter({ has: page.getByRole("button", { name: /^Marquer vue?$/ }) }).locator("tbody tr");
  egal(await filtre.getByRole("button", { name: nonLus, exact: true }).getAttribute("aria-pressed"), "true", "liste ouverte sur les non lus");
  egal(await lignes.count(), avant, "lignes non lues");
  await filtre.getByRole("button", { name: tous, exact: true }).click();
  egal(await lignes.count(), apres, "toutes les lignes");
}

cas("Bien-être : « Marquer vu » signale l'envoi, ignore un second appui et garde son échec à côté", "wellbeing", signaux, async ({ s, page }) => {
  const boutons = page.getByRole("button", { name: "Marquer vu" });
  const envoi = s.retenir("PATCH safety_signals", { moment: "avant", fois: 1 });
  await boutons.first().click();
  await envoi.attendre();
  await enCours(boutons.first(), "« Marquer vu »");
  await boutons.first().click({ timeout: 2_000 });
  await pause(150);
  egal(s.recues("PATCH safety_signals").length, 1, "écritures pour deux appuis");
  envoi.ouvrir();
  await jusquA(async () => (await boutons.count()) === 2, "signal marqué « vu »");
  s.refuser("PATCH safety_signals", { ...REFUS, fois: 1 });
  await boutons.first().click();
  await aCote(boutons.first(), page.getByText(TEXTE_REFUS), "échec de « Marquer vu »");
  await boutons.nth(1).click();
  await jusquA(async () => (await boutons.count()) === 1, "autre signal marqué « vu »");
  await repos(page);
  await aCote(boutons.first(), page.getByText(TEXTE_REFUS), "échec après une relecture");
  await nonLuesPuisToutes(page, "Non lus", "Tous", 1, 3);
  await boutons.first().click();
  await page.getByText("Tout est lu", { exact: true }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Non lus", exact: true }).click();
  await page.getByText("Tout est lu", { exact: true }).waitFor();
  await page.getByText("Touchez « Tous » pour revoir les signaux déjà vus.").waitFor();
});

/* ============================= Filtrage web ================================ */
const sure = (page) => page.getByRole("checkbox", { name: /Forcer la recherche sécurisée/ });
const consigner = (page) => page.getByRole("checkbox", { name: /Consigner aussi les sites autorisés/ });
const conservation = (page) => page.getByLabel("Conservation (jours)");
const categorie = (page, nom) => page.getByRole("checkbox", { name: new RegExp(nom) });
const politique = (s) => s.tables.filter_policy[0];

// Demande du parent du 25/12/2026 : « Renforcé » choisi dans la fiche de l'enfant redevenait « Standard » en
// revenant sur la page. Ce n'était pas un réglage, seulement le mode du prochain code d'appairage.
cas("Famille : la fiche dit le vrai mode du téléphone, le guide attend Android et le code reste Standard", "family", (t) => { t.device_status[0].is_device_owner = false; }, async ({ s, page }) => {
  // Sur téléphone (< 768 px), la fiche complète de l'enfant est dans l'onglet « Enfants ».
  const tabChildren = page.getByTestId("family-tab-children");
  if (await tabChildren.isVisible().catch(() => false)) await tabChildren.click();
  const reel = page.getByTestId("current-mode");
  egal((await reel.innerText()).replace(/\s+/g, " "), "Mode du téléphone : Standard", "mode du téléphone relié");
  egal(await page.locator('select[id^="mode-"], option[value="reinforced"]').count(), 0, "aucun choix de mode");
  egal(await page.getByText(/remettre le téléphone à zéro/).count(), 0, "aucune invitation à effacer le téléphone");
  await page.getByTestId("device-details-toggle").first().click();
  await page.getByRole("button", { name: "Passer en mode Renforcé" }).click();
  for (const texte of [/Le 112/, /synchronisation/, /câble de données/]) {
    await page.getByText(texte).first().waitFor();
    await page.getByRole("button", { name: "Étape suivante" }).click();
  }
  await page.getByText(/tapez ACTIVER/).waitFor();
  const lien = page.getByRole("link", { name: /assistant Windows/ });
  const [archive] = await Promise.all([page.waitForEvent("download"), lien.click()]);
  egal(archive.suggestedFilename(), "mode-renforce.zip", "assistant Windows téléchargé");
  egal(await archive.failure(), null, "téléchargement terminé");
  const contenu = unzipSync(readFileSync(await archive.path()));
  egal(Object.keys(contenu).sort().join(", "), "Activer-ModeRenforce.cmd, Activer-ModeRenforce.ps1, LISEZ-MOI.md", "seuls fichiers livrés");
  verifier(!/[^\r]\n/.test(strFromU8(contenu["Activer-ModeRenforce.cmd"])), "lanceur aux fins de ligne Windows");
  for (const nom of ["Activer-ModeRenforce.ps1", "LISEZ-MOI.md"]) {
    verifier(strFromU8(contenu[nom]).includes("Amana"), `${nom} nomme l’application enfant dans le ZIP`);
  }
  egal(propre(await reel.innerText()), "Mode du téléphone : Standard", "le téléchargement ne suffit pas");
  s.tables.device_status[0].is_device_owner = true;
  await page.getByText(/Mode Renforcé actif/).waitFor({ timeout: 15000 });
  egal(await lien.count(), 0, "fermeture automatique du guide");
  egal(propre(await reel.innerText()), "Mode du téléphone : Renforcé", "confirmation Android");
  await page.getByTestId("pair-device").click();
  await jusquA(() => s.recues("RPC pairing_start").length === 1, "code demandé");
  verifier(await page.getByText(/toujours en mode Standard/).isVisible(), "mode du prochain appairage affiché avec le code");
  egal(s.recues("RPC pairing_start")[0].corps.p_mode, "standard", "mode envoyé avec le code");
});

cas("Filtrage : « recherche sécurisée » puis « consigner » pendant la relecture → les deux réglages restent", "filter", null, async ({ s, page }) => {
  const relecture = s.retenir("GET filter_policy");
  await sure(page).click();
  await relecture.attendre();
  await consigner(page).click();
  await jusquA(() => s.ecritures("filter_policy").length === 2, "les deux écritures sont parties");
  egal(s.ecritures("filter_policy").map((r) => colonnes(r.corps)), [["safe_search"], ["log_allowed"]], "colonnes envoyées");
  egal([politique(s).safe_search, politique(s).log_allowed], [false, false], "réglages sur le serveur");
  relecture.ouvrir();
  await repos(page);
  egal([await sure(page).isChecked(), await consigner(page).isChecked()], [false, false], "réglages à l'écran");
});

cas("Filtrage : deux catégories cochées coup sur coup restent toutes les deux", "filter",
  (t) => { t.filter_policy[0].blocked_categories = ["adult"]; }, async ({ s, page }) => {
    const envoi = s.retenir("POST filter_policy", { moment: "avant", fois: 1 });
    await categorie(page, "Violence").click();
    await envoi.attendre();
    verifier(await categorie(page, "Violence").isChecked(), "la catégorie n'est pas cochée tout de suite");
    await categorie(page, "Jeux d’argent").click({ timeout: 2_000 });
    envoi.ouvrir();
    await jusquA(() => s.ecritures("filter_policy").length === 2, "les deux écritures sont parties");
    await repos(page);
    egal([...politique(s).blocked_categories].sort(), ["adult", "gambling", "violence"], "catégories sur le serveur");
    egal([await categorie(page, "Violence").isChecked(), await categorie(page, "Jeux d’argent").isChecked()], [true, true], "catégories à l'écran");
  });

cas("Filtrage : deux catégories touchées pendant la relecture restent toutes les deux", "filter",
  (t) => { t.filter_policy[0].blocked_categories = ["adult"]; }, async ({ s, page }) => {
    const relecture = s.retenir("GET filter_policy");
    await categorie(page, "Violence").click();
    await relecture.attendre();
    await categorie(page, "Drogues").click();
    await jusquA(() => s.ecritures("filter_policy").length === 2, "les deux écritures sont parties");
    egal([...politique(s).blocked_categories].sort(), ["adult", "drugs", "violence"], "catégories sur le serveur");
    relecture.ouvrir();
    await repos(page);
    egal([await categorie(page, "Violence").isChecked(), await categorie(page, "Drogues").isChecked()], [true, true], "catégories à l'écran");
  });

cas("Filtrage : sans réglage enregistré, un seul réglage touché n'envoie que sa colonne", "filter",
  (t) => { t.filter_policy = []; }, async ({ s, page }) => {
    await sure(page).click();
    await jusquA(() => s.ecritures("filter_policy").length === 1, "écriture partie");
    const [ecriture] = s.ecritures("filter_policy");
    egal([ecriture.nom, ecriture.params.get("on_conflict"), colonnes(ecriture.corps)], ["POST filter_policy", "child_id", ["safe_search"]], "écriture");
    await repos(page);
    egal([await sure(page).isChecked(), await categorie(page, "Contenu adulte").isChecked()], [false, true], "réglages à l'écran");
  });

cas("Filtrage : « Conservation » modifiée puis une case touchée aussitôt → les deux sont enregistrées", "filter", null, async ({ s, page }) => {
  await conservation(page).fill("45");
  await consigner(page).click({ timeout: 3_000 });
  await jusquA(() => s.ecritures("filter_policy").length === 2, "les deux écritures sont parties", 3_000);
  await repos(page);
  egal([politique(s).retention_days, politique(s).log_allowed], [45, false], "réglages sur le serveur");
  egal([await conservation(page).inputValue(), await consigner(page).isChecked()], ["45", false], "réglages à l'écran");
});

cas("Filtrage : « Conservation » reste modifiable pendant un enregistrement, la saisie en cours n'est pas écrasée", "filter", null, async ({ s, page }) => {
  const envoi = s.retenir("POST filter_policy", { moment: "avant", fois: 1 });
  await conservation(page).fill("45");
  await conservation(page).press("Tab");
  await envoi.attendre();
  verifier(await conservation(page).isEditable(), "le champ est bloqué pendant l'enregistrement");
  await conservation(page).fill("60");
  envoi.ouvrir();
  await repos(page);
  egal(await conservation(page).inputValue(), "60", "saisie en cours");
  await conservation(page).press("Tab");
  await jusquA(() => politique(s).retention_days === 60, "seconde valeur enregistrée");
});

cas("Filtrage : un réglage enregistré est signalé à la mise à jour automatique (cp:saisie-enregistree)", "filter", null, async ({ s, page }) => {
  const enregistre = await ecouterEnregistre(page);
  await conservation(page).fill("45");
  await conservation(page).press("Tab");
  await jusquA(async () => (await enregistre()).length === 1, "événement après « Conservation »");
  await page.getByLabel("YouTube en mode restreint").selectOption("moderate");
  await jusquA(async () => (await enregistre()).length === 2, "événement après « YouTube »");
  const listeBlanche = page.getByTestId("site-list-allow");
  await listeBlanche.getByRole("textbox").fill("exemple.fr");
  await listeBlanche.getByRole("button", { name: "Autoriser" }).click();
  await jusquA(async () => (await enregistre()).length >= 3, "événements après l'ajout d'un site");
  // L'adresse du site est signalée une fois VIDE : sinon son brouillon reviendrait après un rechargement.
  egal(await enregistre(), ["INPUT « 45 »", "SELECT « moderate »", "INPUT «  »"], "champs signalés et leur valeur");
  s.refuser("POST filter_policy", { ...REFUS, fois: 1 });
  await conservation(page).fill("50");
  await conservation(page).press("Tab");
  await page.getByText(TEXTE_REFUS).waitFor();
  egal((await enregistre()).length, 3, "aucun événement après un échec");
});

cas("Filtrage : réglage refusé → retour à la valeur du serveur, message à côté, gardé malgré une relecture", "filter", null, async ({ s, page }) => {
  s.refuser("POST filter_policy", { ...REFUS, fois: 1 });
  await consigner(page).click();
  const message = page.getByText(TEXTE_REFUS);
  await aCote(consigner(page), message, "échec de « Consigner »");
  verifier(await consigner(page).isChecked(), "la case est revenue à la valeur du serveur");
  await sure(page).click();
  await jusquA(() => politique(s).safe_search === false, "autre réglage enregistré");
  await repos(page);
  await aCote(consigner(page), message, "échec après une relecture");
});

cas("Filtrage : préréglage appliqué tout de suite, les gestes suivants partent après lui", "filter", null, async ({ s, page }) => {
  const envoi = s.retenir("POST filter_policy", { moment: "avant", fois: 1 });
  const prereglage = page.getByRole("button", { name: /^(Ado|Adolescent)/ }).first();
  await prereglage.click();
  await envoi.attendre();
  egal(await prereglage.getAttribute("aria-pressed"), "true", "préréglage enfoncé pendant l'envoi");
  await enCours(prereglage, "préréglage");
  const avant = await consigner(page).isChecked();
  await consigner(page).click({ timeout: 2_000 });
  envoi.ouvrir();
  await jusquA(() => s.ecritures("filter_policy").length === 2, "les deux écritures sont parties");
  await repos(page);
  egal([politique(s).age_preset, politique(s).log_allowed], ["teen", !avant], "réglages sur le serveur");
});

/* Demande du parent du 25/12/2026 : à l'ouverture de la page, aucun niveau n'était choisi ; et le
   niveau « Jeune enfant » se lisait à côté de « Profil « Préado » » (la tranche d'âge). */
const niveaux = (page) => page.locator(".presets");
const niveau = (page, nom) => niveaux(page).getByRole("button", { name: nom });
const enfonces = (page) => niveaux(page).locator('[aria-pressed="true"]').allInnerTexts();
const preado = (t) => { t.children = [{ ...t.children[0], age_profile: "preteen" }]; };

cas("Filtrage : un niveau est toujours montré, « Personnalisé » si aucun ne correspond", "filter", preado, async ({ s, page }) => {
  verifier(await niveaux(page).getByTestId("preset-current").getByText("Personnalisé").isVisible(), "« Personnalisé » affiché à l'ouverture");
  egal(await enfonces(page), [], "aucun des trois niveaux enfoncé");
  egal(await niveaux(page).getByText("Conseillé").count(), 1, "un seul niveau conseillé");
  verifier(await niveau(page, /^Préado.*Conseillé/).isVisible(), "« Conseillé » sur le niveau de la tranche d'âge de l'enfant");
  await niveau(page, /^Préado/).click();
  await jusquA(() => politique(s).age_preset === "preteen", "niveau enregistré");
  await repos(page);
  egal((await enfonces(page)).length, 1, "le niveau choisi est enfoncé");
  egal(await niveaux(page).getByTestId("preset-current").count(), 0, "« Personnalisé » a disparu");
  egal(await page.getByTestId("preset-differs").count(), 0, "rien à signaler : c'est le niveau conseillé");
});

cas("Filtrage : « Jeune enfant » demande confirmation, puis dit en quoi il diffère de la tranche d'âge", "filter", preado, async ({ s, page }) => {
  const jeune = niveau(page, /^Jeune enfant/);
  await jeune.click();
  const question = page.locator(".confirm-box");
  verifier(await question.getByText(/Google et YouTube seront bloqués/).isVisible(), "conséquence dite avant");
  verifier(await question.getByText(/Seuls 2 sites autorisés/).isVisible(), "nombre de sites autorisés");
  await question.getByRole("button", { name: "Annuler" }).click();
  await repos(page);
  egal(s.ecritures("filter_policy").length, 0, "rien d'écrit après « Annuler »");
  verifier(await jeune.evaluate((b) => b === document.activeElement), "le focus revient au bouton");
  await jeune.click();
  await question.getByRole("button", { name: "Appliquer" }).click();
  await jusquA(() => politique(s).whitelist_only === true, "liste blanche seule enregistrée");
  await repos(page);
  egal(await jeune.getAttribute("aria-pressed"), "true", "niveau enfoncé");
  const ecart = (await page.getByTestId("preset-differs").innerText()).replace(/\s+/g, " ");
  verifier(/Niveau choisi : « Jeune enfant \(~6 ans\) »/.test(ecart) && /« Préado »/.test(ecart), `écart expliqué (${ecart})`);
  const entete = (await page.locator("header, .header-top").first().innerText()).replace(/\s+/g, " ");
  verifier(!/Profil «/.test(entete), "plus de « Profil » en haut de page");
});

/** 1 100 lignes de journal : 400 sites, une ligne toutes les 5 minutes. */
const grandJournal = (t) => {
  t.domain_events = Array.from({ length: 1_100 }, (_, i) => ({
    id: `gj-${String(i).padStart(4, "0")}`, child_id: CHILD, device_id: DEV, domain: `site-${String(i % 400).padStart(3, "0")}.exemple`,
    category: null, action: "allowed", occurred_at: il((i + 1) * 5 * MIN),
  }));
};
const lignesChargees = async (page) => Number((await page.getByText(/lignes? chargées?/).innerText()).replace(/\D/g, ""));
async function deuxPages(page) {
  await jusquA(async () => (await lignesChargees(page)) === 500, "première page du journal");
  await page.getByRole("button", { name: "Charger les lignes plus anciennes" }).click();
  await jusquA(async () => (await lignesChargees(page)) === 1_000, "deuxième page du journal");
}

const toutAfficherJournal = async (page) => {
  const grp = page.getByRole("group", { name: "Période du journal des sites" });
  if (await grp.count()) {
    await grp.getByTestId("period-more-btn").click();
    await grp.getByTestId("period-more-menu").locator('[data-period="all"]').click();
  }
};

// Demande du parent du 25/12/2026 : « ven. 25 » ne disait ni le mois ni l'année.
cas("Filtrage : le journal des sites écrit ses dates en entier", "filter", grandJournal, async ({ page }) => {
  await toutAfficherJournal(page);
  const MOIS = "(janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)";
  const jours = (await page.locator("#filter-journal section h3").allInnerTexts()).map(propre).filter((x) => /site/.test(x));
  verifier(jours.length > 1, "plusieurs jours affichés");
  for (const x of jours) verifier(new RegExp(`^(Lundi|Mardi|Mercredi|Jeudi|Vendredi|Samedi|Dimanche) \\d{1,2} ${MOIS} \\d{4} \\(`).test(x), `jour en entier (${x})`);
  const fois = (await page.locator('section table.tbl td[data-label^="Dernière fois"]').allInnerTexts()).map(propre);
  verifier(fois.length > 0, "colonne « Dernière fois » remplie");
  for (const x of fois) verifier(new RegExp(`\\d{1,2} ${MOIS} \\d{4} à \\d{2}:\\d{2}$`).test(x), `date et heure en entier (${x})`);
  const periode = propre(await page.getByText(/^Lignes chargées/).innerText());
  verifier(new RegExp(`${MOIS} \\d{4} à`).test(periode), `période en entier (${periode})`);
});

cas("Filtrage : après un effacement, le journal garde autant de lignes, sans se vider ni bouger", "filter", grandJournal, async ({ s, page }) => {
  await deuxPages(page);
  await toutAfficherJournal(page);
  const outils = barre(page, "web");
  await ouvrirSelection(outils);
  await page.locator("input.row-check").nth(2).check();
  await amener(page, outils, 200);
  const relecture = s.retenir("GET domain_events");
  const avant = await effacerSelection(outils);
  await relecture.attendre();
  await outils.getByText(/éléments? effacés?\./).waitFor();
  egal(await lignesChargees(page), 1_000, "lignes pendant la relecture");
  relecture.ouvrir();
  await jusquA(() => s.recues("GET domain_events").length >= 4, "deux pages relues").catch(() => {});
  await repos(page);
  egal(await lignesChargees(page), 1_000, "lignes après la relecture");
  await memePlace(outils, avant, "barre d'effacement");
});

const demandeSite = (t) => {
  grandJournal(t);
  t.requests.push({ id: "req-site", family_id: FAM, child_id: CHILD, device_id: DEV, kind: "browse", payload: { domain: "exemple.fr" },
    status: "pending", child_note: null, parent_note: null, decided_by: null, decided_at: null, created_at: il(5 * MIN) });
};
const demandesAcces = (page) => page.locator("#filter-requests");

cas("Filtrage : demande d'accès changée entre-temps → message gardé, journal inchangé", "filter", demandeSite, async ({ s, page }) => {
  await deuxPages(page);
  s.tables.requests.find((r) => r.id === "req-site").status = "cancelled";
  await demandesAcces(page).getByRole("button", { name: "Autoriser toujours" }).click();
  const message = demandesAcces(page).getByText(/a changé entre-temps/);
  await message.waitFor();
  await repos(page);
  verifier(await message.isVisible(), "le message a disparu après la relecture");
  egal(await lignesChargees(page), 1_000, "lignes du journal");
});

cas("Filtrage : réponse refusée par le serveur → message gardé, demande et journal inchangés", "filter", demandeSite, async ({ s, page }) => {
  await deuxPages(page);
  s.refuser("RPC request_answer", REFUS);
  await demandesAcces(page).getByRole("button", { name: "Autoriser toujours" }).click();
  const message = demandesAcces(page).getByText(TEXTE_REFUS);
  await message.waitFor();
  await repos(page);
  verifier(await message.isVisible(), "le message a disparu après la relecture");
  egal(s.tables.requests.find((r) => r.id === "req-site").status, "pending", "la demande attend toujours");
  egal(await lignesChargees(page), 1_000, "lignes du journal");
});

cas("Filtrage : « Autoriser aujourd'hui » n'écrit aucune règle, même sur un site en liste noire", "filter", (t) => {
  demandeSite(t);
  t.filter_rules.push({ id: "regle-noire", family_id: FAM, child_id: CHILD, domain: "exemple.fr", action: "block", note: null, created_at: il(60 * MIN) });
}, async ({ s, page }) => {
  await demandesAcces(page).getByLabel(/^Raison/).fill("Pour ton exposé");
  await capture(page, "demande-site");
  await demandesAcces(page).getByRole("button", { name: "Autoriser aujourd’hui" }).click();
  await jusquA(() => s.tables.time_grants.length === 1, "accord du jour enregistré");
  egal(s.tables.time_grants[0].allow_domain, "exemple.fr", "site autorisé");
  verifier(s.tables.filter_rules.some((r) => r.id === "regle-noire"), "la règle « Bloquer » reste");
  verifier(!s.tables.filter_rules.some((r) => r.domain === "exemple.fr" && r.action === "allow"), "aucune règle durable");
  const envoi = s.recues("RPC request_answer")[0].corps;
  egal(propre(envoi.p_message), "Réponse à ta demande « aller sur exemple.fr » : oui, pour aujourd’hui seulement. Pour ton exposé", "ce que lit l'enfant");
});

cas("Filtrage : le champ de recherche du journal ne disparaît pas quand on l'efface", "filter", null, async ({ page }) => {
  const champ = page.getByLabel("Rechercher un site");
  await champ.fill("zzzz");
  await page.getByText("Aucun site ne correspond.").waitFor();
  await champ.evaluate((el) => { el.dataset.temoin = "1"; });
  await champ.fill("");
  await page.locator(".tbl-wrap code").first().waitFor();
  egal([await champ.getAttribute("data-temoin"), await aLeFocus(champ)], ["1", true], "même champ, focus gardé");
});

/* ================================ Demandes ================================= */
const enAttente = (page) => page.locator(".card", { has: page.getByRole("heading", { name: /^En attente/ }) });
const ligneDemande = (page, texte) => enAttente(page).locator(".row-line", { hasText: texte });
const TEMPS = "+15 min sur la journée";
const statut = (s, id) => s.tables.requests.find((r) => r.id === id).status;

cas("Demandes : demande changée entre-temps → le message reste après la relecture", "requests", null, async ({ s, page }) => {
  s.tables.requests.find((r) => r.id === "req-1").status = "cancelled";
  await ligneDemande(page, TEMPS).getByRole("button", { name: "Approuver" }).click();
  const message = enAttente(page).getByText(/a changé entre-temps/);
  await message.waitFor();
  await repos(page);
  verifier(await message.isVisible(), "le message a disparu après la relecture");
});

cas("Demandes : réponse refusée par le serveur → rien n'est accordé, l'échec reste à côté de ses boutons", "requests", null, async ({ s, page }) => {
  s.refuser("RPC request_answer", { ...REFUS, fois: 1 });
  const approuver = ligneDemande(page, TEMPS).getByRole("button", { name: "Approuver" });
  await approuver.click();
  const message = page.getByText(TEXTE_REFUS);
  await message.waitFor();
  await repos(page);
  await aCote(approuver, message, "échec de « Approuver »");
  egal([statut(s, "req-1"), s.tables.time_grants.length], ["pending", 0], "demande en attente, aucun bonus");
  await approuver.click();
  await jusquA(() => s.tables.time_grants.length === 1, "nouvel essai accepté");
  await message.waitFor({ state: "detached" });
});

cas("Demandes : réponse enregistrée mais perdue en route → un second appui n'accorde pas un second bonus", "requests", null, async ({ s, page }) => {
  s.refuser("RPC request_answer", { coupee: true, traiterDAbord: true, fois: 1 });
  const approuver = ligneDemande(page, TEMPS).getByRole("button", { name: "Approuver" });
  await approuver.click();
  await aCote(approuver, enAttente(page).getByRole("alert"), "échec de « Approuver »");
  egal([statut(s, "req-1"), s.tables.time_grants.length], ["approved", 1], "enregistrée malgré la coupure");
  await approuver.click();
  await ligneDemande(page, TEMPS).waitFor({ state: "detached" });
  await repos(page);
  egal(s.tables.time_grants.map((g) => [g.request_id, g.bonus_minutes]), [["req-1", 15]], "bonus créés");
});

cas("Demandes : minutes choisies et raison → accordées, dites à l'enfant, gardées dans l'historique", "requests", null, async ({ s, page }) => {
  const ligne = ligneDemande(page, TEMPS);
  egal(await ligne.getByLabel("Minutes accordées").inputValue(), "15", "les minutes demandées sont choisies d'avance");
  await ligne.getByLabel("Minutes accordées").selectOption("30");
  await ligne.getByLabel(/^Raison/).fill("  Bravo pour tes devoirs ");
  await capture(page, "demande-minutes-raison");
  await ligne.getByRole("button", { name: "Approuver" }).click();
  await jusquA(() => s.tables.time_grants[0]?.bonus_minutes === 30, "30 minutes accordées");
  egal(propre(s.recues("RPC request_answer")[0].corps.p_message),
    "Réponse à ta demande « du temps en plus » : oui, 30 min. Bravo pour tes devoirs", "ce que lit l'enfant");
  await page.getByText(/30\smin accordées · Raison\s: «\sBravo pour tes devoirs\s»/).waitFor();
  await capture(page, "demande-historique");
});

cas("Demandes : application « aujourd'hui seulement » → aucune règle durable ; l'accord se retire", "requests", null, async ({ s, page }) => {
  const regles = s.tables.app_rules.length;
  await enAttente(page).locator(".row-line").nth(1).getByRole("button", { name: "Autoriser aujourd’hui" }).click();
  await jusquA(() => s.tables.time_grants[0]?.allow_package === "com.lego.duplo.world", "accord du jour");
  egal(s.tables.app_rules.length, regles, "règles d'accès");
  const retirer = page.getByRole("button", { name: "Retirer cet accord" });
  await retirer.click();
  await jusquA(() => s.tables.time_grants.length === 0, "accord retiré");
  await page.getByText("Aujourd’hui seulement, puis retiré").waitFor();
  egal(await retirer.count(), 0, "plus rien à retirer");
});

cas("Demandes : une demande tranchée n'est plus touchable pendant la relecture", "requests", null, async ({ s, page }) => {
  const relecture = s.retenir("GET requests");
  await ligneDemande(page, TEMPS).getByRole("button", { name: "Approuver" }).click();
  await relecture.attendre();
  await jusquA(async () => (await ligneDemande(page, TEMPS).count()) === 0, "demande retirée de la liste avant la relecture", 2_000);
  egal(await enAttente(page).locator(".row-line").count(), 1, "demandes encore en attente");
  relecture.ouvrir();
  await repos(page);
  egal([statut(s, "req-1"), s.tables.time_grants.length], ["approved", 1], "une seule décision, un seul bonus");
});

cas("Demandes : une demande tranchée est retirée même si la relecture échoue", "requests", null, async ({ s, page }) => {
  s.refuser("GET requests", { statut: 503 });
  await ligneDemande(page, TEMPS).getByRole("button", { name: "Refuser" }).click();
  await jusquA(() => statut(s, "req-1") === "denied", "décision enregistrée");
  await jusquA(async () => (await ligneDemande(page, TEMPS).count()) === 0, "demande retirée de la liste", 2_000);
  await page.getByText(/Refusée/).first().waitFor();
});

cas("Demandes : pendant l'envoi d'une décision, l'autre demande reste utilisable", "requests", null, async ({ s, page }) => {
  const envoi = s.retenir((r) => r.nom === "RPC request_answer" && r.corps.p_request === "req-1", { moment: "avant" });
  const approuver = ligneDemande(page, TEMPS).getByRole("button", { name: "Approuver" });
  await approuver.click();
  await envoi.attendre();
  await enCours(approuver, "« Approuver »");
  await approuver.click({ timeout: 2_000 });
  await enAttente(page).locator(".row-line").nth(1).getByRole("button", { name: "Refuser" }).click({ timeout: 2_000 });
  await jusquA(() => statut(s, "req-2") === "denied", "l'autre demande est tranchée");
  envoi.ouvrir();
  await jusquA(() => statut(s, "req-1") === "approved", "première demande tranchée");
  await repos(page);
  egal(s.tables.time_grants.length, 1, "un seul bonus pour deux appuis");
});

const bonus = (page) => page.locator(".card", { has: page.getByRole("heading", { name: "Offrir un bonus" }) });

cas("Demandes : « Offrir » dit que le bonus est donné, un second appui pendant l'envoi est ignoré", "requests", null, async ({ s, page }) => {
  const enregistre = await ecouterEnregistre(page);
  const envoi = s.retenir("POST time_grants", { moment: "avant", fois: 1 });
  const offrir = bonus(page).getByRole("button", { name: "Offrir" });
  await bonus(page).getByLabel("Durée", { exact: true }).fill("20");
  await offrir.click();
  await envoi.attendre();
  await enCours(offrir, "« Offrir »");
  await offrir.click({ timeout: 2_000 });
  envoi.ouvrir();
  const message = bonus(page).getByRole("status").filter({ hasText: /20\smin.*Léa|Léa.*20\smin/ });
  await aCote(offrir, message, "succès du bonus");
  await repos(page);
  egal(s.tables.time_grants.map((g) => g.bonus_minutes), [20], "bonus créés");
  verifier((await enregistre()).includes("INPUT « 20 »"), "minutes signalées comme enregistrées");
  await capture(page, "demandes-bonus-offert", message);
});

cas("Demandes : bonus enregistré mais réponse perdue → « Offrir » de nouveau n'en crée pas un second", "requests", null, async ({ s, page }) => {
  s.refuser("POST time_grants", { coupee: true, traiterDAbord: true, fois: 1 });
  const offrir = bonus(page).getByRole("button", { name: "Offrir" });
  await offrir.click();
  await aCote(offrir, bonus(page).getByRole("alert"), "échec du bonus");
  await offrir.click();
  await bonus(page).getByRole("status").filter({ hasText: /15\smin/ }).waitFor();
  egal(s.tables.time_grants.length, 1, "bonus créés");
});

/* ================================ Messages ================================= */
const message = (i, over = {}) => ({ id: `m-${String(i).padStart(4, "0")}`, family_id: FAM, child_id: CHILD, sender: i % 2 ? "child" : "parent",
  body: `Message fictif n° ${i}`, read_at: il(MIN), created_at: il((400 - i) * 10 * MIN), ...over });
const messages = (n) => (t) => { t.messages = Array.from({ length: n }, (_, i) => message(i)); };
/** Messages datés du jour : visibles dès l'ouverture sous le filtre « Aujourd'hui ». */
const messagesDuJour = (n) => (t) => {
  t.messages = Array.from({ length: n }, (_, i) => message(i, { created_at: il((n - i) * 10) }));
};
const fil = (page) => page.locator(".thread");
/** Le message est affiché DANS le cadre du fil (pas au-dessus ni au-dessous). */
const dansLeFil = (page, texte) => fil(page).evaluate((f, texte) => {
  const b = [...f.querySelectorAll(".bubble")].find((x) => x.textContent === texte);
  if (!b) return false;
  const [c, m] = [f.getBoundingClientRect(), b.getBoundingClientRect()];
  return m.top >= c.top - 1 && m.bottom <= c.bottom + 1;
}, texte);
const PETIT = { width: 390, height: 560 };

const toutAfficherMessages = async (page) => {
  const plus = page.locator(".conversation").getByTestId("period-more-btn");
  if (await plus.count()) {
    await plus.click();
    const bouton = page.locator(".conversation").getByTestId("period-more-menu").locator('[data-period="all"]');
    if (await bouton.count()) {
      await bouton.click();
      // Le clic a fait défiler la fenêtre pour amener le bouton à l'écran : on neutralise
      // ce déplacement du geste de l'essai avant de mesurer le comportement de l'application.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    }
  }
};

cas("Messages : la fenêtre ne se déplace pas toute seule à l'ouverture ni à une relecture", "messages", messagesDuJour(60), async ({ s, page }) => {
  await fil(page).locator(".bubble").nth(59).waitFor();
  await repos(page);
  const aLOuverture = await defilement(page);
  egal(aLOuverture, 0, "défilement de la fenêtre à l'ouverture");
  await toutAfficherMessages(page);
  verifier(await dansLeFil(page, "Message fictif n° 59"), "le dernier message n'est pas visible dans le fil");
  s.diffuser("INSERT", "messages", message(60, { body: "Je suis rentrée", created_at: il(0) }));
  await jusquA(() => dansLeFil(page, "Je suis rentrée"), "nouveau message amené dans le fil");
  egal(await defilement(page), 0, "défilement de la fenêtre après un message reçu");
}, { taille: PETIT, avant: (s) => { s.tempsReel = true; } });

cas("Messages : un accusé de lecture ne ramène pas au bas du fil", "messages", messages(60), async ({ s, page }) => {
  await toutAfficherMessages(page);
  await fil(page).locator(".bubble").nth(59).waitFor();
  await repos(page);
  await fil(page).evaluate((f) => { f.scrollTop = 200; f.dispatchEvent(new Event("scroll")); });
  s.diffuser("UPDATE", "messages", message(58, { read_at: il(0) }));
  await pause(400);
  egal([await fil(page).evaluate((f) => f.scrollTop), await defilement(page)], [200, 0], "défilements du fil et de la fenêtre");
}, { taille: PETIT, avant: (s) => { s.tempsReel = true; } });

cas("Messages : au-delà de 300, les plus récents sont affichés et le message envoyé reste visible", "messages", messages(320), async ({ s, page }) => {
  await toutAfficherMessages(page);
  await jusquA(() => dansLeFil(page, "Message fictif n° 319"), "dernier message affiché");
  egal(await fil(page).locator(".bubble").count(), 300, "messages affichés");
  egal(await fil(page).locator(".bubble").first().innerText(), "Message fictif n° 20", "premier message affiché");
  await page.getByLabel("Écrire un message…").fill("On mange à 19 h");
  await page.getByRole("button", { name: "Envoyer" }).click();
  await jusquA(() => dansLeFil(page, "On mange à 19 h"), "message envoyé visible");
  await repos(page);
  verifier(await dansLeFil(page, "On mange à 19 h"), "le message envoyé a disparu après la relecture");
  egal(s.tables.messages.length, 321, "messages sur le serveur");
  await capture(page, "messages-plus-de-300");
});

cas("Messages : un message envoyé est signalé une fois le champ vidé, pas un échec ni une suite déjà tapée", "messages", messages(3), async ({ s, page }) => {
  const enregistre = await ecouterEnregistre(page);
  const champ = page.getByLabel("Écrire un message…");
  const envoyer = page.getByRole("button", { name: "Envoyer" });
  s.refuser("POST messages", { ...REFUS, fois: 1 });
  await champ.fill("On mange à 19 h");
  await envoyer.click();
  await page.getByText(TEXTE_REFUS).waitFor();
  egal([await enregistre(), await champ.inputValue()], [[], "On mange à 19 h"], "après un échec : texte gardé, rien de signalé");
  await envoyer.click();
  await jusquA(async () => (await champ.inputValue()) === "", "champ vidé après l'envoi");
  // Vide au moment du signal : son brouillon, gardé 2 h, ne reviendra pas après un rechargement.
  await jusquA(async () => (await enregistre()).length > 0, "message envoyé signalé", 2_000);
  egal(await enregistre(), ["TEXTAREA «  »"], "champ signalé et sa valeur");
  const envoi = s.retenir("POST messages", { moment: "avant", fois: 1 });
  await champ.fill("Pense à ton sac");
  await champ.press("Enter");
  await envoi.attendre();
  await champ.fill("Et à tes clés");
  envoi.ouvrir();
  await fil(page).getByText("Pense à ton sac").waitFor();
  await repos(page);
  egal([await champ.inputValue(), (await enregistre()).length], ["Et à tes clés", 1], "suite tapée pendant l'envoi : gardée, pas signalée");
});

/* ============================== Applications =============================== */
const beaucoupDApplis = (t) => {
  t.app_inventory = Array.from({ length: 40 }, (_, i) => ({ ...t.app_inventory[0], id: `inv-f${i}`, package_name: `com.exemple.appli${i}`,
    app_label: `Appli fictive ${String(i).padStart(2, "0")}`, removed_at: null }));
};

cas("Applications : une recherche sans résultat laisse le champ à la même place à l'écran", "apps", beaucoupDApplis, async ({ page }) => {
  const champ = page.getByLabel("Rechercher une application…");
  await amener(page, champ, 200);          // plus bas que le bandeau fixe du haut (LOT 31)
  const avant = await haut(champ);
  await champ.pressSequentially("zzz");
  await page.getByText("Aucune application ne correspond.").waitFor();
  await repos(page);
  await memePlace(champ, avant, "champ de recherche");
  await champ.fill("");
  await repos(page);
  await memePlace(champ, avant, "champ de recherche vidé");
});

const appli = (modele, x) => ({ ...modele, id: `inv-${x}`, package_name: `com.exemple.${x}`, app_label: `Appli ${x}`, removed_at: null });
/** Remplace le temps d'écran du jour : minutes par application. */
const relever = (t, minutes) => {
  t.usage_daily = Object.entries(minutes).map(([x, n]) => ({ ...t.usage_daily[0], id: `u-${x}`, package_name: `com.exemple.${x}`,
    app_label: `Appli ${x}`, total_foreground_ms: n * MIN }));
};
const quatreApplis = (minutes) => (t) => { t.app_inventory = [..."ABCD"].map((x) => appli(t.app_inventory[0], x)); relever(t, minutes); };
const ordreApplis = async (page) => (await page.locator(".app-row .nm").allInnerTexts()).map((x) => x.replace("Appli ", "")).join("");
const listeEtFiche = async (page) => [await ordreApplis(page), await page.locator(".scroll-anchor h2").innerText()];
/** Un relevé arrive et la page le lit : [duree] est la nouvelle durée de l'application [x]. */
async function nouveauReleve(s, page, minutes, x, duree) {
  relever(s.tables, minutes);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await jusquA(async () => duree.test(await page.locator(".app-row", { hasText: `Appli ${x}` }).locator(".dur").innerText()), `durée de ${x} mise à jour`);
}

cas("Applications : après deux relevés, même ordre et même fiche, durées à jour ; l'ordre suit la période et la recherche", "apps",
  quatreApplis({ A: 60, B: 40, C: 20 }), async ({ s, page }) => {
    await page.locator(".app-row").first().waitFor();
    egal(await listeEtFiche(page), ["ABCD", "Appli A"], "à l'ouverture");
    await nouveauReleve(s, page, { A: 60, B: 90, C: 20 }, "B", /1\sh\s30/);
    egal(await listeEtFiche(page), ["ABCD", "Appli A"], "après un relevé");
    s.tables.app_inventory.push(appli(s.tables.app_inventory[0], "E"));   // installée pendant la lecture : à la fin
    await nouveauReleve(s, page, { A: 75, B: 90, C: 100, E: 120 }, "C", /1\sh\s40/);
    egal(await listeEtFiche(page), ["ABCDE", "Appli A"], "après deux relevés");
    verifier(/1\sh\s15/.test(await page.locator(".scroll-anchor").innerText()), "la durée de la fiche n'est pas à jour");
    await page.getByTestId("period-more-btn").click();
    await page.getByTestId("period-more-menu").locator('[data-period="30d"]').click();
    egal(await listeEtFiche(page), ["ECBAD", "Appli A"], "période changée");
    await nouveauReleve(s, page, { A: 75, B: 90, C: 100, D: 200, E: 120 }, "D", /3\sh\s20/);
    egal(await listeEtFiche(page), ["ECBAD", "Appli A"], "relevé après la période");
    await page.getByLabel("Rechercher une application…").fill("appli");
    egal(await listeEtFiche(page), ["DECBA", "Appli A"], "recherche changée");
  });

cas("Applications : durées lues après la liste → elle se range une fois à leur arrivée", "apps", quatreApplis({ A: 20, B: 40, C: 60 }), async ({ s, page }) => {
  await page.locator(".app-row").first().waitFor();
  egal(await ordreApplis(page), "ABCD", "sans aucune durée");
  await nouveauReleve(s, page, { A: 20, B: 40, C: 60 }, "C", /1\sh/);
  egal(await ordreApplis(page), "CBAD", "durées arrivées");
  await nouveauReleve(s, page, { A: 90, B: 40, C: 60 }, "A", /1\sh\s30/);
  egal(await ordreApplis(page), "CBAD", "relevé suivant");
}, { avant: (s) => { s.refuser("GET usage_daily", { ...REFUS, fois: 1 }); } });

cas("« Voir plus » : « Afficher moins » ramène le début de la liste à l'écran", "apps", beaucoupDApplis, async ({ page }) => {
  await page.getByRole("button", { name: "Afficher les 32 autres" }).click();
  await amener(page, page.getByRole("button", { name: "Afficher moins" }), 500);
  await page.getByRole("button", { name: "Afficher moins" }).click();
  await repos(page);
  const y = await haut(page.locator(".app-row").first());
  verifier(y >= 0 && y < 600, `première ligne de la liste à ${Math.round(y)} px de l'écran`);
});

cas("« Voir plus » : avec un bandeau fixe en haut, le début de la liste repliée arrive dessous, pas derrière", "apps", beaucoupDApplis, async ({ page }) => {
  await page.addStyleTag({ content: "html { scroll-padding-top: 120px; }" });   // place réservée par le bandeau fixe (LOT 31)
  await page.getByRole("button", { name: "Afficher les 32 autres" }).click();
  const premiere = page.locator(".app-row").first();
  await amener(page, premiere, 60);
  await page.getByRole("button", { name: "Afficher moins" }).evaluate((el) => el.click());
  await repos(page);
  const y = await haut(premiere);
  verifier(y >= 119, `première ligne de la liste à ${Math.round(y)} px du haut, derrière le bandeau (120 px)`);
});

/* ================= Localisation, Messages, Appels : effacement ============== */
const troisJours = (t) => {
  t.location_fixes = [1, 2, 3].flatMap((n) => Array.from({ length: 4 }, (_, i) => ({ ...t.location_fixes[0], id: `f-${n}-${i}`,
    captured_at: jour(n, 12, i * 10), latitude: 45.7772 + i * 0.001 })))
    .sort((a, b) => b.captured_at.localeCompare(a.captured_at));
};

cas("Localisation : le jour choisi est remis à jour quand on l'efface, sans que la page bouge", "location", troisJours, async ({ page }) => {
  const jours = page.locator(".card .seg button");
  await jours.nth(2).click();
  egal(await jours.nth(2).getAttribute("aria-pressed"), "true", "jour choisi");
  await page.locator("#location-history-drawer > summary").click();
  const outils = barre(page, "locations");
  await page.locator("#positions-history input.row-check").nth(1).check();
  await amener(page, outils, 250);
  const avant = await effacerSelection(outils);
  await outils.getByText("4 éléments effacés.").waitFor();
  await jusquA(async () => (await page.locator("#positions-history input.row-check").count()) === 2, "jour retiré de la liste");
  await repos(page);
  egal(await jours.first().getAttribute("aria-pressed"), "true", "retour à « Récent »");
  await page.getByText(/Points récents, tous jours confondus/).waitFor();
  await memePlace(outils, avant, "barre d'effacement");
});

cas("Localisation : tout effacer garde la barre, son message et la page en place", "location",
  (t) => { troisJours(t); t.geofences = []; }, async ({ s, page }) => {
    await page.locator("#location-history-drawer > summary").click();
    const outils = barre(page, "locations");
    await amener(page, outils, 250);
    const relecture = s.retenir("GET location_fixes");
    const avant = await toutEffacer(outils);
    await relecture.attendre();
    await outils.getByText("12 éléments effacés.").waitFor();
    await memePlace(outils, avant, "barre pendant la relecture");
    relecture.ouvrir();
    await jusquA(async () => (await page.locator("#positions-history input.row-check").count()) === 0, "jours retirés de la liste");
    await repos(page);
    verifier(await outils.getByText("12 éléments effacés.").isVisible(), "la barre et son message ont disparu");
    await memePlace(outils, avant, "barre après la relecture");
    await capture(page, "localisation-tout-efface");
  });

cas("Localisation : effacer les entrées et sorties garde la barre et son message", "location", null, async ({ page }) => {
  await page.locator("#location-zones-drawer > summary").click();
  const outils = barre(page, "zones");
  await amener(page, outils, 250);
  const avant = await toutEffacer(outils);
  await outils.getByText("2 éléments effacés.").waitFor();
  await repos(page);
  verifier(await outils.getByText("2 éléments effacés.").isVisible(), "la barre et son message ont disparu");
  await memePlace(outils, avant, "barre après la relecture");
});

cas("Messages : effacer une partie du fil ne le vide pas pendant la relecture", "messages", messages(30), async ({ s, page }) => {
  await toutAfficherMessages(page);
  const outils = barre(page, "messages");
  await ouvrirSelection(outils);
  await fil(page).locator("input.row-check").nth(28).check();
  const relecture = s.retenir("GET messages");
  const avant = await effacerSelection(outils);
  await relecture.attendre();
  await outils.getByText("1 élément effacé.").waitFor();
  verifier(await fil(page).locator(".bubble").count() >= 29, "le fil s'est vidé pendant la relecture");
  relecture.ouvrir();
  await jusquA(async () => (await fil(page).locator(".bubble").count()) === 29, "message retiré");
  await memePlace(outils, avant, "barre d'effacement");
});

cas("Effacement : la barre juste sous le bandeau ne bouge pas quand le message de réussite s'affiche en haut", "messages", messages(30), async ({ page }) => {
  await toutAfficherMessages(page);
  const outils = barre(page, "messages");
  await ouvrirSelection(outils);
  await fil(page).locator("input.row-check").nth(28).check();
  const bandeau = await page.locator(".topbar").evaluate((e) => e.getBoundingClientRect().bottom);
  // Un message est déjà affiché en haut : la place réservée aux messages est prise avant l'effacement.
  await page.locator(".refresh-btn").click();
  await page.locator(".zone-message").getByText("Demande envoyée. Le téléphone la prend", { exact: false }).waitFor();
  await outils.getByRole("button", { name: /^Supprimer/ }).click();
  const confirmer = outils.getByRole("button", { name: /^Effacer définitivement/ });
  await jusquA(() => confirmer.isEnabled(), "aperçu de l'effacement");
  await amener(page, outils, bandeau + 3);
  const avant = await haut(outils);
  verifier(Math.abs(avant - bandeau - 3) <= 1, `la barre d'effacement devait être juste sous le bandeau (${avant} px)`);
  await confirmer.click();
  await page.locator(".zone-message").getByText("1 élément effacé.").waitFor();
  await repos(page);
  await memePlace(outils, avant, "barre d'effacement");
});

cas("Messages : tout effacer garde la barre, son message et la page en place", "messages", messages(30), async ({ page }) => {
  const outils = barre(page, "messages");
  const ecrire = page.getByLabel("Écrire un message…");
  await amener(page, outils, 60);
  const champ = await haut(ecrire);
  const avant = await toutEffacer(outils);
  await outils.getByText("30 éléments effacés.").waitFor();
  await page.getByText("Aucun message").waitFor();
  await repos(page);
  verifier(await outils.getByText("30 éléments effacés.").isVisible(), "la barre et son message ont disparu");
  await memePlace(outils, avant, "barre d'effacement");
  verifier((await haut(ecrire)) >= champ, "le champ d'écriture est remonté sous le doigt");
});

cas("Appels : tout effacer garde la barre, son message et la page en place", "calls", null, async ({ page }) => {
  const outils = barre(page, "calls");
  await amener(page, outils, 250);
  const avant = await toutEffacer(outils);
  await outils.getByText("6 éléments effacés.").waitFor();
  await page.getByText("Aucun appel partagé").waitFor();
  await repos(page);
  verifier(await outils.getByText("6 éléments effacés.").isVisible(), "la barre et son message ont disparu");
  await memePlace(outils, avant, "barre d'effacement");
});

for (const [vue, sorte, texte, preparer] of [
  ["alerts", "alerts", "6 éléments effacés.", null],
  ["requests", "requests", "1 élément effacé.", null],
  ["filter", "web", "13 éléments effacés.", null],
  ["security", "sos", "1 élément effacé.", null],
  // Non lue : la liste s'ouvre sur ces alertes-là.
  ["security", "battery", "1 élément effacé.", (t) => { t.safety_alerts[0].acknowledged_at = null; }],
  ["wellbeing", "wellbeing", "3 éléments effacés.", signaux],
]) {
  cas(`Effacement (${sorte}) : la barre garde son message et sa place quand la liste est vidée`, vue, preparer, async ({ page }) => {
    if (sorte === "web") await toutAfficherJournal(page);
    const outils = barre(page, sorte);
    await amener(page, outils, 250);
    const avant = await toutEffacer(outils);
    await outils.getByText(texte).waitFor();
    await jusquA(async () => (await outils.locator("..").locator("input.row-check").count()) === 0, "liste vidée");
    await repos(page);
    verifier(await outils.getByText(texte).isVisible(), "la barre et son message ont disparu");
    await memePlace(outils, avant, "barre d'effacement");
  });
}

/* ======================= Localisation : partage de position ======================= */
// La carte était dans « Sécurité / SOS » jusqu'au 27/12/2026 (demande du parent).
const partage = (page) => page.locator("#location-settings-drawer");
const ouvrirPartage = async (page) => {
  const d = page.locator("#location-settings-drawer");
  await d.locator("> summary").waitFor();
  if (!(await d.evaluate((el) => el.open))) await d.locator("> summary").click();
};
const reglagePosition = (s) => s.tables.location_settings[0];

cas("Localisation : précision et conservation changent tout de suite, l'une après l'autre", "location", null, async ({ s, page }) => {
  await ouvrirPartage(page);
  const envoi = s.retenir("POST location_settings", { moment: "avant", fois: 1 });
  const precision = partage(page).getByLabel("Précision");
  const garder = partage(page).getByLabel("Conservation");
  await precision.selectOption("high");
  await envoi.attendre();
  await pause(100);
  egal(await precision.inputValue(), "high", "précision affichée pendant l'envoi");
  await enCours(precision, "« Précision »");
  await garder.selectOption("90");
  egal(await garder.inputValue(), "90", "conservation affichée");
  envoi.ouvrir();
  await jusquA(() => s.ecritures("location_settings").length === 2, "les deux écritures sont parties");
  egal(s.ecritures("location_settings").map((r) => colonnes(r.corps)), [["high_accuracy"], ["retention_days"]], "colonnes envoyées");
  await repos(page);
  egal([await precision.inputValue(), await garder.inputValue()], ["high", "90"], "réglages à l'écran");
});

cas("Localisation : fréquence de la position affichée tout de suite, sans perdre le focus", "location", null, async ({ s, page }) => {
  await ouvrirPartage(page);
  const envoi = s.retenir("POST location_settings", { moment: "avant", fois: 1 });
  const frequence = partage(page).getByLabel("Fréquence");
  await frequence.focus();
  await frequence.selectOption("30");
  await envoi.attendre();
  await pause(100);
  egal([await frequence.inputValue(), await aLeFocus(frequence)], ["30", true], "fréquence affichée, focus gardé");
  await enCours(frequence, "« Fréquence »");
  envoi.ouvrir();
  await jusquA(() => reglagePosition(s).periodic_interval_sec === 1_800, "fréquence enregistrée");
});

cas("Localisation : réglage de position refusé → retour à la valeur du serveur, message à côté", "location", null, async ({ s, page }) => {
  await ouvrirPartage(page);
  s.refuser("POST location_settings", { ...REFUS, fois: 1 });
  const mode = partage(page).getByLabel("Mode de partage");
  await mode.selectOption("off");
  await aCote(mode, page.getByText(TEXTE_REFUS), "échec de « Mode de partage »");
  egal(await mode.inputValue(), "periodic", "mode à l'écran");
  await partage(page).getByLabel("Conservation").selectOption("7");
  await jusquA(() => reglagePosition(s).retention_days === 7, "autre réglage enregistré");
  await repos(page);
  await aCote(mode, page.getByText(TEXTE_REFUS), "échec après une relecture");
});

cas("Sécurité / SOS : plus de carte « Partage de position » (elle est dans Localisation)", "security", null, async ({ page }) => {
  await page.getByRole("button", { name: "Ajouter une zone" }).waitFor();
  egal(await partage(page).count(), 0, "cartes « Partage de position » dans Sécurité / SOS");
});

cas("Localisation : « Partage de position » sous la carte, avec ses quatre réglages", "location", null, async ({ page }) => {
  await ouvrirPartage(page);
  await partage(page).getByLabel("Mode de partage").waitFor();
  const [carte, reglage] = [await page.locator(".map-frame").first().boundingBox(), await partage(page).boundingBox()];
  verifier(reglage.y > carte.y + carte.height, "le réglage du partage n'est pas sous la carte");
  for (const nom of ["Fréquence", "Conservation", "Précision"]) verifier(await partage(page).getByLabel(nom).isVisible(), `réglage « ${nom} » absent`);
});

/* ================================ Sécurité ================================= */
const zone = (page, nom) => page.locator(".zone-row", { hasText: nom });
const alertesZones = (page) => page.getByRole("checkbox", { name: /Alertes d’entrée et de sortie de zones/ });

cas("Zones : « Alertes d'entrée et de sortie » change tout de suite, échec à côté", "security", null, async ({ s, page }) => {
  const envoi = s.retenir("POST location_settings", { moment: "avant", fois: 1 });
  await alertesZones(page).click();
  await envoi.attendre();
  await pause(100);
  verifier(!(await alertesZones(page).isChecked()), "la case ne montre pas le geste pendant l'envoi");
  await enCours(alertesZones(page), "« Alertes de zones »");
  envoi.ouvrir();
  await jusquA(() => reglagePosition(s).geofence_alerts_enabled === false, "réglage enregistré");
  await repos(page);
  s.refuser("POST location_settings", { ...REFUS, fois: 1 });
  await alertesZones(page).click();
  await aCote(alertesZones(page), page.getByText(TEXTE_REFUS), "échec de « Alertes de zones »");
  verifier(!(await alertesZones(page).isChecked()), "la case est revenue à la valeur du serveur");
});

cas("Zones : « Désactiver » n'écrit que cela, le rayon changé par l'autre parent reste", "security", null, async ({ s, page }) => {
  s.tables.geofences[0].radius_m = 500;      // l'autre parent, après l'ouverture de cette page
  const bouton = zone(page, "Maison").getByRole("button", { name: "Désactiver" });
  const envoi = s.retenir((r) => r.table === "geofences" && r.methode !== "GET", { moment: "avant", fois: 1 });
  await bouton.click();
  await envoi.attendre();
  await enCours(bouton, "« Désactiver »");
  await bouton.click({ timeout: 2_000 });
  envoi.ouvrir();
  await zone(page, "Maison").getByRole("button", { name: "Activer", exact: true }).waitFor();
  await repos(page);
  egal(s.ecritures("geofences").map((r) => [r.methode, r.corps]), [["PATCH", { enabled: false }]], "écriture");
  egal([s.tables.geofences[0].enabled, s.tables.geofences[0].radius_m], [false, 500], "zone sur le serveur");
});

cas("Zones : échec de « Désactiver » et de « Supprimer » affiché dans la ligne de la zone, gardé malgré une relecture", "security", null, async ({ s, page }) => {
  s.refuser((r) => r.table === "geofences" && r.methode !== "GET", { ...REFUS, fois: 2 });
  await zone(page, "Maison").getByRole("button", { name: "Désactiver" }).click();
  await zone(page, "Maison").getByText(TEXTE_REFUS).waitFor();
  page.on("dialog", (d) => void d.accept());
  await zone(page, "École des Tilleuls").getByRole("button", { name: "Supprimer" }).click();
  await zone(page, "École des Tilleuls").getByText(TEXTE_REFUS).waitFor();
  await alertesZones(page).click();
  await jusquA(() => reglagePosition(s).geofence_alerts_enabled === false, "autre réglage enregistré");
  await repos(page);
  egal(await page.locator(".zone-row").getByText(TEXTE_REFUS).count(), 2, "échecs affichés après une relecture");
  await capture(page, "securite-echec-zones");
});

cas("Zones : le formulaire s'ouvre à son début, et se ferme sur « Ajouter une zone »", "security", null, async ({ s, page }) => {
  const ajouter = page.getByRole("button", { name: "Ajouter une zone" });
  const debut = page.getByText("touchez la carte pour placer le centre", { exact: false });
  const modifier = zone(page, "École des Tilleuls").getByRole("button", { name: "Modifier" });
  await amener(page, modifier, 60);
  await modifier.click();
  await debut.waitFor();
  verifier(await haut(debut) >= 0, "le début du formulaire est au-dessus de l'écran");
  await page.getByRole("button", { name: "Annuler" }).click();
  await ajouter.waitFor();
  egal([await aLeFocus(ajouter), await haut(ajouter) >= 0], [true, true], "« Ajouter une zone » a le focus, à l'écran, après « Annuler »");

  // Enregistrer : un seul envoi pour deux appuis, puis retour en haut de la carte.
  await modifier.click();
  await page.locator("form").getByRole("textbox").first().fill("École du Parc");
  const envoi = s.retenir((r) => r.table === "geofences" && r.methode !== "GET", { moment: "avant", fois: 1 });
  const enregistrer = page.locator("form").getByRole("button", { name: /Enregistrer|…$/ });
  await enregistrer.click();
  await envoi.attendre();
  await enCours(enregistrer, "« Enregistrer » la zone");
  await enregistrer.click();
  envoi.ouvrir();
  await zone(page, "École du Parc").waitFor();
  egal([s.ecritures("geofences").length, await aLeFocus(ajouter)], [1, true], "envois pour deux appuis, focus après « Enregistrer »");
});

/* --- Zones : adresse cherchée pendant la frappe (demande du parent du 27/12/2026) --- */
const ADRESSES = { type: "FeatureCollection", features: [
  { type: "Feature", geometry: { type: "Point", coordinates: [4.835659, 45.764043] }, properties: { label: "12 Rue des Lilas 69001 Lyon" } },
  { type: "Feature", geometry: { type: "Point", coordinates: [2.3522, 48.8566] }, properties: { label: "12 Rue des Lilas 75019 Paris" } },
  { type: "Feature", geometry: null, properties: { label: "Réponse abîmée" } },
] };
/** Le service public des adresses, simulé : note ce que la page lui envoie. */
async function serviceAdresses(page, repondre = (route) => route.fulfill({
  contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(ADRESSES) })) {
  const demandes = [];
  await page.route("https://data.geopf.fr/**", (route) => {
    const requete = route.request();
    demandes.push({ url: new URL(requete.url()), entetes: requete.headers() });
    return repondre(route);
  });
  return demandes;
}
const centre = async (page) => propre(await page.locator("form").getByText(/^Centre/).innerText());

cas("Zones : adresses proposées pendant la frappe, « Valider » place la zone", "security", null, async ({ s, page }) => {
  const demandes = await serviceAdresses(page);
  await page.getByRole("button", { name: "Ajouter une zone" }).click();
  const adresse = page.getByRole("combobox", { name: "Adresse" });
  const valider = page.getByRole("button", { name: "Valider" });
  const propositions = page.getByRole("listbox", { name: "Adresses proposées" }).getByRole("option");
  const avant = await centre(page);
  verifier(await valider.isDisabled(), "« Valider » actif sans adresse");
  await adresse.fill("12 ");
  await pause(500);
  egal(demandes.length, 0, "recherches lancées avant 4 caractères");

  await adresse.pressSequentially("rue des lilas", { delay: 15 });
  await propositions.first().waitFor();
  egal(await propositions.allInnerTexts(), ["12 Rue des Lilas 69001 Lyon", "12 Rue des Lilas 75019 Paris"], "adresses proposées (la réponse abîmée est ignorée)");
  verifier(demandes.length <= 2, `une recherche par pause dans la frappe, pas par lettre : ${demandes.length}`);
  const derniere = demandes.at(-1);
  egal([derniere.url.searchParams.get("q"), [...derniere.url.searchParams.keys()].sort()], ["12 rue des lilas", ["autocomplete", "limit", "q"]], "ce qui part au service des adresses");
  verifier(!("authorization" in derniere.entetes) && !("apikey" in derniere.entetes) && !("referer" in derniere.entetes) && !("cookie" in derniere.entetes),
    `rien d'autre que le texte tapé ne part : ${Object.keys(derniere.entetes).join(", ")}`);
  egal(await centre(page), avant, "centre de la zone avant « Valider »");
  await pause(1_200);   // la garde de saisie relit les champs chaque seconde
  verifier(!(await page.evaluate(() => sessionStorage.getItem("cp.drafts") ?? "")).includes("lilas"), "l'adresse tapée est gardée en brouillon");

  // Au clavier : flèche, Entrée choisit, Entrée valide ; le formulaire de la zone n'est pas envoyé.
  await adresse.press("ArrowDown");
  await adresse.press("ArrowDown");
  await adresse.press("Enter");
  egal([await adresse.inputValue(), await propositions.count(), await centre(page)], ["12 Rue des Lilas 75019 Paris", 0, avant], "adresse choisie au clavier, rien ne bouge encore");
  await adresse.press("Enter");
  await page.getByText("Adresse placée sur la carte.", { exact: false }).waitFor();
  egal(await centre(page), "Centre : 48.85660, 2.35220", "centre après « Valider »");
  egal(s.ecritures("geofences").length, 0, "zones écrites par la touche Entrée");

  // À la souris : une autre adresse, puis la zone est créée à cet endroit.
  await adresse.fill("12 rue des lilas lyon");
  await propositions.first().click();
  await valider.click();
  egal(await centre(page), "Centre : 45.76404, 4.83566", "centre après le second « Valider »");
  await page.locator("form").getByRole("textbox").first().fill("Chez Mamie");
  await page.locator("form").getByRole("button", { name: "Créer la zone" }).click();
  await jusquA(() => s.tables.geofences.some((g) => g.name === "Chez Mamie"), "zone créée");
  const creee = s.tables.geofences.find((g) => g.name === "Chez Mamie");
  egal([creee.center_lat, creee.center_lng], [45.764043, 4.835659], "centre enregistré");
  verifier(!JSON.stringify(creee).includes("Lilas"), "l'adresse tapée n'est pas gardée : seule la position de la zone l'est");
});

cas("Zones : recherche d'adresse en panne ou sans résultat → c'est dit, la carte sert toujours", "security", null, async ({ s, page }) => {
  let reponse = (route) => route.abort("connectionrefused");
  await serviceAdresses(page, (route) => reponse(route));
  await page.getByRole("button", { name: "Ajouter une zone" }).click();
  const adresse = page.getByRole("combobox", { name: "Adresse" });
  await adresse.fill("12 rue des lilas");
  await page.getByText("La recherche d’adresse ne répond pas.", { exact: false }).waitFor();
  verifier(await page.getByRole("button", { name: "Valider" }).isDisabled(), "« Valider » actif sans proposition");
  // Le service refuse le texte (HTTP 400) : ce n'est pas une panne, il n'y a simplement pas d'adresse.
  reponse = (route) => route.fulfill({ status: 400, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: '{"code":400}' });
  await adresse.fill("12 rue ???");
  await page.getByText("Aucune adresse trouvée.", { exact: false }).waitFor();
  reponse = (route) => route.abort("connectionrefused");
  await adresse.fill("12 rue des lilas lyon");
  await page.getByText("La recherche d’adresse ne répond pas.", { exact: false }).waitFor();
  reponse = (route) => route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: '{"type":"FeatureCollection","features":[]}' });
  await adresse.fill("zzzz qqqq");
  await page.getByText("Aucune adresse trouvée.", { exact: false }).waitFor();
  // La zone se place toujours en touchant la carte ; le texte resté dans « Adresse » s'en va, et ne retient pas la zone.
  const avant = await centre(page);
  await page.locator(".map-frame").click({ position: { x: 60, y: 60 } });
  await jusquA(async () => (await centre(page)) !== avant, "centre déplacé en touchant la carte");
  egal(await adresse.inputValue(), "", "champ « Adresse » après avoir visé la carte");
  egal(s.ecritures("geofences").length, 0, "rien n'est enregistré avant « Créer la zone »");
  await page.locator("form").getByRole("textbox").first().fill("Parc");
  await page.locator("form").getByRole("button", { name: "Créer la zone" }).click();
  await jusquA(() => s.tables.geofences.some((g) => g.name === "Parc"), "zone créée au point visé sur la carte");
});

cas("Zones : adresse choisie mais pas validée → « Créer la zone » le dit et n'enregistre rien ; une liste dépassée n'est jamais validée", "security", null, async ({ s, page }) => {
  let attente = 0;
  await serviceAdresses(page, async (route) => {
    if (attente) await pause(attente);
    return route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(ADRESSES) });
  });
  await page.getByRole("button", { name: "Ajouter une zone" }).click();
  const adresse = page.getByRole("combobox", { name: "Adresse" });
  const valider = page.getByRole("button", { name: "Valider" });
  const propositions = page.getByRole("listbox", { name: "Adresses proposées" }).getByRole("option");
  const creer = page.locator("form").getByRole("button", { name: "Créer la zone" });
  const rappel = page.getByRole("alert").filter({ hasText: "Cette adresse n’est pas encore placée sur la carte." });
  const avant = await centre(page);

  // Le parent retape et la réponse tarde : la liste encore affichée répond à l'ancien texte.
  await adresse.fill("12 rue des lilas");
  await propositions.first().waitFor();
  await page.getByRole("status").filter({ hasText: "2 adresses proposées" }).waitFor();   // dit au lecteur d'écran
  attente = 1_500;
  await adresse.pressSequentially(" marseille", { delay: 10 });
  verifier(await valider.isDisabled(), "« Valider » actif alors que la liste affichée répond à l'ancien texte");
  await adresse.press("Enter");
  await pause(300);
  egal([await centre(page), await page.getByText("Adresse placée sur la carte.", { exact: false }).count()], [avant, 0], "Entrée sur une liste dépassée");
  await jusquA(async () => !(await valider.isDisabled()), "« Valider » de nouveau actif quand la réponse au nouveau texte arrive");
  attente = 0;

  // Une adresse choisie dans la liste, sans « Valider » : la zone ne part pas à l'ancien centre sans rien dire.
  await propositions.first().click();
  await page.locator("form").getByRole("textbox").first().fill("Chez Mamie");
  await creer.click();
  await rappel.waitFor();
  egal([s.ecritures("geofences").length, await aLeFocus(adresse), await centre(page)], [0, true, avant], "zone écrite, focus et centre quand l'adresse n'est pas placée");
  // « Valider » : le rappel s'en va, la zone se crée à l'adresse.
  await valider.click();
  await page.getByText("Adresse placée sur la carte.", { exact: false }).waitFor();
  egal(await rappel.count(), 0, "rappel encore affiché après « Valider »");
  await creer.click();
  await jusquA(() => s.tables.geofences.some((g) => g.name === "Chez Mamie"), "zone créée");
  const creee = s.tables.geofences.find((g) => g.name === "Chez Mamie");
  egal([creee.center_lat, creee.center_lng], [45.764043, 4.835659], "centre enregistré");
});

cas("Zones : la carte revient sur l'adresse validée, même si le parent l'avait déplacée", "security", null, async ({ page }) => {
  await serviceAdresses(page);
  await page.getByRole("button", { name: "Ajouter une zone" }).click();
  const cadre = page.locator(".map-frame");
  const repere = cadre.locator(".leaflet-marker-pane > *, .leaflet-overlay-pane path").first();
  /** Le repère du centre est-il dans le cadre de la carte ? */
  const visible = () => page.evaluate(() => {
    const boite = document.querySelector(".map-frame").getBoundingClientRect();
    return [...document.querySelectorAll(".map-frame .leaflet-marker-pane > *, .map-frame .leaflet-overlay-pane path")].some((e) => {
      const r = e.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      return x >= boite.left && x <= boite.right && y >= boite.top && y <= boite.bottom;
    });
  });
  await repere.waitFor({ state: "attached" });
  // Le parent fait glisser la carte : elle ne se recadre plus toute seule.
  const boite = await cadre.boundingBox();
  await page.mouse.move(boite.x + boite.width / 2, boite.y + boite.height / 2);
  await page.mouse.down();
  await page.mouse.move(boite.x + boite.width / 2 + 120, boite.y + boite.height / 2 + 60, { steps: 6 });
  await page.mouse.up();
  const adresse = page.getByRole("combobox", { name: "Adresse" });
  await adresse.fill("12 rue des lilas");
  await page.getByRole("listbox", { name: "Adresses proposées" }).getByRole("option").first().click();
  await page.getByRole("button", { name: "Valider" }).click();
  await page.getByText("Adresse placée sur la carte.", { exact: false }).waitFor();
  egal(await centre(page), "Centre : 45.76404, 4.83566", "centre après « Valider »");
  await jusquA(visible, "le centre de la zone est dans la carte affichée après « Valider »");
});

cas("Zones : une réponse tardive ne ferme pas le formulaire ouvert entre-temps", "security", null, async ({ s, page }) => {
  const envoi = s.retenir((r) => r.table === "geofences" && r.methode !== "GET", { moment: "avant", fois: 1 });
  await zone(page, "Maison").getByRole("button", { name: "Modifier" }).click();
  await page.locator("form").getByRole("button", { name: "Enregistrer" }).click();
  await envoi.attendre();
  await page.getByRole("button", { name: "Annuler" }).click();
  await page.getByRole("button", { name: "Ajouter une zone" }).click();
  const nom = page.locator("form").getByRole("textbox").first();
  await nom.fill("Chez papi");
  envoi.ouvrir();
  await jusquA(() => s.recues("GET geofences").length >= 2, "relecture après la réponse tardive");
  await repos(page);
  egal(await nom.inputValue(), "Chez papi", "saisie en cours");
});

cas("Zones : zone créée mais réponse perdue → « Créer » de nouveau n'en crée pas une seconde", "security", null, async ({ s, page }) => {
  const avant = s.tables.geofences.length;
  s.refuser((r) => r.table === "geofences" && r.methode !== "GET", { coupee: true, traiterDAbord: true, fois: 1 });
  await page.getByRole("button", { name: "Ajouter une zone" }).click();
  const formulaire = page.locator("form");
  await formulaire.getByRole("textbox").first().fill("Chez papi");
  const creer = formulaire.locator('button[type="submit"]');
  await creer.click();
  await formulaire.locator(".action-error").waitFor();
  await creer.click();
  await zone(page, "Chez papi").first().waitFor();
  egal(s.tables.geofences.length - avant, 1, "zones créées");
});

cas("Zones : arrivée attendue, heure et jours enregistrés, puis retirée", "security", null, async ({ s, page }) => {
  const modifier = () => zone(page, "École des Tilleuls").getByRole("button", { name: "Modifier" }).click();
  const ligne = () => s.tables.geofences.find((g) => g.name === "École des Tilleuls");
  const case_ = page.getByLabel("Me prévenir si l’arrivée n’est pas signalée");
  const arrivee = page.getByLabel("Alerte « bien arrivé »");
  await modifier();
  await arrivee.setChecked(false);
  await case_.check();
  egal(await arrivee.isChecked(), true, "le téléphone doit signaler les arrivées");
  await page.getByLabel("Heure d’arrivée attendue").fill("08:15");
  const jours = page.getByRole("group", { name: "Jours attendus" });
  await jours.getByRole("button", { name: "Mer" }).click();
  await capture(page, "arrivee-attendue");
  await page.locator("form").getByRole("button", { name: "Enregistrer" }).click();
  await zone(page, "École des Tilleuls").getByText("arrivée attendue à 08:15 (Lun, Mar, Jeu, Ven)").waitFor();
  egal([ligne().expected_minute, ligne().expected_days], [495, 54], "heure et jours enregistrés");
  await modifier();
  await arrivee.uncheck();
  egal(await case_.count() === 1 && await case_.isChecked(), false, "sans arrivées signalées, rien n'est attendu");
  await page.locator("form").getByRole("button", { name: "Enregistrer" }).click();
  await jusquA(async () => ligne().expected_minute === null, "arrivée attendue retirée");
});

cas("Sécurité : « Marquer vue » signale l'envoi et garde son échec à côté", "security",
  (t) => { t.safety_alerts = [0, 1].map((i) => ({ ...t.safety_alerts[0], id: `sa-${i}`, acknowledged_at: null, acknowledged_by: null, created_at: il((i + 1) * 60 * MIN) })); },
  async ({ s, page }) => {
    const boutons = page.getByRole("button", { name: "Marquer vue" });
    const envoi = s.retenir("PATCH safety_alerts", { moment: "avant", fois: 1 });
    await boutons.first().click();
    await envoi.attendre();
    await enCours(boutons.first(), "« Marquer vue »");
    await boutons.first().click();
    envoi.ouvrir();
    await jusquA(async () => (await boutons.count()) === 1, "alerte marquée vue");
    egal(s.recues("PATCH safety_alerts").length, 1, "écritures pour deux appuis");
    s.refuser("PATCH safety_alerts", { ...REFUS, fois: 1 });
    await boutons.first().click();
    await aCote(boutons.first(), page.getByText(TEXTE_REFUS), "échec de « Marquer vue »");
    await nonLuesPuisToutes(page, "Non lues", "Toutes", 1, 2);
  });

/* ----------------------------------- SOS ----------------------------------- */
const sos = (id, over = {}) => ({ id, family_id: FAM, child_id: CHILD, device_id: DEV, status: "active", message: null, started_at: il(3 * MIN),
  acked_by: null, acked_at: null, ended_at: null, notified_at: il(2 * MIN), seen_at: il(MIN), seen_by: USER.id, ack_shown_at: null,
  repress_count: 0, last_repress_at: null, children: { display_name: "Léa" }, ...over });
const unSos = (t) => { t.sos_events = [sos("sos-a"), ...t.sos_events]; t.child_phones = [{ child_id: CHILD, family_id: FAM, phone: "+33639980011" }]; };
const deuxSos = (t) => { unSos(t); t.sos_events.splice(1, 0, sos("sos-b", { started_at: il(9 * MIN) })); };
const bandeau = (page, n = 0) => page.locator(".sos-banner").nth(n);
const aide = (b) => b.getByRole("button", { name: "Aide en route", exact: true });
const cloturer = (b) => b.getByRole("button", { name: "Clôturer", exact: true });
const titreSos = (b) => b.locator("strong").first().innerText();
const etatSos = (s, id) => s.tables.sos_events.find((x) => x.id === id);
/** Relecture des SOS par la page (pas celle du bandeau d'alerte commun, en haut). */
const relectureSos = (r) => r.nom === "GET sos_events" && r.params.has("child_id");

cas("SOS sans réponse du serveur : le reste du bandeau sert toujours, puis « pas confirmé » au plus tard après 10 s", "security", deuxSos, async ({ s, page }) => {
  const [a, b] = [bandeau(page, 0), bandeau(page, 1)];
  const envoi = s.retenir((r) => r.nom === "PATCH sos_events" && r.params.get("id") === "eq.sos-a", { moment: "avant" });
  const debut = Date.now();
  await aide(a).click();
  await envoi.attendre();
  await enCours(aide(a), "« Aide en route »");
  await a.getByText("Envoi…").waitFor();
  egal(await titreSos(a), "SOS — Actif", "titre pendant l'envoi");
  await aide(a).click();                              // second appui : ignoré
  egal(await cloturer(a).getAttribute("aria-busy"), null, "« Clôturer » n'est pas en cours");
  verifier(await a.getByTestId("call-child").isVisible(), "« Appeler Léa » disponible");
  egal(await aide(b).getAttribute("aria-busy"), null, "l'autre SOS n'est pas en cours");
  await aide(b).click();
  await jusquA(() => etatSos(s, "sos-b").status === "acked", "l'autre SOS reçoit « Aide en route »");
  await capture(page, "sos-envoi-en-cours", a.getByText("Envoi…"));
  const alerte = a.getByText(/pas confirmé/);
  await alerte.waitFor({ timeout: 15_000 });
  const attente = Date.now() - debut;
  // 10 s, plus une marge pour une machine de CI chargée.
  verifier(attente >= 8_000 && attente <= 13_000, `message après ${attente} ms`);
  egal(await aide(a).getAttribute("aria-busy"), null, "le bouton est de nouveau utilisable");
  egal(s.recues("PATCH sos_events").filter((r) => r.params.get("id") === "eq.sos-a").length, 1, "envois pour deux appuis");
  egal(await titreSos(a), "SOS — Actif", "titre sans réponse");
  await capture(page, "sos-envoi-pas-confirme", alerte);
  // La réponse arrive enfin : l'état vient d'une relecture, le message s'en va.
  envoi.ouvrir();
  await jusquA(async () => (await titreSos(a)) === "SOS — Aide en route", "état relu après la réponse tardive");
  await alerte.waitFor({ state: "detached" });
});

cas("SOS enregistré mais réponse perdue : relu dès les 10 s, la page dit alors la vérité", "security", unSos, async ({ s, page }) => {
  await bandeau(page).waitFor();
  s.retenir("PATCH sos_events");   // l'écriture est faite, sa réponse n'arrive jamais
  const debut = Date.now();
  await aide(bandeau(page)).click();
  await jusquA(() => etatSos(s, "sos-a").status === "acked", "écriture faite");
  await jusquA(async () => (await titreSos(bandeau(page))) === "SOS — Aide en route", "état relu", 25_000);
  const attente = Date.now() - debut;
  // Sans cette relecture, il faudrait attendre la suivante (toutes les 15 s pendant un SOS).
  verifier(attente <= 13_000, `état relu après ${attente} ms`);
  egal(await page.getByText(/pas confirmé/).count(), 0, "message « pas confirmé » une fois l'état relu");
});

cas("SOS : écriture refusée → l'erreur reste dans le bandeau de ce SOS, pas dans l'autre", "security", deuxSos, async ({ s, page }) => {
  const [a, b] = [bandeau(page, 0), bandeau(page, 1)];
  s.refuser((r) => r.nom === "PATCH sos_events" && r.params.get("id") === "eq.sos-a", { ...REFUS, fois: 1 });
  await aide(a).click();
  await a.getByText(TEXTE_REFUS).waitFor();
  verifier(s.recues("GET sos_events").filter(relectureSos).length >= 2, "le SOS n'a pas été relu avant d'afficher l'erreur");
  egal(await b.getByText(TEXTE_REFUS).count(), 0, "erreur dans l'autre bandeau");
  egal(await page.getByText(TEXTE_REFUS).count(), 1, "erreurs dans la page");
  await cloturer(b).click();
  await jusquA(async () => (await page.locator(".sos-banner").count()) === 1, "l'autre SOS est clos");
  await repos(page);
  verifier(await bandeau(page).getByText(TEXTE_REFUS).isVisible(), "l'erreur a disparu après une relecture");
  await aide(bandeau(page)).click();
  await jusquA(async () => (await titreSos(bandeau(page))) === "SOS — Aide en route", "nouvel essai accepté");
  egal(await page.getByText(TEXTE_REFUS).count(), 0, "erreurs après un nouvel essai réussi");
});

cas("SOS : « Reçu par le serveur » quand la page n'a pas pu se relire, jamais après un refus", "security", unSos, async ({ s, page }) => {
  const recu = bandeau(page).getByText(/Reçu par le serveur, mais cette page/);
  await bandeau(page).waitFor();
  s.refuser("PATCH sos_events", { ...REFUS, fois: 1 });
  const panne = s.refuser(relectureSos, REFUS);
  await aide(bandeau(page)).click();
  await bandeau(page).getByText(TEXTE_REFUS).waitFor();
  await repos(page);
  const envoi = s.retenir("PATCH sos_events", { moment: "avant", fois: 1 });
  await aide(bandeau(page)).click();
  await envoi.attendre();
  egal(await recu.count(), 0, "« Reçu par le serveur » alors que l'essai précédent a été refusé");
  envoi.ouvrir();
  await recu.waitFor();   // cette fois l'écriture est faite, seule la relecture échoue
  egal([etatSos(s, "sos-a").status, await titreSos(bandeau(page))], ["acked", "SOS — Actif"], "serveur, page");
  panne.retirer();
  await aide(bandeau(page)).click();
  await jusquA(async () => (await titreSos(bandeau(page))) === "SOS — Aide en route", "état relu");
  egal(await recu.count(), 0, "message après la relecture réussie");
});

cas("SOS déjà clos par l'autre parent : « Clôturer » n'est pas une erreur, le bandeau s'en va", "security", unSos, async ({ s, page }) => {
  await bandeau(page).waitFor();
  Object.assign(etatSos(s, "sos-a"), { status: "resolved", ended_at: il(0) });
  await cloturer(bandeau(page)).click();
  await jusquA(async () => (await page.locator(".sos-banner").count()) === 0, "bandeau retiré");
  await repos(page);
  egal(await page.locator(".msg.error, [role=alert] .msg").count(), 0, "messages d'erreur");
});

cas("SOS déjà pris en charge par l'autre parent : « Aide en route » garde son nom et son heure", "security", unSos, async ({ s, page }) => {
  await bandeau(page).waitFor();
  const heure = il(30_000);
  Object.assign(etatSos(s, "sos-a"), { status: "acked", acked_by: AUTRE_PARENT, acked_at: heure });
  await aide(bandeau(page)).click();
  await jusquA(async () => (await titreSos(bandeau(page))) === "SOS — Aide en route", "état relu");
  await repos(page);
  egal([etatSos(s, "sos-a").acked_by, etatSos(s, "sos-a").acked_at], [AUTRE_PARENT, heure], "prise en charge de l'autre parent");
  egal(await page.getByText(TEXTE_REFUS).count(), 0, "messages d'erreur");
});

cas("SOS : « Aide en route » part même si le serveur des comptes ne répond pas", "security", unSos, async ({ s, page }) => {
  await bandeau(page).waitFor();
  s.retenir((r) => r.methode === "AUTH", { moment: "avant" });
  await aide(bandeau(page)).click();
  await jusquA(() => etatSos(s, "sos-a").status === "acked", "« Aide en route » enregistrée", 3_000);
  egal(etatSos(s, "sos-a").acked_by, USER.id, "auteur de la prise en charge");
});

cas("SOS effacé par l'autre parent, page ouverte : sa ligne s'en va, la page continue", "security",
  (t) => { t.sos_events = [sos("sos-a"), sos("sos-b", { status: "resolved", started_at: il(9 * MIN), ended_at: il(8 * MIN) })]; },
  async ({ s, page }) => {
    const lignes = page.locator("#sos-history tbody tr");
    await jusquA(async () => (await lignes.count()) === 2, "deux SOS dans l'historique");
    await jusquA(() => s.abonnes("sos_events") > 0, "temps réel branché");
    s.tables.sos_events = s.tables.sos_events.filter((x) => x.id !== "sos-b");
    s.diffuser("DELETE", "sos_events", {}, { id: "sos-b", child_id: CHILD });
    await jusquA(async () => (await lignes.count()) === 1, "ligne effacée");
    verifier(await aide(bandeau(page)).isVisible(), "le SOS en cours n'est plus affiché");
  }, { avant: (s) => { s.tempsReel = true; } });

cas("SOS effacé par l'autre parent pendant une relecture : il ne revient pas", "security", unSos, async ({ s, page }) => {
  await bandeau(page).waitFor();
  await jusquA(() => s.abonnes("sos_events") > 0, "temps réel branché");
  const relecture = s.retenir(relectureSos, { moment: "avant", fois: 1 });
  await alertesZones(page).click();   // enregistré : toute la page est relue
  await relecture.attendre();
  await aide(bandeau(page)).click();
  await jusquA(async () => (await titreSos(bandeau(page))) === "SOS — Aide en route", "état relu");
  s.tables.sos_events = s.tables.sos_events.filter((x) => x.id !== "sos-a");
  s.diffuser("DELETE", "sos_events", {}, { id: "sos-a", child_id: CHILD });
  await bandeau(page).waitFor({ state: "detached" });
  relecture.ouvrir();
  await repos(page);
  egal(await bandeau(page).count(), 0, "bandeaux après la relecture");
}, { avant: (s) => { s.tempsReel = true; } });

cas("SOS : « Aide en route » ne s'affiche qu'une fois relu du serveur", "security", unSos, async ({ s, page }) => {
  await bandeau(page).waitFor();
  const relecture = s.retenir(relectureSos);
  await aide(bandeau(page)).click();
  await jusquA(() => etatSos(s, "sos-a").status === "acked", "écriture faite");
  await relecture.attendre();
  await jusquA(async () => (await aide(bandeau(page)).getAttribute("aria-busy")) === null, "l'état « en cours » s'arrête à la réponse, pas après la relecture", 2_000);
  egal(await titreSos(bandeau(page)), "SOS — Actif", "titre avant la relecture");
  relecture.ouvrir();
  await jusquA(async () => (await titreSos(bandeau(page))) === "SOS — Aide en route", "titre après la relecture");
  verifier(!(await bandeau(page).getByText("Envoi…").isVisible()), "« Envoi… » est resté affiché");
});

cas("SOS : une relecture partie avant « Aide en route » et arrivée après ne réaffiche pas « Actif »", "security", unSos, async ({ s, page }) => {
  await bandeau(page).waitFor();
  const ancienne = s.retenir(relectureSos, { fois: 1 });   // lue maintenant (« actif »), reçue plus tard
  await alertesZones(page).click();   // enregistré : toute la page est relue
  await ancienne.attendre();
  await aide(bandeau(page)).click();
  await jusquA(async () => (await titreSos(bandeau(page))) === "SOS — Aide en route", "état relu");
  ancienne.ouvrir();
  await repos(page);
  egal(await titreSos(bandeau(page)), "SOS — Aide en route", "titre après la relecture périmée");
});

/* ------------------------- Fréquence des relevés (Famille) ----------------- */
cas("Fréquence des relevés : affichée tout de suite, focus gardé, retour à l'ancienne valeur en cas d'échec", "family", null, async ({ s, page }) => {
  const tabChildren = page.getByTestId("family-tab-children");
  if (await tabChildren.isVisible().catch(() => false)) await tabChildren.click();
  const drawer = page.getByTestId("child-settings-drawer").first();
  await drawer.waitFor();
  if (!(await drawer.evaluate((d) => d.open))) await drawer.locator("summary").first().click();
  const frequence = page.getByLabel(/Fréquence|relevé/i).and(page.locator("select")).first();
  await frequence.waitFor();
  const envoi = s.retenir("RPC set_report_interval", { moment: "avant", fois: 1 });
  await frequence.focus();
  await frequence.selectOption("30");
  await envoi.attendre();
  await pause(100);
  egal([await frequence.inputValue(), await aLeFocus(frequence)], ["30", true], "fréquence affichée, focus gardé");
  await enCours(frequence, "« Fréquence des relevés »");
  envoi.ouvrir();
  await jusquA(() => s.tables.report_settings[0].interval_min === 30, "fréquence enregistrée");
  await repos(page);
  s.refuser("RPC set_report_interval", { ...REFUS, fois: 1 });
  await frequence.selectOption("60");
  await aCote(frequence, page.getByText(TEXTE_REFUS), "échec de la fréquence");
  egal(await frequence.inputValue(), "30", "fréquence revenue à la valeur du serveur");
});

/* ================================= Alertes ================================= */
cas("Alertes : « Marquer comme lue » signale l'envoi, garde son échec à côté malgré une relecture", "alerts", null, async ({ s, page }) => {
  const boutons = page.getByRole("button", { name: "Marquer comme lue" });
  await boutons.nth(1).waitFor();
  const envoi = s.retenir("RPC alerts_mark_read", { moment: "avant", fois: 1 });
  await boutons.first().click();
  await envoi.attendre();
  await enCours(boutons.first(), "« Marquer comme lue »");
  await boutons.first().click();
  const relecture = s.retenir("GET parent_alerts", { fois: 1 });
  envoi.ouvrir();
  await jusquA(async () => (await boutons.count()) === 1, "alerte montrée lue sans attendre la relecture");
  relecture.ouvrir();
  await repos(page);
  egal(await boutons.count(), 1, "alertes non lues après la relecture");
  egal(s.recues("RPC alerts_mark_read").length, 1, "envois pour deux appuis");
  s.refuser("RPC alerts_mark_read", { ...REFUS, fois: 1 });
  await boutons.first().click();
  const message = page.getByText(TEXTE_REFUS);
  await aCote(boutons.first(), message, "échec de « Marquer comme lue »");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));   // relecture au premier plan
  await repos(page);
  await aCote(boutons.first(), message, "échec après une relecture");
});

cas("Alertes : « Tout marquer comme lu » signale l'envoi et garde son échec à côté malgré une relecture", "alerts", null, async ({ s, page }) => {
  const ouvrirEtCliquer = async () => {
    await page.getByTestId("alerts-more-menu").locator("> summary").click();
    await page.getByRole("menuitem", { name: "Tout marquer comme lu" }).click();
  };
  const ancre = page.getByTestId("alerts-more-menu");
  s.refuser("RPC alerts_mark_all_read", { ...REFUS, fois: 1 });
  await ouvrirEtCliquer();
  const message = page.getByText(TEXTE_REFUS);
  await aCote(ancre, message, "échec de « Tout marquer comme lu »");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await repos(page);
  await aCote(ancre, message, "échec après une relecture");
  const envoi = s.retenir("RPC alerts_mark_all_read", { moment: "avant", fois: 1 });
  await ouvrirEtCliquer();
  await envoi.attendre();
  s.refuser("GET parent_alerts", REFUS);
  envoi.ouvrir();
  await jusquA(async () => (await page.getByRole("button", { name: "Marquer comme lue" }).count()) === 0, "alertes montrées lues même si la relecture échoue");
});

/* ============ « À table ! » : une pause pour toute la famille ================= */
const carteFamille = (page) => page.locator(".family-pause-in-rules");
cas("À table : pause pour tous, réponse des appareils, puis fin de la pause", "rules", null, async ({ s, page }) => {
  await page.getByTestId("regles-instant").locator("> summary").click();
  const carte = carteFamille(page);
  const lancer = carte.getByRole("button", { name: "Mettre tout le monde en pause" });
  await carte.getByLabel("Durée").selectOption("45");
  await lancer.click();
  await carte.getByText("en attente de l’appareil…").first().waitFor();
  const envoi = s.recues("RPC family_pause");
  egal(envoi.length, 1, "un seul envoi pour toute la famille");
  egal([envoi[0].corps.p_minutes, envoi[0].corps.p_message], [45, "À table !"], "durée et message");
  await enCours(lancer, "bouton en attente des appareils");
  const repondre = (code) => { for (const c of s.tables.commands) if (c.status === "pending") Object.assign(c, { status: "acked", acked_at: new Date().toISOString(), result_code: c.type === "message" ? "shown" : code }); };
  repondre("paused");
  const fin = carte.getByRole("button", { name: "Fin de la pause pour tous" });
  await fin.waitFor();
  await carte.getByText(/en pause jusqu’à/).first().waitFor();
  await capture(page, "a-table-en-pause");
  await fin.click();
  await carte.getByText("en attente de l’appareil…").first().waitFor();
  repondre("resumed");
  await lancer.waitFor();
  await carte.getByText("pas en pause").first().waitFor();
});
cas("À table : refus du serveur affiché à côté du bouton, rien n'est en pause", "rules", null, async ({ s, page }) => {
  await page.getByTestId("regles-instant").locator("> summary").click();
  const carte = carteFamille(page);
  s.refuser("RPC family_pause", { ...REFUS, fois: 1 });
  await carte.getByRole("button", { name: "Mettre tout le monde en pause" }).click();
  await carte.getByText(TEXTE_REFUS).waitFor();
  egal(await carte.getByText(/en pause jusqu’à/).count(), 0, "aucun appareil annoncé en pause");
});

/* ============ Mode vacances : dates scolaires et coucher gardé ================ */
cas("Vacances : la zone choisie propose les prochaines vacances, un appui remplit les deux dates", "rules", null, async ({ s, page }) => {
  await page.getByTestId("regles-guards").locator("> summary").click();
  await page.getByLabel("Zone scolaire").selectOption("C");
  const premiere = page.getByRole("button", { name: /^(Toussaint|Noël|Hiver|Printemps|Été) : / }).first();
  await premiere.click();
  await jusquA(async () => (await premiere.getAttribute("aria-pressed")) === "true", "vacances choisies");
  const p = s.tables.access_policies[0];
  egal(p.vacation_from < p.vacation_until, true, "début et fin enregistrés");
  const coucher = page.getByLabel("Garder l’heure du coucher pendant les vacances");
  egal(await coucher.isChecked(), true, "coucher gardé par défaut");
  await coucher.click();
  await jusquA(async () => s.tables.access_policies[0].vacation_keep_bedtime === false, "choix du parent enregistré");
  await capture(page, "vacances-scolaires");
});

/* ============ Bilan de la semaine en trois phrases ============================ */
cas("Bilan : trois phrases, et rien si la lecture échoue", "overview", null, async ({ s, page }) => {
  const carte = page.locator("section", { has: page.getByRole("heading", { name: "La semaine dernière de Léa" }) });
  await carte.getByText("Léa a passé en moyenne 1 h 40 par jour sur ses écrans : 20 min de moins que la semaine d’avant.").waitFor();
  await carte.getByText("Application la plus utilisée : Jeu Exemple, 4 h 50 en tout.").waitFor();
  await carte.getByText("Jour le plus long : samedi (2 h 50). Le plus court : mercredi (40 min).").waitFor();
  await capture(page, "bilan-semaine");
  s.refuser("RPC week_summary", REFUS);
  await page.reload();
  await page.getByRole("heading", { name: "7 derniers jours" }).waitFor();
  await repos(page);
  egal(await carte.count(), 0, "aucun bilan inventé");
});

/* ============ Sauvegarde des réglages dans un fichier ========================= */
const carteFichier = (page) => page.getByTestId("regles-file");
cas("Sauvegarde : enregistrer, remettre après accord, puis revenir aux réglages d'avant", "rules", (tables) => {
  tables.app_rules[0].parent_note = "Après le repas";
  tables.access_policies[0].finish_praise = false;
}, async ({ s, page }) => {
  const carte = carteFichier(page);
  await carte.locator("> summary").click();
  const limite = () => s.tables.access_policies[0].daily_limit_minutes;
  const avant = limite();
  const [fichier] = await Promise.all([page.waitForEvent("download"), carte.getByRole("button", { name: "Enregistrer dans un fichier" }).click()]);
  egal(/^reglages-lea-\d{4}-\d\d-\d\d\.json$/.test(fichier.suggestedFilename()), true, `nom du fichier : ${fichier.suggestedFilename()}`);
  await carte.getByText("Fichier enregistré dans vos téléchargements").waitFor();
  const contenu = JSON.parse(readFileSync(await fichier.path(), "utf8"));
  egal([contenu.format, contenu.child, contenu.settings.version], ["controle-parental/reglages", "Léa", 1], "contenu du fichier");
  const note = () => s.tables.app_rules.find((r) => r.target_value === "game")?.parent_note;
  const jeu = contenu.settings.apps.find((r) => r.target_value === "game");
  egal(jeu.parent_note, "Après le repas", "note enregistrée avec sa règle");
  const bravo = () => s.tables.access_policies[0].finish_praise;
  egal(contenu.settings.rules.finish_praise, false, "choix de la félicitation enregistré");
  contenu.settings.rules.finish_praise = true;
  jeu.parent_note = "Jusqu’à dimanche";
  contenu.settings.rules.daily_limit_minutes = 47;
  const choisir = () => carte.locator('input[type="file"]').setInputFiles({ name: "reglages.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(contenu)) });
  await choisir();
  await carte.getByText(/Remettre pour Léa les réglages de Léa/).waitFor();
  await carte.getByText(/Les règles absentes du fichier disparaissent avec leurs notes/).waitFor();
  await capture(page, "sauvegarde-question");
  await carte.getByRole("button", { name: "Annuler" }).click();
  egal([limite(), s.recues("RPC settings_restore").length], [avant, 0], "rien n'est remis sans accord");
  await choisir();
  await carte.getByRole("button", { name: "Remettre ces réglages" }).click();
  await carte.getByText(/^Réglages remis/).waitFor();
  egal(limite(), 47, "limite du fichier remise");
  egal(note(), "Jusqu’à dimanche", "note du fichier remise");
  egal(bravo(), true, "félicitation du fichier remise");
  const temps = page.getByTestId("regles-time");
  await temps.locator("> summary").click();
  const case_ = temps.getByLabel("Féliciter l’enfant qui s’arrête avant la fin de son temps");
  await jusquA(() => case_.isChecked(), "case relue après la remise");
  await carte.locator("> summary").click();
  await carte.getByRole("button", { name: "Revenir aux réglages d’avant" }).click();
  await carte.getByText("Les réglages d’avant sont de retour.").waitFor();
  egal(limite(), avant, "limite d'avant revenue");
  egal(note(), "Après le repas", "note d’avant revenue");
  egal(bravo(), false, "choix d’avant revenu");
  for (const r of contenu.settings.apps) delete r.parent_note;
  await choisir();
  await carte.getByRole("button", { name: "Remettre ces réglages" }).click();
  await carte.getByText(/^Réglages remis/).waitFor();
  egal(note(), "Après le repas", "un ancien fichier conserve la note de la règle");
});
cas("Sauvegarde : fichier étranger ou refusé par le serveur, rien ne change", "rules", null, async ({ s, page }) => {
  const carte = carteFichier(page);
  await carte.locator("> summary").click();
  const choisir = (texte) => carte.locator('input[type="file"]').setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from(texte) });
  for (const texte of ["pas du JSON", "{}", '{"format":"autre","settings":{}}']) {
    await choisir(texte);
    await carte.getByText("Ce n’est pas un fichier de réglages").waitFor();
  }
  s.refuser("RPC settings_restore", { statut: 400, code: "22023", message: "settings_file_invalid", fois: 1 });
  await choisir(JSON.stringify({ format: "controle-parental/reglages", child: "Hugo", settings: { version: 1 } }));
  await carte.getByRole("button", { name: "Remettre ces réglages" }).click();
  await carte.getByText("Ce fichier est abîmé ou incomplet : aucun réglage n’a été changé.").waitFor();
  egal(await carte.getByRole("button", { name: "Revenir aux réglages d’avant" }).count(), 0, "rien à annuler");
});

/* ============ Petits écrans, texte agrandi, écriture de droite à gauche ====== */
/**
 * Éléments de la page qui dépassent de l'écran (hors zones qui défilent elles-mêmes).
 * L'icône des tuiles (Ui.tsx, LOT 33) dépasse à 195 px : signalée, pas comptée ici.
 */
const debordements = (page) => page.evaluate(() => {
  const large = document.documentElement.clientWidth;
  const dehors = [];
  for (const el of document.querySelectorAll("main .card, main .card *, main .banner")) {
    if (el.closest(".tbl-wrap, .map-frame, .visually-hidden, svg")) continue;
    if (el.parentElement?.closest(".period-picker-scroll")) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right > large + 1 || r.left < -1) dehors.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} (${Math.round(r.left)} → ${Math.round(r.right)}) « ${(el.textContent ?? "").trim().slice(0, 40)} »`);
  }
  const tuile = (d) => d.startsWith("span.tile-ic ");
  return { tuiles: dehors.filter(tuile), pages: dehors.filter((d) => !tuile(d)).slice(0, 3) };
});
const TAILLES = [
  ["320 px", { taille: { width: 320, height: 640 } }],
  ["texte à 200 %, téléphone", { taille: { width: 195, height: 422 } }],
  ["texte à 200 %, ordinateur", { taille: { width: 640, height: 400 } }],
  ["de droite à gauche", { rtl: true }],
];
/** Met chaque page dans son état le plus chargé : un échec affiché à côté d'un contrôle. */
const PAGES = [
  ["wellbeing", signaux, async (s, page) => { s.refuser("POST safety_settings", REFUS); await analyse(page).click(); }],
  ["filter", null, async (s, page) => { s.refuser("POST filter_policy", REFUS); await consigner(page).click(); }],
  ["requests", null, async (s, page) => { s.refuser("RPC request_answer", REFUS); await ligneDemande(page, TEMPS).getByRole("button", { name: "Refuser" }).click(); }],
  ["messages", messages(10), async (s, page) => { s.refuser("POST messages", REFUS); await page.getByLabel("Écrire un message…").fill("Bonjour"); await page.getByRole("button", { name: "Envoyer" }).click(); }],
  ["security", unSos, async (s, page) => {
    await zone(page, "École des Tilleuls").getByRole("button", { name: "Modifier" }).click();
    await page.getByLabel("Me prévenir si l’arrivée n’est pas signalée").check();
    s.refuser("PATCH sos_events", REFUS); await aide(bandeau(page)).click(); }],
  ["alerts", null, async (s, page) => { s.refuser("RPC alerts_mark_read", REFUS); await page.getByRole("button", { name: "Marquer comme lue" }).first().click(); }],
  ["overview", null, null],
  ["rules", null, async (s, page) => {
    await page.getByTestId("regles-guards").locator("> summary").click();
    await page.getByLabel("Zone scolaire").selectOption("B"); s.refuser("POST access_policies", REFUS); await page.getByLabel("Garder l’heure du coucher pendant les vacances").click(); }],
  ["location", null, null],
  ["calls", null, null],
  ["apps", null, null],
];
for (const [taille, options] of TAILLES) {
  for (const [vue, preparer, agir] of PAGES) {
    cas(`Affichage ${taille} : rien ne dépasse de l'écran (${vue})`, vue, preparer, async ({ s, page }) => {
      await page.locator("main .card").first().waitFor();
      if (agir) { await agir(s, page); await page.getByText(TEXTE_REFUS).first().waitFor(); }
      await repos(page);
      const { tuiles, pages } = await debordements(page);
      if (tuiles.length) console.log(`! à corriger par le LOT 33 : icône de tuile hors de l'écran (${vue}, ${taille})`);
      egal(pages, [], "éléments qui dépassent");
      await capture(page, `affichage-${vue}-${TAILLES.findIndex(([n]) => n === taille) + 1}`);
    }, options);
  }
}

const enMemeTemps = Math.max(1, Math.min(4, availableParallelism()));
const total = lesCas.length;
await Promise.all(Array.from({ length: enMemeTemps }, async () => {
  for (let c = lesCas.shift(); c; c = lesCas.shift()) await jouer(c);
}));
await app.arreter();
if (!total || echecs.length) {
  console.log(total ? `\n✗ défauts des pages : ${echecs.length} cas en échec sur ${total}` : `\n✗ aucun cas ne contient « ${demande} »`);
  process.exit(1);
}
console.log(`\n✓ défauts des pages : ${total} cas réussis`);
