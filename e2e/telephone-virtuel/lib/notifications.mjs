// Garde-fou statique : chaque notification de l'appli enfant a son PROPRE numéro.
// Pour Android, deux notifications d'une même appli qui portent le même numéro sont UNE
// seule notification : la seconde remplace la première, et annuler l'une efface l'autre.
// L'enfant perdrait alors un signal visible (« supervision active », « filtrage coupé »…).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

function fichiersKotlin(dossier) {
  const liste = [];
  for (const nom of readdirSync(dossier)) {
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) liste.push(...fichiersKotlin(chemin));
    else if (nom.endsWith(".kt")) liste.push(chemin);
  }
  return liste;
}

/** Rend { numeros: [{ valeur, plage, nom, fichier }], doublons: [texte] } pour app/src/main/java. */
export function inventaireNotifications(racineSources) {
  const sources = fichiersKotlin(racineSources).map((f) => ({ fichier: f, texte: readFileSync(f, "utf8") }));
  // Constante -> { valeur, nom, fichier de DÉCLARATION } (une même constante utilisée
  // dans plusieurs fichiers reste un seul numéro).
  const constantes = new Map();
  for (const { fichier, texte } of sources) {
    const court = relative(racineSources, fichier);
    for (const m of texte.matchAll(/const val ([A-Z][A-Z0-9_]*)\s*(?::\s*Int\s*)?=\s*(\d+)\b/g)) {
      const decl = { valeur: Number(m[2]), nom: m[1], fichier: court };
      constantes.set(`${fichier}::${m[1]}`, decl);
      for (const o of texte.matchAll(/(?:object|class) (\w+)/g)) constantes.set(`${o[1]}.${m[1]}`, decl);
    }
  }
  const numeros = [];
  const ajouter = (valeur, plage, nom, fichier) => {
    if (!numeros.some((n) => n.nom === nom && n.fichier === fichier)) numeros.push({ valeur, plage, nom, fichier });
  };
  for (const { fichier, texte } of sources) {
    const court = relative(racineSources, fichier);
    for (const m of texte.matchAll(/(?:\.notify|startForeground)\(\s*(?:this\s*,\s*)?([A-Za-z_][\w.]*)/g)) {
      const decl = constantes.get(`${fichier}::${m[1]}`) ?? constantes.get(m[1]);
      if (decl) ajouter(decl.valeur, 1, decl.nom, decl.fichier);
    }
    // Numéros calculés à partir d'une base (ex. messages : BASE + 0..999).
    for (const m of texte.matchAll(/const val ([A-Z0-9_]*NOTIF[A-Z0-9_]*BASE)\s*=\s*(\d+)/g)) ajouter(Number(m[2]), 1000, m[1], court);
    // Constantes de numéro de notification déclarées même si l'appel passe par une variable.
    for (const m of texte.matchAll(/const val ([A-Z0-9_]*NOTIF[A-Z0-9_]*ID)\s*=\s*(\d+)/g)) ajouter(Number(m[2]), 1, m[1], court);
  }
  const doublons = [];
  for (let i = 0; i < numeros.length; i++) {
    for (let j = i + 1; j < numeros.length; j++) {
      const a = numeros[i]; const b = numeros[j];
      if (a.valeur < b.valeur + b.plage && b.valeur < a.valeur + a.plage) {
        doublons.push(`${a.nom} (${a.fichier}) = ${a.valeur}${a.plage > 1 ? `…${a.valeur + a.plage - 1}` : ""} et ${b.nom} (${b.fichier}) = ${b.valeur}${b.plage > 1 ? `…${b.valeur + b.plage - 1}` : ""}`);
      }
    }
  }
  return { numeros, doublons };
}
