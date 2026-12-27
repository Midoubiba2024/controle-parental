#!/usr/bin/env node
/* =============================================================================
   Émojis dans les messages du parent à l'enfant : logique PURE (src/lib/emoji.ts),
   liste proposée (src/lib/emojiData.ts) et accord avec le catalogue, le serveur et
   l'application enfant. Lancé par npm run test:logic. Données fictives.
   ============================================================================= */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const depot = join(root, "..", "..");

/** Transpile un module .ts PUR (aucun import à l'exécution) et l'importe. */
async function charger(rel) {
  const js = ts.transpileModule(readFileSync(join(root, rel), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  assert.doesNotMatch(js, /^\s*import\s/m, `${rel} doit rester sans import`);
  return import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
}
const E = await charger("src/lib/emoji.ts");
const { EMOJI_GROUPS } = await charger("src/lib/emojiData.ts");
const fr = (await charger("src/i18n/locales/fr.ts")).default;

// Émojis faits de plusieurs « caractères » : longueur en unités UTF-16 entre parenthèses.
const FAMILLE = "👨\u200D👩\u200D👧\u200D👦";   // quatre personnes liées (11)
const DRAPEAU = "🇫🇷";                            // deux indicateurs régionaux (4)
const POUCE_TEINTE = "👍🏽";                       // pouce et teinte de peau (4)
const COEUR = "❤\uFE0F";                          // cœur et dessin en couleur (2)
const E_ACCENT = "e\u0301";                       // « é » en deux caractères (2)
const COMPOSES = [FAMILLE, DRAPEAU, POUCE_TEINTE, COEUR, E_ACCENT, "🏴\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}", "1\uFE0F\u20E3"];

const entiers = (texte, attendus, quoi) => assert.deepEqual([...E.graphemes(texte)], attendus, quoi);

test("un émoji composé est UN seul signe, avec le découpage du navigateur comme avec celui de secours", () => {
  for (const emoji of COMPOSES) {
    entiers(emoji, [emoji], `navigateur : ${emoji}`);
    assert.deepEqual([...E.graphemesDeSecours(emoji)], [emoji], `secours : ${emoji}`);
  }
  const phrase = `Bravo ${FAMILLE}${DRAPEAU} ${POUCE_TEINTE}${COEUR}!`;
  const attendus = ["B", "r", "a", "v", "o", " ", FAMILLE, DRAPEAU, " ", POUCE_TEINTE, COEUR, "!"];
  entiers(phrase, attendus, "phrase mêlée");
  assert.deepEqual([...E.graphemesDeSecours(phrase)], attendus, "phrase mêlée, découpage de secours");
});

test("le découpage de secours ne sépare jamais ce que le navigateur garde entier", () => {
  const tous = EMOJI_GROUPS.flatMap((g) => g.emojis).join("") + COMPOSES.join("x") + "Léa et l’école\r\nà 16 h";
  const secours = [...E.graphemesDeSecours(tous)];
  assert.equal(secours.join(""), tous, "rien n'est perdu");
  // Chaque limite du découpage de secours est aussi une limite du découpage du navigateur.
  const limites = new Set();
  let fin = 0;
  for (const g of E.graphemes(tous)) limites.add(fin += g.length);
  fin = 0;
  for (const g of secours) assert.ok(limites.has(fin += g.length), `coupe au milieu d'un signe, à ${fin}`);
});

test("couper à la limite : jamais un demi-émoji, et rien si le texte tient", () => {
  assert.equal(E.cutText("Bonjour", 500), "Bonjour");
  assert.equal(E.cutText("a".repeat(900), 500).length, 500, "texte simple : 500 caractères exactement");
  for (const emoji of COMPOSES) {
    const texte = "ab" + emoji;
    for (let max = 0; max <= texte.length; max++) {
      const coupe = E.cutText(texte, max);
      assert.ok(coupe.length <= max, `${emoji} : dépasse ${max}`);
      assert.ok(coupe === texte || coupe === "ab".slice(0, Math.min(max, 2)), `${emoji} coupé en deux à ${max} : « ${coupe} »`);
    }
  }
  // 498 lettres puis une famille (11) : elle n'entre pas, elle part entière.
  assert.equal(E.cutText("a".repeat(498) + FAMILLE, 500), "a".repeat(498));
  assert.equal(E.cutText("a".repeat(489) + FAMILLE + "b", 500), "a".repeat(489) + FAMILLE, "la famille tient juste, pas la lettre d'après");
});

test("début d'un texte pour un libellé : compté en signes, pas en demi-émojis", () => {
  assert.equal(E.firstGraphemes("Coucou Léa", 6), "Coucou");
  assert.equal(E.firstGraphemes(`${FAMILLE}${DRAPEAU}${POUCE_TEINTE} ok`, 2), FAMILLE + DRAPEAU);
  assert.equal(E.firstGraphemes("ok", 40), "ok");
  assert.equal(E.firstGraphemes("", 40), "");
});

test("ajouter un émoji : à la place du curseur ou de la sélection, curseur juste après", () => {
  assert.deepEqual(E.insertAt("Bravo !", 5, 5, " 👍", 500), { text: "Bravo 👍 !", caret: 8 });
  assert.deepEqual(E.insertAt("", 0, 0, "😀", 500), { text: "😀", caret: 2 });
  assert.deepEqual(E.insertAt("À table", 7, 7, COEUR, 500), { text: "À table" + COEUR, caret: 9 });
  assert.deepEqual(E.insertAt("un mot ici", 3, 6, "😀", 500), { text: "un 😀 ici", caret: 5 }, "la sélection est remplacée");
  assert.deepEqual(E.insertAt("un mot ici", 6, 3, "😀", 500), { text: "un 😀 ici", caret: 5 }, "sélection faite à reculons");
  assert.deepEqual(E.insertAt("abc", 99, 99, "😀", 500), { text: "abc😀", caret: 5 }, "curseur au-delà de la fin : à la fin");
});

test("ajouter un émoji : jamais au milieu d'un autre", () => {
  // Curseur annoncé au milieu de la famille (ne devrait pas arriver) : l'ajout se fait après elle.
  assert.deepEqual(E.insertAt(FAMILLE, 3, 3, "😀", 500), { text: FAMILLE + "😀", caret: FAMILLE.length + 2 });
  // Sélection qui s'arrête au milieu du drapeau : le drapeau entier est remplacé, pas sa moitié.
  assert.deepEqual(E.insertAt("a" + DRAPEAU + "b", 1, 3, "😀", 500), { text: "a😀b", caret: 3 });
});

test("ajouter un émoji : s'il n'entre pas, rien n'est ajouté (jamais une moitié)", () => {
  assert.equal(E.insertAt("a".repeat(499), 499, 499, "😀", 500), null);
  assert.deepEqual(E.insertAt("a".repeat(498), 498, 498, "😀", 500), { text: "a".repeat(498) + "😀", caret: 500 });
  // Une sélection remplacée libère sa place.
  assert.deepEqual(E.insertAt("a".repeat(500), 0, 2, "😀", 500), { text: "😀" + "a".repeat(498), caret: 2 });
});

test("après une frappe : ce qui dépasse est retiré par signes entiers, juste avant le curseur", () => {
  assert.deepEqual(E.fitTyped("Bonjour", 7, 500), { text: "Bonjour", caret: 7 }, "dans la limite : rien ne change");
  // À la fin : la famille tapée à 495 n'entre pas (495 + 11 > 500) : elle n'est pas gardée à moitié.
  const plein = "a".repeat(495);
  assert.deepEqual(E.fitTyped(plein + FAMILLE, 506, 500), { text: plein, caret: 495 });
  // Collé au milieu : seule la fin du collage est retirée, la suite déjà écrite reste.
  const colle = "b".repeat(8) + POUCE_TEINTE;                        // 12 unités
  const avant = "a".repeat(250), apres = "c".repeat(244);              // il reste 6 unités
  assert.deepEqual(E.fitTyped(avant + colle + apres, 262, 500), { text: avant + "b".repeat(6) + apres, caret: 256 });
  // Le pouce teinté (4) collé là où il reste 3 unités : rien de lui ne reste.
  assert.deepEqual(E.fitTyped("a".repeat(497) + POUCE_TEINTE, 501, 500), { text: "a".repeat(497), caret: 497 });
  // Curseur inconnu ou hors du texte : coupe à la fin.
  assert.deepEqual(E.fitTyped("a".repeat(600), 9999, 500), { text: "a".repeat(500), caret: 500 });
  assert.deepEqual(E.fitTyped("a".repeat(600), 0, 500), { text: "a".repeat(500), caret: 500 }, "texte déjà trop long avant le curseur");
});

test("un texte dans la limite ici est toujours accepté par le serveur, qui compte en caractères Unicode", () => {
  // char_length (PostgreSQL) = nombre de caractères Unicode ≤ length (unités UTF-16).
  for (const texte of [FAMILLE.repeat(40), "é".repeat(500), DRAPEAU.repeat(125), "a".repeat(500)]) {
    const garde = E.cutText(texte, 500);
    assert.ok([...garde].length <= garde.length && garde.length <= 500, "caractères ≤ unités ≤ limite");
  }
});

test("les limites de l'application parent sont celles du serveur et de l'application enfant", () => {
  const lire = (chemin) => readFileSync(join(depot, chemin), "utf8");
  const constante = (chemin, nom) => Number(lire(chemin).match(new RegExp(`${nom}\\s*=\\s*(\\d+)`))[1]);
  // Page « Messages » : messages.body, 1 à 2000 caractères (0011).
  const page = lire("apps/parent-web/src/components/views/MessagesView.tsx");
  assert.equal(Number(page.match(/MESSAGE_BODY_MAX = (\d+)/)[1]),
    Number(lire("supabase/migrations/0011_l5_internal_messages.sql").match(/char_length\(body\) between 1 and (\d+)/)[1]));
  // Message de « Pause & verrouillage » : 500, côté serveur (dernière garde des commandes) et côté téléphone.
  const max = constante("apps/parent-web/src/lib/commands.ts", "MESSAGE_MAX");
  const migrations = join(depot, "supabase/migrations");
  const gardes = readdirSync(migrations).sort().map((f) => readFileSync(join(migrations, f), "utf8"))
    .flatMap((sql) => [...sql.matchAll(/char_length\(new\.payload ->> 'message'\) > (\d+)/g)].map((m) => Number(m[1])));
  assert.ok(gardes.length > 0, "garde du serveur introuvable");
  assert.equal(gardes.at(-1), max);
  assert.equal(constante("apps/child-android/app/src/main/java/fr/controleparental/child/enforce/PauseTimer.kt", "MAX_MESSAGE"), max);
  // « À table ! » part dans une commande message : sa limite ne dépasse pas celle des commandes.
  assert.ok(constante("apps/parent-web/src/lib/familyPause.ts", "FAMILY_MESSAGE_MAX") <= max);
});

test("panneau : flèche vers le bas ou le haut → case la plus proche dans la rangée d'à côté, d'un groupe à l'autre", () => {
  // Un groupe de 3 + 2 cases, puis plus bas (son titre entre les deux) un groupe de 3 cases.
  const cases = [[0, 0], [0, 50], [0, 100], [50, 0], [50, 50], [130, 0], [130, 50], [130, 100]].map(([top, left]) => ({ top, left }));
  assert.equal(E.rowNeighbour(cases, 1, 1), 4, "même colonne, rangée du dessous");
  assert.equal(E.rowNeighbour(cases, 2, 1), 4, "rangée plus courte : la case la plus proche");
  assert.equal(E.rowNeighbour(cases, 4, 1), 6, "dernière rangée d'un groupe : première du groupe suivant");
  assert.equal(E.rowNeighbour(cases, 7, -1), 4, "et retour");
  assert.equal(E.rowNeighbour(cases, 0, -1), -1, "première rangée : rien au-dessus");
  assert.equal(E.rowNeighbour(cases, 6, 1), -1, "dernière rangée : rien au-dessous");
  assert.equal(E.rowNeighbour(cases, 99, 1), -1, "case inconnue");
});

test("liste proposée : un seul signe par entrée, en couleur, sans doublon, sans drapeau ni émoji composé", () => {
  const vus = new Set();
  for (const { id, emojis } of EMOJI_GROUPS) {
    assert.ok(emojis.length >= 8, `groupe ${id} : au moins une ligne d'émojis`);
    for (const emoji of emojis) {
      assert.deepEqual([...E.graphemes(emoji)], [emoji], `${id} : « ${emoji} » n'est pas un seul signe`);
      assert.match(emoji, /^(?:\p{Emoji_Presentation}|\p{Emoji}\uFE0F)$/u, `${id} : « ${emoji} » peut s'afficher en noir et blanc (ajouter \\uFE0F) ou n'est pas un émoji simple`);
      assert.doesNotMatch(emoji, /[\u200D\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}]/u, `${id} : « ${emoji} » est composé`);
      assert.ok(!vus.has(emoji), `« ${emoji} » est proposé deux fois`);
      vus.add(emoji);
    }
  }
});

test("chaque groupe a son titre dans le catalogue, et le catalogue aucun titre en trop", () => {
  assert.deepEqual(Object.keys(fr.emoji.groups).sort(), EMOJI_GROUPS.map((g) => g.id).sort());
  for (const titre of Object.values(fr.emoji.groups)) assert.ok(titre.trim().length > 0);
});
