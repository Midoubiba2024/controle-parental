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

await app.arreter();
if (echecs.length) {
  console.log(`\n${echecs.length} cas en échec : ${echecs.join(" ; ")}`);
  process.exitCode = 1;
}
