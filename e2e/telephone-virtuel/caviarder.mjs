#!/usr/bin/env node
// LOT 13c — Avant toute publication d'artefact : caviarde, dans les fichiers texte du dossier
// de sortie, les codes d'appairage de l'essai, les jetons de session (JWT) et la clé du
// serveur local, puis VÉRIFIE qu'il n'en reste aucun (échec sinon). Les captures d'écran de
// la console masquent déjà le code d'appairage (lib/console.mjs).
//   node caviarder.mjs <dossier de sortie>
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { extname, join } from "node:path";

const dossier = process.argv[2];
if (!dossier || !existsSync(dossier)) { console.log(`Rien à caviarder (${dossier}).`); process.exit(0); }

const TEXTE = new Set([".txt", ".md", ".html", ".json", ".xml", ".log", ".csv"]);
const MASQUE = "[masqué]";
const fichierSecrets = process.env.SECRETS_ESSAI;
const secrets = new Set();
if (fichierSecrets && existsSync(fichierSecrets)) {
  for (const l of readFileSync(fichierSecrets, "utf8").split("\n").map((x) => x.trim()).filter((x) => x.length >= 6)) {
    secrets.add(l);
    if (/^[0-9A-Z]{10}$/.test(l)) secrets.add(`${l.slice(0, 5)}-${l.slice(5)}`);
  }
}
if (process.env.SUPABASE_ANON_KEY) secrets.add(process.env.SUPABASE_ANON_KEY);
const JWT = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g;
const MOTS = /service_role|SERVICE_ROLE_KEY|sb_secret_[A-Za-z0-9_-]+/g;

function fichiers(d) {
  return readdirSync(d).flatMap((n) => {
    const c = join(d, n);
    return statSync(c).isDirectory() ? fichiers(c) : [c];
  });
}

const echapper = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const motifSecrets = secrets.size ? new RegExp([...secrets].sort((a, b) => b.length - a.length).map(echapper).join("|"), "g") : null;
let modifies = 0;
const restes = [];
for (const f of fichiers(dossier).filter((x) => TEXTE.has(extname(x).toLowerCase()))) {
  const avant = readFileSync(f, "utf8");
  let apres = avant.replace(JWT, MASQUE).replace(MOTS, MASQUE);
  if (motifSecrets) apres = apres.replace(motifSecrets, MASQUE);
  if (apres !== avant) { writeFileSync(f, apres); modifies += 1; }
  // Contrôle : plus aucune valeur sensible.
  const verif = apres.match(JWT) || apres.match(MOTS) || (motifSecrets && apres.match(motifSecrets));
  if (verif) restes.push(`${f} : ${verif[0].slice(0, 12)}…`);
}
console.log(`${modifies} fichier(s) caviardé(s) ; ${secrets.size} valeur(s) suivie(s) (codes d'appairage, clé locale).`);
for (const r of restes) console.log(`::error title=Donnée sensible dans les artefacts::${r}`);
process.exit(restes.length ? 1 : 0);
