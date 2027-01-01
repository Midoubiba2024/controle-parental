// Un texte au pluriel est reconnu quelle que soit la quantité (S08.2 sans S02, vu le 25 décembre 2026).
//   node --test e2e/telephone-virtuel/essais/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { egal, estTexte, motifParmi, texteAppli } from "../lib/textes.mjs";

test("« réglages déjà activés » : un seul ou plusieurs, le même texte de l'appli", () => {
  for (const affiche of ["Voir 1 réglage déjà activé", "Voir les 4 réglages déjà activés"]) {
    assert.ok(estTexte(affiche, "settings_granted_show"), affiche);
    assert.match(affiche, motifParmi("settings_show_detail", "settings_granted_show"));
  }
  assert.equal(estTexte("Masquer 1 réglage déjà activé", "settings_granted_show"), false);
});

test("Android peut conserver ou retirer les isolats du nom bilingue", () => {
  assert.equal(texteAppli("app_name"), "\u2067أمانة\u2069 Amana");
  assert.ok(egal("أمانة Amana", "app_name"));
  assert.equal(egal("Amana", "app_name"), false);
  assert.equal(egal("أمانة", "app_name"), false);
});
