/* =============================================================================
   Trajets par période (observation n° 15 du parent, 27/12/2026), dans un vrai
   navigateur, en largeur téléphone.          npm run e2e:tous -- trajets
                                   un seul thème : node e2e/trajets.mjs "Repli"
   Un cas par promesse faite au parent :
     - Jour, Semaine, Mois, De… à… : flèches, jamais une date à venir, jamais plus
       de 90 jours ; la période demandée au serveur est celle affichée ;
     - arrêts et trajets écrits, avec le nom de la zone ; un TROU est écrit et la
       carte ne relie pas les deux positions qui l'entourent ;
     - période plus longue que la conservation : c'est dit, avec un bouton vers le
       réglage, que la page ne change jamais toute seule ;
     - la liste des jours à effacer vient du serveur (au-delà des 1 000 dernières
       positions) ; un jour effacé ne reste nulle part à l'écran ;
     - serveur pas encore à jour : la page marche comme avant, sans message ;
     - la journée d'aujourd'hui n'est pas figée : une position qui arrive y est ajoutée ;
     - au clavier, une flèche arrivée au bout garde le focus ; à 320 px rien ne dépasse ;
     - « Demander la position » : le résultat est écrit en clair, sur la page
       Localisation et sur la Vue d'ensemble, où rien n'est lu avant la demande.
   Le serveur est simulé (e2e/lib/console-simulee.mjs) : les deux fonctions de la
   migration 0109 y sont rejouées sur les positions fictives de Léa (famille DURAND).
   Données 100 % fictives, aucun accès réseau réel.
   ============================================================================= */
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { creerServeur, demarrer, jusquA, pause } from "./lib/console-simulee.mjs";
import { capturerPage } from "./lib/capture-page.mjs";
import { TABLES } from "./fixtures.mjs";

const FAM = TABLES.families[0].id;
const CHILD = TABLES.children[0].id;
const DEV = TABLES.devices[0].id;
const AUTRE_APPAREIL = "d0a1b2c3-0000-4000-8000-0000000000bb";
const FUSEAU = "Europe/Paris";
// Centre d'un grand parc public (aucun sens résidentiel) : les zones « Maison » et « École des Tilleuls » des données fictives.
const MAISON = [TABLES.geofences[0].center_lat, TABLES.geofences[0].center_lng];
const ECOLE = [TABLES.geofences[1].center_lat, TABLES.geofences[1].center_lng];
const entre = (a, b, part) => [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part];

/** Texte sans espaces insécables ni doubles. */
const propre = (x) => x.replace(/\s+/g, " ").trim();
const cle = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: FUSEAU, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
/** Le jour d'il y a [n] jours, à Paris (AAAA-MM-JJ) ; n négatif : un jour à venir. */
function jour(n) {
  const [a, m, j] = cle(new Date()).split("-").map(Number);
  return cle(new Date(Date.UTC(a, m - 1, j - n, 12)));
}
/** L'instant (ISO) où il est [h] h [min] à Paris, il y a [n] jours (75 minutes : une heure et quart). */
function a(n, heures, minutes = 0) {
  const [h, min] = [heures + Math.floor(minutes / 60), minutes % 60];
  const [an, m, j] = jour(n).split("-").map(Number);
  for (const decalage of [1, 2]) {
    const t = new Date(Date.UTC(an, m - 1, j, h - decalage, min));
    const lu = new Intl.DateTimeFormat("fr-FR", { timeZone: FUSEAU, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t);
    if (cle(t) === jour(n) && lu === `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`) return t.toISOString();
  }
  throw new Error(`heure introuvable : ${jour(n)} ${h}:${min}`);
}
/** « Samedi 26 décembre 2026 », comme l'écrit la page. */
function enToutesLettres(n) {
  const texte = new Intl.DateTimeFormat("fr-FR", { timeZone: FUSEAU, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(a(n, 12)));
  return texte.charAt(0).toUpperCase() + texte.slice(1);
}
const jourEtMois = (n) => new Intl.DateTimeFormat("fr-FR", { timeZone: FUSEAU, weekday: "long", day: "numeric", month: "long" }).format(new Date(a(n, 12)));

let numero = 0;
const position = (quand, [latitude, longitude], plus = {}) => ({
  id: `fix-trajet-${++numero}`, family_id: FAM, child_id: CHILD, device_id: DEV, captured_at: quand,
  latitude, longitude, accuracy_m: 12, source: "periodic", battery_level: 70, ...plus,
});

/**
 * La journée d'hier de Léa (une position tous les quarts d'heure) :
 *   07:00–08:00 à la maison · trajet · 08:45–12:00 à l'école · RIEN de 12:00 à 13:30 ·
 *   13:30–14:30 à l'école · trajet · 15:15–16:00 à la maison · rien jusqu'à 18:30,
 *   où une position demandée par le parent arrive.
 */
function hier(n = 1) {
  const p = [];
  const quart = (h, min, lieu, plus) => p.push(position(a(n, h, min), lieu, plus));
  for (let q = 0; q <= 4; q++) quart(7, q * 15, MAISON);
  quart(8, 15, entre(MAISON, ECOLE, 1 / 3)); quart(8, 30, entre(MAISON, ECOLE, 2 / 3));
  for (let q = 0; q <= 13; q++) quart(8, 45 + q * 15, ECOLE);
  for (let q = 0; q <= 4; q++) quart(13, 30 + q * 15, ECOLE);
  quart(14, 45, entre(MAISON, ECOLE, 2 / 3)); quart(15, 0, entre(MAISON, ECOLE, 1 / 3));
  for (let q = 0; q <= 3; q++) quart(15, 15 + q * 15, MAISON);
  quart(18, 30, MAISON, { source: "on_demand", accuracy_m: 8 });
  return p;
}
/** Hier, plus une position ce matin (à 00:01 : déjà passée, quelle que soit l'heure de l'essai). */
const hierEtAujourdhui = (t) => { t.location_fixes = [...hier(), position(a(0, 0, 1), MAISON)]; };

/* ------------ Les deux fonctions de la migration 0109, rejouées ici ----------- */
const jourLocal = (iso, fuseau) => new Intl.DateTimeFormat("en-CA", { timeZone: fuseau, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
function location_days(args, tables) {
  const jours = new Map();
  for (const f of tables.location_fixes.filter((x) => x.child_id === args.p_child_id)) {
    if (Date.parse(f.captured_at) < Date.now() - 92 * 86_400_000) continue;
    const j = jourLocal(f.captured_at, args.p_tz);
    const vu = jours.get(j) ?? { day: j, count: 0, first_at: f.captured_at, last_at: f.captured_at };
    vu.count++;
    if (f.captured_at < vu.first_at) vu.first_at = f.captured_at;
    if (f.captured_at > vu.last_at) vu.last_at = f.captured_at;
    jours.set(j, vu);
  }
  return [...jours.values()].sort((x, y) => y.day.localeCompare(x.day));
}
function location_track(args, tables) {
  const [debut, fin] = [Date.parse(args.p_from), Date.parse(args.p_to)];
  if (!(debut < fin)) throw new Error("invalid_period");
  if (fin - debut > 92 * 86_400_000) throw new Error("period_too_long");
  const duree = (fin - debut) / 1000;
  const pas = duree <= 26 * 3600 ? 0 : duree <= 8 * 86_400 ? 300 : duree <= 32 * 86_400 ? 900 : 2700;
  const lues = tables.location_fixes.filter((f) => f.child_id === args.p_child_id && Date.parse(f.captured_at) >= debut && Date.parse(f.captured_at) < fin)
    .sort((x, y) => x.captured_at.localeCompare(y.captured_at));
  const appareils = [...new Set(lues.map((f) => f.device_id))].sort();
  const vues = new Set();
  const gardees = lues.filter((f) => {
    if (pas === 0 || f.source !== "periodic") return true;
    const tranche = `${f.device_id}|${Math.floor((Date.parse(f.captured_at) - debut) / (pas * 1000))}`;
    if (vues.has(tranche)) return false;
    vues.add(tranche);
    return true;
  });
  return { step_sec: pas, truncated: false, devices: appareils,
    points: gardees.map((f) => ({ t: f.captured_at, lat: f.latitude, lng: f.longitude, acc: f.accuracy_m, src: f.source, dev: appareils.indexOf(f.device_id) })) };
}
/** Serveur à jour : les deux fonctions répondent. */
const aJour = (s) => { s.rpc.location_days = location_days; s.rpc.location_track = location_track; };
const ABSENTE = { statut: 404, code: "PGRST202", message: "Could not find the function in the schema cache" };

const STYLE = "*, *::before, *::after { overflow-anchor: none !important; }";
const app = await demarrer({ nom: "trajets", port: 4197 });
const demande = (process.argv[2] ?? "").toLowerCase();
const lesCas = [];
const echecs = [];

/** Déclare un cas ; ils sont tous lancés à la fin du fichier. `avant` : réglage du serveur simulé ; `taille` : écran. */
function cas(nom, vue, preparer, essai, avant = aJour, taille = undefined) {
  if (!demande || nom.toLowerCase().includes(demande)) lesCas.push({ nom, vue, preparer, essai, avant, taille });
}
async function jouer({ nom, vue, preparer, essai, avant, taille }) {
  let ouverte = null;
  try {
    const serveur = creerServeur(preparer ?? undefined);
    if (avant) avant(serveur);
    ouverte = await app.ouvrir(serveur, vue, { style: STYLE, taille });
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
  const [x, y] = [JSON.stringify(obtenu), JSON.stringify(attendu)];
  if (x !== y) throw new Error(`${quoi} : attendu ${y}, obtenu ${x}`);
}
async function repos(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await pause(80);
}
const capture = (page, nom) => page.screenshot({ path: join(app.captures, `${nom}.png`), fullPage: true });

/* ------------------------------ Lecture de la page ---------------------------- */
const carteDeLaCarte = (page) => page.locator(".card", { has: page.getByRole("heading", { name: "Carte", exact: true }) });
const periode = (page) => page.getByRole("group", { name: "Période affichée sur la carte" });
const choisir = (page, nom) => periode(page).getByRole("button", { name: nom, exact: true }).click();
const titreDePeriode = async (page) => propre(await page.locator(".period-label").innerText());
const fleche = (page, nom) => page.getByRole("button", { name: nom, exact: true });
/** Flèche arrivée au bout : annoncée sans effet (aria-disabled), jamais « disabled » — elle garde le focus du clavier. */
const auBout = (page, nom) => fleche(page, nom).evaluate((el) => el.getAttribute("aria-disabled") === "true" && !el.disabled);
const resultat = (page) => page.getByTestId("period-result");
/** Les étapes écrites, une par ligne : « Arrêt — Maison | de 07:00 à 08:00 · 1 h ». */
const etapes = async (page) => (await page.locator(".trip-step").evaluateAll((lignes) => lignes.map((li) =>
  [li.querySelector(".trip-what").textContent, li.querySelector(".trip-when").textContent].join(" | ")))).map(propre);
/** Les traits de la carte (une suite de positions reliées) : ni cercle de zone, ni pastille. */
const traits = (page) => page.locator(".map-frame .leaflet-overlay-pane svg path").evaluateAll((formes) =>
  formes.filter((f) => f.getAttribute("fill") === "none" && !/a/i.test(f.getAttribute("d") ?? "") && (f.getAttribute("d") ?? "").includes("L")).length);
/** L'anneau du lieu désigné : la seule forme de la carte qui ne prend pas le clic. */
const anneaux = (page) => page.locator(".map-frame .leaflet-overlay-pane svg path:not(.leaflet-interactive)").count();
const derniere = (s, nom) => s.recues(nom).at(-1)?.corps;
const ouvrirTiroir = async (page, id) => {
  const resume = page.locator(`#${id} > summary`);
  await resume.waitFor();
  if (!(await page.locator(`#${id}`).evaluate((d) => d.open))) await resume.click();
};
const joursAEffacer = (page) => page.locator("#positions-history tbody tr");
const aucuneErreur = async (page, quoi) => egal(await page.locator("main .msg.error, main [role=alert]").count(), 0, `${quoi} : aucun message d'erreur`);

/* =============================== Jour ======================================== */
cas("Jour : arrêts et trajets écrits avec leur zone, le trou est écrit et la carte ne le relie pas", "location", hierEtAujourdhui, async ({ s, page }) => {
  egal(await periode(page).getByRole("button").allInnerTexts(), ["Aujourd’hui", "Hier", "Semaine", "Ce mois-ci", "De… à…", "Récent"], "choix de période");
  egal(await periode(page).getByRole("button", { name: "Aujourd’hui" }).getAttribute("aria-pressed"), "true", "« Aujourd’hui » par défaut (P1)");
  egal(await titreDePeriode(page), enToutesLettres(0), "le jour affiché est aujourd'hui");
  verifier(await auBout(page, "Jour suivant"), "« Jour suivant » mène à demain : il doit être sans effet, sans être « disabled »");
  await resultat(page).getByText("1 position · 0 arrêt · 0 trajet").waitFor();
  egal(s.recues("RPC location_track").length, 1, "journée d'aujourd'hui lue une fois à l'ouverture");
  await fleche(page, "Jour suivant").click({ force: true });   // sans attendre qu'elle soit « active » : elle ne le sera pas
  egal([await titreDePeriode(page), s.recues("RPC location_track").length], [enToutesLettres(0), 1], "« Jour suivant » au bout : ni demain affiché, ni lecture demandée");

  // « Récent » reste disponible et revient sans relire location_track.
  await choisir(page, "Récent");
  egal(await periode(page).getByRole("button", { name: "Récent" }).getAttribute("aria-pressed"), "true", "« Récent » reste accessible");
  await choisir(page, "Aujourd’hui");
  await resultat(page).getByText("1 position · 0 arrêt · 0 trajet").waitFor();

  await page.getByRole("button", { name: "Jour précédent" }).click();
  egal(await titreDePeriode(page), enToutesLettres(1), "jour précédent");
  await resultat(page).getByText("33 positions · 4 arrêts · 2 trajets").waitFor();
  egal(derniere(s, "RPC location_track"), { p_child_id: CHILD, p_from: a(1, 0), p_to: a(0, 0) }, "période demandée au serveur : hier, de minuit à minuit");
  egal(await etapes(page), [
    "Arrêt — Maison | de 07:00 à 08:00 · 1 h",
    "Trajet | de 08:00 à 08:45 · 45 min",
    "Arrêt — École des Tilleuls | de 08:45 à 12:00 · 3 h 15",
    "Aucune position de 12:00 à 13:30 | 1 h 30",
    "Arrêt — École des Tilleuls | de 13:30 à 14:30 · 1 h",
    "Trajet | de 14:30 à 15:15 · 45 min",
    "Arrêt — Maison | de 15:15 à 16:00 · 45 min",
    "Aucune position de 16:00 à 18:30 | 2 h 30",
    "Position demandée — Maison | à 18:30 · ±8 m",
  ], "étapes de la journée");
  // Deux suites de positions (avant et après le trou de midi) : deux traits, jamais un seul.
  egal(await traits(page), 2, "traits sur la carte");
  egal(await page.locator(".trip-step.gap button").count(), 0, "un trou n'est pas un lieu : pas de bouton");

  const ecole = page.getByRole("button", { name: /Arrêt — École des Tilleuls de 08:45/ });
  await ecole.click();
  egal(await ecole.getAttribute("aria-pressed"), "true", "arrêt désigné");
  await jusquA(async () => (await anneaux(page)) === 1, "le lieu désigné est entouré sur la carte");
  await capture(page, "trajets-jour");

  // Au clavier : la flèche ramène à aujourd'hui, arrive au bout, et garde le focus (un bouton « disabled » le perdrait).
  await fleche(page, "Jour suivant").focus();
  await page.keyboard.press("Enter");
  egal(await titreDePeriode(page), enToutesLettres(0), "retour à aujourd'hui");
  verifier(await auBout(page, "Jour suivant"), "revenue à aujourd'hui, la flèche est au bout");
  verifier(await fleche(page, "Jour suivant").evaluate((el) => el === document.activeElement), "la flèche arrivée au bout a perdu le focus du clavier");
  const lectures = s.recues("RPC location_track").length;
  await page.keyboard.press("Enter");
  await repos(page);
  egal([await titreDePeriode(page), s.recues("RPC location_track").length], [enToutesLettres(0), lectures], "Entrée sur la flèche au bout : rien ne change");
  egal(await anneaux(page), 0, "l'anneau d'hier ne reste pas sur la carte d'aujourd'hui");
  await aucuneErreur(page, "trajets du jour");
});

cas("P17 — Un arrêt dès 5 min : aide franche quand l'écart dépasse 5 min, renvoi vers la fréquence sans la modifier", "location", hierEtAujourdhui, async ({ s, page }) => {
  await fleche(page, "Jour précédent").click();
  await resultat(page).getByText("33 positions · 4 arrêts · 2 trajets").waitFor();
  await resultat(page).getByText(/Un arrêt : au moins 5 minutes au même endroit/).waitFor();
  const aide = page.getByTestId("steps-interval-hint");
  await aide.waitFor();
  verifier(/Avec une position toutes les 15\s*min, un arrêt plus court ne peut pas être vu/.test(propre(await aide.innerText())),
    `texte d'aide inattendu : ${await aide.innerText()}`);
  await aide.getByRole("button", { name: "Régler la fréquence des positions" }).click();
  verifier(await page.locator("#location-frequency select").evaluate((el) => el === document.activeElement),
    "le bouton doit mener au réglage de fréquence");
  egal(s.ecritures("location_settings").length, 0, "aucun réglage de fréquence modifié");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await repos(page);
    await capturerPage(page, join(app.captures, `p17-arrets-${width}.png`));
  }
});

cas("P17 — Avec des positions toutes les 2 min, un arrêt de 5 min est vu et aucune limite de fréquence n'est annoncée", "location", (t) => {
  t.location_settings[0].periodic_interval_sec = 120;
  const parc = [45.7900, 4.8700];
  t.location_fixes = [
    position(a(1, 8, 0), parc),
    position(a(1, 8, 2), entre(parc, MAISON, 0.5)),
    position(a(1, 8, 4), MAISON),
    position(a(1, 8, 6), MAISON),
    position(a(1, 8, 8), MAISON),
    position(a(1, 8, 9), MAISON),
    position(a(1, 8, 11), entre(MAISON, ECOLE, 0.5)),
    position(a(1, 8, 13), ECOLE),
    position(a(0, 0, 1), MAISON),
  ];
}, async ({ page }) => {
  await fleche(page, "Jour précédent").click();
  await resultat(page).getByText("8 positions · 1 arrêt · 2 trajets").waitFor();
  egal(await etapes(page), [
    "Trajet | de 08:00 à 08:04 · 4 min",
    "Arrêt — Maison | de 08:04 à 08:09 · 5 min",
    "Trajet | de 08:09 à 08:13 · 4 min",
  ], "arrêt de 5 minutes détecté");
  egal(await page.getByTestId("steps-interval-hint").count(), 0, "positions toutes les 2 min : rien à avertir");
});

const LOIN = [46.2000, 5.2500];   // zone fictive à ~55 km : ne doit pas décentrer la position
const zoneLoin = (t) => {
  hierEtAujourdhui(t);
  t.geofences.push({
    id: "z-loin", family_id: FAM, child_id: CHILD, name: "Maison de vacances", type: "custom",
    center_lat: LOIN[0], center_lng: LOIN[1], radius_m: 300, notify_enter: true, notify_exit: false, enabled: true,
  });
  // Dernière position actuelle à l'école, loin de la zone de vacances.
  t.location_fixes.unshift(position(a(0, 10, 0), ECOLE));
};
const etatCarte = (page) => page.locator(".map-frame [data-map-zoom]").evaluate((el) => {
  const [lat, lng] = (el.getAttribute("data-map-center") ?? "").split(",").map(Number);
  return { lat, lng, zoom: Number(el.getAttribute("data-map-zoom")) };
});
const proche = (p, [lat, lng], tol = 0.003) => Math.abs(p.lat - lat) <= tol && Math.abs(p.lng - lng) <= tol;

cas("P16 — Vue récente et jour : centrée sur la dernière position au niveau rue, suit les nouvelles positions, « Recentrer » et « Tout voir »", "location", zoneLoin, async ({ s, page }) => {
  await repos(page);
  const depart = await etatCarte(page);
  verifier(proche(depart, ECOLE), `carte décentrée par la zone lointaine : ${JSON.stringify(depart)}`);
  verifier(depart.zoom >= 15, `zoom trop éloigné (${depart.zoom}) : niveau rue attendu`);
  egal(await page.getByTestId("map-recenter").count(), 0, "pas de « Recentrer » tant que le parent n'a pas déplacé la carte");
  await page.getByTestId("map-fit-all").waitFor();

  // Une nouvelle position arrive : la carte suit tant que le parent n'a pas bougé la carte.
  await positionArrive(s, page, MAISON, a(0, 10, 5));
  await jusquA(async () => proche(await etatCarte(page), MAISON), "la carte doit suivre la nouvelle position");

  // Le parent déplace / dézoome la carte : « Recentrer » apparaît, et la carte ne saute plus.
  await page.locator(".map-frame .leaflet-control-zoom-out").click();
  await page.getByTestId("map-recenter").waitFor();
  await jusquA(async () => (await etatCarte(page)).zoom < depart.zoom, "le parent a dézoomé");
  const apresDeplacement = await etatCarte(page);
  await positionArrive(s, page, ECOLE, a(0, 10, 10));
  await repos(page);
  egal((await etatCarte(page)).zoom, apresDeplacement.zoom, "après déplacement manuel, une nouvelle position ne recadre pas");

  // « Recentrer » ramène au niveau rue sur la dernière position.
  await page.getByTestId("map-recenter").click();
  await repos(page);
  const recentree = await etatCarte(page);
  verifier(proche(recentree, ECOLE) && recentree.zoom >= 15, `recentrage attendu sur École : ${JSON.stringify(recentree)}`);
  egal(await page.getByTestId("map-recenter").count(), 0, "« Recentrer » disparaît une fois recentré");

  // « Tout voir » cadre la position, le trajet et la zone à 55 km.
  await page.getByTestId("map-fit-all").click();
  await repos(page);
  const tout = await etatCarte(page);
  verifier(tout.zoom <= 11, `« Tout voir » doit dézoomer pour inclure la zone lointaine (zoom ${tout.zoom})`);
  await page.getByTestId("map-recenter").waitFor();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await repos(page);
    await capturerPage(page, join(app.captures, `p16-carte-${width}.png`));
  }
});

cas("P16 — Plusieurs jours : cadrage sur le trajet et bouton « Recentrer sur la position actuelle »", "location", zoneLoin, async ({ page }) => {
  await choisir(page, "Semaine");
  await resultat(page).getByText(/positions · /).waitFor();
  await repos(page);
  const trajet = await etatCarte(page);
  verifier(trajet.zoom >= 13, `sur plusieurs jours, cadrage sur le trajet sans la zone lointaine (zoom ${trajet.zoom})`);
  const btn = page.getByRole("button", { name: "Recentrer sur la position actuelle" });
  await btn.waitFor();
  await btn.click();
  await repos(page);
  const actuelle = await etatCarte(page);
  verifier(proche(actuelle, ECOLE) && actuelle.zoom >= 15, `recentrage sur la position actuelle attendu : ${JSON.stringify(actuelle)}`);
  await page.getByTestId("map-fit-all").click();
  await repos(page);
  verifier((await etatCarte(page)).zoom <= 11, "« Tout voir » inclut les zones lointaines");
});

cas("P18 — Historique des trajets : carte en fin de page, Aujourd'hui par défaut, clic sur la carte et Retour d'étape, aucun appel extérieur", "location", hierEtAujourdhui, async ({ page }) => {
  const exterieurs = [];
  page.on("request", (req) => {
    const h = new URL(req.url()).hostname;
    if (h !== "127.0.0.1" && h !== "localhost" && !h.endsWith(".supabase.co") && !h.endsWith(".tile.openstreetmap.org")) {
      exterieurs.push(req.url());
    }
  });

  await ouvrirTiroir(page, "location-history-drawer");
  const carteTrajets = page.getByTestId("trips-history-card");
  await carteTrajets.waitFor();
  // Placée après « Historique des positions » dans le tiroir repliable (Audit #11, r11), sous la carte.
  const [yCarte, yPositions, yTrajets] = await Promise.all([
    page.locator(".map-frame").first().boundingBox().then((b) => b.y + b.height),
    page.locator("#positions-history").boundingBox().then((b) => b.y),
    carteTrajets.boundingBox().then((b) => b.y),
  ]);
  verifier(yTrajets > yPositions && yPositions > yCarte, `carte attendue après Historique des positions sous la carte (${yCarte}, ${yPositions}, ${yTrajets})`);

  // Mention claire sur l'effacement lié aux positions.
  await carteTrajets.getByText(/Effacer un jour.*positions.*efface aussi ses trajets/i).waitFor();

  // Modèle de période partagé, « Aujourd'hui » par défaut.
  const choix = carteTrajets.locator(".screen-periods button");
  egal(await choix.first().getAttribute("aria-pressed"), "true", "« Aujourd'hui » par défaut");
  egal((await choix.first().innerText()).replaceAll("\u00A0", " "), "Aujourd’hui");

  // Passage sur « Hier » (dans « Plus ») : les 2 trajets d'hier apparaissent avec zones, heures, durée et distance.
  await carteTrajets.getByTestId("period-more-btn").click();
  await carteTrajets.getByTestId("period-more-menu").locator('[data-period="yesterday"]').click();
  const lignes = carteTrajets.locator(".trip-history-item");
  await lignes.first().waitFor();
  egal(await lignes.count(), 2, "deux trajets hier");
  const premier = propre(await lignes.first().innerText());
  verifier(premier.includes("École des Tilleuls") && premier.includes("Maison"), `zones attendues dans « ${premier} »`);
  verifier(/45\s*min/.test(premier) && /m|km/.test(premier), `durée et distance attendues dans « ${premier} »`);

  // Clic sur un trajet : affiché sur la carte, bouton « Retour » dans le bandeau.
  const retour = page.locator(".topbar").getByRole("button", { name: "Retour", exact: true });
  egal(await retour.count(), 0, "pas de Retour avant ouverture d'un trajet");
  await lignes.first().click();
  egal(await lignes.first().getAttribute("aria-pressed"), "true", "trajet sélectionné");
  await retour.waitFor();
  egal(exterieurs, [], "aucun appel à un service extérieur (pas de recherche d'adresse)");

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await repos(page);
    await capturerPage(page, join(app.captures, `p18-trajets-${width}.png`));
  }

  // Retour d'étape ramène à la liste et désélectionne le trajet.
  await retour.click();
  await retour.waitFor({ state: "detached" });
  egal(await lignes.first().getAttribute("aria-pressed"), "false", "trajet refermé par Retour");
});

cas("D07 — « Afficher l'adresse exacte » ne vise qu'un point de la période affichée, jamais la position actuelle d'un autre jour", "location", hierEtAujourdhui, async ({ page }) => {
  // Hier a des positions : le bouton porte sur un point affiché.
  await page.getByRole("button", { name: "Jour précédent" }).click();
  await resultat(page).getByText("33 positions · 4 arrêts · 2 trajets").waitFor();
  await page.getByTestId("exact-address-bar").waitFor();
  // Avant-hier n'a aucune position : pas de bouton, et donc aucune coordonnée d'aujourd'hui envoyée au service d'adresses.
  await page.getByRole("button", { name: "Jour précédent" }).click();
  await resultat(page).getByText("Aucune position pendant cette période.").waitFor();
  egal(await page.getByTestId("exact-address-bar").count(), 0, "jour passé sans position : pas de bouton d'adresse exacte");
});

cas("D06 — Effacer un jour vide la sélection d'arrêt, son anneau sur la carte et la cible d'adresse exacte", "location", hierEtAujourdhui, async ({ page }) => {
  await page.getByRole("button", { name: "Jour précédent" }).click();
  await resultat(page).getByText("33 positions · 4 arrêts · 2 trajets").waitFor();
  const ecole = page.getByRole("button", { name: /Arrêt — École des Tilleuls de 08:45/ });
  await ecole.click();
  egal(await ecole.getAttribute("aria-pressed"), "true", "arrêt désigné");
  await jusquA(async () => (await anneaux(page)) === 1, "arrêt entouré sur la carte");
  await page.getByTestId("exact-address-bar").waitFor();
  // Effacer hier depuis « Historique des positions ».
  await ouvrirTiroir(page, "location-history-drawer");
  await joursAEffacer(page).filter({ hasText: jourEtMois(1) }).locator("input.row-check").check();
  const outils = page.locator('.erase-bar[data-erase="locations"]');
  await outils.getByRole("button", { name: "Supprimer la sélection" }).click();
  const confirmer = outils.getByRole("button", { name: /^Effacer définitivement/ });
  await jusquA(() => confirmer.isEnabled(), "aperçu de l'effacement");
  await confirmer.click();
  await outils.getByText("33 éléments effacés.").waitFor();
  await resultat(page).getByText("Aucune position pendant cette période.").waitFor();
  await jusquA(async () => (await anneaux(page)) === 0, "l'anneau de l'arrêt effacé doit disparaître de la carte");
  await jusquA(async () => (await page.getByTestId("exact-address-bar").count()) === 0,
    "l'arrêt effacé ne doit plus être la cible de l'adresse exacte");
});

/** Hier, aujourd'hui, et deux jours plus anciens pour déclencher une relecture de la période affichée. */
const avecJoursAnciens = (t) => {
  hierEtAujourdhui(t);
  t.location_fixes.push(position(a(2, 9, 0), MAISON), position(a(3, 9, 0), MAISON));
};
cas("D08 — Recentrer et Tout voir retirent la sélection d'arrêt ; une relecture ne ramène pas la carte sur l'ancien arrêt", "location", avecJoursAnciens, async ({ page }) => {
  await page.getByRole("button", { name: "Jour précédent" }).click();
  await resultat(page).getByText("33 positions · 4 arrêts · 2 trajets").waitFor();
  const ecole = page.getByRole("button", { name: /Arrêt — École des Tilleuls de 08:45/ });
  const effacerJour = async (n) => {
    await ouvrirTiroir(page, "location-history-drawer");
    await joursAEffacer(page).filter({ hasText: jourEtMois(n) }).locator("input.row-check").check();
    const outils = page.locator('.erase-bar[data-erase="locations"]');
    await outils.getByRole("button", { name: "Supprimer la sélection" }).click();
    const confirmer = outils.getByRole("button", { name: /^Effacer définitivement/ });
    await jusquA(() => confirmer.isEnabled(), "aperçu de l'effacement");
    await confirmer.click();
    await jusquA(async () => (await joursAEffacer(page).filter({ hasText: jourEtMois(n) }).count()) === 0, `jour ${n} effacé`);
    await repos(page);
  };

  // « Recentrer » retire la sélection ; la relecture de la période ne la ramène pas.
  await ecole.click();
  egal(await ecole.getAttribute("aria-pressed"), "true", "arrêt désigné");
  await jusquA(async () => (await anneaux(page)) === 1, "arrêt entouré sur la carte");
  await page.getByTestId("map-recenter").click();
  await repos(page);
  egal(await ecole.getAttribute("aria-pressed"), "false", "« Recentrer » retire la sélection d'arrêt");
  await effacerJour(2);
  egal(await ecole.getAttribute("aria-pressed"), "false", "une relecture ne resélectionne pas l'arrêt après « Recentrer »");
  egal(await anneaux(page), 0, "une relecture ne remet pas l'anneau de l'arrêt après « Recentrer »");

  // Même chose avec « Tout voir ».
  await ecole.click();
  await jusquA(async () => (await anneaux(page)) === 1, "arrêt entouré sur la carte");
  await page.getByTestId("map-fit-all").click();
  await repos(page);
  egal(await ecole.getAttribute("aria-pressed"), "false", "« Tout voir » retire la sélection d'arrêt");
  await effacerJour(3);
  egal(await ecole.getAttribute("aria-pressed"), "false", "une relecture ne resélectionne pas l'arrêt après « Tout voir »");
  egal(await anneaux(page), 0, "une relecture ne remet pas l'anneau de l'arrêt après « Tout voir »");
});

cas("Jour : deux téléphones du même enfant font deux listes, jamais un seul trait", "location", (t) => {
  hierEtAujourdhui(t);
  t.devices.push({ ...t.devices[0], id: AUTRE_APPAREIL, label: "Téléphone de Léa", model: "Téléphone" });
  for (let q = 0; q <= 4; q++) t.location_fixes.push(position(a(1, 9, q * 15), entre(MAISON, ECOLE, 3), { device_id: AUTRE_APPAREIL }));
}, async ({ page }) => {
  await page.getByRole("button", { name: "Jour précédent" }).click();
  await resultat(page).getByText("38 positions · 5 arrêts · 2 trajets").waitFor();
  egal((await page.locator(".trip-device").allInnerTexts()).sort(), ["Tablette Android", "Téléphone de Léa"], "une liste par appareil");
  // La tablette : deux traits (trou de midi). Le téléphone, immobile : un trait à lui, pas relié à la tablette.
  // Avec P16, la vue du jour est centrée sur la dernière position (niveau rue) ; « Tout voir » cadre les deux appareils.
  await page.getByTestId("map-fit-all").click();
  await repos(page);
  egal(await traits(page), 3, "traits sur la carte");
});

/* ========================= Semaine, mois ===================================== */
cas("Semaine et mois : du lundi au dimanche, le mois du calendrier, et l'allègement est annoncé", "location", hierEtAujourdhui, async ({ s, page }) => {
  await choisir(page, "Semaine");
  verifier(/^Du \d{1,2} \S+ au \d{1,2} \S+ \d{4}$/.test(await titreDePeriode(page)), `semaine mal écrite : « ${await titreDePeriode(page)} »`);
  verifier(await auBout(page, "Semaine suivante"), "« Semaine suivante » mène après aujourd'hui : sans effet");
  const semaine = derniere(s, "RPC location_track");
  egal((Date.parse(semaine.p_to) - Date.parse(semaine.p_from)) / 86_400_000 >= 6.9, true, "sept jours demandés");
  egal(new Intl.DateTimeFormat("fr-FR", { timeZone: FUSEAU, weekday: "long" }).format(new Date(semaine.p_from)), "lundi", "la semaine commence le lundi");
  await resultat(page).getByText(/une position toutes les 5 minutes est affichée/).waitFor();
  await resultat(page).getByText(/Les positions que vous avez demandées et celles d’un SOS sont toutes affichées/).waitFor();

  const avantSemainePrec = s.recues("RPC location_track").length;
  await page.getByRole("button", { name: "Semaine précédente" }).click();
  await jusquA(() => s.recues("RPC location_track").length === avantSemainePrec + 1, "semaine précédente demandée");
  egal(Date.parse(semaine.p_from) - Date.parse(derniere(s, "RPC location_track").p_from) >= 6.9 * 86_400_000, true, "une semaine plus tôt");
  egal(await fleche(page, "Semaine suivante").getAttribute("aria-disabled"), "false", "« Semaine suivante » doit ramener à cette semaine");

  const avantMois = s.recues("RPC location_track").length;
  await choisir(page, "Ce mois-ci");
  // La demande du mois part un instant après l'appui : sans attendre, on lirait encore celle de la semaine.
  await jusquA(() => s.recues("RPC location_track").length > avantMois, "mois demandé");
  const mois = new Intl.DateTimeFormat("fr-FR", { timeZone: FUSEAU, month: "long", year: "numeric" }).format(new Date(derniere(s, "RPC location_track").p_from));
  egal((await titreDePeriode(page)).toLowerCase(), mois, "mois affiché");
  await resultat(page).getByText(/une position toutes les 15 minutes est affichée/).waitFor();
  egal(jourLocal(derniere(s, "RPC location_track").p_from, FUSEAU).slice(8), "01", "le mois commence le 1er");
  await aucuneErreur(page, "semaine et mois");
});

cas("Ce mois-ci : toujours le mois en cours, même en venant d'une semaine du mois d'avant", "location", hierEtAujourdhui, async ({ page }) => {
  const enCours = new Intl.DateTimeFormat("fr-FR", { timeZone: FUSEAU, month: "long", year: "numeric" }).format(new Date());
  const bouton = periode(page).getByRole("button", { name: "Ce mois-ci", exact: true });
  await choisir(page, "Semaine");
  for (let n = 0; n < 5; n++) await fleche(page, "Semaine précédente").click();   // 35 jours : forcément un mois passé
  await bouton.click();
  egal((await titreDePeriode(page)).toLowerCase(), enCours, "mois affiché par « Ce mois-ci »");
  egal(await bouton.getAttribute("aria-pressed"), "true", "« Ce mois-ci » est choisi");
  await fleche(page, "Mois précédent").click();
  verifier((await titreDePeriode(page)).toLowerCase() !== enCours, "la flèche mène au mois d'avant");
  egal(await bouton.getAttribute("aria-pressed"), "false", "un autre mois n'est pas « Ce mois-ci »");
  await aucuneErreur(page, "ce mois-ci");
});

/* ===================== Aujourd'hui : rien de figé ============================ */
/** Le téléphone envoie une position ; la page l'apprend (ici au retour au premier plan : le serveur simulé n'a pas de canal en direct). */
async function positionArrive(s, page, lieu, quand = a(0, 14, 0), { figee = false } = {}) {
  const lues = s.recues("GET location_fixes").length;
  const sosLues = s.recues("GET sos_events").filter((r) => r.params.has("child_id")).length;
  s.tables.location_fixes.unshift(position(quand, lieu));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await jusquA(() => s.recues("GET location_fixes").length > lues
    && s.recues("GET sos_events").filter((r) => r.params.has("child_id")).length > sosLues,
  "dernières positions et SOS relus");
  if (figee) await pause(120);
  else await repos(page);
}
cas("Aujourd'hui : une position qui arrive est ajoutée à la journée affichée, sans relire plus d'une fois par 30 secondes", "location", hierEtAujourdhui, async ({ s, page }) => {
  // Horloge figée en milieu de journée (14 h Paris) : même si l'essai tourne entre 0 h et 0 h 21,
  // la position qui arrive reste à plus de 20 min de celle de 00:01 et forme une étape distincte.
  // La session factice est alignée sur cette heure simulée (expires_at +2 h) pour éviter les
  // tempêtes de rafraîchissement /auth/v1/token qui dépassent le verrou de 10 s lors d'un fastForward.
  const quatorzeH = new Date(a(0, 14, 0));
  const expSimule = Math.floor(quatorzeH.getTime() / 1000) + 7200;
  await page.evaluate((exp) => {
    const cle = "sb-demo-cocon-auth-token";
    const brut = localStorage.getItem(cle);
    if (!brut) return;
    const sess = JSON.parse(brut);
    sess.expires_at = exp;
    localStorage.setItem(cle, JSON.stringify(sess));
  }, expSimule);
  await page.route("**/auth/v1/token*", async (route) => {
    const raw = await page.evaluate(() => localStorage.getItem("sb-demo-cocon-auth-token"));
    const sess = raw ? JSON.parse(raw) : {};
    sess.expires_at = expSimule;
    sess.expires_in = 7200;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(sess),
    });
  });
  await page.clock.install({ time: quatorzeH });
  await page.clock.pauseAt(quatorzeH);
  await choisir(page, "Hier");
  await resultat(page).getByText("33 positions · 4 arrêts · 2 trajets").waitFor();
  const depart = s.recues("RPC location_track").length;
  const lectures = () => s.recues("RPC location_track").length - depart;
  await choisir(page, "Aujourd’hui");
  await resultat(page).getByText("1 position · 0 arrêt · 0 trajet").waitFor();
  egal(lectures(), 1, "journée lue une fois");

  await positionArrive(s, page, ECOLE, a(0, 14, 0), { figee: true });
  await page.clock.fastForward(20_000);
  await pause(80);
  egal(lectures(), 1, "20 secondes après la lecture : pas encore relue");
  await page.clock.fastForward(11_000);
  await resultat(page).getByText(/^2 positions · /).waitFor();
  egal(lectures(), 2, "journée relue une fois");
  egal(await page.locator(".trip-step", { hasText: "École des Tilleuls" }).count(), 1, "la position arrivée est écrite dans la liste");

  // Deux positions coup sur coup : une seule relecture, 30 secondes après la précédente.
  await positionArrive(s, page, entre(MAISON, ECOLE, 1 / 2), a(0, 14, 1), { figee: true });
  await positionArrive(s, page, MAISON, a(0, 14, 2), { figee: true });
  await page.clock.fastForward(10_000);
  await pause(80);
  egal(lectures(), 2, "pas de relecture à chaque position");
  await page.clock.fastForward(21_000);
  await resultat(page).getByText(/^4 positions · /).waitFor();
  egal(lectures(), 3, "une seule relecture pour les deux positions");

  // Hier est terminé : une position qui arrive aujourd'hui n'y change rien, rien n'est relu.
  await fleche(page, "Jour précédent").click();
  await resultat(page).getByText("33 positions · 4 arrêts · 2 trajets").waitFor();
  const avant = lectures();
  await positionArrive(s, page, ECOLE, a(0, 14, 5), { figee: true });
  await page.clock.fastForward(60_000);
  await pause(80);
  egal(lectures(), avant, "journée passée : aucune relecture");
  await aucuneErreur(page, "journée d'aujourd'hui");
});

cas("D11 — L'historique des trajets se rafraîchit quand sa période contient aujourd'hui, même si la carte affiche Hier ou Récent", "location", hierEtAujourdhui, async ({ s, page }) => {
  const quatorzeH = new Date(a(0, 14, 0));
  const expSimule = Math.floor(quatorzeH.getTime() / 1000) + 7200;
  await page.evaluate((exp) => {
    const cle = "sb-demo-cocon-auth-token";
    const brut = localStorage.getItem(cle);
    if (!brut) return;
    const sess = JSON.parse(brut);
    sess.expires_at = exp;
    localStorage.setItem(cle, JSON.stringify(sess));
  }, expSimule);
  await page.route("**/auth/v1/token*", async (route) => {
    const raw = await page.evaluate(() => localStorage.getItem("sb-demo-cocon-auth-token"));
    const sess = raw ? JSON.parse(raw) : {};
    sess.expires_at = expSimule;
    sess.expires_in = 7200;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(sess),
    });
  });
  await page.clock.install({ time: quatorzeH });
  await page.clock.pauseAt(quatorzeH);

  // Carte sur une période passée (« Hier ») ; Historique des trajets sur « 7 jours » (contient aujourd'hui).
  await choisir(page, "Hier");
  await resultat(page).getByText("33 positions · 4 arrêts · 2 trajets").waitFor();
  await ouvrirTiroir(page, "location-history-drawer");
  const carteTrajets = page.getByTestId("trips-history-card");
  await carteTrajets.getByRole("button", { name: "7 jours", exact: true }).click();
  await jusquA(async () => (await carteTrajets.locator(".trip-history-item").count()) === 2, "2 trajets sur 7 jours (hier)");

  const lecturesTrajets = () => s.recues("RPC location_track").filter((r) => jourLocal(r.corps.p_from, FUSEAU) === jour(6)).length;
  const avant = lecturesTrajets();
  // Un nouveau trajet a lieu aujourd'hui (14:00 Maison -> 14:05 École) alors que la carte reste sur Hier.
  s.tables.location_fixes.unshift(position(a(0, 14, 0), MAISON));
  await positionArrive(s, page, ECOLE, a(0, 14, 5), { figee: true });
  await page.clock.fastForward(15_000);
  await pause(80);
  egal(lecturesTrajets(), avant, "aucune relecture avant le délai minimal");
  await page.clock.fastForward(300_000);
  await jusquA(() => lecturesTrajets() === avant + 1, "D11 : l'historique des trajets est relu même quand la carte affiche Hier");
  await jusquA(async () => (await carteTrajets.locator(".trip-history-item").count()) === 3, "D11 : le nouveau trajet d'aujourd'hui apparaît dans l'historique");
});

cas("D09 — Un repère distinct et daté marque la position actuelle hors du tracé affiché, jamais relié au trajet", "location", hierEtAujourdhui, async ({ s, page }) => {
  const quatorzeH = new Date(a(0, 14, 0));
  const expSimule = Math.floor(quatorzeH.getTime() / 1000) + 7200;
  await page.evaluate((exp) => {
    const cle = "sb-demo-cocon-auth-token";
    const brut = localStorage.getItem(cle);
    if (!brut) return;
    const sess = JSON.parse(brut);
    sess.expires_at = exp;
    localStorage.setItem(cle, JSON.stringify(sess));
  }, expSimule);
  await page.route("**/auth/v1/token*", async (route) => {
    const raw = await page.evaluate(() => localStorage.getItem("sb-demo-cocon-auth-token"));
    const sess = raw ? JSON.parse(raw) : {};
    sess.expires_at = expSimule;
    sess.expires_in = 7200;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(sess),
    });
  });
  await page.clock.install({ time: quatorzeH });
  await page.clock.pauseAt(quatorzeH);

  // 1) Aujourd'hui : avant la relecture (30 s), la nouvelle position a son repère « Position actuelle » distinct et daté, non relié au tracé.
  await choisir(page, "Hier");
  await resultat(page).getByText("33 positions · 4 arrêts · 2 trajets").waitFor();
  await choisir(page, "Aujourd’hui");
  await resultat(page).getByText("1 position · 0 arrêt · 0 trajet").waitFor();
  const repere = page.locator(".map-frame .map-marker-current");
  egal(await repere.count(), 0, "la position actuelle est déjà dans le tracé d'aujourd'hui");

  await positionArrive(s, page, ECOLE, a(0, 14, 0), { figee: true });
  await jusquA(async () => (await repere.count()) === 1, "D09 : repère distinct de la position actuelle avant la relecture des 30 s");
  egal(await traits(page), 0, "D09 : la position actuelle hors tracé n'est pas reliée au trajet");
  await repere.click();
  const popup = page.locator(".map-frame .leaflet-popup-content");
  await popup.waitFor();
  const textePopup = propre(await popup.innerText());
  verifier(/Position actuelle/i.test(textePopup) && /14:00/.test(textePopup),
    `D09 : le repère doit être daté (« Position actuelle » + heure), lu « ${textePopup} »`);

  // Après la relecture (31 s), la position fait partie du tracé : le repère séparé s'efface.
  await page.clock.fastForward(31_000);
  await resultat(page).getByText(/^2 positions · /).waitFor();
  await jusquA(async () => (await repere.count()) === 0, "une fois la position intégrée au tracé, plus de repère séparé");

  // 2) Période passée multi-jours (« Semaine précédente ») : recentrer sur la position actuelle affiche aussi le repère distinct, jamais relié.
  await choisir(page, "Semaine");
  await page.getByRole("button", { name: "Semaine précédente" }).click();
  await page.clock.fastForward(1_000);
  await page.getByTestId("map-recenter").click();
  await jusquA(async () => (await repere.count()) === 1, "D09 : repère distinct en recentrant sur la position actuelle depuis une période passée");
  egal(await traits(page), 0, "D09 : jamais relié au tracé d'une période passée");
});

cas("Écran de 320 px, texte agrandi à 200 % : la période, ses dates et la liste des arrêts ne dépassent pas", "location", hierEtAujourdhui, async ({ page }) => {
  const depasse = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await fleche(page, "Jour précédent").click();
  await resultat(page).getByText("33 positions · 4 arrêts · 2 trajets").waitFor();
  egal(await depasse(), 0, "journée et liste des arrêts à 320 px");
  await choisir(page, "De… à…");
  await page.getByLabel("Du", { exact: true }).fill(jour(120));
  await page.getByText(/Les positions sont gardées 90 jours au plus/).waitFor();
  egal(await depasse(), 0, "deux dates et message de refus à 320 px");
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await repos(page);
  egal(await depasse(), 0, "deux dates, texte à 200 %");
  await choisir(page, "Semaine");
  await resultat(page).getByText(/une position toutes les 5 minutes est affichée/).waitFor();
  egal(await depasse(), 0, "semaine, texte à 200 %");
  await capture(page, "trajets-320");
}, aJour, { width: 320, height: 700 });

/* ============================ De… à… ========================================= */
cas("De… à… : une date à venir, plus de 90 jours ou deux dates à l'envers sont refusées, sans rien demander au serveur", "location", hierEtAujourdhui, async ({ s, page }) => {
  await resultat(page).getByText("1 position · 0 arrêt · 0 trajet").waitFor();
  const avant = s.recues("RPC location_track").length;
  await choisir(page, "De… à…");
  const [du, au] = [page.getByLabel("Du", { exact: true }), page.getByLabel("Au", { exact: true })];
  egal([await du.inputValue(), await au.inputValue()], [jour(6), jour(0)], "les sept derniers jours proposés");
  egal([await du.getAttribute("min"), await au.getAttribute("max")], [jour(89), jour(0)], "bornes du calendrier : 90 jours, aujourd'hui compris");
  await jusquA(() => s.recues("RPC location_track").length === avant + 1, "période proposée lue");
  egal(derniere(s, "RPC location_track"), { p_child_id: CHILD, p_from: a(6, 0), p_to: a(-1, 0) }, "du premier jour à minuit au lendemain du dernier");

  await au.fill(jour(-1));
  await page.getByText("Cette date n’est pas encore arrivée : choisissez aujourd’hui au plus tard.").waitFor();
  await au.fill(jour(3));
  await du.fill(jour(120));
  await page.getByText(/Les positions sont gardées 90 jours au plus : choisissez une date à partir du/).waitFor();
  await du.fill(jour(1));
  await page.getByText("La première date doit être avant la seconde.").waitFor();
  await du.fill("");
  await page.getByText("Choisissez deux dates.").waitFor();
  egal(await du.getAttribute("aria-invalid"), "true", "champ signalé invalide");
  await repos(page);
  // Seule la saisie valide du milieu (du jour −6 au jour −3) est partie : jamais une date à venir, jamais plus de 90 jours.
  egal(s.recues("RPC location_track").slice(avant).map((r) => [r.corps.p_from, r.corps.p_to]), [[a(6, 0), a(-1, 0)], [a(6, 0), a(2, 0)]],
    "périodes demandées au serveur pendant les saisies refusées");

  await du.fill(jour(4));
  await au.fill(jour(1));
  await jusquA(() => s.recues("RPC location_track").length === avant + 4, "période valide lue");
  egal(derniere(s, "RPC location_track"), { p_child_id: CHILD, p_from: a(4, 0), p_to: a(0, 0) }, "période valide demandée");
  egal(await page.locator("#period-custom-error").count(), 0, "le message d'erreur est retiré");
  await resultat(page).getByText("33 positions · 4 arrêts · 2 trajets").waitFor();
  // Plusieurs jours : le jour est rappelé en tête de ses étapes.
  egal(propre(await page.locator(".trip-day").first().innerText()), enToutesLettres(1), "jour rappelé dans la liste");

  await du.fill(jour(89));
  await jusquA(() => s.recues("RPC location_track").length === avant + 5, "90 jours lus");
  await resultat(page).getByText(/une position toutes les 45 minutes est affichée/).waitFor();
});

/* ============================ Conservation =================================== */
cas("Conservation : une période plus longue que la durée gardée est dite, le réglage n'est jamais changé tout seul", "location",
  (t) => { hierEtAujourdhui(t); t.location_settings[0].retention_days = 7; }, async ({ s, page }) => {
    egal(await page.getByTestId("retention-note").count(), 0, "aujourd'hui est gardé : rien à dire");
    await choisir(page, "De… à…");
    await page.getByLabel("Du", { exact: true }).fill(jour(20));
    const note = page.getByTestId("retention-note");
    await note.waitFor();
    const premierGarde = new Intl.DateTimeFormat("fr-FR", { timeZone: FUSEAU, day: "numeric", month: "long", year: "numeric" }).format(new Date(a(7, 12)));
    egal(propre(await note.locator("p").innerText()), `Vous gardez 7 jours de positions : rien avant le ${premierGarde}. Vous pouvez garder 7, 30 ou 90 jours. Ce choix ne vaut que pour l’avenir : les positions déjà supprimées ne reviennent pas.`, "ce que le parent lit");
    await note.getByRole("button", { name: "Changer la durée de conservation" }).click();
    const reglage = page.locator("#location-retention");
    egal(await page.locator("label", { has: reglage }).evaluate((el) => el.firstChild.textContent.trim()), "Conservation", "nom du réglage visé");
    verifier(await reglage.evaluate((el) => el === document.activeElement), "le bouton mène au réglage « Conservation »");
    egal(await reglage.inputValue(), "7", "le réglage n'a pas bougé");
    await page.getByText(/Conservation : ce choix ne vaut que pour l’avenir/).waitFor();
    egal(s.ecritures("location_settings").length, 0, "aucun réglage enregistré sans le parent");
    await capture(page, "trajets-conservation");
  });

cas("Conservation : fréquence serrée et longue durée, le nombre de positions gardées est annoncé", "location",
  (t) => { hierEtAujourdhui(t); Object.assign(t.location_settings[0], { periodic_interval_sec: 60, retention_days: 90 }); }, async ({ page }) => {
    await ouvrirTiroir(page, "location-settings-drawer");
    const annonce = page.getByTestId("volume-hint");
    await annonce.waitFor();
    egal(propre(await annonce.innerText()).startsWith("À cette fréquence, 90 jours de conservation font environ 130 000 positions gardées."), true, "ordre de grandeur annoncé");
    await page.locator("#location-retention").selectOption("7");
    await jusquA(async () => (await annonce.count()) === 0, "7 jours à une minute : plus rien à annoncer");
  });

/* ============================== Effacer ====================================== */
/** 1 100 positions aujourd'hui (les 1 000 dernières n'en sortent pas), hier, et un jour d'il y a 40 jours. */
const beaucoup = (t) => {
  const maintenant = Date.parse(a(0, 0, 1));
  t.location_fixes = [...hier(), ...hier(40).slice(0, 5),
    ...Array.from({ length: 1100 }, (_, i) => position(new Date(maintenant - i).toISOString(), MAISON))];
  t.location_settings[0].retention_days = 90;
};
cas("Effacer : la liste des jours vient du serveur, au-delà des 1 000 dernières positions, et un jour effacé ne reste nulle part", "location", beaucoup, async ({ s, page }) => {
  await ouvrirTiroir(page, "location-history-drawer");
  await jusquA(async () => (await joursAEffacer(page).count()) === 3, "trois jours listés (les 1 000 dernières positions n'en montrent qu'un)");
  egal((await joursAEffacer(page).allInnerTexts()).map(propre), [
    `${jourEtMois(0)} de 00:00 à 00:01 1100`,
    `${jourEtMois(1)} de 07:00 à 18:30 33`,
    `${jourEtMois(40)} de 07:00 à 08:00 5`,
  ], "jour, heures et nombre de positions");

  // Le parent regarde le jour d'il y a 40 jours, puis l'efface.
  await choisir(page, "De… à…");
  await page.getByLabel("Du", { exact: true }).fill(jour(40));
  await page.getByLabel("Au", { exact: true }).fill(jour(40));
  await resultat(page).getByText("5 positions · 1 arrêt · 0 trajet").waitFor();
  await joursAEffacer(page).nth(2).locator("input.row-check").check();
  const outils = page.locator('.erase-bar[data-erase="locations"]');
  await outils.getByRole("button", { name: "Supprimer la sélection" }).click();
  const confirmer = outils.getByRole("button", { name: /^Effacer définitivement/ });
  await jusquA(() => confirmer.isEnabled(), "aperçu de l'effacement");
  await confirmer.click();
  await outils.getByText("5 éléments effacés.").waitFor();
  egal(s.recues("RPC history_erase").filter((r) => !r.corps.p_dry_run).at(-1).corps.p_periods, [{ from: a(40, 0), to: a(39, 0) }], "jour effacé : de minuit à minuit");
  await jusquA(async () => (await joursAEffacer(page).count()) === 2, "le jour effacé quitte la liste");
  await resultat(page).getByText("Aucune position pendant cette période.").waitFor();
  egal(await page.locator(".trip-step").count(), 0, "ses arrêts ne restent pas à l'écran");
});

/* =============================== Repli ======================================= */
const commeAvant = async (page) => {
  const jours = carteDeLaCarte(page).locator(".seg button");
  await jusquA(async () => (await jours.count()) === 3, "« Récent » et un bouton par jour, comme avant");
  egal(await jours.first().innerText(), "Récent", "premier bouton");
  egal(await periode(page).count(), 0, "pas de choix Jour / Semaine / Mois");
  await jours.nth(2).click();
  await page.getByText("Trajet du jour sélectionné (33 points).").waitFor();
  await ouvrirTiroir(page, "location-history-drawer");
  egal(await joursAEffacer(page).count(), 2, "jours à effacer : ceux des positions chargées");
  await aucuneErreur(page, "serveur pas encore à jour");
};
cas("Repli : serveur sans les fonctions (réponse vide), la page marche comme avant, sans message", "location", hierEtAujourdhui,
  async ({ page }) => { await commeAvant(page); }, null);
cas("Repli : serveur sans les fonctions (fonction inconnue), la page marche comme avant, sans message", "location", hierEtAujourdhui,
  async ({ page }) => { await commeAvant(page); }, (s) => { s.refuser("RPC location_days", ABSENTE); s.refuser("RPC location_track", ABSENTE); });
cas("Repli : la liste des jours répond mais pas les trajets, le choix d'un jour revient à l'affichage d'avant", "location", hierEtAujourdhui, async ({ page }) => {
  await commeAvant(page);
}, (s) => { s.rpc.location_days = location_days; s.refuser("RPC location_track", ABSENTE); });
cas("Repli : une panne du serveur pendant la lecture d'une période est dite, avec « Réessayer »", "location", hierEtAujourdhui, async ({ s, page }) => {
  const panne = s.refuser("RPC location_track", { statut: 503, message: "indisponible" });
  await choisir(page, "Hier");
  await resultat(page).getByText(/Les positions de cette période n’ont pas pu être lues/).waitFor();
  panne.retirer();
  await resultat(page).getByRole("button", { name: "Réessayer" }).click();
  await resultat(page).getByText("33 positions · 4 arrêts · 2 trajets").waitFor();
});

/* ================= Consultation notée au journal, comme avant ================= */
cas("Journal : ouvrir la page note la consultation une fois ; lire une période n'écrit rien de plus", "location", hierEtAujourdhui, async ({ s, page }) => {
  await jusquA(() => s.recues("RPC audit_view").length === 1, "consultation notée à l'ouverture");
  egal(s.recues("RPC audit_view")[0].corps, { p_child_id: CHILD, p_what: "location_map" }, "ce qui est noté");
  await page.getByRole("button", { name: "Jour précédent" }).click();
  await resultat(page).getByText("33 positions · 4 arrêts · 2 trajets").waitFor();
  await choisir(page, "Ce mois-ci");
  await repos(page);
  egal(s.recues("RPC audit_view").length, 1, "une seule note par demi-heure, quelle que soit la période");
});

/* ========================= Demander la position =============================== */
/** Le téléphone de Léa répond : position envoyée ([lieu]), puis compte rendu. */
function repondre(s, lieu, plus = {}) {
  s.tables.location_fixes.unshift(position(new Date().toISOString(), lieu, { source: "on_demand", accuracy_m: 8, ...plus }));
  for (const c of s.tables.commands) if (c.type === "locate" && c.status === "pending") Object.assign(c, { status: "acked", acked_at: new Date().toISOString(), result_code: "position_sent" });
}
const heure = () => new Intl.DateTimeFormat("fr-FR", { timeZone: FUSEAU, hour: "2-digit", minute: "2-digit" }).format(new Date());
/** La phrase attendue, à une minute près (l'essai peut passer d'une minute à l'autre). */
async function reponseLue(page, debut, fin) {
  const lue = page.getByTestId("locate-answer");
  await lue.waitFor({ timeout: 20_000 });
  const texte = propre(await lue.innerText());
  const possibles = [...new Set([debut, heure()])].map((h) => `Exécutée ${fin.replace("{heure}", h)}`);
  verifier(possibles.includes(texte), `réponse à la demande : attendu « ${possibles[0]} », lu « ${texte} »`);
}

const carteDemande = (page) => page.getByTestId("location-locate-card");

cas("Demander la position (Localisation) : tout en haut, utilisable pendant l'attente, puis résultat en clair", "location", hierEtAujourdhui, async ({ s, page }) => {
  const bouton = carteDemande(page).getByRole("button", { name: "Demander la position" });
  // Lot A3 : le bouton est tout en haut de Localisation, visible sans défiler, et sans doublon sur la page.
  egal(await page.getByRole("button", { name: "Demander la position" }).count(), 1, "un seul bouton Demander la position");
  const box = await bouton.boundingBox();
  verifier(box && box.y + box.height <= 800, "le bouton se voit sans défiler");
  await bouton.click();
  await carteDemande(page).getByText(/^Envoyée Demande envoyée\. Le téléphone la prend/).waitFor();
  egal(await bouton.getAttribute("aria-busy"), "true", "demande en cours annoncée");
  verifier(await bouton.isEnabled(), "le bouton est désactivé pendant sa propre demande");
  await bouton.click();
  egal(s.ecritures("commands").length, 1, "un second appui pendant l'attente n'envoie pas une seconde demande");
  egal(s.ecritures("commands")[0].corps, { family_id: FAM, child_id: CHILD, device_id: DEV, type: "locate", payload: {} }, "demande envoyée au téléphone actif");

  const debut = heure();
  repondre(s, entre(MAISON, ECOLE, 1 / 3));
  // À 215 m du centre de « Maison » (rayon 150 m) : hors de la zone, distance arrondie à 10 m.
  await reponseLue(page, debut, "Léa était à 210 m de « Maison » à {heure} (précision ±8 m).");
  egal(await periode(page).getByRole("button", { name: "Récent" }).getAttribute("aria-pressed"), "true", "la carte revient aux dernières positions");
  await jusquA(async () => (await anneaux(page)) === 1, "la position reçue est entourée sur la carte");
  egal(await bouton.getAttribute("aria-busy"), "false", "demande terminée");
  await capture(page, "trajets-position-demandee");
});

cas("Demander la position (Localisation) : dans une zone, c'est son nom qui est écrit ; position peu précise, c'est dit", "location", hierEtAujourdhui, async ({ s, page }) => {
  await carteDemande(page).getByRole("button", { name: "Demander la position" }).click();
  await jusquA(() => s.ecritures("commands").length === 1, "demande envoyée");
  const debut = heure();
  repondre(s, ECOLE, { accuracy_m: 900 });
  await reponseLue(page, debut, "Léa était dans la zone « École des Tilleuls » à {heure} (précision ±900 m).");
  await carteDemande(page).getByText(/Position peu précise : le téléphone s’est repéré sans GPS/).waitFor();
});

cas("Demander la position (Localisation) : le téléphone ne peut pas répondre, la raison est écrite et aucune position n'est annoncée", "location", hierEtAujourdhui, async ({ s, page }) => {
  await carteDemande(page).getByRole("button", { name: "Demander la position" }).click();
  await jusquA(() => s.ecritures("commands").length === 1, "demande envoyée");
  Object.assign(s.tables.commands.find((c) => c.type === "locate"), { status: "failed", result_code: "location_unavailable" });
  await carteDemande(page).getByText("Aucune position : le téléphone n’a pas pu se localiser (localisation éteinte ou pas de signal).").waitFor({ timeout: 20_000 });
  egal(await page.getByTestId("locate-answer").count(), 0, "aucune position annoncée");
});

const carteOuEst = (page) => page.locator("section", { has: page.getByRole("heading", { name: "Où est Léa ?" }) });
cas("Vue d'ensemble (Lot A3) : « Où est Léa ? » et « À table ! » ne sont plus sur l'accueil", "overview", hierEtAujourdhui, async ({ s, page }) => {
  await page.getByRole("heading", { name: "7 derniers jours" }).waitFor();
  egal(await carteOuEst(page).count(), 0, "pas de carte « Où est Léa ? » sur Vue d'ensemble");
  egal(await page.getByRole("heading", { name: "À table !" }).count(), 0, "pas de carte « À table ! » sur Vue d'ensemble");
  egal([s.recues("GET location_fixes").length, s.recues("RPC audit_view").length, s.recues("RPC location_track").length], [0, 0, 0],
    "à l'ouverture : aucune position lue, rien au journal");
});

const enMemeTemps = Math.max(1, Math.min(3, availableParallelism()));
const total = lesCas.length;
await Promise.all(Array.from({ length: enMemeTemps }, async () => {
  for (let c = lesCas.shift(); c; c = lesCas.shift()) await jouer(c);
}));
await app.arreter();
if (!total || echecs.length) {
  console.log(total ? `\n✗ trajets par période : ${echecs.length} cas en échec sur ${total}` : `\n✗ aucun cas ne contient « ${demande} »`);
  process.exit(1);
}
console.log(`\n✓ trajets par période : ${total} cas réussis`);
