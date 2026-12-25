// LOT 18 — Test unitaire (sans dépendance de test) des mises à jour automatiques :
//   * console (#42, LOT 35) : src/lib/appUpdate.ts — lecture de version.json, conditions de
//     rechargement (SOS, retenue, saisie en cours, stockage indisponible, version identique,
//     développement, garde anti-boucle), ligne d'attente et bouton « Mettre à jour
//     maintenant », adresse de rechargement, message « Console mise à jour » ;
//   * app enfant (#41) : src/lib/deviceUpdate.ts — état affiché d'un appareil,
//     retard de plus de 24 h, bouton « Mettre à jour maintenant ».
// Données fictives.
import { readFileSync } from "node:fs";
import ts from "typescript";
import assert from "node:assert/strict";

async function load(file, defines = "") {
  const src = readFileSync(new URL(`../src/lib/${file}`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(defines + src, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  });
  return import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));
}

// Version de construction fictive (comme en CI : identifiant du commit).
const u = await load("appUpdate.ts", 'const __APP_VERSION__ = "abc1234def5678"; const __APP_BUILT_AT__ = "2026-12-09T08:00:00.000Z";\n');
const { parseVersionFile, reloadDecision, pendingUpdate, reloadUrl, recentAttempts, updatedNotice, shortVersion, APP_VERSION, VERSION_CHECK_MS } = u;

// --- version.json -------------------------------------------------------------
assert.equal(APP_VERSION, "abc1234def5678", "version injectée à la construction");
assert.equal(VERSION_CHECK_MS, 60_000, "vérification chaque minute");
assert.deepEqual(parseVersionFile({ version: "abc1234", builtAt: "2026-12-09T08:00:00Z" }), { version: "abc1234", builtAt: "2026-12-09T08:00:00Z" });
assert.deepEqual(parseVersionFile({ version: "abc1234" }), { version: "abc1234", builtAt: null });
assert.equal(parseVersionFile(null), null, "fichier vide : jamais de rechargement sur un doute");
assert.equal(parseVersionFile({ version: "" }), null);
assert.equal(parseVersionFile({ version: "<script>" }), null, "version au format inattendu refusée");
assert.equal(parseVersionFile({ version: 42 }), null);
assert.equal(parseVersionFile("abc"), null);

// --- Conditions de rechargement -----------------------------------------------
const base = { current: "v1", remote: "v2", sosHolds: false, held: false, dirtyInput: false };
assert.deepEqual(reloadDecision(base), { kind: "reload", version: "v2" }, "nouvelle version, rien en cours → rechargement");
assert.deepEqual(reloadDecision({ ...base, remote: "v1" }), { kind: "none" }, "même version → rien");
assert.deepEqual(reloadDecision({ ...base, remote: null }), { kind: "none" }, "version.json illisible / hors ligne → rien");
assert.deepEqual(reloadDecision({ ...base, current: "dev" }), { kind: "none" }, "développement → jamais");
assert.deepEqual(reloadDecision({ ...base, dirtyInput: true }), { kind: "wait", version: "v2", blockers: ["input"] },
  "saisie en cours → attente (aucune perte de saisie)");
assert.deepEqual(reloadDecision({ ...base, sosHolds: true }), { kind: "wait", version: "v2", blockers: ["sos"] },
  "SOS que l'on suit encore → attente");
assert.deepEqual(reloadDecision({ ...base, held: true }), { kind: "wait", version: "v2", blockers: ["hold"] },
  "écran retenu (code affiché une seule fois) → attente");
assert.deepEqual(reloadDecision({ ...base, sosHolds: true, held: true, dirtyInput: true, storageAvailable: false }).blockers,
  ["sos", "hold", "input", "storage"], "tous les motifs, du plus important au moins important");
assert.deepEqual(reloadDecision({ ...base, recentAttempts: 2 }), { kind: "stopped", version: "v2" }, "déjà tenté deux fois : pas de boucle");
assert.deepEqual(reloadDecision({ ...base, recentAttempts: 2, dirtyInput: true }).kind, "wait", "un motif d'attente passe avant l'arrêt");
assert.deepEqual(reloadDecision({ ...base, recentAttempts: 1 }), { kind: "reload", version: "v2" }, "une seconde tentative reste permise");
assert.deepEqual(reloadDecision({ ...base, storageAvailable: false }), { kind: "wait", version: "v2", blockers: ["storage"] },
  "sessionStorage indisponible : jamais de rechargement automatique (ni garde anti-boucle ni brouillon)");

// --- Ligne d'attente et bouton « Mettre à jour maintenant » -----------------------
{
  const ligne = (args, sosAffiche = false) => pendingUpdate(reloadDecision({ ...base, ...args }), sosAffiche);
  assert.equal(ligne({}), null, "rien n'attend : pas de ligne");
  assert.equal(ligne({ remote: "v1" }), null);
  assert.deepEqual(ligne({ sosHolds: true }, true), { version: "v2", reason: "sos", canUpdateNow: false }, "SOS : jamais de bouton");
  assert.deepEqual(ligne({ held: true }), { version: "v2", reason: "hold", canUpdateNow: false }, "code affiché une seule fois : jamais de bouton");
  assert.deepEqual(ligne({ dirtyInput: true }), { version: "v2", reason: "input", canUpdateNow: true }, "saisie : le parent peut décider");
  assert.deepEqual(ligne({ storageAvailable: false }), { version: "v2", reason: "storage", canUpdateNow: true });
  assert.deepEqual(ligne({ recentAttempts: 2 }), { version: "v2", reason: "stopped", canUpdateNow: true }, "deux essais sans effet : une ligne le dit, avec le bouton");
  assert.equal(ligne({ held: true, dirtyInput: true }).canUpdateNow, false, "saisie ET retenue : la retenue l'emporte");
  for (const args of [{ dirtyInput: true }, { storageAvailable: false }, { recentAttempts: 2 }]) {
    assert.equal(ligne(args, true).canUpdateNow, false, "alerte SOS affichée, même ancienne : pas de bouton");
  }
}

// --- Adresse de rechargement ----------------------------------------------------
assert.equal(reloadUrl({ pathname: "/controle-parental/", search: "", hash: "" }, "v2"), "/controle-parental/?v=v2");
assert.equal(reloadUrl({ pathname: "/controle-parental/", search: "?v=v1&x=1", hash: "#alertes" }, "v2"),
  "/controle-parental/?x=1&v=v2#alertes", "paramètre v remplacé, autres paramètres et ancre gardés");
{
  // Second essai, puis suivants : l'adresse change toujours, sinon rien ne serait relu.
  const essai = (search) => reloadUrl({ pathname: "/", search, hash: "#a" }, "v2");
  assert.equal(essai("?v=v2"), "/?v=v2.2#a");
  assert.equal(essai("?v=v2.2"), "/?v=v2#a");
}

// --- Garde anti-boucle ----------------------------------------------------------
const now = Date.parse("2026-12-09T10:00:00Z");
const log = JSON.stringify([{ v: "v2", at: now - 60_000 }, { v: "v2", at: now - 11 * 60_000 }, { v: "v3", at: now - 1_000 }]);
assert.equal(recentAttempts(log, "v2", now), 1, "seules les tentatives des 10 dernières minutes vers CETTE version comptent");
assert.equal(recentAttempts(null, "v2", now), 0);
assert.equal(recentAttempts("pas du json", "v2", now), 0);

// --- « Console mise à jour » ------------------------------------------------------
assert.equal(updatedNotice(JSON.stringify({ from: "old0001", to: "abc1234def5678" }), "abc1234def5678"), "abc1234def5678");
assert.equal(updatedNotice(JSON.stringify({ from: "abc1234def5678", to: "x" }), "abc1234def5678"), null,
  "rechargement sans changement de version (cache) : pas de faux message");
assert.equal(updatedNotice(null, "abc1234def5678"), null);
assert.equal(updatedNotice("{", "abc1234def5678"), null);
assert.equal(shortVersion("abc1234def5678abc1234def5678abc1234def56"), "abc1234");
assert.equal(shortVersion("e2e-2"), "e2e-2");

// --- État de mise à jour d'un appareil (fiche Famille) ---------------------------
const { deviceUpdateView, UPDATE_LATE_AFTER_MS, UPDATE_STATES, UPDATE_REASONS } = await load("deviceUpdate.ts");
const row = (o = {}) => ({ state: "up_to_date", detail: null, version_code: 101, available_version_code: 101, available_since: null, ...o });
assert.deepEqual(deviceUpdateView(row(), now), { state: "up_to_date", reason: null, tone: "ok", late: false, canRetry: false, behind: false }, "à jour");
const pend = deviceUpdateView(row({ state: "pending_user_action", detail: "user_action_required", version_code: 100, available_since: new Date(now - 10 * 60_000).toISOString() }), now);
assert.equal(pend.tone, "warn");
assert.equal(pend.reason, "user_action_required");
assert.equal(pend.canRetry, false, "en attente d'un appui : pas de bouton (seulement après un échec)");
assert.equal(pend.late, false, "moins de 24 h : pas encore en retard");
assert.equal(deviceUpdateView(row({ state: "failed", detail: "network", version_code: 100 }), now).canRetry, true, "après un échec : nouvel essai possible");
assert.equal(deviceUpdateView(row({ state: "update_available", version_code: 100 }), now).canRetry, false, "en attente : pas de bouton");
assert.equal(UPDATE_LATE_AFTER_MS, 24 * 60 * 60_000, "même seuil que le serveur (24 h)");
assert.equal(deviceUpdateView(row({ state: "failed", version_code: 100, available_since: new Date(now - 23 * 60 * 60_000).toISOString() }), now).late, false, "23 h : pas encore en retard");
const late = deviceUpdateView(row({ state: "failed", detail: "network", version_code: 100, available_since: new Date(now - UPDATE_LATE_AFTER_MS).toISOString() }), now);
assert.equal(late.late, true, "24 h de retard → signalé");
assert.equal(late.behind, true);
// Invariant (b) : une raison « occupé » (ancien téléphone, serveur non à jour) n'est jamais affichée.
assert.equal(deviceUpdateView(row({ state: "update_available", detail: "deferred_busy", version_code: 100 }), now).reason, null);
// Invariant (b) : aucune raison ne dit qu'un appel ou un SOS est en cours.
for (const r of UPDATE_REASONS) assert.ok(!/call|sos|appel|recent/.test(r), `raison ${r} : ne révèle pas l'activité de l'enfant`);
assert.equal(deviceUpdateView(row({ state: "downloading", version_code: 100 }), now).canRetry, false, "en cours : pas de bouton");
assert.equal(deviceUpdateView(row({ state: "installing", version_code: 100 }), now).tone, "wait");
const unknownReason = deviceUpdateView(row({ state: "failed", detail: "code_futur_inconnu" }), now);
assert.equal(unknownReason.reason, null, "raison inconnue : jamais affichée brute");
assert.equal(deviceUpdateView(row({ state: "etat_futur" }), now).state, "unknown", "état inconnu : « pas encore vérifiées »");
const debug = deviceUpdateView(row({ state: "incompatible", detail: "signature_mismatch", version_code: 120, available_version_code: 101,
  available_since: new Date(now - 2 * UPDATE_LATE_AFTER_MS).toISOString() }), now);
assert.deepEqual([debug.tone, debug.late, debug.behind], ["warn", true, false], "version d'essai installée : signalée, même plus récente");
// Contrat avec le serveur (0062) et le téléphone (UpdatePolicy.kt) : mêmes listes.
const sql = readFileSync(new URL("../../../supabase/migrations/0062_l18_app_update_status.sql", import.meta.url), "utf8");
for (const s of UPDATE_STATES) assert.match(sql, new RegExp(`'${s}'`), `état ${s} connu du serveur`);
const kt = readFileSync(new URL("../../child-android/app/src/main/java/fr/controleparental/child/update/UpdatePolicy.kt", import.meta.url), "utf8");
for (const r of UPDATE_REASONS) {
  assert.ok(kt.includes(`"${r}"`), `raison ${r} émise par le téléphone`);
  assert.match(r, /^[a-z][a-z0-9_]{0,63}$/);
}
// LOT 37 — Contrôle inverse : le téléphone déclare toutes ses raisons dans un seul bloc ; chacune
// est connue de la console ET a son libellé (sinon le parent ne lirait qu'« échec », sans savoir
// pourquoi).
const ktReasons = [...(kt.split("// --- Raisons")[1] ?? "").split("// --- ")[0].matchAll(/const val \w+ = "([^"]+)"/g)].map((m) => m[1]);
assert.ok(ktReasons.length >= 25, `bloc « Raisons » d'UpdatePolicy.kt introuvable ou incomplet (${ktReasons.length} lues)`);
const updateTexts = (await load("../i18n/locales/fr.ts")).default.views.family.update;
const labels = updateTexts.reason;
for (const r of ktReasons) {
  assert.ok(UPDATE_REASONS.includes(r), `raison ${r} du téléphone inconnue de la console (UPDATE_REASONS)`);
  assert.ok(labels[r]?.trim(), `raison ${r} du téléphone sans libellé (views.family.update.reason)`);
}
assert.deepEqual(Object.keys(labels).filter((r) => !ktReasons.includes(r)), [], "aucun libellé pour une raison que le téléphone n'a pas");
assert.equal(new Set(Object.values(labels)).size, Object.keys(labels).length, "deux raisons différentes ne se lisent pas pareil");
// L'aide « autorisation manquante » nomme la notification, l'onglet et la carte comme l'appli enfant.
for (const [file, name] of [["strings", "update_permission_title"], ["strings", "nav_settings"], ["strings_lot37", "permission_updates_title"]]) {
  const xml = readFileSync(new URL(`../../child-android/app/src/main/res/values/${file}.xml`, import.meta.url), "utf8");
  const text = xml.match(new RegExp(`<string name="${name}">([^<]+)</string>`))?.[1];
  assert.ok(updateTexts.needsPermissionHelp.includes(`« ${text} »`), `needsPermissionHelp ne cite pas « ${text} » (${name})`);
}
// Une confirmation refusée : dite telle quelle, sans désigner l'enfant (un adulte a pu la refuser).
assert.doesNotMatch(labels.install_user_declined ?? "", /enfant/i);

// --- LOT 24 — numéro de version lisible ------------------------------------------
{
  const { appVersionSummary } = await load("deviceUpdate.ts");
  assert.deepEqual(appVersionSummary({ version_code: 295, available_version_code: 295 }), { installed: 295, available: 295, status: "up_to_date", installedDate: null }, "v295 publiée et installée → à jour");
  assert.deepEqual(appVersionSummary({ version_code: 295, available_version_code: 301 }), { installed: 295, available: 301, status: "behind", installedDate: null }, "v301 publiée → mise à jour en attente");
  assert.deepEqual(appVersionSummary({ version_code: 302, available_version_code: 301 }).status, "up_to_date", "version d'essai plus récente que la publiée : jamais « en attente »");
  assert.deepEqual(appVersionSummary({ version_code: 295, available_version_code: null }).status, "unknown", "dernière version jamais lue par le téléphone");
  const { buildDateOf } = await load("deviceUpdate.ts");
  assert.equal(appVersionSummary({ version_code: 301, available_version_code: 301, version_name: "0.1.0 (build 301, 2026-12-10)" }).installedDate,
    "2026-12-10", "date d'édition lue dans version_name (posée par la CI)");
  assert.equal(buildDateOf("0.1.0 (build 295)"), null, "version d'avant le LOT 24 : pas de date");
  assert.equal(buildDateOf("0.1.0 (build 301, 2026-13-45)"), null, "date invalide refusée");
  assert.equal(buildDateOf(null), null);
  const avec = await load("appUpdate.ts", 'const __APP_VERSION__ = "abc1234def5678"; const __APP_BUILT_AT__ = ""; const __APP_BUILD__ = "312";\n');
  assert.equal(avec.APP_BUILD, "312", "numéro lisible de la console injecté à la construction");
  const piege = await load("appUpdate.ts", 'const __APP_VERSION__ = "dev"; const __APP_BUILT_AT__ = ""; const __APP_BUILD__ = "<b>1</b>";\n');
  assert.equal(piege.APP_BUILD, null, "numéro au format inattendu refusé");
  assert.equal(u.APP_BUILD, null, "hors CI : pas de numéro");
}

console.log("check-updates : OK (rechargement automatique de la console, état des mises à jour de l'appareil)");

// --- Retenues explicites (codes de secours, inscription MFA, zone en édition) ------
{
  const src = readFileSync(new URL("../src/lib/reloadHold.ts", import.meta.url), "utf8")
    .replace('import { useEffect } from "react";', "const useEffect = () => {};");
  const { outputText } = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } });
  const h = await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));
  let released = 0;
  h.onReloadHoldReleased(() => { released += 1; });
  assert.equal(h.hasReloadHold(), false, "aucune retenue au départ");
  const codes = h.holdReload();
  const zone = h.holdReload();
  assert.equal(h.hasReloadHold(), true, "codes de secours affichés : pas de rechargement automatique");
  codes(); codes();
  assert.equal(h.hasReloadHold(), true, "une retenue levée deux fois ne lève pas les autres");
  zone();
  assert.equal(h.hasReloadHold(), false, "toutes levées : rechargement de nouveau permis");
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(released, 1, "la dernière retenue levée relance le rechargement en attente");
  // Les écrans concernés posent bien leur retenue.
  const mfa = readFileSync(new URL("../src/components/auth/MfaSetup.tsx", import.meta.url), "utf8");
  assert.equal((mfa.match(/useReloadHold\(true\)/g) ?? []).length, 2, "inscription MFA et codes de secours retenus");
  const sec = readFileSync(new URL("../src/components/views/SecurityView.tsx", import.meta.url), "utf8");
  assert.match(sec, /useReloadHold\(zone === null \|\|/, "zone en édition retenue");
  const main = readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8");
  assert.match(main, /isDirty: hasDirtyInput,\s*isHeld: hasReloadHold,/, "saisies et retenues prises en compte par la mise à jour automatique");
  assert.match(main, /onInputSettled\(fn\); onReloadHoldReleased\(fn\);/, "saisie ou retenue terminée : la mise à jour en attente repart");
  const acct = readFileSync(new URL("../src/components/settings/AccountSection.tsx", import.meta.url), "utf8");
  assert.match(acct, /const release = holdReload\(\);\s*const r = await generateRecoveryCodes\(\)/, "nouveaux codes de secours : retenue pendant leur création");
  const rules = readFileSync(new URL("../src/components/views/RulesView.tsx", import.meta.url), "utf8");
  assert.match(rules, /useReloadHold\(mask !== 127\)/, "jours d'une plage horaire choisis : retenue");
  assert.match(rules, /if \(!error\) setMask\(127\)/, "plage ajoutée : jours remis par défaut, retenue levée");
  const fr = readFileSync(new URL("../src/i18n/locales/fr.ts", import.meta.url), "utf8");
  assert.match(fr, /retrySent: "[^"]*demi-heure/, "« Mettre à jour maintenant » : pas de promesse de 15 secondes");
}
console.log("check-updates : retenues explicites OK");
