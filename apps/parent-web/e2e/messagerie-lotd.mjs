#!/usr/bin/env node
/* =============================================================================
   P21 — Messagerie jolie et confortable (Lot D) :
   - Aujourd'hui par défaut (modèle partagé) + bouton « messages plus anciens » ;
   - séparateurs par jour, bulles regroupées par auteur, émojis seuls en grand ;
   - coches envoyé / lu ;
   - 4 thèmes de conversation sauvegardés sur l'appareil ;
   - Entrée envoie, Maj+Entrée va à la ligne, sélecteur d'émojis conservé ;
   - recherche dans la conversation (fermée par Retour d'étape) ;
   - son discret désactivable, jamais avant le premier geste ;
   - bouton « À l'écran, tout de suite » à côté d'« Envoyer », compteurs dans « Plus » ;
   - pastille « Nouveaux messages » quand on est remonté dans le fil ;
   - pièces jointes (Lot B) conservées, aucun appel réseau extérieur.
   Données 100 % fictives (famille DURAND, Léa).
   ============================================================================= */
import assert from "node:assert/strict";
import { join } from "node:path";
import { creerServeur, demarrer, jusquA, pause } from "./lib/console-simulee.mjs";
import { capturerPage } from "./lib/capture-page.mjs";
import { TABLES, dayKey } from "./fixtures.mjs";

const FAM = TABLES.families[0].id;
const CHILD = TABLES.children[0].id;
const il = (ms) => new Date(Date.now() - ms).toISOString();
const FUSEAU = "Europe/Paris";
const cleJour = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: FUSEAU, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const aParis = (jourStr, h, min) => {
  const [an, m, j] = jourStr.split("-").map(Number);
  for (const dec of [1, 2]) {
    const t = new Date(Date.UTC(an, m - 1, j, h - dec, min));
    const lu = new Intl.DateTimeFormat("fr-FR", { timeZone: FUSEAU, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t);
    if (cleJour(t) === jourStr && lu === `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`) return t.toISOString();
  }
  return new Date(`${jourStr}T12:00:00Z`).toISOString();
};

const app = await demarrer({ nom: "messagerie-lotd", port: 4201 });

async function repos(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await pause(60);
}

try {
  // ---- 1. Présentation, Aujourd'hui par défaut, émojis seuls, coches, thèmes, Entrée/Maj+Entrée, recherche, Plus, mode ----
  {
    const s = creerServeur((t) => {
      const auj = dayKey(0);
      const hier = dayKey(1);
      // 2 messages hier + 4 messages aujourd'hui (dont regroupés, lu, non lu, émoji seul)
      t.messages = [
        { id: "m-hier-1", family_id: FAM, child_id: CHILD, sender: "parent", body: "Message d’hier soir", read_at: aParis(hier, 19, 10), created_at: aParis(hier, 19, 0) },
        { id: "m-hier-2", family_id: FAM, child_id: CHILD, sender: "child", body: "Bonne nuit !", read_at: aParis(hier, 19, 25), created_at: aParis(hier, 19, 20) },
        { id: "m-auj-1", family_id: FAM, child_id: CHILD, sender: "parent", body: "Coucou Léa", read_at: aParis(auj, 0, 2), created_at: aParis(auj, 0, 1) },
        { id: "m-auj-2", family_id: FAM, child_id: CHILD, sender: "parent", body: "Tu es bien arrivée ?", read_at: null, created_at: aParis(auj, 0, 2) },
        { id: "m-auj-3", family_id: FAM, child_id: CHILD, sender: "child", body: "👍", read_at: aParis(auj, 0, 4), created_at: aParis(auj, 0, 3) },
        { id: "m-auj-4", family_id: FAM, child_id: CHILD, sender: "child", body: "Oui je suis devant la bibliothèque", read_at: aParis(auj, 0, 5), created_at: aParis(auj, 0, 4) },
      ];
    });
    const exterieurs = [];
    const { page, erreurs, fermer } = await app.ouvrir(s, "messages", { taille: { width: 1280, height: 900 } });
    page.on("request", (req) => {
      const h = new URL(req.url()).hostname;
      if (h !== "127.0.0.1" && h !== "localhost" && !h.endsWith(".supabase.co")) exterieurs.push(req.url());
    });

    // Aujourd'hui par défaut + messages plus anciens à portée d'un geste
    const conv = page.locator(".conversation");
    const periodes = conv.locator(".screen-periods button");
    assert.equal(await periodes.first().getAttribute("aria-pressed"), "true", "Aujourd'hui par défaut");
    assert.equal((await periodes.first().innerText()).replaceAll("\u00A0", " "), "Aujourd’hui");
    await page.getByTestId("chat-show-older").waitFor();

    // Séparateur de jour, bulles regroupées, émoji seul en grand, coches envoyé/lu
    assert.equal(await conv.locator(".chat-day-sep").count(), 1);
    assert.equal(await conv.locator(".bubble-wrap.is-grouped-prev").count() >= 1, true, "bulles regroupées par auteur");
    assert.equal(await conv.locator(".bubble.is-emoji-only").innerText(), "👍");
    assert.equal(await conv.locator('[data-receipt="read"]').count() >= 1, true, "coche lu");
    assert.equal(await conv.locator('[data-receipt="sent"]').count() >= 1, true, "coche envoyé");

    // Compteurs dans le menu « Plus » (pas dans la barre principale)
    await page.getByTestId("messages-more-menu").locator("summary").click();
    const stats = page.getByTestId("chat-menu-stats");
    await stats.waitFor();
    assert.match(await stats.innerText(), /4/);
    await page.getByTestId("messages-more-menu").locator("summary").click();

    // Bouton « Messages plus anciens » affiche aussi hier et ajoute un 2e séparateur de jour
    await page.getByTestId("chat-show-older").click();
    await jusquA(async () => (await conv.locator(".chat-day-sep").count()) === 2, "deux séparateurs de jour");
    await conv.getByText("Message d’hier soir").waitFor();

    // Thème de conversation choisi et gardé sur l'appareil
    const themePicker = page.getByTestId("chat-theme-picker");
    await themePicker.getByRole("button", { name: "Nature" }).click();
    assert.equal(await conv.getAttribute("data-chat-theme"), "forest");
    assert.equal(await page.evaluate(() => localStorage.getItem("cp.chat.theme")), "forest");

    // Son discret désactivable
    const soundBtn = page.getByTestId("chat-sound-toggle");
    assert.equal(await soundBtn.getAttribute("aria-pressed"), "true");
    await soundBtn.click();
    assert.equal(await soundBtn.getAttribute("aria-pressed"), "false");
    assert.equal(await page.evaluate(() => localStorage.getItem("cp.chat.sound")), "off");

    // Recherche dans la conversation + retour d'étape
    const searchBtn = page.getByTestId("chat-search-toggle");
    await searchBtn.click();
    assert.equal(await searchBtn.getAttribute("aria-expanded"), "true");
    const searchInput = page.locator("#chat-search-bar input[type='search']");
    await searchInput.fill("bibliotheque");
    assert.equal(await conv.locator(".bubble").count(), 1);
    await conv.locator(".bubble", { hasText: "bibliothèque" }).waitFor();
    // Retour d'étape ferme la recherche
    await page.locator(".topbar").getByRole("button", { name: "Retour", exact: true }).click();
    await searchInput.waitFor({ state: "detached" });

    // Maj+Entrée va à la ligne, Entrée envoie
    const champ = page.getByLabel("Écrire un message…");
    await champ.click();
    await page.keyboard.type("Ligne 1");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("Ligne 2");
    assert.equal(await champ.inputValue(), "Ligne 1\nLigne 2");
    await page.keyboard.press("Enter");
    await jusquA(() => s.tables.messages.some((m) => m.body === "Ligne 1\nLigne 2"), "Entrée envoie le message multiligne");
    await conv.getByText("Ligne 1").waitFor();
    await repos(page);

    // Bouton « À l'écran, tout de suite » à côté d'« Envoyer » (ordinateur et petits écrans)
    const modeBtn = page.getByTestId("composer-mode-toggle");
    const sendBtn = page.locator("button.composer-send-btn");
    const [bm, bs] = await Promise.all([modeBtn.boundingBox(), sendBtn.boundingBox()]);
    assert.ok(bm && bs && Math.abs(bm.y - bs.y) <= 6, "bouton mode à côté d'Envoyer");
    await modeBtn.click();
    await page.getByTestId("composer-screen-options").waitFor();
    await modeBtn.click();
    await page.getByTestId("composer-screen-options").waitFor({ state: "detached" });

    // Pièces jointes (Lot B) toujours présentes
    await page.getByRole("button", { name: "Joindre", exact: true }).waitFor();

    // Aucun appel extérieur
    assert.deepEqual(exterieurs, []);

    const chatThread = conv.locator(".chat-thread");
    const todaySepPill = conv.locator(".chat-day-sep > span", { hasText: "Aujourd’hui" });
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await repos(page);
      const [mBox, sBox, tBox, thBox, sepBox] = await Promise.all([
        modeBtn.boundingBox(), sendBtn.boundingBox(), chatThread.boundingBox(),
        themePicker.boundingBox(), todaySepPill.boundingBox(),
      ]);
      assert.ok(mBox && sBox && Math.abs(mBox.y - sBox.y) <= 6, `bouton mode à côté d'Envoyer (${width} px)`);
      assert.ok(tBox && sepBox && sepBox.y >= tBox.y + 4 && sepBox.y + sepBox.height <= tBox.y + tBox.height,
        `D-2 : séparateur « Aujourd’hui » mangé par le haut de la conversation (${width} px) : ${JSON.stringify({ sepBox, tBox })}`);
      assert.ok(thBox && sepBox && sepBox.y >= thBox.y + thBox.height - 1,
        `D-2 : séparateur « Aujourd’hui » chevauche la rangée des thèmes (${width} px) : ${JSON.stringify({ sepBox, thBox })}`);
      if (width === 1280 || width === 390) {
        await capturerPage(page, join(app.captures, `p21-messagerie-${width}.png`));
      }
    }
    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ P21 — Conversation : présentation, émojis grands, coches, thèmes, Entrée/Maj+Entrée, recherche, son, mode, pièces jointes");
  }

  // ---- 2. Pastille « Nouveaux messages » quand on est remonté dans le fil ----
  {
    const s2 = creerServeur((t) => {
      t.messages = Array.from({ length: 40 }, (_, i) => ({
        id: `m-scroll-${i}`, family_id: FAM, child_id: CHILD,
        sender: i % 2 === 0 ? "parent" : "child",
        body: `Message numéro ${i}`,
        read_at: il((40 - i) * 5_000),
        created_at: il((41 - i) * 5_000),
      }));
    });
    s2.tempsReel = true;
    const { page, erreurs, fermer } = await app.ouvrir(s2, "messages", { taille: { width: 390, height: 640 } });
    const fil = page.locator(".thread");
    await fil.locator(".bubble").nth(39).waitFor();
    await repos(page);

    // Remonter en haut du fil
    await fil.evaluate((el) => { el.scrollTop = 0; el.dispatchEvent(new Event("scroll")); });
    await repos(page);

    // Un nouveau message de l'enfant arrive : ne saute pas en bas, affiche la pastille « Nouveaux messages »
    s2.diffuser("INSERT", "messages", {
      id: "m-scroll-new", family_id: FAM, child_id: CHILD, sender: "child",
      body: "Je viens d’arriver !", read_at: null, created_at: il(0),
    });
    const pill = page.getByTestId("chat-new-pill");
    await pill.waitFor();
    assert.ok(await fil.evaluate((el) => el.scrollTop) < 50, "ne défile pas contre la volonté du parent");
    await pill.click();
    await pill.waitFor({ state: "detached" });
    await jusquA(async () => fil.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight <= 40), "retour en bas du fil");
    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ P21 — Pastille « Nouveaux messages » quand on est remonté dans le fil");
  }

  // ---- 3. D04 : ne marquer lus que les messages affichés (dont direct) + bandeau non lus plus anciens ----
  {
    const auj = dayKey(0);
    const hier = dayKey(1);
    const s3 = creerServeur((t) => {
      t.messages = [
        { id: "m-d04-hier-1", family_id: FAM, child_id: CHILD, sender: "child", body: "Message non lu d’hier soir", read_at: null, created_at: aParis(hier, 21, 10) },
        { id: "m-d04-hier-2", family_id: FAM, child_id: CHILD, sender: "child", body: "Deuxième non lu d’hier", read_at: null, created_at: aParis(hier, 21, 15) },
        { id: "m-d04-auj-1", family_id: FAM, child_id: CHILD, sender: "child", body: "Bonjour aujourd’hui", read_at: null, created_at: aParis(auj, 0, 5) },
      ];
    });
    s3.tempsReel = true;
    const { page, erreurs, fermer } = await app.ouvrir(s3, "messages", { taille: { width: 1280, height: 800 } });
    await page.getByText("Bonjour aujourd’hui").waitFor();
    await jusquA(() => Boolean(s3.tables.messages.find((m) => m.id === "m-d04-auj-1")?.read_at),
      "message du jour affiché marqué lu");
    // Les deux messages d'hier (masqués par « Aujourd'hui ») ne doivent PAS être marqués lus !
    assert.equal(s3.tables.messages.find((m) => m.id === "m-d04-hier-1")?.read_at, null,
      "D04 : message non lu d'hier caché par Aujourd'hui ne doit pas être marqué lu");
    assert.equal(s3.tables.messages.find((m) => m.id === "m-d04-hier-2")?.read_at, null,
      "D04 : deuxième message non lu d'hier caché ne doit pas être marqué lu");

    // Bandeau « 2 messages non lus plus anciens » avec bouton « Les afficher »
    const banner = page.getByTestId("chat-unread-banner");
    await banner.waitFor();
    assert.match(await banner.innerText(), /2 messages non lus plus anciens/i);

    // Un message reçu en direct et affiché dans « Aujourd'hui » EST marqué lu
    const liveRow = {
      id: "m-d04-live", family_id: FAM, child_id: CHILD, sender: "child",
      body: "Reçu en direct !", read_at: null, created_at: il(0),
    };
    s3.tables.messages.push(liveRow);
    s3.diffuser("INSERT", "messages", liveRow);
    await page.locator(".bubble", { hasText: "Reçu en direct !" }).waitFor();
    await jusquA(() => Boolean(s3.tables.messages.find((m) => m.id === "m-d04-live")?.read_at),
      "D04 : message reçu en direct et affiché marqué lu");
    // Les anciens cachés restent non lus
    assert.equal(s3.tables.messages.find((m) => m.id === "m-d04-hier-1")?.read_at, null);

    // Cliquer « Les afficher » passe sur « Tout », affiche les anciens et les marque lus
    await banner.getByRole("button", { name: "Les afficher" }).click();
    await page.getByText("Message non lu d’hier soir").waitFor();
    await jusquA(() => Boolean(s3.tables.messages.find((m) => m.id === "m-d04-hier-1")?.read_at)
      && Boolean(s3.tables.messages.find((m) => m.id === "m-d04-hier-2")?.read_at),
      "D04 : messages d'hier marqués lus une fois affichés");
    await banner.waitFor({ state: "detached" });
    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ D04 — Accusés de lecture limités aux messages affichés (dont direct) + bandeau non lus plus anciens");
  }

  // ---- 4. D05 : avec « Tout » + recherche active, l'effacement global avertit que les lignes cachées seront effacées ----
  {
    const auj = dayKey(0);
    const s4 = creerServeur((t) => {
      t.messages = [
        { id: "m-d05-1", family_id: FAM, child_id: CHILD, sender: "parent", body: "Rendez-vous bibliothèque", read_at: aParis(auj, 0, 2), created_at: aParis(auj, 0, 1) },
        { id: "m-d05-2", family_id: FAM, child_id: CHILD, sender: "child", body: "D’accord à tout à l’heure", read_at: aParis(auj, 0, 3), created_at: aParis(auj, 0, 2) },
      ];
    });
    const { page, erreurs, fermer } = await app.ouvrir(s4, "messages", { taille: { width: 1280, height: 800 } });
    const conv = page.locator(".conversation");
    await conv.getByTestId("period-more-btn").click();
    await conv.getByTestId("period-more-menu").locator('[data-period="all"]').click();
    await page.getByTestId("chat-search-toggle").click();
    await page.getByRole("searchbox", { name: "Rechercher dans la conversation" }).fill("bibliothèque");
    await repos(page);
    await conv.locator(".more-menu > summary").click();
    await conv.getByRole("menuitem", { name: /Tout effacer/i }).click();
    await page.getByText(/Le filtre de la page ne compte pas ici : ce qu’il cache sera effacé aussi/i).waitFor({ timeout: 3000 });
    assert.deepEqual(erreurs, []);
    await fermer();
    console.log("✓ D05 — Effacement global avertit aussi quand une recherche est active sur « Tout »");
  }
} finally {
  await app.arreter();
}
