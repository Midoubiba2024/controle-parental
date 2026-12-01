#!/usr/bin/env node
/* =============================================================================
   LOT 13b — Tests de la logique PURE du filtrage (src/lib/filterJournal.ts).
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
const out = ts.transpileModule(readFileSync(join(root, "src/lib/filterJournal.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText;
if (/^\s*import\s/m.test(out)) throw new Error("filterJournal.ts doit rester pur (aucun import d'exécution).");
const dir = mkdtempSync(join(tmpdir(), "filter-"));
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
  assert.equal(m.siteOf("rr1---sn-xyz.googlevideo.com"), "googlevideo.com");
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
  assert.deepEqual(Object.keys(used[0]).sort(), ["blocked", "days", "key", "label", "lastAt", "opened", "safe"]);
});
test("vue « vidéo » : l'appli YouTube et ses adresses techniques comptent pour YouTube", () => {
  for (const h of ["www.youtube.com", "youtubei.googleapis.com", "rr1---sn-xyz.googlevideo.com", "youtu.be"]) {
    assert.equal(m.videoServiceOf(h)?.key, "youtube", h);
  }
  assert.equal(m.videoServiceOf("fonts.googleapis.com"), null);
  const used = m.videoServicesUsed([
    ev("youtubei.googleapis.com", "rewritten", at(2, 8)), ev("www.tiktok.com", "blocked", at(2, 9), "social"),
  ]);
  assert.deepEqual(used.map((u) => [u.key, u.blocked, u.safe]), [["tiktok", true, false], ["youtube", false, true]]);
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
test("catégories sans liste : annoncées comme telles", () => {
  assert.deepEqual([...m.CATEGORIES_WITHOUT_LIST].sort(), ["hate", "weapons"]);
});

if (failures.length) {
  console.error(`check:filter — ${failures.length} échec(s) :\n` + failures.map((f) => `  ✗ ${f}`).join("\n"));
  process.exit(1);
}
console.log(`check:filter — ${passed} tests passent.`);
