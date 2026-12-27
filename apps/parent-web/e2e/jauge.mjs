/* =============================================================================
   Jauge de la base (migration 0111) : « Place utilisée sur le serveur », dans
   Réglages → « À propos », essayée dans un vrai navigateur.
                                        npm run e2e:tous -- jauge
                               un seul thème : node e2e/jauge.mjs "attention"
   Un cas par constat :
     - la ligne simple « 82 Mo sur 500 Mo », le détail de la famille, rien dans l'en-tête ;
     - à 70 % : une ligne « à surveiller » dans l'en-tête, partie ouverte ou fermée, et la
       phrase qui dit quoi faire ; à 85 % : l'alerte ; la jauge se relit avec la page ;
     - un serveur qui n'a pas encore la fonction : rien ne s'affiche, aucune erreur ;
     - une lecture en échec : une phrase neutre, jamais une erreur ni un chiffre inventé ;
     - rien ne dépasse de l'écran (téléphone, texte à 200 %, base qui déborde).
   Chaque cas a sa page et son serveur simulé. Données 100 % fictives (famille DURAND,
   enfant Léa), aucun accès réseau réel.
   ============================================================================= */
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { creerServeur, demarrer, jusquA, pause } from "./lib/console-simulee.mjs";
import { ouvrirReglages, PARTIES } from "./lib/reglages.mjs";
import { TABLES } from "./fixtures.mjs";

const FAM = TABLES.families[0].id;
const MO = 1024 * 1024;
const ORDINATEUR = { width: 1280, height: 800 };
const TELEPHONE = { width: 390, height: 844 };

/** Ce que rend public.database_usage : base de `mo` Mo sur 500, parts de la famille en Mo. */
const mesure = (mo, famille = { locations: 12, sos_photos: 3, web: 0.4, messages: 0 }) => ({
  database_bytes: Math.round(mo * MO), limit_bytes: 500 * MO, measured_at: new Date().toISOString(),
  family: Object.fromEntries(Object.entries(famille).map(([k, v]) => [k, Math.round(v * MO)])),
});
/** Le serveur répond cette taille, que l'essai peut changer avant une relecture. */
const avecJauge = (mo) => (s) => { s.jauge = mo; s.rpc.database_usage = () => mesure(s.jauge); };

const app = await demarrer({ nom: "jauge", port: 4197 });
const demande = (process.argv[2] ?? "").toLowerCase();
const lesCas = [];
const echecs = [];

/** Déclare un cas ; `regler` prépare le serveur AVANT l'ouverture de la page. */
function cas(nom, regler, essai, options = {}) {
  if (!demande || nom.toLowerCase().includes(demande)) lesCas.push({ nom, regler, essai, options });
}
async function jouer({ nom, regler, essai, options }) {
  const serveur = creerServeur();
  regler(serveur);
  let ouverte = null;
  try {
    ouverte = await app.ouvrir(serveur, "settings", { taille: ORDINATEUR, ...options });
    await essai({ s: serveur, page: ouverte.page });
    egal(ouverte.erreurs.join(" | "), "", "aucune erreur dans la page");
    console.log(`✓ ${nom}`);
  } catch (e) {
    echecs.push(nom);
    console.log(`✗ ${nom}\n    ${String(e?.message ?? e).split("\n").slice(0, 4).join("\n    ")}`);
    if (ouverte) await ouverte.page.screenshot({ path: join(app.captures, `echec-${echecs.length}.png`), fullPage: true }).catch(() => {});
  } finally {
    await ouverte?.fermer();
  }
}

function verifier(condition, quoi) { if (!condition) throw new Error(quoi); }
function egal(obtenu, attendu, quoi) {
  const [a, b] = [JSON.stringify(obtenu), JSON.stringify(attendu)];
  if (a !== b) throw new Error(`${quoi} : attendu ${b}, obtenu ${a}`);
}
const capture = (page, nom) => page.screenshot({ path: join(app.captures, `${nom}.png`), fullPage: true });
async function repos(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await pause(60);
}

const aPropos = (page) => page.getByTestId("reglages-a-propos");
const enTete = (page) => aPropos(page).locator(":scope > summary");
const jauge = (page) => page.getByTestId("server-space");
const texte = async (l) => (await l.textContent()).replace(/\s+/g, " ").trim();
/** Lectures de la jauge reçues par le serveur. */
const lectures = (s) => s.recues("RPC database_usage");
/**
 * Le parent revient sur l'onglet : l'application parent se relit, comme après « Actualiser »
 * (qui attend d'abord le relevé du téléphone), et la jauge avec elle.
 */
async function actualiser(page, s) {
  const avant = lectures(s).length;
  await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await jusquA(() => lectures(s).length > avant, "la jauge n'est pas relue quand l'application parent se relit");
  await repos(page);
}
/** Rien ne dépasse de l'écran, en largeur. */
async function sansDebordement(page, quoi) {
  const [contenu, ecran] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  verifier(contenu <= ecran + 1, `${quoi} : la page dépasse de l'écran (${contenu} > ${ecran})`);
  const dehors = await jauge(page).evaluate((bloc) => {
    const cadre = bloc.getBoundingClientRect();
    return [...bloc.querySelectorAll("*")].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && (r.left < cadre.left - 1 || r.right > cadre.right + 1);
    }).map((el) => el.className || el.tagName);
  });
  egal(dehors, [], `${quoi} : rien ne sort du bloc de la jauge`);
}
/** Les six parties de Réglages sont là, dans l'ordre. */
async function sixParties(page) {
  const ids = await page.locator("details.reglages-partie").evaluateAll((d) => d.map((x) => x.dataset.testid.replace("reglages-", "")));
  egal(ids, PARTIES, "les six parties de Réglages");
}

cas("Il reste de la place : la ligne simple, le détail de la famille, rien dans l'en-tête", avecJauge(82.9), async ({ s, page }) => {
  await jusquA(() => lectures(s).length >= 1, "la jauge n'est pas lue à l'arrivée sur Réglages");
  await repos(page);
  egal(lectures(s)[0].corps, { p_family: FAM }, "la lecture ne porte que sur la famille affichée");
  await sixParties(page);
  // Partie fermée : la version, et rien sur la place tant qu'il en reste.
  verifier(!(await aPropos(page).evaluate((d) => d.open)), "« À propos » devrait être fermée à l'arrivée");
  egal(await enTete(page).locator('[data-testid^="etat-db_"]').count(), 0, "aucune ligne d'état tant qu'il reste de la place");

  await ouvrirReglages(page, "a-propos");
  egal(await texte(jauge(page).getByRole("heading", { level: 3 })), "Place sur le serveur", "titre du bloc");
  egal(await texte(page.getByTestId("server-space-line")), "Place utilisée sur le serveur : 82 Mo sur 500 Mo", "la ligne simple");
  egal(await texte(page.getByTestId("server-space-ok")), "Il reste largement de la place : rien à faire.", "l'état, en toutes lettres");
  verifier(await page.getByTestId("server-space-ok").locator("svg").count() === 1, "l'état a son icône (jamais la couleur seule)");
  egal(await page.getByTestId("server-space-advice").count(), 0, "pas de conseil tant qu'il reste de la place");
  // La barre n'est qu'une image de la phrase : 82,9 Mo sur 500, soit un sixième.
  const barre = page.getByTestId("server-space-bar");
  egal(await barre.getAttribute("aria-hidden"), "true", "la barre est cachée aux lecteurs d'écran (la phrase dit tout)");
  const part = await barre.evaluate((b) => b.firstElementChild.getBoundingClientRect().width / b.getBoundingClientRect().width);
  verifier(part > 0.15 && part < 0.18, `la barre devrait être remplie à 17 % environ : ${Math.round(part * 100)} %`);
  // Détail : la famille seulement, en estimations.
  egal(await texte(jauge(page).getByRole("heading", { level: 4 })), "Ce que votre famille y garde, à peu près", "titre du détail");
  egal(await jauge(page).getByRole("listitem").evaluateAll((li) => li.map((x) => x.textContent.replace(/\s+/g, " ").trim())),
    ["Positions12 Mo", "Photos des SOS3 Mo", "Journal des sitesmoins de 1 Mo", "Messagesrien"], "les quatre historiques de la famille");
  const note = await texte(jauge(page).locator(".settings-hint"));
  verifier(note.startsWith("500 Mo : la place offerte par l’hébergeur") && note.includes("pas une garantie")
    && note.includes("ces chiffres ne baissent pas toujours") && note.includes("garde la place libérée")
    && note.includes("cessent de monter"), `la note dit ce que vaut la limite, et ce qu'un effacement change vraiment : ${note}`);
  egal(await aPropos(page).getByRole("alert").count(), 0, "aucune alerte");
  await sansDebordement(page, "ordinateur");
  await capture(page, "jauge-ok");
});

cas("Attention à 70 %, alerte à 85 % : l'en-tête le dit, partie fermée ou ouverte, et la jauge se relit", avecJauge(360), async ({ s, page }) => {
  await jusquA(() => lectures(s).length >= 1, "la jauge n'est pas lue");
  await repos(page);
  // Partie FERMÉE : la ligne se voit sans rien ouvrir.
  const ligne = enTete(page).getByTestId("etat-db_attention");
  await ligne.waitFor();
  egal(await texte(ligne), "Place sur le serveur : 72 % utilisés, à surveiller", "ligne d'état à 72 %");
  verifier(await ligne.evaluate((el) => el.classList.contains("ton-attention")) && await ligne.locator("svg").count() === 1,
    "la ligne « à surveiller » a son propre aspect et une icône");
  egal(await enTete(page).getByTestId("etat-db_alert").count(), 0, "pas d'alerte à 72 %");
  await capture(page, "jauge-attention-fermee");

  await ouvrirReglages(page, "a-propos");
  await ligne.waitFor();   // ouverte : la ligne reste dans l'en-tête
  egal(await texte(page.getByTestId("server-space-line")), "Place utilisée sur le serveur : 360 Mo sur 500 Mo", "la ligne simple");
  egal(await texte(page.getByTestId("server-space-attention")), "72 % de la place sont utilisés : à surveiller.", "l'état, en toutes lettres");
  const conseil = await texte(page.getByTestId("server-space-advice"));
  verifier(conseil.includes("réduisez la durée de conservation des positions") && conseil.includes("page « Localisation »")
    && conseil.includes("effacez un historique") && conseil.includes("« Tout effacer… »"), `la phrase dit quoi faire : ${conseil}`);
  await capture(page, "jauge-attention");

  // La base grossit : 430 Mo, soit 86 %.
  s.jauge = 430;
  await actualiser(page, s);
  const alerte = enTete(page).getByTestId("etat-db_alert");
  await alerte.waitFor();
  egal(await texte(alerte), "Place sur le serveur : 86 % utilisés, presque plein", "ligne d'état à 86 %");
  verifier(await alerte.evaluate((el) => el.classList.contains("ton-alerte")), "à 85 %, la ligne est une alerte");
  egal(await enTete(page).getByTestId("etat-db_attention").count(), 0, "une seule ligne sur la place");
  egal(await texte(page.getByTestId("server-space-line")), "Place utilisée sur le serveur : 430 Mo sur 500 Mo", "la ligne simple, relue");
  const plein = await texte(page.getByTestId("server-space-alert"));
  verifier(plein.startsWith("86 % de la place sont utilisés : le serveur est presque plein."), `l'alerte, en toutes lettres : ${plein}`);
  verifier(await page.getByTestId("server-space-advice").isVisible(), "le conseil reste affiché en alerte");
  verifier(await page.getByTestId("server-space-bar").evaluate((b) => b.classList.contains("level-alert")), "la barre suit le niveau");
  await capture(page, "jauge-alerte");

  // Juste sous les seuils : 424,99 Mo reste « à surveiller » (84 %), 349,99 Mo ne dit plus rien.
  s.jauge = 424.99;
  await actualiser(page, s);
  egal(await texte(enTete(page).getByTestId("etat-db_attention")), "Place sur le serveur : 84 % utilisés, à surveiller", "84 % : pas encore l'alerte");
  s.jauge = 349.99;
  await actualiser(page, s);
  egal(await enTete(page).locator('[data-testid^="etat-db_"]').count(), 0, "69 % : plus aucune ligne dans l'en-tête");
  egal(await texte(page.getByTestId("server-space-line")), "Place utilisée sur le serveur : 349 Mo sur 500 Mo", "les Mo ne sont jamais arrondis vers le haut");
  egal(await page.getByTestId("server-space-advice").count(), 0, "plus de conseil");
});

cas("Serveur pas encore à jour : la fonction manque, rien ne s'affiche et rien n'est en erreur", (s) => {
  s.refuser("RPC database_usage", { statut: 404, code: "PGRST202", message: "Could not find the function public.database_usage(p_family) in the schema cache" });
}, async ({ s, page }) => {
  await jusquA(() => lectures(s).length >= 1, "la jauge n'est pas demandée");
  await repos(page);
  await ouvrirReglages(page, "a-propos");
  await sixParties(page);
  egal(await jauge(page).count(), 0, "aucun bloc « Place sur le serveur »");
  egal(await enTete(page).locator('[data-testid^="etat-db_"]').count(), 0, "aucune ligne d'état");
  egal(await aPropos(page).getByRole("alert").count() + await aPropos(page).locator(".msg.error").count(), 0, "aucune erreur affichée au parent");
  verifier(await page.getByTestId("settings-console-version").isVisible(), "la version est toujours là");
  verifier(!(await texte(aPropos(page))).includes("Place"), "« À propos » ne parle pas de la place");
  // Une relecture redemande, toujours sans rien montrer.
  await actualiser(page, s);
  egal(await jauge(page).count(), 0, "toujours aucun bloc après une relecture");
});

for (const [quoi, regler] of [
  ["fonction inconnue de la base (42883)", (s) => s.refuser("RPC database_usage", { statut: 404, code: "42883", message: "function public.database_usage(uuid) does not exist" })],
  ["compte qui n'est pas un adulte de la famille (42501)", (s) => s.refuser("RPC database_usage", { statut: 403, code: "42501", message: "place sur le serveur : réservée aux adultes de la famille" })],
  ["réponse vide", () => {}],
  ["réponse d'un autre format", (s) => { s.rpc.database_usage = () => ({ database_bytes: "82", limit_bytes: null }); }],
]) {
  cas(`Pas de jauge, sans erreur : ${quoi}`, regler, async ({ s, page }) => {
    await jusquA(() => lectures(s).length >= 1, "la jauge n'est pas demandée");
    await repos(page);
    await ouvrirReglages(page, "a-propos");
    egal(await jauge(page).count(), 0, "aucun bloc « Place sur le serveur »");
    egal(await enTete(page).locator('[data-testid^="etat-db_"]').count(), 0, "aucune ligne d'état");
    egal(await aPropos(page).getByRole("alert").count() + await aPropos(page).locator(".msg.error").count(), 0, "aucune erreur affichée au parent");
  });
}

cas("Lecture en échec : une phrase neutre, puis la mesure ; une panne ensuite garde la dernière mesure", (s) => {
  avecJauge(82.9)(s);
  s.panne = s.refuser("RPC database_usage", { statut: 503, message: "indisponible" });
}, async ({ s, page }) => {
  await jusquA(() => lectures(s).length >= 1, "la jauge n'est pas demandée");
  await repos(page);
  await ouvrirReglages(page, "a-propos");
  egal(await texte(page.getByTestId("server-space-unread")), "Place utilisée sur le serveur : pas lue pour l’instant.", "phrase neutre");
  egal(await page.getByTestId("server-space-line").count(), 0, "aucun chiffre sans mesure");
  egal(await enTete(page).locator('[data-testid^="etat-db_"]').count(), 0, "aucune ligne d'état sans mesure");
  egal(await aPropos(page).getByRole("alert").count() + await aPropos(page).locator(".msg.error").count(), 0, "ce n'est pas une erreur du parent");

  s.panne.retirer();
  await actualiser(page, s);
  egal(await texte(page.getByTestId("server-space-line")), "Place utilisée sur le serveur : 82 Mo sur 500 Mo", "la mesure arrive");
  egal(await page.getByTestId("server-space-unread").count(), 0, "la phrase neutre a disparu");

  // Nouvelle panne : la dernière mesure reste, plutôt qu'un bloc qui clignote.
  s.jauge = 300;
  s.refuser("RPC database_usage", { statut: 503, message: "indisponible" });
  await actualiser(page, s);
  egal(await texte(page.getByTestId("server-space-line")), "Place utilisée sur le serveur : 82 Mo sur 500 Mo", "la dernière mesure reste affichée");
});

cas("Base qui déborde : la barre reste dans son cadre, sur téléphone", avecJauge(512.5), async ({ s, page }) => {
  await jusquA(() => lectures(s).length >= 1, "la jauge n'est pas lue");
  await repos(page);
  await ouvrirReglages(page, "a-propos");
  egal(await texte(page.getByTestId("server-space-line")), "Place utilisée sur le serveur : 512 Mo sur 500 Mo", "la ligne dit la mesure telle qu'elle est");
  // Limite dépassée : l'écran ne dit plus « presque plein ».
  egal(await texte(enTete(page).getByTestId("etat-db_full")), "Place sur le serveur : limite dépassée (102 %)", "ligne d'état");
  egal(await enTete(page).getByTestId("etat-db_alert").count(), 0, "une seule ligne sur la place");
  const depassee = await texte(page.getByTestId("server-space-alert"));
  verifier(depassee.startsWith("La limite est dépassée (102 % utilisés)") && depassee.includes("Libérez de la place sans attendre."),
    `l'alerte, en toutes lettres : ${depassee}`);
  verifier(await page.getByTestId("server-space-advice").isVisible(), "le conseil est affiché");
  // « 512 Mo » ne se coupe pas entre le nombre et l'unité.
  verifier((await page.getByTestId("server-space-line").textContent()).includes("512\u00A0Mo sur 500\u00A0Mo"), "espace insécable entre le nombre et « Mo »");
  const part = await page.getByTestId("server-space-bar").evaluate((b) => b.firstElementChild.getBoundingClientRect().width / b.getBoundingClientRect().width);
  verifier(part > 0.97 && part <= 1.001, `la barre devrait être pleine, sans dépasser : ${part}`);
  await sansDebordement(page, "téléphone");
  await capture(page, "jauge-telephone-pleine");
}, { taille: TELEPHONE });

cas("Texte agrandi à 200 % sur un téléphone : rien ne dépasse de l'écran", avecJauge(360), async ({ s, page }) => {
  await jusquA(() => lectures(s).length >= 1, "la jauge n'est pas lue");
  await repos(page);
  await ouvrirReglages(page, "a-propos");
  await page.getByTestId("server-space-advice").waitFor();
  await sansDebordement(page, "texte à 200 %");
  // Chaque historique tient dans le bloc : le nom et la taille passent à la ligne s'il le faut.
  egal(await jauge(page).getByRole("listitem").count(), 4, "les quatre historiques");
  await capture(page, "jauge-200-pourcent");
}, { taille: { width: 195, height: 422 } });

const enMemeTemps = Math.max(1, Math.min(4, availableParallelism()));
const total = lesCas.length;
await Promise.all(Array.from({ length: enMemeTemps }, async () => {
  for (let c = lesCas.shift(); c; c = lesCas.shift()) await jouer(c);
}));
await app.arreter();
if (!total || echecs.length) {
  console.log(total ? `\n✗ jauge : ${echecs.length} cas en échec sur ${total}` : `\n✗ aucun cas ne contient « ${demande} »`);
  process.exit(1);
}
console.log(`\n✓ jauge : ${total} cas réussis`);
