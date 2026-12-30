import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const racine = fileURLToPath(new URL("../../../", import.meta.url));

// Lire les appels, y compris multilignes et imbriqués, sans exécuter les scripts.
function verifier(source, fichier) {
  const arbre = ts.createSourceFile(fichier, source, ts.ScriptTarget.Latest, true);
  const noms = new Set(["spawn", "spawnSync", "execFile", "execFileSync", "execSync"]);
  function visiter(n) {
    if (ts.isImportSpecifier(n) && noms.has(n.propertyName?.text)) noms.add(n.name.text);
    if (ts.isCallExpression(n) && noms.has(n.expression.name?.text ?? n.expression.text)) {
      const lieu = fichier + ":" + (arbre.getLineAndCharacterOfPosition(n.getStart()).line + 1);
      const options = n.arguments.find(ts.isObjectLiteralExpression);
      assert.ok(options, lieu + " — options explicites requises");
      const valeurs = new Map();
      for (const p of options.properties) {
        if (ts.isShorthandPropertyAssignment(p)) { valeurs.set(p.name.text, p.name.text); continue; }
        assert.ok(ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name), lieu + " — options non vérifiables");
        valeurs.set(p.name.text, p.initializer.getText(arbre));
      }
      assert.equal(valeurs.get("windowsHide"), "true", lieu + " — windowsHide obligatoire");
      assert.match(valeurs.get("detached") ?? "false", /^(false|process\.platform\s*!==\s*["']win32["'])$/,
        lieu + " — processus détaché sous Windows");
    }
    ts.forEachChild(n, visiter);
  }
  visiter(arbre);
}

test("Windows — les scripts et parcours lancent leurs processus sans fenêtre", () => {
  const fichiers = ["apps/parent-web/vite.config.ts"];
  for (const dossier of ["apps/parent-web/scripts", "apps/parent-web/e2e", "apps/child-android/listes-sites", "e2e"]) {
    for (const nom of readdirSync(join(racine, dossier), { recursive: true })) {
      if (/\.[cm]?[jt]s$/.test(nom)) fichiers.push(join(dossier, nom));
    }
  }
  for (const fichier of fichiers) verifier(readFileSync(join(racine, fichier), "utf8"), fichier);
});

test("Windows — le contrôle refuse une fenêtre ou un détachement même avec windowsHide", () => {
  assert.throws(() => verifier("spawn(cmd, [], { stdio: 'pipe' })", "essai.mjs"), /windowsHide obligatoire/);
  assert.throws(() => verifier("spawn(cmd, [], { windowsHide: true, detached: true })", "essai.mjs"), /détaché/);
});
