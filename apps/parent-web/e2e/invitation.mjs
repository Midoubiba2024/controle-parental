#!/usr/bin/env node
/* =============================================================================
   Parcours de l'application parent : l'e-mail d'invitation automatique (0110).
                                        npm run e2e:tous -- invitation
   Page « Famille », propriétaire « Maman » de la famille fictive DURAND.
     1. Serveur d'avant 0110 : rien ne change (« Rien ne part tout seul », E-mail,
        WhatsApp, Copier), aucune question de plus au serveur, aucune erreur.
     2. Envoi pas encore mis en service (« not_configured ») : pareil.
     3. E-mail parti : « Envoi de l'e-mail… » puis « E-mail envoyé à … » ; les boutons de
        secours ne reviennent qu'à la demande (« L'envoyer moi-même ») ; « Fermer ».
     4. « Renvoyer » : l'invitation est recréée (même adresse, même rôle, nouveau code).
     5. E-mail pas parti (échec, plafond, fonction absente, jamais confirmé) : les boutons
        de secours, une phrase calme, jamais de message d'erreur.
     6. Réseau coupé un instant pendant l'attente : la page redemande ; réseau qui ne
        répond plus du tout : les boutons de secours arrivent quand même.
     7. « Renvoyer » depuis les invitations en attente (e-mail automatique en service ou
        non) ; un bouton occupé n'est jamais désactivé, et un second appui n'envoie rien
        de plus.
     8. Petit écran et adresse longue : rien ne dépasse.
   Réseau : serveur simulé avec état (e2e/lib/console-simulee.mjs) ; rien ne sort,
   aucun e-mail n'est envoyé. Données fictives (parent2@exemple.fr, tiers@exemple.fr).
   ============================================================================= */
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { creerServeur, demarrer, jusquA, pause } from "./lib/console-simulee.mjs";

const app = await demarrer({ nom: "invitation", port: 4197 });
const demande = (process.argv[2] ?? "").toLowerCase();
const lesCas = [];
const echecs = [];

const CODES = ["AB12CDE34F", "GH56JKM78N", "PQ90RST12V"];
const groupe = (code) => `${code.slice(0, 5)}-${code.slice(5)}`;
const dans = (ms) => new Date(Date.now() + ms).toISOString();

/**
 * Serveur des invitations. `mail` : champ « mail » de la réponse à la création (absent :
 * serveur d'avant 0110) ; `etats` : réponses successives de family_invite_mail_status
 * (la dernière est répétée).
 */
function invitations({ mail, etats = [] } = {}) {
  return (serveur) => {
    let creees = 0;
    let questions = 0;
    serveur.rpc.family_invite_create = (args, tables) => {
      const email = String(args.p_email).trim().toLowerCase();
      // Une seule invitation en cours par adresse : la précédente est annulée (0046).
      for (const i of tables.family_invitations) if (i.email === email && !i.revoked_at) i.revoked_at = dans(0);
      const code = CODES[creees++];
      const invitation = { id: `invitation-${creees}`, family_id: args.p_family_id, email, role: args.p_role,
        expires_at: dans(24 * 3600_000), consumed_at: null, revoked_at: null, created_at: dans(0) };
      tables.family_invitations.push(invitation);
      const reponse = { invitation_id: invitation.id, code, code_display: groupe(code), expires_at: invitation.expires_at,
        role: invitation.role, email };
      return mail === undefined ? reponse : { ...reponse, mail };
    };
    serveur.rpc.family_invite_mail_status = () => ({ status: etats[Math.min(questions++, etats.length - 1)] ?? "none" });
  };
}

/** Déclare un cas ; ils sont tous lancés à la fin du fichier. */
function cas(nom, regler, essai, options = {}) {
  if (!demande || nom.toLowerCase().includes(demande)) lesCas.push({ nom, regler, essai, options });
}
/** Joue un cas dans sa propre page ; son échec est noté sans arrêter les autres. */
async function jouer({ nom, regler, essai, options }) {
  const serveur = creerServeur(options.tables);
  regler(serveur);
  let ouverte = null;
  try {
    ouverte = await app.ouvrir(serveur, "family", options);
    await essai({ s: serveur, page: ouverte.page });
    egal(ouverte.erreurs.join(" | "), "", "aucune erreur dans la page");
    console.log(`✓ ${nom}`);
  } catch (e) {
    echecs.push(nom);
    console.log(`✗ ${nom}\n    ${String(e?.message ?? e).split("\n").slice(0, 4).join("\n    ")}`);
    if (ouverte) await ouverte.page.screenshot({ path: join(app.captures, `echec-${echecs.length}.png`) }).catch(() => {});
  } finally {
    await ouverte?.fermer();
  }
}

function verifier(condition, quoi) { if (!condition) throw new Error(quoi); }
function egal(obtenu, attendu, quoi) {
  const [a, b] = [JSON.stringify(obtenu), JSON.stringify(attendu)];
  if (a !== b) throw new Error(`${quoi} : attendu ${b}, obtenu ${a}`);
}
async function capture(page, nom) {
  await page.getByTestId("invite-ticket").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: join(app.captures, `${nom}.png`) });
}

const carte = (page) => page.getByTestId("members-card");
const billets = (page) => page.getByTestId("invite-ticket");
const etat = (page) => billets(page).getByTestId("invite-mail-state");
const creations = (s) => s.recues("RPC family_invite_create").map((r) => r.corps);
const questions = (s) => s.recues("RPC family_invite_mail_status").map((r) => r.corps);
/** Noms des boutons et liens du ticket, dans l'ordre. */
const boutons = async (page) => (await billets(page).locator("a, button").allInnerTexts()).map((x) => x.trim());
const SECOURS = ["Par e-mail", "Par WhatsApp", "Copier le message", "C’est envoyé"];

/** Ouvre le formulaire d'invitation (onglet Adultes sur téléphone + bouton « + Inviter »). */
async function ouvrirFormulaireInvite(page) {
  const tabAdults = page.getByTestId("family-tab-adults");
  if (await tabAdults.isVisible().catch(() => false)) await tabAdults.click();
  const champ = page.locator("#invite-email");
  if (!(await champ.isVisible().catch(() => false))) {
    await page.getByTestId("open-invite").click();
    await champ.waitFor();
  }
}
/** Le propriétaire invite une adresse ; rend quand le ticket est affiché. */
async function inviter(page, adresse = "parent2@exemple.fr", role = "guardian") {
  await ouvrirFormulaireInvite(page);
  await page.locator("#invite-email").fill(adresse);
  await page.locator("#invite-role").selectOption(role);
  await page.getByRole("button", { name: "Créer l’invitation" }).click();
  await billets(page).waitFor();
}
/** Jamais de message d'erreur dans la carte des adultes. */
async function sansErreur(page, quoi) {
  egal(await carte(page).getByRole("alert").count(), 0, `${quoi} : message d'erreur affiché`);
  verifier(!/erreur|échec|échou|impossible/i.test(await carte(page).innerText()), `${quoi} : mot inquiétant affiché`);
}
/** Le message préparé pour le parent porte le lien, l'adresse et le code. */
async function messagePret(page, code, adresse = "parent2@exemple.fr") {
  const courriel = new URL(await billets(page).getByTestId("invite-mail").getAttribute("href"));
  const texte = courriel.searchParams.get("body");
  verifier(courriel.pathname === adresse && texte.includes(`#invitation=${code}&adresse=${encodeURIComponent(adresse)}`)
    && texte.includes(groupe(code)), `message de secours : lien, adresse et code (${texte.slice(0, 160)})`);
}

/* --- 1 et 2. Rien ne change tant que l'e-mail automatique n'existe pas -------------------- */
cas("Serveur d'avant 0110 : la page est comme avant, sans question de plus au serveur", invitations(), async ({ s, page }) => {
  await inviter(page);
  egal(await etat(page).innerText(), "Rien ne part tout seul : envoyez-lui l’invitation. Elle contient le lien, son adresse et ce code, à utiliser avec cette adresse seulement.", "phrase du ticket");
  egal(await boutons(page), SECOURS, "boutons du ticket");
  await messagePret(page, CODES[0]);
  verifier(await billets(page).getByText(groupe(CODES[0])).isVisible(), "code affiché");
  egal(creations(s), [{ p_family_id: s.tables.families[0].id, p_email: "parent2@exemple.fr", p_role: "guardian" }], "création envoyée");
  await pause(2_200);                                  // plus long que la première attente
  egal(questions(s).length, 0, "aucune question sur l'e-mail");
  await sansErreur(page, "serveur d'avant 0110");
  await billets(page).getByRole("button", { name: "C’est envoyé" }).click();
  egal(await billets(page).count(), 0, "ticket fermé");
});

cas("Envoi pas encore mis en service : mêmes boutons, même phrase", invitations({ mail: { status: "not_configured" } }), async ({ s, page }) => {
  await inviter(page);
  verifier((await etat(page).innerText()).startsWith("Rien ne part tout seul : envoyez-lui l’invitation."), "phrase du ticket");
  egal(await boutons(page), SECOURS, "boutons du ticket");
  await pause(2_200);
  egal(questions(s).length, 0, "aucune question sur l'e-mail");
  await sansErreur(page, "envoi pas mis en service");
});

/* --- 3. E-mail parti ------------------------------------------------------------------------- */
cas("E-mail parti : « Envoi… » puis « E-mail envoyé à … », secours à la demande, « Fermer »",
  invitations({ mail: { status: "queued" }, etats: ["queued", "sent"] }), async ({ s, page }) => {
    await inviter(page);
    egal(await etat(page).innerText(), "Envoi de l’e-mail à parent2@exemple.fr…", "pendant l'envoi");
    egal(await boutons(page), ["Fermer"], "pendant l'envoi : pas encore de bouton d'envoi");
    await etat(page).getByText("E-mail envoyé à parent2@exemple.fr.").waitFor();
    egal(await etat(page).innerText(), "E-mail envoyé à parent2@exemple.fr. Il contient le lien et ce code. S’il n’arrive pas, regardez dans le courrier indésirable, ou renvoyez-le.", "une fois envoyé");
    egal(await etat(page).getAttribute("role"), "status", "annoncé poliment par un lecteur d'écran");
    egal(await boutons(page), ["Renvoyer", "L’envoyer moi-même", "Fermer"], "une fois envoyé : pas de bouton de secours");
    egal(questions(s), [{ p_invitation_id: "invitation-1" }, { p_invitation_id: "invitation-1" }], "questions au serveur");
    verifier(await billets(page).getByText(groupe(CODES[0])).isVisible(), "le code reste lisible");
    await sansErreur(page, "e-mail envoyé");
    await capture(page, "email-envoye");
    await pause(1_800);
    egal(questions(s).length, 2, "plus aucune question une fois l'e-mail confirmé");
    // Les boutons de secours restent à portée de main.
    await billets(page).getByRole("button", { name: "L’envoyer moi-même" }).click();
    egal(await boutons(page), ["Par e-mail", "Par WhatsApp", "Copier le message", "Renvoyer", "C’est envoyé"], "secours à la demande");
    // Le bouton cliqué disparaît : le focus ne retombe pas en haut de la page (clavier, lecteur d'écran).
    verifier(await billets(page).evaluate((e) => e.contains(document.activeElement)), "après « L’envoyer moi-même », le focus reste dans le ticket");
    await page.keyboard.press("Tab");
    egal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Par e-mail", "Tab mène au premier bouton de secours");
    await messagePret(page, CODES[0]);
    await billets(page).getByRole("button", { name: "C’est envoyé" }).click();
    egal(await billets(page).count(), 0, "ticket fermé");
    verifier(await page.locator("#invite-title").evaluate((e) => e === document.activeElement), "le focus revient au titre « Inviter un adulte »");
  });

cas("E-mail parti : « Fermer » ferme le ticket et rend le focus", invitations({ mail: { status: "queued" }, etats: ["sent"] }), async ({ page }) => {
  await inviter(page);
  await etat(page).getByText("E-mail envoyé à parent2@exemple.fr.").waitFor();
  await billets(page).getByRole("button", { name: "Fermer" }).click();
  egal(await billets(page).count(), 0, "ticket fermé");
  verifier(await page.locator("#invite-title").evaluate((e) => e === document.activeElement), "le focus revient au titre");
  verifier(await carte(page).getByText("parent2@exemple.fr · Tuteur").isVisible(), "l'invitation reste dans la liste « en attente »");
});

/* --- 4. Renvoyer -------------------------------------------------------------------------------- */
cas("« Renvoyer » sur le ticket : invitation recréée, même adresse, même rôle, nouveau code",
  invitations({ mail: { status: "queued" }, etats: ["sent"] }), async ({ s, page }) => {
    await inviter(page, "Parent2@Exemple.fr", "guardian");
    await etat(page).getByText("E-mail envoyé à parent2@exemple.fr.").waitFor();
    await billets(page).getByRole("button", { name: "Renvoyer" }).click();
    await billets(page).getByText(groupe(CODES[1])).waitFor();
    egal(await billets(page).count(), 1, "un seul ticket pour cette adresse");
    verifier(!(await carte(page).innerText()).includes(groupe(CODES[0])), "l'ancien code, annulé par le serveur, n'est plus affiché");
    egal(creations(s).map((c) => [c.p_email, c.p_role]), [["Parent2@Exemple.fr", "guardian"], ["parent2@exemple.fr", "guardian"]], "créations envoyées");
    verifier(await billets(page).evaluate((e) => e === document.activeElement), "le nouveau ticket reçoit le focus");
    await etat(page).getByText("E-mail envoyé à parent2@exemple.fr.").waitFor();
    egal(questions(s).at(-1), { p_invitation_id: "invitation-2" }, "la question porte sur la nouvelle invitation");
    egal(await carte(page).getByText("parent2@exemple.fr · Tuteur").count(), 1, "une seule invitation en attente pour cette adresse");
    await sansErreur(page, "renvoyer");
  });

/* --- 5. E-mail pas parti : secours, sans inquiéter ------------------------------------------------ */
const PAS_PARTI = "L’e-mail n’est pas parti tout seul cette fois : envoyez-lui l’invitation. Elle contient le lien, son adresse et ce code, à utiliser avec cette adresse seulement.";
const SECOURS_ET_RENVOI = ["Par e-mail", "Par WhatsApp", "Copier le message", "Renvoyer", "C’est envoyé"];
async function pasParti(page, quoi, delai = 20_000) {
  await etat(page).getByText("L’e-mail n’est pas parti tout seul cette fois").waitFor({ timeout: delai });
  egal(await etat(page).innerText(), PAS_PARTI, `${quoi} : phrase du ticket`);
  egal(await boutons(page), SECOURS_ET_RENVOI, `${quoi} : boutons du ticket`);
  await messagePret(page, CODES[0]);
  await sansErreur(page, quoi);
}

cas("E-mail pas parti (la boîte d'envoi a refusé) : boutons de secours, phrase calme", invitations({ mail: { status: "queued" }, etats: ["queued", "failed"] }), async ({ s, page }) => {
  await inviter(page);
  await pasParti(page, "échec de l'envoi");
  egal(questions(s).length, 2, "questions au serveur");
  await capture(page, "email-pas-parti");
});

cas("Plafond atteint à la création : boutons de secours aussitôt, aucune question", invitations({ mail: { status: "capped" } }), async ({ s, page }) => {
  await inviter(page);
  await pasParti(page, "plafond");
  await pause(2_200);
  egal(questions(s).length, 0, "aucune question sur l'e-mail");
});

cas("Serveur sans la fonction d'état : boutons de secours, une seule question, aucune erreur", (serveur) => {
  invitations({ mail: { status: "queued" } })(serveur);
  serveur.refuser("RPC family_invite_mail_status", { statut: 404, code: "PGRST202", message: "Could not find the function public.family_invite_mail_status" });
}, async ({ s, page }) => {
  await inviter(page);
  await pasParti(page, "fonction absente");
  await pause(3_000);
  egal(questions(s).length, 1, "la page n'insiste pas");
});

cas("E-mail jamais confirmé : cinq questions en seize secondes, puis les boutons de secours", invitations({ mail: { status: "queued" }, etats: ["queued"] }), async ({ s, page }) => {
  await inviter(page);
  const debut = Date.now();
  await pasParti(page, "jamais confirmé");
  const duree = Date.now() - debut;
  egal(questions(s).length, 5, "questions au serveur");
  verifier(duree > 14_000 && duree < 19_500, `attente de ${duree} ms`);
  await pause(4_500);
  egal(questions(s).length, 5, "plus aucune question ensuite");
});

/* --- 6. Réseau coupé un instant --------------------------------------------------------------------- */
cas("Réseau coupé pendant l'attente : la page redemande, puis « E-mail envoyé »", (serveur) => {
  invitations({ mail: { status: "queued" }, etats: ["sent"] })(serveur);
  serveur.refuser("RPC family_invite_mail_status", { coupee: true, fois: 1 });
}, async ({ s, page }) => {
  await inviter(page);
  await etat(page).getByText("E-mail envoyé à parent2@exemple.fr.").waitFor();
  egal(questions(s).length, 2, "une question perdue, une réponse");
  await sansErreur(page, "réseau coupé un instant");
});

cas("Réseau qui ne répond plus pendant l'attente : les boutons de secours arrivent quand même", invitations({ mail: { status: "queued" } }), async ({ s, page }) => {
  // Aucune réponse, aucune erreur : les questions restent en l'air (téléphone qui capte mal).
  const muet = s.retenir("RPC family_invite_mail_status", { moment: "avant" });
  await inviter(page);
  const debut = Date.now();
  await pasParti(page, "réseau muet", 30_000);
  const duree = Date.now() - debut;
  verifier(duree < 26_000, `boutons de secours après ${duree} ms`);
  egal(muet.nombre, 5, "cinq questions, chacune abandonnée faute de réponse");
  await pause(4_500);
  egal(muet.nombre, 5, "plus aucune question ensuite");
});

/* --- 7. Invitations en attente : « Renvoyer » ; boutons occupés ------------------------------------- */
const EN_ATTENTE = (tables) => {
  tables.family_invitations.push({ id: "invitation-0", family_id: tables.families[0].id, email: "tiers@exemple.fr", role: "guardian",
    expires_at: dans(20 * 3600_000), consumed_at: null, revoked_at: null, created_at: dans(-4 * 3600_000) });
};
cas("Invitations en attente : « Renvoyer » recrée l'invitation ; occupé mais jamais désactivé, un seul envoi",
  invitations({ mail: { status: "queued" }, etats: ["sent"] }), async ({ s, page }) => {
    const tabAdults = page.getByTestId("family-tab-adults");
    if (await tabAdults.isVisible().catch(() => false)) await tabAdults.click();
    const renvoyer = carte(page).getByRole("button", { name: "Renvoyer l’invitation à tiers@exemple.fr" });
    await renvoyer.waitFor();
    egal(await billets(page).count(), 0, "aucun code affiché au retour sur la page");
    const lente = s.retenir("RPC family_invite_create", { moment: "avant" });
    await renvoyer.click();
    await lente.attendre();
    await jusquA(async () => (await renvoyer.getAttribute("aria-busy")) === "true", "aria-busy pendant la création", 2_000);
    verifier(await renvoyer.isEnabled(), "« Renvoyer » désactivé pendant sa propre création");
    await renvoyer.click();                               // second appui : ignoré
    await pause(300);
    egal(lente.nombre, 1, "une seule création envoyée");
    lente.ouvrir();
    await billets(page).getByText(groupe(CODES[0])).waitFor();
    egal(creations(s), [{ p_family_id: s.tables.families[0].id, p_email: "tiers@exemple.fr", p_role: "guardian" }], "même adresse, même rôle");
    await etat(page).getByText("E-mail envoyé à tiers@exemple.fr.").waitFor();
    egal(await carte(page).getByText("tiers@exemple.fr · Tuteur").count(), 1, "l'ancienne invitation a quitté la liste");
    await sansErreur(page, "renvoyer depuis la liste");
  }, { tables: EN_ATTENTE });

cas("Invitations en attente, envoi pas en service : « Renvoyer » donne un nouveau code et les boutons de secours",
  invitations({ mail: { status: "not_configured" } }), async ({ s, page }) => {
    const tabAdults = page.getByTestId("family-tab-adults");
    if (await tabAdults.isVisible().catch(() => false)) await tabAdults.click();
    await carte(page).getByRole("button", { name: "Renvoyer l’invitation à tiers@exemple.fr" }).click();
    await billets(page).getByText(groupe(CODES[0])).waitFor();
    verifier((await etat(page).innerText()).startsWith("Rien ne part tout seul : envoyez-lui l’invitation."), "le ticket dit que rien ne part tout seul");
    egal(await boutons(page), SECOURS, "boutons du ticket");
    await messagePret(page, CODES[0], "tiers@exemple.fr");
    verifier(await billets(page).evaluate((e) => e === document.activeElement), "le ticket reçoit le focus");
    egal(await carte(page).getByText("tiers@exemple.fr · Tuteur").count(), 1, "une seule invitation en attente pour cette adresse");
    await pause(2_200);
    egal(questions(s).length, 0, "aucune question sur l'e-mail");
    await sansErreur(page, "renvoyer, envoi pas en service");
  }, { tables: EN_ATTENTE });

cas("« Créer l'invitation » : occupé mais jamais désactivé pendant la création", invitations(), async ({ s, page }) => {
  await ouvrirFormulaireInvite(page);
  await page.locator("#invite-email").fill("parent2@exemple.fr");
  const lente = s.retenir("RPC family_invite_create", { moment: "avant" });
  const bouton = page.locator("form[aria-labelledby='invite-title'] button[type='submit']");
  await bouton.click();
  await lente.attendre();
  await jusquA(async () => (await bouton.getAttribute("aria-busy")) === "true", "aria-busy pendant la création", 2_000);
  verifier(await bouton.isEnabled(), "bouton désactivé pendant sa propre création");
  await bouton.click();                                   // second appui : ignoré
  await pause(300);
  egal(lente.nombre, 1, "une seule création envoyée");
  lente.ouvrir();
  await billets(page).waitFor();
  egal(await bouton.getAttribute("aria-busy"), "false", "le bouton n'est plus occupé");
  egal(await page.locator("#invite-email").inputValue(), "", "champ vidé une fois l'invitation créée");
});

cas("Création refusée par le serveur : le motif s'affiche, aucun ticket", (serveur) => {
  invitations({ mail: { status: "queued" } })(serveur);
  serveur.refuser("RPC family_invite_create", { statut: 400, code: "P0001", message: "already_member" });
}, async ({ s, page }) => {
  await ouvrirFormulaireInvite(page);
  await page.locator("#invite-email").fill("parent2@exemple.fr");
  await page.getByRole("button", { name: "Créer l’invitation" }).click();
  await carte(page).getByRole("alert").waitFor();
  egal(await billets(page).count(), 0, "aucun ticket");
  egal(questions(s).length, 0, "aucune question sur l'e-mail");
  egal(await page.locator("#invite-email").inputValue(), "parent2@exemple.fr", "l'adresse reste dans son champ");
});

/* --- 8. Petit écran, adresse longue ------------------------------------------------------------------ */
const LONGUE = "prenom.nom-compose.tres-long.adresse-de-secours@sous-domaine.exemple.fr";
for (const [nom, mail, etats, attendu] of [
  ["e-mail envoyé", { status: "queued" }, ["sent"], `E-mail envoyé à ${LONGUE}.`],
  ["secours", { status: "capped" }, [], "L’e-mail n’est pas parti tout seul cette fois"],
]) {
  cas(`Écran de 320 px, adresse longue (${nom}) : rien ne dépasse`, invitations({ mail, etats }), async ({ page }) => {
    await inviter(page, LONGUE, "parent");
    await etat(page).getByText(attendu).waitFor();
    const depasse = await page.evaluate(() => {
      const large = document.documentElement.clientWidth;
      return [...document.querySelectorAll("[data-testid='members-card'] *")]
        .filter((e) => e.getBoundingClientRect().right > large + 1 && e.getClientRects().length > 0)
        .map((e) => `${e.tagName} ${Math.round(e.getBoundingClientRect().right)} > ${large}`).slice(0, 5);
    });
    egal(depasse, [], "éléments qui dépassent de l'écran");
    egal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "pas de défilement horizontal");
    await capture(page, `petit-ecran-${nom.replace(/\W+/g, "-")}`);
  }, { taille: { width: 320, height: 640 } });
}

const enMemeTemps = Math.max(1, Math.min(3, availableParallelism() - 1));
const total = lesCas.length;
await Promise.all(Array.from({ length: enMemeTemps }, async () => {
  for (let c = lesCas.shift(); c; c = lesCas.shift()) await jouer(c);
}));
await app.arreter();
if (!total || echecs.length) {
  console.log(total ? `\n✗ invitation : ${echecs.length} cas en échec sur ${total}` : `\n✗ aucun cas ne contient « ${demande} »`);
  process.exit(1);
}
console.log(`\n✓ invitation : ${total} cas réussis`);
