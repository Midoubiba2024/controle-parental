/* =============================================================================
   Accueil « état d'un coup d'œil », enfants côte à côte (n° 28) et « Qui est où »
   (n° 29), dans un vrai navigateur.          node e2e/accueil.mjs "Qui est où"
   Un cas par promesse :
     - « Tout va bien » seulement quand TOUT a été lu et qu'il n'y a rien ; jamais
       pendant une lecture, ni après un échec ;
     - chaque chose à regarder mène à sa page ; un SOS en cours passe avant tout ;
     - un enfant : pas de cartes ; deux ou trois : une carte chacun, avec les mêmes
       chiffres que les tuiles, lectures groupées ; un appui choisit l'enfant ;
     - « Qui est où » : à partir de deux enfants, aucune demande de position ;
       position ancienne dite, partage coupé ou en pause : aucun point, la raison.
   Serveur simulé, données 100 % fictives (famille DURAND, Léa et Tom, plus Zoé).
   ============================================================================= */
import { join } from "node:path";
import { creerServeur, demarrer, jusquA } from "./lib/console-simulee.mjs";
import { capturerPage } from "./lib/capture-page.mjs";
import { TABLES, dayKey } from "./fixtures.mjs";

const FAM = TABLES.families[0].id;
const LEA = TABLES.children[0];
const MIN = 60_000, H = 60 * MIN;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const ORDINATEUR = { width: 1280, height: 900 };
const propre = (x) => x.replace(/\s+/g, " ").trim();
const egal = (a, b, quoi) => { if (a !== b) throw new Error(`${quoi} : « ${a} » au lieu de « ${b} »`); };
const vrai = (v, quoi) => { if (!v) throw new Error(quoi); };

/** Aucune demande en attente : la famille fictive n'a alors rien à regarder. */
const calme = (t) => { t.requests = []; };

/** Un autre enfant de la famille, avec son téléphone, son temps d'écran et sa position. */
function ajouter(t, nom, n, { batterie = 58, position = 10 * MIN, minutes = 95 } = {}) {
  const child = `c0a1b2c3-0000-4000-8000-0000000001${n}`, dev = `d0a1b2c3-0000-4000-8000-0000000001${n}`;
  t.children.push({ ...LEA, id: child, display_name: nom, age_profile: "preteen", created_at: ago((20 - n) * 24 * H) });
  t.devices.push({ ...t.devices[0], id: dev, child_id: child, label: `Téléphone de ${nom}` });
  t.device_status.push({ ...t.device_status[0], id: `s-${n}`, device_id: dev, child_id: child, battery_level: batterie,
    captured_at: ago(3 * MIN), created_at: ago(3 * MIN) });
  t.usage_daily.push({ id: `u-${nom}`, child_id: child, device_id: dev, day: dayKey(0), package_name: "com.exemple.jeu",
    app_label: "Jeu Exemple", category: "game", total_foreground_ms: minutes * MIN, launch_count: 3, last_used_at: ago(H) });
  t.access_policies.push({ ...t.access_policies[0], id: `pol-${n}`, child_id: child, daily_limit_minutes: 60 });
  t.location_settings.push({ ...t.location_settings[0], id: `ls-${n}`, child_id: child });
  if (position != null) t.location_fixes.push({ id: `fix-${nom}`, child_id: child, device_id: dev, captured_at: ago(position),
    latitude: 45.7812, longitude: 4.8616, accuracy_m: 24, source: "periodic", battery_level: batterie });
  return { child, dev };
}
/** Les lignes d'état de la fixture n'ont pas de date d'arrivée. */
const avecArrivee = (t) => { for (const s of t.device_status) s.created_at ??= s.captured_at; };
const deux = (t) => { calme(t); avecArrivee(t); ajouter(t, "Tom", 1); };

const app = await demarrer({ nom: "accueil", port: 4199 });
const demande = (process.argv[2] ?? "").toLowerCase();
const echecs = [];

async function essai(nom, preparer, jouer, { vue = "overview", taille, avant } = {}) {
  if (demande && !nom.toLowerCase().includes(demande)) return;
  let ouverte = null;
  try {
    const serveur = creerServeur((t) => { avecArrivee(t); preparer?.(t); });
    avant?.(serveur);
    ouverte = await app.ouvrir(serveur, vue, { taille });
    await jouer({ s: serveur, page: ouverte.page });
    egal(ouverte.erreurs.join(" | "), "", "aucune erreur dans la page");
    console.log(`✓ ${nom}`);
  } catch (e) {
    echecs.push(nom);
    console.log(`✗ ${nom}\n  ${e.message.split("\n").slice(0, 6).join("\n  ")}`);
    await ouverte?.page.screenshot({ path: join(app.captures, `echec-${echecs.length}.png`), fullPage: true }).catch(() => {});
  } finally {
    await ouverte?.fermer();
  }
}

const etat = (page) => page.getByTestId("glance");
const titre = async (page) => propre(await etat(page).locator("h2").innerText());
async function attendreTitre(page, texte) {
  let lu = "";
  await jusquA(async () => (lu = await titre(page).catch(() => "")) === texte, "titre").catch(() => { throw new Error(`titre attendu « ${texte} », lu « ${lu} »`); });
}
const ligne = (page, motif) => etat(page).getByRole("button", { name: motif });
const cartes = (page) => page.getByTestId("kid-card");

/* ------------------------------ État de l'accueil ------------------------------ */

await essai("Un seul enfant, rien à regarder : « Tout va bien », sans cartes", calme, async ({ page }) => {
  await attendreTitre(page, "Tout va bien");
  egal(await cartes(page).count(), 0, "cartes d'enfants");
});

await essai("Demandes en attente : une chose à regarder, qui mène aux demandes", null, async ({ page }) => {
  await attendreTitre(page, "1 chose à regarder");
  await ligne(page, /2 demandes de Léa attendent une réponse/).click();
  await page.locator("h1", { hasText: "Demandes" }).waitFor();
});

await essai("Muet, protection coupée, batterie très faible, alerte non lue : chacune avec son lien", (t) => {
  calme(t);
  t.device_status[0] = { ...t.device_status[0], perm_location: false, battery_level: 9, perm_ever_granted: ["perm_location"] };
  t.device_status.push({ ...t.device_status[0], id: "s0", perm_location: true, captured_at: ago(2 * H), created_at: ago(2 * H) });
  t.parent_alerts[4] = { ...t.parent_alerts[4], parent_alert_reads: [] };   // « pas arrivé à l'école »
}, async ({ page }) => {
  await attendreTitre(page, "3 choses à regarder");
  await ligne(page, /Protection coupée chez Léa : .*[Ll]ocalisation/).waitFor();
  await ligne(page, /Alerte non lue : /).waitFor();
  await ligne(page, /Batterie très faible chez Léa : 9 %/).click();
  await page.locator("h1", { hasText: "SOS" }).waitFor();
});

await essai("Téléphone muet depuis deux jours : dit, avec le lien vers la famille", (t) => {
  calme(t);
  t.devices[0] = { ...t.devices[0], last_seen_at: ago(50 * H), enrolled_at: ago(90 * H) };
}, async ({ page }) => {
  await attendreTitre(page, "1 chose à regarder");
  await ligne(page, /Le téléphone de Léa ne donne plus de nouvelles/).click();
  await page.locator("h1", { hasText: "Famille" }).waitFor();
});

for (const [quoi, requete] of [["les demandes", "GET requests"], ["le réglage de position", "GET location_settings"],
  ["les alertes", "GET parent_alerts"], ["les SOS", "GET sos_events"], ["le temps d'écran", "GET usage_daily"]]) {
  let refus;
  await essai(`Lecture en échec (${quoi}) : l'état n'est pas connu, jamais « Tout va bien »`, calme, async ({ page }) => {
    await attendreTitre(page, "L’état n’est pas connu");
    egal(await page.getByText("Tout va bien").count(), 0, "« Tout va bien »");
    refus.retirer();
    // Retour sur l'application : tout est relu.
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await attendreTitre(page, "Tout va bien");
  }, { avant: (s) => { refus = s.refuser(requete, { statut: 500 }); } });
}

let retenue;
await essai("Lecture pas finie : « Vérification en cours », jamais « Tout va bien »", calme, async ({ page }) => {
  await attendreTitre(page, "Vérification en cours…");
  egal(await page.getByText("Tout va bien").count(), 0, "« Tout va bien »");
  retenue.ouvrir();
  await attendreTitre(page, "Tout va bien");
}, { avant: (s) => { retenue = s.retenir("GET child_notices"); } });

await essai("SOS en cours : il passe avant tout, et sa ligne ouvre la page SOS", (t) => {
  t.sos_events.push({ ...t.sos_events[0], id: "sos-actif", status: "active", started_at: ago(4 * MIN), acked_at: null,
    acked_by: null, ended_at: null, children: { display_name: "Léa" } });
}, async ({ page }) => {
  await attendreTitre(page, "SOS en cours : Léa");
  const premiere = propre(await etat(page).locator("li").first().innerText());
  vrai(premiere.startsWith("Léa a lancé un SOS"), `première ligne : ${premiere}`);
  await ligne(page, /Léa a lancé un SOS/).click();
  await page.locator("h1", { hasText: "SOS" }).waitFor();
});

/* ------------------------------ Enfants côte à côte ---------------------------- */

await essai("Deux enfants : accueil court sur « Tous », deux cartes aux mêmes chiffres que les tuiles ; un appui choisit l'enfant", deux, async ({ s, page }) => {
  await attendreTitre(page, "Tout va bien");
  await page.getByTestId("overview-short").waitFor();
  egal(await page.getByTestId("child-pill-all").getAttribute("aria-pressed"), "true", "bouton « Tous » actif au départ");
  await page.getByTestId("who-is-where").waitFor();
  egal(await cartes(page).count(), 2, "cartes");
  const tom = cartes(page).nth(1);
  const texteTom = propre(await tom.innerText());
  for (const motif of [/Tom/, /1 h 35 \/ 1 h/, /58 %/, /Rien à regarder/, /il y a 3 min/]) vrai(motif.test(texteTom), `carte de Tom : ${texteTom}`);
  const texteLea = propre(await cartes(page).first().innerText());
  // Lectures groupées : une par table pour les deux enfants (en plus de celle de la page de Léa).
  vrai(s.recues("GET usage_daily").filter((r) => r.params.get("child_id")?.startsWith("in.")).length <= 2, "temps d'écran lu en rafale");
  // Clavier sur la carte de Tom → ouvre la vue détaillée de Tom, le focus va au bandeau de contexte.
  await tom.focus();
  await page.keyboard.press("Enter");
  const bandeau = page.getByTestId("child-context-banner");
  await bandeau.waitFor();
  vrai(/Vous réglez le téléphone de Tom/.test(propre(await bandeau.innerText())), "bandeau de contexte Tom");
  await jusquA(() => bandeau.evaluate((el) => el === document.activeElement), "focus porté au bandeau de contexte");
  await jusquA(async () => propre(await page.locator(".tile .daily-pair").first().innerText()).startsWith("1 h 35"), "tuile de Tom");
  vrai(texteTom.includes(propre(await page.locator(".tile .daily-pair").first().innerText())), "même temps sur la carte et la tuile de Tom");
  // Retour sur « Tous » depuis le bandeau : le focus revient à la carte de Tom.
  await bandeau.getByRole("button", { name: /Tous/ }).click();
  await page.getByTestId("overview-short").waitFor();
  await jusquA(() => cartes(page).nth(1).evaluate((b) => b === document.activeElement), "focus rendu à la carte de Tom au retour sur Tous");
  // Passage sur Léa depuis la barre d'enfants : sa tuile correspond à sa carte.
  await page.getByTestId(`child-pill-${LEA.id}`).click();
  await jusquA(async () => /Léa/.test(propre(await page.getByTestId("child-context-banner").innerText())), "bandeau de contexte Léa");
  const tuileLea = propre(await page.locator(".tile .daily-pair").first().innerText());
  vrai(texteLea.includes(tuileLea), `carte de Léa « ${texteLea} » sans le chiffre de la tuile « ${tuileLea} »`);
  // Retour sur « Tous » : l'accueil court réapparaît.
  await page.getByTestId("child-pill-all").click();
  await page.getByTestId("overview-short").waitFor();
});

await essai("Trois enfants : trois cartes ; batterie faible et téléphone absent comptés chez le bon", (t) => {
  deux(t);
  ajouter(t, "Zoé", 2, { batterie: 8 });
  t.devices = t.devices.filter((d) => !d.label.includes("Tom"));
}, async ({ page }) => {
  await attendreTitre(page, "2 choses à regarder");
  egal(await cartes(page).count(), 3, "cartes");
  vrai(/Aucun téléphone relié/.test(propre(await cartes(page).nth(1).innerText())), "Tom sans téléphone");
  vrai(/1 chose à regarder/.test(propre(await cartes(page).nth(2).innerText())), "Zoé : une chose");
  await ligne(page, /Batterie très faible chez Zoé : 8 %/).click();
  await page.locator("h1", { hasText: "SOS" }).waitFor();
});

/* ---------------------------------- Qui est où --------------------------------- */

/** Les deux noms sont DANS le cadre de la carte (un point hors champ serait dans la page sans se voir). */
async function dansLaCarte(page) {
  const cadre = await page.getByTestId("who-is-where").locator(".map-frame").boundingBox();
  for (const p of await points(page).all()) {
    const b = await p.boundingBox();
    vrai(b && b.x >= cadre.x && b.y >= cadre.y && b.x + b.width <= cadre.x + cadre.width && b.y + b.height <= cadre.y + cadre.height,
      `nom hors de la carte : ${await p.innerText()}`);
  }
}
const ouvrirQui = async (page) => {
  await page.getByRole("button", { name: "Qui est où" }).click();
  await page.getByTestId("who-is-where").waitFor();
};
const enfantQui = (page, n) => page.getByTestId("who-child").nth(n);
const points = (page) => page.getByTestId("who-is-where").locator(".leaflet-tooltip.map-name");
const vueLieu = { vue: "location" };

await essai("Un seul enfant : pas de choix « Qui est où »", null, async ({ page }) => {
  await page.getByTestId("location-locate-card").waitFor();
  egal(await page.getByRole("button", { name: "Qui est où" }).count(), 0, "bouton « Qui est où »");
}, vueLieu);

await essai("Qui est où : un point par enfant, heure, précision, batterie ; aucune demande de position", deux, async ({ s, page }) => {
  await ouvrirQui(page);
  await jusquA(async () => (await points(page).count()) === 2, "deux points nommés");
  await dansLaCarte(page);
  const tom = propre(await enfantQui(page, 1).innerText());
  for (const motif of [/Tom/, /il y a 10 min/, /24 m/, /58 %/]) vrai(motif.test(tom), `Tom : ${tom}`);
  vrai(!/ancienne/.test(tom), "position récente dite ancienne");
  await enfantQui(page, 1).getByRole("button", { name: "Voir Tom sur la carte" }).click();
  await jusquA(() => s.recues("RPC audit_view").filter((r) => r.corps.p_what === "location_map").length >= 2, "consultation inscrite pour les deux");
  egal(s.ecritures("commands").length, 0, "demandes envoyées au téléphone");
}, vueLieu);

await essai("Qui est où : position ancienne dite clairement", (t) => {
  calme(t); ajouter(t, "Tom", 1, { position: 5 * H });
}, async ({ page }) => {
  await ouvrirQui(page);
  vrai(/Position ancienne : Tom a pu bouger depuis/.test(propre(await enfantQui(page, 1).innerText())), "Tom : position ancienne");
  await jusquA(async () => (await points(page).allInnerTexts()).some((x) => x.includes("Tom (ancienne)")), "point marqué ancien");
  await dansLaCarte(page);
}, vueLieu);

for (const [quoi, changer, raison] of [
  ["partage coupé", (t) => { t.location_settings[1] = { ...t.location_settings[1], enabled: false, mode: "off" }; }, "Partage de position coupé"],
  ["autorisation retirée", (t) => { t.device_status[1].perm_location = false; }, "n’autorise plus la localisation"],
  ["supervision arrêtée", (t) => { t.device_status[1].supervision_state = "stopped"; }, "Partage en pause"],
  ["aucun téléphone relié", (t) => { t.devices[1] = { ...t.devices[1], revoked_at: ago(H) }; }, "Aucun téléphone relié"],
]) {
  await essai(`Qui est où, ${quoi} : pas de point, et la raison`, (t) => { deux(t); changer(t); }, async ({ page }) => {
    await ouvrirQui(page);
    const tom = propre(await enfantQui(page, 1).innerText());
    vrai(tom.includes(raison), `Tom : ${tom}`);
    vrai(!/Dernière position|Précision/.test(tom), `une position reste écrite : ${tom}`);
    await jusquA(async () => (await points(page).count()) === 1, "un seul point");
  }, vueLieu);
}

let refusPositions;
await essai("Qui est où, lecture en échec : dit, sans aucun point ; puis « Réessayer »", deux, async ({ page }) => {
  await page.getByRole("button", { name: "Qui est où" }).click();
  await page.getByTestId("who-failed").waitFor();
  egal(await page.getByTestId("who-is-where").count(), 0, "carte affichée");
  refusPositions.retirer();
  await page.getByRole("button", { name: "Réessayer" }).click();
  await page.getByTestId("who-is-where").waitFor();
}, { ...vueLieu, avant: (s) => { refusPositions = s.refuser((r) => r.nom === "GET location_fixes" && r.params.has("device_id"), { statut: 500 }); } });

/* ------------------------------- Captures ------------------------------------- */

const famille = (t) => {
  t.parent_alerts[4] = { ...t.parent_alerts[4], parent_alert_reads: [] };
  ajouter(t, "Tom", 1, { batterie: 12, position: 3 * H });
};
for (const [nom, taille] of [["ordinateur", ORDINATEUR], ["telephone", { width: 390, height: 844 }]]) {
  for (const theme of ["light", "dark"]) {
    await essai(`Captures ${nom} ${theme} : accueil et « Qui est où », sans rien qui dépasse`, famille, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await attendreTitre(page, "3 choses à regarder");
      const large = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      egal(await large(), 0, "débordement de l'accueil court");
      vrai((await etat(page).boundingBox()).y < (await cartes(page).first().boundingBox()).y, "l'état n'est pas en haut");
      for (const b of await etat(page).getByRole("button").all()) vrai((await b.boundingBox()).height >= 44, "cible de moins de 44 px");
      await capturerPage(page, join(app.captures, `accueil-${nom}-${theme}.png`));
      // Vérifie aussi la vue détaillée d'un enfant (tuiles sous l'état, aucun débordement).
      await cartes(page).first().click();
      await page.locator(".overview .tile").first().waitFor();
      vrai((await etat(page).boundingBox()).y < (await page.locator(".overview .tile").first().boundingBox()).y, "l'état n'est pas au-dessus des tuiles");
      egal(await large(), 0, "débordement du détail enfant");
      if (nom === "telephone") await page.getByRole("button", { name: "Ouvrir le menu" }).or(page.locator(".menu-btn")).first().click();
      await page.locator('[data-help="nav_location"]').click();
      await ouvrirQui(page);
      await jusquA(async () => (await points(page).count()) === 2, "deux points");
      await dansLaCarte(page);
      egal(await large(), 0, "débordement de « Qui est où »");
      await capturerPage(page, join(app.captures, `qui-est-ou-${nom}-${theme}.png`));
    }, { taille });
  }
}

await app.arreter();
if (echecs.length) {
  console.log(`\n${echecs.length} cas en échec : ${echecs.join(" ; ")}`);
  process.exitCode = 1;
}
