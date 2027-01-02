#!/usr/bin/env node
/* =============================================================================
   Observation n° 14 — « Réseaux sociaux et vidéo », dans un vrai navigateur.
                                        npm run e2e:tous -- reseaux-video
                          un seul thème : node e2e/reseaux-video.mjs "Applications"
   Le détail des pages et des vidéos vues n'est pas relevé (il faudrait lire l'écran).
   Ce parcours vérifie ce que l'application parent montre à la place :
     - Filtrage › journal : la vue « Réseaux sociaux et vidéo » range les noms de sites
       déjà relevés sous leur service connu, jour par jour, date et heure en entier ;
     - Applications : tableau par jour des applications de réseaux sociaux et de vidéo
       (durée, ouvertures, dernière utilisation), sur 7 puis 30 jours ;
     - l'encadré « Ce qui ne se voit pas, et pourquoi » et le guide des outils officiels,
       toujours là, même sans aucune donnée ;
     - rien de plus n'est lu ni envoyé : aucune écriture, aucune fonction du serveur,
       aucune adresse extérieure (les liens officiels ne partent que si le parent les touche).
   Chaque cas a sa page et son serveur simulé ; tous vont au bout même si l'un échoue.
   Données 100 % fictives (famille DURAND, enfant Léa), aucun accès réseau réel.
   ============================================================================= */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { creerServeur, demarrer, pause } from "./lib/console-simulee.mjs";
import { TABLES, dayKey } from "./fixtures.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const LEA = TABLES.children[0].id;
const DEV = TABLES.devices[0].id;
const MIN = 60_000;
const H = 60 * MIN;
/** Fuseau des pages ouvertes par e2e/lib/console-simulee.mjs. */
const FUSEAU = "Europe/Paris";
const il = (ms) => new Date(Date.now() - ms).toISOString();
/** Texte sans espaces insécables ni doubles. */
const propre = (x) => x.replace(/\s+/g, " ").trim();

// Textes et liens attendus : lus dans le catalogue et la liste des liens, jamais recopiés ici.
const tmp = mkdtempSync(join(tmpdir(), "reseaux-video-"));
async function lireModule(rel) {
  const fichier = join(tmp, `${rel.replace(/[\\/]/g, "_")}.mjs`);
  writeFileSync(fichier, ts.transpileModule(readFileSync(join(root, rel), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText);
  return import(pathToFileURL(fichier).href);
}
const fr = (await lireModule("src/i18n/locales/fr.ts")).default;
const { OFFICIAL_TOOLS } = await lireModule("src/lib/officialTools.ts");
const { KNOWN_SERVICES_REVISED } = await lireModule("src/lib/knownServices.ts");
rmSync(tmp, { recursive: true, force: true });
const J = fr.views.filtering.journal;
const AIDE = fr.views.filtering.socialVideoHelp;
const A = fr.views.applications.socialVideo;
/** Texte du catalogue avec ses valeurs ; { one, other } : selon `count`. */
const texte = (modele, valeurs = {}) => Object.entries(valeurs).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v),
  typeof modele === "string" ? modele : valeurs.count === 1 ? modele.one : modele.other);

/* --------------------------- Dates attendues ---------------------------------- */
const majuscule = (x) => x.charAt(0).toUpperCase() + x.slice(1);
const ENTIER = { day: "numeric", month: "long", year: "numeric" };
/** « Dimanche 27 décembre 2026 » : jour d'une date, dans le fuseau de la page. */
const jourEntier = (iso) => majuscule(new Intl.DateTimeFormat("fr-FR", { weekday: "long", ...ENTIER, timeZone: FUSEAU }).format(new Date(iso)));
/** « Dimanche 27 décembre 2026 » : jour d'un relevé (clé AAAA-MM-JJ du téléphone), sans fuseau. */
const jourDeCle = (cle) => majuscule(new Intl.DateTimeFormat("fr-FR", { weekday: "long", ...ENTIER, timeZone: "UTC" }).format(new Date(`${cle}T12:00:00Z`)));
/** « 27 décembre 2026 à 17:24 ». */
const dateHeure = (iso) => texte(fr.units.when.dated, {
  date: new Intl.DateTimeFormat("fr-FR", { ...ENTIER, timeZone: FUSEAU }).format(new Date(iso)),
  time: new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: FUSEAU }).format(new Date(iso)),
});
const cleDuJour = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: FUSEAU }).format(new Date(iso));

/* --------------------------- Journal fictif ------------------------------------ */
// nom de site, catégorie, action, il y a (minutes), service attendu (aucun : pas dans la vue)
const RELEVES = [
  ["youtubei.googleapis.com", null, "rewritten", 38, "youtube"],
  ["rr4---sn-exemple.googlevideo.com", null, "allowed", 39, "youtube"],
  ["i.ytimg.com", null, "allowed", 40, null],                    // vignettes : pas « YouTube »
  ["www.youtube.com", null, "rewritten", 28 * 60, "youtube"],
  ["www.tiktok.com", "social", "blocked", 3 * 60, "tiktok"],
  ["v16-webapp.tiktokcdn-eu.com", "social", "blocked", 3 * 60 + 1, "tiktok"],
  ["www.instagram.com", "social", "blocked", 50 * 60, "instagram"],
  ["www.twitch.tv", null, "allowed", 75 * 60, "twitch"],
  ["www.lumni.fr", null, "allowed", 2 * 60, null],
  ["www.google.fr", null, "rewritten", 52, null],
  ["moninstagram.exemple", null, "allowed", 10, null],           // homonyme : pas Instagram
].map(([domain, category, action, minutes, service], i) => ({
  ligne: { id: `rv-${i + 1}`, child_id: LEA, device_id: DEV, domain, category, action, occurred_at: il(minutes * MIN) }, service,
}));
const journal = (t) => { t.domain_events = RELEVES.map((r) => r.ligne); t.requests = []; };
/** Ce que la vue doit montrer, recalculé ici sans le code de l'application. */
function attenduJournal() {
  const par = new Map();
  for (const { ligne, service } of RELEVES) {
    if (!service) continue;
    const s = par.get(service) ?? { service, dernier: ligne.occurred_at, jours: new Map() };
    if (ligne.occurred_at > s.dernier) s.dernier = ligne.occurred_at;
    const cle = cleDuJour(ligne.occurred_at);
    const j = s.jours.get(cle) ?? { cle, adresses: new Set(), bloque: 0, contacte: 0, dernier: ligne.occurred_at };
    j.adresses.add(ligne.domain);
    if (ligne.action === "blocked") j.bloque++; else j.contacte++;
    if (ligne.occurred_at > j.dernier) j.dernier = ligne.occurred_at;
    s.jours.set(cle, j);
    par.set(service, s);
  }
  return [...par.values()].sort((a, b) => (a.dernier < b.dernier ? 1 : -1))
    .map((s) => ({ ...s, jours: [...s.jours.values()].sort((a, b) => (a.cle < b.cle ? 1 : -1)) }));
}

/* --------------------------- Temps d'écran fictif ------------------------------- */
const TIKTOK = "com.zhiliaoapp.musically";
const YOUTUBE_KIDS = "com.google.android.apps.youtube.kids";
const DERNIER_TIKTOK = il(35 * MIN);
// TikTok : le téléphone ne lui donne aucun type → c'est la liste de l'application parent qui le range.
// « Films » : inconnu de la liste, mais déclaré « vidéo » sur le téléphone. « Coloriage » : ni l'un ni l'autre.
// « Messages » (SMS) : déclaré « social » sur Android → exclu (messagerie, Lot A6).
const PLUS = [
  { package_name: TIKTOK, app_label: "TikTok", category: null, minutes: 65, launch_count: 9, jour: 0, last_used_at: DERNIER_TIKTOK },
  { package_name: TIKTOK, app_label: "TikTok", category: null, minutes: 20, launch_count: 2, jour: 1, last_used_at: il(26 * H) },
  { package_name: "com.exemple.films", app_label: "Films", category: "video", minutes: 25, launch_count: 1, jour: 0, last_used_at: il(4 * H) },
  { package_name: "com.google.android.apps.messaging", app_label: "SMS du téléphone", category: "social", minutes: 15, launch_count: 6, jour: 0, last_used_at: il(2 * H) },
  { package_name: "com.exemple.coloriage", app_label: "Coloriage", category: "image", minutes: 240, launch_count: 30, jour: 0, last_used_at: il(H) },
].map(({ minutes, jour, ...r }, i) => ({ id: `rv-u${i}`, child_id: LEA, device_id: DEV, day: dayKey(jour), total_foreground_ms: minutes * MIN, ...r }));
const tempsEcran = (t) => { t.usage_daily = [...t.usage_daily, ...PLUS].sort((a, b) => b.day.localeCompare(a.day)); };
/** Durée comme l'écrit l'application : « 48 min », « 2 h », « 1 h 05 ». */
function duree(ms) {
  const total = Math.round(ms / MIN), h = Math.floor(total / 60), m = total % 60;
  if (h === 0) return texte(fr.units.duration.minutes, { m });
  return m === 0 ? texte(fr.units.duration.hours, { h }) : texte(fr.units.duration.hoursMinutes, { h, mm: String(m).padStart(2, "0") });
}

const app = await demarrer({ nom: "reseaux-video", port: 4192 });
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
  let ouverte = null;
  try {
    ouverte = await app.ouvrir(serveur, vue, options);
    // Tout ce que la page demande, pour dire ce qui part (ou non) quand le parent touche quelque chose.
    const demandes = [];
    ouverte.page.on("request", (r) => demandes.push({ methode: r.method(), url: r.url() }));
    await essai({ s: serveur, page: ouverte.page, demandes });
    egal(ouverte.erreurs.join(" | "), "", "aucune erreur dans la page");
    console.log(`✓ ${nom}`);
  } catch (e) {
    echecs.push(nom);
    console.log(`✗ ${nom}\n    ${String(e?.message ?? e).split("\n").slice(0, 6).join("\n    ")}`);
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
/** Laisse la page finir : réponses servies, puis deux images affichées. */
async function repos(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await pause(80);
}
const capture = (page, nom) => page.screenshot({ path: join(app.captures, `${nom}.png`), fullPage: true });
const ORDINATEUR = { taille: { width: 1280, height: 900 } };

const vues = (page) => page.getByRole("group", { name: J.viewsLabel });
/** Déplie le tiroir « Journal des sites » s'il est replié (Audit #4). */
async function ouvrirJournal(page) {
  const resume = page.locator("#filter-journal > summary");
  await resume.waitFor();
  if (!(await page.locator("#filter-journal").evaluate((d) => d.open))) await resume.click();
}
/** Ouvre la vue « Réseaux sociaux et vidéo » du journal, sur toute la période chargée. */
async function ouvrirVue(page) {
  await ouvrirJournal(page);
  await vues(page).waitFor();
  const grpPeriode = page.getByRole("group", { name: J.periodLabel });
  if (await grpPeriode.count()) {
    await grpPeriode.getByTestId("period-more-btn").click();
    await grpPeriode.getByTestId("period-more-menu").locator('[data-period="all"]').click();
  }
  await vues(page).getByRole("button", { name: J.view.socialVideo, exact: true }).click();
  await page.getByTestId("social-video-journal").waitFor();
  await repos(page);
}
const encadre = (page) => page.getByTestId("social-video-unseen");
/** Ce qu'une demande touche : « GET domain_events », « RPC history_erase », « EXTERIEUR hôte ». */
function nature({ methode, url }) {
  const u = new URL(url);
  if (u.hostname === "127.0.0.1" || u.hostname === "localhost") return null;       // l'application elle-même
  if (!u.hostname.endsWith(".supabase.co")) return `EXTERIEUR ${u.hostname}`;
  if (methode === "OPTIONS") return null;
  if (u.pathname.startsWith("/rest/v1/rpc/")) return `RPC ${u.pathname.split("/").pop()}`;
  if (u.pathname.startsWith("/rest/v1/")) return `${methode} ${u.pathname.slice("/rest/v1/".length)}`;
  return `AUTRE ${u.pathname}`;
}
/** Rien d'autre que des lectures de tables : ni écriture, ni fonction du serveur, ni adresse extérieure. */
function seulementDesLectures(demandes, quoi) {
  const autres = [...new Set(demandes.map(nature).filter((n) => n && !/^(GET|HEAD) /.test(n)))];
  egal(autres, [], `${quoi} : rien d'autre que des lectures`);
}
/**
 * Ce qui dépasse de l'écran, pour la carte de ce lot (celle qui contient `repere`) :
 *  - `dehors` : ses éléments qui sortent de l'écran (hors tableaux, qui défilent dans leur cadre) ;
 *  - `seule` : de combien la page défile de côté quand cette carte est la seule affichée ;
 *  - `page` : de combien la page entière défile de côté, et `cause` : le plus petit élément HORS de
 *    cette carte dont le retrait réduit ce défilement (défaut d'une autre partie de la page).
 */
const debordements = (page, repere) => page.evaluate((repere) => {
  const racine = document.documentElement;
  const large = racine.clientWidth;
  const defilement = () => racine.scrollWidth - large;
  const carte = document.querySelector(`[data-testid="${repere}"]`).closest(".card");
  // Un élément sans texte (une case à cocher) est décrit par la ligne qui le contient.
  const decrire = (el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} « ${((el.textContent ?? "").trim() || (el.parentElement?.textContent ?? "").trim()).slice(0, 40)} »`;
  const dehors = [];
  for (const el of [carte, ...carte.querySelectorAll("*")]) {
    if (el.closest(".tbl-wrap, .visually-hidden, svg")) continue;
    if (el.parentElement?.closest(".period-picker-scroll")) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right > large + 1 || r.left < -1) dehors.push(`${decrire(el)} (${Math.round(r.left)} → ${Math.round(r.right)})`);
  }
  /** Défilement de la page sans ces éléments (remis ensuite). */
  const sans = (elements) => {
    const avant = elements.map((el) => el.style.display);
    elements.forEach((el) => el.style.setProperty("display", "none", "important"));
    const reste = defilement();
    elements.forEach((el, i) => { el.style.display = avant[i]; });
    return reste;
  };
  const entiere = defilement();
  const autres = [...document.querySelectorAll("main .card")].filter((c) => c !== carte && !c.contains(carte) && !carte.contains(c));
  const seule = sans(autres);
  // Défaut d'une autre partie de la page : on descend vers le plus petit élément dont le retrait suffit.
  let cause = null;
  if (entiere > 0 && seule === 0) {
    let courant = document.querySelector("main");
    for (;;) {
      const suivant = [...courant.children].find((enfant) => !enfant.contains(carte) && sans([enfant]) < entiere)
        ?? [...courant.children].find((enfant) => enfant.contains(carte) && enfant !== carte);
      if (!suivant) break;
      courant = suivant;
      if (!courant.contains(carte)) cause = decrire(courant);
    }
  }
  return { dehors: dehors.slice(0, 4), seule, page: entiere, cause };
}, repere);
/**
 * La carte de ce lot ne dépasse pas et n'élargit pas la page. Un défilement de côté dû à une AUTRE
 * partie de la page est un défaut hors de ce lot : il est signalé (ligne « ! »), pas corrigé ici.
 */
async function rienNeDepasse(page, repere, ou) {
  const { dehors, seule, page: entiere, cause } = await debordements(page, repere);
  egal({ dehors, seule }, { dehors: [], seule: 0 }, "la carte dépasse de l'écran ou élargit la page");
  if (entiere > 0) console.log(`! défaut hors de ce lot, à corriger ailleurs : ${ou}, la page défile de ${entiere} px de côté — ${cause ?? "cause non trouvée"}`);
}

/* ============================== Filtrage › journal ============================== */
for (const width of [375, 1280]) for (const theme of ["light", "dark"]) {
  cas(`Dernier état du journal sur les trois onglets à ${width} px (${theme})`, "filter", (t) => {
    journal(t);
    const midi = new Date();
    midi.setUTCDate(midi.getUTCDate() - 1);
    midi.setUTCHours(11, 0, 0, 0);
    t.domain_events = ["google.fr", "youtube.com"].flatMap((domain, i) =>
      (i ? ["blocked", "rewritten", "allowed"] : ["allowed", "blocked"]).map((action, j) => ({
        ...RELEVES[0].ligne, id: `journal-${i}-${j}`, domain, action, category: action === "blocked" ? "social" : null,
        occurred_at: new Date(+midi + j * 10 * MIN).toISOString(),
      })));
  }, async ({ page, s }) => {
    await ouvrirVue(page);
    const verifierLigne = async (ligne, libelle, historique, index) => {
      await ligne.waitFor();
      const date = dateHeure(s.tables.domain_events[index].occurred_at);
      const note = propre(texte(historique, { when: date }));
      egal(await ligne.locator(".badge.good, .badge.accent, .badge.danger").allTextContents(), [libelle], "un seul état");
      verifier(propre(await ligne.ariaSnapshot()).includes(note), "autre état daté accessible au lecteur d’écran");
      verifier(await ligne.evaluate((el) => [...el.querySelectorAll(".badge, .small")].every((e) => {
        const r = e.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth + 1 && e.scrollWidth <= e.clientWidth + 1;
      })), "état et historique dans l’écran");
    };
    egal(await page.locator("html").getAttribute("data-theme"), theme, "thème");
    await verifierLigne(page.getByTestId("service-youtube"), fr.enums.domainReason.allowed, J.lastBlocked, 2);
    await vues(page).getByRole("button", { name: J.view.search, exact: true }).click();
    await verifierLigne(page.locator("li").filter({ has: page.getByText("Google", { exact: true }) }), J.blockedBadge, J.lastAllowed, 0);
    await vues(page).getByRole("button", { name: J.view.sites, exact: true }).click();
    const site = (nom) => page.locator(".journal-tbl tbody tr").filter({ hasText: nom });
    await verifierLigne(site("google.fr"), J.blockedBadge, J.lastAllowed, 0);
    await verifierLigne(site("youtube.com"), fr.enums.domainReason.allowed, J.lastBlocked, 2);
    verifier(propre(await site("youtube.com").innerText()).includes("bloqué 1 fois · contacté 2 fois"), "compteurs conservés");
  }, { taille: { width, height: 900 }, initialiser: (ctx) => ctx.addInitScript((t) => localStorage.setItem("cp.theme", t), theme) });
}

cas("Filtrage : la vue « Réseaux sociaux et vidéo » remplace « Vidéo » ; « Sites » et « Moteurs de recherche » restent", "filter", journal, async ({ page }) => {
  await ouvrirJournal(page);
  await vues(page).waitFor();
  egal((await vues(page).getByRole("button").allInnerTexts()).map(propre), [J.view.sites, J.view.search, J.view.socialVideo], "vues du journal");
  egal(await vues(page).getByRole("button", { name: J.view.sites, exact: true }).getAttribute("aria-pressed"), "true", "« Sites » à l'ouverture");
  await ouvrirVue(page);
  egal(await vues(page).getByRole("button", { name: J.view.socialVideo, exact: true }).getAttribute("aria-pressed"), "true", "vue choisie");
  // La recherche et le filtre ne servent qu'à la vue « Sites ».
  egal(await page.getByLabel(J.searchLabel).count(), 0, "champ de recherche hors de la vue « Sites »");
  await vues(page).getByRole("button", { name: J.view.search, exact: true }).click();
  await page.getByText(J.searchIntro).waitFor();
  egal(await page.getByTestId("social-video-journal").count(), 0, "la vue « Moteurs de recherche » ne montre pas les réseaux");
  egal(await encadre(page).count(), 0, "l'encadré ne suit pas les autres vues");
}, ORDINATEUR);

cas("Filtrage : chaque service connu, du plus récent au plus ancien, avec son type et ce qui lui est arrivé", "filter", journal, async ({ page }) => {
  await ouvrirVue(page);
  const attendu = attenduJournal();
  egal(await page.locator('[data-testid^="service-"]').evaluateAll((els) => els.map((e) => e.dataset.testid.slice("service-".length))),
    attendu.map((s) => s.service), "services, le plus récent d'abord");
  const tete = async (cle) => propre(await page.getByTestId(`service-${cle}`).locator(".service-head").innerText());
  // Le type est toujours écrit ; « mode restreint » remplace « autorisé » ; un blocage est dit.
  egal(await tete("youtube"), `YouTube ${J.kind.video} ${J.safeBadgeVideo}`, "YouTube");
  egal(await tete("tiktok"), `TikTok ${J.kind.social} ${J.blockedBadge}`, "TikTok : d'abord un réseau social");
  egal(await tete("instagram"), `Instagram ${J.kind.social} ${J.blockedBadge}`, "Instagram");
  egal(await tete("twitch"), `Twitch ${J.kind.video} ${fr.enums.domainReason.allowed}`, "Twitch");
  // Ni vignettes, ni moteur de recherche, ni site ordinaire, ni homonyme.
  const vue = propre(await page.getByTestId("social-video-journal").innerText());
  for (const absent of ["ytimg", "lumni", "google.fr", "moninstagram"]) verifier(!vue.includes(absent), `« ${absent} » ne doit pas être rangé parmi les réseaux et la vidéo`);
  // Phrases de prudence : un nom de service ne prouve pas une visite, un nombre n'est pas un nombre de visites.
  verifier(vue.includes(propre(J.socialVideoIntro)), "phrase « cela ne prouve pas… » affichée");
  verifier(vue.includes(propre(J.countNote)), "rappel « ne comptent pas des visites » affiché");
  await capture(page, "journal-reseaux-video");
}, ORDINATEUR);

cas("Filtrage : par service, une ligne par jour — adresses relevées, nombre, date et heure écrites en entier", "filter", journal, async ({ page }) => {
  await ouvrirVue(page);
  for (const s of attenduJournal()) {
    const bloc = page.getByTestId(`service-${s.service}`);
    const resume = propre(await bloc.locator("p").first().innerText());
    egal(resume, propre(texte(J.serviceSeen, { count: s.jours.length, when: dateHeure(s.dernier) })), `${s.service} : résumé`);
    const lignes = (await bloc.locator("tbody tr").evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText)))).map((l) => l.map(propre));
    egal(lignes, s.jours.map((j) => [
      jourEntier(j.dernier),
      [...j.adresses].sort().join(", "),
      [j.bloque > 0 ? texte(J.blockedCount, { count: j.bloque }) : null, j.contacte > 0 ? texte(J.openedCount, { count: j.contacte }) : null].filter(Boolean).join(" · "),
      dateHeure(j.dernier),
    ]), `${s.service} : lignes`);
  }
  // Forme lisible par un parent : « Dimanche 27 décembre 2026 », « 27 décembre 2026 à 17:24 ».
  const MOIS = "(janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)";
  const premiere = (await page.getByTestId("service-youtube").locator("tbody tr").first().locator("td").allInnerTexts()).map(propre);
  verifier(new RegExp(`^(Lundi|Mardi|Mercredi|Jeudi|Vendredi|Samedi|Dimanche) \\d{1,2} ${MOIS} \\d{4}$`).test(premiere[0]), `jour en entier (${premiere[0]})`);
  verifier(new RegExp(`^\\d{1,2} ${MOIS} \\d{4} à \\d{2}:\\d{2}$`).test(premiere[3]), `date et heure en entier (${premiere[3]})`);
}, ORDINATEUR);

cas("Filtrage : ouvrir la vue et le guide ne lit rien de plus et n'envoie rien", "filter", journal, async ({ page, demandes }) => {
  // Page rechargée : `demandes` contient alors tout ce qu'elle lit d'elle-même, vue « Sites » affichée.
  await page.reload();
  await ouvrirJournal(page);
  await vues(page).waitFor();
  await repos(page);
  const avant = new Set(demandes.map(nature).filter(Boolean));
  verifier(avant.has("GET domain_events"), "le journal a été lu à l'ouverture");
  demandes.length = 0;
  await ouvrirVue(page);
  for (const guide of ["guide-youtube", "guide-time"]) await page.getByTestId(guide).locator("summary").click();
  await page.getByTestId("official-youtubeHistory").waitFor();
  await repos(page);
  seulementDesLectures(demandes, "vue et guide ouverts");
  // Les seules lectures possibles sont celles que la page faisait déjà (relecture périodique).
  const nouvelles = [...new Set(demandes.map(nature).filter(Boolean))].filter((n) => !avant.has(n));
  egal(nouvelles, [], "aucune table lue en plus");
}, ORDINATEUR);

/** Journal sans site autorisé consigné : `profil` de l'enfant, réglage `log_allowed` coupé. */
const sansSitesAutorises = (profil) => (t) => {
  journal(t);
  t.children[0].age_profile = profil;
  t.filter_policy[0].log_allowed = false;
};
cas("Filtrage, jeune enfant : la vue dit que les sites simplement ouverts ne sont jamais notés", "filter", sansSitesAutorises("young_child"), async ({ page }) => {
  await ouvrirVue(page);
  const vue = propre(await page.getByTestId("social-video-journal").innerText());
  verifier(vue.includes(propre(J.partialHintYoung)), "phrase propre au jeune enfant");
  // Le serveur refuse ce réglage pour un jeune enfant : on ne conseille pas de le cocher.
  verifier(!vue.includes(propre(J.partialHint)), "pas de conseil « cochez… » pour un jeune enfant");
});
cas("Filtrage, préado : la vue dit comment voir aussi les services simplement contactés", "filter", sansSitesAutorises("preteen"), async ({ page }) => {
  await ouvrirVue(page);
  const vue = propre(await page.getByTestId("social-video-journal").innerText());
  verifier(vue.includes(propre(J.partialHint)), "conseil « cochez Consigner aussi les sites autorisés »");
  verifier(!vue.includes(propre(J.partialHintYoung)), "pas la phrase du jeune enfant");
});

cas("Filtrage : un journal sans réseau social ni vidéo le dit, et l'encadré reste", "filter", (t) => {
  journal(t);
  t.domain_events = RELEVES.filter((r) => !r.service).map((r) => r.ligne);
}, async ({ page }) => {
  await ouvrirVue(page);
  await page.getByText(J.socialVideoEmpty).waitFor();
  egal(await page.locator('[data-testid^="service-"]').count(), 0, "aucun service listé");
  await encadre(page).waitFor();
});

cas("Filtrage : journal vide (jamais rien de consigné) → l'encadré et le guide sont là quand même", "filter", (t) => { t.domain_events = []; t.requests = []; }, async ({ page }) => {
  await ouvrirJournal(page);
  await vues(page).waitFor();
  await page.getByText(J.emptyTitle).waitFor();
  egal(await encadre(page).count(), 0, "pas d'encadré dans la vue « Sites »");
  await vues(page).getByRole("button", { name: J.view.socialVideo, exact: true }).click();
  await encadre(page).waitFor();
  await page.getByText(J.emptyTitle).waitFor();
  await page.getByTestId("guide-youtube").waitFor();
});

/* ============================== Encadré et guide ============================== */
/** L'encadré et les deux guides, là où ils sont montrés. */
async function encadreEtGuide(page) {
  const boite = encadre(page);
  await boite.waitFor();
  const dit = propre(await boite.innerText());
  egal(dit.startsWith(AIDE.unseen.title), true, "titre « Ce qui ne se voit pas, et pourquoi »");
  for (const cle of ["seen", "hidden", "why", "browser"]) {
    verifier(dit.includes(propre(AIDE.unseen[cle].replace(/<\/?b>/g, ""))), `encadré : phrase « ${cle} »`);
  }
  verifier(/ne lit ni l’écran ni le contenu/.test(dit), "l'encadré dit pourquoi : ni l'écran ni le contenu ne sont lus");
  // L'encadré est annoncé avec son titre aux lecteurs d'écran.
  egal(await page.getByRole("note", { name: AIDE.unseen.title }).count(), 1, "encadré nommé par son titre");
  const aide = page.getByTestId("social-video-help");
  verifier(propre(await aide.innerText()).includes(propre(AIDE.official.intro.replace(/<\/?b>/g, ""))), "où et avec qui lire les outils officiels");

  // Deux guides repliés ; chacun s'ouvre au toucher et au clavier, sans fermer l'autre.
  const youtube = page.getByTestId("guide-youtube"), temps = page.getByTestId("guide-time");
  egal([await youtube.evaluate((d) => d.open), await temps.evaluate((d) => d.open)], [false, false], "guides repliés à l'arrivée");
  await youtube.locator("summary").click();
  egal(await youtube.evaluate((d) => d.open), true, "guide YouTube ouvert");
  // L'adresse de « Mon activité » est écrite en toutes lettres : elle se tape sur le téléphone de l'enfant.
  const adresse = new URL(OFFICIAL_TOOLS.youtubeHistory).host;
  egal((await youtube.locator("ol > li").allInnerTexts()).map(propre),
    [1, 2, 3, 4].map((n) => propre(texte(AIDE.official.youtube[`step${n}`], { address: adresse }))), "guide YouTube : quatre étapes, dans l'ordre");
  verifier(propre(await youtube.locator("ol > li").nth(1).innerText()).includes(`l’adresse ${adresse}`), "l'étape 2 donne l'adresse à taper");
  verifier(!/bouton/i.test(await youtube.locator("ol").innerText()), "aucune étape ne renvoie au bouton de l'application parent");
  // Le bouton ouvre la page sur l'appareil du parent : c'est dit juste avant lui, pas après.
  const avertissement = youtube.getByTestId("official-youtubeHistory-here");
  egal(propre(await avertissement.innerText()), propre(AIDE.official.youtube.here), "avertissement : « sur l'appareil que vous utilisez », « votre propre historique »");
  egal(await avertissement.evaluate((p) => Boolean(p.compareDocumentPosition(p.parentElement.querySelector('[data-testid="official-youtubeHistory"]')) & Node.DOCUMENT_POSITION_FOLLOWING)),
    true, "l'avertissement précède le bouton");
  verifier(propre(await youtube.innerText()).includes(propre(AIDE.official.youtube.limits)), "le guide dit que l'historique peut être incomplet");
  await temps.locator("summary").focus();
  await page.keyboard.press("Enter");
  egal([await youtube.evaluate((d) => d.open), await temps.evaluate((d) => d.open)], [true, true], "second guide ouvert au clavier, le premier reste ouvert");
  egal((await temps.locator("ol > li").allInnerTexts()).map(propre),
    [1, 2, 3].map((n) => propre(AIDE.official.time[`step${n}`])), "guide du temps par application : trois étapes");

  // Liens directs : la page officielle, dans un nouvel onglet, sans dire d'où l'on vient.
  const liens = await aide.locator("a").evaluateAll((as) => as.map((a) => ({
    lien: a.getAttribute("href"), repere: a.dataset.testid, onglet: a.target, rel: a.rel, nom: a.innerText.replace(/\s+/g, " ").trim(),
  })));
  egal(liens.map((l) => [l.repere, l.lien]), [
    ["official-youtubeHistory", OFFICIAL_TOOLS.youtubeHistory], ["official-youtubeParentHelp", OFFICIAL_TOOLS.youtubeParentHelp],
    ["official-digitalWellbeingHelp", OFFICIAL_TOOLS.digitalWellbeingHelp], ["official-familyLinkWellbeingHelp", OFFICIAL_TOOLS.familyLinkWellbeingHelp],
  ], "quatre liens officiels, dans l'ordre du guide");
  for (const l of liens) {
    egal([l.onglet, l.rel], ["_blank", "noopener noreferrer"], `${l.repere} : nouvel onglet, sans référent`);
    verifier(l.nom.endsWith(AIDE.official.newTab), `${l.repere} : « nouvel onglet » annoncé (${l.nom})`);
    verifier(new URL(l.lien).search === "", `${l.repere} : rien de la famille dans le lien`);
  }
  verifier(liens[0].nom.startsWith(AIDE.official.youtube.open), `bouton vers l'historique YouTube (${liens[0].nom})`);
}

cas("Encadré et guide, page Filtrage : ce qui ne se voit pas, pourquoi, et où le lire avec l'enfant", "filter", journal, async ({ page, demandes }) => {
  await ouvrirVue(page);
  demandes.length = 0;
  await encadreEtGuide(page);
  await repos(page);
  seulementDesLectures(demandes, "guide lu");
  await capture(page, "filtrage-encadre-guide");
}, ORDINATEUR);

cas("Encadré et guide, page Applications : les mêmes, sous le tableau", "apps", tempsEcran, async ({ page, demandes }) => {
  await page.getByTestId("social-video-apps").waitFor();
  demandes.length = 0;
  await encadreEtGuide(page);
  await repos(page);
  seulementDesLectures(demandes, "guide lu");
});

/* ============================== Applications ============================== */
const carte = (page) => page.getByTestId("social-video-apps");
const jours = (page) => carte(page).locator('[data-testid^="social-video-day-"]');
const clesDesJours = (page) => jours(page).evaluateAll((els) => els.map((e) => e.dataset.testid.slice("social-video-day-".length)));
const periode = (page, n) => page.getByRole("button", { name: texte(fr.views.screenTime.periodDays, { count: n }), exact: true });
async function choisirPeriode(page, n) {
  if (n === 30) {
    await page.locator(".screen-periods").getByTestId("period-more-btn").click();
    await page.locator(".screen-periods").getByTestId("period-more-menu").locator('[data-period="30d"]').click();
  } else {
    await periode(page, n).click();
  }
}

cas("Applications : bilan, graphique 7 jours, détail 1 ligne/appli, exclusion des SMS", "apps", tempsEcran, async ({ s, page }) => {
  await carte(page).waitFor();
  await periode(page, 7).click();
  const dit = propre(await carte(page).innerText());
  verifier(dit.startsWith(A.title), "titre de la carte");
  verifier(dit.includes(propre(texte(A.sub, { count: 7 }))), "sous-titre : 7 jours, « Jamais ce qui a été regardé »");
  // Phrase de bilan + graphique 7 jours 2 couleurs.
  await page.getByTestId("social-video-summary").waitFor();
  await page.getByTestId("social-video-chart").waitFor();
  // D’abord le total par application, puis le détail sur demande.
  egal(await clesDesJours(page), Array.from({ length: 7 }, (_, i) => dayKey(6 - i)), "sept jours chronologiques");
  const detail = page.getByTestId("social-video-detail");
  const cumul = s.tables.usage_daily.filter((u) => u.day >= dayKey(6) && u.package_name === TIKTOK);
  const ligne = detail.getByTestId(`social-video-app-${TIKTOK}`);
  verifier(propre(await ligne.innerText()).includes(propre(duree(cumul.reduce((n, u) => n + u.total_foreground_ms, 0)))), "durée cumulée");
  verifier(propre(await ligne.innerText()).includes(texte(A.launches, { count: cumul.reduce((n, u) => n + u.launch_count, 0) })), "ouvertures cumulées");
  await page.getByTestId(`social-video-day-${dayKey(0)}`).click();
  const duJour = s.tables.usage_daily.filter((u) => u.day === dayKey(0));
  const de = (pkg) => duJour.find((u) => u.package_name === pkg);
  const NOMS = { [TIKTOK]: ["TikTok", fr.enums.appCategory.social], [YOUTUBE_KIDS]: ["YouTube Kids", fr.enums.appCategory.video],
    "com.exemple.films": ["Films", fr.enums.appCategory.video] };
  const attendus = Object.keys(NOMS).map(de).sort((a, b) => b.total_foreground_ms - a.total_foreground_ms);
  egal(propre(await detail.locator("h3").innerText()),
    propre(`${jourDeCle(dayKey(0))} ${texte(A.dayTotal, { duration: duree(attendus.reduce((n, u) => n + u.total_foreground_ms, 0)) })}`), "jour en entier et total du jour");
  const lignes = (await detail.locator(".sv-app-row").allInnerTexts()).map(propre);
  egal(lignes.length, attendus.length, "une ligne par application (sans Coloriage ni SMS)");
  verifier(lignes[0].includes("TikTok") && lignes[0].includes(propre(duree(65 * MIN))), "TikTok en tête avec sa durée");
  // Ni Coloriage ni l'application de SMS ne figurent dans « Réseaux sociaux et vidéo ».
  const texteDetail = lignes.join(" ");
  verifier(!texteDetail.includes("Coloriage"), "une application d'un autre type n'est pas dans la liste");
  verifier(!texteDetail.includes("SMS du téléphone"), "l'application de SMS ne doit jamais apparaître en Réseaux sociaux");
  // Toucher un autre jour change le détail affiché.
  await page.getByTestId(`social-video-day-${dayKey(1)}`).click();
  verifier(propre(await detail.locator("h3").innerText()).startsWith(jourDeCle(dayKey(1))), "détail passé à hier");
  // D'où vient le classement, et de quand date la liste.
  const revue = new Intl.DateTimeFormat("fr-FR", ENTIER).format(new Date(`${KNOWN_SERVICES_REVISED}T12:00:00`));
  verifier(dit.includes(propre(texte(A.listNote, { date: revue }))), `note sur la liste, revue le ${revue}`);
  await capture(page, "applications-reseaux-video");
}, ORDINATEUR);

cas("Applications : 30 jours — toutes les barres ouvrent leur jour ; la période suit le choix du haut de page", "apps", tempsEcran, async ({ page }) => {
  await carte(page).waitFor();
  await choisirPeriode(page, 30);
  await page.getByText(propre(texte(A.sub, { count: 30 }))).waitFor();
  egal(await clesDesJours(page), Array.from({ length: 30 }, (_, i) => dayKey(29 - i)), "trente jours chronologiques");
  await jours(page).first().click();
  verifier(propre(await page.getByTestId("social-video-detail").innerText()).startsWith(jourDeCle(dayKey(29))), "premier jour accessible");
  await jours(page).first().click();
  await page.getByText(fr.views.applications.totals).waitFor();
  await periode(page, 7).click();
  await page.getByText(propre(texte(A.sub, { count: 7 }))).waitFor();
  egal((await clesDesJours(page)).length, 7, "retour à 7 jours");
  egal(await carte(page).getByRole("button", { name: /Afficher/ }).count(), 0, "rien à déplier sur 7 jours");
}, ORDINATEUR);

cas("Applications : aucune application de réseaux sociaux ni de vidéo → une phrase claire, l'encadré reste", "apps", (t) => {
  t.usage_daily = t.usage_daily.filter((u) => u.category !== "video" && u.category !== "social");
}, async ({ page }) => {
  await carte(page).waitFor();
  await carte(page).getByText(A.empty).waitFor();
  egal(await jours(page).count(), 0, "aucun tableau");
  await encadre(page).waitFor();
});

/* ============================== Petits écrans ============================== */
for (const [nom, options] of [["320 px", { taille: { width: 320, height: 640 } }], ["texte à 200 %", { taille: { width: 195, height: 422 } }], ["de droite à gauche", { rtl: true }]]) {
  cas(`Affichage ${nom} : rien ne dépasse, vue « Réseaux sociaux et vidéo » et guides ouverts`, "filter", journal, async ({ page }) => {
    await ouvrirVue(page);
    for (const guide of ["guide-youtube", "guide-time"]) await page.getByTestId(guide).locator("summary").click();
    await repos(page);
    await rienNeDepasse(page, "social-video-journal", `Filtrage, ${nom}`);
    await capture(page, `affichage-filtrage-${nom.replace(/\W+/g, "-")}`);
  }, options);
  cas(`Affichage ${nom} : rien ne dépasse, tableau par jour des applications et guides ouverts`, "apps", tempsEcran, async ({ page }) => {
    await carte(page).waitFor();
    await periode(page, 7).click();
    for (const guide of ["guide-youtube", "guide-time"]) await page.getByTestId(guide).locator("summary").click();
    await repos(page);
    await rienNeDepasse(page, "social-video-apps", `Applications, ${nom}`);
    await capture(page, `affichage-applications-${nom.replace(/\W+/g, "-")}`);
  }, options);
}

/* ============================== Fenêtres étroites d'un ordinateur ============================== */
// Entre le téléphone (tableau sans colonnes, jusqu'à 640 px) et le grand écran, les colonnes sont
// serrées : tablette, fenêtre réduite, petit portable (le menu de gauche prend sa place dès 901 px).
const FENETRES_ETROITES = [641, 720, 901, 960, 1024];
/**
 * Dans les tableaux de la carte qui contient `repere` : ce qui sort de sa cellule (et recouvrirait
 * la cellule voisine), et les valeurs des colonnes `courtes` (rangs à partir de 0 : type, durée,
 * nombre) écrites sur plus d'une ligne — « 1 h 05 » coupé en « 1 h 0 » et « 5 » ne se lit plus.
 */
const cellulesAbimees = (page, repere, courtes) => page.evaluate(([repere, courtes]) => {
  const defauts = [];
  const carte = document.querySelector(`[data-testid="${repere}"]`).closest(".card");
  for (const cellule of carte.querySelectorAll("table.tbl th, table.tbl td")) {
    const cadre = cellule.getBoundingClientRect();
    const quoi = `« ${(cellule.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 30)} »`;
    const dUneLigne = cellule.tagName === "TD" && courtes.includes(cellule.cellIndex);
    const textes = document.createTreeWalker(cellule, NodeFilter.SHOW_TEXT);
    for (let texte = textes.nextNode(); texte; texte = textes.nextNode()) {
      const plage = document.createRange();
      plage.selectNodeContents(texte);
      const lignes = [...plage.getClientRects()].filter((r) => r.width > 0);
      if (lignes.some((r) => r.right > cadre.right + 1 || r.left < cadre.left - 1)) defauts.push(`${quoi} sort de sa cellule`);
      if (dUneLigne && new Set(lignes.map((r) => Math.round(r.top))).size > 1) defauts.push(`${quoi} est coupé en plusieurs lignes`);
    }
    for (const el of cellule.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.right > cadre.right + 1 || r.left < cadre.left - 1)) defauts.push(`${quoi} sort de sa cellule`);
    }
  }
  return [...new Set(defauts)];
}, [repere, courtes]);
/** Une application au nom long, plus de dix heures et plus de mille ouvertures : les valeurs les plus larges. */
const tempsEcranCharge = (t) => {
  tempsEcran(t);
  t.usage_daily = [...t.usage_daily, { id: "rv-charge", child_id: LEA, device_id: DEV, day: dayKey(0), package_name: "com.exemple.reseaudesamisdelecole",
    app_label: "Le réseau des amis de l’école", category: "social", total_foreground_ms: 605 * MIN, launch_count: 1234, last_used_at: il(2 * H) }]
    .sort((a, b) => b.day.localeCompare(a.day));
};

cas("Fenêtre étroite d'ordinateur (641 à 1024 px) : réseaux sociaux et vidéo — aucun débordement", "apps", tempsEcranCharge, async ({ page }) => {
  await carte(page).waitFor();
  for (const largeur of FENETRES_ETROITES) {
    await page.setViewportSize({ width: largeur, height: 900 });
    await repos(page);
    await rienNeDepasse(page, "social-video-apps", `Applications, ${largeur} px`);
    await capture(page, `fenetre-applications-${largeur}`);
  }
}, ORDINATEUR);

cas("Fenêtre étroite d'ordinateur (641 à 1024 px) : services du journal — aucune colonne sur sa voisine", "filter", journal, async ({ page }) => {
  await ouvrirVue(page);
  for (const largeur of FENETRES_ETROITES) {
    await page.setViewportSize({ width: largeur, height: 900 });
    await repos(page);
    egal(await cellulesAbimees(page, "social-video-journal", []), [], `services du journal à ${largeur} px`);
    await rienNeDepasse(page, "social-video-journal", `Filtrage, ${largeur} px`);
  }
}, ORDINATEUR);

const enMemeTemps = Math.max(1, Math.min(4, availableParallelism()));
const total = lesCas.length;
await Promise.all(Array.from({ length: enMemeTemps }, async () => {
  for (let c = lesCas.shift(); c; c = lesCas.shift()) await jouer(c);
}));
await app.arreter();
if (!total || echecs.length) {
  console.log(total ? `\n✗ réseaux sociaux et vidéo : ${echecs.length} cas en échec sur ${total}` : `\n✗ aucun cas ne contient « ${demande} »`);
  process.exit(1);
}
console.log(`\n✓ réseaux sociaux et vidéo : ${total} cas réussis`);
