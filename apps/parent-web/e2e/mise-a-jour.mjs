#!/usr/bin/env node
/* =============================================================================
   LOT 35 (d'abord LOT 18, #42) — Mise à jour automatique de la console, dans
   Chromium, sur DEUX consoles réellement construites : v312 puis v313.
                                                   npm run e2e:mise-a-jour
                                                   node e2e/mise-a-jour.mjs muette sos-seuil

   Un petit serveur local joue GitHub Pages. Chaque cas a son propre dossier
   (/<cas>/…) ; « publier » fait passer ce dossier de la v312 à la v313 : la page,
   ses morceaux de code et version.json changent ensemble, et les anciens morceaux
   disparaissent, comme à une vraie publication. Le serveur sait aussi couper le
   réseau, ne jamais répondre, ou servir une vieille page (cache).

   Les cas sont joués en même temps, chacun dans son propre contexte de navigateur
   et avec son propre Supabase simulé : rien ne sort. La vérification est demandée
   par l'événement `focus` (comme un parent qui revient sur l'onglet), sauf quand
   c'est la durée réelle qui est essayée (cas « temps-reel » et « sos-seuil »).
   Un contrôle en échec n'arrête pas les autres : le bilan les donne tous.

   Données 100 % fictives (famille DURAND, Léa et Hugo, parent@exemple.fr).
   ============================================================================= */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium } from "playwright-core";
import { RPC, TABLES, USER } from "./fixtures.mjs";
import { ouvrirReglages } from "./lib/reglages.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE_URL = "https://demo-mise-a-jour.supabase.co";
const CLE_SESSION = "sb-demo-mise-a-jour-auth-token";
/** Cas joués en même temps : la plupart attendent, sans occuper la machine. */
const EN_PARALLELE = 6;

const SEC = 1_000;
const MIN = 60 * SEC;
const H = 60 * MIN;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const ilYA = (ms) => new Date(Date.now() - ms).toISOString();

/* ------------------------------ Les deux consoles ------------------------- */

const sortie = mkdtempSync(join(tmpdir(), "cocon-maj-"));
const captures = process.env.E2E_CAPTURES || join(sortie, "captures");
mkdirSync(captures, { recursive: true });

process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
/** Script d'entrée de chaque console : c'est lui qui dit quelle version est affichée. */
const entree = {};
for (const [n, version, numero] of [[1, "e2e-1", "312"], [2, "e2e-2", "313"]]) {
  // vite.config.ts lit ces variables à chaque construction : l'une APRÈS l'autre.
  process.env.VITE_APP_VERSION = version;
  process.env.VITE_APP_BUILD = numero;
  const outDir = join(sortie, String(n));
  console.log(`→ construction de la console ${version} (v${numero})…`);
  await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
  const publiee = JSON.parse(readFileSync(join(outDir, "version.json"), "utf8"));
  if (publiee.version !== version || publiee.build !== numero) {
    throw new Error(`version.json de la console ${n} : ${JSON.stringify(publiee)} au lieu de ${version} / ${numero}`);
  }
  entree[n] = readFileSync(join(outDir, "index.html"), "utf8").match(/<script type="module"[^>]*src="\.\/(assets\/[^"]+)"/)[1];
}
if (entree[1] === entree[2]) throw new Error("les deux consoles ont le même script d'entrée");

/* ------------------------------ La « publication » ------------------------- */

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2",
};
/** Un dossier publié par cas : ce qu'il sert, ses pannes, et les pages demandées. */
const dossiers = new Map();
const nouveauDossier = () => ({
  version: 1,
  /** Tout est coupé, version.json compris. */
  coupe: false,
  /** version.json répond encore, mais ni la page ni ses morceaux. */
  pagesCoupees: false,
  /** version.json ne répond jamais. */
  muette: false,
  /** Le site ne répond qu'aux vérifications de la console (fetch) : ni page ouverte, ni morceau. */
  coupeAuDepart: false,
  /** Le navigateur reçoit encore la v312 quand il OUVRE la page (cache périmé). */
  vieuxCache: false,
  /** Ouvertures de la page (navigations), dans l'ordre. */
  pages: [],
  /** Appelé à chaque ouverture de la page. */
  surPage: () => {},
});

const serveur = createServer((req, res) => {
  const [, nom, ...reste] = new URL(req.url, "http://local").pathname.split("/");
  const d = dossiers.get(nom);
  const fichier = reste.join("/") || "index.html";
  if (!d || fichier.includes("..")) { res.writeHead(404).end(); return; }
  const ouverture = req.headers["sec-fetch-mode"] === "navigate";
  if (ouverture) { d.pages.push(req.url); d.surPage(); }
  const verification = req.headers["sec-fetch-dest"] === "empty";
  if (d.coupe || (d.pagesCoupees && fichier !== "version.json") || (d.coupeAuDepart && !verification)) { req.socket.destroy(); return; }
  if (fichier === "version.json" && d.muette) return;   // la réponse n'arrive jamais
  // Une vieille page retrouve aussi ses vieux morceaux (même cache).
  const versions = !d.vieuxCache ? [d.version] : ouverture ? [1] : [d.version, 1];
  const chemin = versions.map((v) => join(sortie, String(v), fichier)).find((f) => existsSync(f));
  if (!chemin) { res.writeHead(404, { "content-type": "text/html; charset=utf-8" }).end("<h1>404</h1>"); return; }
  // Même durée de cache que GitHub Pages.
  res.writeHead(200, { "content-type": TYPES[extname(chemin)] ?? "application/octet-stream", "cache-control": "max-age=600" });
  res.end(readFileSync(chemin));
});
await new Promise((r) => serveur.listen(0, "127.0.0.1", r));
const origine = `http://127.0.0.1:${serveur.address().port}`;

/* ------------------------------ Données et faux Supabase -------------------- */

const FAM = TABLES.families[0].id;
const LEA = TABLES.children[0];
const HUGO = { id: "c0a1b2c3-0000-4000-8000-000000000012", family_id: FAM, display_name: "Hugo",
  birth_date: `${new Date().getFullYear() - 12}-05-02`, age_profile: "preteen", user_id: null, created_at: ilYA(20 * 24 * H) };
// Seconde famille du même parent (deux enfants aussi).
const FAM2 = { id: "f0a1b2c3-0000-4000-8000-0000000000f2", name: "DURAND (grands-parents)", created_at: ilYA(10 * 24 * H) };
const LEA2 = { ...LEA, id: "c0a1b2c3-0000-4000-8000-0000000000f1", family_id: FAM2.id, created_at: ilYA(9 * 24 * H) };
const HUGO2 = { ...HUGO, id: "c0a1b2c3-0000-4000-8000-0000000000f2", family_id: FAM2.id, created_at: ilYA(8 * 24 * H) };
const PARENT2 = { user_id: "8d1f5b8e-1d7b-4c3e-9a51-6f0c2b7e4a12", role: "parent", display_name: null,
  email: "parent2@exemple.fr", joined_at: ilYA(12 * 24 * H), is_self: false, mfa_enabled: false };

const sos = (id, enfant, statut, age) => ({
  id, family_id: enfant.family_id, child_id: enfant.id, device_id: TABLES.devices[0].id, status: statut, message: null,
  started_at: ilYA(age), acked_by: statut === "acked" ? USER.id : null, acked_at: statut === "acked" ? ilYA(age - MIN) : null,
  ended_at: null, seen_at: ilYA(age - MIN), children: { display_name: enfant.display_name },
});

function session() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jeton = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aud: "authenticated", exp, email: USER.email, aal: "aal1", amr: [{ method: "password", timestamp: exp - 60 }] })}.c2lnbmF0dXJl`;
  return { access_token: jeton, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "refresh-factice", user: USER };
}

/** Filtres PostgREST utilisés par la console (les autres sont sans effet ici). */
function filtrer(lignes, params) {
  let r = lignes;
  for (const [col, v] of params) {
    if (["select", "order", "limit", "offset", "columns", "on_conflict"].includes(col)) continue;
    if (v.startsWith("eq.")) r = r.filter((l) => l[col] === undefined || String(l[col]) === v.slice(3));
    else if (v.startsWith("in.(")) {
      const valeurs = v.slice(4, -1).split(",").map((s) => s.replaceAll('"', ""));
      r = r.filter((l) => l[col] === undefined || valeurs.includes(String(l[col])));
    } else if (v === "is.null") r = r.filter((l) => l[col] === undefined || l[col] === null);
    else if (v === "not.is.null") r = r.filter((l) => l[col] !== undefined && l[col] !== null);
  }
  return r;
}

/** Base simulée d'un cas : tables, fonctions, pannes, et tout ce que la console lui a demandé. */
const nouvelleBase = ({ tables = {}, rpc = {} } = {}) => ({
  tables: { ...TABLES, children: [LEA, HUGO], sos_events: [], ...tables },
  rpc: { ...RPC, ...rpc },
  coupe: false,
  /** Attente avant de répondre, en ms, selon la table et ses filtres. */
  attente: () => 0,
  /** Tables dont la lecture échoue. */
  enPanne: new Set(),
  appels: [],
});

async function simulerSupabase(context, base) {
  await context.route((url) => url.origin !== origine, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== SUPABASE_URL || base.coupe) return route.abort().catch(() => {});
    const json = (corps, status = 200, entetes = {}) => route.fulfill({
      status, contentType: "application/json", body: JSON.stringify(corps),
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*",
        "access-control-expose-headers": "Content-Range", ...entetes },
    }).catch(() => {});   // la page a pu partir entre-temps
    if (req.method() === "OPTIONS") return json({});
    const chemin = url.pathname;
    let corps = null;
    try { corps = JSON.parse(req.postData() || "null"); } catch { /* sans corps */ }
    if (chemin.startsWith("/auth/v1/user")) return json(USER);
    // Connexion refusée proprement (identifiants fictifs).
    if (chemin.startsWith("/auth/v1/token")) return json({ error: "invalid_grant", error_description: "Invalid login credentials" }, 400);
    if (chemin.startsWith("/rest/v1/rpc/")) {
      const nom = chemin.split("/").pop();
      base.appels.push({ quoi: `rpc ${nom}`, corps, texte: `${nom} ${JSON.stringify(corps)}` });
      const r = await base.rpc[nom]?.(corps ?? {}, base) ?? null;
      return r?.erreur ? json({ code: "P0001", message: r.erreur }, 400) : json(r);
    }
    if (!chemin.startsWith("/rest/v1/")) return json({});
    const table = chemin.slice("/rest/v1/".length);
    base.appels.push({ quoi: `${req.method()} ${table}`, corps, texte: `${table}?${decodeURIComponent(url.search)} ${JSON.stringify(corps)}` });
    if (req.method() === "POST") {
      const lignes = [corps ?? []].flat().map((l, i) => ({ id: `nouveau-${base.appels.length}-${i}`, created_at: new Date().toISOString(), read_at: null, ...l }));
      base.tables[table] = [...(base.tables[table] ?? []), ...lignes];
      return json([], 201);
    }
    if (req.method() !== "GET" && req.method() !== "HEAD") return json([]);
    const lignes = filtrer(base.tables[table] ?? [], url.searchParams);
    await pause(base.attente(table, url.searchParams));
    if (base.enPanne.has(table)) return json({ code: "XX000", message: "panne simulée" }, 500);
    const portee = { "content-range": `${lignes.length ? `0-${lignes.length - 1}` : "*"}/${lignes.length}` };
    if (req.method() === "HEAD") return route.fulfill({ status: 200, headers: { ...portee, "access-control-allow-origin": "*", "access-control-expose-headers": "Content-Range" }, body: "" }).catch(() => {});
    if ((req.headers().accept ?? "").includes("vnd.pgrst.object")) {
      return lignes[0] ? json(lignes[0]) : json({ code: "PGRST116", message: "0 rows" }, 406);
    }
    return json(lignes, 200, portee);
  });
  await context.routeWebSocket(/\/realtime\/v1\//, () => {});
}

/* ------------------------------ Outils des cas ----------------------------- */

const executablePath = process.env.PW_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
// Aucune adresse n'existe à part le petit serveur local : rien ne peut sortir.
const navigateur = await chromium.launch({ executablePath,
  args: ["--lang=fr-FR", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] });

const CAS = [];
/** Déclare un cas : `jouer(c)` reçoit de quoi ouvrir la console et noter ses contrôles. */
const cas = (nom, titre, jouer) => { CAS.push({ nom, titre, jouer }); };

const LIGNE = ".update-notice";
const MAINTENANT = { name: "Mettre à jour maintenant" };

/** Le parent revient sur l'onglet : la console vérifie la version publiée. */
const reveiller = (page) => page.evaluate(() => { window.dispatchEvent(new Event("focus")); }).catch(() => {});

/** 1 ou 2 : console affichée ; 0 : page d'erreur du navigateur, ou page qui change. */
async function versionAffichee(page) {
  const src = await page.evaluate(() => document.querySelector("script[type=module][src]")?.getAttribute("src") ?? "").catch(() => "");
  return src.endsWith(entree[1]) ? 1 : src.endsWith(entree[2]) ? 2 : 0;
}

class Console {
  constructor(journal, page, context, dossier, base) {
    Object.assign(this, { journal, page, context, dossier, base, erreurs: [], enRoute: new Set(), dernierEchange: Date.now() });
    page.on("request", (req) => { this.enRoute.add(req); this.dernierEchange = Date.now(); });
    for (const fin of ["requestfinished", "requestfailed"]) page.on(fin, (req) => { this.enRoute.delete(req); this.dernierEchange = Date.now(); });
  }

  /**
   * Attend que la page n'ait plus aucune lecture en route depuis une demi-seconde.
   * waitForLoadState("networkidle") ne le fait pas ici : il rend la main aussitôt quand la page a
   * DÉJÀ été calme une fois depuis son ouverture, même si un clic vient de relancer des lectures.
   */
  async lecturesTerminees() {
    const limite = Date.now() + 15 * SEC;
    while (Date.now() < limite) {
      await this.page.evaluate(() => 0);   // ce que le navigateur a déjà signalé est arrivé jusqu'ici
      if (!this.enRoute.size && Date.now() - this.dernierEchange >= 500) return;
      await pause(50);
    }
    throw new Error(`${this.enRoute.size} lecture(s) toujours en route après 15 s`);
  }

  /** Note un contrôle : ✓ ou ✗. Rend le résultat, sans arrêter le cas. */
  verifie(condition, message) {
    this.journal.push({ ok: !!condition, message });
    return !!condition;
  }

  publier() { this.dossier.version = 2; }

  /** Marque la page affichée : la marque disparaît si la console se recharge. */
  async marquer() { await this.page.evaluate(() => { window.__marque = true; }); }
  async encoreLa() { return this.page.evaluate(() => window.__marque === true).catch(() => false); }

  /** La console passe-t-elle seule à la v313 (parent de retour sur l'onglet toutes les 400 ms) ? */
  async seMetAJour({ delai = 15 * SEC, reveil = reveiller } = {}) {
    const debut = Date.now();
    while (Date.now() - debut < delai) {
      if (await versionAffichee(this.page) === 2) {
        await this.page.waitForLoadState("domcontentloaded").catch(() => {});
        return Math.max(1, Math.round((Date.now() - debut) / SEC));
      }
      await reveil?.(this.page);
      await pause(400);
    }
    return 0;
  }

  /** Nouvelle version connue, vérifications répétées : la page doit rester en place. */
  async resteEnPlace() {
    await this.page.locator(LIGNE).waitFor({ timeout: 5 * SEC }).catch(() => {});
    for (let i = 0; i < 3 && await this.encoreLa(); i++) { await reveiller(this.page); await pause(800); }
    return this.encoreLa();
  }

  /**
   * Console affichée ET page chargée : son code n'est plus à demander au site. Sans la
   * deuxième attente, une machine lente demandait ce code APRÈS la publication : la console
   * se mettait alors à jour pour l'obtenir, même pendant un SOS (updateForMissingCode).
   */
  async attendreConsole() {
    await this.page.locator("main h1").waitFor();
    await this.page.waitForFunction(() => document.querySelector("main .skeleton") === null);
    await this.page.waitForLoadState("networkidle").catch(() => {});
  }
  ligne() { return this.page.locator(LIGNE); }
  boutonMaintenant() { return this.ligne().getByRole("button", MAINTENANT); }
  champMessage() { return this.page.getByRole("textbox", { name: "Écrire un message…" }); }
  appelsDepuisOuverture() { return this.base.appels.slice(this.base.appels.findLastIndex((a) => a.quoi === "— page —") + 1); }
  /** Lectures et inscriptions au journal qui citent cet enfant, depuis la dernière ouverture de la page. */
  appelsPour(enfant) { return this.appelsDepuisOuverture().filter((a) => a.texte.includes(enfant.id)).map((a) => a.quoi); }
  async capture(nom) { await this.page.screenshot({ path: join(captures, `${nom}.png`) }); }
}

/** Ouvre la console v312 dans son dossier et son contexte à elle. */
async function ouvrir(c, { vue = "overview", connecte = true, donnees, preparer, ecran = { width: 1280, height: 900 }, script, simuler = true } = {}) {
  const dossier = nouveauDossier();
  dossiers.set(c.nom, dossier);
  const base = nouvelleBase(donnees);
  preparer?.(base, dossier);
  dossier.surPage = () => { base.appels.push({ quoi: "— page —", texte: "" }); };
  const context = await navigateur.newContext({ locale: "fr-FR", timezoneId: "Europe/Paris", reducedMotion: "reduce", viewport: ecran });
  c.contextes.push(context);
  if (simuler) await simulerSupabase(context, base);
  if (script) await context.addInitScript(script);
  if (connecte) {
    // Posés une seule fois : la console garde ensuite sa page d'un rechargement à l'autre.
    await context.addInitScript(([cle, jeton, v]) => {
      if (localStorage.getItem(cle) === null) localStorage.setItem(cle, jeton);
      if (localStorage.getItem("cp.view") === null) localStorage.setItem("cp.view", v);
    }, [CLE_SESSION, JSON.stringify(session()), vue]);
  }
  const page = await context.newPage();
  page.setDefaultTimeout(15 * SEC);
  const p = new Console(c.journal, page, context, dossier, base);
  page.on("pageerror", (e) => p.erreurs.push(e.message));
  await page.goto(`${origine}/${c.nom}/`);
  await (connecte ? p.attendreConsole() : page.locator("#login-email").waitFor());
  await p.marquer();
  return p;
}

/** Retient tout texte passé à l'écran, même un instant (faux message pendant un chargement). */
const RETENIR_TEXTES = () => {
  window.__textes = [];
  const noter = () => { const t = document.body?.innerText ?? ""; if (t && t !== window.__textes.at(-1)) window.__textes.push(t); };
  new MutationObserver(noter).observe(document, { childList: true, subtree: true, characterData: true });
};
const aVu = (page, motif) => page.evaluate((m) => window.__textes.some((t) => new RegExp(m).test(t)), motif);

/** Page cachée ou visible au choix (« essai.cachee » survit au rechargement). */
const VISIBILITE = () => {
  let cachee = sessionStorage.getItem("essai.cachee") === "1";
  Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get: () => (cachee ? "hidden" : "visible") });
  Object.defineProperty(Document.prototype, "hidden", { configurable: true, get: () => cachee });
  window.__cacher = (v) => {
    cachee = v;
    sessionStorage.setItem("essai.cachee", v ? "1" : "0");
    document.dispatchEvent(new Event("visibilitychange"));
  };
};

/**
 * La ligne d'information tient dans l'écran, sans texte coupé, ne couvre pas les
 * boutons de l'alerte SOS et ne cache aucun champ ni bouton en bas de page : 320 px de
 * large, texte à 200 % (fenêtre divisée par deux), et lecture de droite à gauche.
 */
async function controlerAffichage(p, quoi, { captureNom } = {}) {
  const avant = p.page.viewportSize();
  const defauts = [];
  for (const [largeur, hauteur] of [[320, 640], [195, 422], [640, 400]]) {
    await p.page.setViewportSize({ width: largeur, height: hauteur });
    for (const sens of ["rtl", "ltr"]) {
      const r = await p.page.evaluate((dir) => {
        document.documentElement.dir = dir;
        window.scrollTo(0, 0);
        const n = document.querySelector(".update-notice");
        if (!n) return ["ligne absente"];
        const pb = [];
        const b = n.getBoundingClientRect();
        // Écran minuscule pendant un SOS : l'alerte a besoin de toute la place, la ligne attend en fin de page.
        const enFinDePage = getComputedStyle(n.parentElement).position === "static";
        if (enFinDePage && !(document.querySelector(".sos-alarm") && innerWidth <= 340)) pb.push("ligne laissée en fin de page sans raison");
        if (enFinDePage) {
          window.scrollTo(0, document.documentElement.scrollHeight);
          const vue = n.getBoundingClientRect();
          if (vue.left < -0.5 || vue.right > innerWidth + 0.5 || vue.top < -0.5 || vue.bottom > innerHeight + 0.5) pb.push("illisible même en fin de page");
          window.scrollTo(0, 0);
        } else if (b.left < -0.5 || b.right > innerWidth + 0.5 || b.top < -0.5 || b.bottom > innerHeight + 0.5) pb.push("sort de l'écran");
        for (const e of n.querySelectorAll("span, button, p")) {
          const r = e.getBoundingClientRect();
          if (r.width > 0 && (r.left < b.left - 0.5 || r.right > b.right + 0.5 || e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0)) pb.push(`texte coupé (${e.textContent})`);
        }
        for (const bouton of document.querySelectorAll(".sos-alarm button, .sos-alarm a")) {
          const s = bouton.getBoundingClientRect();
          if (s.bottom <= innerHeight && s.right > b.left && s.left < b.right && s.bottom > b.top && s.top < b.bottom) pb.push(`couvre « ${bouton.textContent} » de l'alerte SOS`);
        }
        // Tout en bas de la page : ce qui est encore dessous ne pourrait jamais être touché.
        window.scrollTo(0, document.documentElement.scrollHeight);
        const fin = n.getBoundingClientRect();
        for (const e of document.querySelectorAll("#main button, #main input, #main select, #main textarea, #main a")) {
          const s = e.getBoundingClientRect();
          // Dans une zone qui défile seule (fil des messages), seule compte la partie affichée.
          let bas = s.bottom;
          for (let z = e.parentElement; z; z = z.parentElement) {
            if (getComputedStyle(z).overflowY !== "visible") bas = Math.min(bas, z.getBoundingClientRect().bottom);
          }
          if (s.width > 0 && bas > s.top && s.right > fin.left && s.left < fin.right && bas > fin.top + 0.5 && s.top < fin.bottom) {
            pb.push(`cache pour de bon « ${e.getAttribute("aria-label") || e.textContent || e.placeholder || e.id} »`);
          }
        }
        window.scrollTo(0, 0);
        return pb;
      }, sens);
      defauts.push(...r.map((d) => `${largeur}×${hauteur} ${sens} : ${d}`));
      if (captureNom && sens === "ltr") {
        await p.capture(`${captureNom}-${largeur}x${hauteur}`);
        await p.page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await p.capture(`${captureNom}-${largeur}x${hauteur}-bas-de-page`);
      }
    }
  }
  await p.page.setViewportSize(avant);
  p.verifie(defauts.length === 0, `${quoi} : lisible à 320 px, à 200 % et de droite à gauche${defauts.length ? ` — ${defauts.join(" ; ")}` : ""}`);
}

/* ------------------------------ Les cas ------------------------------------ */

cas("temps-reel", "Page laissée ouverte, personne devant : la console se met à jour seule", async (c) => {
  const p = await ouvrir(c, { connecte: false });
  await pause(10 * SEC);   // ouverte depuis un moment
  p.publier();
  const s = await p.seMetAJour({ delai: 70 * SEC, reveil: null });
  p.verifie(s > 0, `rechargée toute seule en moins de 70 s, sans aucun geste${s ? ` (${s} s)` : ""}`);
  p.verifie(/[?&]v=e2e-2/.test(p.page.url()), "adresse ?v=<version> : le cache de GitHub Pages est contourné");
  await p.ligne().waitFor();
  p.verifie((await p.ligne().innerText()).trim().startsWith("Application mise à jour : version 313"), "petit message : « Application mise à jour : version 313 »");
  p.verifie(p.erreurs.length === 0, `aucune erreur JavaScript (${p.erreurs.join(" | ")})`);
});

cas("connexion", "Formulaire de connexion rempli : la saisie n'est jamais perdue ni gardée en clair", async (c) => {
  const p = await ouvrir(c, { connecte: false });
  const email = p.page.locator("#login-email");
  const mdp = p.page.locator("#login-password");
  await email.fill("parent@exemple.fr");
  await mdp.fill("Mot-de-passe-fictif-2026");
  await p.page.getByRole("button", { name: "Afficher le mot de passe" }).click();
  await mdp.press("End");
  await mdp.pressSequentially("x");
  const brouillons = await p.page.evaluate(() => JSON.stringify({ ...sessionStorage }));
  p.verifie(brouillons.includes("parent@exemple.fr"), "le brouillon de la saisie est gardé");
  p.verifie(!brouillons.includes("Mot-de-passe-fictif"), "un mot de passe n'est jamais gardé, même affiché en clair");
  p.publier();
  p.verifie(await p.resteEnPlace(), "aucun rechargement pendant la saisie");
  p.verifie(await email.inputValue().catch(() => "") === "parent@exemple.fr", "saisie intacte");
  await mdp.press("Enter");
  await p.page.locator(".msg.error, [role=alert]").first().waitFor();
  p.verifie(await p.resteEnPlace(), "envoi refusé par le serveur : toujours aucun rechargement");
  await email.fill("");
  await mdp.fill("");
  p.verifie(await p.seMetAJour({ delai: 5 * SEC, reveil: null }), "saisie abandonnée : la mise à jour part aussitôt, sans attendre la minute suivante");
});

cas("enfant", "Choisir un autre enfant ne bloque plus la mise à jour, et ce choix est gardé", async (c) => {
  const p = await ouvrir(c, { vue: "calls" });
  const actif = () => p.page.evaluate(() => document.querySelector('[data-testid="child-bar"] [data-child-id][aria-pressed="true"]')?.getAttribute("data-child-id") ?? "");
  await p.page.getByTestId(`child-pill-${HUGO.id}`).click();
  await p.attendreConsole();
  p.publier();
  p.verifie(await p.seMetAJour(), "Hugo choisi dans la barre d'enfants : la mise à jour part");
  if (await versionAffichee(p.page) !== 2) await p.page.reload();
  await p.page.getByTestId("child-bar").waitFor();
  await p.attendreConsole();
  p.verifie(await actif() === HUGO.id, "après le rechargement : Hugo est toujours affiché");
  p.verifie(p.appelsPour(LEA).length === 0, `rien n'est lu ni inscrit au journal pour Léa, que personne n'a ouverte (${p.appelsPour(LEA).join(", ")})`);
  p.verifie(p.appelsPour(HUGO).includes("rpc audit_view"), "la consultation du journal des appels de Hugo est bien inscrite");
  p.verifie(p.erreurs.length === 0, `aucune erreur JavaScript (${p.erreurs.join(" | ")})`);
});

cas("famille", "La seconde famille et son enfant restent affichés", async (c) => {
  const p = await ouvrir(c, { donnees: { tables: { families: [...TABLES.families, FAM2], children: [LEA, HUGO, LEA2, HUGO2] } } });
  const barre = p.page.getByTestId("child-bar");
  await p.page.locator("#family-picker").selectOption(FAM2.id);
  await p.page.getByTestId(`child-pill-${HUGO2.id}`).waitFor();
  await p.page.getByTestId(`child-pill-${HUGO2.id}`).click();
  const affiche = async () => ({
    famille: await p.page.locator("#family-picker").inputValue(),
    enfant: await p.page.evaluate(() => document.querySelector('[data-testid="child-bar"] [data-child-id][aria-pressed="true"]')?.getAttribute("data-child-id") ?? ""),
  });
  await p.page.reload();
  await barre.waitFor();
  let vu = await affiche();
  p.verifie(vu.famille === FAM2.id && vu.enfant === HUGO2.id, "rechargement par le parent : seconde famille et Hugo gardés");
  await p.marquer();
  p.publier();
  // Page rendue par le navigateur depuis sa mémoire (retour arrière, iPhone).
  p.verifie(await p.seMetAJour({ reveil: (page) => page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  }).catch(() => {}) }), "page reprise de la mémoire du navigateur (iPhone) : la version est vérifiée aussitôt");
  if (await versionAffichee(p.page) !== 2) await p.page.reload();
  await barre.waitFor();
  vu = await affiche();
  p.verifie(vu.famille === FAM2.id && vu.enfant === HUGO2.id, "après la mise à jour : seconde famille et Hugo toujours affichés");
  await p.context.newPage().then(async (autre) => {
    await autre.goto(`${origine}/${c.nom}/`);
    await autre.getByTestId("child-bar").waitFor();
    p.verifie(await autre.locator("#family-picker").inputValue() === FAM, "un nouvel onglet repart de la première famille (rien n'est gardé au-delà de l'onglet)");
  });
  // Lien reçu par SMS pendant un SOS, ouvert dans ce même onglet.
  await p.page.goto(`${origine}/${c.nom}/?alert=sos&family=${FAM}&child=${HUGO.id}`);
  await barre.waitFor();
  vu = await affiche();
  p.verifie(vu.famille === FAM && vu.enfant === HUGO.id, "lien d'un SOS : la famille et l'enfant du SOS passent avant ceux qui étaient gardés");
});

cas("enfant-retire", "Enfant mémorisé devenu inaccessible : retour propre au premier enfant", async (c) => {
  const p = await ouvrir(c, { vue: "messages" });
  await p.page.getByTestId(`child-pill-${HUGO.id}`).click();
  await p.page.getByRole("heading", { name: "Conversation avec Hugo" }).waitFor();
  await p.champMessage().fill("Hugo, pense à ton sac de sport");
  // Les lectures que la page de Hugo a encore en route se terminent AVANT le rechargement : sinon,
  // sur une machine chargée, l'une d'elles arrive après lui et passe pour une lecture de la nouvelle page.
  await p.lecturesTerminees();
  p.base.tables.children = [LEA];
  await p.page.reload();
  await p.page.getByRole("heading", { name: "Conversation avec Léa" }).waitFor();
  await pause(2 * SEC);   // les brouillons sont remis dans les premières secondes
  p.verifie(await p.champMessage().inputValue() === "", "le message écrit pour Hugo ne revient pas dans le champ de Léa");
  p.verifie(p.appelsPour(HUGO).length === 0, `rien n'est lu pour Hugo après le rechargement (${p.appelsPour(HUGO).join(", ")})`);
  p.verifie(await p.page.locator(".msg.error").count() === 0 && p.erreurs.length === 0, `aucune erreur affichée (${p.erreurs.join(" | ")})`);
});

cas("brouillon", "Texte non envoyé : la mise à jour attend, prévient, et le texte revient", async (c) => {
  const p = await ouvrir(c, { vue: "messages" });
  const texte = "Coucou Léa, on rentre à 18 h";
  await p.champMessage().fill(texte);
  p.publier();
  p.verifie(await p.resteEnPlace(), "aucun rechargement tant que le message n'est pas envoyé");
  const ligne = await p.ligne().innerText().catch(() => "");
  p.verifie(/votre saisie/.test(ligne) && /perdre/.test(ligne), `la ligne dit d'attendre la saisie, et que le texte peut être perdu (« ${ligne} »)`);
  p.verifie(await p.boutonMaintenant().isVisible(), "le bouton « Mettre à jour maintenant » est proposé");
  await controlerAffichage(p, "ligne d'attente avec son bouton", { captureNom: "attente-saisie" });
  // Publication annulée (retour à la version en cours) : plus rien n'attend.
  p.dossier.version = 1;
  await reveiller(p.page);
  p.verifie(await p.ligne().waitFor({ state: "detached", timeout: 5 * SEC }).then(() => true, () => false), "publication annulée : la ligne d'attente disparaît");
  p.publier();
  await reveiller(p.page);
  await p.boutonMaintenant().click();
  p.verifie(await p.seMetAJour({ reveil: null }), "« Mettre à jour maintenant » : la console se met à jour");
  await p.champMessage().waitFor();
  await pause(1_500);
  p.verifie(await p.champMessage().inputValue() === texte, "même enfant, même page : le texte non envoyé est remis dans son champ");
  p.verifie(await p.resteEnPlace() === false && await versionAffichee(p.page) === 2, "à jour : la console ne se recharge plus");
});

cas("champ-occupe", "Le parent est déjà dans le champ : un ancien texte ne s'écrit pas sous ses doigts", async (c) => {
  const p = await ouvrir(c, { vue: "messages" });
  const texte = "Coucou Léa, on rentre à 18 h";
  await p.champMessage().fill(texte);
  // Au rechargement, le curseur est dans le champ dès que celui-ci apparaît.
  await p.page.addInitScript((nom) => {
    window.__occupe = true;
    new MutationObserver(() => { if (window.__occupe) document.querySelector(`input[aria-label="${nom}"], textarea[aria-label="${nom}"]`)?.focus(); })
      .observe(document, { childList: true, subtree: true });
  }, await p.champMessage().getAttribute("aria-label"));
  await p.page.reload();
  await p.champMessage().waitFor();
  await pause(1 * SEC);
  p.verifie(await p.champMessage().inputValue() === "", "curseur dans le champ : rien ne s'y écrit tout seul");
  await p.page.evaluate(() => { window.__occupe = false; document.activeElement.blur(); });
  await pause(1 * SEC);
  p.verifie(await p.champMessage().inputValue() === texte, "champ quitté sans rien écrire : le texte non envoyé revient");
});

cas("coupure", "Site injoignable : jamais de page d'erreur à la place de la console", async (c) => {
  const p = await ouvrir(c);
  p.publier();
  p.dossier.pagesCoupees = true;   // version.json répond encore, la page non
  for (let i = 0; i < 4 && await p.encoreLa(); i++) { await reveiller(p.page); await pause(1_200); }
  p.verifie(await p.encoreLa(), "la nouvelle version est annoncée mais ne répond pas : aucun rechargement");
  p.verifie(p.dossier.pages.length === 1, `la console n'a pas quitté sa page (${p.dossier.pages.length - 1} départ(s))`);
  p.dossier.pagesCoupees = false;
  p.verifie(await p.seMetAJour(), "le site répond de nouveau : la mise à jour part (l'attente n'a compté pour aucun essai)");
});

cas("coupure-depart", "Coupure juste après la vérification : la nouvelle console s'ouvre quand même", async (c) => {
  // Sans Supabase simulé : l'interception du réseau désactive le cache du navigateur, essayé ici.
  const p = await ouvrir(c, { connecte: false, simuler: false });
  p.dossier.coupeAuDepart = true;
  p.publier();
  p.verifie(await p.seMetAJour(), "la page et ses fichiers, reçus pendant la vérification, suffisent à passer à la v313");
  p.verifie(await p.page.locator("#login-email").waitFor({ timeout: 5 * SEC }).then(() => true, () => false), "la nouvelle console est affichée");
  p.verifie(p.dossier.pages.length === 1, "aucune page n'a été redemandée au site");
});

cas("coupure-sos", "Réseau coupé pendant un SOS pris en charge : l'alerte reste à l'écran", async (c) => {
  const p = await ouvrir(c, { vue: "messages", donnees: { tables: { sos_events: [sos("sos-ancien", LEA, "acked", 3 * H)] } } });
  await p.page.locator(".sos-alarm").waitFor();
  await p.champMessage().fill("Léa, on arrive");
  p.publier();
  p.verifie(await p.resteEnPlace(), "saisie en cours : la mise à jour attend");
  p.verifie(await p.boutonMaintenant().count() === 0, "aucun bouton « Mettre à jour maintenant » tant qu'un SOS est affiché");
  p.dossier.coupe = true;
  p.base.coupe = true;
  await p.champMessage().fill("");
  for (let i = 0; i < 4 && await p.encoreLa(); i++) { await reveiller(p.page); await pause(1_200); }
  p.verifie(await p.encoreLa() && await p.page.locator(".sos-alarm").isVisible(), "Wi-Fi sans Internet : aucun rechargement, l'alerte SOS est toujours là");
  p.dossier.coupe = false;
  p.base.coupe = false;
  p.verifie(await p.seMetAJour({ reveil: (page) => page.evaluate(() => { window.dispatchEvent(new Event("online")); }).catch(() => {}) }),
    "réseau revenu : la mise à jour part");
  p.verifie(await p.page.locator(".sos-alarm").waitFor().then(() => true, () => false), "l'alerte SOS est affichée de nouveau après la mise à jour");
});

cas("muette", "version.json ne répond pas : la veille continue", async (c) => {
  const p = await ouvrir(c);
  p.dossier.muette = true;
  p.publier();
  await reveiller(p.page);
  await pause(11 * SEC);
  p.verifie(await p.encoreLa(), "aucun rechargement sur un doute");
  p.dossier.muette = false;
  p.verifie(await p.seMetAJour(), "le site répond de nouveau : la mise à jour part");
});

cas("sos-actif", "SOS sans réponse, même ancien : jamais de rechargement (la sonnerie serait coupée)", async (c) => {
  const p = await ouvrir(c, { donnees: { tables: { sos_events: [sos("sos-actif", LEA, "active", 3 * H)] } } });
  await p.page.locator(".sos-alarm").waitFor();
  p.publier();
  p.verifie(await p.resteEnPlace(), "SOS sans réponse déclenché il y a 3 heures : aucun rechargement");
  p.verifie(/après le SOS/.test(await p.ligne().innerText().catch(() => "")), "la ligne dit que la mise à jour attend la fin du SOS");
  p.verifie(await p.boutonMaintenant().count() === 0, "aucun bouton « Mettre à jour maintenant » pendant un SOS");
  await controlerAffichage(p, "ligne d'attente pendant un SOS", { captureNom: "attente-sos" });
});

cas("sos-1h", "SOS pris en charge depuis moins de 2 heures : la mise à jour attend", async (c) => {
  const p = await ouvrir(c, { donnees: { tables: { sos_events: [sos("sos-recent", LEA, "acked", H)] } } });
  await p.page.locator(".sos-alarm").waitFor();
  p.publier();
  p.verifie(await p.resteEnPlace(), "SOS pris en charge, déclenché il y a 1 heure : aucun rechargement");
  p.verifie(await p.boutonMaintenant().count() === 0, "aucun bouton « Mettre à jour maintenant »");
});

cas("sos-3h", "SOS pris en charge depuis longtemps : il ne bloque plus la mise à jour", async (c) => {
  const p = await ouvrir(c, { donnees: { tables: { sos_events: [sos("sos-ancien", LEA, "acked", 3 * H)] } } });
  await p.page.locator(".sos-alarm").waitFor();
  p.publier();
  p.verifie(await p.seMetAJour(), "SOS pris en charge, déclenché il y a 3 heures : la mise à jour part");
  p.verifie(await p.page.locator(".sos-alarm").waitFor().then(() => true, () => false), "l'alerte SOS est affichée de nouveau après la mise à jour");
});

cas("sos-seuil", "SOS pris en charge qui passe les 2 heures, console ouverte : la mise à jour part seule", async (c) => {
  const p = await ouvrir(c, { donnees: { tables: { sos_events: [sos("sos-seuil", LEA, "acked", 2 * H - 14 * SEC)] } } });
  await p.page.locator(".sos-alarm").waitFor();
  p.publier();
  p.verifie(await p.resteEnPlace(), "avant les 2 heures : aucun rechargement");
  p.verifie(await p.seMetAJour({ delai: 50 * SEC, reveil: null }), "les 2 heures passées : la mise à jour part sans aucun geste");
});

cas("deux-sos", "Deux SOS qui se suivent : aucun rechargement entre les deux, et la mise à jour part à la fin", async (c) => {
  const lea = sos("sos-a", LEA, "active", 5 * MIN), hugo = sos("sos-b", HUGO, "active", 4 * MIN);
  const p = await ouvrir(c, { donnees: { tables: { sos_events: [lea] } } });
  const lignes = p.page.locator(".sos-alarm-row");
  await lignes.first().waitFor();
  p.publier();
  p.verifie(await p.resteEnPlace(), "SOS de Léa : aucun rechargement");
  /** La console relit les SOS ouverts (comme au retour sur l'onglet). */
  const ouverts = async (liste) => {
    p.base.tables.sos_events = liste;
    await p.page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); }).catch(() => {});
    await p.page.waitForFunction((n) => document.querySelectorAll(".sos-alarm-row").length === n, liste.length).catch(() => {});
  };
  await ouverts([lea, hugo]);
  await ouverts([hugo]);
  await pause(2 * SEC);
  p.verifie(await p.encoreLa() && await lignes.count() === 1, "SOS de Hugo, puis celui de Léa clos : toujours aucun rechargement");
  await ouverts([]);
  p.verifie(await p.seMetAJour({ reveil: null }), "le dernier SOS est clos : la mise à jour part aussitôt");
});

cas("message", "Un message déjà envoyé ne revient pas dans son champ", async (c) => {
  const p = await ouvrir(c, { vue: "messages" });
  const texte = "Coucou Léa, le goûter est prêt";
  await p.champMessage().fill(texte);
  await p.page.getByRole("button", { name: "Envoyer" }).click();
  await p.page.locator(".bubble", { hasText: texte }).waitFor();
  p.publier();
  p.verifie(await p.seMetAJour(), "message envoyé : la mise à jour part");
  await p.champMessage().waitFor();
  await pause(2 * SEC);
  p.verifie(await p.champMessage().inputValue() === "", "après la mise à jour, le champ est vide (aucun risque de l'envoyer deux fois)");
  p.verifie(p.base.appels.filter((a) => a.quoi === "POST messages").length === 1, "le message n'est parti qu'une fois");
});

cas("reglages", "Réglages : numéro, nom, code et adresse déjà envoyés ne reviennent pas", async (c) => {
  const numeros = [];
  const p = await ouvrir(c, { vue: "settings", donnees: { rpc: {
    sos_relay_overview: () => ({ sms_ready: true, whatsapp_ready: false, free_available: true, function_configured: true, probed_at: ilYA(0),
      terms_ok: true, callmebot_available: false, callmebot_terms_ok: false, episode_cap: 10, daily_cap: 30, sms_cost_cents: 8, whatsapp_cost_cents: 6,
      month_sms: 0, month_sms_free: 0, month_whatsapp: 0, phones: numeros }),
    parent_phone_add: (a) => {
      const id = `tel-${numeros.length + 1}`;
      numeros.push({ id, phone: a.p_phone, label: a.p_label, carrier: a.p_carrier, verified: false, sms_enabled: true, whatsapp_enabled: false,
        show_to_child: true, code_pending: true, free: null, free_ready: false, sms_ready: false, sms_route: null, callmebot: null, whatsapp_ready: false,
        whatsapp_route: null, channels: {} });
      return { id, code_sent: true, channel: "sms" };
    },
    parent_phone_verify: (a) => {
      numeros.find((n) => n.id === a.p_id).verified = true;
      return { verified: true };
    },
  } } });
  const numero = p.page.getByTestId("relay-new-phone");
  const nom = p.page.getByTestId("relay-new-label");
  const code = p.page.getByTestId("relay-code");
  const adresse = p.page.locator("#acc-email");
  const ajouter = async (tel, qui) => {
    await numero.fill(tel);
    await nom.fill(qui);
    await p.page.getByTestId("relay-add").click();
    await code.waitFor();
  };
  await ouvrirReglages(p.page, "sos");
  await ajouter("06 39 98 00 01", "Papa");
  await code.fill("135790");
  const garde = await p.page.evaluate(() => JSON.stringify({ ...sessionStorage }));
  p.verifie(!garde.includes("135790"), "un code reçu par SMS n'est jamais gardé en brouillon, même un instant");
  await p.page.getByTestId("relay-verify").click();
  await code.waitFor({ state: "detached" });
  await ouvrirReglages(p.page, "compte");
  await adresse.fill("nouvelle-adresse@exemple.fr");
  await adresse.press("Enter");
  await p.page.getByRole("status").filter({ hasText: "nouvelle-adresse@exemple.fr" }).waitFor();
  p.publier();
  p.verifie(await p.seMetAJour(), "numéro et adresse envoyés : la mise à jour part");
  await ouvrirReglages(p.page, "compte");
  await pause(2 * SEC);
  const restes = [await adresse.inputValue()];
  await ouvrirReglages(p.page, "sos");
  await pause(2 * SEC);
  restes.push(await numero.inputValue(), await nom.inputValue());
  p.verifie(restes.every((v) => v === ""), `après la mise à jour, les trois champs sont vides (${JSON.stringify(restes)})`);
  // Second numéro (défaut vu par le téléphone virtuel, S24.7) : l'ancien code prenait la place du nouveau.
  await ajouter("06 39 98 00 02", "Mamie");
  await pause(1 * SEC);
  p.verifie(await code.inputValue() === "", "second numéro : le code déjà utilisé ne revient pas dans le champ");
  await code.fill("246802");
  await pause(1 * SEC);
  p.verifie(await code.inputValue() === "246802", "le nouveau code reste celui que le parent a tapé");
});

cas("invitation", "Code d'invitation affiché une seule fois : la mise à jour attend « C'est envoyé »", async (c) => {
  const p = await ouvrir(c, { vue: "family", donnees: { rpc: {
    family_invite_create: async (a) => {
      await pause(1_500);
      return { invitation_id: "inv-1", code: "AB12CDE34F", code_display: "AB12C-DE34F", expires_at: new Date(Date.now() + 24 * H).toISOString(), role: a.p_role, email: a.p_email };
    },
  } } });
  await p.page.getByTestId("open-invite").click();
  await p.page.locator("#invite-email").fill("tiers@exemple.fr");
  p.publier();
  await p.page.getByRole("button", { name: "Créer l’invitation" }).click();
  await reveiller(p.page);
  const billet = p.page.getByTestId("invite-ticket");
  await billet.waitFor();
  p.verifie(await p.resteEnPlace(), "code en cours de création, puis affiché : aucun rechargement");
  p.verifie((await billet.innerText().catch(() => "")).includes("AB12C-DE34F"), "le code est toujours à l'écran");
  p.verifie(/étape en cours/.test(await p.ligne().innerText().catch(() => "")), "la ligne dit que la mise à jour attend la fin de l'étape en cours");
  p.verifie(await p.boutonMaintenant().count() === 0, "aucun bouton « Mettre à jour maintenant » : le code serait perdu");
  await p.capture("invitation-code");
  await billet.getByRole("button", { name: "C’est envoyé" }).click();
  p.verifie(await p.seMetAJour({ reveil: null }), "« C'est envoyé » : la mise à jour part");
  await p.page.getByTestId("open-invite").click();
  await p.page.locator("#invite-email").waitFor();
  await pause(2 * SEC);
  p.verifie(await p.page.locator("#invite-email").inputValue() === "", "l'adresse déjà invitée ne revient pas dans son champ");
});

cas("invitation-email", "E-mail d'invitation parti tout seul (0110) : la mise à jour attend « Fermer »", async (c) => {
  const p = await ouvrir(c, { vue: "family", donnees: { rpc: {
    family_invite_create: async (a) => ({ invitation_id: "inv-1", code: "AB12CDE34F", code_display: "AB12C-DE34F",
      expires_at: new Date(Date.now() + 24 * H).toISOString(), role: a.p_role, email: a.p_email, mail: { status: "queued" } }),
    family_invite_mail_status: async () => ({ status: "sent" }),
  } } });
  await p.page.getByTestId("open-invite").click();
  await p.page.locator("#invite-email").fill("tiers@exemple.fr");
  p.publier();
  await p.page.getByRole("button", { name: "Créer l’invitation" }).click();
  await reveiller(p.page);
  const billet = p.page.getByTestId("invite-ticket");
  await billet.getByText("Envoi de l’e-mail à tiers@exemple.fr…").waitFor();
  p.verifie(await p.resteEnPlace(), "envoi de l'e-mail en cours : aucun rechargement");
  await billet.getByText("E-mail envoyé à tiers@exemple.fr.").waitFor();
  p.verifie(await p.resteEnPlace(), "e-mail envoyé, code encore affiché : aucun rechargement");
  p.verifie((await billet.innerText().catch(() => "")).includes("AB12C-DE34F"), "le code est toujours à l'écran");
  p.verifie(await p.boutonMaintenant().count() === 0, "aucun bouton « Mettre à jour maintenant » : le code serait perdu");
  await billet.getByRole("button", { name: "Fermer" }).click();
  p.verifie(await p.seMetAJour({ reveil: null }), "« Fermer » : la mise à jour part");
});

cas("deux-invitations", "Deux invitations de suite : le premier code n'est pas perdu", async (c) => {
  let n = 0;
  const codes = ["AB12C-DE34F", "GH56J-KL78M", "NP90Q-RS12T"];
  const p = await ouvrir(c, { vue: "family", donnees: { rpc: {
    family_invite_create: async (a) => {
      await pause(800);
      return { invitation_id: `inv-${++n}`, code: codes[n - 1].replace("-", ""), code_display: codes[n - 1],
        expires_at: new Date(Date.now() + 24 * H).toISOString(), role: a.p_role, email: a.p_email.trim().toLowerCase() };
    },
  } } });
  await p.page.getByTestId("open-invite").click();
  const billets = p.page.getByTestId("invite-ticket");
  const demander = async (adresse) => {
    await p.page.locator("#invite-email").fill(adresse);
    await p.page.getByRole("button", { name: "Créer l’invitation" }).click();
  };
  const inviter = async (adresse, code) => {
    await demander(adresse);
    await billets.filter({ hasText: code }).waitFor();
  };
  await inviter("tiers@exemple.fr", codes[0]);
  await inviter("grand-parent@exemple.fr", codes[1]);
  p.verifie(await billets.count() === 2 && await billets.filter({ hasText: codes[0] }).isVisible(), "les deux codes restent affichés");
  await demander("Tiers@exemple.fr");
  p.verifie(await billets.count() === 1 && await billets.filter({ hasText: codes[1] }).isVisible(),
    "même adresse invitée de nouveau : son ancien code disparaît dès la demande, l'autre reste");
  await billets.filter({ hasText: codes[2] }).waitFor();
  p.verifie(await billets.count() === 2 && await billets.filter({ hasText: codes[0] }).count() === 0,
    "même adresse invitée de nouveau : son ancien code, annulé par le serveur, est remplacé");
  p.publier();
  await billets.filter({ hasText: codes[1] }).getByRole("button", { name: "C’est envoyé" }).click();
  p.verifie(await p.page.locator("#invite-title").evaluate((e) => document.activeElement === e), "« C'est envoyé » : le focus revient au titre de la carte");
  p.verifie(await p.resteEnPlace() && await billets.count() === 1, "un code reste à noter : aucun rechargement");
  await billets.getByRole("button", { name: "C’est envoyé" }).click();
  p.verifie(await p.seMetAJour({ reveil: null }), "tous les codes notés : la mise à jour part");
});

cas("appairage", "Code d'appairage affiché : la mise à jour attend son expiration", async (c) => {
  const codes = ["3HTN8-W5RYC", "7KQ2M-X9D4F"];
  const p = await ouvrir(c, { vue: "family", donnees: { rpc: {
    pairing_start: async () => {
      if (!codes.length) return { erreur: "too_many_active_codes" };
      await pause(1_500);
      const code = codes.shift();
      return { code: code.replace("-", ""), code_display: code, expires_at: new Date(Date.now() + 14 * SEC).toISOString(), mode: "standard" };
    },
  } } });
  const generer = p.page.getByTestId("pair-device").first();
  await generer.click();
  p.publier();
  await reveiller(p.page);
  await p.page.locator(".ticket", { hasText: "3HTN8" }).waitFor();
  // Second code : le serveur annule le premier (0031), que le parent ne doit plus pouvoir copier.
  await generer.click();
  p.verifie(await p.page.locator(".ticket").count() === 0, "second code demandé : l'ancien, annulé par le serveur, n'est plus affiché");
  const billet = p.page.locator(".ticket", { hasText: "7KQ2M" });
  await billet.waitFor();
  // Troisième demande, refusée : rien n'est annulé, le code valable revient.
  await generer.click();
  await p.page.locator(".child-card .msg.error").first().waitFor();
  p.verifie(await billet.isVisible(), "création refusée : le code encore valable revient à l'écran");
  p.verifie(await p.resteEnPlace(), "code en cours de création, puis affiché : aucun rechargement");
  p.verifie(await billet.isVisible(), "le code est toujours à l'écran");
  p.verifie(/étape en cours/.test(await p.ligne().innerText().catch(() => "")), "la ligne dit que la mise à jour attend la fin de l'étape en cours");
  p.verifie(await p.boutonMaintenant().count() === 0, "aucun bouton « Mettre à jour maintenant » : le code serait perdu");
  await controlerAffichage(p, "ligne d'attente pendant un code", { captureNom: "attente-code" });
  p.verifie(await p.seMetAJour({ delai: 25 * SEC, reveil: null }), "code expiré : la mise à jour part sans aucun geste");
});

cas("mon-nom", "Réglage enregistré : il ne bloque pas la version suivante", async (c) => {
  const moi = { user_id: USER.id, role: "owner", display_name: "Maman", email: USER.email, joined_at: ilYA(40 * 24 * H), is_self: true, mfa_enabled: false };
  const p = await ouvrir(c, { vue: "family", donnees: { rpc: {
    family_members: () => [moi],
    // Le serveur range le nom à sa façon : espaces en trop retirés.
    family_member_set_name: (a) => { moi.display_name = a.p_name.trim(); return null; },
  } } });
  await p.page.locator(".family-sub-drawer > summary").click();
  const nom = p.page.locator("#member-name");
  await nom.waitFor();
  await nom.fill("Maman Durand ");
  await p.page.locator("form", { has: nom }).getByRole("button", { name: "Enregistrer" }).click();
  await p.page.getByText("Nom enregistré.").waitFor();
  p.verifie(await p.page.locator(`#mode-${LEA.id}, option[value="reinforced"]`).count() === 0, "aucun mode à choisir");
  p.verifie(await p.page.getByText(/toujours en mode Standard/).count() === 0, "phrase d'appairage masquée avant un appui sur Relier");
  await p.page.getByTestId("device-details-toggle").first().click();
  await p.page.getByRole("button", { name: "Passer en mode Renforcé" }).first().click();
  await p.page.getByRole("button", { name: "Fermer le guide" }).click();
  p.publier();
  p.verifie(await p.seMetAJour(), "nom enregistré, puis nouvelle version publiée : la mise à jour part");
  await p.page.locator(".family-sub-drawer > summary").click();
  await nom.waitFor();
  await pause(2 * SEC);
  p.verifie(await nom.inputValue() === "Maman Durand", "le nom enregistré est affiché après la mise à jour");
});

cas("role", "Changer le rôle d'un adulte : réponse immédiate, retour en arrière et message en cas d'échec", async (c) => {
  let refuser = true;
  const autre = { ...PARENT2 };
  const p = await ouvrir(c, { vue: "family", donnees: { rpc: {
    family_members: () => [...RPC.family_members(), autre],
    family_member_set_role: async (a) => {
      await pause(1_500);
      if (refuser) return { erreur: "last_owner" };
      autre.role = a.p_role;
      return null;
    },
  } } });
  const liste = p.page.getByRole("combobox", { name: "Rôle de parent2@exemple.fr" });
  const etat = () => liste.evaluate((e) => ({ valeur: e.value, gelee: e.disabled, occupee: e.getAttribute("aria-busy") === "true", focus: document.activeElement === e }));
  const changer = async () => {
    await liste.selectOption("guardian");
    await p.page.getByRole("button", { name: "Donner le rôle « Tuteur » à parent2@exemple.fr" }).click();
  };
  await changer();
  await pause(300);
  let e = await etat();
  p.verifie(e.valeur === "guardian" && !e.gelee && e.occupee, `pendant l'enregistrement : le nouveau rôle est affiché, la liste reste utilisable (${JSON.stringify(e)})`);
  // Rôle revenu ET envoi terminé : sur une machine chargée, le premier se voit un instant avant le second.
  await p.page.waitForFunction((id) => { const l = document.getElementById(id); return l?.value === "parent" && l.getAttribute("aria-busy") !== "true"; }, `role-${PARENT2.user_id}`, { timeout: 5 * SEC }).catch(() => {});
  e = await etat();
  p.verifie(e.valeur === "parent" && !e.occupee, `refus du serveur : la liste revient au rôle réel (${JSON.stringify(e)})`);
  p.verifie(e.focus, "le focus reste sur la liste");
  const message = p.page.locator("li", { has: liste }).getByRole("alert");
  await pause(1 * SEC);   // la relecture de la liste ne doit pas effacer le message
  p.verifie(await message.isVisible(), "le motif du refus reste affiché, à côté de la liste");
  await p.capture("role-refuse");
  refuser = false;
  await changer();
  await p.page.waitForFunction((id) => document.getElementById(id)?.getAttribute("aria-busy") !== "true", `role-${PARENT2.user_id}`);
  await pause(500);
  e = await etat();
  p.verifie(e.valeur === "guardian" && !(await message.count()), `rôle enregistré : il est affiché, le message a disparu (${JSON.stringify(e)})`);
  p.publier();
  p.verifie(await p.seMetAJour(), "la liste des rôles ne bloque pas la mise à jour");
});

cas("page-cachee", "Mise à jour pendant que la page est cachée : le message attend le retour du parent", async (c) => {
  const p = await ouvrir(c, { script: VISIBILITE });
  await p.page.evaluate(() => window.__cacher(true));
  p.publier();
  p.verifie(await p.seMetAJour(), "page cachée : la mise à jour part");
  await p.attendreConsole();
  const message = p.page.locator(LIGNE, { hasText: "Application mise à jour : version 313" });
  await pause(10 * SEC);
  p.verifie(await message.count() === 1, "10 secondes plus tard, page toujours cachée : le message attend");
  await p.page.reload();
  await p.attendreConsole();
  await p.page.evaluate(() => window.__cacher(false));
  p.verifie(await message.waitFor({ timeout: 3 * SEC }).then(() => true, () => false), "un autre rechargement avant le retour du parent ne le fait pas perdre");
  await p.capture("message-v313");
  await pause(5 * SEC);
  p.verifie(await message.isVisible(), "le parent revient : le message est encore lisible 5 secondes après");
  p.verifie(await message.waitFor({ state: "detached", timeout: 6 * SEC }).then(() => true, () => false), "puis il disparaît tout seul");
  await p.page.reload();
  await p.attendreConsole();
  await pause(1 * SEC);
  p.verifie(await message.count() === 0, "déjà lu : il ne revient pas");
});

cas("enfants-lents", "Enfants pas encore lus : « Chargement… », jamais « Ajoutez un enfant »", async (c) => {
  const p = await ouvrir(c, { script: RETENIR_TEXTES, preparer: (base) => { base.attente = (table) => (table === "children" ? 2_500 : 0); } });
  await p.page.getByTestId("child-bar").waitFor();
  p.verifie(!await aVu(p.page, "Ajoutez un enfant"), "Vue d'ensemble : « Ajoutez un enfant » n'est jamais apparu");
  await p.page.getByRole("button", { name: "Famille", exact: true }).click();
  await p.page.getByRole("heading", { name: "Léa", exact: true }).waitFor();
  p.verifie(!await aVu(p.page, "Aucun enfant pour l’instant|0 enfant"), "page Famille : « Aucun enfant » n'est jamais apparu");
  p.verifie(await aVu(p.page, "Chargement…"), "le chargement est annoncé");
});

cas("enfants-echec", "Lecture des enfants en échec : le dire, et proposer de réessayer", async (c) => {
  const p = await ouvrir(c, { script: RETENIR_TEXTES, preparer: (base) => { base.enPanne.add("children"); } });
  const principal = p.page.locator("#main");
  const echec = principal.getByRole("heading", { name: "Chargement impossible" });
  p.verifie(await echec.waitFor({ timeout: 8 * SEC }).then(() => true, () => false), "« Chargement impossible » à la place de la page");
  p.verifie(!await aVu(p.page, "Ajoutez un enfant"), "« Ajoutez un enfant » n'est jamais apparu");
  await p.capture("enfants-echec");
  await p.page.getByRole("button", { name: "Famille", exact: true }).click();
  await p.page.locator("#fam-children").waitFor();
  await pause(1 * SEC);
  p.verifie(!await aVu(p.page, "Aucun enfant pour l’instant|0 enfant"), "page Famille : pas de « Aucun enfant » non plus");
  p.verifie(!await aVu(p.page, "Aucun appareil|\\(0\\)"), "page Famille (1280 px, enfants en panne) : ni « Aucun appareil » ni « (0) »");
  // Même contrôle à 390 px (mobile : onglets sans « (0) », jamais « Aucun appareil »).
  await p.page.setViewportSize({ width: 390, height: 844 });
  await pause(500);
  p.verifie(!await aVu(p.page, "Aucun appareil|\\(0\\)"), "page Famille (390 px, enfants en panne) : ni « Aucun appareil » ni « (0) »");
  await p.page.setViewportSize({ width: 1280, height: 900 });
  await p.page.getByRole("button", { name: "Accueil", exact: true }).click();
  p.base.enPanne.clear();
  await principal.getByRole("button", { name: "Réessayer" }).click();
  p.verifie(await p.page.getByTestId("child-bar").waitFor().then(() => true, () => false), "« Réessayer » : la page de Léa s'affiche");
  p.verifie(await echec.count() === 0, "le message d'échec a disparu");

  // Appareils seuls en panne (1280 px puis 390 px) : message d'erreur + Réessayer, jamais « Aucun appareil » ni « (0) ».
  for (const width of [1280, 390]) {
    const pDev = await ouvrir(c, {
      vue: "family",
      taille: { width, height: 844 },
      script: RETENIR_TEXTES,
      preparer: (base) => { base.enPanne.add("devices"); },
    });
    const retry = pDev.page.getByRole("button", { name: "Réessayer" }).first();
    pDev.verifie(await retry.waitFor({ timeout: 8 * SEC }).then(() => true, () => false),
      `appareils en panne (${width} px) : bouton « Réessayer » affiché`);
    await pause(500);
    pDev.verifie(!await aVu(pDev.page, "Aucun appareil|\\(0\\)"),
      `appareils en panne (${width} px) : ni « Aucun appareil » ni « (0) »`);
    pDev.base.enPanne.clear();
    await retry.click();
    pDev.verifie(await pDev.page.getByTestId("device-card").first().waitFor({ timeout: 8 * SEC }).then(() => true, () => false),
      `appareils en panne (${width} px) : après « Réessayer », les appareils s'affichent`);
  }
});

cas("changement-famille", "Changer de famille : jamais les enfants d'une autre famille, jamais de faux message", async (c) => {
  const FAM3 = { ...FAM2, id: "f0a1b2c3-0000-4000-8000-0000000000f3", name: "DURAND (vacances)", created_at: ilYA(5 * 24 * H) };
  const p = await ouvrir(c, {
    script: RETENIR_TEXTES,
    donnees: { tables: { families: [...TABLES.families, FAM2, FAM3], children: [LEA, HUGO, LEA2, HUGO2] } },
    // La seconde famille répond lentement.
    preparer: (base) => { base.attente = (table, params) => (table === "children" && params.get("family_id") === `eq.${FAM2.id}` ? 2_500 : 0); },
  });
  const famille = p.page.locator("#family-picker");
  await p.page.getByTestId("child-bar").waitFor();
  await famille.selectOption(FAM2.id);
  await p.page.getByTestId(`child-pill-${HUGO2.id}`).waitFor();
  p.verifie(!await aVu(p.page, "Ajoutez un enfant"), "seconde famille lente à lire : « Ajoutez un enfant » n'est jamais apparu");
  await famille.selectOption(FAM);
  await p.page.getByTestId(`child-pill-${HUGO.id}`).waitFor();
  // Aller-retour rapide : la réponse de la seconde famille arrive APRÈS le retour à la première.
  await famille.selectOption(FAM2.id);
  await famille.selectOption(FAM);
  await pause(3_500);
  p.verifie(await p.page.getByTestId(`child-pill-${LEA.id}`).count() === 1 && await p.page.getByTestId(`child-pill-${LEA2.id}`).count() === 0,
    "réponse tardive de l'autre famille : ignorée, les enfants affichés sont ceux de la famille choisie");
  await famille.selectOption(FAM3.id);
  p.verifie(await p.page.locator("#main").getByText("Ajoutez un enfant").waitFor({ timeout: 5 * SEC }).then(() => true, () => false),
    "famille réellement sans enfant : « Ajoutez un enfant » est bien affiché");
});

cas("morceau", "Page ouverte depuis l'alerte SOS après une publication : elle s'ouvre, sur le bon enfant", async (c) => {
  const p = await ouvrir(c, { donnees: {
    tables: { families: [...TABLES.families, FAM2], children: [LEA, HUGO, LEA2, HUGO2], sos_events: [sos("sos-hugo", HUGO2, "active", 5 * MIN)] } } });
  await p.page.locator(".sos-alarm").waitFor();
  p.publier();   // les morceaux de la v312 ont disparu
  await p.page.locator(".sos-alarm").getByRole("button", { name: "Voir le SOS" }).click();
  p.verifie(await p.page.waitForFunction(() => window.__marque !== true && document.querySelector("#sos-history, #main .card")).then(() => true, () => false),
    "le code de la page a disparu du site : la console se recharge pour l'ouvrir");
  await p.page.getByTestId("child-bar").waitFor();
  p.verifie(await versionAffichee(p.page) === 2 && p.dossier.pages.length === 2, `une seule fois, sur la nouvelle version (${p.dossier.pages.length - 1} rechargement(s))`);
  const actifSos = await p.page.evaluate(() => document.querySelector('[data-testid="child-bar"] [data-child-id][aria-pressed="true"]')?.getAttribute("data-child-id") ?? "");
  p.verifie(await p.page.locator("#family-picker").inputValue() === FAM2.id && actifSos === HUGO2.id,
    "c'est bien la famille et l'enfant du SOS qui sont affichés");
  p.verifie(await p.page.locator(".sos-alarm").isVisible(), "l'alerte SOS est toujours là");
});

cas("morceau-coupe", "Même chose, site injoignable : la console reste et propose « Réessayer »", async (c) => {
  const p = await ouvrir(c, { donnees: { tables: { sos_events: [sos("sos-hugo", HUGO, "active", 5 * MIN)] } } });
  await p.page.locator(".sos-alarm").waitFor();
  p.publier();
  p.dossier.coupe = true;
  await p.page.locator(".sos-alarm").getByRole("button", { name: "Voir le SOS" }).click();
  const reessayer = p.page.locator("#main").getByRole("button", { name: "Réessayer" });
  p.verifie(await reessayer.waitFor().then(() => true, () => false), "la page ne s'ouvre pas : « Réessayer » est proposé");
  await pause(2 * SEC);
  p.verifie(await p.encoreLa() && await p.page.locator(".sos-alarm").isVisible(), "aucun rechargement : l'alerte SOS est toujours là");
  await p.capture("morceau-injoignable");
  p.dossier.coupe = false;
  await reessayer.click().catch(() => {});
  await p.page.waitForFunction(() => window.__marque !== true).catch(() => {});
  const okBarre = await p.page.getByTestId("child-bar").waitFor().then(() => true, () => false);
  const actifCoupe = await p.page.evaluate(() => document.querySelector('[data-testid="child-bar"] [data-child-id][aria-pressed="true"]')?.getAttribute("data-child-id") ?? "");
  p.verifie(okBarre && await versionAffichee(p.page) === 2
    && actifCoupe === HUGO.id, "le site répond de nouveau, « Réessayer » : la page de Hugo s'ouvre");
});

cas("stockage", "Navigateur sans mémoire d'onglet : jamais de rechargement tout seul, mais un bouton", async (c) => {
  const p = await ouvrir(c, { script: () => {
    Object.defineProperty(window, "sessionStorage", { configurable: true, get: () => { throw new DOMException("refusé", "SecurityError"); } });
  } });
  p.publier();
  p.verifie(await p.resteEnPlace(), "aucun rechargement automatique");
  p.verifie(/ce navigateur ne permet pas/.test(await p.ligne().innerText().catch(() => "")), "la ligne dit pourquoi");
  p.dossier.pagesCoupees = true;
  await p.boutonMaintenant().click();
  p.verifie(await p.ligne().getByText("ne répond pas encore").waitFor({ timeout: 5 * SEC }).then(() => true, () => false) && await p.encoreLa(),
    "« Mettre à jour maintenant » sans réponse du site : la console reste, et le dit");
  await controlerAffichage(p, "ligne « ne répond pas encore »", { captureNom: "sans-reponse" });
  p.dossier.pagesCoupees = false;
  await p.boutonMaintenant().click();
  p.verifie(await p.seMetAJour({ reveil: null }), "« Mettre à jour maintenant » : la console se met à jour");
  p.verifie(p.erreurs.length === 0, `aucune erreur JavaScript (${p.erreurs.join(" | ")})`);
});

cas("deux-essais", "Vieille page encore servie : deux essais, puis une ligne discrète et un bouton", async (c) => {
  const p = await ouvrir(c);
  p.dossier.vieuxCache = true;
  p.publier();
  for (let i = 0; i < 20 && p.dossier.pages.length < 3; i++) { await reveiller(p.page); await pause(700); }
  await p.attendreConsole();
  for (let i = 0; i < 4; i++) { await reveiller(p.page); await pause(700); }
  p.verifie(p.dossier.pages.length === 3, `la console s'arrête après deux essais (${p.dossier.pages.length - 1})`);
  p.verifie(/n’a pas pu/.test(await p.ligne().innerText({ timeout: 5 * SEC }).catch(() => "")), "une ligne discrète le dit");
  await controlerAffichage(p, "ligne après deux essais", { captureNom: "deux-essais" });
  p.dossier.vieuxCache = false;
  p.verifie(await p.boutonMaintenant().click({ timeout: 5 * SEC }).then(() => true, () => false) && await p.seMetAJour({ reveil: null }),
    "« Mettre à jour maintenant » : la console se met à jour");
});

/* ------------------------------ Exécution ----------------------------------- */

const demandes = process.argv.slice(2);
const inconnus = demandes.filter((n) => !CAS.some((c) => c.nom === n));
if (inconnus.length) throw new Error(`cas inconnu(s) : ${inconnus.join(", ")} — cas présents : ${CAS.map((c) => c.nom).join(", ")}`);
const file = CAS.filter((c) => !demandes.length || demandes.includes(c.nom));
const total = file.length;
const enEchec = [];
let reussis = 0;
const depart = Date.now();

async function jouer(c) {
  const debut = Date.now();
  Object.assign(c, { journal: [], contextes: [] });
  try {
    await c.jouer(c);
  } catch (e) {
    c.journal.push({ ok: false, message: `interrompu : ${String(e.message).split("\n").slice(0, 3).join(" ")}` });
    await c.contextes.at(-1)?.pages()[0]?.screenshot({ path: join(captures, `echec-${c.nom}.png`) }).catch(() => {});
  }
  await Promise.all(c.contextes.map((x) => x.close().catch(() => {})));
  console.log(`\n${c.titre} [${c.nom}, ${Math.round((Date.now() - debut) / SEC)} s]`);
  for (const l of c.journal) console.log(`  ${l.ok ? "✓" : "✗"} ${l.message}`);
  reussis += c.journal.filter((l) => l.ok).length;
  enEchec.push(...c.journal.filter((l) => !l.ok).map((l) => `${c.nom} : ${l.message}`));
}

try {
  await Promise.all(Array.from({ length: EN_PARALLELE }, async () => {
    for (let c = file.shift(); c; c = file.shift()) await jouer(c);
  }));
} finally {
  await navigateur.close().catch(() => {});
  serveur.closeAllConnections();
  await new Promise((r) => serveur.close(r));
  rmSync(sortie, { recursive: true, force: true });
}
console.log(`\n${total} cas, ${reussis} contrôles réussis, ${enEchec.length} en échec, ${Math.round((Date.now() - depart) / SEC)} s.`);
if (enEchec.length) {
  for (const e of enEchec) console.error(`ÉCHEC  ${e}`);
  process.exit(1);
}
console.log("e2e mise à jour de la console : OK");
