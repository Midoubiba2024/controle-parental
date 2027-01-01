#!/usr/bin/env node
// =============================================================================
// LOT 13c — Chef d'orchestre du « téléphone virtuel ».
//
// Joue une famille fictive de bout en bout : le PARENT (console web réelle pilotée par
// Playwright + API du Supabase local), l'ENFANT (émulateur Android piloté par adb), et
// le JUGE (lecture directe de la base). Écrit rapport.md, rapport.html, resultats.json
// et les captures dans $DOSSIER_SORTIE. Mode d'emploi : docs/16-TELEPHONE-VIRTUEL.md.
//
// Ce programme ne décide pas du vert ou du rouge de la CI : il rapporte TOUT ; le
// verdict est calculé par verdict.mjs à partir de resultats.json et de la liste unique
// defauts-connus.json.
// =============================================================================
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Base } from "./lib/base.mjs";
import { APPLI, Telephone } from "./lib/telephone.mjs";
import { arretsBrutaux } from "./lib/arrets.mjs";
import { NonVerifiable, horodatage } from "./lib/outils.mjs";
import { ecrire } from "./lib/rapport.mjs";
import { choisirEtapes, horsDemande } from "./lib/selection.mjs";
import { PARCOURS, PREALABLES } from "./parcours.mjs";

const ici = dirname(fileURLToPath(import.meta.url));
const depot = resolve(ici, "../..");
const env = (nom, defaut) => process.env[nom] || defaut;

const dossier = resolve(env("DOSSIER_SORTIE", join(ici, "sortie")));
mkdirSync(join(dossier, "journaux"), { recursive: true });
const fichierJournal = join(dossier, "journaux", "deroulement.txt");
const journal = (texte) => {
  const ligne = `[${horodatage()}] ${texte}`;
  console.log(ligne);
  appendFileSync(fichierJournal, ligne + "\n");
};

const reglages = {
  url: env("SUPABASE_URL", "http://127.0.0.1:54321"),
  cle: env("SUPABASE_ANON_KEY", ""),
  baseUrl: env("SUPABASE_DB_URL", "postgresql://postgres:postgres@127.0.0.1:54322/postgres"),
  apkAppli: env("APK_APPLI", ""),
  apkJeu: env("APK_JEU", ""),
  apkVideo: env("APK_VIDEO", ""),
  apkAncienne: env("APK_ANCIENNE", ""),
  apkRobot: env("APK_ROBOT", ""),
  apkRobotTest: env("APK_ROBOT_TEST", ""),
  consoleDist: resolve(env("CONSOLE_DIST", join(depot, "apps/parent-web/dist"))),
  consoleModules: join(depot, "apps/parent-web"),
  navigateur: env("PW_CHROMIUM", ""),
  niveauApi: env("NIVEAU_API", "?"),
  // Identités FICTIVES (dépôt public) : famille DURAND, enfant Léa, parent@exemple.fr.
  parentEmail: "parent@exemple.fr",
  parentMotDePasse: "Mot-de-passe-fictif-2026",
};

const defauts = JSON.parse(readFileSync(join(ici, "defauts-connus.json"), "utf8")).defauts;
// Un défaut peut ne concerner que certaines versions d'Android (champ "api").
const defautsPourCetAndroid = Object.fromEntries(Object.entries(defauts).filter(([, d]) => !d.api || d.api.map(String).includes(String(env("NIVEAU_API", "?")))));
// Parcours complet, ou essai PARTIEL : SCENARIOS="lea,S02,S03", "hugo,S20"… (docs/16, § 1).
const choix = choisirEtapes(PARCOURS, PREALABLES, env("SCENARIOS", ""));
const { etapes } = choix;
const scenarios = [...new Set(etapes.map((e) => e.scenario))];
const TOUS = [...new Set(PARCOURS.map((e) => (Array.isArray(e) ? e[0] : e)))].sort((a, b) => a.id.localeCompare(b.id));

const tel = new Telephone({ dossier, journal });
const base = new Base(reglages.baseUrl);
const resultats = [];
const contexte = {
  android: `Android ${{ 34: "14", 35: "15", 36: "16" }[reglages.niveauApi] ?? "?"} (API ${reglages.niveauApi})`,
  commit: env("GITHUB_SHA", "local").slice(0, 7),
  date: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC",
  partiel: choix.partiel,
};
const toutesCaptures = () => [...tel.captures, ...(ctx.console?.captures ?? [])];
const publier = () => ecrire(dossier, resultats, TOUS, contexte, toutesCaptures(), defautsPourCetAndroid);

/** Contexte partagé par les scénarios. `etat` porte la famille, l'enfant, l'appareil… */
const ctx = {
  reglages, tel, base, journal, etat: {}, console: null,
  etape: (texte) => journal(`   · ${texte}`),

  /**
   * Une vérification du rapport. `action` rend le texte de « ce qui a été observé » ;
   * elle lève une erreur si la fonction ne marche pas, ou NonVerifiable si l'émulateur
   * ne permet pas de la prouver. Rend vrai si la vérification a réussi.
   */
  async verifier(id, action) {
    const scenario = ctx.scenario;
    const fonction = scenario.fonctions[id];
    if (!fonction) throw new Error(`Vérification ${id} non déclarée dans ${scenario.id}`);
    const debut = Date.now();
    let statut = "reussi";
    let detail = "";
    try {
      detail = (await action()) || "";
    } catch (e) {
      if (e instanceof NonVerifiable) { statut = "non_verifiable"; detail = e.message; }
      else {
        statut = "echoue";
        detail = e.message;
        // La lecture sur laquelle l'essai a jugé : Android peut la rendre incomplète (il renonce au bout de 5 s).
        const lu = `en ${tel.dureeLecture} ms : ${tel.resumeEcran() || "(vide)"}`;
        await tel.capture(`echec-${id}`, `Écran au moment de l'échec de ${id}`).catch(() => {});
        await tel.premierPlan().catch(() => { tel.dernierPremierPlan = "illisible"; });
        await tel.lireEcran().then(() => journal(`      écran à l'échec de ${id} (premier plan : ${tel.dernierPremierPlan ?? "?"}) : ${tel.resumeEcran()}`)).catch(() => {});
        journal(`      écran lu par l'essai juste avant l'échec de ${id}, ${lu}`);
        journal(`      lectures incomplètes signalées par le robot : ${await tel.traces("(UiDevice|AccessibilityNodeInfoDumper|AccessibilityInteraction).*([Nn]ull (root|child)|not found|[Tt]ime|interrupt)", 6).catch((x) => x.message)}`);
        await tel.diagnostic(`echec-${id}`).catch(() => {});
      }
    }
    const ligne = { id, scenario: scenario.id, fonction, statut, detail, dureeS: Math.round((Date.now() - debut) / 1000) };
    const deja = resultats.findIndex((r) => r.id === id);
    if (deja >= 0) resultats[deja] = ligne; else resultats.push(ligne);
    journal(`${statut === "reussi" ? "OK    " : statut === "echoue" ? "ÉCHEC " : "N/V   "} ${id} ${fonction}${detail ? ` — ${detail}` : ""}`);
    publier();
    return statut === "reussi";
  },
};

async function preparerEcran() {
  await tel.shell("svc power stayon true; locksettings set-disabled true; wm size 720x1600; wm density 280; input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard", { tolere: true });
  tel.tailleEcran = null;
}

/** Journal système du téléphone (logcat) enregistré pendant tout l'essai, pour le diagnostic. */
function enregistrerJournalSysteme() {
  try {
    const sortie = openSync(join(dossier, "journaux", "logcat.txt"), "a");
    const processus = spawn("adb", ["logcat", "-v", "time", "*:I"], { windowsHide: true, stdio: ["ignore", sortie, sortie] });
    processus.on("error", () => {});
    return () => processus.kill();
  } catch { return () => {}; }
}

async function principal() {
  if (choix.inconnus.length) throw new Error(`Scénario inconnu : ${choix.inconnus.join(", ")}. Possibles : ${choix.possibles.join(", ")}.`);
  journal(`Téléphone virtuel — ${contexte.android}${contexte.partiel ? " — ESSAI PARTIEL" : ""} — ${scenarios.map((s) => s.id).join(", ")}`);
  // Android tel qu'il est sur un vrai téléphone face aux changements d'heure (voir Telephone.correctionHeureNormale).
  journal(`Correction de l'historique d'usage au changement d'heure : ${await tel.correctionHeureNormale().catch((e) => `!! ${e.message}`)}.`);
  // Téléphone toujours allumé, sans écran de verrouillage ; écran réduit pour des captures légères.
  await preparerEcran();
  const reseau = await tel.reseauDuTelephone();
  journal(`Réseau du téléphone : machine d'essai ${reseau}.`);
  if (reseau === "injoignable") throw new Error("l'émulateur n'a aucun réseau, même après avoir relancé son Wi-Fi : panne de la machine d'essai, l'application n'est pas en cause. Relancer le job.");
  // Fuseau choisi pour qu'il soit le matin sur le téléphone (loin de minuit). L'heure elle-même
  // n'est jamais changée, sauf par S19 (dernier scénario).
  try {
    journal(`Fuseau du téléphone : ${await tel.fuseauDuMatin()} ; écart horloge téléphone − serveur : ${(await tel.secondes()) - Math.round(Date.now() / 1000)} s.`);
  } catch (e) { journal(`!! Fuseau du téléphone non réglable : ${e.message}`); }
  let arreterJournal = enregistrerJournalSysteme();
  // Après un redémarrage du téléphone, l'enregistrement du journal système doit reprendre.
  ctx.reprendreJournalSysteme = async () => { arreterJournal(); arreterJournal = enregistrerJournalSysteme(); await preparerEcran(); };
  try { await derouler(); } finally { arreterJournal(); tel.arreterPosition(); }
}

async function derouler() {
  // Toutes les vérifications prévues partent « non exécutées » : si l'essai est coupé
  // (délai du job, annulation), le rapport ne peut jamais paraître plus vert qu'il n'est.
  for (const scenario of new Set(etapes.map((e) => e.scenario))) {
    for (const [id, fonction] of Object.entries(scenario.fonctions)) {
      resultats.push({ id, scenario: scenario.id, fonction, statut: "non_execute", detail: "Essai interrompu avant cette vérification." });
    }
  }
  // Au-delà, les scénarios restants ne sont pas lancés et la CI devient rouge : le parcours complet dure
  // environ 80 minutes (décembre 2026) ; l'étape du workflow est coupée à 140.
  const finBudget = Date.now() + Number(env("BUDGET_MINUTES", "120")) * 60_000;
  const pannes = new Map();
  const joues = new Set();
  for (const { scenario, phase } of etapes) {
    if (Date.now() > finBudget) {
      journal(`!! Budget de temps épuisé : ${scenario.id}${phase ? ` (${phase})` : ""} n'est pas lancé (rapporté « non exécuté »).`);
      continue;
    }
    await tel.reveiller().catch(() => {});
    ctx.scenario = scenario;
    tel.scenarioCourant = scenario.id;
    journal(`=== ${scenario.id} — ${scenario.titre}${phase ? ` (${phase})` : ""}`);
    const debut = Date.now();
    joues.add(scenario.id);
    try {
      await scenario.executer(ctx, phase);
    } catch (e) {
      pannes.set(scenario.id, e);
      journal(`!! ${scenario.id} interrompu : ${e.stack || e.message}`);
      await tel.capture(`interruption-${scenario.id}`, `Écran à l'interruption de ${scenario.id}`).catch(() => {});
      await tel.lireEcran().then(() => journal(`      écran à l'interruption : ${tel.resumeEcran()}`)).catch(() => {});
      await tel.diagnostic(`interruption-${scenario.id}`).catch(() => {});
    }
    journal(`    (${scenario.id} : ${Math.round((Date.now() - debut) / 1000)} s)`);
    publier();
  }
  const ecartes = horsDemande(resultats, choix, joues, pannes);
  if (ecartes.length) {
    journal(`Essai partiel — vérifications d'un temps non demandé, laissées de côté : ${ecartes.map((r) => r.id).join(", ")}.`);
    for (const r of ecartes) resultats.splice(resultats.indexOf(r), 1);
  }
  // Rien n'est passé sous silence : une vérification non atteinte est rapportée comme telle.
  for (const r of resultats) {
    if (r.statut !== "non_execute" || r.detail !== "Essai interrompu avant cette vérification.") continue;
    const panne = pannes.get(r.scenario);
    r.detail = panne ? `Étape précédente en échec : ${panne.message}` : "Vérification non atteinte (budget de temps ou scénario incomplet).";
  }
  await ctx.console?.fermer().catch(() => {});
  controlerArrets();
  const v = publier();
  journal(`Terminé : ${v.reussis}/${v.total} réussies, ${v.echoues} échec(s) du socle, ${v.defautsConnus.length} défaut(s) connu(s), ${v.nonVerifiables} non vérifiable(s).`);
}

/** S17.6, après tous les scénarios et même dans un essai partiel : Android relance le service après un
 *  plantage, l'essai peut donc finir vert alors que l'écran s'est fermé devant l'enfant. */
function controlerArrets() {
  const debut = Date.now();
  let journalSysteme = "";
  try { journalSysteme = readFileSync(join(dossier, "journaux", "logcat.txt"), "utf8"); } catch { /* dit plus bas : contrôle impossible */ }
  const arrets = arretsBrutaux(journalSysteme, APPLI);
  const lisible = journalSysteme.includes(APPLI);
  const statut = arrets.length ? "echoue" : lisible ? "reussi" : "non_verifiable";
  const detail = arrets.length ? `${arrets.length} arrêt(s) : ${arrets.slice(0, 3).join(" ; ")}`
    : lisible ? "Aucun arrêt brutal dans le journal système de tout l'essai." : "Le journal système ne mentionne pas l'application : contrôle impossible.";
  const fonction = "L'application enfant ne s'est jamais arrêtée toute seule pendant l'essai";
  resultats.push({ id: "S17.6", scenario: "S17", fonction, statut, detail, dureeS: Math.round((Date.now() - debut) / 1000) });
  journal(`${{ reussi: "OK    ", echoue: "ÉCHEC ", non_verifiable: "N/V   " }[statut]} S17.6 ${fonction} — ${detail}`);
}

principal().catch((e) => { journal(`ERREUR FATALE : ${e.stack || e}`); publier(); process.exitCode = 2; });
