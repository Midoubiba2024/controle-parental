#!/usr/bin/env node
// LOT 18 — Contrôle rapide (sans émulateur) du manifeste latest.json produit par le
// script de publication (.github/scripts/publier-app-enfant.sh) pour un APK construit :
// exactement ce que l'app lira (UpdatePolicy.parseManifest).
//   node garde-fous-manifeste.mjs <latest.json> <apk>
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";

const [fichier, apk] = process.argv.slice(2);
const m = JSON.parse(readFileSync(fichier, "utf8"));
const ecarts = [];
const verifier = (ok, message) => { if (!ok) ecarts.push(message); };
verifier(Number.isInteger(m.versionCode) && m.versionCode > 0, `versionCode invalide : ${m.versionCode}`);
verifier(typeof m.apkUrl === "string" && m.apkUrl.startsWith("https://") && m.apkUrl.endsWith(".apk"), `apkUrl invalide : ${m.apkUrl}`);
verifier(/^[0-9a-f]{64}$/.test(m.sha256 ?? ""), "sha256 absent ou mal formé");
verifier(m.sha256 === createHash("sha256").update(readFileSync(apk)).digest("hex"), "sha256 différent de celui de l'APK");
verifier(m.size === statSync(apk).size, `taille ${m.size} différente de celle de l'APK`);
verifier(/^[0-9a-f]{64}$/.test(m.signingCertSha256 ?? ""), "empreinte du certificat de signature absente ou mal formée");
verifier(typeof m.versionName === "string" && m.versionName.length > 0 && m.versionName.length <= 64, "versionName invalide");
for (const e of ecarts) console.log(`::error title=Manifeste de mise à jour::${e}`);
console.log(ecarts.length ? `${ecarts.length} écart(s).` : `Manifeste conforme : version ${m.versionCode} (${m.versionName}), ${m.size} octets, certificat ${m.signingCertSha256.slice(0, 12)}…`);
process.exit(ecarts.length ? 1 : 0);
