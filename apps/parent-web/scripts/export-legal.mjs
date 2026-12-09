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

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fr = await loadFr();
  const version = legalVersion();
  mkdirSync(LEGAL_DIR, { recursive: true });
  for (const [doc, file] of Object.entries(LEGAL_FILES)) {
    writeFileSync(join(LEGAL_DIR, file), renderMarkdown(doc, fr, version));
    console.log(`✓ docs/legal/${file}`);
  }
}
