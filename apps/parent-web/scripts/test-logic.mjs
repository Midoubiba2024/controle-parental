#!/usr/bin/env node
/* =============================================================================
   LOT 15 — Tests de la logique PURE de la console (exécutés en CI :
   npm run test:logic). Sans dépendance : les modules .ts sont transpilés avec le
   compilateur TypeScript du projet (comme check-i18n), puis testés avec
   node:test. Compatible Node 20 (pas de « type stripping »).

   Contrôles croisés console ↔ serveur (supabase/migrations) :
     * LEGAL_VERSION (console) = app.legal_version() (dernière migration qui la définit) ;
     * chaque action écrite au journal par une migration a un libellé français ;
     * chaque code d'erreur des RPC du LOT 15 est traduit (src/i18n/errors.ts) ;
     * normalisation des codes identique à app.pairing_code_normalize.
   ============================================================================= */
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { ANDROID_NOTICES, LEGAL_DIR, LEGAL_FILES, childNoticeVersion, legalVersion, renderAndroidNotices, renderMarkdown, versionOf } from "./export-legal.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = join(root, "../../supabase/migrations");
const work = mkdtempSync(join(tmpdir(), "logic-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

/** Transpile un module .ts PUR (imports de types seulement) et l'importe. */
async function load(rel) {
  const src = readFileSync(join(root, rel), "utf8");
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  if (/^\s*import\s(?!type)/m.test(out)) throw new Error(`${rel} n'est pas pur (import à l'exécution)`);
  const file = join(work, rel.replace(/[\\/]/g, "_").replace(/\.tsx?$/, ".mjs"));
  writeFileSync(file, out);
  return import(pathToFileURL(file).href);
}

const L = await load("src/lib/accountLogic.ts");
const PS = await load("src/lib/pushSupport.ts");
const X = await load("src/lib/exportHtml.ts");
const P = await load("src/lib/legalParse.ts");
const fr = (await load("src/i18n/locales/fr.ts")).default;
const migrations = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()
  .map((f) => ({ f, sql: readFileSync(join(migrationsDir, f), "utf8") }));
const lot15 = migrations.filter((m) => /^00(4[5-9]|5[0-4])_/.test(m.f));
const day = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d, 12); };

test("mot de passe : longueur, confirmation, différent de l'e-mail", () => {
  assert.equal(L.PASSWORD_MIN, 10);
  assert.equal(L.passwordIssue("court"), "tooShort");
  assert.equal(L.passwordIssue("une phrase longue", "autre chose"), "mismatch");
  assert.equal(L.passwordIssue("parent@exemple.fr", "parent@exemple.fr", "Parent@Exemple.fr"), "sameAsEmail");
  assert.equal(L.passwordIssue("une phrase longue", "une phrase longue", "parent@exemple.fr"), null);
  assert.equal(L.passwordIssue("une phrase longue"), null, "sans confirmation (formulaire à un champ)");
});

test("code à 6 chiffres", () => {
  assert.equal(L.normalizeTotp(" 12 34-56 7"), "123456");
  assert.ok(L.isTotp("012345"));
  assert.ok(!L.isTotp("12345"));
  assert.ok(!L.isTotp("12345a"));
});

test("codes de 10 caractères : même normalisation que le serveur", () => {
  assert.equal(L.normalizeCode("oa-Ib OC-lD 2e"), "0A1B0C1D2E");
  // Lien d'invitation : relu à l'identique, rien d'autre n'est pris pour une invitation.
  const lien = L.inviteUrl("https://exemple.fr/app/", { code: "7KQ2M-X9D4F", email: "parent2+famille@exemple.fr" });
  assert.equal(new URL(lien).search, "", "code et adresse dans le fragment, jamais envoyés au serveur");
  assert.deepEqual(L.parseInviteLink(new URL(lien).hash), { code: "7KQ2MX9D4F", email: "parent2+famille@exemple.fr" });
  assert.deepEqual(L.parseInviteLink("#invitation=7KQ2MX9D4F&adresse=pas-une-adresse"), { code: "7KQ2MX9D4F", email: "" });
  for (const h of ["", "#", "#invitation=trop-court", "#access_token=abc&refresh_token=def"]) assert.equal(L.parseInviteLink(h), null, h);
  assert.equal(L.normalizeCode("7kq2m x9d4f"), "7KQ2MX9D4F");
  assert.equal(L.normalizeCode("7KQ2M–X9D4F"), "7KQ2MX9D4F", "tiret demi-cadratin");
  assert.equal(L.normalizeCode("7KQ2M​X9D4F"), "7KQ2MX9D4F", "espace de largeur nulle");
  assert.ok(L.isCode("7KQ2MX9D4F"));
  assert.ok(!L.isCode("7KQ2MX9D4U"), "U n'appartient pas à l'alphabet de Crockford");
  assert.ok(!L.isCode("7KQ2MX9D4"), "9 caractères");
  assert.ok(!L.isCode("7KQ2MX9D4FF"), "11 caractères");
  assert.equal(L.formatCode("7kq2mx9d4f"), "7KQ2M-X9D4F");
  assert.equal(L.formatCode("ABC"), "ABC");
  // Le serveur normalise avec ce même jeu de caractères (0031).
  const sql = migrations.find((m) => m.f.startsWith("0031")).sql;
  assert.match(sql, /translate\(\s*upper\(regexp_replace\(p_code,\s*'\[\[:space:\]\\u00A0\\u2007\\u200B-\\u200D\\u202F\\u2060\\uFEFF\\u2010-\\u2015\\u2212\\uFE58\\uFE63\\uFF0D-\]'/);
  assert.match(sql, /'OIL', '011'/);
});

test("retour d'un lien reçu par e-mail", () => {
  assert.deepEqual(L.parseAuthCallback("#access_token=x&refresh_token=y&type=recovery"), { kind: "recovery" });
  assert.deepEqual(L.parseAuthCallback("#error=access_denied&error_code=otp_expired&error_description=Email+link"), { kind: "error", code: "otp_expired" });
  assert.deepEqual(L.parseAuthCallback("", "?error=server_error"), { kind: "error", code: "server_error" });
  assert.deepEqual(L.parseAuthCallback("", "?code=abc&type=recovery"), { kind: "recovery" });
  assert.deepEqual(L.parseAuthCallback("#access_token=x&type=signup"), { kind: "none" });
  assert.deepEqual(L.parseAuthCallback(""), { kind: "none" });
  // Changement d'adresse e-mail : un lien à chaque adresse.
  assert.deepEqual(L.parseAuthCallback("#message=Confirmation+link+accepted.+Please+proceed+to+confirm+link+sent+to+the+other+email"), { kind: "email_change_partial" });
  assert.deepEqual(L.parseAuthCallback("#access_token=x&refresh_token=y&type=email_change"), { kind: "email_change" });
  assert.deepEqual(L.parseAuthCallback("#error=access_denied&error_code=otp_expired&message=x"), { kind: "error", code: "otp_expired" });
});

test("adresse de retour : chemin relatif de GitHub Pages conservé, sans fragment", () => {
  assert.equal(L.appBaseUrl({ origin: "https://famille.github.io", pathname: "/controle-parental/" }), "https://famille.github.io/controle-parental/");
  assert.equal(L.appBaseUrl({ origin: "http://localhost:5173", pathname: "/" }), "http://localhost:5173/");
});

test("âge : calcul à la date du jour, tranches identiques au serveur (0047)", () => {
  const today = day("2026-12-01");
  assert.equal(L.ageYears("2016-12-01", today), 10);
  assert.equal(L.ageYears("2016-12-02", today), 9, "anniversaire demain");
  assert.equal(L.ageYears("2027-01-01", today), null, "date future");
  assert.equal(L.ageYears("2026-02-30", today), null, "date impossible");
  assert.equal(L.ageYears(null, today), null);
  assert.equal(L.ageProfileFor("2015-12-02", today), "young_child", "10 ans la veille des 11 ans");
  assert.equal(L.ageProfileFor("2015-12-01", today), "preteen", "11 ans le jour même");
  assert.equal(L.ageProfileFor("2011-12-02", today), "preteen", "14 ans");
  assert.equal(L.ageProfileFor("2011-12-01", today), "teen", "15 ans");
  assert.equal(L.ageProfileFor(null, today), "young_child", "sans date : profil le plus encadré");
  const sql = lot15.find((m) => m.f.startsWith("0047")).sql;
  assert.match(sql, /< 11 then 'young_child'/);
  assert.match(sql, /< 15 then 'preteen'/);
});

test("date de naissance : contrôles de saisie", () => {
  const today = day("2026-12-01");
  assert.equal(L.birthIssue("", today), "missing");
  assert.equal(L.birthIssue("2020-13-01", today), "invalid");
  assert.equal(L.birthIssue("2027-01-01", today), "future");
  assert.equal(L.birthIssue("2008-12-01", today), "adult");
  assert.equal(L.birthIssue("2008-12-02", today), null, "17 ans et 364 jours");
});

test("date des 18 ans (29 février compris)", () => {
  assert.equal(L.majorityDate("2010-06-15"), "2028-06-15");
  assert.equal(L.majorityDate("2008-02-29"), "2026-03-01", "même règle que app.majority_date");
  assert.equal(L.majorityDate("2012-02-29"), "2030-03-01");
  assert.equal(L.majorityDate("2004-02-29"), "2022-03-01");
  assert.equal(L.majorityDate("2002-02-28"), "2020-02-28");
  assert.equal(L.majorityDate("2014-02-29"), null, "date impossible");
});

test("assistant : rien d'intrusif coché d'avance", () => {
  const s = L.defaultSetup();
  assert.equal(s.location, "off");
  assert.equal(s.geofence_alerts, false);
  assert.equal(s.screen_time_minutes, null);
  assert.deepEqual(L.setupPayload(s), { filtering: true, location: "off", geofence_alerts: false });
  assert.deepEqual(L.setupPayload({ ...s, screen_time_minutes: 89.6, location: "on_demand" }),
    { filtering: true, location: "on_demand", geofence_alerts: false, screen_time_minutes: 90 });
  assert.ok(["young_child", "preteen", "teen"].every((p) => L.suggestedScreenMinutes(p) > 0));
  // Le serveur refuse le suivi régulier depuis l'assistant (0048).
  assert.match(lot15.find((m) => m.f.startsWith("0048")).sql, /v_loc not in \('off', 'on_demand'\)/);
});

test("suppression du compte : décisions exigées famille par famille", () => {
  const adults = [{ user_id: "u2", role: "parent", display_name: "Papa", email: "parent2@exemple.fr" }];
  const fams = [
    { family_id: "f1", name: "DURAND", role: "owner", children: 1, sole_owner: true, sole_adult: false, other_adults: adults },
    { family_id: "f2", name: "Seul", role: "owner", children: 2, sole_owner: true, sole_adult: true, other_adults: [] },
    { family_id: "f3", name: "Amis", role: "parent", children: 1, sole_owner: false, sole_adult: false, other_adults: [] },
  ];
  assert.equal(L.deletionOutcome(fams[0]), "decision_needed");
  assert.equal(L.deletionOutcome(fams[1]), "family_deleted");
  assert.equal(L.deletionOutcome(fams[2]), "leave");
  assert.equal(L.buildDeletionDecisions(fams, {}), null, "décision manquante");
  assert.equal(L.buildDeletionDecisions(fams, { f1: { action: "transfer", new_owner: "inconnu" } }), null, "transfert à un non-membre");
  assert.deepEqual(L.buildDeletionDecisions(fams, { f1: { action: "transfer", new_owner: "u2" } }), [
    { family_id: "f1", action: "transfer", new_owner: "u2" },
    { family_id: "f2", action: "delete" },
  ]);
  assert.deepEqual(L.buildDeletionDecisions(fams, { f1: { action: "delete" } })?.map((d) => d.action), ["delete", "delete"]);
  assert.deepEqual(L.buildDeletionDecisions([], {}), []);
});

test("pages sensibles signalées au journal", () => {
  assert.equal(L.sensitiveViewFor("location"), "location_map");
  assert.equal(L.sensitiveViewFor("security"), "location_map");
  assert.equal(L.sensitiveViewFor("filter"), "web_history");
  assert.equal(L.sensitiveViewFor("wellbeing"), "wellbeing_alerts");
  assert.equal(L.sensitiveViewFor("calls"), "call_log");
  assert.equal(L.sensitiveViewFor("overview"), null);
  const sql = lot15.find((m) => m.f.startsWith("0049")).sql;
  for (const w of ["location_map", "web_history", "wellbeing_alerts", "call_log"]) assert.ok(sql.includes(`'${w}'`), w);
});

test("export lisible : tout est échappé, colonnes techniques masquées, volume borné", () => {
  const labels = {
    title: "Données de <b>Léa</b>", generated: "g", intro: "i", empty: "vide", yes: "oui", no: "non", lang: "fr",
    rows: (n) => `${n} lignes`, truncated: (a, b) => `${a}/${b}`,
    section: (k) => (k === "ignoree" ? null : `S:${k}`), column: (k) => (k === "masquee" ? null : `C:${k}`),
    date: () => "DATE",
  };
  const html = X.renderExportHtml({
    export_metadata: { secret: "x" }, family: { name: "x" },
    child: { id: "c", display_name: "<img src=x onerror=alert(1)>", birth_date: "2016-03-14", user_id: "u", masquee: "m" },
    messages: [{ body: "\"'&<>", created_at: "2026-11-30T10:00:00Z", flag: true }],
    location_fixes: Array.from({ length: X.MAX_ROWS + 3 }, (_, i) => ({ latitude: i })),
    vide: [], ignoree: [{ a: 1 }],
  }, labels);
  assert.ok(!html.includes("<img"), "balise injectée échappée");
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(html.includes("&quot;&#39;&amp;&lt;&gt;"));
  assert.ok(html.includes("Données de &lt;b&gt;Léa&lt;/b&gt;"));
  assert.ok(!html.includes("C:id<") && !html.includes("C:user_id") && !html.includes("C:masquee"), "colonnes techniques masquées");
  assert.ok(html.includes("DATE") && html.includes(">oui<"));
  assert.ok(html.includes(`${X.MAX_ROWS}/${X.MAX_ROWS + 3}`), "troncature annoncée");
  assert.ok(html.includes("S:vide") && html.includes(">vide<"));
  assert.ok(!html.includes("S:ignoree") && !html.includes("S:export_metadata") && !html.includes("S:family"));
});

test("export : chaque rubrique renvoyée par le serveur a un titre dans la version lisible", () => {
  const sql = lot15.find((m) => m.f.startsWith("0051")).sql;
  const body = sql.slice(sql.indexOf("create or replace function public.export_child_data"));
  const keys = [...body.slice(0, body.indexOf("return v_out;")).matchAll(/^\s+'([a-z_]+)',\s*(?:\(|app\.)/gm)].map((m) => m[1]);
  assert.ok(keys.includes("parent_alerts") && keys.includes("child") && keys.length > 30, `rubriques lues : ${keys.join(", ")}`);
  const sections = fr.views.privacy.exportReadable.sections;
  const missing = keys.filter((k) => !["export_metadata", "family"].includes(k) && !sections[k]);
  assert.deepEqual(missing, [], `rubriques sans titre (affichées avec leur code) : ${missing.join(", ")}`);
});

test("export : chaque partie du registre app.rgpd_export_parts a un titre dans la version lisible", () => {
  // LOT 17 — registre d'export : chaque lot y ENREGISTRE ses rubriques (migrations).
  const all = migrations.map((m) => m.sql).join("\n");
  const keys = new Set();
  for (const ins of all.matchAll(/insert into app\.rgpd_export_parts\s*\([^)]*\)\s*values([\s\S]*?)on conflict/g)) {
    for (const k of ins[1].matchAll(/\(\s*'([a-z][a-z0-9_]*)'\s*,\s*'app\./g)) keys.add(k[1]);
  }
  assert.ok(keys.has("report_settings") && keys.has("device_report_state"), `parties lues : ${[...keys].join(", ")}`);
  const sections = fr.views.privacy.exportReadable.sections;
  const missing = [...keys].filter((k) => !sections[k]);
  assert.deepEqual(missing, [], `parties du registre sans titre : ${missing.join(", ")}`);
});

test("textes légaux : paragraphes et puces", () => {
  assert.deepEqual(P.parseLegalBody("Intro.\n\n• un\n• deux\nSuite."), [
    { kind: "p", text: "Intro." }, { kind: "ul", items: ["un", "deux"] }, { kind: "p", text: "Suite." },
  ]);
  for (const doc of ["policy", "child6", "child11"]) {
    for (const [k, v] of Object.entries(fr.legal[doc])) {
      if (k === "title") continue;
      assert.ok(v.title && P.parseLegalBody(v.body).length > 0, `${doc}.${k}`);
    }
  }
});

test("version des textes : console = serveur", () => {
  const legal = readFileSync(join(root, "src/lib/legal.ts"), "utf8");
  const client = legal.match(/LEGAL_VERSION = "([^"]+)"/)?.[1];
  // Dernière migration qui (re)définit app.legal_version() : c'est elle qui fait foi.
  const defs = migrations.filter((m) => /function app\.legal_version\(\)/.test(m.sql));
  const server = defs.at(-1)?.sql.match(/function app\.legal_version\(\)[\s\S]*?select '([^']+)'::text; \$\$;/)?.[1];
  assert.ok(client && server);
  assert.equal(client, server);
});

test("attestation : version à deux niveaux, console = serveur (LOT 26)", () => {
  // Une montée de version des textes réaffiche l'encadré (relecture), mais seule la version
  // de BASE conditionne l'existant : la console et la DERNIÈRE définition serveur appliquent
  // la même règle (app.legal_version_ok), et la base console = la base serveur.
  const legal = readFileSync(join(root, "src/lib/legal.ts"), "utf8");
  const family = readFileSync(join(root, "src/lib/family.ts"), "utf8");
  const fn = family.slice(family.indexOf("export async function attestedChildIds"));
  const body0 = fn.slice(0, fn.indexOf("\n}\n"));
  assert.match(body0, /legalVersionOk\(r\.version\)/, "valid : version de base ou plus récente");
  assert.match(body0, /r\.version === LEGAL_VERSION/, "current : version en vigueur");
  const defs = migrations.filter((m) => /function app\.has_parental_attestation\(/.test(m.sql));
  const last = defs.at(-1)?.sql ?? "";
  const body = last.slice(last.lastIndexOf("create or replace function app.has_parental_attestation("));
  assert.equal((body.slice(0, body.indexOf("$$;")).match(/app\.legal_version_ok\(c\.version\)/g) ?? []).length, 2,
    "app.has_parental_attestation doit exiger une version valable pour les deux accords");
  const baseDefs = migrations.filter((m) => /function app\.legal_base_version\(\)/.test(m.sql));
  const base = baseDefs.at(-1)?.sql.match(/function app\.legal_base_version\(\)[\s\S]*?select '([^']+)'::text; \$\$;/)?.[1];
  assert.equal(legal.match(/LEGAL_BASE_VERSION = "([^"]+)"/)?.[1], base, "LEGAL_BASE_VERSION = app.legal_base_version()");
  // L'attestation envoyée porte bien la version en vigueur.
  assert.match(legal, /version: LEGAL_VERSION/);
});

test("attestation par niveaux : CallMeBot et Telegram gardent chacun leur version minimale (LOTS 28 et 38)", () => {
  // Monter la version des textes ne doit couper NI l'existant, NI CallMeBot, NI Telegram :
  // la DERNIÈRE définition serveur de chaque prédicat porte sa propre version minimale,
  // et la console connaît les mêmes valeurs.
  const legal = readFileSync(join(root, "src/lib/legal.ts"), "utf8");
  const lastDef = (fn) => {
    const m = migrations.filter((x) => new RegExp(`function ${fn.replace(/\./g, "\\.")}\\(`).test(x.sql)).at(-1)?.sql ?? "";
    const b = m.slice(m.lastIndexOf(`create or replace function ${fn}(`));
    return b.slice(0, b.indexOf("$$;"));
  };
  const version = (fn) => lastDef(fn).match(/select '([^']+)'::text;/)?.[1];
  assert.match(lastDef("app.has_current_attestation"), /app\.has_attestation_since\(p_child, app\.legal_callmebot_version\(\)\)/,
    "CallMeBot : version minimale propre, jamais « la version en vigueur »");
  assert.match(lastDef("app.has_telegram_attestation"), /app\.has_attestation_since\(p_child, app\.legal_telegram_version\(\)\)/);
  assert.equal((lastDef("app.has_attestation_since").match(/app\.legal_version_ok\(c\.version\) and c\.version >= p_min/g) ?? []).length, 2);
  assert.equal(legal.match(/LEGAL_CALLMEBOT_VERSION = "([^"]+)"/)?.[1], version("app.legal_callmebot_version"));
  assert.equal(legal.match(/LEGAL_TELEGRAM_VERSION = "([^"]+)"/)?.[1], version("app.legal_telegram_version"));
  assert.deepEqual([version("app.legal_callmebot_version"), version("app.legal_telegram_version")], ["2026-12-11", "2026-12-12"],
    "les monter arrêterait des alertes SOS déjà actives, jusqu'à une nouvelle attestation du parent");
  assert.ok(version("app.legal_telegram_version") < version("app.legal_version"));
});

test("journal : chaque action écrite par le serveur a un libellé français", () => {
  const all = migrations.map((m) => m.sql).join("\n");
  const actions = new Set();
  // app.audit(..., 'x.y', ...), app.audit_system(..., 'x.y', ...), app.audit_account('x.y')
  for (const m of all.matchAll(/app\.audit(?:_system|_account)?\(\s*[^,']*?,?\s*'([a-z_]+\.[a-z_]+)'/g)) actions.add(m[1]);
  for (const m of all.matchAll(/app\.audit_account\('([a-z_]+\.[a-z_]+)'/g)) actions.add(m[1]);
  // insertions directes : values (…, 'x.y', …) dans audit_log
  for (const m of all.matchAll(/insert into public\.audit_log[^;]*?values\s*\([^;]*?'([a-z_]+\.[a-z_]+)'/g)) actions.add(m[1]);
  // action calculée : case when … then 'member.left' else 'member.removed'
  for (const m of all.matchAll(/then '((?:member|view|command)\.[a-z_]+)' else '([a-z_]+\.[a-z_]+)'/g)) { actions.add(m[1]); actions.add(m[2]); }
  // command.<type> : chaque valeur de app.command_type
  for (const m of all.matchAll(/command_type as enum \(([^)]+)\)/g)) for (const v of m[1].matchAll(/'([a-z_]+)'/g)) actions.add(`command.${v[1]}`);
  for (const m of all.matchAll(/alter type app\.command_type add value if not exists '([a-z_]+)'/g)) actions.add(`command.${m[1]}`);
  actions.add("command.cancelled");
  // view.<page>
  for (const w of ["location_map", "web_history", "wellbeing_alerts", "call_log"]) actions.add(`view.${w}`);
  // <table>.insert|update|delete pour chaque table branchée sur app.log_rule_change
  for (const m of all.matchAll(/on public\.([a-z_]+)\s+for each row execute function app\.(?:log_rule_change|log_schedule_change)/g)) {
    for (const op of ["insert", "update", "delete"]) actions.add(`${m[1]}.${op}`);
  }
  assert.ok(actions.size > 40, `actions détectées : ${actions.size}`);
  const labels = readFileSync(join(root, "src/lib/labels.ts"), "utf8");
  const missing = [...actions].map((a) => a.replace(/\./g, "_"))
    .filter((k) => !fr.audit.actions[k] || !labels.includes(`"${k}"`));
  assert.deepEqual(missing, [], `actions sans libellé : ${missing.join(", ")}`);
});

test("erreurs des RPC du LOT 15 : toutes traduites", () => {
  const errors = readFileSync(join(root, "src/i18n/errors.ts"), "utf8");
  const sql = lot15.map((m) => m.sql).join("\n");
  const raised = new Set([...sql.matchAll(/raise exception '([a-z_]+)'/g)].map((m) => m[1]));
  // Erreurs RENVOYÉES par les RPC à compteur : traduites par lib/family.ts et lib/account.ts.
  const returned = new Set([...sql.matchAll(/'error', '([a-z_]+)'/g)].map((m) => m[1]));
  const family = readFileSync(join(root, "src/lib/family.ts"), "utf8");
  const account = readFileSync(join(root, "src/lib/account.ts"), "utf8");
  const missingRaised = [...raised].filter((c) => !new RegExp(`\\b${c}:`).test(errors));
  assert.deepEqual(missingRaised, [], `codes levés non traduits : ${missingRaised.join(", ")}`);
  const missingReturned = [...returned].filter((c) =>
    !new RegExp(`\\b${c}:`).test(errors) && !family.includes(`"${c}"`) && !account.includes(`"${c}"`));
  assert.deepEqual(missingReturned, [], `codes renvoyés non traduits : ${missingReturned.join(", ")}`);
  for (const k of errors.matchAll(/"errors\.([A-Za-z0-9]+)"/g)) assert.ok(fr.errors[k[1]], `errors.${k[1]} absent du catalogue`);
});

test("docs/legal/ = textes affichés par la console (une seule source)", () => {
  for (const [doc, file] of Object.entries(LEGAL_FILES)) {
    const expected = renderMarkdown(doc, fr, versionOf(doc));
    let actual = "";
    try { actual = readFileSync(join(LEGAL_DIR, file), "utf8"); } catch { /* absent */ }
    assert.equal(actual, expected, `docs/legal/${file} n'est plus à jour : npm run legal:export`);
  }
});

test("LOT 21 — notices embarquées dans l'app enfant = docs/legal (même texte, même version)", () => {
  let actual = "";
  try { actual = readFileSync(ANDROID_NOTICES, "utf8"); } catch { /* absent */ }
  assert.equal(actual, renderAndroidNotices(fr, childNoticeVersion()),
    "apps/child-android/app/src/main/res/values/notices_enfant.xml n'est plus à jour : npm run legal:export");
});

test("LOT 21 — version des notices enfant : jamais antérieure à celle des textes du parent", () => {
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(childNoticeVersion()), childNoticeVersion());
  assert.ok(childNoticeVersion() >= legalVersion(), `CHILD_NOTICE_VERSION ${childNoticeVersion()} < LEGAL_VERSION ${legalVersion()}`);
});

test("Lot B0 — parité exacte des versions de textes entre serveur, application parent et application enfant", () => {
  const xml = readFileSync(ANDROID_NOTICES, "utf8");
  const androidVersion = xml.match(/name="notice_version"[^>]*>([^<]+)</)?.[1];
  const latestLegal = migrations.filter((m) => /function app\.legal_version\(\)/.test(m.sql)).at(-1)
    ?.sql.match(/function app\.legal_version\(\)[\s\S]*?'(\d{4}-\d{2}-\d{2})'/)?.[1];
  const latestCalls = migrations.filter((m) => /function app\.legal_calls_version\(\)/.test(m.sql)).at(-1)
    ?.sql.match(/function app\.legal_calls_version\(\)[\s\S]*?'(\d{4}-\d{2}-\d{2})'/)?.[1];
  assert.equal(legalVersion(), latestLegal, "LEGAL_VERSION ≠ app.legal_version()");
  assert.equal(childNoticeVersion(), legalVersion(), "CHILD_NOTICE_VERSION ≠ LEGAL_VERSION");
  assert.equal(androidVersion, childNoticeVersion(), "notices_enfant.xml notice_version ≠ CHILD_NOTICE_VERSION");
  // En 0117 les deux versions devaient coïncider. La photo ne doit pas relever le seuil des appels.
  const lotB = migrations.find(m => m.sql.includes("Lot B (B0) — Textes légaux")).sql;
  const initial = fn => lotB.split("function app." + fn + "()")[1].match(/select '([^']+)'::text/)[1];
  assert.equal(initial("legal_calls_version"), initial("legal_version"));
  assert.equal(latestCalls, initial("legal_calls_version"));
  assert.equal(latestCalls, "2026-12-29");
  assert.ok(latestLegal >= "2027-01-02");
  for (const section of [fr.legal.child6, fr.legal.child11, fr.legal.policy]) {
    assert.match(JSON.stringify(section), /photo.*(?:profil|lieu)/i);
  }
});

test("LOT 21 — bandeau « heure changée » : un décalage depuis l'appairage, jamais « l'heure réelle »", () => {
  // Relecture (constats 6 et 15) : la valeur est un décalage NET depuis l'heure affichée à
  // l'appairage ; remettre l'heure automatique ne la fait pas forcément disparaître.
  for (const k of ["ahead", "behind"]) {
    const texte = fr.dashboard.clockShift[k];
    assert.match(texte, /[Dd]epuis l’appairage/, k);
    assert.doesNotMatch(texte, /heure réelle|heure automatique|fait disparaître/, k);
  }
  // Constat 16 : relevés lus dans l'ordre d'arrivée (heure du serveur), pas celui du téléphone.
  const obs = readFileSync(new URL("../src/lib/observation.ts", import.meta.url), "utf8");
  assert.match(obs, /from\("device_status"\)[\s\S]{0,120}\.order\("created_at"/);
});

test("LOT 21 — phrases de transparence figées (une fusion ne doit pas les perdre)", () => {
  const child6 = Object.values(fr.legal.child6).map((x) => x.body ?? "").join(" ");
  const child11 = Object.values(fr.legal.child11).map((x) => x.body ?? "").join(" ");
  const policy = Object.values(fr.legal.policy).map((x) => x.body ?? "").join(" ");
  assert.match(child6, /Quand ils demandent où tu es, ton appareil te le dit/, "notice 6-10 ans : demande de position notifiée");
  assert.match(child11, /une notification te le dit/, "notice 11 ans et plus : demande de position notifiée");
  assert.match(child6, /heure de ton appareil a été changée/, "notice 6-10 ans : écart d'heure");
  assert.match(child11, /son heure a été changée/, "notice 11 ans et plus : écart d'heure");
  assert.match(policy, /heure du téléphone a été changée/, "politique : écart d'heure enregistré");
});

test("LOT 21 — ce qu'une action du parent laisse deviner pendant un appel est dit à l'enfant", () => {
  // Sonnerie ou verrouillage pendant un appel : le parent voit « occupé » (ring_in_call,
  // lock_in_call) ; l'enfant le sait, et sait que ni l'interlocuteur ni le contenu ne sont vus.
  const textes = {
    "notice 6-10 ans": Object.values(fr.legal.child6).map((s) => s.body ?? "").join(" "),
    "notice 11 ans et plus": Object.values(fr.legal.child11).map((s) => s.body ?? "").join(" "),
    "carte « Vous voyez » (see.messages)": fr.views.overview.transparency.see.messages,
  };
  for (const [ou, texte] of Object.entries(textes)) {
    assert.match(texte, /occupé/, `${ou} : « occupé » absent`);
    assert.match(texte, /jamais avec qui/, `${ou} : « jamais avec qui » absent`);
  }
});

test("notifications : Mode Isolement de l'iPhone reconnu (LOT 25)", () => {
  const ios17 = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
  const ios18 = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
  const ios16_3 = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile/15E148 Safari/604.1";
  const ipad = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
  const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
  const env = (userAgent, o = {}) => ({ userAgent, maxTouchPoints: 5, standalone: false, hasServiceWorker: true, hasPushManager: true, hasNotification: true, ...o });
  for (const ua of [ios17, ios18]) {
    // Service workers absents : Mode Isolement, console installée ou non.
    assert.equal(PS.detectPushSupport(env(ua, { hasServiceWorker: false, standalone: true, hasPushManager: false, hasNotification: false })), "lockdown_suspected");
    assert.equal(PS.detectPushSupport(env(ua, { hasServiceWorker: false, standalone: false })), "lockdown_suspected");
    // Service workers présents : les cas habituels.
    assert.equal(PS.detectPushSupport(env(ua, { standalone: true })), "ok");
    assert.equal(PS.detectPushSupport(env(ua, { standalone: false })), "ios-needs-install");
  }
  assert.deepEqual(PS.iosVersion(ios17), [17, 5]);
  assert.deepEqual(PS.iosVersion(ios18), [18, 1]);
  // iPadOS (agent de Mac, écran tactile) : même règle.
  assert.equal(PS.detectPushSupport(env(ipad, { hasServiceWorker: false })), "lockdown_suspected");
  // iOS ancien, dans Safari : pas de conclusion hâtive (il faut d'abord installer la console).
  assert.equal(PS.detectPushSupport(env(ios16_3, { hasServiceWorker: false })), "ios-needs-install");
  // Autres navigateurs : message « unsupported » inchangé ; un Mac sans écran tactile n'est pas un iPad.
  assert.equal(PS.detectPushSupport(env(chrome, { maxTouchPoints: 0, hasServiceWorker: false })), "unsupported");
  assert.equal(PS.detectPushSupport(env(ipad, { maxTouchPoints: 0, hasServiceWorker: false })), "unsupported");
  assert.equal(PS.detectPushSupport(env(chrome, { maxTouchPoints: 0 })), "ok");
});

// --- LOT 24 — appareils d'un enfant distinguables (incident du 10/12/2026) ---------------
const DL = await load("src/lib/deviceList.ts");
test("LOT 24 — deux téléphones du même modèle : dernier signe, présence, homonymes, ordre", () => {
  const now = Date.parse("2026-12-10T21:42:00Z");
  const dev = (id, enrolled, seen, revoked = null) => ({ id, family_id: "f", child_id: "c", platform: "android", mode: "standard",
    label: null, model: "SM-E2E01", enrolled_at: enrolled, last_seen_at: seen, revoked_at: revoked });
  const ancien = dev("ancien", "2026-12-08T19:00:00Z", "2026-12-08T18:12:00Z");
  const nouveau = dev("nouveau", "2026-12-10T20:24:00Z", "2026-12-10T21:41:00Z");
  const rows = DL.deviceRows([ancien, nouveau], new Map(), now, (d) => d.label ?? d.model ?? d.platform);
  assert.deepEqual(rows.map((r) => r.device.id), ["nouveau", "ancien"], "l'appareil actif d'abord, le muet en bas");
  assert.deepEqual(rows.map((r) => r.presence), ["active", "silent"]);
  assert.ok(rows.every((r) => r.sameName), "même nom : suffixe « appairé le … » sur les deux");
  assert.equal(rows[0].lastSign, "2026-12-10T21:41:00Z");
  assert.equal(rows[1].lastSign, "2026-12-08T19:00:00Z", "dernier signe : le plus récent de l'appairage et des relèves");
  assert.equal(rows[1].suggestRemoval, true, "muet depuis plus de 24 h : retrait proposé");
  assert.equal(rows[0].suggestRemoval, false);
  // Retirer le téléphone en service : avertissement, l'autre est proposé à la place.
  assert.equal(DL.revokeWarning(rows[0], rows, now)?.device.id, "ancien");
  assert.equal(DL.revokeWarning(rows[1], rows, now), null, "retirer le muet : aucun avertissement");
});

test("LOT 24 — compte rendu récent, appareils retirés, seuils", () => {
  const now = Date.parse("2026-12-10T21:42:00Z");
  const d = { id: "a", family_id: "f", child_id: "c", platform: "android", mode: "standard", label: "Tablette", model: null,
    enrolled_at: "2026-12-01T10:00:00Z", last_seen_at: "2026-12-10T19:00:00Z", revoked_at: null };
  const r = DL.deviceRows([d], new Map([["a", "2026-12-10T21:30:00Z"]]), now, (x) => x.label ?? x.model ?? x.platform)[0];
  assert.equal(r.presence, "active", "un compte rendu de mise à jour récent compte comme signe de vie");
  assert.equal(r.sameName, false);
  const rev = DL.deviceRows([{ ...d, revoked_at: "2026-12-09T10:00:00Z" }, { ...d, id: "b" }], new Map(), now, () => "X");
  assert.equal(rev.at(-1).presence, "revoked", "les appareils retirés en dernier");
  assert.equal(DL.ACTIVE_WITHIN_MS, 30 * 60_000);
  assert.equal(DL.SILENT_SUGGEST_AFTER_MS, 24 * 3_600_000, "même seuil que l'alerte « appareil silencieux » (24 h)");
  assert.equal(DL.IN_SERVICE_WITHIN_MS, 10 * 60_000);
  // Aucun autre appareil muet : pas d'avertissement.
  const seul = DL.deviceRows([{ ...d, last_seen_at: "2026-12-10T21:40:00Z" }], new Map(), now, () => "X");
  assert.equal(DL.revokeWarning(seul[0], seul, now), null);
});

// --- Lot B3 (Point B) — découpage par lots pour la purge avant suppression enfant/famille ---
const ATT = await load("src/lib/attachmentPurge.ts");
test("Lot B3 (Point B) — découpage par lots pour la purge avant suppression enfant/famille", () => {
  const paths = Array.from({ length: 120 }, (_, i) => `f/c/${i}.jpg`);
  const chunks = ATT.chunkStoragePaths(paths, 50);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 50);
  assert.equal(chunks[1].length, 50);
  assert.equal(chunks[2].length, 20);
  assert.deepEqual(ATT.chunkStoragePaths([], 50), []);
});

test("Lot B3 (Point D) — memo.m4a sans type MIME + variantes audio envoyés avec le bon Content-Type", async () => {
  assert.equal(ATT.normalizeAttachmentMime("audio/x-wav"), "audio/wav");
  assert.equal(ATT.normalizeAttachmentMime("audio/m4a"), "audio/mp4");
  assert.equal(ATT.normalizeAttachmentMime("audio/mp4a-latm"), "audio/mp4");
  assert.equal(ATT.normalizeAttachmentMime("application/ogg"), "audio/ogg");
  assert.equal(ATT.normalizeAttachmentMime("  AUDIO/MP4  "), "audio/mp4");

  // Un File sans type (ex. .m4a sur PC) part en application/octet-stream dans FormData si on ne reconstruit pas le File.
  const raw = new File([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])], "memo.m4a", { type: "" });
  assert.equal(raw.type, "");
  const upload = ATT.buildAttachmentUploadFile(raw, "memo.m4a", "audio/mp4");
  assert.equal(upload.type, "audio/mp4");
  assert.equal(upload.name, "memo.m4a");
  assert.equal(upload.size, raw.size);

  // Vérification de la requête multipart réellement émise (comme storage-js@2.117.2) :
  const fd = new FormData();
  fd.append("", upload);
  const bodyText = await new Response(fd).text();
  assert.ok(/content-type:\s*audio\/mp4/i.test(bodyText), `Type multipart inattendu : ${bodyText}`);
  assert.ok(!/application\/octet-stream/i.test(bodyText), "Ne doit pas retomber sur application/octet-stream");
});

test("Lot B (Point B7) — AlertsView prévoit une icône de repli pour tout type d'alerte inconnu", () => {
  const src = readFileSync(join(root, "src/components/views/AlertsView.tsx"), "utf8");
  assert.ok(/ICONS[^\n]*\?\?\s*BellRing/.test(src), "AlertsView doit prévoir une icône de repli (?? BellRing)");
  assert.ok(/isAlertType\(a\.type\)/.test(src), "AlertsView doit protéger l'étiquette contre un type d'alerte inconnu");
});
