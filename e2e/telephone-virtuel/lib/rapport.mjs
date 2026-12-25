// Le RAPPORT du téléphone virtuel : un tableau « fonction par fonction » en français
// simple, lisible par un parent, publié dans le résumé du job (Markdown) et en fichier
// HTML autonome (captures d'écran incluses).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export const STATUTS = {
  reussi: { signe: "✅", libelle: "Réussi" },
  echoue: { signe: "❌", libelle: "Échoué" },
  defaut_connu: { signe: "⚠️", libelle: "Défaut déjà connu" },
  corrige: { signe: "🎉", libelle: "Réussi (défaut connu désormais corrigé)" },
  non_verifiable: { signe: "➖", libelle: "Non vérifiable sur émulateur" },
  non_execute: { signe: "⏭️", libelle: "Non exécuté" },
};

/** Applique la liste des défauts connus : un échec attendu ne bloque pas, une réussite inattendue est signalée. */
export function classer(resultats, defauts) {
  return resultats.map((r) => {
    const connu = defauts[r.id];
    if (!connu) return { ...r, groupe: "socle", statutFinal: r.statut };
    let statutFinal = r.statut;
    if (r.statut === "echoue") statutFinal = "defaut_connu";
    else if (r.statut === "non_execute") statutFinal = "non_execute";   // non confirmé : ni succès, ni défaut constaté
    else if (r.statut === "reussi") statutFinal = "corrige";
    return { ...r, groupe: "defauts_connus", lot: connu.lot, resume: connu.resume, statutFinal };
  });
}

export function verdict(classes) {
  const socle = classes.filter((r) => r.groupe === "socle");
  const bloquants = socle.filter((r) => r.statutFinal === "echoue" || r.statutFinal === "non_execute");
  // (un défaut connu non exécuté n'est pas bloquant : il est seulement rapporté « non exécuté »)
  return {
    vert: bloquants.length === 0,
    bloquants: bloquants.map((r) => r.id),
    reussis: classes.filter((r) => r.statutFinal === "reussi" || r.statutFinal === "corrige").length,
    echoues: bloquants.length,
    defautsConnus: classes.filter((r) => r.statutFinal === "defaut_connu").map((r) => r.id),
    corriges: classes.filter((r) => r.statutFinal === "corrige").map((r) => r.id),
    nonVerifiables: classes.filter((r) => r.statutFinal === "non_verifiable").length,
    total: classes.length,
  };
}

const propre = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim();
const html = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function resultatLisible(r) {
  const s = STATUTS[r.statutFinal];
  if (r.statutFinal === "defaut_connu") return `${s.signe} ${s.libelle} — ${/^\d/.test(r.lot) ? `corrigé par le LOT ${r.lot}` : `correction ${r.lot}`}`;
  if (r.statutFinal === "corrige") return `${s.signe} ${s.libelle} — à retirer de la liste des défauts connus (LOT ${r.lot})`;
  return `${s.signe} ${s.libelle}`;
}

function enTete(contexte, v) {
  const lignes = [];
  lignes.push(`# Téléphone virtuel — ${contexte.android}`);
  lignes.push("");
  if (contexte.partiel) lignes.push(`**Essai PARTIEL** (\`${contexte.partiel.replace(/[`\n]/g, " ")}\`) : il ne remplace pas le parcours complet.`, "");
  lignes.push(`Essai ${contexte.partiel ? "" : "complet "}de la famille fictive **DURAND** (parent \`parent@exemple.fr\`, enfant **Léa**) sur un téléphone Android virtuel, ` +
    `avec un serveur de test jetable. Aucune donnée réelle. Commit \`${contexte.commit}\`, le ${contexte.date}.`);
  lignes.push("");
  lignes.push(v.vert
    ? `**Verdict : ✅ ${contexte.partiel ? "les vérifications demandées passent" : "tout le socle fonctionne"}** (${v.reussis} vérifications réussies sur ${v.total}).`
    : `**Verdict : ❌ ${v.echoues} vérification(s) du socle en échec** : ${v.bloquants.join(", ")}.`);
  if (v.defautsConnus.length) lignes.push(`\n⚠️ ${v.defautsConnus.length} défaut(s) déjà connu(s), confirmé(s) par cet essai et en cours de correction (ils ne bloquent pas) : ${v.defautsConnus.join(", ")}.`);
  if (v.corriges.length) lignes.push(`\n🎉 ${v.corriges.length} défaut(s) connu(s) maintenant corrigé(s) : ${v.corriges.join(", ")}.`);
  if (v.nonVerifiables) lignes.push(`\n➖ ${v.nonVerifiables} point(s) impossible(s) à prouver sur un téléphone virtuel : à vérifier sur le vrai téléphone (docs/16-TELEPHONE-VIRTUEL.md).`);
  return lignes;
}

export function markdown(classes, scenarios, contexte) {
  const v = verdict(classes);
  const lignes = enTete(contexte, v);
  for (const s of scenarios) {
    const siens = classes.filter((r) => r.scenario === s.id);
    if (!siens.length) continue;
    lignes.push("", `## ${s.id} — ${s.titre}`, "", "| Fonction vérifiée | Résultat | Ce qui a été observé |", "|---|---|---|");
    for (const r of siens) lignes.push(`| ${propre(r.fonction)} | ${propre(resultatLisible(r))} | ${propre(r.detail)} |`);
  }
  lignes.push("", "_Rapport produit automatiquement par le workflow « Téléphone virtuel (E2E) ». Les captures d'écran sont dans le fichier `rapport.html` de l'artefact du job._");
  return lignes.join("\n") + "\n";
}

export function pageHtml(classes, scenarios, contexte, captures, dossier) {
  const v = verdict(classes);
  const image = (c) => {
    const chemin = join(dossier, "captures", c.fichier);
    if (!existsSync(chemin)) return "";
    const donnees = readFileSync(chemin).toString("base64");
    return `<figure><img alt="${html(c.legende)}" src="data:image/png;base64,${donnees}"><figcaption>${html(c.legende)}</figcaption></figure>`;
  };
  const corps = [];
  for (const s of scenarios) {
    const siens = classes.filter((r) => r.scenario === s.id);
    if (!siens.length) continue;
    corps.push(`<section><h2>${html(s.id)} — ${html(s.titre)}</h2><table><thead><tr><th>Fonction vérifiée</th><th>Résultat</th><th>Ce qui a été observé</th></tr></thead><tbody>`);
    for (const r of siens) corps.push(`<tr class="${r.statutFinal}"><td>${html(r.fonction)}</td><td>${html(resultatLisible(r))}</td><td>${html(r.detail)}</td></tr>`);
    corps.push("</tbody></table>");
    const images = captures.filter((c) => c.scenario === s.id).map(image).join("");
    if (images) corps.push(`<div class="captures">${images}</div>`);
    corps.push("</section>");
  }
  const resume = enTete(contexte, v).slice(2).filter(Boolean).map((l) => `<p>${html(l).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`(.+?)`/g, "<code>$1</code>")}</p>`).join("");
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Téléphone virtuel — ${html(contexte.android)}</title>
<style>
body{font-family:system-ui,sans-serif;margin:0 auto;max-width:1100px;padding:24px;color:#2a2330;background:#fbf6ef;line-height:1.5}
h1{font-size:26px}h2{font-size:19px;margin-top:36px}
table{border-collapse:collapse;width:100%;background:#fff}th,td{border:1px solid #e3dbd0;padding:8px 10px;text-align:left;vertical-align:top;font-size:14.5px}
th{background:#f1e9dd}tr.echoue td,tr.non_execute td{background:#fde8e6}tr.defaut_connu td{background:#fff4d6}tr.non_verifiable td{background:#f0f0f0}
.captures{display:flex;flex-wrap:wrap;gap:14px;margin-top:14px}figure{margin:0;width:230px}
figure img{width:100%;border:1px solid #cfc6ba;border-radius:8px}figcaption{font-size:12.5px;color:#6b6472}
code{background:#efe7db;padding:1px 4px;border-radius:4px}
</style></head><body><h1>Téléphone virtuel — ${html(contexte.android)}</h1>${resume}${corps.join("\n")}
<p><small>Rapport produit automatiquement par le workflow « Téléphone virtuel (E2E) ». Données fictives uniquement.</small></p></body></html>`;
}

export function ecrire(dossier, resultats, scenarios, contexte, captures, defauts) {
  const classes = classer(resultats, defauts);
  const v = verdict(classes);
  writeFileSync(join(dossier, "resultats.json"), JSON.stringify({ contexte, verdict: v, resultats: classes }, null, 2));
  writeFileSync(join(dossier, "rapport.md"), markdown(classes, scenarios, contexte));
  writeFileSync(join(dossier, "rapport.html"), pageHtml(classes, scenarios, contexte, captures, dossier));
  return v;
}
