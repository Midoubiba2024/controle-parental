#!/usr/bin/env node
/* =============================================================================
   LOT 38 — Accord de l'enfant pour ses appels : phrases et boutons de la page
   Appels (src/lib/callConsent.ts), contrôlés contre le serveur (0097).
   Lancé par npm run test:logic. Téléphones, dates et demandes FICTIFS.
   ============================================================================= */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "logic-appels-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

/** Transpile un module .ts PUR (imports de types seulement) et l'importe. */
async function load(rel) {
  const out = ts.transpileModule(readFileSync(join(root, rel), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  if (/^\s*import\s(?!type)/m.test(out)) throw new Error(`${rel} n'est pas pur (import à l'exécution)`);
  const file = join(work, rel.replace(/[\\/]/g, "_").replace(/\.tsx?$/, ".mjs"));
  writeFileSync(file, out);
  return import(pathToFileURL(file).href);
}

const { CALL_CONSENT_STATUSES, summarizeCallConsent: resume } = await load("src/lib/callConsent.ts");
const fr = (await load("src/i18n/locales/fr.ts")).default;
const sql = readFileSync(join(root, "../../supabase/migrations/0097_l38_appels_accord.sql"), "utf8");

const MATIN = "2026-12-26T09:00:00+00:00";
const SOIR = "2026-12-26T19:00:00+00:00";
const tel = (over = {}) => ({ device_id: "telephone-hugo", supported: true, sharing: "off", since: null, can_read: null, decision: null, decided_at: null, ...over });
const partage = (over = {}) => tel({ sharing: "on", since: MATIN, can_read: true, decision: "accepted", decided_at: MATIN, ...over });
const vieux = () => tel({ device_id: "tablette-hugo", supported: false });
const demande = (over = {}) => ({ id: "demande-1", status: "pending", requested_at: MATIN, received_at: null, answered_at: null, ...over });
const etat = (over = {}) => ({ terms_ok: true, phones: [tel()], request: null, next_request_at: null, ...over });

test("rien n'est partagé tant que l'enfant n'a pas accepté", () => {
  assert.deepEqual(resume(etat()), { status: "off", at: null, pending: null, ask: "now", on: 0, total: 1, unreachable: false, stop: null, childCanEnable: true, badge: "off" });
  assert.deepEqual([resume(etat({ phones: [] })).status, resume(etat({ phones: [] })).ask], ["noPhone", "none"]);
});

test("demande en attente : une seule, que le parent peut annuler", () => {
  const r = resume(etat({ request: demande() }));
  assert.deepEqual([r.status, r.ask, r.stop, r.pending.id], ["pending", "none", "request", "demande-1"]);
  for (const status of ["accepted", "refused", "cancelled"]) {
    assert.equal(resume(etat({ request: demande({ status, answered_at: SOIR }) })).pending, null, status);
  }
  // Une nouvelle demande après un ancien refus : c'est la demande qui compte.
  const refus = tel({ decision: "refused", decided_at: MATIN });
  assert.equal(resume(etat({ phones: [refus], request: demande() })).status, "pending");
});

test("partage en cours : le parent peut l'arrêter, pas le redemander", () => {
  const r = resume(etat({ phones: [partage()] }));
  assert.deepEqual([r.status, r.at, r.ask, r.stop], ["shared", MATIN, "none", "sharing"]);
  const sans = resume(etat({ phones: [partage({ can_read: false })] }));
  assert.deepEqual([sans.status, sans.at], ["noPermission", MATIN], "accepté, mais Android ne laisse rien lire");
  assert.equal(resume(etat({ phones: [partage({ can_read: null })] })).status, "shared", "pas encore dit : ne pas alarmer");
});

test("la pastille dit « Partagé » seulement si des appels peuvent arriver", () => {
  const pastille = (over) => resume(etat(over)).badge;
  assert.equal(pastille({ phones: [partage()] }), "on");
  assert.equal(pastille({ phones: [partage(), tel()], request: demande() }), "on");
  assert.equal(pastille({ phones: [partage({ can_read: false })] }), "waiting");
  assert.equal(pastille({ phones: [partage({ can_read: false }), tel()] }), "waiting");
  assert.equal(pastille({ request: demande() }), "waiting");
  for (const phones of [[], [tel()], [vieux()], [tel({ decision: "refused", decided_at: SOIR })], [tel({ sharing: "age" })]]) assert.equal(pastille({ phones }), "off");
});

test("« l'enfant peut l'activer lui-même » : seulement quand c'est vrai", () => {
  const peut = (over) => resume(etat(over)).childCanEnable;
  assert.equal(peut({ phones: [tel({ decision: "refused", decided_at: SOIR })], next_request_at: SOIR }), true);
  assert.equal(peut({ phones: [vieux()] }), false, "son application n'a pas l'interrupteur");
  assert.equal(peut({ terms_ok: false }), false, "un parent doit d'abord confirmer les textes");
  assert.equal(peut({ phones: [partage()] }), false);
  assert.equal(peut({ request: demande() }), false, "la demande suffit");
});

test("deux téléphones : le parent sait lequel manque et peut redemander", () => {
  const r = resume(etat({ phones: [partage(), tel({ device_id: "nouveau" })] }));
  assert.deepEqual([r.status, r.on, r.total, r.ask, r.stop], ["partial", 1, 2, "now", "sharing"]);
  // Une tablette sans téléphone ou une vieille application ne compte pas comme un refus.
  const avecTablette = resume(etat({ phones: [partage(), vieux()] }));
  assert.deepEqual([avecTablette.status, avecTablette.total, avecTablette.ask], ["shared", 1, "none"]);
});

test("application qui ne sait pas lire la demande : rien n'est promis", () => {
  assert.equal(resume(etat({ phones: [vieux()] })).unreachable, true);
  assert.equal(resume(etat({ phones: [vieux()], request: demande() })).unreachable, true);
  assert.equal(resume(etat({ phones: [vieux(), tel()] })).unreachable, false);
  assert.equal(resume(etat({ phones: [] })).unreachable, false, "aucun appareil : une autre phrase le dit");
});

test("refus, retrait, arrêt : la dernière décision, avec sa date", () => {
  for (const decision of ["refused", "withdrawn", "stopped"]) {
    const r = resume(etat({ phones: [tel({ decision, decided_at: SOIR })] }));
    assert.deepEqual([r.status, r.at, r.stop], [decision, SOIR, null]);
  }
  const deux = [tel({ decision: "stopped", decided_at: MATIN }), tel({ device_id: "b", decision: "refused", decided_at: SOIR })];
  assert.equal(resume(etat({ phones: deux })).status, "refused");
  assert.equal(resume(etat({ phones: deux.reverse() })).status, "refused", "quel que soit l'ordre des téléphones");
});

test("ancien accord périmé : l'enfant choisit de nouveau", () => {
  for (const sharing of ["age", "terms"]) {
    const r = resume(etat({ phones: [tel({ sharing, decision: "accepted", decided_at: MATIN })] }));
    assert.deepEqual([r.status, r.ask, r.stop], [sharing, "now", null]);
  }
});

test("bouton « Demander » : jamais proposé quand le serveur le refuserait", () => {
  assert.equal(resume(etat({ terms_ok: false })).ask, "terms");
  assert.equal(resume(etat({ next_request_at: SOIR })).ask, "later");
  assert.equal(resume(etat({ terms_ok: false, next_request_at: SOIR })).ask, "terms", "même ordre que le serveur");
  assert.equal(resume(etat({ terms_ok: false, phones: [] })).ask, "none");
  const corps = sql.slice(sql.indexOf("function public.calls_consent_request("), sql.indexOf("insert into public.call_consent_requests"));
  assert.deepEqual([...corps.matchAll(/raise exception '(\w+)'/g)].map((m) => m[1]),
    ["supervision_ended", "calls_terms_required", "calls_no_phone", "calls_already_shared", "calls_request_pending", "calls_request_too_soon", "too_many_requests"],
    "une règle nouvelle du serveur doit être relue ici");
});

test("chaque situation a sa phrase, chaque erreur du serveur sa traduction", () => {
  const textes = fr.views.calls.consent.status;
  assert.deepEqual(Object.keys(textes).sort(), [...CALL_CONSENT_STATUSES].sort());
  const codes = readFileSync(join(root, "src/i18n/errors.ts"), "utf8");
  for (const [, code] of sql.matchAll(/raise exception '(calls_\w+)'/g)) {
    const cle = new RegExp(`^\\s*${code}: "errors\\.(\\w+)"`, "m").exec(codes)?.[1];
    assert.ok(cle && fr.errors[cle], `erreur sans texte : ${code}`);
  }
});

test("la page dit au parent que les appels aux secours et d'aide ne sont jamais montrés", () => {
  assert.match(fr.views.calls.notice, /secours.*112.*aide.*3018.*3114.*jamais/s);
});
