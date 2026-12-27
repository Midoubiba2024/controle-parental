#!/usr/bin/env node
/* =============================================================================
   E-mail d'invitation automatique (0110) : logique PURE du ticket d'invitation
   (src/lib/inviteMail.ts) et accord avec le serveur et la fonction invite-mail.
   Lancé par npm run test:logic. Données fictives (parent2@exemple.fr).
   ============================================================================= */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const depot = join(root, "../..");
/** Transpile un module .ts PUR (aucun import à l'exécution) et l'importe. */
async function charger(chemin) {
  const js = ts.transpileModule(readFileSync(chemin, "utf8"),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  assert.ok(!/^\s*import\s/m.test(js), `${chemin} n'est pas pur`);
  return import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
}
const m = await charger(join(root, "src/lib/inviteMail.ts"));
const compte = await charger(join(root, "src/lib/accountLogic.ts"));
const fr = (await charger(join(root, "src/i18n/locales/fr.ts"))).default;
const fonction = await charger(join(depot, "supabase/functions/invite-mail/core.ts"));
const migration = readFileSync(join(depot, "supabase/migrations/0110_invitation_par_email.sql"), "utf8");
const textes = fr.views.family.invite;

test("serveur plus ancien ou envoi pas mis en service : les boutons de secours, comme avant", () => {
  for (const mail of [undefined, null, {}, "queued", 7, { status: "not_configured" }, { status: null }, { status: "inconnu" }]) {
    assert.equal(m.mailViewAfterCreate(mail), "manual", JSON.stringify(mail));
  }
});

test("après la création : envoi en cours, ou e-mail pas parti cette fois", () => {
  assert.equal(m.mailViewAfterCreate({ status: "queued" }), "checking");
  assert.equal(m.mailViewAfterCreate({ status: "sent" }), "sent");
  for (const status of ["capped", "unavailable", "failed"]) assert.equal(m.mailViewAfterCreate({ status }), "missed", status);
});

test("tous les états que le serveur rend à la création sont connus de l'application parent", () => {
  const corps = migration.slice(migration.indexOf("function app.invite_mail_send"), migration.indexOf("function app.invite_mail_collect"));
  const etats = [...new Set([...corps.matchAll(/'status', '(\w+)'/g)].map((x) => x[1]))].sort();
  assert.deepEqual(etats, ["capped", "not_configured", "queued", "unavailable"]);
  assert.deepEqual(etats.map((s) => m.mailViewAfterCreate({ status: s })), ["missed", "manual", "checking", "missed"]);
});

test("après chaque question au serveur : envoyé, encore en cours, ou secours", () => {
  assert.equal(m.mailViewAfterStatus("sent", false), "sent");
  assert.equal(m.mailViewAfterStatus("sent", true), "sent");
  assert.equal(m.mailViewAfterStatus("queued", false), "checking");
  assert.equal(m.mailViewAfterStatus(null, false), "checking", "réseau coupé un instant : on redemande");
  assert.equal(m.mailViewAfterStatus("queued", true), "missed", "jamais confirmé : secours");
  assert.equal(m.mailViewAfterStatus(null, true), "missed");
  for (const status of ["failed", "none", "absent", "inconnu"]) {
    assert.equal(m.mailViewAfterStatus(status, false), "missed", status);
  }
  // Les états de family_invite_mail_status (0110) : chacun mène quelque part.
  const corps = migration.slice(migration.indexOf("function public.family_invite_mail_status"), migration.indexOf("6) Mise en service"));
  const etats = [...new Set([...corps.matchAll(/'status', '(\w+)'|then '(\w+)' else '(\w+)'/g)].flatMap((x) => x.slice(1)).filter(Boolean))].sort();
  assert.deepEqual(etats, ["failed", "none", "queued", "sent"]);
});

test("« Renvoyer » : seulement quand le serveur sait envoyer l'e-mail lui-même", () => {
  assert.deepEqual(["checking", "sent", "manual", "missed"].map(m.canResendMail), [false, true, false, true]);
});

test("l'application parent attend plus longtemps que la base, qui attend plus longtemps que la fonction", () => {
  const attente = m.MAIL_POLL_DELAYS_MS.reduce((a, b) => a + b, 0);
  const base = Number(migration.match(/timeout_milliseconds := (\d+)/)[1]);
  assert.ok(m.MAIL_POLL_DELAYS_MS.every((d) => d >= 1000), "pas plus d'une question par seconde");
  assert.ok(attente > base, `questions pendant ${attente} ms, la base attend ${base} ms`);
  assert.ok(base > fonction.SMTP_TIMEOUT_MS, `la fonction se donne ${fonction.SMTP_TIMEOUT_MS} ms`);
});

test("réseau qui ne répond plus : chaque question est abandonnée, les boutons de secours arrivent en 25 s au plus", () => {
  assert.equal(m.mailPollDelay(0, 0), m.MAIL_POLL_DELAYS_MS[0]);
  assert.equal(m.mailPollDelay(2, 300), m.MAIL_POLL_DELAYS_MS[2] - 300, "le temps d'une réponse est repris sur l'attente suivante");
  assert.equal(m.mailPollDelay(1, 60_000), 0, "jamais d'attente négative");
  assert.equal(m.mailPollDelay(1, -5), m.MAIL_POLL_DELAYS_MS[1], "horloge reculée : jamais plus que l'attente prévue");
  // Au pire, le serveur ne répond à aucune question.
  let pire = 0;
  m.MAIL_POLL_DELAYS_MS.forEach((_, n) => {
    pire += m.mailPollDelay(n, n === 0 ? 0 : m.MAIL_ANSWER_TIMEOUT_MS) + m.MAIL_ANSWER_TIMEOUT_MS;
  });
  assert.ok(pire <= 25_000, `au pire ${pire} ms avant les boutons de secours`);
  assert.ok(m.MAIL_ANSWER_TIMEOUT_MS >= 3000, "une réponse seulement lente n'est pas abandonnée trop tôt");
});

test("e-mail automatique et message envoyé par le parent : mêmes étapes, mot pour mot, même objet", () => {
  const etapes = (texte) => texte.split("\n").filter((l) => /^[1-4]\. /.test(l));
  assert.equal(etapes(textes.message).length, 4);
  assert.deepEqual(etapes(fonction.TEXT_CATALOG.fr.body), etapes(textes.message.replace("{url}", "{link}")));
  assert.equal(fonction.TEXT_CATALOG.fr.subject, textes.subject);
});

test("le lien de l'e-mail automatique est celui que l'application parent fabrique et sait ouvrir", () => {
  const base = "https://exemple.github.io/application-parent/";
  const invitation = { code: "AB12CDE34F", email: "parent2@exemple.fr" };
  const lien = fonction.inviteLink(base, invitation.code, invitation.email);
  assert.equal(lien, compte.inviteUrl(base, invitation));
  assert.deepEqual(compte.parseInviteLink(lien.slice(lien.indexOf("#"))), invitation);
});

test("textes : « application parent », jamais « console » ; rien d'inquiétant quand l'e-mail ne part pas", () => {
  const nouveaux = ["intro", "mailChecking", "mailSent", "mailSentHint", "mailMissed", "resend", "resendLabel", "sendMyself", "close"];
  for (const cle of nouveaux) {
    assert.equal(typeof textes[cle], "string", cle);
    assert.ok(!/console/i.test(textes[cle]), `${cle} : « console »`);
  }
  assert.ok(!/console/i.test(fonction.TEXT_CATALOG.fr.body));
  assert.ok(!/erreur|échec|échou|impossible|problème/i.test(textes.mailMissed), "pas de mot inquiétant");
  assert.match(textes.mailSent, /^E-mail envoyé à \{email\}\.$/);
});
