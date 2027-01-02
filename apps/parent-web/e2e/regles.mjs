#!/usr/bin/env node
/* =============================================================================
   LOT 29 — Parcours de la page « Règles d'accès ».
                                              npm run e2e:tous -- regles
   Famille fictive DURAND, enfant Léa. Écran de téléphone, ancrage du défilement
   coupé : Chromium masque sinon le défaut que voit un parent sur iPhone.
     1. Réglages : enregistrer ne fait plus remonter l'écran, ne retire ni le champ
        ni le focus, n'écrit que ce qui a changé, et montre ce que le serveur a.
     2. Un échec s'affiche dans la carte touchée, sans avoir à défiler.
     3. « Pause & verrouillage » : l'état de chaque commande sous son bouton, les
        deux bascules, le téléphone visé, le message (taille et son), « Annuler ».
     4. Horloges fausses, serveur sans public.server_now().
     5. Affichage : 320 px, texte à 200 %, écriture de droite à gauche.
     6. Demandes du parent du 27/12/2026 : parties repliables, une seule limite de temps à la
        fois (deux boutons « Enregistrer »), durée de pause libre, « Nouvelles apps » coché
        d'office, plus rien de grisé pendant un enregistrement, historique des commandes en bas.
   Réseau : un serveur simulé qui garde les écritures (e2e/lib/serveur-regles.mjs).
   ============================================================================= */
import { capturerPage } from "./lib/capture-page.mjs";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { TABLES, USER } from "./fixtures.mjs";
import { ServeurRegles } from "./lib/serveur-regles.mjs";
import { deplierLesRegles } from "./lib/regles-ouvertes.mjs";
import { fuseauDeMidi } from "./lib/fuseau.mjs";

/** Un seul fuseau pour tout le parcours. */
const FUSEAU = fuseauDeMidi();

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE_URL = "https://demo-cocon.supabase.co";
const STORAGE_KEY = "sb-demo-cocon-auth-token";
const LEA = TABLES.children[0].id;
const TEL = TABLES.devices[0].id;
const MIN = 60_000;
const H = 60 * MIN;
const JOURS = { Lun: 1, Mar: 2, Mer: 3, Jeu: 4, Ven: 5, Sam: 6, Dim: 0 };

const outDir = mkdtempSync(join(tmpdir(), "cocon-regles-"));
const captures = process.env.E2E_CAPTURES ?? null;
if (captures) mkdirSync(captures, { recursive: true });
process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
console.log("→ build (dossier temporaire)…");
await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: "warn", build: { outDir }, preview: { port: 4191, strictPort: false, open: false } });
const base = server.resolvedUrls.local[0];
const executablePath = process.env.PW_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const browser = await chromium.launch({ executablePath, args: ["--lang=fr-FR"] });

// Plusieurs essais avancent de front, chacun avec sa page et son serveur : les lignes de
// chacun sont gardées, puis écrites d'un bloc.
const journal = new AsyncLocalStorage();
let reussis = 0;
const ok = (texte) => { reussis++; journal.getStore().push(`  ✓ ${texte}`); };

function session() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aud: "authenticated", exp, email: USER.email, aal: "aal1", amr: [{ method: "password", timestamp: exp - 60 }] })}.c2lnbmF0dXJl`;
  return { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "refresh-factice", user: USER };
}

/** Attend un état du serveur simulé. */
async function jusqua(condition, quoi) {
  for (const debut = Date.now(); !condition();) {
    assert.ok(Date.now() - debut < 10_000, `jamais arrivé : ${quoi}`);
    await new Promise((fin) => setTimeout(fin, 15));
  }
}

/** Le temps passe d'un coup, pour le serveur comme pour la page : aucune attente réelle. */
async function avancer(page, serveur, ms, enVie = null) {
  serveur.decalageMs += ms;
  // `enVie` : ce téléphone donne signe de vie jusqu'au bout, sans relever ses commandes. Sans
  // cela, il devient « silencieux » au bout de 30 minutes, dès que la page relit les appareils.
  if (enVie) serveur.contact(enVie);
  await page.clock.fastForward(ms);
}

/** Page chargée ou rechargée : ancrage du défilement coupé ; à partir d'ici, plus aucun squelette. */
async function pageChargee(page, serveur, chargee = true) {
  await page.addStyleTag({ content: "* { overflow-anchor: none !important; }" });
  await page.getByTestId("regles-instant").waitFor();
  if (chargee) await serveur.calme(page);
  await page.evaluate(() => {
    window.squelettes = 0;
    new MutationObserver((changements) => {
      for (const c of changements) for (const n of c.addedNodes) {
        if (n instanceof Element && (n.matches(".skeleton") || n.querySelector(".skeleton"))) window.squelettes += 1;
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
}
/** Ouvre une partie de la page « Règles d'accès » (accordéon Lot A2 : une seule ouverte à la fois). */
async function ouvrir(page, id) {
  const det = page.getByTestId(`regles-${id}`);
  if ((await det.getAttribute("open")) === null) {
    await det.locator("> summary").click();
    // Laisse garderEnPlace terminer ses 2 images (horloge simulée par page.clock).
    await page.clock.runFor(60);
  }
  return det;
}
/** Le téléphone ferme la page sans prévenir, puis le parent revient : même onglet, page neuve. */
async function fermerPuisRevenir(page, serveur) {
  await page.reload();
  await pageChargee(page, serveur);
}

/**
 * Choisit une date comme le font certaines versions de Chromium (141) : le champ, fait de
 * plusieurs cases, annonce une deuxième entrée entre sa nouvelle valeur et l'événement « input ».
 */
async function choisirDate(champ, date) {
  await champ.focus();
  await champ.evaluate((el, valeur) => {
    el.value = valeur;
    el.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }));
    el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, date);
}

/**
 * Ouvre « Règles d'accès », donne la page à `essai`, puis vérifie qu'aucun squelette n'est
 * revenu et qu'aucune erreur n'a eu lieu. `chargee: false` : sans attendre toutes les lectures.
 */
async function avecPage(serveur, essai, { largeur = 390, hauteur = 844, echelle = 1, chargee = true, repliee = false } = {}) {
  const context = await browser.newContext({
    locale: "fr-FR", timezoneId: FUSEAU, reducedMotion: "reduce",
    viewport: { width: largeur, height: hauteur }, deviceScaleFactor: echelle,
  });
  await serveur.brancher(context, { base, supabase: SUPABASE_URL, session });
  await context.addInitScript(([cle, jeton]) => {
    localStorage.setItem(cle, jeton);
    localStorage.setItem("cp.view", "rules");
  }, [STORAGE_KEY, JSON.stringify(session())]);
  // Les parties de la page s'ouvrent repliées : les essais des réglages les déplient toutes d'abord.
  if (!repliee) await deplierLesRegles(context);
  await context.clock.install();
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const erreurs = [];
  page.on("pageerror", (e) => erreurs.push(String(e)));
  await page.goto(base);
  await pageChargee(page, serveur, chargee);
  await essai(page);
  assert.equal(await page.evaluate(() => window.squelettes), 0, "un squelette est réapparu");
  assert.deepEqual(erreurs, [], "erreur dans la page");
  await context.close();
}

const carte = (page, titre) => page.locator(".card", { has: page.getByRole("heading", { name: titre, exact: true, level: 2 }) });
const temps = (page) => page.getByTestId("regles-time");
const instant = (page) => page.getByTestId("regles-instant");
const verrous = (page) => page.getByTestId("regles-guards");
const plannings = (page) => page.getByTestId("regles-schedules");
const historique = (page) => page.getByTestId("regles-history");
const LOCK = "Verrouiller l’écran maintenant";
const BLOCK = "Bloquer le téléphone";
const UNBLOCK = "Débloquer le téléphone";
const PAUSE = "Mettre en pause";
const QUOTIDIENNE = "Enregistrer la limite quotidienne";
const PAR_JOUR = "Enregistrer les limites par jour";
/** Pastille d'une des deux limites : « Appliquée » ou « En réserve ». */
const pastille = (page, laquelle) => temps(page).getByTestId(`limit-${laquelle}`).locator(".badge").innerText();
const grise = async (b) => (await b.getAttribute("aria-disabled")) === "true";
const bouton = (zone, nom) => zone.getByRole("button", { name: nom, exact: true });
const jour = (page, nom) => temps(page).locator(".weekday-grid label", { hasText: nom }).locator("input");
const categorie = (page, nom) => page.locator("table.rules-cat tr", { hasText: nom });
/** Phrase affichée sous un bouton de « Pause & verrouillage ». */
const etat = (page, nom) => instant(page).locator(".instant-slot", { has: bouton(page, nom) }).getByRole("status");
const alerte = (page) => page.locator(".rules-cols").getByRole("alert");

/** Place un élément au milieu de l'écran et retient lequel c'est. */
const centrer = (cible) => cible.evaluate((el) => { el.scrollIntoView({ block: "center" }); window.suivi = el; });
const position = (page) => page.evaluate(() => Math.round(window.scrollY));
/** Choix dans une liste, comme un parent : la liste a le focus (selectOption ne le donne pas). */
const choisir = async (liste, valeur) => { await liste.focus(); await liste.selectOption(valeur); };
const estLeMemeEtActif = (page) => page.evaluate(() => window.suivi.isConnected && document.activeElement === window.suivi);
const estVisibleSansDefiler = (cible) => cible.evaluate((el) => {
  const b = el.getBoundingClientRect();
  return b.top >= 0 && b.bottom <= window.innerHeight && b.height > 0;
});

/** Fait un geste, attend la fin de la relecture, et vérifie que l'écran n'a pas bougé. */
async function sansBouger(page, serveur, cible, geste, quoi) {
  await centrer(cible);
  const avant = await position(page);
  assert.ok(avant > 0, `${quoi} : la page doit être défilée pour que l'essai prouve quelque chose`);
  const lectures = serveur.lectures.access_policies;
  await geste();
  await jusqua(() => serveur.lectures.access_policies > lectures, `${quoi}, page relue`);
  await serveur.calme(page);
  assert.equal(await position(page), avant, `${quoi} : l'écran a bougé`);
}

/** Toutes les valeurs affichées sont celles du serveur. */
async function commeLeServeur(page, serveur) {
  const politique = serveur.ligne("access_policies", { child_id: LEA });
  // Celle des deux limites qui ne s'applique pas montre ce qui a été mis de côté (0108).
  const reserve = politique.limit_set_aside ?? {};
  const parJour = serveur.lignes("screen_time_limits").some((l) => l.day_of_week != null);
  const quotidienne = politique.daily_limit_minutes ?? (parJour ? reserve.daily : null);
  assert.equal(await temps(page).getByPlaceholder("aucune").inputValue(), String(quotidienne ?? ""), "limite quotidienne");
  for (const [nom, d] of Object.entries(JOURS)) {
    // Réglage d'avant 0108 (les deux limites) : un jour sans ligne montre la quotidienne, qui s'y applique.
    const attendu = parJour ? serveur.ligne("screen_time_limits", { day_of_week: d })?.limit_minutes ?? politique.daily_limit_minutes : reserve.days?.[d];
    assert.equal(await jour(page, nom).inputValue(), String(attendu ?? ""), `limite du ${nom}`);
  }
  for (const [nom, cat] of [["Jeux", "game"], ["Vidéo", "video"]]) {
    const regle = serveur.ligne("app_rules", { target_value: cat });
    assert.equal(await categorie(page, nom).locator("select").inputValue(), regle?.action ?? "", `règle ${nom}`);
    if (regle?.action === "limit") {
      assert.equal(await categorie(page, nom).locator("input").inputValue(), String(regle.daily_limit_minutes), `quota ${nom}`);
    }
  }
  assert.equal(await verrous(page).getByLabel("Du", { exact: true }).inputValue(), politique.vacation_from ?? "", "date de début");
  assert.equal(await verrous(page).getByLabel("Au", { exact: true }).inputValue(), politique.vacation_until ?? "", "date de fin");
}

const limite = (jourSemaine, minutes) => ({ id: `lim-${jourSemaine}`, family_id: TABLES.families[0].id, child_id: LEA, day_of_week: jourSemaine, limit_minutes: minutes });

/** La dernière commande de ce type, dès qu'elle est arrivée au serveur. */
async function attendreCommande(serveur, type) {
  await jusqua(() => serveur.derniere(type), `commande « ${type} »`);
  return serveur.derniere(type);
}

const essais = [];
const essai = (nom, faire) => essais.push({ nom, faire });

/* ----------------------------------------------------------------------------- 1. Réglages */
essai("Limite quotidienne OU limites par jour : une seule à la fois, deux boutons « Enregistrer »", async () => {
  // Famille d'avant le 27/12/2026 : une limite quotidienne (150) ET une limite le samedi (60).
  const serveur = new ServeurRegles({ tables: { screen_time_limits: [limite(6, 60)] } });
  serveur.retard = () => 60;
  await avecPage(serveur, async (page) => {
    await ouvrir(page, "time");
    const politique = () => serveur.ligne("access_policies", { child_id: LEA });
    const [quotidienne, parJour] = [bouton(temps(page), QUOTIDIENNE), bouton(temps(page), PAR_JOUR)];
    assert.deepEqual([await grise(quotidienne), await grise(parJour)], [false, false]);
    await temps(page).getByText(/En ce moment les deux jouent/).waitFor();
    // Un jour sans ligne suivait la limite quotidienne : son champ montre ce qui s'y applique (150).
    assert.deepEqual([await jour(page, "Lun").inputValue(), await jour(page, "Sam").inputValue()], ["150", "60"]);
    ok("réglage d'avant (les deux limites) : c'est dit, chaque jour montre la limite qui s'y applique, et les deux boutons « Enregistrer » sont actifs");

    // Les jours ne partent plus à la sortie du champ : rien n'est écrit avant le bouton.
    await centrer(jour(page, "Mar"));
    await jour(page, "Lun").fill("90");
    await jour(page, "Mar").click();
    assert.ok(await estLeMemeEtActif(page));
    await page.keyboard.press("ControlOrMeta+a");   // le champ montre 150 : le parent le remplace
    await page.keyboard.type("45");
    await jour(page, "Mer").click();
    await serveur.calme(page);
    assert.deepEqual(serveur.ecritures, []);
    ok("« Lun » et « Mar » remplis, champ après champ : rien n'est écrit avant « Enregistrer », le clavier suit le doigt");

    await sansBouger(page, serveur, parJour, () => parJour.click(), "limites par jour, « Enregistrer »");
    assert.ok(await estLeMemeEtActif(page));
    assert.equal(serveur.ecritures.length, 1);
    // Les sept jours partent : ceux que le parent n'a pas touchés gardent la limite qu'ils avaient (150).
    assert.deepEqual(serveur.ecritures[0].corps, { p_child: LEA, p_mode: "weekday", p_days: { 0: 150, 1: 90, 2: 45, 3: 150, 4: 150, 5: 150, 6: 60 } });
    assert.equal(politique().daily_limit_minutes, null);
    assert.deepEqual(politique().limit_set_aside, { daily: 150 });
    assert.deepEqual([await pastille(page, "weekday"), await pastille(page, "daily")], ["Appliquée", "En réserve"]);
    assert.deepEqual([await grise(parJour), await grise(quotidienne)], [true, false]);
    await commeLeServeur(page, serveur);
    assert.equal(await temps(page).getByText(/En ce moment les deux jouent/).count(), 0);
    ok("« Enregistrer » des jours : une seule écriture, la limite quotidienne passe en réserve (150 reste affiché) ; ce bouton se grise, l'autre reste actif");

    // Grisé tant que rien ne change ; un appui ne renvoie rien.
    await parJour.click({ force: true });
    await serveur.calme(page);
    assert.equal(serveur.ecritures.length, 1);
    await jour(page, "Mer").fill("30");
    assert.equal(await grise(parJour), false);
    await jour(page, "Mer").fill("150");
    assert.equal(await grise(parJour), true);
    ok("bouton grisé : un appui n'envoie rien ; il redevient actif dès qu'un jour change, et se regrise si le parent revient en arrière");

    // Un jour vidé perd sa limite ; l'autre limite peut être reprise d'un geste.
    await jour(page, "Mar").fill("");
    await parJour.click();
    await serveur.calme(page);
    assert.equal(serveur.ligne("screen_time_limits", { day_of_week: 2 }), null);
    assert.equal(serveur.lignes("screen_time_limits").length, 6);
    ok("« Mar » vidé puis « Enregistrer » : ce jour n'a plus de limite, les autres restent");

    await quotidienne.click();
    await serveur.calme(page);
    assert.deepEqual(serveur.ecritures.at(-1).corps, { p_child: LEA, p_mode: "daily", p_daily: 150 });
    assert.equal(politique().daily_limit_minutes, 150);
    assert.deepEqual(politique().limit_set_aside, { days: { 0: 150, 1: 90, 3: 150, 4: 150, 5: 150, 6: 60 } });
    assert.equal(serveur.lignes("screen_time_limits").length, 0);
    assert.deepEqual([await pastille(page, "daily"), await pastille(page, "weekday")], ["Appliquée", "En réserve"]);
    assert.deepEqual([await grise(quotidienne), await grise(parJour)], [true, false]);
    await commeLeServeur(page, serveur);
    ok("« Enregistrer » de la limite quotidienne : elle seule s'applique, les jours passent en réserve et restent affichés ; les boutons s'inversent");

    // Aucun jour rempli : rien ne part, et la page dit comment n'avoir aucune limite.
    for (const nom of ["Lun", "Mer", "Jeu", "Ven", "Sam", "Dim"]) await jour(page, nom).fill("");
    await parJour.click();
    await temps(page).getByRole("alert").getByText(/Remplissez au moins un jour/).waitFor();
    await serveur.calme(page);
    assert.equal(serveur.ecritures.length, 3);
    await jour(page, "Dim").fill("120");
    await parJour.click();
    await serveur.calme(page);
    assert.deepEqual(serveur.ecritures.at(-1).corps, { p_child: LEA, p_mode: "weekday", p_days: { 0: 120 } });
    assert.equal(await temps(page).getByRole("alert").count(), 0);
    ok("aucun jour rempli : rien n'est envoyé, le message l'explique ; un jour rempli, et le message s'en va");

    // Limite quotidienne vidée alors que les limites par jour s'appliquent : « Enregistrer » retirerait
    // TOUTE limite. La page le demande d'abord ; « Annuler » ne change rien.
    const avant = serveur.ecritures.length;
    await temps(page).getByPlaceholder("aucune").fill("");
    await quotidienne.click();
    const question = temps(page).getByRole("group", { name: "Retirer toute limite de temps ?" });
    await question.waitFor();
    assert.equal(await quotidienne.getAttribute("aria-expanded"), "true");
    await question.getByRole("button", { name: "Annuler" }).click();
    await serveur.calme(page);
    assert.deepEqual([serveur.ecritures.length, await question.count(), await quotidienne.evaluate((b) => b === document.activeElement)], [avant, 0, true]);
    assert.equal(serveur.lignes("screen_time_limits").length, 1);
    ok("limite quotidienne vide, limites par jour appliquées : « Enregistrer » demande d'abord ; « Annuler » n'écrit rien et rend le focus");

    await quotidienne.click();
    await question.getByRole("button", { name: "Retirer la limite" }).click();
    await serveur.calme(page);
    assert.equal(politique().daily_limit_minutes, null);
    assert.equal(serveur.lignes("screen_time_limits").length, 0);
    await temps(page).locator("summary").getByText(/aucune limite/).waitFor();
    assert.equal(await pastille(page, "daily"), "Aucune limite");
    await temps(page).getByText(/Les limites par jour sont en réserve/).waitFor();
    ok("« Retirer la limite » : aucune limite, la pastille et la ligne d'état le disent, les jours restent en réserve");
  });
});

essai("Deux saisies de suite dans le même champ : la dernière reste", async () => {
  const serveur = new ServeurRegles({ tables: { screen_time_limits: [limite(6, 60)] } });
  await avecPage(serveur, async (page) => {
    await ouvrir(page, "categories");
    // Serveur lent : la seconde saisie part avant la relecture qui suit la première.
    let relire;
    const relecture = new Promise((fin) => { relire = fin; });
    serveur.retard = ({ methode }) => (methode === "GET" ? relecture : 0);
    const video = categorie(page, "Vidéo").locator("input");
    for (const [rang, minutes] of ["50", "45"].entries()) {
      await video.fill(minutes);
      await video.blur();
      await jusqua(() => serveur.ecritures.length === rang + 1, `« Vidéo » à ${minutes} minutes`);
    }
    relire();
    await serveur.calme(page);
    await commeLeServeur(page, serveur);
    ok("quota « Vidéo » passé à 50, puis remis aussitôt à 45 : l'écran montre 45, comme le serveur");
  });
});

essai("Une saisie faite pendant un enregistrement reste au parent", async () => {
  const serveur = new ServeurRegles({ tables: { screen_time_limits: [limite(6, 60)] } });
  await avecPage(serveur, async (page) => {
    // Écritures retenues : le parent continue de taper avant que la première soit finie.
    let laisserPasser;
    const retenir = (table) => {
      const passage = new Promise((fin) => { laisserPasser = fin; });
      serveur.retard = (r) => (r.table === table && r.methode !== "GET" ? passage : 0);
    };
    const quotidienne = temps(page).getByPlaceholder("aucune");
    const enregistrer = bouton(temps(page), QUOTIDIENNE);
    await ouvrir(page, "time");
    retenir("time_limits_save");
    await quotidienne.fill("60");
    await enregistrer.click();
    await quotidienne.fill("90");
    laisserPasser();
    await jusqua(() => serveur.ligne("access_policies").daily_limit_minutes === 60, "première limite enregistrée");
    await serveur.calme(page);
    await quotidienne.blur();
    await serveur.calme(page);
    assert.equal(await quotidienne.inputValue(), "90");
    await enregistrer.click();
    await serveur.calme(page);
    assert.equal(serveur.ligne("access_policies").daily_limit_minutes, 90);
    await commeLeServeur(page, serveur);
    ok("limite quotidienne : 90 tapé pendant l'enregistrement de 60 reste dans le champ, puis s'enregistre");

    // « Entrée » garde le clavier dans le champ : la saisie suivante, refusée, reste aussi.
    await ouvrir(page, "categories");
    const video = categorie(page, "Vidéo").locator("input");
    await video.fill("40");
    await video.press("Enter");
    await jusqua(() => serveur.ligne("app_rules", { target_value: "video" }).daily_limit_minutes === 40, "« Vidéo » à 40 minutes");
    await serveur.calme(page);
    serveur.refus = (r) => (r.table === "app_rules" && r.methode !== "GET" ? { code: "42501", message: "permission denied", statut: 403 } : null);
    await video.fill("50");
    await video.blur();
    await serveur.calme(page);
    assert.equal(await video.inputValue(), "50");
    assert.equal(await video.getAttribute("aria-invalid"), "true");
    serveur.refus = null;
    ok("quota « Vidéo » enregistré avec « Entrée », puis nouvelle valeur refusée : elle reste dans le champ, en erreur");

    // Créneau suivant préparé pendant l'envoi du premier.
    await ouvrir(page, "schedules");
    const planning = plannings(page);
    const jourDuCreneau = (nom) => planning.getByRole("button", { name: nom, exact: true });
    const debut = planning.getByLabel("Début du créneau");
    const creneaux = serveur.tables.schedule_windows.length;
    retenir("schedule_windows");
    await jourDuCreneau("Lun").click();
    await bouton(planning, "Ajouter le créneau").click();
    await debut.fill("13:30");
    await jourDuCreneau("Mar").click();
    laisserPasser();
    await jusqua(() => serveur.tables.schedule_windows.length === creneaux + 1, "premier créneau ajouté");
    await serveur.calme(page);
    assert.equal(serveur.tables.schedule_windows.at(-1).start_minute, 21 * 60);
    assert.equal(await debut.inputValue(), "13:30");
    assert.equal(await jourDuCreneau("Mar").getAttribute("aria-pressed"), "false");
    await bouton(planning, "Ajouter le créneau").click();
    await jusqua(() => serveur.tables.schedule_windows.length === creneaux + 2, "second créneau ajouté");
    await serveur.calme(page);
    const second = serveur.tables.schedule_windows.at(-1);
    assert.deepEqual([second.start_minute, second.dow_mask], [13 * 60 + 30, 0b1111001]);
    assert.equal(await debut.inputValue(), "21:00");
    ok("créneau suivant préparé pendant l'envoi du premier : heures et jours choisis restent, puis le formulaire repart à zéro");
  });
});

essai("Page fermée pendant une saisie : le texte revient dans son champ, et se dit non enregistré", async () => {
  const politiques = [{ ...TABLES.access_policies[0], daily_limit_minutes: null }];
  const serveur = new ServeurRegles({ tables: { screen_time_limits: [limite(6, 60)], access_policies: politiques } });
  await avecPage(serveur, async (page) => {
    const brouillons = () => page.evaluate(() => sessionStorage.getItem("cp.drafts"));
    const jours = () => page.locator(".weekday-grid input").evaluateAll((champs) => champs.map((c) => c.value));
    const pasEnregistre = (zone, nom) => zone.getByRole("alert").getByText(`Pas encore enregistré : « ${nom} »`);

    await ouvrir(page, "time");
    await jour(page, "Lun").click();
    await page.keyboard.type("45");
    await fermerPuisRevenir(page, serveur);
    await ouvrir(page, "time");
    await pasEnregistre(temps(page), "Lun").waitFor();
    assert.deepEqual(await jours(), ["45", "", "", "", "", "60", ""]);
    assert.equal(await jour(page, "Lun").getAttribute("aria-invalid"), "true");
    assert.equal(await page.locator("[aria-invalid=true]").count(), 1);
    assert.deepEqual(serveur.ecritures, []);
    if (captures) await temps(page).screenshot({ path: join(captures, "saisie-retrouvee-390.png") });
    ok("« Lun » : 45 revient dans ce seul jour, la page dit qu'il n'est pas enregistré, et rien n'est parti tout seul");

    await pasEnregistre(temps(page), "Lun").getByText("Touchez « Enregistrer ».").waitFor();
    await jour(page, "Mar").fill("50");
    await jour(page, "Mer").click();
    await serveur.calme(page);
    assert.equal(await pasEnregistre(temps(page), "Lun").count(), 1);
    assert.deepEqual(serveur.ecritures, []);
    await bouton(temps(page), PAR_JOUR).click();
    await serveur.calme(page);
    assert.equal(serveur.ligne("screen_time_limits", { day_of_week: 1 }).limit_minutes, 45);
    assert.equal(serveur.ligne("screen_time_limits", { day_of_week: 2 }).limit_minutes, 50);
    assert.equal(await temps(page).getByRole("alert").count(), 0);
    assert.equal(await page.locator("[aria-invalid=true]").count(), 0);
    ok("« Lun » retrouvé renvoie au bouton « Enregistrer » des jours : il enregistre « Lun » et « Mar » ensemble, le message s'en va");
    await fermerPuisRevenir(page, serveur);
    assert.equal(await brouillons(), null);
    await commeLeServeur(page, serveur);
    ok("déjà enregistré : rien ne revient au chargement suivant");

    // Une date, que le parent abandonne ; puis la limite quotidienne, qu'un bouton enregistre.
    await ouvrir(page, "guards");
    const du = verrous(page).getByLabel("Du", { exact: true });
    await choisirDate(du, "2027-02-06");
    await fermerPuisRevenir(page, serveur);
    await ouvrir(page, "guards");
    await pasEnregistre(verrous(page), "Du").waitFor();
    assert.equal(await du.inputValue(), "2027-02-06");
    const envois = serveur.ecritures.length;
    await du.fill("");
    await du.blur();
    await serveur.calme(page);
    assert.equal(await verrous(page).getByRole("alert").count(), 0);
    assert.equal(serveur.ecritures.length, envois);
    ok("date retrouvée, puis effacée par le parent : le message s'en va, rien n'est écrit");

    await ouvrir(page, "time");
    const quotidienne = "Limite quotidienne (tous les jours)";
    await temps(page).getByLabel(quotidienne).fill("90");
    await fermerPuisRevenir(page, serveur);
    await ouvrir(page, "time");
    await pasEnregistre(temps(page), quotidienne).getByText("Touchez « Enregistrer ».").waitFor();
    await bouton(temps(page), QUOTIDIENNE).click();
    await serveur.calme(page);
    assert.equal(serveur.ligne("access_policies").daily_limit_minutes, 90);
    assert.equal(await temps(page).getByRole("alert").count(), 0);
    ok("limite quotidienne retrouvée : la page renvoie au bouton « Enregistrer », qui l'enregistre");
  });
});

essai("Chaque carte : l'écran reste où il est, et le clavier aussi", async () => {
  const serveur = new ServeurRegles({ tables: { screen_time_limits: [limite(6, 60)] } });
  serveur.retard = () => 40;
  await avecPage(serveur, async (page) => {
    await ouvrir(page, "time");
    const politique = () => serveur.ligne("access_policies", { child_id: LEA });
    const dansLaCarte = async (cible, geste, quoi) => {
      await sansBouger(page, serveur, cible, geste, quoi);
      assert.ok(await estLeMemeEtActif(page), `${quoi} : le focus est perdu`);
      ok(`${quoi} : même place, même focus`);
    };
    await ouvrir(page, "time");
    const enregistrer = bouton(temps(page), QUOTIDIENNE);
    await dansLaCarte(enregistrer, async () => {
      await temps(page).getByPlaceholder("aucune").fill("100");
      await enregistrer.click();
    }, "limite quotidienne, « Enregistrer »");
    assert.equal(politique().daily_limit_minutes, 100);
    assert.deepEqual(serveur.ecritures.at(-1).corps, { p_child: LEA, p_mode: "daily", p_daily: 100 });
    assert.equal(serveur.ecritures.length, 1);
    ok("une seule écriture, qui ne porte que la limite");

    const duree = temps(page).getByLabel("Durée (min)");
    await duree.fill("5");
    await ouvrir(page, "guards");
    const reglages = page.getByText("Empêcher la modification de l’heure").locator("..").locator("input");
    await dansLaCarte(reglages, () => reglages.click(), "case « réglages système »");
    assert.equal(politique().grace_minutes, 5);
    assert.equal(politique().lock_system_settings, true);
    await ouvrir(page, "time");
    assert.equal(await duree.inputValue(), "5");
    ok("délai de grâce passé à 5, puis une autre case cochée aussitôt : les deux réglages sont gardés");

    const grace = temps(page).getByText("Autoriser une courte prolongation").locator("..").locator("input");
    await dansLaCarte(grace, () => grace.click(), "case du délai de grâce");
    assert.equal(politique().grace_enabled, false);

    const ensemble = temps(page).getByText("Compter ensemble le temps").locator("..").locator("input");
    assert.ok(await ensemble.isChecked(), "limite commune par défaut");
    await dansLaCarte(ensemble, () => ensemble.click(), "limite commune à tous les appareils");
    assert.equal(politique().shared_limit, false);

    await ouvrir(page, "categories");
    const jeux = categorie(page, "Jeux");
    await dansLaCarte(jeux.locator("select"), () => choisir(jeux.locator("select"), "block"), "règle d'une catégorie");
    assert.equal(serveur.ligne("app_rules", { target_value: "game" }).action, "block");
    assert.equal(await jeux.locator("input").count(), 0);

    const video = categorie(page, "Vidéo");
    await dansLaCarte(categorie(page, "Musique").locator("select"), async () => {
      await video.locator("input").fill("50");
      await categorie(page, "Musique").locator("select").focus();
    }, "quota d'une catégorie");
    assert.equal(serveur.ligne("app_rules", { target_value: "video" }).daily_limit_minutes, 50);

    await ouvrir(page, "apps");
    await page.locator(".rule-filters button").first().click();
    await page.getByRole("searchbox", { name: "Rechercher une application" }).fill("duolingo");
    const appli = page.getByRole("combobox", { name: "Duolingo ABC" });
    await dansLaCarte(appli, () => choisir(appli, "limit"), "règle d'une application");
    assert.equal(serveur.ligne("app_rules", { target_value: "com.duolingo" }).daily_limit_minutes, 30);

    await ouvrir(page, "schedules");
    const planning = plannings(page);
    // L'aide sous le nom poussait la liste du type plus bas que le champ (parent, 25/12/2026).
    const [champ, type] = await Promise.all([planning.getByPlaceholder("Nom du planning"), planning.getByLabel("Type de planning")].map((l) => l.boundingBox()));
    assert.ok(Math.abs(champ.y - type.y) < 1 || type.y >= champ.y + champ.height, `nom à ${champ.y}, type à ${type.y}`);
    ok("planning : la liste du type est à la hauteur du champ du nom");
    const attribue = planning.getByRole("checkbox").first();
    const creneaux = serveur.tables.schedule_windows.length;
    await dansLaCarte(attribue, () => attribue.click(), "planning attribué ou non");
    await dansLaCarte(planning.getByRole("button", { name: "Lun", exact: true }), async () => {
      await planning.getByRole("button", { name: "Lun", exact: true }).click();
      await bouton(planning, "Ajouter le créneau").click();
      await jusqua(() => serveur.tables.schedule_windows.length === creneaux + 1, "créneau ajouté");
      await planning.getByRole("button", { name: "Lun", exact: true }).focus();
    }, "nouveau créneau");
    const creneau = serveur.tables.schedule_windows.at(-1);
    assert.equal(creneau.dow_mask, 0b1111101);
    assert.equal(await planning.getByRole("button", { name: "Lun", exact: true }).getAttribute("aria-pressed"), "true");
    ok("créneau ajouté sans le lundi ; le formulaire repart ensuite des jours par défaut");

    // Demande du parent du 25/12/2026 : les créneaux ajoutés vont SOUS le rectangle, le dernier à la fin.
    const [rectangle, liste] = await Promise.all([planning.locator(".add-window"), planning.getByTestId("schedule-windows")].map((l) => l.first().boundingBox()));
    assert.ok(liste.y >= rectangle.y + rectangle.height, `créneaux à ${liste.y}, bas du rectangle à ${rectangle.y + rectangle.height}`);
    const affiches = await planning.getByTestId("schedule-windows").first().locator(".badge").allInnerTexts();
    assert.equal(affiches.length, creneaux + 1);
    assert.match(affiches.at(-1), /21:00.*07:00/);
    ok("créneaux affichés sous le rectangle « Ajouter un créneau », le nouveau en dernier");
    serveur.refus = (r) => (r.table === "schedule_windows" && r.methode === "DELETE" ? { code: "42501", message: "permission denied", statut: 403 } : null);
    // Confirmation d'abord : la question nomme le créneau ; « Annuler » ne supprime rien.
    const retirer = planning.getByRole("button", { name: "Supprimer ce créneau" }).last();
    await retirer.click();
    const question = planning.getByRole("group", { name: /Supprimer le créneau « .*21:00.*07:00 » du planning « Nuit en semaine » \?/ });
    await question.waitFor();
    await question.getByRole("button", { name: "Annuler" }).click();
    await question.waitFor({ state: "detached" });
    assert.ok(await retirer.evaluate((b) => b === document.activeElement), "le focus revient au bouton du créneau");
    assert.equal(serveur.tables.schedule_windows.length, creneaux + 1);
    ok("supprimer un créneau : la question le nomme, « Annuler » ne supprime rien");
    await retirer.click();
    await question.getByRole("button", { name: "Supprimer le créneau" }).click();
    await serveur.calme(page);
    // Mesurés au même instant : la confirmation a pu faire défiler la page.
    const [message, listeApres] = await Promise.all([planning.getByRole("alert"), planning.getByTestId("schedule-windows").first()].map((l) => l.boundingBox()));
    assert.ok(message.y > listeApres.y, "message du créneau non supprimé");
    assert.equal(serveur.tables.schedule_windows.length, creneaux + 1);
    ok("créneau non supprimé : le message est sous la liste des créneaux");
  });
});

essai("Supprimer un planning : confirmation, puis plus rien sur le serveur ni à l'écran", async () => {
  const essaiPlanning = { ...TABLES.schedules[0], id: "sch-essai", name: "Essai du parent" };
  const serveur = new ServeurRegles({ tables: {
    schedules: [TABLES.schedules[0], essaiPlanning],
    // Le premier planning sert aussi à un autre enfant ; l'essai n'est appliqué à personne.
    child_schedules: [...TABLES.child_schedules, { ...TABLES.child_schedules[0], id: "cs-autre", child_id: "00000000-0000-4000-8000-0000000000aa" }],
  } });
  await avecPage(serveur, async (page) => {
    await ouvrir(page, "schedules");
    const planning = plannings(page);
    const question = planning.locator(".confirm-box");
    const texte = async () => (await question.innerText()).replace(/\s+/g, " ");
    await planning.getByRole("button", { name: /Supprimer le planning « Nuit en semaine/ }).click();
    assert.match(await texte(), /appliqué à 2 enfants/);
    ok("planning partagé : la question dit à combien d'enfants il est appliqué");
    await bouton(question, "Annuler").click();
    assert.equal(await question.count(), 0);
    assert.match(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? ""), /Nuit en semaine/);
    assert.deepEqual(serveur.ecritures, []);
    ok("« Annuler » : rien n'est écrit, le clavier revient sur le bouton");

    const essaye = planning.getByRole("button", { name: /Essai du parent/ });
    serveur.refus = (r) => (r.table === "schedules" && r.methode === "DELETE" ? { code: "42501", message: "permission denied", statut: 403 } : null);
    await essaye.click();
    assert.match(await texte(), /appliqué à aucun enfant/);
    await bouton(question, "Supprimer le planning").click();
    await serveur.calme(page);
    assert.equal(await planning.getByRole("alert").count(), 1);
    assert.equal(await essaye.count(), 1);
    ok("suppression refusée : le planning reste, avec le message à côté");
    serveur.refus = null;
    await essaye.click();
    await bouton(question, "Supprimer le planning").click();
    await jusqua(() => !serveur.ligne("schedules", { id: "sch-essai" }), "planning supprimé");
    await serveur.calme(page);
    assert.equal(await planning.getByText("Essai du parent").count(), 0);
    assert.equal(serveur.tables.schedules.length, 1);
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), "H2");
    ok("planning supprimé : il disparaît, l'autre reste, le clavier repart du titre de la carte");
  });
});

essai("Un réglage n'en annule pas un autre : l'écran montre ce que le serveur a", async () => {
  const politiques = [{ ...TABLES.access_policies[0], vacation_from: "2027-02-06", vacation_until: "2027-02-20" }];
  // Lundi a sa propre limite (cas d'un parent, 25/12/2026) : elle l'emportait sur le repère choisi.
  const serveur = new ServeurRegles({ tables: { access_policies: politiques, screen_time_limits: [limite(1, 10), limite(6, 60), limite(0, 60)] } });
  await avecPage(serveur, async (page) => {
    await ouvrir(page, "time");
    // Préréglage : plusieurs écritures, dont des champs que le parent n'a pas touchés.
    const jeune = temps(page).getByRole("button", { name: /Jeune enfant/ });
    assert.equal(await temps(page).getByTestId("time-preset-current").innerText(), "Personnalisé");
    assert.match(await jeune.innerText(), /Conseillé/);
    await sansBouger(page, serveur, jeune, () => jeune.click(), "préréglage");
    assert.equal(serveur.ligne("screen_time_limits", { day_of_week: 6 }).limit_minutes, 60);
    assert.equal(serveur.ligne("app_rules", { target_value: "game" }).daily_limit_minutes, 20);
    // Semaine et week-end différents : le repère est écrit jour par jour, lundi compris (il valait 10).
    assert.equal(serveur.ligne("screen_time_limits", { day_of_week: 1 }).limit_minutes, 45);
    assert.equal(serveur.lignes("screen_time_limits").length, 7);
    assert.equal(serveur.ligne("access_policies").daily_limit_minutes, null);
    assert.deepEqual([await pastille(page, "weekday"), await pastille(page, "daily")], ["Appliquée", "En réserve"]);
    assert.equal(await jeune.getAttribute("aria-pressed"), "true");
    assert.equal(await temps(page).getByTestId("time-preset-current").count(), 0);
    ok("préréglage : le repère en vigueur est toujours visible, « Personnalisé » si aucun ne correspond");
    await commeLeServeur(page, serveur);
    ok("préréglage : « Sam », « Dim » et les quotas affichent les valeurs du serveur sans recharger la page");

    serveur.ecritures.length = 0;
    await jour(page, "Sam").click();
    await ouvrir(page, "categories");
    await categorie(page, "Jeux").locator("input").click();
    await page.keyboard.press("Tab");
    await serveur.calme(page);
    assert.deepEqual(serveur.ecritures, []);
    assert.equal(serveur.ligne("screen_time_limits", { day_of_week: 6 }).limit_minutes, 60);
    ok("passer ensuite dans « Sam » et « Jeux » n'écrit rien (avant : limite supprimée, quota réécrit)");

    // Quota vidé : il valait 0 minute, donc tout bloqué, sans que le parent l'ait demandé.
    await categorie(page, "Jeux").locator("input").fill("");
    await page.keyboard.press("Tab");
    await serveur.calme(page);
    assert.deepEqual(serveur.ecritures, []);
    assert.equal(await categorie(page, "Jeux").locator("input").inputValue(), "20");
    ok("quota vidé : il revient à la valeur enregistrée, rien n'est écrit");

    await ouvrir(page, "guards");
    await bouton(verrous(page), "Effacer").click();
    await serveur.calme(page);
    await commeLeServeur(page, serveur);
    assert.equal(serveur.ligne("access_policies").vacation_from, null);
    await verrous(page).getByLabel("Du", { exact: true }).focus();
    await verrous(page).getByLabel("Du", { exact: true }).blur();
    await serveur.calme(page);
    assert.equal(serveur.ligne("access_policies").vacation_from, null);
    ok("dates de vacances effacées : elles ne reviennent pas");
  });
});

essai("Dates de vacances : la base refuse une fin avant le début", async () => {
  const politiques = [{ ...TABLES.access_policies[0], vacation_from: "2027-02-06", vacation_until: "2027-02-20" }];
  const serveur = new ServeurRegles({ tables: { access_policies: politiques } });
  await avecPage(serveur, async (page) => {
    await ouvrir(page, "guards");
    const du = verrous(page).getByLabel("Du", { exact: true });
    const au = verrous(page).getByLabel("Au", { exact: true });
    await centrer(du);
    await du.fill("2027-04-03");
    await au.focus();
    await serveur.calme(page);
    await alerte(page).getByText(/La date de fin est avant la date de début/).waitFor();
    assert.deepEqual(serveur.ecritures, []);
    assert.equal(await du.inputValue(), "2027-04-03");
    ok("nouvelle date de début après l'ancienne fin : le message le dit, rien n'est écrit, la saisie reste");
    await au.fill("2027-04-18");
    await au.blur();
    await serveur.calme(page);
    assert.equal(serveur.ligne("access_policies").vacation_from, "2027-04-03");
    assert.equal(serveur.ligne("access_policies").vacation_until, "2027-04-18");
    await commeLeServeur(page, serveur);
    assert.equal(await alerte(page).count(), 0);
    ok("dès que la fin est corrigée, les deux dates partent ensemble et le message s'en va");

    // « Effacer » n'aboutit pas : changer ensuite une date ne doit pas supprimer l'autre.
    serveur.refus = (r) => (r.table === "access_policies" && r.methode !== "GET" ? { code: "42501", message: "permission denied", statut: 403 } : null);
    await bouton(verrous(page), "Effacer").click();
    await alerte(page).first().waitFor();
    await serveur.calme(page);
    serveur.refus = null;
    await au.fill("2027-04-25");
    await au.blur();
    await serveur.calme(page);
    assert.equal(serveur.ligne("access_policies").vacation_from, "2027-04-03");
    assert.equal(serveur.ligne("access_policies").vacation_until, "2027-04-25");
    await commeLeServeur(page, serveur);
    ok("« Effacer » refusé, puis fin des vacances changée : la date de début est toujours là");
  });
});

/* ------------------------------------------------------------------------------ 2. Échecs */
essai("Un échec se lit là où le parent vient d'appuyer", async () => {
  const serveur = new ServeurRegles({ tables: { screen_time_limits: [limite(6, 60)] } });
  await avecPage(serveur, async (page) => {
    const refuser = (table) => { serveur.refus = (r) => (r.table === table && r.methode !== "GET" ? { code: "42501", message: "permission denied", statut: 403 } : null); };
    await ouvrir(page, "schedules");
    const planning = plannings(page);
    const nom = planning.getByPlaceholder("Nom du planning");
    const ajouter = bouton(planning, "Ajouter le planning");
    refuser("schedules");
    await sansBouger(page, serveur, ajouter, async () => { await nom.fill("Mercredi après-midi"); await ajouter.click(); }, "planning refusé");
    assert.equal(await alerte(page).count(), 1);
    assert.ok(await estVisibleSansDefiler(alerte(page)));
    assert.equal(await nom.inputValue(), "Mercredi après-midi");
    if (captures) await page.screenshot({ path: join(captures, "erreur-dans-la-carte-390.png") });
    ok("échec dans la carte du bas : le message est sous le bouton, visible sans défiler ; le nom tapé reste");

    await ouvrir(page, "time");
    refuser("time_limits_save");
    await centrer(bouton(temps(page), PAR_JOUR));
    await jour(page, "Lun").fill("25");
    await bouton(temps(page), PAR_JOUR).click();
    await serveur.calme(page);
    const messageJour = temps(page).getByRole("alert");
    assert.ok(await estVisibleSansDefiler(messageJour));
    assert.equal(await jour(page, "Lun").inputValue(), "25");
    assert.equal(await grise(bouton(temps(page), PAR_JOUR)), false);
    // Un autre réglage réussi ne fait pas croire que « Lun » est enregistré.
    serveur.refus = null;
    await temps(page).getByLabel("Fois / jour").fill("2");
    await page.keyboard.press("Tab");
    await serveur.calme(page);
    assert.equal(await messageJour.count(), 1);
    ok("limites par jour refusées : la saisie reste, le bouton reste actif, et le message aussi tant qu'elles ne sont pas enregistrées");
    await bouton(temps(page), PAR_JOUR).click();
    await serveur.calme(page);
    assert.equal(serveur.ligne("screen_time_limits", { day_of_week: 1 }).limit_minutes, 25);
    assert.equal(await messageJour.count(), 0);
    ok("nouvel essai avec « Enregistrer » : enregistré, le message disparaît");

    // La case revient à la valeur du serveur.
    await ouvrir(page, "guards");
    refuser("access_policies");
    const installer = page.getByText("jusqu’à validation du parent").locator("..").locator("input");
    await installer.click();
    await serveur.calme(page);
    assert.equal(await installer.isChecked(), true);
    assert.ok(await estVisibleSansDefiler(verrous(page).getByRole("alert")));
    ok("case refusée : elle reprend la valeur du serveur, avec le message dessous");

    // Enregistré, mais la page n'a pas pu être relue.
    serveur.refus = (r) => (r.table === "access_policies" && r.methode === "GET" ? { code: "XX000", message: "panne", statut: 500 } : null);
    await installer.click();
    await serveur.calme(page);
    await verrous(page).getByText(/Enregistré, mais la page n’a pas pu être relue/).waitFor();
    assert.equal(await installer.isChecked(), false);
    assert.equal(serveur.ligne("access_policies").block_new_apps, false);
    ok("enregistré mais pas relu : la case garde le nouveau choix, et la carte le dit");
    serveur.refus = null;

    // L'autre parent bloque « Vidéo » pendant que celui-ci en change le quota.
    await ouvrir(page, "categories");
    const video = categorie(page, "Vidéo");
    await video.locator("input").fill("50");
    const regle = serveur.ligne("app_rules", { target_value: "video" });
    const quota = regle.daily_limit_minutes;
    regle.action = "block";
    await video.locator("input").blur();
    await video.getByRole("alert").getByText(/Cette règle vient d’être changée ailleurs/).waitFor();
    await serveur.calme(page);
    assert.equal(await video.locator("select").inputValue(), "block");
    assert.equal(await video.locator("input").count(), 0);
    assert.equal(regle.daily_limit_minutes, quota);
    ok("quota d'une règle changée ailleurs : c'est dit, la règle de l'autre parent reste et s'affiche");
  });
});

/* ------------------------------------------------------------------ 3. Pause & verrouillage */
essai("« Verrouiller » : envoyé, en attente, puis ce qui s'est passé", async () => {
  const serveur = new ServeurRegles();
  await avecPage(serveur, async (page) => {
    const zone = await ouvrir(page, "instant");
    await bouton(zone, LOCK).click();
    await etat(page, LOCK).getByText("Envoyé, en attente du téléphone…").waitFor();
    assert.ok(await bouton(zone, LOCK).isDisabled());
    assert.ok(await bouton(zone, PAUSE).isEnabled());
    assert.ok(await bouton(zone, BLOCK).isEnabled());
    assert.ok(await bouton(zone, "Faire sonner").isEnabled());
    if (captures) await zone.screenshot({ path: join(captures, "commande-en-attente-390.png") });
    ok("« Envoyé, en attente du téléphone… » sous le bouton, désactivé ; les autres restent libres");
    for (let i = 0; i < 3; i++) {
      const lectures = serveur.lectures.commands;
      await avancer(page, serveur, 2_000);
      await jusqua(() => serveur.lectures.commands > lectures, "relecture au bout de 2 secondes");
    }
    // L'horloge du téléphone avance de 3 heures : l'heure affichée est celle du serveur.
    serveur.repond(serveur.derniere("lock_now"), "screen_locked", { horloge: 3 * H });
    const heure = new Date(serveur.derniere("lock_now").delivered_at)
      .toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: FUSEAU });
    await etat(page, LOCK).getByText(`Écran verrouillé à ${heure}.`).waitFor();
    await etat(page, LOCK).getByText("Si l’écran était déjà éteint, rien ne change à l’écran.").waitFor();
    assert.ok(await bouton(zone, LOCK).isEnabled());
    assert.ok(await bouton(zone, LOCK).evaluate((el) => document.activeElement === el));
    ok(`« Écran verrouillé à ${heure} » (heure du serveur, pas celle du téléphone), avec la phrase sur l'écran éteint ; le bouton revient, focus compris`);
  });
});

essai("Téléphone très rapide : sa réponse se voit dès la première relecture", async () => {
  const serveur = new ServeurRegles();
  await avecPage(serveur, async (page) => {
    const zone = await ouvrir(page, "instant");
    // Le téléphone répond avant même que la console sache sa commande acceptée, et seule
    // la première relecture de la liste aboutit.
    const envoyer = serveur.commande.bind(serveur);
    serveur.commande = (...args) => serveur.repond(envoyer(...args), "paused");
    let relectures = 0;
    let finir;
    const plusTard = new Promise((fin) => { finir = fin; });
    serveur.retard = ({ table, methode, url }) => (table === "commands" && methode === "GET"
      && url.searchParams.get("limit") !== "1" && ++relectures > 1 ? plusTard : 0);
    await bouton(zone, PAUSE).click();
    await etat(page, "Reprendre").getByText(/^Pause posée à \d\d:\d\d\.$/).waitFor();
    assert.ok(await bouton(zone, "Reprendre").isEnabled());
    finir();
    ok("une seule relecture suffit : « Pause posée à … », et « Reprendre » est actif");
  });
});

essai("Bascule « Mettre en pause » / « Reprendre » et « Bloquer » / « Débloquer »", async () => {
  const serveur = new ServeurRegles();
  await avecPage(serveur, async (page) => {
    const zone = await ouvrir(page, "instant");
    if (captures) await zone.screenshot({ path: join(captures, "pause-verrouillage-repos-390.png") });
    // Sans aucun compte rendu : état inconnu, « Reprendre » reste accessible.
    await zone.getByText("Le téléphone est déjà en pause ?").waitFor();
    assert.equal(await bouton(zone, "Reprendre").count(), 1);
    ok("état inconnu : « Mettre en pause », avec un lien « Reprendre » dessous");

    await zone.getByLabel("Durée de la pause").selectOption("15");
    await bouton(zone, PAUSE).click();
    await etat(page, PAUSE).getByText("Envoyé, en attente du téléphone…").waitFor();
    assert.deepEqual(serveur.derniere("pause").payload, { duration_minutes: 15 });
    assert.ok(await zone.getByLabel("Durée de la pause").isDisabled());
    assert.equal(await bouton(zone, "Reprendre").count(), 0);
    ok("tant que le téléphone n'a pas répondu, le bouton reste « Mettre en pause » : il ne suit pas l'appui");

    serveur.repond(serveur.derniere("pause"), "paused");
    await bouton(zone, "Reprendre").waitFor();
    await etat(page, "Reprendre").getByText(/^Pause posée à \d\d:\d\d\.$/).waitFor();
    await zone.getByText(/^En pause jusqu’à \d\d:\d\d\.$/).waitFor();
    assert.equal(await bouton(zone, PAUSE).count(), 0);
    if (captures) await zone.screenshot({ path: join(captures, "pause-active-390.png") });
    ok("pause posée : le bouton devient « Reprendre », la fin de la pause est rappelée à la place de la durée");

    // Fin d'une pause minutée : le téléphone n'envoie rien, la console le sait par la date.
    await avancer(page, serveur, 14 * MIN);
    await serveur.calme(page);
    assert.equal(await bouton(zone, "Reprendre").count(), 1);
    await avancer(page, serveur, MIN);
    await bouton(zone, PAUSE).waitFor();
    await etat(page, PAUSE).getByText(/^Pause terminée à \d\d:\d\d\.$/).waitFor();
    ok("pause minutée finie : « Mettre en pause » revient tout seul, sans compte rendu ni appui");

    // Bloquer le téléphone (pause sans durée) : seule une reprise y met fin.
    await bouton(zone, BLOCK).click();
    await etat(page, BLOCK).getByText("Envoyé, en attente du téléphone…").waitFor();
    assert.deepEqual(serveur.derniere("pause").payload, {});
    serveur.repond(serveur.derniere("pause"), "paused");
    await bouton(zone, UNBLOCK).waitFor();
    await zone.getByText(/^Téléphone bloqué depuis \d\d:\d\d/).waitFor();
    await avancer(page, serveur, 3 * H, TEL);
    await serveur.calme(page);
    assert.equal(await bouton(zone, UNBLOCK).count(), 1);
    ok("blocage sans durée : toujours bloqué 3 heures après, la date limite de la commande passée");
    await bouton(zone, UNBLOCK).click();
    await etat(page, UNBLOCK).getByText("Envoyé, en attente du téléphone…").waitFor();
    serveur.repond(serveur.derniere("resume"), "resumed");
    await bouton(zone, BLOCK).waitFor();
    await etat(page, BLOCK).getByText(/^Téléphone débloqué à \d\d:\d\d\.$/).waitFor();
    ok("« Débloquer le téléphone » : « Téléphone débloqué à … », et le bouton redevient « Bloquer le téléphone »");
  });

  // Le blocage date d'avant les 20 dernières commandes : il est cherché à part.
  const ancien = new ServeurRegles();
  ancien.commande("pause", { ilYaMs: 26 * H, statut: "acked", resultat: "paused" });
  for (let i = 0; i < 25; i++) ancien.commande("message", { ilYaMs: (25 - i) * H, statut: "acked", resultat: "message_shown", payload: { message: `Bonjour ${i}`, level: "normal" } });
  await avecPage(ancien, async (page) => {
    const zone = await ouvrir(page, "instant");
    await bouton(zone, UNBLOCK).waitFor();
    ok("blocage posé hier, suivi de 25 messages : le bouton dit bien « Débloquer le téléphone »");
  });
});

essai("Bascule « Faire sonner » / « Arrêter la sonnerie », et téléphone visé", async () => {
  const DEUX = "d0a1b2c3-0000-4000-8000-0000000000b2";
  // Les deux heures partent du même instant : le premier est toujours le dernier vu.
  const vuIlYA = (ms) => new Date(Date.now() - ms).toISOString();
  const serveur = new ServeurRegles({ tables: { devices: [
    { ...TABLES.devices[0], label: "Téléphone de Léa", last_seen_at: vuIlYA(5 * MIN) },
    { ...TABLES.devices[0], id: DEUX, label: "Tablette du salon", model: "SM-E2E01", last_seen_at: vuIlYA(6 * MIN) },
  ] } });
  await avecPage(serveur, async (page) => {
    const zone = await ouvrir(page, "instant");
    const choix = zone.getByLabel("Téléphone concerné");
    assert.equal(await choix.inputValue(), TEL);
    // Les derniers contacts s'inversent : la cible ne bouge pas.
    serveur.contact(DEUX);
    const lectures = serveur.lectures.devices;
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await bouton(zone, "Faire sonner").click();
    await etat(page, "Faire sonner").getByText("Envoyé, en attente du téléphone…").waitFor();
    assert.equal(serveur.derniere("ring").device_id, TEL);
    serveur.repond(serveur.derniere("ring"), "ringing", { horloge: -3 * H }).command_receipts = null;
    serveur.contact(DEUX);
    await bouton(zone, "Arrêter la sonnerie").waitFor();
    await etat(page, "Arrêter la sonnerie").getByText("Le téléphone sonne…").waitFor();
    assert.ok(serveur.lectures.devices > lectures);
    assert.equal(await choix.inputValue(), TEL);
    ok("derniers contacts inversés et appareils relus : le téléphone visé reste le même");
    if (captures) await zone.screenshot({ path: join(captures, "sonnerie-en-cours-390.png") });
    assert.equal(await bouton(zone, "Faire sonner").count(), 0);
    ok("le téléphone sonne (son horloge retarde de 3 h) : un seul bouton « Arrêter la sonnerie »");

    // L'arrêt part vers le téléphone qui sonne, même si un autre est choisi.
    await choix.selectOption(DEUX);
    await zone.getByText("Le téléphone qui sonne : Téléphone de Léa.").waitFor();
    await bouton(zone, "Arrêter la sonnerie").click();
    await etat(page, "Arrêter la sonnerie").getByText("Envoyé, en attente du téléphone…").waitFor();
    assert.equal(serveur.derniere("ring_stop").device_id, TEL);
    serveur.repond(serveur.derniere("ring_stop"), "ring_stopped");
    serveur.derniere("ring").command_receipts = { read_at: null, ring_ended_at: serveur.heure(), ring_end_reason: "parent" };
    await bouton(zone, "Faire sonner").waitFor();
    await choix.selectOption(TEL);
    await etat(page, "Faire sonner").getByText("Sonnerie arrêtée par vous.").waitFor();
    await ouvrir(page, "history");
    await historique(page).getByText("Sonnerie arrêtée par vous.").first().waitFor();
    await ouvrir(page, "instant");
    ok("arrêt envoyé au téléphone qui sonne, pas à celui qui est choisi ; « Sonnerie arrêtée par vous. »");

    // Sonnerie finie d'elle-même.
    await bouton(zone, "Faire sonner").click();
    await etat(page, "Faire sonner").getByText("Envoyé, en attente du téléphone…").waitFor();
    serveur.repond(serveur.derniere("ring"), "ringing");
    await bouton(zone, "Arrêter la sonnerie").waitFor();
    serveur.derniere("ring").command_receipts = { read_at: null, ring_ended_at: serveur.heure(), ring_end_reason: "timeout" };
    await etat(page, "Faire sonner").getByText("Sonnerie arrêtée seule après 1 minute.").waitFor();
    ok("sonnerie finie d'elle-même : « Faire sonner » revient sans appui");
  });
});

essai("Message à l'écran (Messagerie) : taille, son, heure du dernier message et ce que le téléphone en a fait", async () => {
  const serveur = new ServeurRegles();
  await avecPage(serveur, async (page) => {
    await page.locator(".menu-btn").click();
    await page.locator(".nav-label").getByText("Messagerie", { exact: true }).click();
    await page.getByRole("button", { name: "À l’écran, tout de suite" }).click();
    // Le chargement à la demande de la vue Messagerie a affiché son squelette initial : on remet le compteur à zéro ici.
    await page.evaluate(() => { window.squelettes = 0; });
    const zone = page.locator(".unified-composer");
    const champ = zone.getByLabel("Écrire un message…");
    const statut = zone.getByTestId("composer-screen-status");
    assert.ok(await bouton(zone, "Envoyer").isDisabled());
    assert.equal(serveur.lignes("commands").length, 0);
    ok("« Envoyer » désactivé tant que le champ est vide");

    await champ.fill("À table !");
    assert.ok(await zone.getByLabel("En grand").isChecked());
    assert.ok(await zone.getByLabel("Avec son").isChecked());
    await bouton(zone, "Envoyer").click();
    await statut.getByText("Envoyé, en attente du téléphone…").waitFor();
    assert.deepEqual(serveur.derniere("message").payload, { message: "À table !", level: "important", sound: true });
    assert.equal(await champ.inputValue(), "");
    ok("« En grand » et « Avec son » au départ ; le message part avec les deux choix et le champ se vide");

    // Le même message attend déjà ; un autre peut partir tout de suite.
    await champ.fill("À table !");
    assert.ok(await bouton(zone, "Envoyer").isDisabled());
    await zone.getByText("Ce même message attend déjà le téléphone.").waitFor();
    await zone.getByLabel("Sans son").check();
    assert.ok(await bouton(zone, "Envoyer").isEnabled());
    await zone.getByLabel("En petit").check();
    await champ.fill("Pense à ton goûter");
    await bouton(zone, "Envoyer").click();
    await serveur.calme(page);
    assert.deepEqual(serveur.derniere("message").payload, { message: "Pense à ton goûter", level: "normal", sound: false });
    ok("message identique en attente : « Envoyer » est bloqué et dit pourquoi ; un message différent part");

    const [premier, second] = serveur.lignes("commands", { type: "message" });
    serveur.repond(premier, "message_fullscreen_sound_limited").command_receipts = { read_at: serveur.heure(), ring_ended_at: null, ring_end_reason: null };
    serveur.repond(second, "message_shown_sound_off");
    await statut.getByText("Message affiché dans une notification.").waitFor();
    await statut.getByText(/Dernier message \(\d\d:\d\d\) : sans son, comme demandé\./).waitFor();
    assert.ok(!(await zone.innerText()).includes("sound_"));
    ok("comptes rendus avec suffixe de son : traduits avec l'heure du dernier message (A2e), aucun code brut");

    // Une appli enfant plus ancienne ne sait pas couper le son : la console ne promet rien.
    await champ.fill("Range ta chambre");
    await bouton(zone, "Envoyer").click();
    await serveur.calme(page);
    serveur.repond(serveur.derniere("message"), "message_shown");
    await statut.getByText(/Dernier message \(\d\d:\d\d\) : cette version de l’application enfant ne tient pas encore compte du choix du son\./).waitFor();
    ok("appli enfant trop ancienne pour le choix du son : c'est dit");
  });
});

essai("Le téléphone ne répond pas : le dire, et pouvoir annuler", async () => {
  const serveur = new ServeurRegles();
  await avecPage(serveur, async (page) => {
    const zone = await ouvrir(page, "instant");
    await bouton(zone, PAUSE).click();
    await etat(page, PAUSE).getByText("Envoyé, en attente du téléphone…").waitFor();
    serveur.contact(TEL);
    await avancer(page, serveur, 110_000);
    await serveur.calme(page);
    assert.ok(await bouton(zone, PAUSE).isDisabled());
    await avancer(page, serveur, 10_000);
    await etat(page, PAUSE).getByText(/^Toujours pas de réponse du téléphone\. La commande reste valable et expire à \d\d:\d\d\.$/).waitFor();
    assert.ok(await bouton(zone, PAUSE).isEnabled());
    ok("bouton bloqué 2 minutes, pas plus : il redevient libre et dit que la commande reste valable");
    const annuler = zone.getByRole("button", { name: "Annuler : Pause" });
    await annuler.click();
    await etat(page, PAUSE).getByText("Commande annulée : le téléphone ne la recevra pas.").waitFor();
    assert.equal(serveur.derniere("pause").status, "cancelled");
    ok("« Annuler » : la commande encore en attente est annulée sur le serveur");
  });

  const silencieux = new ServeurRegles({ tables: { devices: [{ ...TABLES.devices[0], last_seen_at: new Date(Date.now() - 3 * H).toISOString() }] } });
  await avecPage(silencieux, async (page) => {
    const zone = await ouvrir(page, "instant");
    await zone.getByText(/Dernier signal de ce téléphone : .* Depuis, plus rien/).waitFor();
    await bouton(zone, LOCK).click();
    await etat(page, LOCK).getByText(/Envoyé, mais ce téléphone ne donne plus signe de vie/).waitFor();
    // Relevée juste avant l'appui sur « Annuler » : trop tard.
    silencieux.derniere("lock_now").status = "delivered";
    await zone.getByRole("button", { name: "Annuler : Verrouillage" }).click();
    await zone.getByRole("alert").getByText("Trop tard pour annuler : la commande n’attendait plus.").waitFor();
    ok("téléphone silencieux : c'est dit tout de suite, avec « Annuler » ; trop tard, c'est dit aussi");
  });
});

essai("Rappuyer quand le téléphone ne répond pas : la nouvelle commande remplace l'ancienne", async () => {
  const serveur = new ServeurRegles();
  await avecPage(serveur, async (page) => {
    const zone = await ouvrir(page, "instant");
    await zone.getByLabel("Durée de la pause").selectOption("30");
    await bouton(zone, PAUSE).click();
    const premiere = await attendreCommande(serveur, "pause");
    await avancer(page, serveur, 25 * MIN, TEL);
    await etat(page, PAUSE).getByText(/^Toujours pas de réponse du téléphone/).waitFor();
    await bouton(zone, PAUSE).click();
    await etat(page, PAUSE).getByText("Envoyé, en attente du téléphone…").waitFor();
    assert.equal(await zone.getByRole("alert").count(), 0);
    assert.equal(premiere.status, "cancelled");
    const nouvelle = serveur.derniere("pause");
    assert.equal(nouvelle.status, "pending");
    assert.ok(Date.parse(nouvelle.expires_at) - serveur.maintenant() > 29 * MIN);
    ok("« Mettre en pause » 30 minutes redemandée 25 minutes plus tard : l'ancienne est annulée, la nouvelle dure bien 30 minutes");

    // Le téléphone relève la première au moment du second appui : trop tard pour la remplacer.
    await bouton(zone, LOCK).click();
    const verrou = await attendreCommande(serveur, "lock_now");
    await avancer(page, serveur, 3 * MIN);
    await etat(page, LOCK).getByText(/^Toujours pas de réponse du téléphone/).waitFor();
    serveur.releve(verrou);
    await bouton(zone, LOCK).click();
    await jusqua(() => serveur.lignes("commands", { type: "lock_now" }).length === 2, "second verrouillage");
    await serveur.calme(page);
    assert.equal(verrou.status, "delivered");
    assert.equal(await zone.getByRole("alert").count(), 0);
    ok("relevée au moment du second appui : rien n'est annulé, la nouvelle part quand même, sans message d'erreur");
  });
});

essai("Commande envoyée il y a longtemps : son résultat s'affiche quand même", async () => {
  const serveur = new ServeurRegles();
  serveur.contact(TEL);
  const pause = serveur.commande("pause", { ilYaMs: 40 * MIN, payload: { duration_minutes: 60 } });
  // Relevée une minute avant l'ouverture de la page.
  serveur.commande("lock_now", { ilYaMs: 14 * MIN, statut: "acked", resultat: "screen_locked", relevee: Date.now() - MIN });
  await avecPage(serveur, async (page) => {
    const zone = await ouvrir(page, "instant");
    await etat(page, LOCK).getByText(/^Écran verrouillé (hier )?à \d\d:\d\d\.$/).waitFor();
    ok("exécutée juste avant l'ouverture de la page : son résultat est sous le bouton");
    await etat(page, PAUSE).getByText(/^Toujours pas de réponse du téléphone/).waitFor();
    serveur.repond(pause, "paused");
    await avancer(page, serveur, 10_000);
    await etat(page, "Reprendre").getByText(/^Pause posée à \d\d:\d\d\.$/).waitFor();
    ok("envoyée 40 minutes avant l'ouverture de la page : la réponse du téléphone s'affiche sous le bouton");
  });
});

essai("« Faire sonner » par erreur : l'annuler aussitôt, ou l'arrêter dès que le téléphone l'a reçu", async () => {
  const serveur = new ServeurRegles();
  await avecPage(serveur, async (page) => {
    const zone = await ouvrir(page, "instant");
    await bouton(zone, "Faire sonner").click();
    await zone.getByRole("button", { name: "Annuler : Sonnerie" }).click();
    await etat(page, "Faire sonner").getByText("Commande annulée : le téléphone ne la recevra pas.").waitFor();
    assert.equal(serveur.derniere("ring").status, "cancelled");
    assert.ok(await bouton(zone, "Faire sonner").isEnabled());
    ok("« Annuler » est là tout de suite : le téléphone ne sonnera pas");

    // Reçue, sans compte rendu (réseau perdu juste après) : il sonne peut-être déjà.
    await bouton(zone, "Faire sonner").click();
    await jusqua(() => serveur.derniere("ring").status === "pending", "nouvelle sonnerie demandée");
    serveur.releve(serveur.derniere("ring"));
    await etat(page, "Arrêter la sonnerie").getByText("Reçu par le téléphone, résultat attendu…").waitFor();
    assert.equal(await zone.getByRole("button", { name: /^Annuler/ }).count(), 0);
    await bouton(zone, "Arrêter la sonnerie").click();
    await etat(page, "Arrêter la sonnerie").getByText("Envoyé, en attente du téléphone…").waitFor();
    assert.equal(serveur.derniere("ring_stop").device_id, TEL);
    assert.ok(await bouton(zone, "Arrêter la sonnerie").isDisabled());
    serveur.repond(serveur.derniere("ring_stop"), "ring_stopped");
    await bouton(zone, "Faire sonner").waitFor();
    ok("reçue par le téléphone sans compte rendu : « Arrêter la sonnerie » marche déjà");
  });
});

essai("Ce qui reste toujours visible, et les règles lues avant les appareils", async () => {
  const statut = { ...TABLES.device_status[0], supervision_state: "stopped", perm_device_admin: false };
  const serveur = new ServeurRegles({ tables: { device_status: [statut] } });
  let livrer;
  const livres = new Promise((fin) => { livrer = fin; });
  serveur.retard = (r) => (r.table === "devices" ? livres : 0);
  await avecPage(serveur, async (page) => {
    const zone = await ouvrir(page, "instant");
    await zone.getByText("Lecture des téléphones…").waitFor();
    assert.ok(await bouton(zone, LOCK).isDisabled());
    assert.equal(await zone.getByText("Aucun appareil appairé").count(), 0);
    livrer();
    await zone.getByText(/La supervision est arrêtée sur ce téléphone/).waitFor();
    assert.ok(await bouton(zone, LOCK).isEnabled());
    await bouton(zone, LOCK).click();
    await serveur.calme(page);
    assert.equal(serveur.derniere("lock_now").device_id, TEL);
    ok("règles lues avant les appareils : « Lecture des téléphones… », puis les boutons marchent sans autre geste");

    assert.equal(await zone.locator("details.instant-help").getAttribute("open"), null);
    for (const texte of [/L’appel d’urgence \(112\) n’est jamais bloqué/, /La supervision est arrêtée sur ce téléphone/, /« Verrouiller » ne fera rien pour l’instant/]) {
      assert.ok(await zone.getByText(texte).isVisible(), String(texte));
    }
    assert.ok(!(await zone.getByText(/La pause se termine toute seule/).isVisible()));
    await zone.getByText("En savoir plus sur ces boutons").click();
    assert.ok(await zone.getByText(/La pause se termine toute seule/).isVisible());
    ok("explications repliées ; restent visibles : 112 jamais bloqué, supervision arrêtée, « Verrouiller » sans effet");
  }, { chargee: false });
});

essai("Effacer des commandes : la sélection survit aux nouvelles", async () => {
  const serveur = new ServeurRegles();
  for (let i = 0; i < 6; i++) serveur.commande("message", { ilYaMs: (7 - i) * H, statut: "acked", resultat: "message_shown", payload: { message: `Bonjour ${i}`, level: "normal" } });
  await avecPage(serveur, async (page) => {
    await ouvrir(page, "history");
    const cases = historique(page).locator("ul.alert-list input.row-check");
    assert.equal(await historique(page).getByRole("checkbox").count(), 0);
    await bouton(historique(page), "Sélectionner").click();
    await cases.last().check();
    const zone = await ouvrir(page, "instant");
    await bouton(zone, LOCK).click();
    await serveur.calme(page);
    await ouvrir(page, "history");
    assert.equal(await cases.count(), 7);
    assert.ok(await cases.last().isChecked());
    await cases.last().uncheck();
    assert.equal(await cases.count(), 6);
    ok("la plus ancienne ligne cochée reste affichée et cochée quand une commande arrive");
  });
});

/* ------------------------------------------------------------------------------ 4. Horloges */
essai("Horloge du parent fausse, ou serveur sans public.server_now()", async () => {
  for (const [decalageMs, quoi] of [[12 * MIN, "retarde de 12 minutes"], [-12 * MIN, "avance de 12 minutes"]]) {
    const serveur = new ServeurRegles({ decalageMs });
    serveur.contact(TEL);
    // Une pause minutée dont il reste 5 minutes à l'heure du serveur, et une sonnerie de 20 s.
    serveur.commande("pause", { ilYaMs: 10 * MIN, payload: { duration_minutes: 15 }, statut: "acked", resultat: "paused" });
    serveur.commande("ring", { ilYaMs: 20_000, statut: "acked", resultat: "ringing" });
    await avecPage(serveur, async (page) => {
      const zone = await ouvrir(page, "instant");
      await bouton(zone, "Reprendre").waitFor();
      await bouton(zone, "Arrêter la sonnerie").waitFor();
      await bouton(zone, LOCK).click();
      await etat(page, LOCK).getByText("Envoyé, en attente du téléphone…").waitFor();
      await serveur.calme(page);
      assert.ok(await bouton(zone, LOCK).isDisabled());
      await ouvrir(page, "history");
      assert.equal(await historique(page).locator("ul.alert-list").getByText("Expirée").count(), 0);
      ok(`horloge du parent qui ${quoi} : pause, sonnerie et attente restent justes`);
    });
  }
  for (const [reponse, quoi] of [[{ code: "PGRST202", message: "Could not find the function", statut: 404 }, "fonction absente"], [null, "réponse vide"]]) {
    const serveur = new ServeurRegles({ rpc: reponse ? {} : { server_now: () => null } });
    if (reponse) serveur.refus = (r) => (r.table === "server_now" ? reponse : null);
    await avecPage(serveur, async (page) => {
      const zone = await ouvrir(page, "instant");
      await bouton(zone, LOCK).click();
      serveur.repond(await attendreCommande(serveur, "lock_now"), "screen_locked");
      await etat(page, LOCK).getByText(/^Écran verrouillé à/).waitFor();
      assert.deepEqual(await alerte(page).allInnerTexts(), []);
      ok(`heure du serveur indisponible (${quoi}) : rien d'affiché, la carte marche comme avant`);
    });
  }
});

/* ----------------------------------------------------------------------------- 5. Affichage */
essai("Petits écrans, texte agrandi, écriture de droite à gauche", async () => {
  const tables = {
    devices: [{ ...TABLES.devices[0], label: "Téléphone de Léa", last_seen_at: new Date(Date.now() - 3 * H).toISOString() },
      { ...TABLES.devices[0], id: "d0a1b2c3-0000-4000-8000-0000000000b2", label: "Tablette du salon", last_seen_at: null, enrolled_at: null }],
    device_status: [{ ...TABLES.device_status[0], perm_device_admin: false }],
    screen_time_limits: Object.values(JOURS).map((d) => limite(d, 120)),
  };
  for (const [largeur, hauteur, sens] of [[320, 640, "ltr"], [195, 422, "ltr"], [640, 400, "ltr"], [390, 844, "rtl"], [1280, 800, "ltr"]]) {
    const serveur = new ServeurRegles({ tables });
    serveur.commande("pause", { ilYaMs: 3 * MIN, payload: { duration_minutes: 30 } });
    serveur.commande("ring", { ilYaMs: 5_000, statut: "acked", resultat: "ringing" });
    serveur.refus = (r) => (["time_limits_save", "app_rules", "child_schedules"].includes(r.table) && r.methode !== "GET"
      ? { code: "42501", message: "permission denied", statut: 403 } : null);
    await avecPage(serveur, async (page) => {
      await page.evaluate((dir) => { document.documentElement.dir = dir; }, sens);
      const verifierCartes = async (quoi) => {
        const deborde = await page.evaluate(() => [...document.querySelectorAll(".rules-cols .card:not([open]), .rules-cols .regles-partie[open] > :is(summary, .reglages-corps)")].flatMap((carte) => {
          const cadre = carte.getBoundingClientRect();
          const vue = document.documentElement.clientWidth;
          return [carte, ...carte.querySelectorAll("*")].filter((el) => {
            const b = el.getBoundingClientRect();
            return b.width > 1 && (b.left < Math.max(cadre.left, 0) - 1 || b.right > Math.min(cadre.right, vue) + 1);
          }).map((el) => `${el.tagName.toLowerCase()} « ${(el.textContent ?? "").trim().slice(0, 40)} »`);
        }));
        assert.deepEqual(deborde, [], `${largeur} px ${sens} (${quoi}) : contenu hors de sa carte`);
      };
      // Page repliée : toutes les 9 parties tiennent sans déborder.
      await verifierCartes("repliée");
      // Pause & verrouillage : durée de pause bien entière, boutons >= 40px.
      const zone = await ouvrir(page, "instant");
      await zone.locator("details.instant-help").evaluate((d) => { d.open = true; });
      await verifierCartes("instant");
      const petits = await zone.locator("button:visible, select:visible, summary:visible").evaluateAll((els) =>
        els.filter((el) => el.getBoundingClientRect().height < 40 && !el.closest(".instant-resume") && !el.closest(".regles-partie > summary")).map((el) => el.textContent));
      assert.deepEqual(petits, [], "touches trop petites");
      // Un message d'erreur dans chaque carte : il doit tenir, lui aussi.
      await ouvrir(page, "time");
      await jour(page, "Lun").fill("90");
      await bouton(temps(page), PAR_JOUR).click();
      await verifierCartes("time");
      await ouvrir(page, "categories");
      await categorie(page, "Jeux").locator("input").fill("25");
      await verifierCartes("categories");
      await ouvrir(page, "apps");
      await page.locator(".rule-filters button").first().click();
      await choisir(page.getByRole("combobox", { name: "YouTube Kids" }), "block");
      await serveur.calme(page);
      await verifierCartes("apps");
      await ouvrir(page, "schedules");
      await plannings(page).getByRole("checkbox").first().click();
      await serveur.calme(page);
      await verifierCartes("schedules");
      const coupes = await page.locator(".rules-cols .tbl-wrap").evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth));
      assert.ok(coupes.every((n) => n <= 0), `${largeur} px : tableau coupé de ${coupes} px`);
      if (captures && largeur <= 390) await page.screenshot({ path: join(captures, `affichage-${largeur}-${sens}.png`), fullPage: true });
      ok(`${largeur} × ${hauteur}${sens === "rtl" ? " de droite à gauche" : ""} : rien ne dépasse, explications et messages d'erreur compris`);
    }, { largeur, hauteur });
  }
});

/* ------------------------------------------------------- 6. Demandes du parent (Lot A2) */
essai("Page rangée : 9 parties repliées à l'arrivée, une seule ouverte à la fois, chacune avec son état", async () => {
  const serveur = new ServeurRegles({ tables: { screen_time_limits: [limite(6, 60)] } });
  serveur.commande("lock_now", { ilYaMs: 3 * H, statut: "acked", resultat: "screen_locked" });
  await avecPage(serveur, async (page) => {
    const parties = page.locator(".rules-cols details.regles-partie");
    const ouvertes = () => page.locator(".rules-cols details.regles-partie[open]").evaluateAll((els) => els.map((el) => el.dataset.testid));
    assert.deepEqual(await parties.locator("summary h2").allInnerTexts(), [
      "Pause & verrouillage", "Temps d’écran", "Offrir un bonus", "Plannings", "Règles par application",
      "Règles par catégorie", "Mode vacances & verrous", "Sauvegarde des réglages", "Dernières commandes",
    ]);
    assert.deepEqual(await ouvertes(), []);
    assert.equal(await temps(page).getByPlaceholder("aucune").isVisible(), false);
    const etats = await parties.locator("summary .regles-resume").allInnerTexts();
    assert.ok(etats.every((texte) => texte.trim().length > 0), `une partie sans état : ${JSON.stringify(etats)}`);
    assert.match(etats[0], /^Rien en cours$/);
    assert.match(etats[1], /^Aujourd’hui : /);
    assert.match(etats[3], /^1 planning appliqué$/);
    assert.match(etats[5], /^2 règles$/);
    assert.match(etats[8], /^La dernière commande envoyée au téléphone$/);
    const hauteur = await page.evaluate(() => document.querySelector(".rules-cols").getBoundingClientRect().height);
    if (captures) await page.screenshot({ path: join(captures, "page-rangee-390.png"), fullPage: true });
    ok("9 parties repliées à l'arrivée dans l'ordre du parent, chacune avec son état en une ligne");

    await temps(page).locator("summary").click();
    assert.deepEqual(await ouvertes(), ["regles-time"]);
    await temps(page).getByPlaceholder("aucune").fill("75");
    await verrous(page).locator("summary").click();
    assert.deepEqual(await ouvertes(), ["regles-guards"]);
    await temps(page).locator("summary").click();
    assert.deepEqual(await ouvertes(), ["regles-time"]);
    assert.equal(await temps(page).getByPlaceholder("aucune").inputValue(), "75");
    assert.ok(hauteur < 1200, `page repliée de ${Math.round(hauteur)} px sur un téléphone`);
    ok("accordéon : une seule partie ouverte à la fois, et la saisie non enregistrée est gardée au retour");
  }, { repliee: true });
});

essai("Pause : une durée tapée par le parent", async () => {
  const serveur = new ServeurRegles();
  await avecPage(serveur, async (page) => {
    const zone = await ouvrir(page, "instant");
    await zone.getByLabel("Durée de la pause").selectOption({ label: "Autre durée…" });
    const minutes = zone.getByLabel("Durée en minutes");
    for (const refusee of ["", "0", "1441", "12.5"]) {
      await minutes.fill(refusee);
      await bouton(zone, PAUSE).click();
      await zone.getByRole("alert").getByText("Tapez une durée entre 1 et 1440 minutes. Rien n’a été envoyé.").waitFor();
    }
    await serveur.calme(page);
    assert.equal(serveur.lignes("commands").length, 0);
    ok("durée vide, nulle, de plus de 24 h ou à virgule : c'est dit, et aucune pause ne part (surtout pas une pause sans fin)");

    await minutes.fill("90");
    assert.equal(await zone.getByRole("alert").count(), 0);
    await zone.getByText("soit 1 h 30", { exact: true }).waitFor();
    await bouton(zone, PAUSE).click();
    await etat(page, PAUSE).getByText("Envoyé, en attente du téléphone…").waitFor();
    assert.deepEqual(serveur.derniere("pause").payload, { duration_minutes: 90 });
    serveur.repond(serveur.derniere("pause"), "paused");
    await zone.getByText(/^En pause jusqu’à \d\d:\d\d\.$/).waitFor();
    if (captures) await zone.screenshot({ path: join(captures, "pause-duree-libre-390.png") });
    ok("90 minutes tapées : « soit 1 h 30 », la pause part avec cette durée et sa fin est affichée");
  });
});

essai("« Nouvelles apps » coché d'office, et plus rien de grisé pendant un enregistrement", async () => {
  const serveur = new ServeurRegles();
  await avecPage(serveur, async (page) => {
    const applis = await ouvrir(page, "apps");
    const filtres = applis.locator(".rule-filters button");
    assert.equal(await filtres.count(), 7);
    assert.deepEqual((await filtres.allInnerTexts()).map((n) => n.replace(/\s*\(\d+\)$/, "")),
      ["Toutes", "Libres", "Autorisées", "Toujours autorisées", "Limitées", "Bloquées", "Nouvelles"]);
    const listes = () => applis.getByRole("combobox").count();
    assert.equal(await filtres.last().getAttribute("aria-pressed"), "true");
    assert.equal(await listes(), 1);
    const recherche = applis.getByRole("searchbox");
    await recherche.fill("duolingo");
    assert.equal(await listes(), 0);
    await applis.getByText("Aucune application ne correspond à ces filtres.").waitFor();
    await filtres.first().click();
    await applis.getByRole("combobox", { name: "Duolingo ABC" }).waitFor();
    await recherche.fill("");
    assert.ok(await listes() > 1);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      if (captures) await applis.locator("> .reglages-corps").screenshot({ path: join(captures, `filtres-${width}.png`) });
    }
    ok("Filtre des nouvelles applications par défaut et recherche cumulable");

    // Demande n° 12 : cocher une case grisait une seconde les listes de « Règles par catégorie ».
    let laisserPasser;
    let arrivee;
    const passage = new Promise((fin) => { laisserPasser = fin; });
    const recue = new Promise((fin) => { arrivee = fin; });
    serveur.retard = (r) => {
      if (r.table !== "access_policies" || r.methode === "GET") return 0;
      arrivee();
      return passage;
    };
    await ouvrir(page, "guards");
    const coucher = verrous(page).getByText("Garder l’heure du coucher pendant les vacances").locator("..").locator("input");
    await coucher.click();
    await recue;
    await ouvrir(page, "categories");
    // L'écriture est retenue : tout ce qui se grisait avant se verrait maintenant.
    const grises = await page.locator(".rules-cols details.regles-partie").locator("select, input[type=checkbox], input.saved-field").evaluateAll((els) =>
      els.filter((el) => el.disabled).map((el) => el.getAttribute("aria-label") ?? el.name ?? el.closest("tr, label")?.textContent ?? ""));
    assert.deepEqual(grises, [], "liste, case ou champ grisé pendant l'enregistrement d'une case");
    // Un autre réglage, choisi pendant ce temps, attend son tour et s'enregistre.
    await choisir(categorie(page, "Jeux").locator("select"), "block");
    laisserPasser();
    await serveur.calme(page);
    assert.equal(serveur.ligne("access_policies").vacation_keep_bedtime, false);
    assert.equal(serveur.ligne("app_rules", { target_value: "game" }).action, "block");
    assert.equal(await categorie(page, "Jeux").locator("select").inputValue(), "block");
    ok("case cochée, serveur lent : aucune liste ne se grise ; un autre réglage choisi pendant ce temps s'enregistre aussi");
  });
});

essai("Aucune nouvelle application : la page le dit, et propose de tout voir", async () => {
  const anciennes = TABLES.app_inventory.map((a) => ({ ...a, first_seen_at: new Date(Date.now() - 40 * 24 * H).toISOString() }));
  const serveur = new ServeurRegles({ tables: { app_inventory: anciennes } });
  await avecPage(serveur, async (page) => {
    const applis = await ouvrir(page, "apps");
    await applis.getByText("Aucune nouvelle application depuis 3 jours.").waitFor();
    assert.equal(await applis.getByRole("combobox").count(), 0);
    await bouton(applis, "Voir toutes les applications").click();
    assert.ok(await applis.getByRole("combobox").count() > 1);
    assert.equal(await applis.locator(".rule-filters button").last().getAttribute("aria-pressed") === "true", false);
    ok("aucune application récente : « Aucune nouvelle application depuis 3 jours. », et un bouton montre toutes les applications");
  });
});

essai("Application en attente de validation depuis plus de 3 jours : elle reste sous « Nouvelles apps », et se valide une seule fois", async () => {
  // Tout a été vu il y a 40 jours (première synchro), sauf une application installée 20 jours plus tard :
  // « Bloquer les nouvelles applications » la tient en attente sur le téléphone tant qu'elle n'est pas validée.
  const cible = TABLES.app_inventory.find((a) => !a.is_system);
  const inventaire = TABLES.app_inventory.map((a) => ({ ...a, first_seen_at: new Date(Date.now() - (a === cible ? 20 : 40) * 24 * H).toISOString() }));
  const serveur = new ServeurRegles({ tables: { app_inventory: inventaire, app_rules: [], requests: [] } });
  await avecPage(serveur, async (page) => {
    const applis = await ouvrir(page, "apps");
    const valider = applis.getByRole("button", { name: `Valider la nouvelle application ${cible.app_label}` });
    await valider.waitFor();
    assert.ok(await applis.locator(".rule-filters button").last().getAttribute("aria-pressed") === "true");
    assert.equal(await applis.getByText("Aucune nouvelle application depuis 3 jours.").count(), 0);
    assert.equal(await applis.getByRole("combobox").count(), 1);
    ok("« Nouvelles apps » coché : l'application en attente de validation est listée, même vue il y a 20 jours");

    serveur.retard = () => 300;
    await valider.dblclick();
    await serveur.calme(page);
    const validations = serveur.lignes("requests").filter((r) => r.kind === "unblock_app" && r.payload.package_name === cible.package_name);
    assert.equal(validations.length, 1);
    await applis.getByText("Validée", { exact: false }).first().waitFor();
    ok("double appui sur « Valider » : une seule validation écrite, la ligne le dit");
  });
});

/* ------------------------------------------------------------------- Captures pour le parent */
if (captures) essai("Captures pour le parent", async () => {
  for (const [largeur, hauteur] of [[390, 844], [1280, 800]]) {
    const suffixe = `${largeur}x${hauteur}`;
    const prendre = async (nom, preparer, { cadrer = instant, historique = true } = {}) => {
      const serveur = new ServeurRegles({ tables: { screen_time_limits: [limite(6, 120), limite(0, 120), limite(3, 60)] } });
      if (historique) {
        serveur.commande("pause", { ilYaMs: 20 * H, statut: "acked", resultat: "paused" });
        serveur.commande("resume", { ilYaMs: 19 * H, statut: "acked", resultat: "resumed" });
      }
      serveur.contact(TEL);
      await avecPage(serveur, async (page) => {
        await ouvrir(page, cadrer === temps ? "time" : "instant");
        await preparer(serveur, page);
        await serveur.calme(page);
        await page.mouse.move(0, 0);   // un bouton survolé paraît grisé
        const zone = cadrer(page);
        const cible = await zone.evaluate((el) => el.matches(".regles-partie")) ? zone.locator("> .reglages-corps") : zone;
        await cible.screenshot({ path: join(captures, `parent-${nom}-${suffixe}.png`), animations: "disabled" });
      }, { largeur, hauteur, echelle: 2 });
    };
    await prendre("1-repos", async () => {});
    await prendre("2-en-attente", async (s, page) => {
      await bouton(instant(page), PAUSE).click();
      await etat(page, PAUSE).getByText(/en attente/).waitFor();
    });
    await prendre("3-pause-active", async (s, page) => {
      await instant(page).getByLabel("Durée de la pause").selectOption("30");
      await bouton(instant(page), PAUSE).click();
      await jusqua(() => s.derniere("pause").status === "pending", "pause demandée");
      s.repond(s.derniere("pause"), "paused");
      await bouton(instant(page), "Reprendre").waitFor();
    });
    await prendre("4-sonnerie", async (s, page) => {
      await bouton(instant(page), "Faire sonner").click();
      s.repond(await attendreCommande(s, "ring"), "ringing");
      await bouton(instant(page), "Arrêter la sonnerie").waitFor();
    });
    await prendre("5-message", async (s, page) => {
      const menu = page.locator(".menu-btn");
      if (await menu.isVisible()) await menu.click();
      await page.locator(".nav-label").getByText("Messagerie", { exact: true }).click();
      await page.getByRole("button", { name: "À l’écran, tout de suite" }).click();
      await page.evaluate(() => { window.squelettes = 0; });
      const zone = page.locator(".unified-composer");
      await zone.getByLabel("Écrire un message…").fill("À table !");
      await zone.getByLabel("Sans son").check();
    }, { cadrer: (page) => page.locator(".unified-composer") });
    await prendre("6-limites-par-jour", async () => {}, { cadrer: temps });
    await prendre("7-pause-inconnue", async () => {}, { historique: false });
    await prendre("8-sans-reponse", async (s, page) => {
      await bouton(instant(page), PAUSE).click();
      await etat(page, PAUSE).getByText(/en attente/).waitFor();
      await avancer(page, s, 2 * MIN + 5_000);
      await etat(page, PAUSE).getByText(/Toujours pas de réponse/).waitFor();
    });
    await prendre("9-sonnerie-demandee", async (s, page) => {
      await bouton(instant(page), "Faire sonner").click();
      await instant(page).getByRole("button", { name: "Annuler : Sonnerie" }).waitFor();
    });
    ok(`captures en ${suffixe}`);
  }
});

essai("Note pour Léa sur une catégorie et une application", async () => {
  const serveur = new ServeurRegles();
  await avecPage(serveur, async (page) => {
    await ouvrir(page, "categories");
    const note = categorie(page, "Jeux").getByRole("textbox", { name: /Note pour l’enfant/ });
    assert.equal(await note.getAttribute("maxlength"), "160");
    const jeux = () => serveur.ligne("app_rules", { target_value: "game" });
    const texte = "Après le repas, jusqu’à dimanche.";
    await note.fill(texte);
    await note.blur();
    await jusqua(() => jeux().parent_note === texte, "note de catégorie enregistrée");
    await serveur.calme(page);
    assert.equal(jeux().action, "limit");
    assert.equal(jeux().daily_limit_minutes, 30);
    await fermerPuisRevenir(page, serveur);
    await ouvrir(page, "categories");
    assert.equal(await note.inputValue(), texte);
    await note.fill("");
    await note.blur();
    await jusqua(() => jeux().parent_note === null, "note effacée");
    await serveur.calme(page);
    ok("note relue et effacée sans toucher au quota");
    await ouvrir(page, "apps");
    await page.locator(".rule-filters button").first().click();
    const appli = page.locator(".app-rule-row").filter({ hasText: "Khan" }).locator("textarea");
    await appli.fill("Pour les devoirs");
    await appli.blur();
    await jusqua(() => serveur.ligne("app_rules", { target_value: "org.khanacademy.kids" }).parent_note === "Pour les devoirs",
      "note sur une application toujours autorisée");
    await serveur.calme(page);
    ok("note sur une application, sans la recopier sur la catégorie");
  });
});

essai("« Bravo ! » : le parent choisit, allumé au départ", async () => {
  const serveur = new ServeurRegles();
  await avecPage(serveur, async (page) => {
    await ouvrir(page, "time");
    const bravo = temps(page).getByLabel("Féliciter l’enfant qui s’arrête avant la fin de son temps");
    const politique = () => serveur.ligne("access_policies", { child_id: LEA });
    assert.equal(politique().finish_praise, undefined, "serveur d'avant 0120 : colonne absente");
    assert.ok(await bravo.isChecked(), "allumé quand rien n'est enregistré");
    await temps(page).getByText(/Décoché : ni bouton ni message/).waitFor();
    const limite = politique().daily_limit_minutes;
    await bravo.click();
    await jusqua(() => politique().finish_praise === false, "félicitation éteinte");
    await serveur.calme(page);
    assert.equal(politique().daily_limit_minutes, limite, "les limites ne bougent pas");
    await fermerPuisRevenir(page, serveur);
    await ouvrir(page, "time");
    assert.equal(await bravo.isChecked(), false);
    await bravo.click();
    await jusqua(() => politique().finish_praise === true, "félicitation rallumée");
    await serveur.calme(page);
    ok("interrupteur par enfant : allumé au départ, éteint puis rallumé, relu après rechargement");
  });
});

essai("Catégories sur une ligne, quota à côté du choix", async () => {
  await avecPage(new ServeurRegles(), async (page) => {
    const panneau = await ouvrir(page, "categories");
    for (const width of [1280, 768, 390, 360]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready);
      const lignes = await panneau.locator(".rules-cat tbody tr").evaluateAll((rows) => rows.map((row) => {
        const badge = row.querySelector(".badge");
        const champ = row.querySelector("input")?.getBoundingClientRect();
        const choix = row.querySelector("select").getBoundingClientRect();
        const texte = document.createRange();
        texte.selectNodeContents(badge.lastChild);
        return { nom: badge.innerText, lignes: texte.getClientRects().length,
          aligne: !champ || Math.abs(champ.y - choix.y) < 6 };
      }));
      assert.ok(lignes.length > 3);
      for (const l of lignes) {
        assert.equal(l.lignes, 1, l.nom + " à " + width);
        assert.ok(l.aligne, "Quota de " + l.nom + " à " + width);
      }
      if (captures) await panneau.locator("> .reglages-corps").screenshot({ path: join(captures, `categories-${width}.png`) });
      ok("Catégories et quotas à " + width);
    }
  });
});

essai("Bonus accordé sans retrait", async () => {
  const grant = { id: "bonus", child_id: LEA, grant_date: new Date().toISOString().slice(0, 10), bonus_minutes: 17 };
  await avecPage(new ServeurRegles({ tables: { time_grants: [grant] } }), async (page) => {
    const panneau = await ouvrir(page, "time");
    assert.match(await panneau.getByTestId("time-bonus-today").innerText(), /Limite de base.*17.min de bonus/);
    assert.equal(await panneau.getByRole("button", { name: /Retirer.*bonus/ }).count(), 0);
    for (const width of [390, 360, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const mesure = await panneau.locator("> .reglages-corps").evaluate((corps) => {
        const ligne = corps.querySelector(".time-today-line");
        const valeur = ligne.querySelector(".time-today-value");
        const barre = ligne.querySelector(".meter").getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(valeur);
        const fragments = [...range.getClientRects()];
        const v = valeur.getBoundingClientRect();
        return { fragments: fragments.length, valeur: v.y + v.height / 2, barre: barre.y + barre.height / 2 };
      });
      assert.equal(mesure.fragments, 1, `fraction sur une ligne à ${width}`);
      assert.ok(Math.abs(mesure.valeur - mesure.barre) < 4, `barre sur la ligne des durées à ${width} : ${JSON.stringify(mesure)}`);
      if (captures) await panneau.locator("> .reglages-corps").screenshot({ path: join(captures, `bonus-jour-${width}.png`) });
    }
    ok("Le bonus reste détaillé, la fraction et sa barre ne se coupent pas");
  });
});

essai("Comprendre les choix sur chaque liste", async () => {
  await avecPage(new ServeurRegles(), async (page) => {
    for (const id of ["apps", "categories"]) {
      const panneau = await ouvrir(page, id);
      const guide = bouton(panneau, "Comprendre les choix");
      assert.equal(await guide.count(), 1);
      await guide.click();
      assert.equal(await guide.getAttribute("aria-expanded"), "true");
      const lignes = panneau.locator(".rule-guide tbody tr");
      assert.equal(await lignes.count(), id === "apps" ? 5 : 4);
      const liste = panneau.locator(".rule-cell select").first();
      const description = panneau.locator(".rule-description").first();
      assert.equal(await liste.getAttribute("aria-describedby"), await description.getAttribute("id"));
      const awaited = await description.innerText();
      assert.ok((await lignes.allInnerTexts()).some((texte) => texte.includes(awaited)));
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 844 });
        if (captures) await capturerPage(page, join(captures, `guide-${id}-${width}.png`));
      }
      await guide.click();
      await choisir(liste, "block");
      assert.match(await description.innerText(), /bloqu/i);
    }
    ok("Descriptions reliées, tableau et changement de choix");
  });
});

/**
 * Positions de départ, une fois la page posée après un changement de largeur : trois lectures de suite
 * identiques, 5 s au plus. Vu une fois en CI le 01/01/2027, jamais reproduit en local, cause inconnue :
 * à 390 px, la première lecture était 177 px trop basse. Si cela revient, le journal donne les mesures.
 */
async function positionsPosees(page, lire, largeur) {
  const debut = Date.now();
  let derniere = await lire();
  for (let egales = 1; egales < 3;) {
    assert.ok(Date.now() - debut < 5000, `à ${largeur} px, la page bouge encore après 5 s`);
    await new Promise((r) => setTimeout(r, 50));
    const lue = await lire();
    if (JSON.stringify(lue) === JSON.stringify(derniere)) { egales++; continue; }
    const blocs = await page.evaluate(() => [...document.querySelectorAll("main > *, .topbar")].map((el) =>
      `${el.className || el.tagName}:${Math.round(el.getBoundingClientRect().height)}`).join(" "));
    console.log(`À ${largeur} px, page pas encore posée après ${Date.now() - debut} ms : ${derniere[1][1]} puis ${lue[1][1]} (${blocs})`);
    egales = 1;
    derniere = lue;
  }
  return derniere;
}

essai("La carte ouverte reste dans sa rangée", async () => {
  await avecPage(new ServeurRegles(), async (page) => {
    for (const width of [1280, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const positions = () => page.locator(".rules-cols > details > summary").evaluateAll((els) =>
        els.map((el) => { const b = el.getBoundingClientRect(); return [b.x, b.y + scrollY, b.bottom + scrollY]; }));
      const avant = await positionsPosees(page, positions, width);
      const carte = await ouvrir(page, "time");
      const apres = await positions();
      assert.deepEqual(apres[1].slice(0, 2), avant[1].slice(0, 2));
      const panneau = await carte.locator("> .reglages-corps").evaluate((el) => {
        const b = el.getBoundingClientRect();
        return [b.y + scrollY, b.bottom + scrollY, b.width];
      });
      const suivante = width === 1280 ? 4 : width === 1024 ? 3 : 2;
      assert.ok(panneau[0] >= apres[1][2] && panneau[1] <= apres[suivante][1]);
      assert.ok(panneau[2] >= (await page.locator(".rules-cols").boundingBox()).width - 4);
      if (captures) await capturerPage(page, join(captures, `rangee-${width}.png`));
      await carte.locator("> summary").click();
      assert.equal(await carte.getAttribute("open"), null);
      ok("Carte fixe et panneau sous sa rangée à " + width);
    }
  });
});

essai("Bonus ciblé par catégorie et application", async () => {
  const serveur = new ServeurRegles();
  const jeux = serveur.tables.app_inventory.filter((a) => a.category === "game");
  serveur.tables.app_inventory.push({ ...jeux[0], id: "doublon" }, { ...jeux[0], id: "retire", package_name: "retire", removed_at: serveur.heure() });
  await avecPage(serveur, async (page) => {
    assert.equal(await page.getByTestId("regles-bonus").count(), 1);
    const zone = await ouvrir(page, "bonus");
    const cible = zone.getByLabel("Pour", { exact: true });
    assert.equal(await cible.inputValue(), "all");
    assert.match(await zone.innerText(), /\+ 15 min sur toutes les limites aujourd’hui/);
    const champs = await zone.locator(".inline").evaluate((ligne) => {
      const labels = [...ligne.querySelectorAll(":scope > label")].map((el) => el.getBoundingClientRect());
      const controle = [...ligne.querySelectorAll("input, select")].map((el) => el.getBoundingClientRect());
      const unite = ligne.querySelector(".unit-field").lastChild;
      const range = document.createRange();
      range.selectNode(unite);
      const u = range.getBoundingClientRect();
      return { labels: labels.map((b) => b.y), controles: controle.map((b) => b.y), unite: [u.y, u.bottom], champ: [controle[0].y, controle[0].bottom] };
    });
    assert.ok(Math.abs(champs.labels[0] - champs.labels[1]) < 2, "libellés du bonus sur la même ligne de base");
    assert.ok(Math.abs(champs.controles[0] - champs.controles[1]) < 2, "champs du bonus alignés");
    assert.ok(champs.unite[0] >= champs.champ[0] && champs.unite[1] <= champs.champ[1], "unité à côté du champ");
    await cible.selectOption("category");
    await zone.getByLabel("Catégorie", { exact: true }).selectOption("game");
    await zone.getByLabel("Durée", { exact: true }).fill("17");
    await bouton(zone, "Offrir").click();
    await serveur.calme(page);
    assert.deepEqual(serveur.tables.time_grants.map((g) => g.scope_package).sort(), jeux.map((a) => a.package_name).sort());
    await cible.selectOption("apps");
    await zone.getByRole("searchbox").fill("duolingo");
    await zone.getByRole("checkbox", { name: /Duolingo/ }).check();
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      if (captures) await capturerPage(page, join(captures, `bonus-cible-${width}.png`));
    }
    await bouton(zone, "Offrir").click();
    await serveur.calme(page);
    assert.equal(serveur.tables.time_grants.at(-1).scope_package, "com.duolingo");
    const apps = await ouvrir(page, "apps");
    await apps.locator(".rule-filters button").first().click();
    await apps.getByRole("searchbox").fill("duolingo");
    assert.match(await apps.locator(".app-rule-row", { hasText: "Duolingo" }).innerText(), /17.min de bonus/);
    ok("Bonus ciblés sans doublon et visibles par application");
  });
});

essai("Commandes groupées avec filtre par type", async () => {
  const s = new ServeurRegles();
  s.commande("pause", { ilYaMs: 25 * H, statut: "acked", resultat: "paused" });
  s.commande("lock_now", { statut: "acked", resultat: "screen_locked" });
  await avecPage(s, async (page) => {
    const panneau = await ouvrir(page, "history");
    assert.equal(await panneau.locator(".alerts-day-head").count(), 2);
    assert.equal(await panneau.locator(".alert-item").count(), 2);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      if (captures) await capturerPage(page, join(captures, `commandes-${width}.png`));
    }
    await panneau.locator(".rule-filters button").last().click();
    assert.equal(await panneau.locator(".alert-item").count(), 1);
    ok("Deux jours puis un seul type de commande");
  });
});

// `node e2e/regles.mjs Pause` : seulement les essais dont le nom contient « Pause ».
const choisis = essais.filter((e) => e.nom.includes(process.argv[2] ?? ""));
const rates = [];
async function derouler() {
  for (let suivant = choisis.shift(); suivant; suivant = choisis.shift()) {
    const { nom, faire } = suivant;
    const lignes = [`— ${nom}`];
    let minuterie;
    const tropLong = new Promise((_, rater) => { minuterie = setTimeout(() => rater(new Error("essai bloqué depuis 2 minutes")), 120_000); });
    try {
      await Promise.race([journal.run(lignes, faire), tropLong]);
    } catch (e) {
      rates.push(nom);
      lignes.push(`  ✗ ${e.stack}`);
    }
    clearTimeout(minuterie);
    console.log(lignes.join("\n"));
  }
}
try {
  await Promise.all(Array.from({ length: 4 }, derouler));
} finally {
  await browser.close();
  await new Promise((fin) => server.httpServer.close(fin));
  rmSync(outDir, { recursive: true, force: true });
}
if (rates.length > 0) {
  console.error(`\n✗ ${rates.length} essai(s) en échec : ${rates.join(" ; ")}`);
  process.exit(1);
}
console.log(`\n✓ page « Règles d'accès » : ${reussis} contrôles réussis`);
