#!/usr/bin/env node
/* =============================================================================
   LOT 13b — Tests de la logique PURE du filtrage (src/lib/filterJournal.ts, avec la
   liste des services connus src/lib/knownServices.ts).
   Usage : npm run check:filter (lancé aussi avant chaque build).
   Sans dépendance : le .ts est transpilé avec le compilateur TypeScript du projet.
   Données fictives uniquement.
   ============================================================================= */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// Listes de l'app enfant (miroir vérifié plus bas).
const KOTLIN_LISTS = join(root, "../child-android/app/src/main/java/fr/controleparental/child/filter/DomainLists.kt");
const transpile = (rel) => ts.transpileModule(readFileSync(join(root, rel), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText;
// Liste des services de réseaux sociaux et de vidéo : des données, sans aucun import.
const services = transpile("src/lib/knownServices.ts");
if (/^\s*import\s/m.test(services)) throw new Error("knownServices.ts doit rester pur (aucun import).");
// Seul import d'exécution permis à filterJournal.ts : cette liste.
const SERVICES_IMPORT = /^import \{[^}]*\} from "\.\/knownServices";\r?\n/m;
const journal0 = transpile("src/lib/filterJournal.ts");
if (/^\s*import\s/m.test(journal0.replace(SERVICES_IMPORT, ""))) {
  throw new Error("filterJournal.ts doit rester pur (aucun import d'exécution, hormis ./knownServices).");
}
const out = journal0.replace('from "./knownServices";', 'from "./knownServices.mjs";');
const dir = mkdtempSync(join(tmpdir(), "filter-"));
writeFileSync(join(dir, "knownServices.mjs"), services);
writeFileSync(join(dir, "m.mjs"), out);
const m = await import(pathToFileURL(join(dir, "m.mjs")).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; } catch (e) { failures.push(`${name}\n    ${e.message}`); }
}
// Heure LOCALE → ISO (le regroupement par jour suit le fuseau du navigateur).
const at = (day, h, min = 0) => new Date(2026, 10, day, h, min).toISOString();
const ev = (domain, action, when, category = null) => ({ domain, action, category, occurred_at: when });
const noRules = { rules: [], whitelistOnly: false };

// --- Normalisation (défaut 6 : « www. ») ---------------------------------------
test("une règle saisie avec www. couvre tout le site", () => {
  assert.deepEqual(m.normalizeDomainInput("www.Exemple.fr"), { domain: "exemple.fr", strippedWww: true });
  assert.deepEqual(m.normalizeDomainInput("exemple.fr"), { domain: "exemple.fr", strippedWww: false });
  assert.equal(m.normalizeDomain("https://www.exemple.fr/page?x=1#h"), "exemple.fr");
  assert.equal(m.normalizeDomain("http://utilisateur:secret@m.exemple.fr:8080/"), "m.exemple.fr");
  assert.equal(m.normalizeDomain("*.exemple.fr."), "exemple.fr");
  assert.equal(m.normalizeDomain("www.fr"), "www.fr", "« www » est ici le nom du site");
});
test("ce qui n'est pas un nom de site est refusé", () => {
  for (const bad of ["", "   ", "exemple", "exemple .fr", "a..fr", ".fr", "exémple.fr", "x".repeat(64) + ".fr"]) {
    assert.equal(m.normalizeDomain(bad), null, bad);
  }
});
test("un domaine couvre ses sous-domaines, pas ses homonymes", () => {
  assert.ok(m.coversHost("exemple.fr", "a.b.exemple.fr"));
  assert.ok(m.coversHost("exemple.fr", "exemple.fr"));
  assert.ok(!m.coversHost("exemple.fr", "monexemple.fr"));
});

// --- Domaine principal -----------------------------------------------------------
test("domaine principal", () => {
  assert.equal(m.siteOf("video.cdn.exemple.fr"), "exemple.fr");
  assert.equal(m.siteOf("www.bbc.co.uk"), "bbc.co.uk");
  assert.equal(m.siteOf("www.impots.gouv.fr"), "impots.gouv.fr");
  assert.equal(m.siteOf("rr1---sn-xyz.googlevideo.com"), "youtube.com", "adresse annexe de YouTube (M2)");
  assert.equal(m.siteOf("Exemple.FR."), "exemple.fr");
});

// --- Libellés du journal (défaut 5) ------------------------------------------------
test("« autorisé » et « recherche sécurisée » ne sont plus étiquetés « liste noire »", () => {
  assert.deepEqual(m.eventReason(ev("exemple.fr", "allowed", at(1, 10)), noRules), { kind: "allowed" });
  assert.deepEqual(m.eventReason(ev("www.google.fr", "rewritten", at(1, 10)), noRules), { kind: "safeSearch" });
  assert.deepEqual(m.eventReason(ev("youtubei.googleapis.com", "rewritten", at(1, 10)), noRules), { kind: "youtubeRestricted" });
});
test("motif d'un blocage : catégorie, liste noire, hors liste blanche", () => {
  assert.deepEqual(m.eventReason(ev("x.exemple.com", "blocked", at(1, 10), "adult"), noRules), { kind: "category", category: "adult" });
  const rules = [{ domain: "exemple.fr", action: "block" }, { domain: "autre.fr", action: "allow" }];
  assert.deepEqual(m.eventReason(ev("pub.exemple.fr", "blocked", at(1, 10)), { rules, whitelistOnly: true }), { kind: "blacklist" });
  assert.deepEqual(m.eventReason(ev("inconnu.org", "blocked", at(1, 10)), { rules, whitelistOnly: true }), { kind: "notWhitelisted" });
  assert.deepEqual(m.eventReason(ev("inconnu.org", "blocked", at(1, 10)), { rules, whitelistOnly: false }), { kind: "parentRule" });
});

test("un seul dernier état, daté par instant, pour les sites et les services", () => {
  const avant = "2026-12-29T13:00:00+02:00", apres = "2026-12-29T12:00:00Z";
  const memeInstant = "2026-12-29T13:00:00+01:00";
  for (const [host, lire] of [["google.fr", m.searchEnginesUsed], ["youtube.com", m.socialVideoUsed]]) {
    for (const [debut, fin, attendu, autre, quand = avant] of [
      ["allowed", "blocked", "blocked", avant],
      ["blocked", "allowed", "allowed", avant],
      ["allowed", "allowed", "allowed", null],
      ["blocked", "blocked", "blocked", null],
      ["blocked", "rewritten", "rewritten", avant],
      ["rewritten", "allowed", "allowed", null],
      ["blocked", "allowed", "blocked", apres, memeInstant],
      ["rewritten", "blocked", "blocked", memeInstant, memeInstant],
    ]) {
      const lignes = [ev(host, debut, quand), ev(host, fin, apres)];
      for (const ordre of [lignes, [...lignes].reverse()]) {
        for (const r of [lire(ordre)[0], m.groupJournal(ordre, noRules)[0].sites[0]]) {
          assert.equal(r.lastAction, attendu);
          assert.equal(Date.parse(r.lastAt), Date.parse(apres));
          assert.equal(attendu === "blocked" ? r.lastAllowedAt : r.lastBlockedAt, autre);
        }
      }
    }
  }
});

// --- Regroupement par site et par jour ----------------------------------------------
const journal = [
  ev("www.exemple.fr", "blocked", at(2, 9, 0), "social"),
  ev("cdn.exemple.fr", "blocked", at(2, 9, 5), "social"),
  ev("www.google.fr", "rewritten", at(2, 8, 0)),
  ev("api.jeu.example", "allowed", at(2, 7, 0)),
  ev("www.exemple.fr", "blocked", at(1, 22, 0), "social"),
  ev("www.youtube.com", "rewritten", at(1, 18, 0)),
];
test("le journal est regroupé par jour puis par site, du plus récent au plus ancien", () => {
  const days = m.groupJournal(journal, noRules);
  assert.deepEqual(days.map((d) => d.day), ["2026-11-02", "2026-11-01"]);
  assert.deepEqual(days[0].sites.map((s) => s.site), ["exemple.fr", "google.fr", "jeu.example"]);
  const exemple = days[0].sites[0];
  assert.equal(exemple.count, 2);
  assert.equal(exemple.blocked, 2);
  assert.deepEqual(exemple.hosts, ["cdn.exemple.fr", "www.exemple.fr"]);
  assert.deepEqual(exemple.reasons, [{ kind: "category", category: "social" }]);
  assert.equal(exemple.lastAt, at(2, 9, 5));
  assert.equal(days[0].count, 4);
  assert.equal(days[1].sites.length, 2);
});
test("filtre bloqués / autorisés", () => {
  const blocked = m.groupJournal(journal, { ...noRules, filter: "blocked" });
  assert.deepEqual(blocked.flatMap((d) => d.sites.map((s) => s.site)), ["exemple.fr", "exemple.fr"]);
  const allowed = m.groupJournal(journal, { ...noRules, filter: "allowed" });
  assert.deepEqual(allowed.flatMap((d) => d.sites.map((s) => s.site)), ["google.fr", "jeu.example", "youtube.com"]);
  assert.ok(allowed.every((d) => d.sites.every((s) => s.blocked === 0)));
});
test("recherche par nom de site", () => {
  const found = m.groupJournal(journal, { ...noRules, query: "  GOOGLE " });
  assert.deepEqual(found.flatMap((d) => d.sites.map((s) => s.site)), ["google.fr"]);
  assert.deepEqual(m.groupJournal(journal, { ...noRules, query: "introuvable" }), []);
  assert.deepEqual(m.groupJournal([], noRules), []);
});

// --- Moteurs de recherche et vidéo ----------------------------------------------------
test("moteurs de recherche reconnus, par hôte exact pour Google", () => {
  assert.equal(m.searchEngineOf("www.google.co.uk")?.key, "google");
  assert.equal(m.searchEngineOf("google.com")?.key, "google");
  assert.equal(m.searchEngineOf("maps.google.com"), null, "Maps n'est pas le moteur de recherche");
  assert.equal(m.searchEngineOf("mail.google.com"), null);
  assert.equal(m.searchEngineOf("www.bing.com")?.key, "bing");
  assert.equal(m.searchEngineOf("api.qwant.com")?.key, "qwant");
  assert.equal(m.searchEngineOf("search.brave.com")?.key, "brave");
  assert.equal(m.searchEngineOf("brave.com"), null);
  assert.equal(m.searchEngineOf("exemple.fr"), null);
});
test("vue « moteurs de recherche » : quel moteur, combien de jours, jamais les mots", () => {
  const used = m.searchEnginesUsed([
    ev("www.google.fr", "rewritten", at(2, 8)), ev("google.fr", "rewritten", at(1, 8)),
    ev("www.bing.com", "blocked", at(1, 9)), ev("exemple.fr", "allowed", at(2, 9)),
  ]);
  assert.deepEqual(used.map((u) => u.key), ["google", "bing"]);
  assert.deepEqual({ days: used[0].days, safe: used[0].safe, opened: used[0].opened, blocked: used[0].blocked },
    { days: 2, safe: true, opened: true, blocked: false });
  assert.deepEqual({ opened: used[1].opened, blocked: used[1].blocked }, { opened: false, blocked: true });
  assert.deepEqual(Object.keys(used[0]).sort(), ["blocked", "days", "key", "label", "lastAction", "lastAllowedAt", "lastAt", "lastBlockedAt", "opened", "safe"]);
});
test("vue « vidéo » : l'appli YouTube et ses adresses techniques comptent pour YouTube", () => {
  for (const h of ["www.youtube.com", "youtubei.googleapis.com", "rr1---sn-xyz.googlevideo.com", "youtu.be"]) {
    assert.equal(m.videoServiceOf(h)?.key, "youtube", h);
  }
  assert.equal(m.videoServiceOf("fonts.googleapis.com"), null);
  const used = m.socialVideoUsed([
    ev("youtubei.googleapis.com", "rewritten", at(2, 8)), ev("www.tiktok.com", "blocked", at(2, 9), "social"),
  ]);
  assert.deepEqual(used.map((u) => [u.key, u.blocked, u.safe]), [["tiktok", true, false], ["youtube", false, true]]);
});
test("vue « réseaux sociaux et vidéo » : services connus, détail par jour, jamais plus que des noms de sites", () => {
  const used = m.socialVideoUsed([
    ev("www.instagram.com", "blocked", at(3, 18, 5), "social"),
    ev("scontent.cdninstagram.com", "blocked", at(3, 18, 6), "social"),
    ev("www.instagram.com", "blocked", at(3, 7, 30), "social"),
    ev("rr1---sn-xyz.googlevideo.com", "allowed", at(2, 21, 10)),
    ev("WWW.YouTube.com.", "rewritten", at(2, 21, 0)),
    ev("www.youtube.com", "rewritten", at(1, 8, 0)),
    ev("i.ytimg.com", "allowed", at(3, 19, 0)),                 // vignettes : pas « YouTube »
    ev("www.exemple.fr", "allowed", at(3, 20, 0)),              // ni réseau social ni vidéo
    ev("moninstagram.com", "allowed", at(3, 20, 5)),            // homonyme : pas Instagram
  ]);
  assert.deepEqual(used.map((u) => u.key), ["instagram", "youtube"], "le plus récent d'abord");
  const [insta, youtube] = used;
  assert.deepEqual(insta.kinds, ["social"]);
  assert.deepEqual({ days: insta.days, blocked: insta.blocked, opened: insta.opened, safe: insta.safe, lastAt: insta.lastAt },
    { days: 1, blocked: true, opened: false, safe: false, lastAt: at(3, 18, 6) });
  assert.deepEqual(insta.byDay, [{ day: "2026-11-03", hosts: ["scontent.cdninstagram.com", "www.instagram.com"],
    blocked: 3, opened: 0, lastAt: at(3, 18, 6) }]);
  assert.deepEqual(youtube.kinds, ["video"]);
  assert.deepEqual({ days: youtube.days, blocked: youtube.blocked, opened: youtube.opened, safe: youtube.safe },
    { days: 2, blocked: false, opened: true, safe: true });
  assert.deepEqual(youtube.byDay, [
    { day: "2026-11-02", hosts: ["rr1---sn-xyz.googlevideo.com", "www.youtube.com"], blocked: 0, opened: 2, lastAt: at(2, 21, 10) },
    { day: "2026-11-01", hosts: ["www.youtube.com"], blocked: 0, opened: 1, lastAt: at(1, 8, 0) },
  ], "jours du plus récent au plus ancien ; nom de site en minuscules, sans point final");
  // Rien d'autre que ce que le journal contient déjà : pas d'adresse complète, pas de titre.
  assert.deepEqual(Object.keys(insta).sort(), ["blocked", "byDay", "days", "key", "kinds", "label", "lastAction", "lastAllowedAt", "lastAt", "lastBlockedAt", "opened", "safe"]);
  assert.deepEqual(Object.keys(insta.byDay[0]).sort(), ["blocked", "day", "hosts", "lastAt", "opened"]);
  assert.deepEqual(m.socialVideoUsed([]), []);
});
test("TikTok est à la fois un réseau social et de la vidéo ; un réseau social seul n'est pas un service de vidéo", () => {
  assert.deepEqual(m.socialVideoUsed([ev("v16.tiktokcdn-eu.com", "blocked", at(2, 9))])[0].kinds, ["social", "video"]);
  assert.equal(m.videoServiceOf("www.tiktok.com")?.key, "tiktok");
  assert.equal(m.videoServiceOf("www.instagram.com"), null);
  assert.equal(m.videoServiceOf("www.youtubekids.com")?.key, "youtubekids");
});

// --- État de la protection (défauts 2 et 3) ---------------------------------------------
const now = Date.parse("2026-12-01T12:00:00Z");
const status = (o) => ({ vpn_active: true, bypass_reason: null, updated_at: "2026-12-01T11:59:00Z",
  reactivation_requested_at: null, reactivation_notified_at: null, ...o });
test("état : actif, contourné, silencieux, coupé", () => {
  assert.equal(m.deviceFilterState(status({}), now), "active");
  assert.equal(m.deviceFilterState(status({ bypass_reason: "private_dns" }), now), "bypassed");
  assert.equal(m.deviceFilterState(status({ updated_at: "2026-12-01T11:00:00Z" }), now), "stale");
  assert.equal(m.deviceFilterState(status({ bypass_reason: "private_dns", updated_at: "2026-12-01T11:00:00Z" }), now), "stale");
  assert.equal(m.deviceFilterState(status({ vpn_active: false, updated_at: "2026-12-01T10:00:00Z" }), now), "stale");
  assert.equal(m.deviceFilterState(status({ vpn_active: false, bypass_reason: "unstable_loop" }), now), "unstableLoop");
  assert.equal(m.deviceFilterState(status({ vpn_active: false }), now), "off");
  assert.equal(m.deviceFilterState({ vpn_active: true, updated_at: "2026-12-01T11:59:00Z" }, now), "active", "serveur pas encore migré");
});
test("demande de réactivation : envoyée, puis affichée sur le téléphone", () => {
  assert.equal(m.reactivationState(status({ vpn_active: false })), "none");
  assert.equal(m.reactivationState(status({ vpn_active: false, reactivation_requested_at: "2026-12-01T11:50:00Z" })), "sent");
  assert.equal(m.reactivationState(status({ vpn_active: false, reactivation_requested_at: "2026-12-01T11:50:00Z",
    reactivation_notified_at: "2026-12-01T11:50:40Z" })), "shown");
  assert.equal(m.reactivationState(status({ vpn_active: false, reactivation_requested_at: "2026-12-01T11:50:00Z",
    reactivation_notified_at: "2026-11-30T08:00:00Z" })), "sent", "accusé d'une ANCIENNE demande");
  assert.equal(m.reactivationState(status({ reactivation_requested_at: "2026-12-01T11:50:00Z" })), "none", "filtre reparti");
});

// --- Réglages par défaut (défaut 6) ---------------------------------------------------------
test("avant le premier enregistrement, la console montre ce que le téléphone applique", () => {
  const p = m.effectivePolicy(null);
  assert.deepEqual(p.blocked_categories, ["adult"]);
  assert.equal(p.safe_search, true);
  assert.equal(p.youtube_restriction, "moderate");
  assert.equal(p.whitelist_only, false);
  assert.equal(m.effectivePolicy({ ...p, blocked_categories: [], id: "x" }).blocked_categories.length, 0);
});
test("étendue des listes : arrondie vers le bas, « courte » sous 1 000 sites", () => {
  assert.deepEqual(m.listExtent(47_390), { kind: "large", count: 47_000 });
  assert.deepEqual(m.listExtent(4_385), { kind: "large", count: 4_300 });
  assert.deepEqual(m.listExtent(1_000), { kind: "large", count: 1_000 });
  assert.deepEqual(m.listExtent(28), { kind: "short", count: 28 });
});
test("nombre de sites affiché = nombre d'empreintes embarquées dans l'application enfant", () => {
  const src = readFileSync(join(root, "src/lib/filterLists.ts"), "utf8");
  const sizes = Object.fromEntries([...src.matchAll(/^ {2}(\w+): (\d+),$/gm)].map((x) => [x[1], Number(x[2])]));
  assert.equal(Object.keys(sizes).length, 12);
  for (const [c, n] of Object.entries(sizes)) {
    const bin = readFileSync(join(root, `../child-android/app/src/main/resources/listes-sites/${c}.bin`));
    assert.equal(bin.toString("latin1", 0, 4), "LDS1", c);
    assert.equal(bin.readInt32BE(4), n, `${c} : relancer listes-sites/generer.mjs`);
    assert.equal(bin.length, 8 + 8 * n, c);
    assert.ok(n > 0, `${c} : liste vide`);
  }
});

// =============================================================================
// Revue LOT 13b — chaque correctif a son test (échoue sur la version précédente).
// =============================================================================

// --- LOT 15 (revue W1) : préréglage affiché = préréglage RÉELLEMENT en vigueur -----
test("W1 : un préréglage n'est « en vigueur » que si ses cinq réglages correspondent", () => {
  // Enfant créé par l'assistant : age_preset = tranche, réglages = valeurs de base.
  assert.equal(m.matchingPreset({ ...m.DEFAULT_POLICY, age_preset: "young_child" }), null);
  for (const [k, s] of Object.entries(m.FILTER_PRESET_SETTINGS)) {
    assert.equal(m.matchingPreset({ age_preset: k, ...s }), k, `${k} appliqué en entier`);
    // Ordre des catégories indifférent.
    assert.equal(m.matchingPreset({ age_preset: k, ...s, blocked_categories: [...s.blocked_categories].reverse() }), k);
    // Un seul réglage différent : plus « en vigueur ».
    assert.equal(m.matchingPreset({ age_preset: k, ...s, ask_to_browse: !s.ask_to_browse }), null, `${k} modifié`);
    assert.equal(m.matchingPreset({ age_preset: k, ...s, safe_search: !s.safe_search }), null, `${k} SafeSearch modifié`);
  }
  // age_preset périmé mais réglages d'un autre préréglage : c'est celui-ci qui est en vigueur.
  assert.equal(m.matchingPreset({ age_preset: "young_child", ...m.FILTER_PRESET_SETTINGS.teen }), "teen");
  assert.equal(m.matchingPreset(null), null);
});
test("W1 : FilteringView affiche le préréglage en vigueur, pas age_preset seul", () => {
  const src = readFileSync(join(root, "src/components/views/FilteringView.tsx"), "utf8");
  assert.ok(/matchingPreset\(policy\)/.test(src), "FilteringView doit calculer le préréglage en vigueur");
  assert.ok(!/aria-pressed=\{policy\?\.age_preset === k\}/.test(src), "aria-pressed ne doit plus dépendre de age_preset seul");
});

test("préréglages : « adulte » partout, « armes » et « haine » au choix du parent", () => {
  for (const [k, p] of Object.entries(m.FILTER_PRESET_SETTINGS)) {
    assert.ok(p.blocked_categories.includes("adult"), `${k} : adult`);
    for (const c of ["weapons", "hate"]) assert.ok(!p.blocked_categories.includes(c), `${k} : ${c}`);
  }
});
test("lib/filter.ts tire ses préréglages de FILTER_PRESET_SETTINGS (aucune liste en dur)", () => {
  const src = readFileSync(join(root, "src/lib/filter.ts"), "utf8");
  const block = src.slice(src.indexOf("export const FILTER_PRESETS"));
  const body = block.slice(0, block.indexOf("};") + 2);
  assert.ok(!/"(weapons|hate)"/.test(body), "FILTER_PRESETS ne doit lister aucune catégorie sans liste");
  assert.ok(/FILTER_PRESET_SETTINGS/.test(src), "FILTER_PRESETS doit venir de filterJournal.ts");
});

// --- M2 (1) : adresses annexes de YouTube rangées sous youtube.com ----------------
test("M2 : les adresses annexes de YouTube sont rangées sous youtube.com", () => {
  for (const h of ["rr3---sn-a5mekn7z.googlevideo.com", "i.ytimg.com", "youtu.be", "www.youtube-nocookie.com",
    "youtubei.googleapis.com", "youtube.googleapis.com", "m.youtube.com"]) {
    assert.equal(m.siteOf(h), "youtube.com", h);
  }
  assert.equal(m.siteOf("fonts.googleapis.com"), "googleapis.com", "les autres adresses googleapis.com restent à part");
  assert.deepEqual(Object.keys(m.SITE_ALIASES).sort(), ["googlevideo.com", "youtu.be", "youtube-nocookie.com",
    "youtube.googleapis.com", "youtubei.googleapis.com", "ytimg.com"]);
  const days = m.groupJournal([
    ev("youtubei.googleapis.com", "rewritten", at(3, 9)), ev("rr1---sn-x.googlevideo.com", "allowed", at(3, 9, 1)),
    ev("i.ytimg.com", "allowed", at(3, 9, 2)), ev("fonts.googleapis.com", "allowed", at(3, 9, 3)),
  ], noRules);
  assert.deepEqual(days[0].sites.map((s) => s.site), ["googleapis.com", "youtube.com"]);
  assert.equal(days[0].sites[1].count, 3);
  // Les vignettes (ytimg.com) s'affichent aussi dans les résultats d'un moteur : pas « YouTube » dans la vue vidéo.
  assert.equal(m.videoServiceOf("i.ytimg.com"), null);
});

// --- M2 (2) : adresses protégées, miroir de DomainLists.kt ---------------------------
/** Contenu entre la parenthèse ouvrante qui suit `val NAME … =` et sa parenthèse fermante. */
function kotlinBlock(src, name) {
  const m0 = new RegExp(`\\bval\\s+${name}\\b[^=]*=`).exec(src);
  if (!m0) return null;
  const open = src.indexOf("(", m0.index + m0[0].length);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '"') { i++; while (i < src.length && src[i] !== '"') i += src[i] === "\\" ? 2 : 1; continue; }
    if (c === "/" && src[i + 1] === "/") { i = src.indexOf("\n", i); if (i < 0) break; continue; }
    if (c === "/" && src[i + 1] === "*") { i = src.indexOf("*/", i) + 1; continue; }
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return src.slice(open + 1, i);
  }
  throw new Error(`${name} : parenthèse fermante introuvable dans DomainLists.kt`);
}
/** Bloc Kotlin sans commentaires (les chaînes sont préservées). */
function stripKotlinComments(block) {
  let out = "";
  for (let i = 0; i < block.length; i++) {
    const c = block[i];
    if (c === '"') {
      let j = i + 1;
      while (j < block.length && block[j] !== '"') j += block[j] === "\\" ? 2 : 1;
      out += block.slice(i, j + 1); i = j; continue;
    }
    if (c === "/" && block[i + 1] === "/") { const nl = block.indexOf("\n", i); i = nl < 0 ? block.length : nl - 1; continue; }
    if (c === "/" && block[i + 1] === "*") { i = block.indexOf("*/", i) + 1; continue; }
    out += c;
  }
  return out;
}
const KT_STRING = /"((?:[^"\\]|\\.)*)"/g;
const ktLiteral = (s, name) => {
  if (s.includes("$")) throw new Error(`${name} : gabarit Kotlin « ${s} » non pris en charge — écrire chaque domaine en toutes lettres`);
  return s.replace(/\\(.)/g, "$1");
};
/** Constantes `const val NOM = "valeur"` du fichier. */
const kotlinConsts = (src) => new Map([...src.matchAll(/\bconst\s+val\s+(\w+)\s*=\s*"([^"]*)"/g)].map((x) => [x[1], x[2]]));
/** DomainLists.COMPANIONS : site → adresses annexes (clé littérale ou constante). */
function kotlinCompanions(src, consts) {
  const block = kotlinBlock(src, "COMPANIONS");
  if (block === null) return null;
  const map = new Map();
  for (const [, key, list] of stripKotlinComments(block).matchAll(/("[^"]+"|[A-Z][A-Z0-9_]*)\s+to\s+listOf\(([^)]*)\)/g)) {
    const site = key.startsWith('"') ? key.slice(1, -1) : consts.get(key);
    if (!site) throw new Error(`COMPANIONS : constante « ${key} » introuvable`);
    map.set(site, [...list.matchAll(KT_STRING)].map((x) => ktLiteral(x[1], "COMPANIONS")));
  }
  return map;
}
/**
 * Valeurs d'un ensemble Kotlin `val NOM … = DomainSet.of(…)` : chaînes littérales,
 * constantes `const val` et `COMPANIONS.getValue(X)` / `COMPANIONS[X]`. Toute autre
 * expression fait ÉCHOUER le test (mieux vaut un échec explicite qu'un miroir faux).
 */
function kotlinValues(src, name) {
  const block = kotlinBlock(src, name);
  if (block === null) return null;
  const consts = kotlinConsts(src);
  const companions = kotlinCompanions(src, consts);
  const resolve = (tok) => (tok.startsWith('"') ? tok.slice(1, -1) : consts.get(tok));
  const out = [];
  const rest = stripKotlinComments(block)
    .replace(/\bCOMPANIONS\s*(?:\.getValue\(\s*([^)]+?)\s*\)|\[\s*([^\]]+?)\s*\])/g, (_, a, b) => {
      const site = resolve((a ?? b).trim());
      const list = site ? companions?.get(site) : undefined;
      if (!list) throw new Error(`${name} : COMPANIONS[${(a ?? b).trim()}] introuvable`);
      out.push(...list);
      return " ";
    })
    .replace(KT_STRING, (_, s) => { out.push(ktLiteral(s, name)); return " "; })
    .replace(/\b(?:DomainSet\.of|listOf|setOf|arrayOf)\b/g, " ")
    .replace(/\b[A-Z][A-Z0-9_]*\b/g, (id) => {
      if (!consts.has(id)) throw new Error(`${name} : « ${id} » non résolu`);
      out.push(consts.get(id));
      return " ";
    });
  if (/[^\s(),+]/.test(rest)) throw new Error(`${name} : expression Kotlin non prise en charge : ${rest.replace(/\s+/g, " ").trim()}`);
  return out;
}
function sameList(kotlinName, kotlin, tsName, tsList) {
  const k = new Set(kotlin);
  const t = new Set(tsList);
  const missing = [...k].filter((x) => !t.has(x));
  const extra = [...t].filter((x) => !k.has(x));
  assert.ok(missing.length === 0 && extra.length === 0,
    `DomainLists.${kotlinName} (téléphone) et ${tsName} (console) divergent :\n`
    + `      absents de la console : ${missing.join(", ") || "—"}\n`
    + `      absents du téléphone  : ${extra.join(", ") || "—"}`);
  assert.equal(tsList.length, t.size, `${tsName} : doublons`);
}
test("M2 : PROTECTED_DOMAINS est le miroir exact de DomainLists.INVIOLABLE + ESSENTIAL, USER_CONTENT_HOSTING aussi (fichier Kotlin relu)", () => {
  const src = readFileSync(KOTLIN_LISTS, "utf8");
  for (const [kt, tsName] of [["INVIOLABLE", "INVIOLABLE_DOMAINS"], ["ESSENTIAL", "ESSENTIAL_DOMAINS"],
    ["USER_CONTENT_HOSTING", "USER_CONTENT_HOSTING"]]) {
    const values = kotlinValues(src, kt);
    assert.ok(values !== null, `bloc « val ${kt} » introuvable dans DomainLists.kt`);
    sameList(kt, values, tsName, m[tsName]);
  }
  assert.deepEqual([...m.PROTECTED_DOMAINS], [...m.INVIOLABLE_DOMAINS, ...m.ESSENTIAL_DOMAINS]);
  for (const p of m.PUBLIC_SERVICE_DOMAINS) assert.ok(m.ESSENTIAL_DOMAINS.includes(p), p);
});
test("M2 : SITE_ALIASES est le miroir de DomainLists (SITE_ALIASES s'il existe, COMPANIONS)", () => {
  const src = readFileSync(KOTLIN_LISTS, "utf8");
  const aliasBlock = kotlinBlock(src, "SITE_ALIASES");
  if (aliasBlock !== null && /\bto\b/.test(stripKotlinComments(aliasBlock))) {
    // mapOf("annexe" to "site", …)
    const consts = kotlinConsts(src);
    const tok = (t) => (t.startsWith('"') ? t.slice(1, -1) : consts.get(t) ?? `?${t}`);
    const pairs = [...stripKotlinComments(aliasBlock).matchAll(/("[^"]+"|[A-Z][A-Z0-9_]*)\s+to\s+("[^"]+"|[A-Z][A-Z0-9_]*)/g)]
      .map(([, a, b]) => `${tok(a)} → ${tok(b)}`);
    sameList("SITE_ALIASES", pairs, "SITE_ALIASES", Object.entries(m.SITE_ALIASES).map(([k, v]) => `${k} → ${v}`));
  } else if (aliasBlock !== null) {
    // DomainSet.of(site, annexes…)
    sameList("SITE_ALIASES", kotlinValues(src, "SITE_ALIASES"), "SITE_ALIASES (sites + annexes)",
      [...new Set([...Object.values(m.SITE_ALIASES), ...Object.keys(m.SITE_ALIASES)])]);
  }
  const companions = kotlinCompanions(src, kotlinConsts(src));
  assert.ok(companions !== null && companions.size > 0, "bloc « val COMPANIONS » introuvable ou vide dans DomainLists.kt");
  for (const [site, list] of companions) sameList(`COMPANIONS["${site}"]`, list, `companionsOf("${site}")`, m.companionsOf(site));
  for (const site of new Set(Object.values(m.SITE_ALIASES))) {
    assert.ok(companions.has(site), `${site} : absent de DomainLists.COMPANIONS`);
  }
});
test("M2 : pas de « Bloquer » en un clic sur une adresse protégée", () => {
  for (const d of ["googleapis.com", "fonts.googleapis.com", "google.com", "gstatic.com", "android.com",
    "googleusercontent.com", "impots.gouv.fr", "www.gouv.fr", "supabase.co", "ntp.org"]) {
    assert.ok(m.touchesProtected(d), d);
  }
  for (const d of ["youtube.com", "googlevideo.com", "exemple.fr", "google.fr", "bing.com", "gouv.com"]) {
    assert.ok(!m.touchesProtected(d), d);
  }
});
test("M2 : la confirmation dit ce qui casserait", () => {
  const g = m.protectedImpact("google.com");
  assert.ok(g.essential.includes("play.google.com") && g.essential.includes("mtalk.google.com") && g.essential.includes("accounts.google.com"));
  assert.deepEqual(g.vital.sort(), ["clients3.google.com", "clients4.google.com", "time.google.com"]);
  assert.deepEqual([g.phone, g.publicServices], [true, false]);
  assert.deepEqual(m.protectedImpact("fonts.googleapis.com"), { vital: [], essential: ["googleapis.com"], phone: true, publicServices: false });
  assert.deepEqual(m.protectedImpact("impots.gouv.fr"), { vital: [], essential: ["gouv.fr"], phone: false, publicServices: true });
  assert.deepEqual(m.protectedImpact("ntp.org"), { vital: ["pool.ntp.org"], essential: [], phone: false, publicServices: false });
  assert.deepEqual(m.protectedImpact("exemple.fr"), { vital: [], essential: [], phone: false, publicServices: false });
});

// --- m14 : « Autoriser » sans effet quand une règle « Bloquer » couvre encore le site -----
const rule = (domain, action, id = domain) => ({ id, domain, action });
test("m14 : règles « Bloquer » qui bloquent encore un site (sous-domaine, ancien www., annexe YouTube)", () => {
  const ids = (rs) => rs.map((r) => r.id).sort();
  // Ancienne règle « www. » : le téléphone la normalise et bloque tout exemple.fr.
  assert.deepEqual(ids(m.blockingRulesFor("exemple.fr", ["exemple.fr"], [rule("www.exemple.fr", "block")])), ["www.exemple.fr"]);
  // Sous-domaine vu dans le journal.
  assert.deepEqual(ids(m.blockingRulesFor("exemple.fr", ["m.exemple.fr", "exemple.fr"],
    [rule("m.exemple.fr", "block"), rule("cdn.exemple.fr", "block"), rule("exemple.fr", "allow")])), ["m.exemple.fr"]);
  // youtube.com et ses adresses annexes.
  assert.deepEqual(ids(m.blockingRulesFor("youtube.com", ["rr1---sn-x.googlevideo.com"], [rule("youtube.com", "block")])), ["youtube.com"]);
  assert.deepEqual(ids(m.blockingRulesFor("youtube.com", ["www.youtube.com"], [rule("googlevideo.com", "block")])), ["googlevideo.com"]);
  assert.deepEqual(ids(m.blockingRulesFor("googlevideo.com", ["googlevideo.com"], [rule("youtube.com", "block")])), ["youtube.com"]);
  assert.deepEqual(m.blockingRulesFor("exemple.fr", ["exemple.fr"], [rule("autre.fr", "block"), rule("monexemple.fr", "block")]), []);
});
test("m14 : une règle couvre le site comme sur le téléphone (www. retiré, annexes)", () => {
  assert.ok(m.ruleCoversHost("www.exemple.fr", "exemple.fr"));
  assert.ok(m.ruleCoversHost("youtube.com", "rr1---sn-x.googlevideo.com"));
  assert.ok(!m.ruleCoversHost("googlevideo.com", "www.youtube.com"));
  assert.equal(m.rulesCovering("exemple.fr", [rule("www.exemple.fr", "allow")], "allow").length, 1);
  assert.equal(m.rulesCovering("exemple.fr", [rule("www.exemple.fr", "allow")], "block").length, 0);
  // Motif du journal : ancienne règle « www. » et annexe YouTube → « liste noire ».
  assert.deepEqual(m.eventReason(ev("exemple.fr", "blocked", at(1, 10)), { rules: [rule("www.exemple.fr", "block")], whitelistOnly: false }),
    { kind: "blacklist" });
  assert.deepEqual(m.eventReason(ev("rr1---sn-x.googlevideo.com", "blocked", at(1, 10)), { rules: [rule("youtube.com", "block")], whitelistOnly: true }),
    { kind: "blacklist" });
});

// --- M3 : journal par curseur, recherche et filtre côté serveur ----------------------------
test("M3 : pages de 500, fusion sans doublon, page pleine = lignes plus anciennes", () => {
  assert.equal(m.JOURNAL_PAGE_SIZE, 500);
  const a = [{ id: "a" }, { id: "b" }];
  const merged = m.mergeJournalPages(a, [{ id: "b" }, { id: "c" }, { id: "c" }]);
  assert.deepEqual(merged.map((r) => r.id), ["a", "b", "c"]);
  assert.deepEqual(a.map((r) => r.id), ["a", "b"], "le tableau existant n'est pas modifié");
  assert.deepEqual(m.mergeJournalPages([], [{ id: "x" }]).map((r) => r.id), ["x"]);
  assert.ok(m.journalHasMore(new Array(500)));
  assert.ok(!m.journalHasMore(new Array(499)));
});
test("M3 : filtre curseur (occurred_at, id) décroissant, dates échappées et jamais reformatées", () => {
  const last = { occurred_at: "2026-12-01T11:59:00.123456+00:00", id: "0b6c2f1e-3a4d-4c5e-8f90-112233445566" };
  assert.equal(m.journalCursorFilter(last),
    'occurred_at.lt."2026-12-01T11:59:00.123456+00:00",'
    + 'and(occurred_at.eq."2026-12-01T11:59:00.123456+00:00",id.lt."0b6c2f1e-3a4d-4c5e-8f90-112233445566")');
  assert.equal(m.pgrstQuote('a"b\\c'), '"a\\"b\\\\c"');
});
test("M3 : recherche ILIKE côté serveur, % _ \\ échappés", () => {
  assert.equal(m.escapeIlike("100%_a\\b"), "100\\%\\_a\\\\b");
  assert.equal(m.domainSearchPattern("  Mon_Site "), "%mon\\_site%");
  assert.equal(m.domainSearchPattern("   "), null);
  assert.equal(m.domainSearchPattern(""), null);
});
test("M3 : période réellement couverte par les lignes chargées", () => {
  assert.equal(m.loadedPeriod([]), null);
  assert.deepEqual(m.loadedPeriod([
    { occurred_at: "2026-12-01T10:00:00+00:00" }, { occurred_at: "2026-11-28T08:00:00Z" }, { occurred_at: "2026-12-01T12:30:00+02:00" },
  ]), { from: "2026-11-28T08:00:00Z", to: "2026-12-01T12:30:00+02:00" });
});

// --- M4 / B18 / B19 : appareils retirés, nom, accusé d'affichage, notifications coupées -----
test("M4 : seuls les appareils NON retirés, avec leur nom", () => {
  const rows = [
    { id: "1", devices: { label: "Téléphone de Léa", model: "Pixel 8", revoked_at: null } },
    { id: "2", devices: { label: null, model: "Galaxy A15", revoked_at: null } },
    { id: "3", devices: { label: "  ", model: null, revoked_at: null } },
    { id: "4", devices: { label: "Ancien", model: null, revoked_at: "2026-11-01T10:00:00Z" } },
    { id: "5", devices: null },
    { id: "6", devices: [{ label: "Tablette", model: null, revoked_at: null }] },
  ];
  assert.deepEqual(m.activeFilterDevices(rows).map((d) => [d.status.id, d.name]),
    [["1", "Téléphone de Léa"], ["2", "Galaxy A15"], ["3", null], ["6", "Tablette"]]);
});
test("B18 : « affichée » seulement si l'affichage est postérieur à la demande (aucune tolérance)", () => {
  const req = "2026-12-01T11:50:00Z";
  assert.equal(m.reactivationState(status({ vpn_active: false, reactivation_requested_at: req,
    reactivation_notified_at: "2026-12-01T11:49:20Z" })), "sent", "accusé 40 s AVANT la demande : ancienne demande");
  assert.equal(m.reactivationState(status({ vpn_active: false, reactivation_requested_at: req, reactivation_notified_at: req })), "shown");
});
test("B19 : notifications coupées sur le téléphone : dit honnêtement", () => {
  const req = "2026-12-01T11:50:00Z";
  assert.equal(m.reactivationState(status({ vpn_active: false, reactivation_requested_at: req, notifications_blocked: true })), "blocked");
  assert.equal(m.reactivationState(status({ vpn_active: false, reactivation_requested_at: req, notifications_blocked: null })), "sent");
  assert.equal(m.reactivationState(status({ vpn_active: false, reactivation_requested_at: req,
    reactivation_notified_at: "2026-12-01T11:50:30Z", notifications_blocked: true })), "shown", "déjà affichée avant la coupure");
});

// --- M1 : en pause, suspendu (DNS privé), autre VPN, contourné ------------------------------
test("M1 : nouveaux états de la protection", () => {
  assert.equal(m.deviceFilterState(status({}), now, false), "paused", "filtrage désactivé par le parent");
  assert.equal(m.deviceFilterState(status({ vpn_active: false }), now, false), "paused");
  assert.equal(m.deviceFilterState(status({ vpn_active: false, bypass_reason: "private_dns" }), now), "suspended");
  assert.equal(m.deviceFilterState(status({ vpn_active: false, bypass_reason: "other_vpn" }), now), "otherVpn");
  assert.equal(m.deviceFilterState(status({ vpn_active: false, bypass_reason: "upstream_unreachable" }), now), "suspendedUpstream", "LOT 23");
  assert.equal(m.deviceFilterState(status({ vpn_active: false, bypass_reason: "upstream_unreachable" }), now, false), "paused");
  assert.equal(m.deviceFilterState(status({ bypass_reason: "private_dns" }), now), "bypassed");
  assert.equal(m.deviceFilterState(status({ vpn_active: false }), now), "off");
});
test("M1 : « Demander la réactivation » jamais en pause ni pendant une suspension pour DNS privé", () => {
  assert.deepEqual(["paused", "off", "suspended", "suspendedUpstream", "otherVpn", "bypassed", "stale", "quiet", "active"].filter(m.canAskReactivation),
    ["off", "otherVpn"]);
});

// --- m10 : téléphone en veille, « jamais activé » seulement sans aucun signal ----------------
test("m10 : 5 à 45 min sans nouvelles = actif (peut-être en veille), au-delà = incertain", () => {
  assert.equal(m.STALE_MS, 45 * 60_000);
  assert.equal(m.QUIET_MS, 5 * 60_000);
  const ago = (min) => new Date(now - min * 60_000).toISOString();
  assert.equal(m.deviceFilterState(status({ updated_at: ago(3) }), now), "active");
  assert.equal(m.deviceFilterState(status({ updated_at: ago(20) }), now), "quiet");
  assert.equal(m.deviceFilterState(status({ updated_at: ago(50) }), now), "stale");
  assert.equal(m.deviceFilterState(status({ bypass_reason: "private_dns", updated_at: ago(20) }), now), "bypassed");
});
test("m10 : « pas encore activé » seulement si aucun signal actif ni coupure connus", () => {
  assert.deepEqual(m.offDetail({ last_active_at: null, last_revoked_at: null }), { kind: "never" });
  assert.deepEqual(m.offDetail({ last_active_at: "2026-12-01T09:00:00Z", last_revoked_at: null }),
    { kind: "lastActive", at: "2026-12-01T09:00:00Z" });
  assert.deepEqual(m.offDetail({ last_active_at: "2026-12-01T09:00:00Z", last_revoked_at: "2026-12-01T10:00:00Z" }),
    { kind: "cut", at: "2026-12-01T10:00:00Z" });
  assert.deepEqual(m.offDetail({ last_active_at: "2026-12-01T11:00:00Z", last_revoked_at: "2026-12-01T10:00:00Z" }),
    { kind: "lastActive", at: "2026-12-01T11:00:00Z" }, "réactivé après la coupure, puis éteint");
  assert.deepEqual(m.offDetail({ last_active_at: null, last_revoked_at: "2026-12-01T10:00:00Z" }),
    { kind: "cut", at: "2026-12-01T10:00:00Z" });
});

// --- C20 : conservation affichée = valeur bornée réellement enregistrée ----------------------
test("C20 : durée de conservation bornée (1–365), saisie illisible → valeur actuelle", () => {
  assert.equal(m.clampRetention("0", 30), 1, "« 0 » donnait 30 (parseInt || 30)");
  assert.equal(m.clampRetention("-3", 30), 1);
  assert.equal(m.clampRetention("400", 30), 365);
  assert.equal(m.clampRetention(" 90 ", 30), 90);
  assert.equal(m.clampRetention("abc", 45), 45);
  assert.equal(m.clampRetention("", 45), 45);
});

// =============================================================================
// Revue LOT 13b, tour 2 — chaque correctif a son test (échoue sur la version précédente).
// =============================================================================

// --- U4 : la demande de réactivation ne vise qu'une ligne encore coupée ----------------------
test("U4 : « Demander la réactivation » ne met à jour qu'une ligne encore coupée (vpn_active = false)", () => {
  const src = readFileSync(join(root, "src/components/views/FilteringView.tsx"), "utf8");
  const start = src.indexOf("async function askReactivation");
  assert.ok(start >= 0, "askReactivation introuvable dans FilteringView.tsx");
  const body = src.slice(start, src.indexOf("\n  }\n", start));
  assert.ok(/reactivation_requested_at/.test(body), "askReactivation ne pose plus reactivation_requested_at");
  assert.ok(/\.eq\(\s*"vpn_active"\s*,\s*false\s*\)/.test(body), "la mise à jour doit porter .eq(\"vpn_active\", false)");
});

// --- U5 : hébergement de contenu public (DomainLists.USER_CONTENT_HOSTING) --------------------
test("U5 : un hébergement de contenu public n'est pas une adresse protégée ; googleapis.com le reste", () => {
  for (const d of ["firebasestorage.googleapis.com", "x.storage.googleapis.com", "storage.googleapis.com",
    "commondatastorage.googleapis.com", "script.googleusercontent.com"]) {
    assert.ok(!m.touchesProtected(d), d);
  }
  for (const d of ["googleapis.com", "fonts.googleapis.com", "googleusercontent.com", "lh3.googleusercontent.com", "google.com"]) {
    assert.ok(m.touchesProtected(d), d);
  }
  assert.deepEqual(m.protectedImpact("firebasestorage.googleapis.com"), { vital: [], essential: [], phone: false, publicServices: false });
  assert.deepEqual(m.protectedImpact("googleapis.com").essential, ["googleapis.com"]);
});

// --- U5 / U7 : « Autoriser » une demande d'accès ------------------------------------------------
test("U5/U7 : demande d'accès — nom normalisé, jamais d'adresse protégée en un clic, conflit montré", () => {
  assert.deepEqual(m.browseApproval("WWW.Exemple.fr", []), { kind: "ok", domain: "exemple.fr" });
  assert.deepEqual(m.browseApproval("firebasestorage.googleapis.com", []), { kind: "ok", domain: "firebasestorage.googleapis.com" });
  assert.deepEqual(m.browseApproval("googleapis.com", []), { kind: "protected", domain: "googleapis.com" });
  assert.deepEqual(m.browseApproval("fonts.googleapis.com", [rule("fonts.googleapis.com", "block")]),
    { kind: "protected", domain: "fonts.googleapis.com" });
  assert.deepEqual(m.browseApproval("google.com", []), { kind: "protected", domain: "google.com" }, "couvre play.google.com");
  assert.deepEqual(m.browseApproval("exemple.fr", [rule("www.exemple.fr", "block"), rule("autre.fr", "block")]),
    { kind: "conflict", domain: "exemple.fr", blockers: [rule("www.exemple.fr", "block")] });
  assert.deepEqual(m.browseApproval("youtube.com", [rule("googlevideo.com", "block")]),
    { kind: "conflict", domain: "youtube.com", blockers: [rule("googlevideo.com", "block")] });
  assert.deepEqual(m.browseApproval("firebasestorage.googleapis.com", [rule("firebasestorage.googleapis.com", "block")]).kind, "conflict");
  for (const bad of [undefined, null, 42, "", "pas un site"]) assert.deepEqual(m.browseApproval(bad, []), { kind: "invalid" }, String(bad));
});
test("U7 : la page « Demandes » passe par browseApproval et ConflictBox (plus d'autorisation brute)", () => {
  const src = readFileSync(join(root, "src/components/views/RequestsView.tsx"), "utf8");
  assert.ok(/\bbrowseApproval\(/.test(src), "RequestsView doit décider avec browseApproval");
  assert.ok(/<ConflictBox\b/.test(src), "RequestsView doit montrer les règles « Bloquer » en conflit (ConflictBox)");
  assert.ok(/from\("filter_rules"\)\s*\.select\(/.test(src), "RequestsView doit charger les règles filter_rules");
  assert.ok(!/domain:\s*String\(req\.payload\.domain\)/.test(src), "le nom de site brut de la demande ne doit plus être enregistré tel quel");
});

// --- U7 : liste blanche saisie à la main --------------------------------------------------------
test("U7 : « Autoriser » saisi dans les listes — règles « Bloquer » plus précises ou annexes qui bloquent encore", () => {
  const ids = (rs) => rs.map((r) => r.id).sort();
  const rules = [rule("m.exemple.fr", "block"), rule("autre.fr", "block"), rule("monexemple.fr", "block"), rule("exemple.fr", "allow")];
  assert.deepEqual(ids(m.rulesBlockingAllow("exemple.fr", rules)), ["m.exemple.fr"], "règle plus précise");
  assert.deepEqual(ids(m.rulesBlockingAllow("exemple.fr", [rule("www.exemple.fr", "block")])), ["www.exemple.fr"], "ancien www.");
  assert.deepEqual(ids(m.rulesBlockingAllow("m.exemple.fr", [rule("exemple.fr", "block")])), ["exemple.fr"], "règle plus large");
  assert.deepEqual(ids(m.rulesBlockingAllow("youtube.com", [rule("googlevideo.com", "block")])), ["googlevideo.com"], "adresse annexe");
  assert.deepEqual(ids(m.rulesBlockingAllow("googlevideo.com", [rule("youtube.com", "block")])), ["youtube.com"]);
  // La règle sur EXACTEMENT ce nom est remplacée par l'enregistrement (même ligne) : pas un conflit.
  assert.deepEqual(m.rulesBlockingAllow("exemple.fr", [rule("exemple.fr", "block")]), []);
  assert.deepEqual(m.rulesBlockingAllow("exemple.fr", [rule("autre.fr", "block"), rule("exemple.fr", "allow")]), []);
});

// --- U6 : vues « moteurs » et « réseaux sociaux et vidéo » sur le journal non filtré ----------
test("U6 : recherche et filtre seulement en vue « Sites » ; remis à zéro pour « Moteurs » et « Réseaux sociaux et vidéo »", () => {
  assert.deepEqual(m.journalQueryFor("sites", "  exemple ", "blocked"), { query: "exemple", filter: "blocked" });
  assert.deepEqual(m.journalQueryFor("sites", "", "all"), { query: "", filter: "all" });
  for (const v of ["search", "socialVideo"]) {
    assert.deepEqual(m.journalQueryFor(v, "exemple", "blocked"), { query: "", filter: "all" }, v);
    assert.deepEqual(m.journalQueryFor(v, "", "allowed"), { query: "", filter: "all" }, v);
  }
});

// --- P14 : adresses inviolables que le téléphone laisse toujours passer -----------------------
test("P14 : isAlwaysAllowedSite distingue les adresses inviolables des adresses essentielles blocables", () => {
  assert.equal(m.isAlwaysAllowedSite("supabase.co", ["demo.supabase.co"]), true);
  assert.equal(m.isAlwaysAllowedSite("gstatic.com", ["connectivitycheck.gstatic.com"]), true);
  assert.equal(m.isAlwaysAllowedSite("ntp.org", ["pool.ntp.org"]), true);
  assert.equal(m.isAlwaysAllowedSite("google.com", ["time.google.com"]), true);
  // Essentielles mais blocables après confirmation (pas toujours autorisées).
  assert.equal(m.isAlwaysAllowedSite("google.com", ["www.google.com"]), false);
  assert.equal(m.isAlwaysAllowedSite("gstatic.com", ["fonts.gstatic.com"]), false);
  assert.equal(m.isAlwaysAllowedSite("impots.gouv.fr", ["impots.gouv.fr"]), false);
  assert.equal(m.isAlwaysAllowedSite("exemple.fr", ["www.exemple.fr"]), false);
});

// --- D02 : autorisations sur sous-domaine / ancien www. / annexe détectées avant blocage -------
test("D02 : allowingRulesFor et rulesAllowingBlock repèrent les sous-domaines, www. et annexes YouTube", () => {
  const ids = (rs) => rs.map((r) => r.id).sort();
  const rules = [
    rule("m.exemple.fr", "allow"),
    rule("www.exemple.fr", "allow"),
    rule("autre.fr", "allow"),
    rule("exemple.fr", "block"),
  ];
  assert.deepEqual(ids(m.allowingRulesFor("exemple.fr", ["m.exemple.fr", "www.exemple.fr"], rules)), ["m.exemple.fr", "www.exemple.fr"]);
  assert.deepEqual(ids(m.rulesAllowingBlock("exemple.fr", rules)), ["m.exemple.fr", "www.exemple.fr"]);
  assert.deepEqual(ids(m.rulesAllowingBlock("exemple.fr", [rule("exemple.fr", "allow")])), [],
    "règle exacte remplacée par l'upsert : pas un conflit");
  assert.deepEqual(ids(m.allowingRulesFor("youtube.com", ["www.youtube.com"], [rule("googlevideo.com", "allow")])), ["googlevideo.com"]);
  assert.deepEqual(ids(m.rulesAllowingBlock("youtube.com", [rule("googlevideo.com", "allow")])), ["googlevideo.com"],
    "adresse annexe sous youtube.com : conflit à retirer");
  // Autorisation sur un domaine parent plus large : PAS un conflit (la liste noire passe avant la liste blanche).
  assert.deepEqual(m.rulesAllowingBlock("chat.exemple.fr", [rule("exemple.fr", "allow")]), [],
    "autorisation du parent exemple.fr gardée lors du blocage de chat.exemple.fr");
  assert.deepEqual(m.rulesAllowingBlock("m.youtube.com", [rule("youtube.com", "allow")]), [],
    "autorisation du parent youtube.com gardée lors du blocage de m.youtube.com");
});

// --- D03 : honnêteté de la légende et de l'effet de la liste noire (fr.ts) ---------------------
test("D03 : légende et effet de liste noire sans promesse excessive", () => {
  const fr = readFileSync(join(root, "src/i18n/locales/fr.ts"), "utf8");
  const get = (k) => {
    const m1 = fr.match(new RegExp(`\\b${k}:\\s*"([^"]+)"`));
    assert.ok(m1, `clé ${k} présente dans fr.ts`);
    return m1[1];
  };
  const blockEffect = get("blockEffect");
  assert.doesNotMatch(blockEffect, /quoi qu[’']il arrive/i, "blockEffect ne doit pas promettre quoi qu'il arrive");
  assert.match(blockEffect, /toujours autorisées par le téléphone/i, "blockEffect rappelle l'exception du téléphone");

  const blDesc = get("legendBlacklistDesc");
  assert.doesNotMatch(blDesc, /quoi qu[’']il arrive/i, "legendBlacklistDesc ne doit pas promettre quoi qu'il arrive");
  assert.match(blDesc, /toujours autorisées par le téléphone/i, "legendBlacklistDesc rappelle l'exception du téléphone");

  const nwlDesc = get("legendNotWhitelistedDesc");
  assert.doesNotMatch(nwlDesc, /redevient accessible/i, "legendNotWhitelistedDesc ne doit pas promettre que le site redevient accessible");
  assert.match(nwlDesc, /catégories bloquées/i, "legendNotWhitelistedDesc rappelle les catégories bloquées");
});

if (failures.length) {
  console.error(`check:filter — ${failures.length} échec(s) :\n` + failures.map((f) => `  ✗ ${f}`).join("\n"));
  process.exit(1);
}
console.log(`check:filter — ${passed} tests passent.`);
