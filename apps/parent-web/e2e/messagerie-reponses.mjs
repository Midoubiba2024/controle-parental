#!/usr/bin/env node
/* =============================================================================
   Répondre et réagir dans la conversation (docs/31-MESSAGERIE-ENFANT.md) :
   ordinateur et téléphone, réussite, échec d'envoi, serveur antérieur à 0121.
   Le parent ne voit jamais qu'un message a été masqué par l'enfant.
   Données 100 % fictives (famille DURAND, Léa).
   ============================================================================= */
import assert from "node:assert/strict";
import { join } from "node:path";
import { creerServeur, demarrer, jusquA, pause } from "./lib/console-simulee.mjs";
import { capturerPage } from "./lib/capture-page.mjs";
import { TABLES, USER } from "./fixtures.mjs";

const FAM = TABLES.families[0].id;
const CHILD = TABLES.children[0].id;
const il = (ms) => new Date(Date.now() - ms).toISOString();
const JOUR = 86_400_000;

const message = (id, sender, body, age, plus = {}) => ({
  id, family_id: FAM, child_id: CHILD, sender, body, read_at: il(age - 500), created_at: il(age),
  reply_to: null, child_hidden_at: null, created_by: sender === "parent" ? USER.id : "enfant", ...plus,
});
const reaction = (message_id, author_kind, user_id, emoji) =>
  ({ message_id, family_id: FAM, child_id: CHILD, author_kind, user_id, emoji, created_at: il(1000) });

/** Fil d'essai : une citation d'hier, une citation d'un message effacé, des réactions. */
function fil() {
  const s = creerServeur((t) => {
    t.messages = [
      message("m-hier", "parent", "Le cours de piano est déplacé à mercredi", JOUR + 60_000),
      message("m-1", "child", "Je peux aller chez Nina après l’école ?", 50_000, { child_hidden_at: il(1000) }),
      message("m-2", "parent", "Oui, rentre pour 18 heures au plus tard s’il te plaît", 40_000, { reply_to: "m-1" }),
      message("m-3", "child", "Et le piano, c’est quel jour déjà ?", 30_000, { reply_to: "m-hier" }),
      message("m-4", "child", "Merci !", 20_000, { reply_to: "m-efface" }),
      message("m-5", "parent", "👍", 10_000),
    ];
    t.message_reactions = [
      reaction("m-2", "child", "telephone-de-lea", "❤️"),
      reaction("m-3", "parent", "autre-parent", "😮"),
    ];
  });
  s.rpc.message_react = ({ p_message, p_emoji }, tables) => {
    tables.message_reactions = tables.message_reactions.filter((r) => !(r.message_id === p_message && r.user_id === USER.id));
    if (p_emoji) tables.message_reactions.push(reaction(p_message, "parent", USER.id, p_emoji));
    return null;
  };
  return s;
}

const app = await demarrer({ nom: "messagerie-reponses", port: 4233 });

const bulle = (page, id) => page.locator(`[data-msg-id="${id}"]`);
const actions = (page, id) => bulle(page, id).locator("button.bubble-more");

async function assez(locator, quoi) {
  const box = await locator.boundingBox();
  assert.ok(box && box.width >= 43.5 && box.height >= 43.5, `${quoi} : cible de 44 px au moins (${JSON.stringify(box)})`);
}

/** Rien ne dépasse du fil en largeur. */
async function sansDebordement(page, quoi) {
  const trop = await page.locator(".chat-thread").evaluate((el) => {
    const bord = el.getBoundingClientRect();
    return [...el.querySelectorAll(".bubble, .bubble-more, .bubble-menu, .reaction-chip, .bubble-quote")]
      .filter((n) => { const r = n.getBoundingClientRect(); return r.left < bord.left - 0.5 || r.right > bord.right + 0.5; })
      .map((n) => n.className);
  });
  assert.deepEqual(trop, [], `${quoi} : rien de coupé sur les côtés`);
}

async function capture(page, nom) {
  await page.mouse.move(0, 0);
  await pause(100);
  await capturerPage(page, join(app.captures, nom));
}

try {
  // ---- 1. Ordinateur : citations, réactions au clavier, réponse, échec puis réussite ----
  {
    const s = fil();
    const { page, erreurs, fermer } = await app.ouvrir(s, "messages", { taille: { width: 1280, height: 900 } });
    await bulle(page, "m-5").waitFor();

    // Citations : présente, effacée, et message d'hier déjà dans le fil chargé (hors période du jour).
    assert.match(await bulle(page, "m-2").getByTestId("message-quote").innerText(), /Nina/);
    await jusquA(async () => (await bulle(page, "m-4").getByTestId("message-quote").innerText()).includes("Message effacé"), "citation effacée");
    assert.match(await bulle(page, "m-3").getByTestId("message-quote").innerText(), /cours de piano/);
    assert.doesNotMatch(await page.locator("main").innerText(), /masqu/i, "un masquage n'est jamais affiché");
    await bulle(page, "m-1").waitFor();

    // Réactions existantes, avec leur auteur pour les lecteurs d'écran.
    assert.match(await bulle(page, "m-2").getByTestId("message-reactions").textContent(), /Réaction ❤️ de : Léa/);
    assert.match(await bulle(page, "m-3").getByTestId("message-reactions").textContent(), /de : l’autre parent/);

    // Le bouton d'actions est caché à la souris, montré au survol et au clavier.
    const opacite = (id) => actions(page, id).evaluate((el) => getComputedStyle(el).opacity);
    assert.equal(await opacite("m-3"), "0");
    await bulle(page, "m-3").hover();
    assert.equal(await opacite("m-3"), "1");
    await page.mouse.move(0, 0);
    await actions(page, "m-3").focus();
    assert.equal(await opacite("m-3"), "1", "toujours accessible au clavier");

    // Réagir au clavier, Échap rend le focus, un second appui retire.
    await page.keyboard.press("Enter");
    const menu = bulle(page, "m-3").getByRole("group", { name: "Actions sur ce message" });
    await menu.waitFor();
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    assert.equal(await actions(page, "m-3").evaluate((el) => el === document.activeElement), true);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter"); // premier émoji : ❤️
    const miennes = bulle(page, "m-3").getByRole("button", { name: /Retirer la vôtre/ });
    await miennes.waitFor();
    assert.deepEqual(s.recues("RPC message_react").at(-1).corps, { p_message: "m-3", p_emoji: "❤️" });
    assert.equal(await actions(page, "m-3").evaluate((el) => el === document.activeElement), true, "le focus revient à la bulle");
    await miennes.click();
    await miennes.waitFor({ state: "detached" });
    assert.equal(s.recues("RPC message_react").at(-1).corps.p_emoji, null);

    // Les cinq émojis, et un second appui dans le menu retire aussi.
    await bulle(page, "m-5").hover();
    await actions(page, "m-5").click();
    assert.equal(await bulle(page, "m-5").locator(".bubble-emoji").count(), 5);
    await bulle(page, "m-5").getByRole("button", { name: "Réagir avec 🤲" }).click();
    await bulle(page, "m-5").locator(".reaction-chip", { hasText: "🤲" }).waitFor();
    await actions(page, "m-5").click();
    await bulle(page, "m-5").getByRole("button", { name: "Retirer votre réaction 🤲" }).click();
    await bulle(page, "m-5").locator(".reaction-chip").waitFor({ state: "detached" });

    // Un refus du serveur est dit au parent.
    const refus = s.refuser("RPC message_react", { statut: 403, code: "42501", message: "forbidden", fois: 1 });
    await bulle(page, "m-5").hover();
    await actions(page, "m-5").click();
    await bulle(page, "m-5").getByRole("button", { name: "Réagir avec 👍" }).click();
    await page.locator(".conversation [role='alert']").first().waitFor();
    assert.equal(refus.nombre, 1);

    // Répondre : citation au-dessus du champ, annulable.
    await actions(page, "m-3").click();
    await bulle(page, "m-3").getByRole("button", { name: "Répondre" }).click();
    const barre = page.getByTestId("composer-reply");
    assert.match(await barre.innerText(), /Réponse à Léa[\s\S]*piano/);
    const champ = page.getByLabel("Écrire un message…");
    assert.equal(await champ.evaluate((el) => el === document.activeElement), true);
    await barre.getByRole("button", { name: "Annuler la réponse" }).click();
    await barre.waitFor({ state: "detached" });

    // Échec d'envoi : le texte et la citation restent ; le nouvel essai part avec elle.
    await actions(page, "m-3").click();
    await bulle(page, "m-3").getByRole("button", { name: "Répondre" }).click();
    await champ.fill("Mercredi à 17 heures");
    s.refuser("POST messages", { fois: 1 });
    await page.keyboard.press("Enter");
    await page.locator(".conversation [role='alert']").first().waitFor();
    assert.equal(await champ.inputValue(), "Mercredi à 17 heures");
    await barre.waitFor();
    await champ.press("Enter");
    await barre.waitFor({ state: "detached" });
    const envoi = s.tables.messages.find((m) => m.body === "Mercredi à 17 heures");
    assert.equal(envoi.reply_to, "m-3");
    const neuve = bulle(page, envoi.id);
    await neuve.waitFor();
    assert.match(await neuve.getByTestId("message-quote").innerText(), /piano/);

    // Un message ordinaire ne porte pas de citation.
    await champ.fill("À tout à l’heure");
    await champ.press("Enter");
    await jusquA(() => s.tables.messages.some((m) => m.body === "À tout à l’heure"), "envoi simple");
    assert.equal("reply_to" in s.recues("POST messages").at(-1).corps, false);

    // Toucher la citation d'hier élargit la période et y mène.
    await bulle(page, "m-3").getByRole("button", { name: /Aller au message cité/ }).click();
    await bulle(page, "m-hier").waitFor();
    await jusquA(() => bulle(page, "m-hier").evaluate((el) => el === document.activeElement), "message cité atteint");
    await sansDebordement(page, "ordinateur");
    await page.locator(".chat-thread").evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await bulle(page, "m-3").scrollIntoViewIfNeeded();
    await actions(page, "m-2").click();
    await page.locator(".conversation").scrollIntoViewIfNeeded();
    await capturerPage(page, join(app.captures, "messagerie-reponses-ordinateur.png"));

    // Le message cité est effacé depuis la page : « Message effacé », pas une citation qui disparaît.
    await page.keyboard.press("Escape");
    await page.getByTestId("messages-more-menu").locator("summary").click();
    await page.getByRole("menuitem", { name: /Sélectionner/ }).click();
    await bulle(page, "m-hier").locator("input.row-check").check();
    s.rpc.history_erase = ({ p_ids, p_dry_run }, tables) => {
      if (!p_dry_run) {
        tables.messages = tables.messages.filter((m) => !p_ids.includes(m.id));
      }
      return { kind: "messages", count: p_ids.length, kept: 0, linked: {}, dry_run: !!p_dry_run, deleted: p_dry_run ? 0 : p_ids.length };
    };
    await page.getByRole("button", { name: /^Supprimer/ }).click();
    await page.locator(".confirm-box").getByRole("button", { name: /Effacer définitivement/ }).click();
    await bulle(page, "m-hier").waitFor({ state: "detached" });
    await jusquA(async () => (await bulle(page, "m-3").getByTestId("message-quote").innerText()).includes("Message effacé"),
      "citation d'un message effacé");
    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ Ordinateur : citations, réactions (clavier, souris), réponse, échec puis réussite");
  }

  // ---- 2. Téléphone 390 px : cibles de 44 px, rien de coupé, thème sombre, direct ----
  {
    const s = fil();
    s.tempsReel = true;
    const { page, erreurs, fermer } = await app.ouvrir(s, "messages", { taille: { width: 390, height: 844 } });
    await bulle(page, "m-5").waitFor();
    await bulle(page, "m-4").getByTestId("message-quote").waitFor();
    await assez(actions(page, "m-3"), "actions");
    await actions(page, "m-3").click();
    for (const b of await bulle(page, "m-3").locator(".bubble-menu button").all()) await assez(b, "menu");
    await sansDebordement(page, "menu ouvert (gauche)");
    await bulle(page, "m-3").getByRole("button", { name: "Réagir avec 😂" }).click();
    const mienne = bulle(page, "m-3").getByRole("button", { name: /Retirer la vôtre/ });
    await assez(mienne, "réaction");

    // En direct : la réaction de l'enfant arrive puis repart.
    await jusquA(() => s.abonnes("message_reactions") > 0, "canal des réactions");
    const deLea = reaction("m-5", "child", "telephone-de-lea", "❤️");
    s.diffuser("INSERT", "message_reactions", deLea);
    await bulle(page, "m-5").locator(".reaction-chip").waitFor();
    s.diffuser("DELETE", "message_reactions", {}, { message_id: "m-5", user_id: "telephone-de-lea" });
    await bulle(page, "m-5").locator(".reaction-chip").waitFor({ state: "detached" });

    await actions(page, "m-2").click();
    await sansDebordement(page, "menu ouvert (droite)");
    await bulle(page, "m-2").getByRole("button", { name: "Répondre" }).click();
    await assez(page.getByTestId("composer-reply").getByRole("button"), "annuler la réponse");
    await assez(bulle(page, "m-2").locator("button.bubble-quote"), "citation");
    await actions(page, "m-3").click();
    await sansDebordement(page, "largeur 390");
    await page.locator(".chat-thread").scrollIntoViewIfNeeded();
    await capture(page, "messagerie-reponses-390.png");
    await page.emulateMedia({ colorScheme: "dark" });
    await capture(page, "messagerie-reponses-390-sombre.png");
    await page.setViewportSize({ width: 320, height: 700 });
    await sansDebordement(page, "largeur 320");
    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ Téléphone : cibles de 44 px, rien de coupé, direct, thème sombre");
  }

  // ---- 3. Serveur antérieur à 0121 : la page d'aujourd'hui, sans erreur ----
  {
    const s = creerServeur((t) => {
      t.messages = [{ id: "m-ancien", family_id: FAM, child_id: CHILD, sender: "child", body: "Coucou", read_at: il(1000), created_at: il(2000) }];
    });
    s.refuser("GET message_reactions", { statut: 404, code: "PGRST205", message: "Could not find the table 'public.message_reactions'" });
    const { page, erreurs, fermer } = await app.ouvrir(s, "messages", { taille: { width: 390, height: 844 } });
    await bulle(page, "m-ancien").waitFor();
    await jusquA(() => s.recues("GET message_reactions").length > 0, "table essayée");
    await pause(200);
    assert.equal(await page.locator("button.bubble-more").count(), 0);
    assert.equal(await page.locator(".conversation .msg.error, .conversation [role='alert']").count(), 0);
    const champ = page.getByLabel("Écrire un message…");
    await champ.fill("Bonjour");
    await champ.press("Enter");
    await jusquA(() => s.tables.messages.some((m) => m.body === "Bonjour"), "envoi à l'ancienne");
    assert.equal("reply_to" in s.recues("POST messages").at(-1).corps, false);
    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ Ancien serveur : ni action ni erreur, l'envoi fonctionne");
  }

  // ---- 4. Fil long (> 300 messages) : citations par lots, réactions filtrées, reprise sur coupure, invalid_reply_to ----
  {
    const s = creerServeur((t) => {
      // 45 anciens messages hors des 300 plus récents, cités par 45 réponses récentes (2 lots de 40 + 5).
      const anciens = Array.from({ length: 45 }, (_, i) =>
        message(`m-vieux-${i}`, "parent", `Ancien sujet ${i}`, 2 * JOUR + (45 - i) * 1_000));
      const milieu = Array.from({ length: 260 }, (_, i) =>
        message(`m-mil-${i}`, i % 2 === 0 ? "parent" : "child", `Message ${i}`, 600_000 + (260 - i) * 1_000));
      const reponses = Array.from({ length: 45 }, (_, i) =>
        message(`m-rep-${i}`, "child", `Réponse au sujet ${i}`, (45 - i) * 1_000, { reply_to: `m-vieux-${i}` }));
      t.messages = [...anciens, ...milieu, ...reponses];
      // 1 050 réactions plus récentes sur les vieux messages (hors fenêtre 300) + 1 réaction sur un message affiché :
      // un simple .limit(1000) sans filtre par message_id perdrait la réaction affichée.
      t.message_reactions = [
        ...Array.from({ length: 1050 }, (_, i) =>
          reaction(`m-vieux-${i % 45}`, "parent", `parent-${i}`, "👍")),
        { ...reaction("m-rep-0", "child", "telephone-de-lea", "❤️"), created_at: il(5 * JOUR) },
      ];
    });
    s.rpc.message_react = ({ p_message, p_emoji }, tables) => {
      tables.message_reactions = tables.message_reactions.filter((r) => !(r.message_id === p_message && r.user_id === USER.id));
      if (p_emoji) tables.message_reactions.push(reaction(p_message, "parent", USER.id, p_emoji));
      return null;
    };
    s.tempsReel = true;
    // Coupure réseau passagère sur la 1re lecture des citations hors fenêtre et des réactions.
    const panneCitations = s.refuser((r) => r.nom === "GET messages" && r.params.get("id")?.startsWith("in."), { statut: 503, fois: 1 });
    const panneReactions = s.refuser("GET message_reactions", { statut: 503, fois: 1 });

    const { page, erreurs, fermer } = await app.ouvrir(s, "messages", { taille: { width: 1280, height: 900 } });
    await bulle(page, "m-rep-0").waitFor();

    // Les 45 citations hors fenêtre sont relues par lots de 40 max, et la reprise après 503 aboutit.
    await jusquA(async () => (await bulle(page, "m-rep-0").getByTestId("message-quote").textContent() ?? "").includes("Ancien sujet 0"),
      "citation hors des 300 messages relue à part après reprise");
    await jusquA(async () => (await bulle(page, "m-rep-44").getByTestId("message-quote").textContent() ?? "").includes("Ancien sujet 44"),
      "second lot de citations hors des 300 messages");
    // Message cité hors fenêtre : affiché en texte (span), pas en bouton de saut.
    assert.equal(await bulle(page, "m-rep-0").locator("span.bubble-quote").count(), 1);
    assert.equal(await bulle(page, "m-rep-0").locator("button.bubble-quote").count(), 0);
    assert.equal(panneCitations.nombre, 1);

    const reqCitations = s.recues("GET messages").filter((r) => r.params.get("id")?.startsWith("in."));
    assert.ok(reqCitations.length >= 2, `citations découpées en lots (${reqCitations.length})`);
    for (const r of reqCitations) {
      const m = /^in\.\(([^)]+)\)$/.exec(r.params.get("id") ?? "");
      assert.ok(m && m[1].split(",").length <= 40, `lot de citations ≤ 40 (${r.params.get("id")})`);
    }

    // Réactions : reprise après 503, filtrage par message_id par lots ≤ 40, réaction visible malgré 1 050 anciennes.
    await jusquA(async () => (await bulle(page, "m-rep-0").getByTestId("message-reactions").textContent() ?? "").includes("❤️"),
      "réaction sur message affiché visible malgré 1 050 réactions plus anciennes");
    assert.equal(panneReactions.nombre, 1);
    await jusquA(() => s.abonnes("message_reactions") > 0, "canal temps réel ouvert après reprise");
    const reqReactions = s.recues("GET message_reactions");
    assert.ok(reqReactions.every((r) => r.params.get("message_id")?.startsWith("in.")), "réactions filtrées sur les messages affichés");
    for (const r of reqReactions) {
      const m = /^in\.\(([^)]+)\)$/.exec(r.params.get("message_id") ?? "");
      assert.ok(m && m[1].split(",").length <= 40, `lot de réactions ≤ 40 (${r.params.get("message_id")})`);
    }

    // Un clic sur une réaction ne déclenche qu'UNE lecture (sur ce seul message), sans relire les 8 lots.
    const avantClic = s.recues("GET message_reactions").length;
    await bulle(page, "m-rep-0").hover();
    await actions(page, "m-rep-0").click();
    await bulle(page, "m-rep-0").getByRole("button", { name: "Réagir avec 👍" }).click();
    await bulle(page, "m-rep-0").getByRole("button", { name: /Retirer la vôtre/ }).waitFor();
    const apresClic = s.recues("GET message_reactions").slice(avantClic);
    assert.equal(apresClic.length, 1, `un clic sur une réaction ne doit relire qu'un message (${apresClic.length})`);
    assert.equal(apresClic[0].params.get("message_id"), "eq.m-rep-0");
    assert.match(await bulle(page, "m-rep-0").getByTestId("message-reactions").textContent(), /❤️[\s\S]*👍|👍[\s\S]*❤️/);

    // Message cité effacé avant l'envoi : invalid_reply_to retire la citation et informe le parent.
    await bulle(page, "m-rep-0").hover();
    await actions(page, "m-rep-0").click();
    await bulle(page, "m-rep-0").getByRole("button", { name: "Répondre" }).click();
    const barre = page.getByTestId("composer-reply");
    await barre.waitFor();
    const champ = page.getByLabel("Écrire un message…");
    await champ.fill("Trop tard");
    const refusCitation = s.refuser("POST messages", { statut: 400, code: "22023", message: "invalid_reply_to", fois: 1 });
    await champ.press("Enter");
    await barre.waitFor({ state: "detached" });
    await page.locator(".conversation [role='alert']").first().waitFor();
    assert.equal(refusCitation.nombre, 1);
    assert.equal(await champ.inputValue(), "Trop tard");

    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ Fil long : citations/réactions par lots ≤ 40, reprise après 503, invalid_reply_to");
  }
} finally {
  await app.arreter();
}
