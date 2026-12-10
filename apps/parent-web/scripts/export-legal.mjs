#!/usr/bin/env node
/* =============================================================================
   LOT 15 — Copie lisible des textes légaux dans docs/legal/, générée depuis le
   catalogue de la console (src/i18n/locales/fr.ts, clé `legal`) : UNE seule
   source. `npm run legal:export` réécrit les fichiers ; `npm run test:logic`
   échoue s'ils ne correspondent plus au catalogue.
   ============================================================================= */
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const LEGAL_DIR = join(root, "../../docs/legal");
export const LEGAL_FILES = {
  policy: "politique-confidentialite.md",
  child6: "notice-enfant-6-10-ans.md",
  child11: "notice-enfant-11-ans-et-plus.md",
};

export async function loadFr() {
  const out = ts.transpileModule(readFileSync(join(root, "src/i18n/locales/fr.ts"), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  const dir = mkdtempSync(join(tmpdir(), "legal-"));
  try {
    writeFileSync(join(dir, "fr.mjs"), out);
    return (await import(pathToFileURL(join(dir, "fr.mjs")).href)).default;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function legalVersion() {
  return readFileSync(join(root, "src/lib/legal.ts"), "utf8").match(/LEGAL_VERSION = "([^"]+)"/)[1];
}

/** LOT 21 — version propre aux notices enfant (CHILD_NOTICE_VERSION, src/lib/legal.ts). */
export function childNoticeVersion() {
  return readFileSync(join(root, "src/lib/legal.ts"), "utf8").match(/CHILD_NOTICE_VERSION = "([^"]+)"/)[1];
}

/** Version affichée d'un document : la politique suit LEGAL_VERSION, les notices enfant la leur. */
export function versionOf(doc) {
  return doc === "policy" ? legalVersion() : childNoticeVersion();
}

/** Markdown d'un document (même découpage que la console : « • » = puce). */
export function renderMarkdown(doc, fr, version) {
  const d = fr.legal[doc];
  const lines = [
    `<!-- Fichier GÉNÉRÉ depuis apps/parent-web/src/i18n/locales/fr.ts (clé legal.${doc}) : ne pas modifier ici. -->`,
    `<!-- Régénérer : cd apps/parent-web && npm run legal:export -->`,
    "",
    `# ${d.title}`,
    "",
    `Version du ${version}. Texte affiché dans la console parent, page Confidentialité.`,
    "",
  ];
  for (const [k, v] of Object.entries(d)) {
    if (k === "title") continue;
    lines.push(`## ${v.title}`, "");
    for (const chunk of v.body.split(/\n\s*\n/)) {
      for (const line of chunk.split("\n").map((l) => l.trim()).filter(Boolean)) {
        lines.push(line.startsWith("•") ? `- ${line.replace(/^•\s*/, "")}` : line);
      }
      lines.push("");
    }
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

/* LOT 21 — Notices enfant EMBARQUÉES dans l'app Android (écran d'accord après
   l'appairage) : mêmes lignes que docs/legal/notice-enfant-*.md, même version.
   NoticeEnfantVersionTest (JVM, app enfant) compare ce fichier aux notices ;
   test:logic vérifie qu'il est à jour. */
export const ANDROID_NOTICES = join(root, "../child-android/app/src/main/res/values/notices_enfant.xml");
export const ANDROID_NOTICE_DOCS = ["child6", "child11"];

/** Échappement d'une valeur de ressource Android (strings.xml). */
function androidEscape(text) {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/'/g, "\\'").replace(/"/g, '\\"')
    .replace(/^([@?])/, "\\$1");
}

/** Lignes d'une notice telles qu'en Markdown, après l'en-tête « Version du … ». */
export function noticeLines(doc, fr, version) {
  const md = renderMarkdown(doc, fr, version).split("\n");
  const start = md.findIndex((l) => l.startsWith("Version du "));
  return md.slice(start + 1).filter((l) => l.trim() !== "");
}

export function renderAndroidNotices(fr, version) {
  const out = [
    '<?xml version="1.0" encoding="utf-8"?>',
    "<!-- Fichier GÉNÉRÉ depuis apps/parent-web/src/i18n/locales/fr.ts (clés legal.child6 / legal.child11) : ne pas modifier ici. -->",
    "<!-- Régénérer : cd apps/parent-web && npm run legal:export. Lignes : « ## » = titre de section, « - » = puce. -->",
    '<resources xmlns:tools="http://schemas.android.com/tools" tools:locale="fr" tools:ignore="MissingTranslation">',
    `    <string name="notice_version" translatable="false">${version}</string>`,
  ];
  for (const doc of ANDROID_NOTICE_DOCS) {
    out.push(`    <string name="notice_${doc}_title">${androidEscape(fr.legal[doc].title)}</string>`);
    out.push(`    <string-array name="notice_${doc}_lines">`);
    for (const line of noticeLines(doc, fr, version)) out.push(`        <item>${androidEscape(line)}</item>`);
    out.push("    </string-array>");
  }
  out.push("</resources>");
  return out.join("\n") + "\n";
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fr = await loadFr();
  mkdirSync(LEGAL_DIR, { recursive: true });
  for (const [doc, file] of Object.entries(LEGAL_FILES)) {
    writeFileSync(join(LEGAL_DIR, file), renderMarkdown(doc, fr, versionOf(doc)));
    console.log(`✓ docs/legal/${file}`);
  }
  writeFileSync(ANDROID_NOTICES, renderAndroidNotices(fr, childNoticeVersion()));
  console.log("✓ apps/child-android/app/src/main/res/values/notices_enfant.xml");
}
