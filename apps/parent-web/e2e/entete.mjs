#!/usr/bin/env node
/* =============================================================================
   LOT 31 — Parcours de la console : le haut de page.
                                                   npm run e2e:tous -- entete
   A. Les quinze pages, à quinze tailles d'écran (une seule console ouverte par
      taille, les pages parcourues par le menu) : après défilement, les boutons du
      haut n'ont pas bougé et répondent, le nom de la page non plus ; la famille,
      l'enfant et « Actualiser » sont à leur place ; le numéro de version se voit ; rien ne
      déborde sur les côtés. Puis un numéro à cinq chiffres, des noms longs, les
      autres apparences (Clarté, Jardin) et l'écriture de droite à gauche.
   B. Alerte SOS : entière et utilisable sous le bandeau, un puis plusieurs SOS.
   C. Messages : ils ne déplacent rien, une réussite s'efface seule, une erreur reste.
   D. « Actualiser » : sa réponse se voit, où que soit le parent dans la console.
   E. Un lien ouvre la page suivante en haut.
   F. Réglages et Alertes ne sont pas remontées à l'arrivée de la liste des enfants.
   G. Plusieurs familles ; écran de connexion.
   H. Infobulles : défilement, retrait ou masquage du bouton pendant le survol ou l'appui long.
   Famille fictive DURAND, enfants Léa et Hugo, console « v312 ». Réseau : Supabase
   est servi par des données fictives (e2e/fixtures.mjs) ; rien ne sort.
   ============================================================================= */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { mock } from "node:test";

// Le mercredi 30 septembre donne la date française la plus longue. Les données, la session et
// le navigateur partent de la même heure. Les délais réels de ce parcours restent mesurables.
const instant = Date.parse("2026-09-30T12:00:00+02:00");
process.env.TZ = "Europe/Paris";
mock.timers.enable({ apis: ["Date"], now: instant });
const { TABLES, RPC, USER } = await import("./fixtures.mjs");
mock.timers.reset();

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE_URL = "https://demo-cocon.supabase.co";
const STORAGE_KEY = "sb-demo-cocon-auth-token";

const outDir = mkdtempSync(join(tmpdir(), "cocon-entete-"));
// Captures gardées si E2E_CAPTURES désigne un dossier (CI : artefact) ; sinon jetées avec le build.
const shots = process.env.E2E_CAPTURES || outDir;
mkdirSync(shots, { recursive: true });
process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
// Numéro et date d'édition fixés : la CI, elle, mettrait le numéro de SON exécution.
process.env.VITE_APP_BUILD = "312";
process.env.VITE_APP_BUILT_AT = "2026-12-10T22:40:00Z";
console.log("→ build (dossier temporaire)…");
await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: "warn", build: { outDir }, preview: { port: 4195, strictPort: false, open: false } });
const base = server.resolvedUrls.local[0];
const executablePath = process.env.PW_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const browser = await chromium.launch({ executablePath, args: ["--lang=fr-FR"] });

/* --- Résultats : tout est mesuré, puis le parcours échoue s'il reste un défaut ---- */
let reussis = 0;
const echecs = [];
function verifier(vrai, libelle, detail = "") {
  if (vrai) { reussis++; console.log(`  ✓ ${libelle}`); return; }
  echecs.push(libelle);
  console.error(`  ✗ ${libelle}${detail ? `\n      ${detail}` : ""}`);
}
/** Aucun défaut dans la liste ; sinon les premiers sont cités. */
const sansDefaut = (defauts, libelle) => verifier(defauts.length === 0, libelle,
  defauts.slice(0, 6).join("\n      ") + (defauts.length > 6 ? `\n      … et ${defauts.length - 6} autres` : ""));

/* --- Données fictives ------------------------------------------------------------ */
const LEA = TABLES.children[0];
const HUGO = {
  ...LEA, id: "c0a1b2c3-0000-4000-8000-000000000012", display_name: "Hugo", age_profile: "preteen",
  birth_date: `${new Date(instant).getFullYear() - 12}-09-02`, created_at: new Date(instant - 38 * 86_400_000).toISOString(),
};
const ilYA = (s) => new Date(instant - s * 1000).toISOString();
const unSos = (n, enfant = LEA) => ({
  id: `sos-essai-${n}`, family_id: enfant.family_id, child_id: enfant.id, device_id: TABLES.devices[0].id,
  status: "active", message: null, started_at: ilYA(40 + n), acked_by: null, acked_at: null, ended_at: null,
  notified_at: ilYA(35 + n), seen_at: null, seen_by: null, ack_shown_at: null, children: { display_name: enfant.display_name },
});

function session() {
  const exp = Math.floor(instant / 1000) + 3600;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aud: "authenticated", exp, email: USER.email, aal: "aal1", amr: [{ method: "password", timestamp: exp - 60 }] })}.c2lnbmF0dXJl`;
  return { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "refresh-factice", user: USER };
}

/**
 * Serveur simulé : les données communes, plus ce que `etat` y change, à tout moment :
 *   tables  { table: lignes }        enPanne Set des tables que le serveur refuse (erreur 500)
 *   attente { table: promesse }      reponse  état de la commande « Actualiser »
 *   recuA   heure d'arrivée de son compte rendu sur le serveur
 * Il note le nombre de lectures finies par table (`lues`) et celles en cours (`enCours`).
 */
function nouvelEtat(plus = {}) {
  return { tables: { children: [LEA, HUGO] }, enPanne: new Set(), attente: {}, reponse: "pending", lues: {}, luesEnfant: {}, enCours: 0, requetes: 0, ...plus };
}
async function reseauSimule(context, etat) {
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === new URL(base).origin) return route.continue();
    if (url.origin !== SUPABASE_URL) return route.abort();
    const json = (body, status = 200) => route.fulfill({
      status, contentType: "application/json", body: JSON.stringify(body),
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" },
    });
    if (req.method() === "OPTIONS") return json({}, 200);
    const path = url.pathname;
    if (path.startsWith("/auth/v1/user")) return json(USER);
    if (path.startsWith("/auth/v1/token")) return json(session());
    if (path.startsWith("/rest/v1/rpc/")) {
      const fn = path.split("/").pop();
      return json(RPC[fn] ? RPC[fn]() : null);
    }
    if (!path.startsWith("/rest/v1/")) return json({});
    const table = path.slice("/rest/v1/".length);
    if (req.method() !== "GET" && req.method() !== "HEAD") return json(table === "commands" ? { id: "cmd-actualiser" } : [], 201);
    etat.enCours++;
    try {
      await etat.attente[table];
      // Erreur 500 et non coupure du réseau : la bibliothèque retente une coupure pendant 7 s.
      if (etat.enPanne.has(table)) return await json({ message: "panne simulée" }, 500);
      let rows = etat.tables[table] ?? TABLES[table] ?? [];
      if (table === "commands") {
        rows = [...rows, { ...TABLES.commands[0], id: "cmd-actualiser", type: "refresh_report", status: etat.reponse,
          result_code: null, created_at: ilYA(5), expires_at: ilYA(-600), acked_at: etat.reponse === "acked" ? etat.recuA ?? null : null }];
      }
      const statuts = table === "sos_events" ? url.searchParams.get("status") : null;
      if (statuts?.startsWith("in.")) rows = rows.filter((r) => statuts.includes(r.status));
      for (const [k, v] of url.searchParams) {
        if (v.startsWith("eq.") && !["select", "order", "limit"].includes(k)) rows = rows.filter((r) => r[k] === undefined || String(r[k]) === v.slice(3));
      }
      const range = `${rows.length ? `0-${rows.length - 1}` : "*"}/${rows.length}`;
      if (req.method() === "HEAD") {
        return await route.fulfill({ status: 200, headers: { "content-range": range, "access-control-allow-origin": "*", "access-control-expose-headers": "Content-Range" }, body: "" });
      }
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return await (rows[0] ? json(rows[0]) : json({ code: "PGRST116", message: "0 rows" }, 406));
      return await json(rows);
    } finally {
      etat.enCours--;
      etat.requetes++;
      etat.lues[table] = (etat.lues[table] ?? 0) + 1;
      if ((url.searchParams.get("child_id") ?? "").startsWith("eq.")) {
        etat.luesEnfant[table] = (etat.luesEnfant[table] ?? 0) + 1;
      }
    }
  });
  await context.routeWebSocket(/\/realtime\/v1\//, () => {});
}

/* --- Navigation -------------------------------------------------------------------- */
// clé : [libellé dans le menu, titre de la page]
const PAGES = {
  overview: ["Accueil", "Accueil"], alerts: ["Alertes", "Alertes"], screen: ["Temps d’écran", "Temps d’écran"],
  apps: ["Applications", "Applications"], calls: ["Appels", "Appels"], rules: ["Règles & pauses", "Règles & pauses"],
  filter: ["Internet & sites", "Internet & sites"], location: ["Position & trajets", "Position & trajets"],
  security: ["Urgence SOS", "Urgence SOS"], wellbeing: ["Bien-être", "Bien-être ado"],
  requests: ["Demandes", "Demandes"], messages: ["Messagerie", "Messagerie"], family: ["Famille", "Famille & appareils"],
  privacy: ["Vie privée", "Vie privée & RGPD"], settings: ["Réglages", "Réglages"],
};
const SANS_ENFANT = new Set(["family", "requests", "settings", "alerts"]);
const nomTaille = ({ width, height }) => `${width}x${height}`;
const titrePage = (page, titre) => page.locator("main h1").getByText(titre, { exact: true });

/** `prete: false` : rend la main sans attendre la fin des lectures. `horloge` : temps simulé (page.clock).
    `tactile` : téléphone, on touche l'écran du doigt et rien ne le survole. `apparence` : celle choisie en Réglages. */
async function ouvrir(viewport, { etat = nouvelEtat(), vue = "overview", connecte = true, adresse = "", prete = true, horloge = false, tactile = false, apparence = "cocon" } = {}) {
  const context = await browser.newContext({
    locale: "fr-FR", timezoneId: "Europe/Paris", reducedMotion: "reduce", viewport, deviceScaleFactor: 2,
    ...(tactile ? { isMobile: true, hasTouch: true } : {}),
  });
  await reseauSimule(context, etat);
  await context.addInitScript(([k, s, v, a]) => { if (s) localStorage.setItem(k, s); localStorage.setItem("cp.view", v); localStorage.setItem("cp.palette", a); },
    [STORAGE_KEY, connecte ? JSON.stringify(session()) : null, vue, apparence]);
  const page = await context.newPage();
  if (horloge) await page.clock.install({ time: instant });
  else await page.clock.setFixedTime(instant);
  const erreurs = [];
  page.on("pageerror", (e) => erreurs.push(String(e)));
  await page.goto(base + adresse);
  if (connecte) await titrePage(page, PAGES[vue][1]).waitFor(); else await page.waitForSelector("#login-email");
  if (prete) {
    // Un court silence sépare la lecture de la famille et celle des enfants : la page y semble déjà
    // posée. On attend donc l'enfant ; s'il n'apparaît jamais, le contrôle qui suit le dit.
    if (connecte && etat.tables.children?.length) await page.waitForSelector('[data-testid="child-bar"]', { state: "attached", timeout: 10_000 }).catch(() => {});
    await posee(page, etat);
  }
  return { context, page, erreurs, etat };
}

/** Page posée : plus de lecture en cours, plus de squelette, menu fermé pour de bon (il glisse 0,2 s), et
    mise en page immobile dix images de suite, pendant un quart de seconde au moins. */
async function posee(page, etat, delai = 30_000) {
  const fin = Date.now() + delai;
  for (;;) {
    await jusqua(page, () => etat.enCours === 0, Math.max(1000, fin - Date.now()));
    const avant = etat.requetes;
    await page.waitForFunction(() => !document.querySelector("main .skeleton"));
    await page.evaluate(() => new Promise((fini) => {
      let avant = ""; let calme = 0; let depuis = performance.now();
      const menuOuvert = !!document.querySelector(".shell.drawer-open");
      const lire = () => {
        const h = document.documentElement;
        const vue = document.querySelector("main")?.lastElementChild?.getBoundingClientRect();
        const menu = document.querySelector(".sidebar");
        const m = [h.scrollHeight, h.scrollWidth, vue?.top, vue?.height, h.style.cssText].join("|");
        // Tiroir du téléphone : fermé, il reste visible le temps de glisser hors de l'écran.
        const menuEnRoute = !menuOuvert && !!menu && getComputedStyle(menu).position === "fixed" && getComputedStyle(menu).visibility !== "hidden"
          && document.querySelector(".menu-btn")?.getClientRects().length > 0;
        if (m === avant && !menuEnRoute) calme++; else { calme = 0; depuis = performance.now(); }
        avant = m;
        if (calme >= 10 && performance.now() - depuis >= 250) fini(); else requestAnimationFrame(lire);
      };
      lire();
    }));
    // Aucune réponse arrivée pendant le calme : React a eu le temps de tout rendre (dont .zone-message en position fixe).
    if (etat.enCours === 0 && etat.requetes === avant && !(await page.locator("main .skeleton").count())) return;
    if (Date.now() > fin) throw new Error(`Page jamais posée : ${etat.enCours} lecture(s) en cours après ${delai} ms`);
  }
}

/** Ouvre une page par le menu (tiroir sur téléphone, menu latéral sur ordinateur). */
async function allerA(page, etat, cle) {
  const [menu, titre] = PAGES[cle];
  const tiroir = await page.locator(".menu-btn").isVisible();
  if (tiroir) await page.locator(".menu-btn").click();
  await page.locator(".nav-label").getByText(menu, { exact: true }).click();
  if (tiroir) await page.locator(".sidebar").waitFor({ state: "hidden" });
  await titrePage(page, titre).waitFor();
  await posee(page, etat);
}
/** Fait défiler jusqu'à `y` (ou jusqu'en bas) ; rend la position atteinte. */
const defiler = (page, y = 1e6) => page.evaluate((v) => new Promise((fini) => {
  window.scrollTo(0, v);
  requestAnimationFrame(() => requestAnimationFrame(() => fini(window.scrollY)));
}), y);
/** Retour au premier plan : la console relit ses données. Rend la main une fois `table` relue (lecture de l'enfant si usage_daily). */
async function relire(page, etat, table = "usage_daily") {
  const parEnfant = table === "usage_daily";
  const compteur = () => (parEnfant ? etat.luesEnfant[table] : etat.lues[table]) ?? 0;
  const n = compteur();
  await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await jusqua(page, () => compteur() > n);
  await posee(page, etat);
}
/** Attend une condition vérifiée ici, hors de la page. */
async function jusqua(page, vrai, delai = 15_000) {
  const fin = Date.now() + delai;
  while (!vrai()) {
    if (Date.now() > fin) throw new Error(`Condition jamais remplie en ${delai} ms : ${vrai}`);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  }
}
/** Image de l'écran, souris écartée : laissée sur le dernier bouton touché, elle l'assombrirait. */
async function capture(page, nom) {
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(shots, `${nom}.png`) });
}

/* --- Mesures faites DANS la page --------------------------------------------------- */
/** Tout le haut de page, en une lecture. Bords en pixels : `g`auche, `h`aut, `d`roite, `b`as. */
function lireEntete() {
  const rect = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { g: r.left, h: r.top, d: r.right, b: r.bottom }; };
  const visible = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
  // Utilisable : un doigt posé en cinq endroits du bouton atteint bien CE bouton.
  const obstacles = (bouton) => {
    const r = bouton.getBoundingClientRect();
    const points = [[0.5, 0.5], [0.15, 0.5], [0.85, 0.5], [0.5, 0.15], [0.5, 0.85]];
    const bloques = [];
    for (const [x, y] of points) {
      const gauche = r.left + r.width * x;
      const haut = r.top + r.height * y;
      const cible = document.elementFromPoint(gauche, haut);
      if (cible?.closest("button") === bouton) continue;
      const element = cible ? [cible.localName, ...cible.classList].join(".") : "hors écran";
      bloques.push(`${element} en (${Math.round(gauche)}, ${Math.round(haut)})`);
    }
    return bloques.join(", ");
  };
  // Vérifie réellement chaque bouton d'enfant : texte non coupé ET bouton entier dans l'écran
  // et dans tous les conteneurs qui pourraient le rogner (règle 7 : jamais une constante).
  const verifierBoutonsEnfants = () => {
    const barre = document.querySelector('[data-testid="child-bar"]');
    if (!barre) return [];
    const largeurEcran = document.documentElement.clientWidth;
    const problemes = [];
    for (const btn of barre.querySelectorAll(".child-pill")) {
      const r = btn.getBoundingClientRect();
      const nom = (btn.textContent ?? "").trim();
      if (!visible(btn) || r.width === 0 || r.height === 0) { problemes.push(`« ${nom} » caché`); continue; }
      if (r.left < -0.5 || r.right > largeurEcran + 0.5) problemes.push(`« ${nom} » sort de l'écran (${Math.round(r.left)}..${Math.round(r.right)} sur ${largeurEcran})`);
      for (let p = btn.parentElement; p && p !== document.body; p = p.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(p);
        if (overflowX !== "visible" || overflowY !== "visible") {
          const pr = p.getBoundingClientRect();
          if ((overflowX !== "visible" && (r.left < pr.left - 0.5 || r.right > pr.right + 0.5))
            || (overflowY !== "visible" && (r.top < pr.top - 0.5 || r.bottom > pr.bottom + 0.5))) {
            problemes.push(`« ${nom} » rogné par .${[...p.classList].join(".")}`);
            break;
          }
        }
      }
      const spanNom = btn.querySelector(".child-pill-name");
      if (spanNom && (!visible(spanNom) || spanNom.scrollWidth > spanNom.clientWidth + 1 || spanNom.scrollHeight > spanNom.clientHeight + 2)) {
        problemes.push(`prénom « ${nom} » coupé`);
      }
    }
    return problemes;
  };
  // Ordinateur : la barre fixe porte tout, il n'y a plus d'en-tête dessous.
  const entete = document.querySelector("header.header");
  const nomDePage = document.querySelector("main h1");
  const bandeau = document.querySelector("main > .topbar");
  const html = document.documentElement;
  const nomDuBouton = (b) => (b.matches(".menu-btn") ? "menu" : b.matches(".refresh-btn") ? "actualiser" : b.matches(".bell-btn") ? "notifications"
    : b.dataset.testid === "help-mode-btn" ? "aide" : b.dataset.testid === "signout-header" ? "déconnexion" : "lumière");
  return {
    largeur: html.clientWidth, defilement: window.scrollY,
    deborde: html.scrollWidth - html.clientWidth,
    bandeau: rect(bandeau),
    boutons: [...document.querySelectorAll(".header-top > button, .header-actions button")].filter(visible)
      .map((b) => ({ nom: nomDuBouton(b), ...rect(b), obstacles: obstacles(b) })),
    ligneBoutons: rect(document.querySelector(".header-top")),
    // Une icône seule n'était pas reconnue : les boutons à texte présents dans la barre gardent leur nom entier.
    libelles: [".refresh-btn span", ".signout-label"].every((s) => { const e = document.querySelector(s); return !e || (visible(e) && e.scrollWidth <= e.clientWidth + 1); }),
    date: [...document.querySelectorAll(".header-date > *")].filter(visible).map((e) => ({ texte: e.textContent, ...rect(e) })),
    nomCoupe: (() => { const e = document.querySelector(".family-tag .name"); return !!e && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 2); })(),
    famille: rect(document.querySelector(".family-tag") ?? document.querySelector("#family-picker")?.closest(".picker")),
    enfant: rect(document.querySelector('[data-testid="child-bar"]')),
    enVueTous: !!document.querySelector('[data-testid="overview-short"]'),
    enfantsCoupes: verifierBoutonsEnfants(),
    boutonsEnfants: [...document.querySelectorAll('[data-testid="child-bar"] .child-pill')].map((b) => b.innerText.trim()),
    // Le nom de la famille : une seule fois dans tout ce qui précède la page elle-même.
    foisFamille: ((bandeau?.innerText ?? "") + (entete?.innerText ?? "")).split("DURAND").length - 1,
    titre: rect(nomDePage),
    titreCoupe: nomDePage.scrollWidth > nomDePage.clientWidth + 1,
    titreLignes: Math.round(nomDePage.getBoundingClientRect().height / parseFloat(getComputedStyle(nomDePage).lineHeight)),
    entete: rect(entete),
    actualiser: [...document.querySelectorAll(".topbar button, header.header button")].filter((b) => visible(b) && b.getAttribute("aria-label")?.startsWith("Actualiser"))
      .map((b) => ({ nom: b.getAttribute("aria-label"), ...rect(b) })),
    releve: rect([...document.querySelectorAll("main .status-pill")].find(visible)),
    versions: [...document.querySelectorAll('[data-testid="console-version-court"]')].filter(visible)
      .map((e) => ({ texte: e.textContent.trim().replace(/\s+/g, " "), menu: !!e.closest("aside"), ...rect(e) })),
    marque: rect(document.querySelector("aside .brand-sub")),
  };
}
/** Débordement dû à l'EN-TÊTE seul : le contenu de la page est caché le temps de la mesure (en haut de page). */
function debordementDeLEntete() {
  const html = document.documentElement;
  const autres = [...document.querySelector("main.main").children]
    .filter((e) => !e.matches(".topbar, .sos-alarm, .message-zone, header.header"));
  const avant = autres.map((e) => e.style.display);
  autres.forEach((e) => { e.style.display = "none"; });
  const px = html.scrollWidth - html.clientWidth;
  autres.forEach((e, i) => { e.style.display = avant[i]; });
  return px;
}
/** Les éléments les plus profonds qui dépassent du bord : d'où vient un débordement. */
function coupables() {
  const bord = document.documentElement.clientWidth;
  // Coupé par un cadre défilant ? Un élément en position absolue sort de ceux qui ne sont pas ses repères.
  const parent = (e) => (getComputedStyle(e).position === "absolute" ? e.offsetParent : e.parentElement);
  const coupe = (e) => { for (let p = parent(e); p && p !== document.body; p = parent(p)) if (getComputedStyle(p).overflowX !== "visible") return true; return false; };
  // Bord droit, texte compris : un libellé sur une seule ligne peut dépasser de sa propre boîte.
  const droite = (e) => { const r = e.getBoundingClientRect(); return r.width ? Math.max(r.right, getComputedStyle(e).overflowX === "visible" ? r.left + e.scrollWidth : 0) : 0; };
  return [...document.querySelectorAll("main *")]
    .filter((e) => droite(e) > bord + 0.5 && !coupe(e))
    .filter((e, _, tous) => !tous.some((x) => x !== e && e.contains(x)))
    .slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${String(e.className?.baseVal ?? e.className).split(" ").join(".")} « ${(e.textContent ?? "").trim().slice(0, 30)} »`);
}

const proche = (a, b, tolerance = 1) => Math.abs(a - b) <= tolerance;
const seTouchent = (a, b) => a.g < b.d - 0.5 && b.g < a.d - 0.5 && a.h < b.b - 0.5 && b.h < a.b - 0.5;
/** Boutons et morceaux de la ligne de date qui se chevauchent (la boîte d'un texte, elle, dépasse sa ligne d'un pixel dans certaines polices). */
function chevauchements(m) {
  const dedans = [["famille", m.famille], ["enfant", m.enfant], ["relevé", m.releve], ["nom de la page", m.titre && { ...m.titre, h: m.titre.h + 1, b: m.titre.b - 1 }]].filter(([, r]) => r && m.bandeau && r.b <= m.bandeau.b).map(([nom, r]) => ({ nom, ...r }));
  const morceaux = [...dedans, ...m.boutons, ...m.date.map((x) => ({ nom: `« ${x.texte.trim()} »`, ...x, h: x.h + 1, b: x.b - 1 }))];
  return morceaux.flatMap((a, i) => morceaux.slice(i + 1).filter((b) => seTouchent(a, b)).map((b) => `${a.nom} et ${b.nom} se chevauchent`));
}
/** L'enfant vient après la famille : à côté, dans le sens de lecture, ou dessous. */
/** Ordinateur : la barre fixe porte aussi la famille, l'enfant et la ligne du relevé (parent, 25/12/2026). */
const barreComplete = (taille) => taille.width >= 1024 && taille.height > 500;
/** Ce qui manque à la barre complète : famille alignée à la hauteur de « Déconnexion », la phrase sous « Actualiser », barre d'enfants pleine largeur dessous. */
function defautsDeLaBarre(m, cle = "") {
  const d = [];
  const sortie = m.boutons.find((b) => b.nom === "déconnexion");
  const actualiser = m.boutons.find((b) => b.nom === "actualiser");
  if (!m.famille) d.push("famille absente de la barre");
  else if (!proche(m.famille.h, sortie.h) || !proche(m.famille.b, sortie.b)) d.push(`famille pas à la hauteur de « Déconnexion » (${Math.round(m.famille.h)}–${Math.round(m.famille.b)} au lieu de ${Math.round(sortie.h)}–${Math.round(sortie.b)})`);
  if (cle !== "family") {
    if (!m.enfant) d.push("barre d'enfants absente");
    else if (m.enfant.h < m.bandeau.b - 1) d.push("barre d'enfants chevauche le bandeau");
  }
  if (!m.enVueTous) {
    if (!m.releve) d.push("ligne du relevé absente");
    else if (!proche(m.releve.g, actualiser.g) || m.releve.h < actualiser.b || m.releve.h - actualiser.b > 10) d.push("ligne du relevé pas juste sous « Actualiser »");
    else if (m.releve.b > m.bandeau.b || m.releve.d > m.ligneBoutons.d + 0.5) d.push("ligne du relevé hors de la barre");
  }
  if (m.nomCoupe) d.push("nom de famille coupé");
  if (m.enfantsCoupes.length) d.push(...m.enfantsCoupes);
  if (m.bandeau.b - m.bandeau.h > 115) d.push(`barre haute de ${Math.round(m.bandeau.b - m.bandeau.h)} px`);
  return d;
}
/** Le nom de la page est fixe, dans la barre, entier et sur une ligne (parent, 25/12/2026 : « le nom de chaque page soit fixe »). */
function defautsDuNom(m, taille) {
  const d = [];
  if (!m.bandeau || m.titre.h < m.bandeau.h || m.titre.b > m.bandeau.b) d.push("nom de la page hors de la barre fixe");
  if (m.titreCoupe) d.push("nom de la page coupé");
  if (m.titreLignes > 1 && taille.width >= 300) d.push(`nom de la page sur ${m.titreLignes} lignes`);
  if (m.titre.g < -0.5 || m.titre.d > m.largeur + 0.5) d.push("nom de la page hors de l'écran");
  return d;
}
/** Hauteur permise à la barre d'un téléphone : une ligne de boutons ≥ 44 px ; téléphone tenu debout, le nom de la page dessous. */
const hauteurDuBandeau = (taille) => (taille.width < 660 ? 74 : 46);
const enfantApresFamille = (m) => m.famille.b <= m.enfant.h || (proche(m.famille.h, m.enfant.h) && m.famille.d <= m.enfant.g);

/* =============================================================================
   A. Les quinze pages, à quinze tailles
   ============================================================================= */
const t = (width, height) => ({ width, height });
const TAILLES = [
  t(320, 568), t(360, 740), t(390, 844), t(481, 800), t(600, 900), t(768, 1024), t(901, 800), t(1024, 768), t(1100, 800), t(1280, 800),
  // Téléphone couché, ordinateur dont le texte est grossi à 200 % (640 × 400), téléphone à 200 % (195 × 422).
  t(600, 340), t(640, 400), t(667, 375), t(700, 400), t(195, 422),
];
const A_CAPTURER = new Set(["390x844", "320x568", "768x1024", "1024x768", "1280x800"]);
const PAGES_CAPTUREES = { overview: "vue-ensemble", rules: "regles", settings: "reglages" };

/* Débordements qui viennent d'une VUE et pas de l'en-tête : hors du LOT 31, signalés dans sa PR.
   Ils restent mesurés, et cités à chaque exécution ; partout ailleurs, un débordement est un échec. */
const VUES_QUI_DEBORDENT = {
  "195x422": ["overview", "alerts", "screen", "apps", "calls", "rules", "filter", "location", "family", "privacy", "settings"],
  "320x568": ["location"],
  "667x375": ["filter"], "700x400": ["filter"], "901x800": ["filter"],
};

async function controlerTaille(taille) {
  const nom = nomTaille(taille);
  const mobile = taille.width <= 900 || taille.height <= 500;
  const complete = barreComplete(taille);
  const attendus = complete
    ? ["actualiser", "lumière", "aide", "notifications", "déconnexion"]
    : [...(mobile ? ["menu"] : []), "actualiser", "notifications"];
  const { context, page, erreurs, etat } = await ouvrir(taille);
  const jour = await page.locator(".header-date .date-longue").textContent();
  verifier(jour.replace(/\s/g, " ") === "Mercredi 30 septembre · 12:00", `${nom} : la date française la plus longue`, jour);
  const defauts = { fixe: [], haut: [], titre: [], place: [], actualiser: [], version: [], cotes: [] };
  let titreRef = null; let hauteurRef = null; let familleRef = null; let enfantRef = null; let boutonsRef = null; let defilees = 0;

  for (const cle of Object.keys(PAGES)) {
    // La page précédente est restée défilée jusqu'en bas : celle-ci doit s'ouvrir en haut.
    if (cle !== "overview") await allerA(page, etat, cle);
    // Messages exceptée : son fil descend de lui-même au dernier message (LOT 34).
    const arrivee = await page.evaluate(() => window.scrollY);
    if (arrivee !== 0 && cle !== "messages") defauts.haut.push(`${cle} : ouverte à ${Math.round(arrivee)} px du haut`);
    await defiler(page, 0);
    const m = await page.evaluate(lireEntete);

    // Le nom de la page dans la barre fixe ; famille puis enfant à la même place sur toutes les pages.
    defauts.titre.push(...defautsDuNom(m, taille).map((x) => `${cle} : ${x}`));
    titreRef ??= m.titre; hauteurRef ??= m.bandeau.b;
    if (!proche(m.titre.g, titreRef.g) || !proche(m.titre.h, titreRef.h)) defauts.titre.push(`${cle} : nom de la page à une autre place, ${Math.round(m.titre.g)}, ${Math.round(m.titre.h)} au lieu de ${Math.round(titreRef.g)}, ${Math.round(titreRef.h)}`);
    if (!proche(m.bandeau.b, hauteurRef)) defauts.titre.push(`${cle} : barre haute de ${Math.round(m.bandeau.b)} px au lieu de ${Math.round(hauteurRef)}`);
    if (m.foisFamille !== 1) defauts.place.push(`${cle} : « DURAND » écrit ${m.foisFamille} fois en haut de page`);
    if (!m.famille) defauts.place.push(`${cle} : pas de nom de famille`);
    else {
      familleRef ??= m.famille;
      if (!proche(m.famille.g, familleRef.g) || !proche(m.famille.h, familleRef.h)) defauts.place.push(`${cle} : nom de famille déplacé, ${Math.round(m.famille.g)}, ${Math.round(m.famille.h)} au lieu de ${Math.round(familleRef.g)}, ${Math.round(familleRef.h)}`);
      if (!complete && m.bandeau && m.famille.h < m.bandeau.b) defauts.place.push(`${cle} : nom de famille caché par le bandeau`);
      if (m.enfant && !enfantApresFamille(m)) defauts.place.push(`${cle} : l'enfant n'est pas après la famille`);
    }
    const sansBarreEnfant = cle === "family" || (!complete && SANS_ENFANT.has(cle));
    if (!!m.enfant === sansBarreEnfant) defauts.place.push(`${cle} : liste des enfants ${m.enfant ? "affichée" : "absente"}`);
    if (m.enfant) {
      enfantRef ??= m.enfant;
      if (!proche(m.enfant.g, enfantRef.g) || !proche(m.enfant.h, enfantRef.h)) defauts.place.push(`${cle} : liste des enfants déplacée`);
      if (m.enfantsCoupes.length) defauts.place.push(`${cle} : ${m.enfantsCoupes.join(", ")}`);
    }

    // « Actualiser » : un seul, dans le bandeau, sur TOUTES les pages (fixe et utilisable : plus bas) ;
    // sur « Tous » il dit « tous les téléphones », sinon le prénom de l'enfant.
    const attenduActualiser = m.enVueTous ? "Actualiser maintenant : tous les téléphones" : "Actualiser maintenant : téléphone de Léa";
    if (m.actualiser.map((b) => b.nom).join() !== attenduActualiser) defauts.actualiser.push(`${cle} : ${m.actualiser.length} bouton(s) « ${m.actualiser.map((b) => b.nom).join()} »`);
    if (complete) defauts.actualiser.push(...defautsDeLaBarre(m, cle).map((x) => `${cle} : ${x}`));
    else if (!m.enVueTous && !m.releve) defauts.actualiser.push(`${cle} : ligne du relevé absente`);
    else if (m.releve) {
      if (!proche(m.releve.d, m.entete.d)) defauts.actualiser.push(`${cle} : ligne du relevé pas alignée à droite`);
      // Écran large : à la hauteur de la famille et de l'enfant, juste sous « Actualiser ».
      if (m.largeur >= 900 && (m.releve.h >= m.famille.b || m.releve.b <= m.famille.h)) defauts.actualiser.push(`${cle} : ligne du relevé pas à la hauteur de la famille`);
    }
    // Tout le bandeau sur UNE ligne, cibles ≥ 44 × 44 px, sauf texte grossi à 200 % sur téléphone.
    if (taille.width >= 300) {
      if (!complete && m.ligneBoutons.b - m.ligneBoutons.h > hauteurDuBandeau(taille)) defauts.fixe.push(`${cle} : bandeau haut de ${Math.round(m.ligneBoutons.b - m.ligneBoutons.h)} px, plus d'une ligne`);
      m.boutons.filter((b) => !proche(b.h, m.boutons[0].h) || !proche(b.b, m.boutons[0].b) || b.b - b.h < 43.5 || b.d - b.g < 43.5).forEach((b) => defauts.fixe.push(`${cle} : « ${b.nom} » trop petit ou pas sur la ligne`));
    }

    // Numéro de version : une fois, au bon endroit, rattaché au mot « Console ».
    const [v] = m.versions;
    if (m.versions.length !== 1) defauts.version.push(`${cle} : numéro affiché ${m.versions.length} fois`);
    else if (mobile) {
      if (v.texte !== "Version 312" || v.menu) defauts.version.push(`${cle} : « ${v.texte} »`);
      if (m.date[0]?.texte.trim() !== "Version 312") defauts.version.push(`${cle} : le numéro n'est pas en tête de la ligne de date`);
      if (!m.bandeau || v.b > m.bandeau.b) defauts.version.push(`${cle} : numéro hors du bandeau fixe`);
    } else if (v.texte !== "Version 312 sortie le 10 décembre 2026" || !v.menu || v.h < m.marque.b - 1 || v.h - m.marque.b > 8) {
      defauts.version.push(`${cle} : « ${v.texte} » pas juste sous « Console parent »`);
    }

    // Rien d'autre que la date (cachée sur les très petits écrans) et la version : le profil de l'enfant y était inutile (parent, 25/12/2026).
    if (m.date.length > (mobile ? 2 : 1) || m.date.some((x) => /profil|tranche|âge/i.test(x.texte))) defauts.version.push(`${cle} : ligne de date « ${m.date.map((x) => x.texte.trim()).join(" | ")} »`);

    // Rien ne se chevauche dans le bandeau, rien ne dépasse sur les côtés.
    defauts.cotes.push(...chevauchements(m).map((x) => `${cle} : ${x}`));
    [...m.boutons, ...m.date].filter((x) => x.g < -0.5 || x.d > m.largeur + 0.5).forEach((x) => defauts.cotes.push(`${cle} : « ${x.nom ?? x.texte} » sort de l'écran`));
    const entete = await page.evaluate(debordementDeLEntete);
    const connue = VUES_QUI_DEBORDENT[nom]?.includes(cle);
    if (entete > 0) defauts.cotes.push(`${cle} : l'en-tête déborde de ${entete} px`);
    else if (m.deborde > 0) {
      const dou = (await page.evaluate(coupables)).join(" ; ");
      if (connue) console.log(`  ! ${nom} · ${cle} : la VUE déborde de ${m.deborde} px (connu, hors en-tête) : ${dou}`);
      else defauts.cotes.push(`${cle} : la page déborde de ${m.deborde} px : ${dou}`);
    } else if (connue) console.log(`  ! ${nom} · ${cle} : ne déborde plus, à retirer de VUES_QUI_DEBORDENT`);
    const image = A_CAPTURER.has(nom) ? PAGES_CAPTUREES[cle] : null;
    if (image) {
      await capture(page, `${image}-haut-${nom}`);
      await defiler(page, 420);
      await capture(page, `${image}-defilee-${nom}`);
    }

    // Après défilement : les mêmes boutons, au même endroit, et ils répondent.
    if (await defiler(page) > 0) defilees++;
    const s = await page.evaluate(lireEntete);
    boutonsRef ??= m.boutons;
    if (s.boutons.map((b) => b.nom).join() !== attendus.join()) defauts.fixe.push(`${cle} : boutons ${s.boutons.map((b) => b.nom).join(", ") || "absents"}`);
    s.boutons.forEach((b, i) => {
      const r = boutonsRef[i];
      if (!r || !proche(b.g, r.g) || !proche(b.h, r.h)) defauts.fixe.push(`${cle} : « ${b.nom} » a bougé (${Math.round(b.g)}, ${Math.round(b.h)})`);
      if (b.obstacles) defauts.fixe.push(`${cle} : « ${b.nom} » ne répond pas après défilement : ${b.obstacles}`);
    });
    if (!s.libelles) defauts.fixe.push(`${cle} : libellé « Actualiser » ou « Déconnexion » masqué ou coupé`);
    if (s.bandeau?.h !== 0) defauts.fixe.push(`${cle} : pas de bandeau fixe en haut`);
    // Sur ordinateur, la barre d'enfants est pleine largeur juste sous le bandeau (pour ne jamais couper 3 ou 4 enfants).
    for (const quoi of complete ? (m.enVueTous ? ["famille", "titre"] : ["famille", "releve", "titre"]) : ["titre"]) {
      if (!s[quoi] || !proche(s[quoi].g, m[quoi]?.g) || !proche(s[quoi].h, m[quoi]?.h)) defauts.fixe.push(`${cle} : « ${quoi} » ne reste pas fixe quand la page défile`);
    }
    if (m.date.some((d, i) => !s.date[i] || !proche(d.h, s.date[i].h))) defauts.fixe.push(`${cle} : la ligne de date a bougé`);
  }

  sansDefaut(defauts.fixe, `${nom} : ${attendus.length} boutons fixes et utilisables sur les quinze pages (${defilees} défilent)`);
  sansDefaut(defauts.haut, `${nom} : chaque page s'ouvre en haut, même demandée depuis le bas de la précédente`);
  sansDefaut(defauts.titre, `${nom} : le nom des quinze pages dans la barre fixe, entier, à la même place, sans changer la hauteur de la barre`);
  sansDefaut(defauts.place, `${nom} : famille puis enfant, à la même place sur toutes les pages`);
  sansDefaut(defauts.actualiser, `${nom} : « Actualiser » dans le bandeau des quinze pages, avec le nom de l'enfant ; la ligne du relevé juste dessous`);
  sansDefaut(defauts.version, `${nom} : numéro de version visible sur chaque page, et rien d'autre que la date en haut`);
  sansDefaut(defauts.cotes, `${nom} : rien ne se chevauche dans le bandeau, aucun débordement sur les côtés`);
  verifier(defilees >= 5, `${nom} : assez de pages défilent pour que l'essai ait un sens`, `${defilees} seulement`);

  if (["390x844", "1280x800"].includes(nom)) await rienNeDefileSansDemande(page, nom, mobile);
  if ([320, 360, 390, 1280].includes(taille.width)) await ligneDuReleveStable(page, etat, nom);
  if ([320, 360, 901].includes(taille.width)) await numeroACinqChiffres(page, etat, nom);
  if ([360, 1280].includes(taille.width)) await droiteAGauche(page, etat, nom);
  sansDefaut(erreurs, `${nom} : aucune erreur dans la page`);
  await context.close();
}

/** Page défilée : passer d'un bouton du bandeau à l'autre au clavier, ouvrir puis fermer le menu, ne la font pas bouger. */
async function rienNeDefileSansDemande(page, nom, mobile) {
  const defauts = [];
  const y = await defiler(page, 600);
  const controler = async (geste) => {
    const apres = await defiler(page, await page.evaluate(() => window.scrollY));
    if (apres !== y) defauts.push(`${geste} : page passée de ${y} à ${Math.round(apres)} px`);
    await defiler(page, y);
  };
  const nBoutons = await page.locator(".header-top > button:visible, .header-actions button:visible").count();
  await page.evaluate(() => { document.querySelector(".header-top > button, .header-actions button").focus({ preventScroll: true }); });
  for (let i = 0; i < Math.min(3, nBoutons - 1); i++) { await page.keyboard.press("Tab"); await controler("touche Tab dans le bandeau"); }
  if (mobile) {
    // Vrais clics, aux coordonnées : Playwright ferait défiler la page avant un clic « sur un élément ».
    const cliquer = async (selecteur) => {
      const [x, h] = await page.locator(selecteur).evaluate((e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
      await page.mouse.click(x, h);
    };
    const menu = (ouvert) => page.waitForFunction((o) => document.querySelector(".shell").classList.contains("drawer-open") === o
      && document.querySelector(".sidebar").getAnimations().length === 0, ouvert);   // et arrivé à sa place
    for (const fermer of ["croix", "Échap"]) {
      // Le menu a été quitté en bas (Réglages) : il se rouvre en haut, le clavier sur sa croix.
      await cliquer(".menu-btn");
      await menu(true);
      const croix = await page.locator(".sidebar .icon-btn").evaluate((e) => {
        const r = e.getBoundingClientRect();
        return { focus: document.activeElement === e, visible: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("button") === e };
      });
      if (!croix.focus) defauts.push("menu ouvert : le clavier n'est pas sur « Fermer le menu »");
      if (!croix.visible) defauts.push("menu ouvert : « Fermer le menu » est hors de l'écran");
      if (fermer === "croix" && croix.visible) await cliquer(".sidebar .icon-btn"); else await page.keyboard.press("Escape");
      await menu(false);
      await controler(`menu fermé (${fermer})`);
    }
  }
  sansDefaut(defauts, `${nom} : page défilée, elle reste en place au clavier dans le bandeau${mobile ? ", et quand le menu s'ouvre puis se ferme" : ""}`);
}

/** La ligne du prochain relevé change de texte d'elle-même, à tout moment : rien ne bouge au-dessous. */
async function ligneDuReleveStable(page, etat, nom) {
  await allerA(page, etat, "overview");
  await page.getByTestId(`child-pill-${LEA.id}`).click();
  await posee(page, etat);
  const pastille = page.locator("main .report-line .status-pill");
  const bas = () => page.evaluate(() => (document.querySelector("header.header") ?? document.querySelector("main > .topbar")).getBoundingClientRect().bottom);
  const avant = await bas();
  const defauts = [];
  const controler = async (quoi) => {
    const ecart = Math.round(await bas() - avant);
    if (ecart !== 0) defauts.push(`${quoi} : la page bouge de ${ecart} px`);
  };
  // Le relevé attendu n'arrive pas : la console le dit à la relecture suivante.
  etat.tables.device_status = TABLES.device_status.map((s) => ({ ...s, captured_at: ilYA(2 * 3_600) }));
  await relire(page, etat, "device_status");
  await pastille.filter({ hasText: "en retard" }).waitFor();
  await controler("relevé en retard");
  // Texte remplacé dans la page : le plus court, puis une précision sur une deuxième ligne.
  for (const lignes of [["Appareil de Léa · relevé il y a 2 h"], ["Appareil de Léa · relevé il y a 5 min", "Une précision courte, à la ligne."]]) {
    await pastille.evaluate((e, textes) => {
      const texte = document.createElement("span");
      texte.append(...textes.flatMap((x, i) => (i ? [document.createElement("br"), x] : [x])));
      e.replaceChildren(e.querySelector(".dot"), texte);
    }, lignes);
    await controler(lignes.length > 1 ? "texte sur deux lignes" : "texte court");
  }
  sansDefaut(defauts, `${nom} : la ligne du relevé change de texte sans déplacer la page`);
  delete etat.tables.device_status;
  await page.reload();
  await titrePage(page, PAGES.overview[1]).waitFor();
  await posee(page, etat);
}

/** Le compteur grandira : « v99999 » et la plus longue date tiennent encore, sans changer la hauteur du bandeau. */
async function numeroACinqChiffres(page, etat, nom) {
  await allerA(page, etat, "overview");
  const avant = await page.evaluate(lireEntete);
  await page.evaluate(() => {
    document.querySelectorAll('[data-testid="console-version-court"]').forEach((e) => { e.firstElementChild.textContent = e.firstElementChild.textContent.replace("312", "99999"); });
    document.querySelector(".date-longue").textContent = "Mercredi 30 septembre · 12:00";
  });
  const m = await page.evaluate(lireEntete);
  const defauts = chevauchements(m);
  if (!m.versions[0]?.texte.startsWith("Version 99999")) defauts.push("numéro à cinq chiffres absent");
  if (m.deborde > 0) defauts.push(`déborde de ${m.deborde} px`);
  if (!m.bandeau || m.bandeau.b !== avant.bandeau?.b) defauts.push(`bas du bandeau : ${avant.bandeau?.b} puis ${m.bandeau?.b}`);
  sansDefaut(defauts, `${nom} : un numéro à cinq chiffres tient, avec la plus longue date`);
  await page.reload();
  await titrePage(page, PAGES.overview[1]).waitFor();
  await posee(page, etat);
}

/** Écriture de droite à gauche : tout l'en-tête est en miroir. */
async function droiteAGauche(page, etat, nom) {
  const defauts = [];
  await page.evaluate(() => { document.documentElement.dir = "rtl"; });
  for (const cle of ["overview", "rules", "settings"]) {
    await allerA(page, etat, cle);
    const m = await page.evaluate(lireEntete);
    const parNom = Object.fromEntries(m.boutons.map((b) => [b.nom, b]));
    const gaucheAttendu = parNom["déconnexion"] ?? parNom.notifications;
    if (!proche(gaucheAttendu.g, m.ligneBoutons.g, 2)) defauts.push(`${cle} : bouton final pas à gauche`);
    if (parNom.menu && !proche(parNom.menu.d, m.ligneBoutons.d, 2)) defauts.push(`${cle} : menu pas à droite`);
    if (!m.famille || !proche(m.famille.d, m.ligneBoutons.d, 2)) defauts.push(`${cle} : famille pas à droite`);
    if (m.enfant && m.famille && proche(m.famille.h, m.enfant.h) && m.enfant.d > m.famille.g) defauts.push(`${cle} : l'enfant n'est pas après la famille`);
    const voisin = parNom["lumière"] ?? parNom.notifications;
    if (!parNom.actualiser || parNom.actualiser.g < voisin.d) defauts.push(`${cle} : « Actualiser » pas en miroir`);
    if (m.deborde > 0) defauts.push(`${cle} : déborde de ${m.deborde} px`);
    await capture(page, `droite-a-gauche-${cle}-${nom}`);
    await defiler(page);
    const s = await page.evaluate(lireEntete);
    s.boutons.forEach((b, i) => {
      if (!proche(b.g, m.boutons[i].g) || !proche(b.h, m.boutons[i].h)) defauts.push(`${cle} : « ${b.nom} » bouge après défilement`);
      if (b.obstacles) defauts.push(`${cle} : « ${b.nom} » ne répond pas après défilement : ${b.obstacles}`);
    });
  }
  sansDefaut(defauts, `${nom} : de droite à gauche, tout l'en-tête est en miroir, fixe et sans débordement`);
}

/** Noms longs, relevé en retard (la ligne la plus longue) : tout l'en-tête reste dans l'écran, rien ne se recouvre. */
async function controlerNomsLongs(taille) {
  const nom = nomTaille(taille);
  const etat = nouvelEtat();
  etat.tables.families = TABLES.families.map((f) => ({ ...f, name: "DURAND-DURAND DE DURAND-DURAND" }));
  // Prénom sans un seul endroit où le couper.
  etat.tables.children = [{ ...LEA, display_name: "Léaléaléaléaléaléaléaléaléaléa" }, HUGO];
  etat.tables.device_status = TABLES.device_status.map((s) => ({ ...s, captured_at: ilYA(3 * 86_400) }));
  const { context, page, erreurs } = await ouvrir(taille, { etat, vue: "security" });
  const m = await page.evaluate(lireEntete);
  const defauts = chevauchements(m);
  const blocs = [["famille", m.famille], ["enfant", m.enfant], ["titre", m.titre], ["ligne du relevé", m.releve]];
  defauts.push(...m.enfantsCoupes);
  blocs.forEach(([quoi, r], i) => {
    if (!r) defauts.push(`${quoi} : absent`);
    else if (r.g < -0.5 || r.d > m.largeur + 0.5) defauts.push(`${quoi} : sort de l'écran`);
    blocs.slice(i + 1).filter(([, autre]) => r && autre && seTouchent(r, autre)).forEach(([autre]) => defauts.push(`${quoi} et ${autre} se recouvrent`));
  });
  const ligne = await page.locator("main .report-line .status-pill").evaluate((e) => ({ texte: e.innerText, coupee: e.scrollWidth > e.clientWidth }));
  if (!ligne.texte.includes("en retard") || ligne.coupee) defauts.push(`ligne du relevé ${ligne.coupee ? "coupée" : "pas en retard"} : « ${ligne.texte} »`);
  const deborde = await page.evaluate(debordementDeLEntete);
  if (deborde > 0) defauts.push(`déborde de ${deborde} px`);
  sansDefaut([...defauts, ...erreurs], `${nom} : noms longs et relevé en retard, tout l'en-tête reste dans l'écran`);
  await context.close();
}

/** Un nom de famille en deux mots : tout tient encore dans la barre fixe, rien n'est coupé. */
async function controlerNomEnDeuxMots(taille) {
  const nom = nomTaille(taille);
  const etat = nouvelEtat();
  etat.tables.families = TABLES.families.map((f) => ({ ...f, name: "DURAND MARTIN" }));
  const { context, page, erreurs } = await ouvrir(taille, { etat });
  const m = await page.evaluate(lireEntete);
  sansDefaut([...defautsDeLaBarre(m), ...erreurs], `${nom} : nom de famille en deux mots, entier dans la barre fixe, avec l'enfant et la ligne du relevé`);
  await context.close();
}

/**
 * Demande du parent du 27/12/2026 : le nom de la page ne doit plus être en noir, il doit se voir.
 * Il est dans la couleur d'accent de l'apparence choisie ; sur téléphone et sur grand écran, il porte
 * l'icône de la page sur une pastille ; sur téléphone, il est au milieu de sa ligne.
 */
async function controlerNomEnCouleur(taille) {
  const nom = nomTaille(taille);
  const { context, page, erreurs } = await ouvrir(taille, { vue: "rules" });
  const m = await page.evaluate(() => {
    const titre = document.querySelector("main h1");
    const pastille = titre?.querySelector(".page-name-pill");
    if (!titre || !pastille) return null;
    const r = pastille.getBoundingClientRect();
    const icone = pastille.querySelector("svg");
    return {
      couleur: getComputedStyle(pastille).color,
      encre: getComputedStyle(document.body).color,
      fond: getComputedStyle(pastille).backgroundColor,
      icone: !!icone && icone.getBoundingClientRect().width > 0,
      milieu: (r.left + r.right) / 2, largeur: document.documentElement.clientWidth,
      texte: pastille.textContent.trim(),
    };
  });
  verifier(m != null && erreurs.length === 0, `${nom} : le nom de la page est dans sa pastille`, erreurs.join(" ; "));
  if (m) {
    verifier(m.couleur !== m.encre && m.texte === "Règles & pauses", `${nom} : le nom de la page est en couleur, plus en noir`, `${m.texte} : ${m.couleur}, texte courant ${m.encre}`);
    const large = taille.width < 660 || taille.width > 1240;
    if (large) verifier(m.icone && m.fond !== "rgba(0, 0, 0, 0)", `${nom} : le nom de la page porte l'icône de la page, sur une pastille`, `icône ${m.icone}, fond ${m.fond}`);
    if (taille.width < 660) verifier(proche(m.milieu, m.largeur / 2, 2), `${nom} : le nom de la page est au milieu de sa ligne`, `milieu à ${Math.round(m.milieu)} px sur ${m.largeur}`);
  }
  await context.close();
}

/** Clarté et Jardin ont leurs propres polices, de largeurs différentes : le haut de page y tient aussi, aux mêmes tailles. */
async function controlerApparence(apparence, police) {
  const { context, page, erreurs, etat } = await ouvrir(TAILLES[0], { apparence });
  await page.waitForFunction(([a, f]) => document.documentElement.dataset.palette === a
    && [...document.fonts].some((x) => x.family.includes(f) && x.status === "loaded"), [apparence, police]);
  const defauts = [];
  for (const taille of TAILLES) {
    await page.setViewportSize(taille);
    await page.locator(barreComplete(taille) ? ".header-top.wide" : ".header-top:not(.wide)").waitFor();
    await posee(page, etat);
    const m = await page.evaluate(lireEntete);
    const dit = (x) => defauts.push(`${nomTaille(taille)} : ${x}`);
    chevauchements(m).forEach(dit);
    for (const b of m.boutons) {
      if (b.g < 0 || b.d > m.largeur) dit(`« ${b.nom} » coupé`);
      if (b.obstacles) dit(`« ${b.nom} » recouvert : ${b.obstacles}`);
    }
    if (!m.libelles) dit("libellé « Actualiser » ou « Déconnexion » masqué ou coupé");
    if (barreComplete(taille)) defautsDeLaBarre(m).forEach(dit);
    defautsDuNom(m, taille).forEach(dit);
    if (!barreComplete(taille) && taille.width >= 300 && m.ligneBoutons.b - m.ligneBoutons.h > hauteurDuBandeau(taille)) dit("bandeau sur plus d'une ligne");
    if (m.enfantsCoupes.length) dit(m.enfantsCoupes.join(", "));
    if (!barreComplete(taille) && (!m.actualiser[0] || (!m.enVueTous && (!m.releve || !proche(m.releve.d, m.entete.d))))) dit("« Actualiser » ou la ligne du relevé pas à leur place");
    const deborde = await page.evaluate(debordementDeLEntete);
    if (deborde > 0) dit(`l'en-tête déborde de ${deborde} px`);
  }
  sansDefaut([...defauts, ...erreurs], `apparence « ${apparence} » : le haut de page tient aux quinze tailles, avec ses polices`);
  await context.close();
}

/* =============================================================================
   B. Alerte SOS, sous le bandeau
   ============================================================================= */
/** L'alerte est entière à l'écran, sous le bandeau, et rien ne la recouvre (un doigt posé en 63 points). */
function lireAlerte() {
  const alerte = document.querySelector(".sos-alarm");
  const r = alerte.getBoundingClientRect();
  const bas = document.querySelector("main > .topbar")?.getBoundingClientRect().bottom ?? 0;
  const defauts = [];
  if (r.top < bas - 0.5) defauts.push(`commence à ${Math.round(r.top)} px, sous le bandeau (${Math.round(bas)} px)`);
  if (r.bottom > window.innerHeight + 0.5) defauts.push(`finit à ${Math.round(r.bottom)} px, hors de l'écran (${window.innerHeight} px)`);
  if (r.left < 0 || r.right > document.documentElement.clientWidth) defauts.push("dépasse sur le côté");
  let recouverts = 0;
  for (let i = 0; i <= 8; i++) for (let j = 0; j <= 6; j++) {
    const e = document.elementFromPoint(r.left + 10 + ((r.width - 20) * i) / 8, r.top + 10 + ((r.height - 20) * j) / 6);
    if (e?.closest(".sos-alarm") !== alerte) recouverts++;
  }
  if (recouverts) defauts.push(`recouverte ou hors de l'écran en ${recouverts} points sur 63`);
  // Chaque bouton, atteint au clavier : au besoin l'alerte défile À L'INTÉRIEUR, jamais la page.
  const y = window.scrollY;
  for (const b of alerte.querySelectorAll("button")) {
    b.focus();
    const c = b.getBoundingClientRect();
    if (document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2)?.closest("button") !== b) defauts.push(`bouton « ${b.innerText || b.getAttribute("aria-label")} » inatteignable`);
    if (window.scrollY !== y) defauts.push(`atteindre « ${b.innerText || b.getAttribute("aria-label")} » au clavier fait défiler la page de ${Math.round(window.scrollY - y)} px`);
    b.blur();
    window.scrollTo(0, y);
  }
  alerte.scrollTop = 0;
  const style = getComputedStyle(document.documentElement);
  return { defauts, bas: r.bottom, defileDedans: alerte.scrollHeight > alerte.clientHeight,
    reserve: parseFloat(style.getPropertyValue("--h-bandeau")) + parseFloat(style.getPropertyValue("--h-alerte")) };
}

/** La fiche du SOS ouvert : son titre et ses boutons sont à l'écran, sous l'alerte, et un doigt posé dessus les touche. */
function lireFiche() {
  const fiche = document.querySelector(".sos-banner");
  const basAlerte = document.querySelector(".sos-alarm").getBoundingClientRect().bottom;
  const defauts = [];
  const haut = fiche.getBoundingClientRect().top;
  if (haut < basAlerte - 0.5) defauts.push(`fiche à ${Math.round(haut)} px, sous l'alerte (${Math.round(basAlerte)} px)`);
  for (const b of fiche.querySelector("button").parentElement.querySelectorAll("button")) {
    const r = b.getBoundingClientRect();
    if (r.bottom > window.innerHeight || document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("button") !== b)
      defauts.push(`« ${b.innerText.trim()} » hors de l'écran ou recouvert (de ${Math.round(r.top)} à ${Math.round(r.bottom)} px, écran de ${window.innerHeight} px)`);
  }
  return { defauts, defilement: window.scrollY };
}
/** Un vrai geste, parti du milieu de l'alerte : le doigt, ou la molette sur ordinateur. Rend le défilement de la page. */
async function glisserDepuisLAlerte(page, auDoigt) {
  const r = await page.locator(".sos-alarm").boundingBox();
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  if (auDoigt) {
    const cdp = await page.context().newCDPSession(page);
    const doigt = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
    await doigt("touchStart", [{ x, y }]);
    for (let d = 10; d <= 100; d += 10) await doigt("touchMove", [{ x, y: y - d }]);
    await doigt("touchEnd", []);
    await cdp.detach();
  } else {
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, 100);
  }
  await page.waitForFunction(() => window.scrollY >= 60, null, { timeout: 2_000 }).catch(() => undefined);   // jamais : le contrôle le dit
  return page.evaluate(() => window.scrollY);
}

async function controlerSos(taille) {
  const nom = nomTaille(taille);
  const etat = nouvelEtat();
  etat.tables.sos_events = [unSos(1), ...TABLES.sos_events];
  const { context, page, erreurs } = await ouvrir(taille, { etat, vue: "rules" });
  // Lot A2 : les parties de Règles d'accès sont repliées à l'arrivée — on déplie Pause & verrouillage
  // pour disposer d'une page longue et de champs visibles à tester sous l'alerte SOS.
  await page.getByTestId("regles-instant").locator("> summary").click();
  await posee(page, etat);
  const alerte = async (libelle) => { const a = await page.evaluate(lireAlerte); sansDefaut(a.defauts, `${nom} : ${libelle}`); return a; };
  await page.locator(".sos-alarm").waitFor();
  await posee(page, etat);
  if (A_CAPTURER.has(nom)) await capture(page, `sos-haut-${nom}`);
  await alerte("alerte SOS entière et utilisable, en haut de page");
  await defiler(page, 700);
  // La phrase « son bloqué » s'en va quand le son démarre : l'alerte change de hauteur, la place réservée aussi.
  await page.waitForFunction(() => {
    const px = (nom) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(nom));
    return Math.abs(px("--h-bandeau") + px("--h-alerte") - document.querySelector(".sos-alarm").getBoundingClientRect().bottom) <= 1;
  }, null, { timeout: 5_000 }).catch(() => undefined);   // jamais égales : le contrôle suivant le dit
  const a = await alerte("alerte SOS entière et utilisable après défilement");
  verifier(proche(a.reserve, a.bas), `${nom} : la place réservée en haut suit la hauteur réelle du bandeau et de l'alerte`, `${a.reserve} px réservés, ${a.bas} px mesurés`);
  if (A_CAPTURER.has(nom)) await capture(page, `sos-defilee-${nom}`);

  // Un champ caché sous le bandeau et l'alerte réapparaît quand il prend le focus.
  const champ = page.locator("main > :last-child select, main > :last-child input").first();
  await champ.evaluate((e) => window.scrollTo(0, window.scrollY + e.getBoundingClientRect().top - 20));
  await champ.focus();
  await posee(page, etat);
  const haut = await champ.evaluate((e) => e.getBoundingClientRect().top);
  verifier(haut >= a.bas, `${nom} : un champ atteint au clavier n'est jamais caché sous l'alerte`, `champ à ${haut} px, alerte jusqu'à ${a.bas} px`);

  // Un message arrive pendant le SOS : sous l'alerte, jamais dessus.
  await page.evaluate(() => { window.dispatchEvent(new CustomEvent("cp:flash", { detail: "2 éléments effacés." })); });
  await message(page, "2 éléments effacés.").waitFor();
  await alerte("un message ne recouvre pas l'alerte SOS");

  // Quatre SOS : l'alerte ne dépasse pas l'écran, la suite défile dedans.
  etat.tables.sos_events = [unSos(1), unSos(2, HUGO), unSos(3), unSos(4, HUGO), ...TABLES.sos_events];
  await relire(page, etat, "sos_events");
  await page.locator(".sos-alarm-row").nth(3).waitFor();
  await posee(page, etat);
  const quatre = await alerte("quatre SOS : tous les boutons atteignables, rien hors de l'écran");
  if (taille.height <= 568) verifier(quatre.defileDedans, `${nom} : quatre SOS dépassent la place, la suite défile dans l'alerte`);
  if (A_CAPTURER.has(nom)) await capture(page, `sos-quatre-${nom}`);

  // Le doigt (ou la molette) part de l'alerte : la page défile quand même, l'alerte n'est pas un mur.
  etat.tables.sos_events = [unSos(1), unSos(2, HUGO), ...TABLES.sos_events];
  await relire(page, etat, "sos_events");
  await page.waitForFunction(() => document.querySelectorAll(".sos-alarm-row").length === 2);
  await defiler(page, 0);
  const glisse = await glisserDepuisLAlerte(page, taille.width < 900);
  verifier(glisse >= 60, `${nom} : un défilement parti de l'alerte SOS fait bouger la page`, `la page a bougé de ${glisse} px`);
  const deux = await page.evaluate(() => { const a = document.querySelector(".sos-alarm");
    return { bandeau: document.querySelector("main > .topbar").getBoundingClientRect().top, defileDedans: a.scrollHeight > a.clientHeight }; });
  verifier(deux.bandeau === 0 && !deux.defileDedans, `${nom} : pendant deux SOS, le bandeau reste fixe et l'alerte montre tout`, JSON.stringify(deux));

  // « Voir le SOS » depuis le bas de la page, aussi sur des écrans plus courts ou couchés.
  etat.tables.sos_events = [unSos(1), ...TABLES.sos_events];
  await relire(page, etat, "sos_events");
  await page.waitForFunction(() => document.querySelectorAll(".sos-alarm-row").length === 1);
  for (const autre of [taille, ...(nom === "390x844" ? [t(360, 640), t(390, 664), t(844, 390)] : [])]) {
    await page.setViewportSize(autre);
    if (autre !== taille) await allerA(page, etat, "rules");
    await defiler(page);
    await page.getByRole("button", { name: "Voir le SOS" }).click();
    await titrePage(page, "Urgence SOS").waitFor();
    await page.locator(".sos-banner").first().waitFor();
    await posee(page, etat);
    const fiche = await page.evaluate(lireFiche);
    sansDefaut(fiche.defauts, `${nomTaille(autre)} : « Voir le SOS » montre la fiche du SOS et ses deux boutons, sans défiler`);
    if (autre.height >= 800) verifier(fiche.defilement === 0, `${nomTaille(autre)} : la fiche tient sous le titre, la page reste ouverte en haut`, `défilée de ${fiche.defilement} px`);
  }
  sansDefaut(erreurs, `${nom} : aucune erreur dans la page pendant un SOS`);
  await context.close();
}

/** Texte grossi à 150-200 % sur téléphone : chaque SOS reste visible, et la fiche utilisable jusqu'au bout. */
async function controlerSosTexteGrossi(taille) {
  const nom = nomTaille(taille);
  const etat = nouvelEtat();
  const { context, page, erreurs } = await ouvrir(taille, { etat, vue: "security" });
  for (const statut of ["active", "acked"]) for (const nombre of [1, 2]) {
    const cas = `${nom}, ${nombre} SOS ${statut === "active" ? "actif" : "« Aide en route »"}`;
    const acked = statut === "acked" ? { status: "acked", acked_by: session().user.id, acked_at: ilYA(20), seen_at: ilYA(25) } : {};
    etat.tables.sos_events = [unSos(1), unSos(2, HUGO)].slice(0, nombre).map((x) => ({ ...x, ...acked })).concat(TABLES.sos_events);
    await relire(page, etat, "sos_events");
    await page.waitForFunction((n) => document.querySelectorAll(".sos-alarm-row").length === n, nombre);
    await posee(page, etat);
    // Page défilée : le nom de chaque enfant se voit d'emblée. Les boutons aussi pour un SOS sans réponse ;
    // avec « Aide en route », deux SOS ont plus de texte que l'écran : la suite défile dans l'alerte.
    await defiler(page, 700);
    const lignes = await page.evaluate((aussiLesBoutons) => {
      const alerte = document.querySelector(".sos-alarm");
      const seVoit = (e) => {
        const r = e.getBoundingClientRect(), cadre = alerte.getBoundingClientRect();
        return r.top >= cadre.top && r.bottom <= Math.min(cadre.bottom, window.innerHeight) && e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      };
      return [...alerte.querySelectorAll("strong, button")].filter((e) => {
        alerte.scrollTop = e.matches("strong") || aussiLesBoutons ? 0 : e.offsetTop - 10;
        return !seVoit(e);
      }).map((e) => `« ${e.innerText.trim() || e.getAttribute("aria-label")} » caché`);
    }, statut === "active");
    sansDefaut(lignes, `${cas} : chaque SOS se voit dans l'alerte, et ses boutons se touchent`);
    // Chaque bouton de la fiche : en défilant, il se voit en entier et le doigt le touche.
    const boutons = await page.evaluate(async () => {
      const actions = document.querySelector(".sos-banner button").parentElement.querySelectorAll("button");
      const defauts = [];
      for (const b of actions) {
        let touche = false;
        for (let y = 0; y <= document.documentElement.scrollHeight && !touche; y += 4) {
          window.scrollTo(0, y);
          const r = b.getBoundingClientRect();
          touche = r.bottom <= window.innerHeight && [r.top + 2, r.bottom - 2].every((v) => document.elementFromPoint(r.left + r.width / 2, v)?.closest("button") === b);
        }
        if (!touche) defauts.push(`« ${b.innerText.trim()} » impossible à toucher`);
      }
      window.scrollTo(0, 0);
      return defauts;
    });
    sansDefaut(boutons, `${cas} : les boutons de la fiche se touchent`);
  }
  sansDefaut(erreurs, `${nom} : aucune erreur dans la page pendant un SOS, texte grossi`);
  await context.close();
}

/* =============================================================================
   C. Messages
   ============================================================================= */
/** Position à l'écran du titre, des cartes et des champs : ce que le parent a sous le doigt. */
const positions = (page) => page.evaluate(() => [...document.querySelectorAll("main h1, main .card, main select, main .banner")]
  .map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.left)},${Math.round(r.top)}`; }).join(" "));
const message = (page, texte) => page.getByTestId("dashboard-flash").getByText(texte);
const reussir = (page, texte) => page.evaluate((detail) => { window.dispatchEvent(new CustomEvent("cp:flash", { detail })); }, texte);
const PANNE = "Une erreur est survenue.";
const LIEN_PERIME = "Ce lien n’est plus valable : refaites le changement d’adresse (Réglages → Compte).";

async function controlerMessages(taille) {
  const nom = nomTaille(taille);
  // Console ouverte par un lien périmé, reçu par e-mail : une erreur est affichée dès l'arrivée.
  const { context, page, erreurs, etat } = await ouvrir(taille, {
    adresse: "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired" });
  await message(page, LIEN_PERIME).waitFor();

  // Un message qui reste affiché ne cache jamais le champ atteint au clavier, en remontant la page.
  await allerA(page, etat, "settings");
  // Parties de Réglages dépliées : sinon, presque aucun champ à atteindre.
  await page.evaluate(() => { for (const d of document.querySelectorAll("main details")) d.open = true; });
  await page.locator("main > :last-child").locator("button, select, input, a[href]").last().focus();
  const caches = [];
  let atteints = 0;
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Shift+Tab");
    const lu = await page.evaluate(() => {
      const e = document.activeElement;
      if (!document.querySelector("main > :last-child").contains(e)) return null;
      const bas = Math.max(...[...document.querySelectorAll(".zone-message")].map((m) => m.getBoundingClientRect().bottom));
      const r = e.getBoundingClientRect();
      return { nom: (e.innerText || e.getAttribute("aria-label") || e.id || e.tagName).trim().slice(0, 40), haut: Math.round(r.top), bas: Math.round(bas) };
    });
    if (!lu) break;
    atteints++;
    if (lu.haut < lu.bas) caches.push(`« ${lu.nom} » à ${lu.haut} px, message jusqu'à ${lu.bas} px`);
  }
  if (atteints < 10) caches.push(`${atteints} champs atteints seulement`);
  sansDefaut(caches, `${nom} : un champ atteint avec Maj+Tab n'est jamais caché sous un message`);
  await allerA(page, etat, "overview");

  const y = await defiler(page, 300);
  const avant = await positions(page);

  // Une lecture échoue pendant une relecture : une erreur de plus.
  etat.enPanne.add("usage_daily");
  await relire(page, etat);
  await message(page, PANNE).waitFor();
  verifier(await positions(page) === avant, `${nom} : une erreur qui arrive ne déplace rien dans la page`);

  // Relectures suivantes, toujours en échec : le message ne clignote pas.
  await page.evaluate(() => {
    window.__retraits = 0;
    new MutationObserver((l) => l.forEach((m) => { window.__retraits += m.removedNodes.length; }))
      .observe(document.querySelector('[data-testid="dashboard-flash"]'), { childList: true });
  });
  for (let i = 0; i < 3; i++) await relire(page, etat);
  verifier(await page.evaluate(() => window.__retraits) === 0 && await message(page, PANNE).isVisible(),
    `${nom} : l'erreur reste pendant trois relectures en échec, sans clignoter`);

  // Une réussite arrive : elle se voit, même plus bas dans la page, sans rien déplacer.
  const debut = Date.now();
  await reussir(page, "2 éléments effacés.");
  const reussite = message(page, "2 éléments effacés.");
  await reussite.waitFor();
  const place = await reussite.evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { haut: r.top, bas: r.bottom, bandeau: document.querySelector("main > .topbar")?.getBoundingClientRect().bottom, ecran: window.innerHeight,
      atteint: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === e };
  });
  verifier(y > 0 && place.atteint && place.haut >= place.bandeau && place.bas <= place.ecran, `${nom} : le message se voit sous le bandeau, page défilée de ${y} px`, JSON.stringify(place));
  verifier(await positions(page) === avant, `${nom} : le message de réussite ne déplace rien dans la page`);
  if (A_CAPTURER.has(nom)) await capture(page, `messages-${nom}`);
  await reussite.waitFor({ state: "detached", timeout: 15_000 });
  verifier(Date.now() - debut >= 7_000, `${nom} : une réussite s'efface seule, pas avant 8 s`, `${Date.now() - debut} ms`);
  verifier(await message(page, PANNE).isVisible() && await message(page, LIEN_PERIME).isVisible(), `${nom} : les erreurs, elles, restent`);
  verifier(await positions(page) === avant && await page.evaluate(() => window.scrollY) === y, `${nom} : le départ du message ne déplace rien non plus`);

  // « Fermer » : l'erreur part, et la même panne ne la rouvre pas à la relecture suivante.
  const fermer = (texte) => page.locator(".zone-message", { hasText: texte }).getByRole("button", { name: "Fermer le message" }).click();
  await fermer(LIEN_PERIME);
  await fermer(PANNE);
  await relire(page, etat);
  verifier(await page.locator(".zone-message").count() === 0, `${nom} : une erreur fermée ne revient pas à la relecture suivante`);
  // Une relecture réussit, puis une autre échoue : c'est une panne nouvelle, elle se dit.
  etat.enPanne.clear();
  await relire(page, etat);
  etat.enPanne.add("usage_daily");
  await relire(page, etat);
  const redite = await message(page, PANNE).isVisible();
  etat.enPanne.clear();
  await relire(page, etat);
  verifier(redite && await page.locator(".zone-message").count() === 0, `${nom} : une panne nouvelle s'affiche, et part à la première relecture réussie`);
  sansDefaut(erreurs, `${nom} : aucune erreur dans la page pendant les messages`);
  await context.close();
}

/** Le décompte des 8 s attend le parent : message survolé, console en arrière-plan. Temps simulé. */
async function controlerDecompte() {
  const { context, page, erreurs } = await ouvrir(t(1280, 800), { horloge: true });
  const texte = "3 éléments effacés.";
  await page.mouse.move(1, 1);
  await reussir(page, texte);
  await message(page, texte).waitFor();
  await page.clock.runFor(6_000);
  const apres6s = await message(page, texte).isVisible();
  await message(page, texte).hover();
  await page.clock.runFor(20_000);
  const survole = await message(page, texte).isVisible();
  await page.mouse.move(1, 1);
  await page.clock.runFor(3_000);
  verifier(apres6s && survole && await message(page, texte).count() === 0, "un message survolé reste, puis s'efface une fois la souris partie");
  const premierPlan = (oui) => page.evaluate((v) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (v ? "visible" : "hidden") });
    document.dispatchEvent(new Event("visibilitychange"));
  }, oui);
  await premierPlan(false);
  await reussir(page, texte);
  await page.clock.runFor(60_000);
  const enArrierePlan = await message(page, texte).isVisible();
  await premierPlan(true);
  await page.clock.runFor(9_000);
  verifier(enArrierePlan && await message(page, texte).count() === 0, "un message arrivé console en arrière-plan attend le retour du parent");
  // Le même texte deux fois de suite : le second est affiché ses 8 s à lui.
  await reussir(page, texte);
  await page.clock.runFor(6_000);
  await reussir(page, texte);
  await page.clock.runFor(4_000);
  verifier(await message(page, texte).count() === 1, "le même message redit compte ses 8 s à lui, sans doublon");
  sansDefaut(erreurs, "décompte : aucune erreur dans la page");
  await context.close();
}

/** Au doigt, le dernier endroit touché reste « survolé » pour le navigateur : le message s'efface quand même. */
async function controlerDecompteAuDoigt() {
  const { context, page, erreurs } = await ouvrir(t(390, 844), { horloge: true, tactile: true });
  const texte = "3 éléments effacés.";
  await reussir(page, texte);
  await message(page, texte).waitFor();
  await message(page, texte).tap();
  const survole = await page.locator(".zone-message").evaluate((e) => e.matches(":hover"));
  await page.clock.runFor(9_000);
  verifier(survole && await message(page, texte).count() === 0, "au doigt, un message touché s'efface seul lui aussi", `survolé : ${survole}`);
  sansDefaut(erreurs, "décompte au doigt : aucune erreur dans la page");
  await context.close();
}

/* =============================================================================
   D. « Actualiser » et sa réponse
   ============================================================================= */
async function controlerActualiser(taille) {
  const nom = nomTaille(taille);
  const { context, page, erreurs, etat } = await ouvrir(taille);
  // Sur « Tous », Actualiser interroge tous les téléphones (vérifié par charpente.mjs) ; ici on choisit Léa.
  await page.getByTestId(`child-pill-${LEA.id}`).click();
  await posee(page, etat);
  verifier(await page.getByTestId("dashboard-flash").count() === 0 && await page.locator('.message-zone > [role="status"]').count() === 1,
    `${nom} : sans message, la zone est vide, mais déjà connue des lecteurs d'écran`);
  const avant = await positions(page);
  await page.locator(".topbar").getByRole("button", { name: "Actualiser maintenant" }).click();
  await page.mouse.move(1, 1);
  const attente = message(page, "Demande envoyée. Le téléphone la prend dans quelques secondes s’il est allumé ; sinon à son réveil.");
  await attente.waitFor();
  verifier(await positions(page) === avant, `${nom} : l'attente d'« Actualiser » ne déplace rien dans la page`);
  if (A_CAPTURER.has(nom)) await capture(page, `actualiser-attente-${nom}`);
  // Le parent change de page : la réponse du téléphone l'y suit.
  await allerA(page, etat, "settings");
  await page.mouse.move(1, 1);
  verifier(await attente.isVisible(), `${nom} : l'attente reste affichée jusqu'à la réponse, même sur une autre page`);
  etat.reponse = "acked";
  etat.recuA = new Date(instant).toISOString();
  const heure = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" }).format(new Date(etat.recuA));
  const recu = message(page, `Relevé reçu à ${heure} : les données sont à jour.`);
  await recu.waitFor();
  const debut = Date.now();
  await recu.waitFor({ state: "detached", timeout: 15_000 });
  const duree = Date.now() - debut;
  await allerA(page, etat, "overview");
  verifier(duree >= 6_500 && await page.locator(".zone-message").count() === 0,
    `${nom} : « Relevé reçu » s'efface seul, et ne revient pas en changeant de page`, `${duree} ms`);
  sansDefaut(erreurs, `${nom} : aucune erreur dans la page pendant « Actualiser »`);
  await context.close();
}

/* =============================================================================
   H. Infobulles des boutons de la page Applications
   ============================================================================= */
async function controlerInfobulles(taille) {
  const nom = nomTaille(taille);
  const { context, page, erreurs, etat } = await ouvrir(taille, { vue: "apps" });
  const bouton = page.locator("main button.app-row").first();
  const bulle = page.locator(".help-popover");
  // Une vraie souris enverrait souvent un mouseout pendant le défilement,
  // masquant le cas où le délai arrive à échéance sans événement de sortie.
  for (const geste of ["survol", "appui long"]) {
    const commencer = () => geste === "survol"
      ? bouton.dispatchEvent("mouseover")
      : bouton.dispatchEvent("pointerdown", { pointerType: "touch" });
    await commencer();
    await page.waitForTimeout(200);
    const position = await defiler(page);
    await page.waitForTimeout(600);
    verifier(position > 0 && await bulle.count() === 0, `${nom} : ${geste} interrompu par défilement, aucune infobulle`, `défilement de ${position} px`);
    await page.keyboard.press("Escape");
    await defiler(page, 0);

    await commencer();
    await page.waitForTimeout(200);
    await bouton.evaluate((b) => b.remove());
    await page.waitForTimeout(600);
    verifier(await bulle.count() === 0, `${nom} : ${geste} interrompu par retrait du bouton, aucune infobulle`);
    await page.keyboard.press("Escape");

    // Un volet replié laisse son bouton dans le document, sans boîte à l'écran.
    await bouton.evaluate((b) => b.scrollIntoView({ block: "center" }));
    await posee(page, etat);
    await commencer();
    const masque = await bouton.evaluate(b => {
      b.style.display = "none";
      return b.isConnected && b.getClientRects().length === 0;
    });
    await page.waitForTimeout(750);
    verifier(masque && await bulle.count() === 0, `${nom} : ${geste}, bouton masqué pendant l'attente, aucune infobulle`);
    await page.keyboard.press("Escape");
    await bouton.evaluate(b => b.style.removeProperty("display"));
    await defiler(page, 0);
  }
  // En paysage, le survol de Playwright peut lui-même faire défiler la page.
  await bouton.evaluate((b) => b.scrollIntoView({ block: "center" }));
  await posee(page, etat);
  await bouton.hover();
  await page.waitForTimeout(750);
  verifier(await bulle.isVisible(), `${nom} : le survol réel ouvre l’infobulle`);
  await page.mouse.move(0, 0);
  await bulle.waitFor({ state: "hidden" });
  // Le focus clavier peut atteindre un bouton décalé hors de la fenêtre.
  await page.keyboard.press("Escape");
  const horsEcran = await bouton.evaluate(b => {
    b.style.transform = "translateX(-200vw)";
    b.focus({ preventScroll: true });
    return b.matches(":focus-visible") && b.getBoundingClientRect().right <= 0;
  });
  await page.waitForTimeout(250);
  verifier(horsEcran && await bulle.count() === 0, `${nom} : focus hors écran, aucune infobulle`);
  await bouton.evaluate(b => { b.blur(); b.style.removeProperty("transform"); });
  await bouton.dispatchEvent("pointerdown", { pointerType: "touch" });
  await page.waitForTimeout(750);
  verifier(await bulle.isVisible(), `${nom} : l’appui long ouvre l’infobulle`);
  await bouton.evaluate(b => { b.style.visibility = "hidden"; });
  await page.waitForTimeout(250);
  verifier(await bulle.count() === 0, `${nom} : masquer le bouton ferme l’infobulle déjà ouverte`);
  sansDefaut(erreurs, `${nom} : aucune erreur pendant les essais des infobulles`);
  await context.close();
}

/* =============================================================================
   E. Un lien ouvre la page suivante en haut   F. Clé des pages
   ============================================================================= */
async function controlerLiens(taille) {
  const nom = nomTaille(taille);
  const { context, page, erreurs, etat } = await ouvrir(taille);
  const defauts = [];
  const suivre = async (libelle, titre, action) => {
    const depart = await defiler(page);
    await action();
    await titrePage(page, titre).waitFor();
    await posee(page, etat);
    const m = await page.evaluate(lireEntete);
    if (depart === 0) defauts.push(`${libelle} : la page de départ ne défile pas, l'essai ne montre rien`);
    if (m.defilement !== 0) defauts.push(`${libelle} : « ${titre} » ouverte à ${Math.round(m.defilement)} px du haut`);
  };
  await page.getByTestId(`child-pill-${LEA.id}`).click();
  await posee(page, etat);
  await suivre("lien « Toutes les applications »", "Applications", () => page.getByRole("button", { name: "Toutes les applications" }).click());
  await suivre("cloche", "Alertes", () => page.locator(".bell-btn").click());
  await suivre("alerte ouverte depuis la liste", "Urgence SOS", () => page.locator(".alert-item", { hasText: "SOS" }).last().getByRole("button", { name: "Ouvrir la page" }).click());
  await suivre("menu", "Règles & pauses", () => allerA(page, etat, "rules"));
  sansDefaut(defauts, `${nom} : un lien, la cloche, une alerte et le menu ouvrent la page suivante en haut`);
  sansDefaut(erreurs, `${nom} : aucune erreur dans la page en suivant les liens`);
  await context.close();
}

async function controlerCleDesPages(vue) {
  // La liste des enfants tarde : la page est déjà affichée quand elle arrive.
  let livrer;
  const etat = nouvelEtat({ attente: { children: new Promise((r) => { livrer = r; }) } });
  const { context, page, erreurs } = await ouvrir(t(1280, 800), { etat, vue, prete: false });
  await page.waitForFunction(() => !document.querySelector("main .skeleton") && !!document.querySelector("main > :last-child :is(select, input)"));
  await page.evaluate(() => { document.querySelector("main").lastElementChild.dataset.essai = "meme-page"; });
  livrer();
  await jusqua(page, () => (etat.lues.usage_daily ?? 0) > 0);      // un enfant est choisi : ses données ont été lues
  await posee(page, etat);
  verifier(await page.locator('main > [data-essai="meme-page"]').count() === 1, `${PAGES[vue][1]} : pas remontée à l'arrivée de la liste des enfants (saisie et focus gardés)`);
  sansDefaut(erreurs, `${PAGES[vue][1]} : aucune erreur dans la page`);
  await context.close();
}

/** Ordinateur portable : le menu défile, le numéro de version et la marque restent en haut. */
async function controlerMenuOrdinateur(taille) {
  const nom = nomTaille(taille);
  const { context, page } = await ouvrir(taille);
  const menu = page.locator(".sidebar");
  const lire = () => page.evaluate(() => {
    const m = document.querySelector(".sidebar"), v = m.querySelector(".brand-version");
    const dansLeMenu = m.getBoundingClientRect(), r = v.getBoundingClientRect();
    const vu = (x, y) => document.elementFromPoint(x, y);
    return { defile: m.scrollTop, haut: Math.round(r.top - dansLeMenu.top), visible: v.contains(vu(r.left + 5, r.top + r.height / 2)),
      // Entre le bord du menu et le numéro, aucune entrée ne se voit au travers.
      traverse: [4, 14, 24, 34, 44, 54, 64].filter((d) => vu(dansLeMenu.left + 60, dansLeMenu.top + d)?.closest(".nav")).length };
  });
  const avant = await lire();
  await menu.evaluate((m) => { m.scrollTop = 1e6; });
  const apres = await lire();
  verifier(apres.defile > 0 && apres.visible && apres.haut === avant.haut && apres.traverse === 0,
    `${nom} : le menu défile, le numéro de version reste en haut`, JSON.stringify({ avant, apres }));
  // Au clavier, en remontant : une entrée du menu n'arrive jamais sous la marque.
  await page.locator(".sidebar .nav-item").last().focus();
  const caches = [];
  for (let i = await page.locator(".sidebar .nav-item").count(); i > 1; i--) {
    await page.keyboard.press("Shift+Tab");
    const cache = await page.evaluate(() => {
      const e = document.activeElement, r = e.getBoundingClientRect();
      return e.contains(document.elementFromPoint(r.left + 20, r.top + 3)) ? null : e.innerText.trim();
    });
    if (cache) caches.push(`« ${cache} » cachée`);
  }
  sansDefaut(caches, `${nom} : les entrées du menu atteintes avec Maj+Tab se voient`);
  await context.close();
}

/* =============================================================================
   G. Plusieurs familles ; écran de connexion
   ============================================================================= */
async function controlerPlusieursFamilles(taille) {
  const nom = nomTaille(taille);
  const etat = nouvelEtat();
  etat.tables.families = [...TABLES.families, { ...TABLES.families[0], id: "f0a1b2c3-0000-4000-8000-000000000009", name: "DURAND-MARTIN" }];
  const { context, page, erreurs } = await ouvrir(taille, { etat });
  const defauts = [];
  for (const cle of ["overview", "settings"]) {
    if (cle !== "overview") await allerA(page, etat, cle);
    const m = await page.evaluate(lireEntete);
    if (await page.locator(".family-tag").count()) defauts.push(`${cle} : nom de famille ET choix de la famille`);
    if (!await page.locator("#family-picker").isVisible()) defauts.push(`${cle} : pas de choix de la famille`);
    else if (m.enfant && !enfantApresFamille(m)) defauts.push(`${cle} : l'enfant n'est pas après la famille`);
    if (m.deborde > 0) defauts.push(`${cle} : déborde de ${m.deborde} px`);
  }
  sansDefaut([...defauts, ...erreurs], `${nom} : deux familles, le choix de la famille remplace le nom, avant l'enfant`);
  await context.close();
}

async function controlerConnexion(taille) {
  const nom = nomTaille(taille);
  const { context, page, erreurs } = await ouvrir(taille, { connecte: false });
  const version = page.getByTestId("console-version-court");
  const deborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  verifier(await version.count() === 1 && await version.isVisible() && (await version.innerText()).trim() === "Version 312" && deborde <= 0,
    `${nom} : « Version 312 » sur l'écran de connexion, sans débordement`, `débordement ${deborde} px`);
  await capture(page, `connexion-${nom}`);
  sansDefaut(erreurs, `${nom} : aucune erreur sur l'écran de connexion`);
  await context.close();
}

/** 2, 3 (Léa, Hugo, Inès) et 4 enfants avec prénoms longs : aucun bouton coupé de 320 à 1440 px. */
async function controlerEnfantsMultiples() {
  const mk = (id, display_name, age_profile = "preteen") => ({ ...LEA, id, display_name, age_profile });
  const cas = [
    ["2 enfants", [LEA, HUGO]],
    ["3 enfants (Léa, Hugo, Inès)", [LEA, HUGO, mk("c0a1b2c3-0000-4000-8000-000000000013", "Inès", "young_child")]],
    ["4 enfants longs", [
      mk("c0a1b2c3-0000-4000-8000-000000000021", "Maximilien", "teen"),
      mk("c0a1b2c3-0000-4000-8000-000000000022", "Marie-Joséphine", "preteen"),
      mk("c0a1b2c3-0000-4000-8000-000000000023", "Emma", "young_child"),
      LEA,
    ]],
  ];
  const largeurs = [320, 360, 390, 768, 900, 901, 1023, 1024, 1100, 1180, 1280, 1440];
  for (const [libelle, liste] of cas) {
    const etat = nouvelEtat({ tables: { children: liste } });
    const { context, page, erreurs } = await ouvrir(t(1440, 900), { etat });
    const defauts = [];
    const attendus = ["Tous", ...liste.map((enfant) => enfant.display_name)];
    for (const width of largeurs) {
      await page.setViewportSize({ width, height: 844 });
      await page.locator(width >= 1024 ? ".header-top.wide" : ".header-top:not(.wide)").waitFor();
      await posee(page, etat);
      const m = await page.evaluate(lireEntete);
      if (m.boutonsEnfants.join("|") !== attendus.join("|")) defauts.push(`${width}px : boutons affichés « ${m.boutonsEnfants.join(", ")} », attendus « ${attendus.join(", ")} »`);
      if (m.enfantsCoupes.length) defauts.push(`${width}px : ${m.enfantsCoupes.join(" ; ")}`);
      if (m.deborde > 0) defauts.push(`${width}px : déborde de ${m.deborde} px`);
    }
    sansDefaut([...defauts, ...erreurs], `barre d'enfants (${libelle}) : tous les boutons entiers de 320 à 1440 px`);
    await context.close();
  }
}

/* =============================================================================
   Exécution : quatre consoles ouvertes à la fois, les plus longues d'abord
   ============================================================================= */
const taches = [
  ["enfants multiples (2, 3, 4)", () => controlerEnfantsMultiples()],
  ...[t(390, 844), t(640, 400), t(1280, 800)].map((x) => [`infobulles ${nomTaille(x)}`, () => controlerInfobulles(x)]),
  ...TAILLES.map((x) => [`pages ${nomTaille(x)}`, () => controlerTaille(x)]),
  ...[t(320, 568), t(667, 375), t(390, 844), t(1280, 800)].map((x) => [`SOS ${nomTaille(x)}`, () => controlerSos(x)]),
  ...[t(195, 332), t(195, 422), t(240, 410)].map((x) => [`SOS, texte grossi ${nomTaille(x)}`, () => controlerSosTexteGrossi(x)]),
  ...[t(390, 844), t(1280, 800)].map((x) => [`messages ${nomTaille(x)}`, () => controlerMessages(x)]),
  ...[t(1366, 657), t(1280, 720)].map((x) => [`menu ${nomTaille(x)}`, () => controlerMenuOrdinateur(x)]),
  ["« Actualiser »", () => controlerActualiser(t(320, 568))],
  ["décompte", () => controlerDecompte()],
  ["décompte au doigt", () => controlerDecompteAuDoigt()],
  ["liens", () => controlerLiens(t(390, 844))],
  ...["settings", "alerts"].map((v) => [`clé de la page ${v}`, () => controlerCleDesPages(v)]),
  ...[t(195, 422), t(320, 568), t(390, 844), t(600, 340), t(901, 800)].map((x) => [`noms longs ${nomTaille(x)}`, () => controlerNomsLongs(x)]),
  ...[t(1024, 768), t(1280, 800)].map((x) => [`nom en deux mots ${nomTaille(x)}`, () => controlerNomEnDeuxMots(x)]),
  ...[["clarte", "Manrope"], ["jardin", "Nunito Sans"]].map(([a, police]) => [`apparence ${a}`, () => controlerApparence(a, police)]),
  ...[t(390, 844), t(768, 1024), t(1280, 800)].map((x) => [`nom en couleur ${nomTaille(x)}`, () => controlerNomEnCouleur(x)]),
  ...[t(320, 568), t(1280, 800)].map((x) => [`familles ${nomTaille(x)}`, () => controlerPlusieursFamilles(x)]),
  ...[t(390, 844), t(320, 568), t(1280, 800)].map((x) => [`connexion ${nomTaille(x)}`, () => controlerConnexion(x)]),
];

try {
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let tache; (tache = taches.shift());) {
      const [nom, faire] = tache;
      try { await faire(); } catch (e) { verifier(false, `${nom} : essai interrompu`, String(e?.stack ?? e).split("\n").slice(0, 6).join("\n      ")); }
    }
  }));
  console.log(`\n${reussis} contrôles réussis${echecs.length ? `, ${echecs.length} en échec` : ""}.`);
  if (echecs.length) process.exitCode = 1;
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
  rmSync(outDir, { recursive: true, force: true });
}
