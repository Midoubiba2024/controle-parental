import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { boutonRetirer } from "../lib/console.mjs";

const catalogue = readFileSync(new URL("../../../apps/parent-web/src/i18n/locales/fr.ts", import.meta.url), "utf8");
const texte = (cle) => catalogue.match(new RegExp(`^\\s+${cle}: "(.+)",$`, "m"))[1];
const dire = (modele, valeurs) => modele.replace(/\{(\w+)\}/g, (_, v) => valeurs[v]);

test("le bouton « Retirer » est reconnu avec ou sans la date d'appairage, sans confondre deux téléphones", () => {
  const seul = dire(texte("deviceRevokeLabel"), { name: "Tel (A15)" });
  const date = dire(texte("dateAt"), { date: "31/12", time: "13:37" });
  const homonyme = dire(texte("deviceRevokeLabel"), { name: dire(texte("nameWithDate"), { name: "Tel (A15)", date }) });
  assert.match(seul, boutonRetirer("Tel (A15)"));
  assert.match(homonyme, boutonRetirer("Tel (A15)"));
  assert.doesNotMatch(dire(texte("deviceRevokeLabel"), { name: "Tel (A15) bis" }), boutonRetirer("Tel (A15)"));
  assert.doesNotMatch(texte("deviceRevokeConfirmButton"), boutonRetirer("Tel (A15)"));
});
