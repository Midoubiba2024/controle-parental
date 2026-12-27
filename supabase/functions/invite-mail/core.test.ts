// Essais de la fonction d'e-mail d'invitation (0110). Sans dépendance :
//   node --test supabase/functions/invite-mail/core.test.ts
// Aucune requête réseau, aucun compte réel : la boîte d'envoi est un FAUX serveur SMTP
// (connexion injectée) qui enregistre ce qu'il reçoit et répond ce que l'essai décide.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  base64, buildMessage, canonical, compose, DEFAULT_SMTP_HOST, encodedWords, handle, inviteLink, isAddress, parsePayload,
  sign, smtpAccount, smtpSend, SMTP_PORT, TEXT_CATALOG, verifySignature,
  type Env, type SignedRequest, type SmtpConnect,
} from "./core.ts";

const SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const NOW = 1_800_000_000_000;
// Identifiants FICTIFS (aucune boîte réelle).
const MOT_DE_PASSE = "mot-de-passe-fictif";
const ENV: Env = { hmacSecret: SECRET, smtpUser: "envoi@exemple.fr", smtpPass: MOT_DE_PASSE };
const INVITE = "parent2@exemple.fr";
const CODE = "AB12CDE34F";
const VARIABLES = {
  v: 1, lang: "fr", inviter: "Maman", code: CODE,
  app_url: "https://exemple.github.io/application-parent/", expires: "28/12/2026 à 14:32",
};
/** L'e-mail attendu, mot pour mot. */
const TEXTE_ATTENDU = [
  "Bonjour,",
  "Maman vous invite à rejoindre sa famille dans l’application de contrôle parental.",
  "",
  "1. Ouvrez ce lien : https://exemple.github.io/application-parent/#invitation=AB12CDE34F&adresse=parent2%40exemple.fr",
  "2. Créez votre compte avec cette adresse : parent2@exemple.fr",
  "3. Ouvrez l’e-mail de confirmation, puis connectez-vous.",
  "4. Appuyez sur « Rejoindre la famille » (code : AB12C-DE34F).",
  "",
  "Vous avez déjà un compte avec cette adresse ? Connectez-vous, puis saisissez le code.",
  "",
  "Invitation valable jusqu’au 28/12/2026 à 14:32 (heure de Paris), une seule fois.",
  "",
  "Vous n’attendiez pas cette invitation ? Ne faites rien : sans vous, il ne se passe rien.",
].join("\n");

/* --- Faux serveur SMTP ------------------------------------------------------------- */
type Etape = "greeting" | "ehlo" | "auth" | "mail" | "rcpt" | "data" | "end";
interface Scenario {
  /** Réponse à une étape, à la place de la réponse normale ; "" : le serveur se tait. */
  repond?: Partial<Record<Etape, string>>;
  /** Le serveur raccroche à cette étape, sans répondre. */
  raccroche?: Etape;
  /** La connexion est refusée (port fermé, serveur injoignable). */
  refuse?: boolean;
  /** Octets rendus par lecture, et acceptés par écriture (réseau lent, paquets coupés). */
  parLecture?: number;
  parEcriture?: number;
}
function fauxServeur(scenario: Scenario = {}) {
  const commandes: string[] = [];      // une ligne par commande reçue (hors message)
  const serveurs: string[] = [];       // « hôte:port » de chaque connexion
  const etat = { message: "", fermetures: 0 };
  const aLire: number[] = [];
  let reveil: (() => void) | null = null;
  let ferme = false;
  const reveiller = () => { const r = reveil; reveil = null; r?.(); };
  const dire = (texte: string) => { for (const o of new TextEncoder().encode(texte)) aLire.push(o); reveiller(); };
  /** Répond à une étape ; rend le texte répondu ("" si le serveur s'est tu ou a raccroché). */
  const repondre = (etape: Etape, normal: string): string => {
    if (scenario.raccroche === etape) { ferme = true; reveiller(); return ""; }
    const texte = scenario.repond?.[etape] ?? normal;
    if (texte) dire(texte);
    return texte;
  };
  const connect: SmtpConnect = async (hote, port) => {
    serveurs.push(`${hote}:${port}`);
    if (scenario.refuse) throw new Error("connexion refusée (simulée)");
    let recu = "";
    let message = false;
    repondre("greeting", "220 smtp.exemple.invalid ESMTP prêt\r\n");
    return {
      async read(p) {
        while (aLire.length === 0) {
          if (ferme) return null;
          await new Promise<void>((r) => { reveil = r; });
        }
        const n = Math.min(p.length, aLire.length, scenario.parLecture ?? 64);
        for (let i = 0; i < n; i++) p[i] = aLire.shift()!;
        return n;
      },
      async write(p) {
        if (ferme) throw new Error("connexion fermée (simulée)");
        const n = Math.min(p.length, scenario.parEcriture ?? p.length);
        recu += new TextDecoder().decode(p.subarray(0, n));
        for (;;) {
          if (message) {
            const fin = recu.indexOf("\r\n.\r\n");
            if (fin < 0) break;
            etat.message = recu.slice(0, fin + 2);
            recu = recu.slice(fin + 5);
            message = false;
            repondre("end", "250 2.0.0 OK message accepté\r\n");
            continue;
          }
          const fin = recu.indexOf("\r\n");
          if (fin < 0) break;
          const ligne = recu.slice(0, fin);
          recu = recu.slice(fin + 2);
          commandes.push(ligne);
          const verbe = ligne.split(/[ :]/)[0].toUpperCase();
          if (verbe === "EHLO") repondre("ehlo", "250-smtp.exemple.invalid à votre service\r\n250-SIZE 35882577\r\n250-AUTH LOGIN PLAIN\r\n250 8BITMIME\r\n");
          else if (verbe === "AUTH") repondre("auth", "235 2.7.0 Accepté\r\n");
          else if (verbe === "MAIL") repondre("mail", "250 2.1.0 OK\r\n");
          else if (verbe === "RCPT") repondre("rcpt", "250 2.1.5 OK\r\n");
          else if (verbe === "DATA") message = repondre("data", "354 Envoyez le message\r\n").startsWith("354");
          else if (verbe === "QUIT") dire("221 2.0.0 Au revoir\r\n");
        }
        return n;
      },
      close() { etat.fermetures++; ferme = true; reveiller(); },
    };
  };
  return { connect, commandes, serveurs, etat };
}

/** Message reçu par le faux serveur : en-têtes (une ligne chacun, repliements recollés) et texte décodé. */
function lire(message: string): { entetes: Record<string, string>; texte: string; brut: string } {
  const coupe = message.indexOf("\r\n\r\n");
  const entetes: Record<string, string> = {};
  for (const ligne of message.slice(0, coupe).replace(/\r\n /g, " ").split("\r\n")) {
    entetes[ligne.slice(0, ligne.indexOf(":"))] = ligne.slice(ligne.indexOf(":") + 2);
  }
  const texte = Buffer.from(message.slice(coupe + 4).replace(/\r\n/g, ""), "base64").toString("utf8");
  return { entetes, texte, brut: message };
}

async function signee(champs: Partial<SignedRequest> = {}, secret = SECRET): Promise<Request> {
  const r = { v: 1, ts: Math.floor(NOW / 1000), id: "5f0c7c1e-0000-4000-8000-000000000019", kind: "invite",
    to: INVITE, payload: JSON.stringify(VARIABLES), ...champs } as SignedRequest;
  r.sig = champs.sig ?? await sign(secret, canonical(r));
  return new Request("https://exemple.invalid/invite-mail", { method: "POST", body: JSON.stringify(r) });
}

/** Appelle la fonction ; tout ce qu'elle écrirait dans les journaux est noté. */
async function appeler(req: Request, env: Env = ENV, serveur = fauxServeur(), delaiMs = 2_000) {
  const journal: string[] = [];
  const noms = ["log", "info", "warn", "error", "debug", "trace"] as const;
  const origine = noms.map((n) => console[n]);
  noms.forEach((n) => { console[n] = (...args: unknown[]) => { journal.push(args.map(String).join(" ")); }; });
  try {
    const res = await handle(req, env, serveur.connect, () => NOW, delaiMs);
    const brut = await res.text();
    return { res, brut, corps: JSON.parse(brut) as Record<string, unknown>, serveur, journal };
  } finally {
    noms.forEach((n, i) => { console[n] = origine[i]; });
  }
}
/** Ni le code, ni l'adresse invitée, ni le mot de passe. */
function rienDeSecret(texte: string, quoi: string) {
  for (const secret of [CODE, "AB12C-DE34F", INVITE, MOT_DE_PASSE, base64(`\u0000envoi@exemple.fr\u0000${MOT_DE_PASSE}`)]) {
    assert.ok(!texte.includes(secret), `${quoi} : « ${secret} » y figure`);
  }
}

/* --- Signature ----------------------------------------------------------------------- */
test("signature : chaîne canonique identique à celle de la base, vérifiée à temps constant", async () => {
  const c = canonical({ ts: 1, id: "i", kind: "invite", to: INVITE, payload: "{}" });
  assert.equal(c, "invite-mail-v1\n1\ni\ninvite\nparent2@exemple.fr\n{}");
  const s = await sign(SECRET, c);
  assert.ok(await verifySignature(SECRET, c, s));
  assert.ok(!(await verifySignature(SECRET, c + "x", s)));
  assert.ok(!(await verifySignature(SECRET, c, "zz")));
});

test("requête non signée, mal signée, trop ancienne ou modifiée : 401, la boîte d'envoi n'est jamais contactée", async () => {
  const fausse = await appeler(await signee({ sig: "0".repeat(64) }));
  assert.equal(fausse.res.status, 401);
  const autreSecret = await appeler(await signee({}, "f".repeat(64)));
  assert.equal(autreSecret.res.status, 401);
  const ancienne = await appeler(await signee({ ts: Math.floor(NOW / 1000) - 600 }));
  assert.deepEqual([ancienne.res.status, ancienne.corps.error], [401, "stale_request"]);
  // Destinataire changé après la signature : pas de relais ouvert.
  const bonne = JSON.parse(await (await signee()).text()) as SignedRequest;
  const detournee = await appeler(new Request("https://exemple.invalid/", { method: "POST", body: JSON.stringify({ ...bonne, to: "tiers@exemple.fr" }) }));
  assert.deepEqual([detournee.res.status, detournee.corps.error], [401, "bad_signature"]);
  const texteChange = await appeler(new Request("https://exemple.invalid/", { method: "POST",
    body: JSON.stringify({ ...bonne, payload: JSON.stringify({ ...VARIABLES, inviter: "Un inconnu" }) }) }));
  assert.equal(texteChange.res.status, 401);
  for (const r of [fausse, autreSecret, ancienne, detournee, texteChange]) assert.deepEqual(r.serveur.serveurs, []);
  const lecture = await handle(new Request("https://exemple.invalid/", { method: "GET" }), ENV, fauxServeur().connect, () => NOW);
  assert.equal(lecture.status, 405);
  const illisible = await appeler(new Request("https://exemple.invalid/", { method: "POST", body: "pas du JSON" }));
  assert.equal(illisible.res.status, 400);
});

test("sans secret partagé : 500 (la base note l'échec), jamais d'envoi", async () => {
  const r = await appeler(await signee(), { ...ENV, hmacSecret: undefined });
  assert.equal(r.res.status, 500);
  assert.deepEqual(r.serveur.serveurs, []);
});

/* --- Sonde ---------------------------------------------------------------------------- */
test("sonde d'état : dit si les secrets de la boîte d'envoi sont posés, sans la contacter", async () => {
  const sonde = () => signee({ kind: "status", to: "", payload: "{}" });
  const prete = await appeler(await sonde());
  assert.deepEqual(prete.corps, { outcome: "status", smtp: true });
  assert.deepEqual(prete.serveur.serveurs, []);
  for (const env of [{ ...ENV, smtpPass: undefined }, { ...ENV, smtpUser: undefined }, { ...ENV, smtpUser: "pas une adresse" },
    { ...ENV, smtpPass: "   " }, { ...ENV, smtpHost: "smtp exemple" }]) {
    assert.deepEqual((await appeler(await sonde(), env)).corps, { outcome: "status", smtp: false });
  }
  rienDeSecret(prete.brut, "réponse de la sonde");
});

/* --- Envoi ------------------------------------------------------------------------------ */
test("invitation : dialogue SMTP complet, port 465, texte exact, destinataire de la requête signée", async () => {
  const r = await appeler(await signee());
  assert.deepEqual([r.res.status, r.corps], [200, { outcome: "sent", provider_status: 250 }]);
  assert.deepEqual(r.serveur.serveurs, [`${DEFAULT_SMTP_HOST}:${SMTP_PORT}`]);
  assert.equal(SMTP_PORT, 465);
  assert.deepEqual(r.serveur.commandes, [
    "EHLO localhost",
    `AUTH PLAIN ${base64(`\u0000envoi@exemple.fr\u0000${MOT_DE_PASSE}`)}`,
    "MAIL FROM:<envoi@exemple.fr>",
    "RCPT TO:<parent2@exemple.fr>",
    "DATA",
    "QUIT",
  ]);
  assert.equal(r.serveur.etat.fermetures, 1, "connexion refermée");
  const m = lire(r.serveur.etat.message);
  assert.equal(m.texte.replace(/\r\n/g, "\n"), TEXTE_ATTENDU + "\n");
  assert.deepEqual(m.entetes, {
    "From": `=?UTF-8?B?${base64("Contrôle parental")}?= <envoi@exemple.fr>`,
    "To": "<parent2@exemple.fr>",
    "Subject": `=?UTF-8?B?${base64("Invitation à rejoindre la famille")}?=`,
    "Date": "Fri, 15 Jan 2027 08:00:00 +0000",
    "Message-ID": "<5f0c7c1e-0000-4000-8000-000000000019@exemple.fr>",
    "MIME-Version": "1.0",
    "Content-Type": "text/plain; charset=UTF-8",
    "Content-Transfer-Encoding": "base64",
    "Auto-Submitted": "auto-generated",
  });
  // Lignes terminées par CRLF, 78 caractères au plus ; texte brut, rien d'autre.
  assert.ok(!/[^\r]\n/.test(m.brut) && m.brut.endsWith("\r\n"));
  assert.ok(m.brut.split("\r\n").every((l) => l.length <= 78));
});

test("le lien de l'e-mail est celui que l'application parent sait ouvrir (#invitation=…&adresse=…)", () => {
  assert.equal(inviteLink("https://exemple.github.io/application-parent/", CODE, INVITE),
    "https://exemple.github.io/application-parent/#invitation=AB12CDE34F&adresse=parent2%40exemple.fr");
  // Une adresse avec « + » ou « & » ne casse pas le lien.
  const lien = inviteLink("https://exemple.github.io/application-parent/", CODE, "parent+ecole&maison@exemple.fr");
  const lu = new URLSearchParams(lien.slice(lien.indexOf("#") + 1));
  assert.deepEqual([lu.get("invitation"), lu.get("adresse")], [CODE, "parent+ecole&maison@exemple.fr"]);
});

test("rien dans les journaux, rien de secret dans les réponses — envoi réussi ou raté", async () => {
  const cas = [
    await appeler(await signee()),
    await appeler(await signee(), ENV, fauxServeur({ repond: { auth: "535 5.7.8 Identifiants refusés pour envoi@exemple.fr\r\n" } })),
    await appeler(await signee(), ENV, fauxServeur({ repond: { rcpt: "550 5.1.1 <parent2@exemple.fr> adresse inconnue\r\n" } })),
    await appeler(await signee(), ENV, fauxServeur({ refuse: true })),
    await appeler(await signee({ to: "pas une adresse" })),
    await appeler(await signee({ sig: "0".repeat(64) })),
  ];
  for (const r of cas) {
    assert.deepEqual(r.journal, [], "la fonction n'écrit rien dans les journaux");
    rienDeSecret(r.brut, "réponse de la fonction");
  }
});

test("variables : l'invitant sans nom affiché est désigné par son adresse ; sans rien, « Un parent »", () => {
  const p = parsePayload(JSON.stringify({ ...VARIABLES, inviter: "voisin@exemple.fr" }))!;
  assert.match(compose(p, INVITE).text, /^Bonjour,\nvoisin@exemple\.fr vous invite à rejoindre sa famille/);
  const vide = parsePayload(JSON.stringify({ ...VARIABLES, inviter: "" }))!;
  assert.match(compose(vide, INVITE).text, /^Bonjour,\nUn parent vous invite à rejoindre sa famille/);
  const sans = parsePayload(JSON.stringify({ ...VARIABLES, inviter: undefined }))!;
  assert.match(compose(sans, INVITE).text, /\nUn parent vous invite/);
  // Le nom affiché est choisi par l'adulte : un lien glissé dedans ne passe pas dans l'e-mail.
  const lien = parsePayload(JSON.stringify({ ...VARIABLES, inviter: "Papa https://ailleurs.exemple.invalid/gagnez WWW.ailleurs.exemple.invalid" }))!;
  assert.match(compose(lien, INVITE).text, /^Bonjour,\nPapa vous invite à rejoindre sa famille/);
  assert.equal([...compose(lien, INVITE).text.matchAll(/https?:\/\//g)].length, 1, "un seul lien : celui de l'invitation");
  const queLien = parsePayload(JSON.stringify({ ...VARIABLES, inviter: "http://ailleurs.exemple.invalid" }))!;
  assert.match(compose(queLien, INVITE).text, /\nUn parent vous invite/);
  // Aucune variable oubliée dans le texte, et rien que la base n'envoie pas.
  assert.ok(!/[{}]/.test(compose(p, INVITE).text));
  assert.deepEqual([...TEXT_CATALOG.fr.body.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort(), ["code", "email", "expires", "inviter", "link"]);
});

test("un nom affiché ne peut ajouter ni en-tête ni destinataire (retours à la ligne retirés, corps encodé)", async () => {
  const r = await appeler(await signee({ payload: JSON.stringify({ ...VARIABLES, inviter: "Maman\r\nBcc: tiers@exemple.fr\r\n\r\n.\r\nRCPT TO:<tiers@exemple.fr>" }) }));
  assert.equal(r.corps.outcome, "sent");
  assert.equal(r.serveur.commandes.filter((c) => c.startsWith("RCPT")).length, 1);
  assert.deepEqual(r.serveur.commandes.at(-1), "QUIT");
  const m = lire(r.serveur.etat.message);
  assert.deepEqual(Object.keys(m.entetes).sort(), ["Auto-Submitted", "Content-Transfer-Encoding", "Content-Type", "Date", "From", "MIME-Version", "Message-ID", "Subject", "To"]);
  assert.match(m.texte, /^Bonjour,\r\nMaman Bcc: tiers@exemple\.fr \. RCPT TO:<tiers@exemple\.fr> vous invite/);
});

test("destinataire inattendu (espace, retour à la ligne, chevrons, hors ASCII) : refusé avant toute connexion", async () => {
  for (const to of ["", "parent2", "parent2@exemple", "parent 2@exemple.fr", "parent2@exemple.fr\r\nRCPT TO:<tiers@exemple.fr>",
    "<parent2@exemple.fr>", "parent2@exemple.fr>", "\"parent2\"@exemple.fr", "parent2@exemple.fr,tiers@exemple.fr", "léa@exemple.fr"]) {
    const r = await appeler(await signee({ to }));
    assert.deepEqual([r.res.status, r.corps.outcome, r.corps.error], [200, "rejected", "invalid_address"], JSON.stringify(to));
    assert.deepEqual(r.serveur.serveurs, []);
  }
  assert.ok(isAddress("parent.ecole+test@sous.exemple.fr") && isAddress("o'brien@exemple.fr"));
});

test("variables inattendues (code, adresse de l'application, échéance, version) : refusées avant toute connexion", async () => {
  const cas: Record<string, unknown>[] = [
    { ...VARIABLES, code: "ab12cde34f" }, { ...VARIABLES, code: "AB12CDE34" }, { ...VARIABLES, code: undefined },
    { ...VARIABLES, app_url: "javascript:alert(1)" }, { ...VARIABLES, app_url: "https://exemple.github.io/app/#ailleurs" },
    { ...VARIABLES, app_url: "https://exemple.github.io/app/?x=1" }, { ...VARIABLES, app_url: "https://exemple.github.io" },
    { ...VARIABLES, expires: "demain" }, { ...VARIABLES, expires: "28/12/2026 à 14:32\r\nSujet: autre" }, { ...VARIABLES, v: 2 },
  ];
  for (const variables of cas) {
    const r = await appeler(await signee({ payload: JSON.stringify(variables) }));
    assert.deepEqual([r.corps.outcome, r.corps.error], ["rejected", "invalid_payload"], JSON.stringify(variables));
    assert.deepEqual(r.serveur.serveurs, []);
  }
  const illisible = await appeler(await signee({ payload: "pas du JSON" }));
  assert.equal(illisible.corps.error, "invalid_payload");
  const autreType = await appeler(await signee({ kind: "autre" }));
  assert.equal(autreType.res.status, 400);
  const mauvaisNumero = await appeler(await signee({ id: "pas-un-identifiant" }));
  assert.deepEqual([mauvaisNumero.corps.outcome, mauvaisNumero.corps.error], ["rejected", "invalid_id"]);
});

/* --- États propres quand l'envoi ne se fait pas -------------------------------------- */
test("sans les secrets de la boîte d'envoi : « pas encore configuré », aucune connexion", async () => {
  for (const env of [{ ...ENV, smtpPass: undefined }, { ...ENV, smtpUser: undefined }, { hmacSecret: SECRET }]) {
    const r = await appeler(await signee(), env);
    assert.deepEqual([r.res.status, r.corps], [200, { outcome: "not_configured", provider_status: null }]);
    assert.deepEqual(r.serveur.serveurs, []);
  }
  const sansConnexion = await handle(await signee(), ENV, null, () => NOW);
  assert.deepEqual(await sansConnexion.json(), { outcome: "not_configured", provider_status: null });
});

test("port fermé ou boîte injoignable : « à réessayer », un mot court, jamais d'exception", async () => {
  const r = await appeler(await signee(), ENV, fauxServeur({ refuse: true }));
  assert.deepEqual([r.res.status, r.corps], [200, { outcome: "retry", provider_status: null, error: "connect" }]);
});

test("mot de passe refusé : « refusé » auth_535, le message n'est jamais présenté", async () => {
  const r = await appeler(await signee(), ENV,
    fauxServeur({ repond: { auth: "535-5.7.8 Identifiants refusés\r\n535 5.7.8 voir https://exemple.invalid/aide\r\n" } }));
  assert.deepEqual(r.corps, { outcome: "rejected", provider_status: 535, error: "auth_535" });
  assert.ok(!r.serveur.commandes.some((c) => /^(MAIL|RCPT|DATA)/.test(c)));
  assert.equal(r.serveur.etat.message, "");
  assert.equal(r.serveur.etat.fermetures, 1);
});

test("adresse refusée par la boîte d'envoi, boîte saturée, accueil indisponible : un état par cas", async () => {
  const inconnue = await appeler(await signee(), ENV, fauxServeur({ repond: { rcpt: "550 5.1.1 adresse inconnue\r\n" } }));
  assert.deepEqual(inconnue.corps, { outcome: "rejected", provider_status: 550, error: "rcpt_550" });
  assert.ok(!inconnue.serveur.commandes.includes("DATA"));
  const saturee = await appeler(await signee(), ENV, fauxServeur({ repond: { end: "452 4.5.3 trop de messages\r\n" } }));
  assert.deepEqual(saturee.corps, { outcome: "retry", provider_status: 452, error: "end_452" });
  const accueil = await appeler(await signee(), ENV, fauxServeur({ repond: { greeting: "421 4.7.0 réessayez plus tard\r\n" } }));
  assert.deepEqual(accueil.corps, { outcome: "retry", provider_status: 421, error: "greeting_421" });
  assert.deepEqual(accueil.serveur.commandes, []);
  const donnees = await appeler(await signee(), ENV, fauxServeur({ repond: { data: "554 5.7.1 refusé\r\n" } }));
  assert.deepEqual(donnees.corps, { outcome: "rejected", provider_status: 554, error: "data_554" });
  assert.equal(donnees.serveur.etat.message, "");
  for (const r of [inconnue, saturee, accueil, donnees]) assert.equal(r.serveur.etat.fermetures, 1);
});

test("la boîte d'envoi se tait, raccroche ou répond n'importe quoi : « à réessayer », connexion refermée", async () => {
  const muette = await appeler(await signee(), ENV, fauxServeur({ repond: { ehlo: "" } }), 60);
  assert.deepEqual(muette.corps, { outcome: "retry", provider_status: null, error: "timeout" });
  assert.equal(muette.serveur.etat.fermetures, 1);
  const raccroche = await appeler(await signee(), ENV, fauxServeur({ raccroche: "mail" }));
  assert.deepEqual(raccroche.corps, { outcome: "retry", provider_status: null, error: "closed" });
  const charabia = await appeler(await signee(), ENV, fauxServeur({ repond: { greeting: "bonjour\r\n" } }));
  assert.deepEqual(charabia.corps, { outcome: "retry", provider_status: null, error: "bad_reply" });
  const bavarde = await appeler(await signee(), ENV, fauxServeur({ repond: { greeting: "220-" + "x".repeat(20_000) + "\r\n" } }));
  assert.deepEqual(bavarde.corps, { outcome: "retry", provider_status: null, error: "bad_reply" });
  for (const mot of [muette, raccroche, charabia, bavarde].map((r) => String(r.corps.error))) assert.match(mot, /^[a-z0-9_]{1,40}$/);
});

test("réseau lent : réponses reçues par petits bouts, écritures partielles — le dialogue aboutit", async () => {
  const r = await appeler(await signee(), ENV, fauxServeur({ parLecture: 3, parEcriture: 7 }));
  assert.deepEqual(r.corps, { outcome: "sent", provider_status: 250 });
  assert.equal(lire(r.serveur.etat.message).texte.replace(/\r\n/g, "\n"), TEXTE_ATTENDU + "\n");
});

/* --- Message ------------------------------------------------------------------------------ */
test("en-tête hors ASCII : mots encodés de 75 caractères au plus, relus à l'identique", () => {
  assert.equal(encodedWords("Invitation"), "Invitation");
  const long = "Invitation à rejoindre la famille — éèàùç ".repeat(6).trim();
  const mots = encodedWords(long).split("\r\n ");
  assert.ok(mots.length > 1 && mots.every((m) => m.length <= 75 && /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/.test(m)));
  assert.equal(mots.map((m) => Buffer.from(m.slice(10, -2), "base64").toString("utf8")).join(""), long);
});

test("une ligne qui commence par un point est doublée ; la fin du message est « . » seul", async () => {
  const serveur = fauxServeur();
  const compte = smtpAccount(ENV)!;
  const res = await smtpSend(serveur.connect, compte, INVITE, "Subject: essai\r\n\r\n.cachée\r\nfin\r\n");
  assert.deepEqual(res, { outcome: "sent", status: 250 });
  assert.equal(serveur.etat.message, "Subject: essai\r\n\r\n..cachée\r\nfin\r\n");
});

test("message : texte long découpé en lignes de 76 caractères de base64, relu à l'identique", () => {
  const texte = "Une ligne longue, avec des accents éèà et un point.\n".repeat(40);
  const m = lire(buildMessage({ from: "envoi@exemple.fr", to: INVITE, subject: "Essai", fromName: "Essai", text: texte,
    id: "5f0c7c1e-0000-4000-8000-000000000019", date: new Date(NOW) }));
  assert.equal(m.texte.replace(/\r\n/g, "\n"), texte + "\n");
  assert.ok(m.brut.split("\r\n").every((l) => l.length <= 76));
});

test("compte de la boîte d'envoi : Gmail par défaut, autre serveur sur demande, toujours le port 465", () => {
  assert.deepEqual(smtpAccount(ENV), { host: "smtp.gmail.com", port: 465, user: "envoi@exemple.fr", pass: MOT_DE_PASSE });
  assert.deepEqual(smtpAccount({ ...ENV, smtpHost: " smtp.exemple.fr ", smtpUser: " envoi@exemple.fr ", smtpPass: ` ${MOT_DE_PASSE} ` }),
    { host: "smtp.exemple.fr", port: 465, user: "envoi@exemple.fr", pass: MOT_DE_PASSE });
  // Un mot de passe d'application collé avec ses espaces (« abcd efgh ijkl mnop ») est gardé tel quel.
  assert.equal(smtpAccount({ ...ENV, smtpPass: "abcd efgh ijkl mnop" })?.pass, "abcd efgh ijkl mnop");
  assert.equal(smtpAccount({ ...ENV, smtpPass: "avec\nretour" }), null);
});

// Contrat base ↔ fonction : une VRAIE requête signée par app.invite_mail_post (banc SQL,
// run.sh) est acceptée telle quelle par la fonction, et donne l'e-mail attendu.
const contractBody = process.env.CP_INVITE_CONTRACT_BODY;
const contractSecret = process.env.CP_INVITE_CONTRACT_SECRET;
test("contrat de signature base ↔ fonction (requête produite par PostgreSQL)", { skip: !contractBody || !contractSecret }, async () => {
  const body = readFileSync(contractBody!, "utf8").trim();
  const secret = readFileSync(contractSecret!, "utf8").trim();
  assert.ok(body.length > 0, "aucune invitation enregistrée par le banc");
  const r = JSON.parse(body) as SignedRequest;
  const variables = JSON.parse(r.payload) as Record<string, string>;
  const serveur = fauxServeur();
  const res = await handle(new Request("https://exemple.invalid/", { method: "POST", body }), { ...ENV, hmacSecret: secret },
    serveur.connect, () => r.ts * 1000);
  const out = await res.json() as Record<string, unknown>;
  assert.equal(res.status, 200, JSON.stringify(out));
  assert.equal(out.outcome, "sent");
  assert.ok(serveur.commandes.includes(`RCPT TO:<${r.to}>`));
  const m = lire(serveur.etat.message);
  assert.match(m.texte, /^Bonjour,\r\nMaman vous invite à rejoindre sa famille/);
  assert.ok(m.texte.includes(`(code : ${variables.code.slice(0, 5)}-${variables.code.slice(5)})`));
  assert.ok(m.texte.includes(`${variables.app_url}#invitation=${variables.code}&adresse=${encodeURIComponent(r.to)}`));
  assert.ok(m.texte.includes(`jusqu’au ${variables.expires} (heure de Paris)`));
  assert.ok(!/DURAND/i.test(m.texte), "jamais le nom de la famille");
});
