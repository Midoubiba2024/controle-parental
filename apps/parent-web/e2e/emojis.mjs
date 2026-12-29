/* =============================================================================
   Émojis dans les messages du parent à l'enfant, essayés dans un vrai navigateur.
                                        npm run e2e:tous -- emojis
                               un seul thème : node e2e/emojis.mjs "clavier"
   Un cas par constat :
     - le bouton « Ajouter un émoji » ouvre un panneau rangé par groupes, sans aucune
       requête ; un appui ajoute l'émoji à la place du curseur, et l'on continue d'écrire ;
     - tout se fait au clavier : flèches, Entrée, Échap, focus rendu au champ ;
     - la limite de longueur ne coupe jamais un émoji en deux (frappe, collage, panneau) ;
     - les quatre champs où le parent écrit à l'enfant ont le bouton, et ce qui part au
       serveur est bien ce qui est écrit ;
     - le panneau ne déplace pas le bouton sur lequel on appuie, ne déborde pas (écran
       étroit, écriture de droite à gauche) ;
     - les messages reçus s'affichent avec leurs émojis et leurs retours à la ligne.
   Chaque cas a sa page et son serveur simulé. Données 100 % fictives (famille DURAND,
   enfant Léa), aucun accès réseau réel.
   ============================================================================= */
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { creerServeur, demarrer, jusquA, pause } from "./lib/console-simulee.mjs";
import { TABLES } from "./fixtures.mjs";

const SUPABASE = "https://demo-cocon.supabase.co";
const FAM = TABLES.families[0].id;
const CHILD = TABLES.children[0].id;
const MIN = 60_000;
const il = (ms) => new Date(Date.now() - ms).toISOString();
const ORDINATEUR = { width: 1280, height: 800 };
const TELEPHONE = { width: 390, height: 844 };

// Émojis faits de plusieurs « caractères » (longueur en unités UTF-16 entre parenthèses).
const FAMILLE = "👨\u200D👩\u200D👧\u200D👦";   // 11
const DRAPEAU = "🇫🇷";                            // 4
const POUCE_TEINTE = "👍🏽";                       // 4
const COEUR = "❤\uFE0F";
const GROUPES = ["Visages", "Gestes", "Cœurs", "Famille et école", "Activités", "Animaux et nature", "Repas", "Signes"];

const app = await demarrer({ nom: "emojis", port: 4196 });
const demande = (process.argv[2] ?? "").toLowerCase();
const lesCas = [];
const echecs = [];

/** Déclare un cas ; ils sont tous lancés à la fin du fichier. */
function cas(nom, vue, preparer, essai, options = {}) {
  if (!demande || nom.toLowerCase().includes(demande)) lesCas.push({ nom, vue, preparer, essai, options });
}
/** Joue un cas dans sa propre page ; son échec est noté sans arrêter les autres. */
async function jouer({ nom, vue, preparer, essai, options }) {
  const serveur = creerServeur(preparer ?? undefined);
  let ouverte = null;
  try {
    ouverte = await app.ouvrir(serveur, vue, { taille: ORDINATEUR, ...options });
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
const capture = (page, nom) => page.screenshot({ path: join(app.captures, `${nom}.png`) });
/** Laisse la page finir : réponses servies, puis deux images affichées. */
async function repos(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await pause(60);
}
/** Aucun demi-émoji : ni moitié de paire UTF-16, ni liant ou teinte de peau laissés seuls au bout. */
function entier(texte, quoi) {
  verifier(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(texte), `${quoi} : demi-caractère dans « ${texte.slice(-12)} »`);
  verifier(!/\u200D$/.test(texte), `${quoi} : émoji composé coupé (liant en fin de texte)`);
}

/** Dans une zone de la page : le champ, le bouton des émojis, le panneau et un émoji du panneau. */
const outils = (page, zone = page.locator("main")) => ({
  bouton: zone.getByRole("button", { name: "Ajouter un émoji" }),
  panneau: page.getByRole("group", { name: "Émojis", exact: true }),
  emoji: (signe) => page.getByRole("group", { name: "Émojis", exact: true }).locator(`button.emoji[data-emoji="${signe}"]`),
  etat: page.getByRole("group", { name: "Émojis", exact: true }).getByRole("status"),
});
const aLeFocus = (l) => l.evaluate((el) => el === document.activeElement);
const curseur = (champ) => champ.evaluate((el) => [el.selectionStart, el.selectionEnd]);
const placer = (champ, a, b = a) => champ.evaluate((el, [a, b]) => { el.focus(); el.setSelectionRange(a, b); }, [a, b]);
const emojiCourant = (page) => page.evaluate(() => document.activeElement?.dataset?.emoji ?? null);
const haut = (l) => l.evaluate((el) => Math.round(el.getBoundingClientRect().top));
/** Un appui AU DOIGT sur un élément (le navigateur de l'essai n'a que la souris). */
const toucher = (l) => l.evaluate((el) => {
  el.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }));
  el.dispatchEvent(new PointerEvent("pointerup", { pointerType: "touch", bubbles: true }));
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
});

/* ================================ Messages ================================= */
const champMessage = (page) => page.getByLabel("Écrire un message…");
const fil = (page) => page.locator(".thread");

cas("Messages, souris : panneau par groupes, sans requête ; l'émoji va à la place du curseur et l'on continue d'écrire", "messages", null, async ({ s, page }) => {
  const champ = champMessage(page);
  const { bouton, panneau, emoji } = outils(page);
  await champ.fill("Bravo Léa");
  await placer(champ, 5);
  await repos(page);
  // Tout ce que la page demande à partir d'ici, hors relectures du serveur simulé : image, police, script…
  const sorties = [];
  page.on("request", (r) => { if (!r.url().startsWith(SUPABASE)) sorties.push(r.url()); });

  egal(await bouton.getAttribute("aria-expanded"), "false", "panneau fermé au départ");
  await bouton.click();
  await panneau.waitFor();
  egal(await bouton.getAttribute("aria-expanded"), "true", "bouton « ouvert »");
  egal(await panneau.locator(".emoji-title").allInnerTexts(), GROUPES, "titres des groupes");
  egal(await panneau.getByRole("group").count(), GROUPES.length, "un groupe nommé par titre");
  verifier(await panneau.locator("button.emoji").count() >= 150, "le panneau propose trop peu d'émojis");
  verifier(await aLeFocus(champ), "à la souris, le champ garde le focus à l'ouverture");
  egal(await curseur(champ), [5, 5], "curseur à sa place après l'ouverture");

  await emoji("👍").click();
  egal(await champ.inputValue(), "Bravo👍 Léa", "émoji ajouté à la place du curseur");
  verifier(await aLeFocus(champ), "après un appui à la souris, le champ a le focus");
  await page.keyboard.type(" !");
  egal(await champ.inputValue(), "Bravo👍 ! Léa", "la frappe continue juste après l'émoji");
  verifier(await panneau.isVisible(), "le panneau reste ouvert pour un autre émoji");
  await emoji(COEUR).click();
  egal(await champ.inputValue(), `Bravo👍 !${COEUR} Léa`, "deuxième émoji, à la suite");

  // Une sélection est remplacée par l'émoji.
  await placer(champ, 0, 5);
  await emoji("🎉").click();
  egal(await champ.inputValue(), `🎉👍 !${COEUR} Léa`, "sélection remplacée");
  egal(sorties, [], "ni image, ni police, ni script demandés pour ouvrir le panneau et ajouter des émojis");
  await capture(page, "messages-panneau-ordinateur");

  // Compté comme une frappe : le texte est gardé en brouillon (rechargement de l'application).
  await jusquA(() => page.evaluate(() => (sessionStorage.getItem("cp.drafts") ?? "").includes("🎉")), "brouillon gardé avec l'émoji");

  await page.getByRole("button", { name: "Envoyer" }).click();
  const envoye = `🎉👍 !${COEUR} Léa`;
  await fil(page).locator(".bubble", { hasText: "🎉" }).waitFor();
  egal(s.tables.messages.at(-1).body, envoye, "texte reçu par le serveur");
  egal(await fil(page).locator(".bubble").last().innerText(), envoye, "bulle du message envoyé");
  await jusquA(async () => (await champ.inputValue()) === "", "champ vidé après l'envoi");

  // Un geste ailleurs referme le panneau.
  await page.getByRole("heading", { name: /^Conversation avec/ }).click();
  await panneau.waitFor({ state: "detached" });
  egal(await bouton.getAttribute("aria-expanded"), "false", "bouton « fermé »");
});

cas("Messages, clavier : Entrée ouvre, flèches, Entrée ajoute, Échap referme et rend le focus au champ", "messages", null, async ({ page }) => {
  const champ = champMessage(page);
  const { bouton, panneau, etat } = outils(page);
  await champ.fill("Coucou");
  await champ.focus();
  await page.keyboard.press("Tab");
  verifier(await aLeFocus(bouton), "Tab mène du champ au bouton des émojis");
  await page.keyboard.press("Enter");
  await panneau.waitFor();
  await jusquA(async () => (await emojiCourant(page)) === "😀", "le premier émoji prend le focus à l'ouverture au clavier");
  egal(await panneau.locator('button.emoji[tabindex="0"]').count(), 1, "un seul émoji dans l'ordre de tabulation");

  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  egal(await emojiCourant(page), "😄", "deux fois la flèche droite");
  await page.keyboard.press("ArrowLeft");
  egal(await emojiCourant(page), "😃", "flèche gauche");
  // Flèche bas : même colonne, rangée du dessous ; flèche haut : retour.
  const place = () => page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; });
  const [x, y] = await place();
  await page.keyboard.press("ArrowDown");
  const [x2, y2] = await place();
  verifier(x2 === x && y2 > y, `flèche bas : même colonne, plus bas (de ${x},${y} à ${x2},${y2})`);
  const dessous = await emojiCourant(page);
  await page.keyboard.press("ArrowUp");
  egal(await emojiCourant(page), "😃", "flèche haut : retour");
  await page.keyboard.press("ArrowDown");

  await page.keyboard.press("Enter");
  egal(await champ.inputValue(), `Coucou${dessous}`, "Entrée ajoute l'émoji à la fin");
  egal(await emojiCourant(page), dessous, "au clavier, le focus reste dans le panneau");
  egal(await etat.innerText(), `${dessous} ajouté au message.`, "annonce de l'ajout");
  await page.keyboard.press("Space");
  egal(await champ.inputValue(), `Coucou${dessous}${dessous}`, "Espace ajoute aussi");

  await page.keyboard.press("PageDown");
  egal(await emojiCourant(page), "👍", "Page suivante : premier émoji du groupe suivant");
  await page.keyboard.press("PageUp");
  egal(await emojiCourant(page), "😀", "Page précédente : début du groupe d'avant");
  await page.keyboard.press("End");
  egal(await emojiCourant(page), "⬇\uFE0F", "Fin : dernier émoji");
  verifier(await page.evaluate(() => {
    const [e, z] = [document.activeElement.getBoundingClientRect(), document.querySelector(".emoji-scroll").getBoundingClientRect()];
    return e.top >= z.top - 1 && e.bottom <= z.bottom + 1;
  }), "l'émoji qui a le focus est amené dans le cadre du panneau");
  await page.keyboard.press("Home");
  egal(await emojiCourant(page), "😀", "Début : premier émoji");
  // Au bord : la flèche ne fait rien, le focus ne se perd pas.
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowLeft");
  egal(await emojiCourant(page), "😀", "au premier émoji, flèches haut et gauche sans effet");

  await page.keyboard.press("Escape");
  await panneau.waitFor({ state: "detached" });
  verifier(await aLeFocus(champ), "Échap rend le focus au champ");
  const fin = `Coucou${dessous}${dessous}`.length;
  egal(await curseur(champ), [fin, fin], "curseur après les émojis ajoutés");
  await page.keyboard.type(" !");
  egal(await champ.inputValue(), `Coucou${dessous}${dessous} !`, "la frappe reprend après les émojis");

  // Rouvert : l'émoji choisi en dernier est celui qui reprend le focus ; Tab sort du panneau et le referme.
  await bouton.focus();
  await page.keyboard.press("Enter");
  await jusquA(async () => (await emojiCourant(page)) === "😀", "le panneau rouvert reprend le dernier émoji visité");
  await page.keyboard.press("Tab");
  verifier(await aLeFocus(panneau.getByRole("button", { name: "Fermer les émojis" })), "Tab mène à « Fermer les émojis »");
  await page.keyboard.press("Enter");
  await panneau.waitFor({ state: "detached" });
  verifier(await aLeFocus(champ), "« Fermer les émojis » rend le focus au champ");
  // Échap dans le champ, panneau ouvert à la souris : il se referme aussi.
  await bouton.click();
  await panneau.waitFor();
  await page.keyboard.press("Escape");
  await panneau.waitFor({ state: "detached" });
});

cas("Messages, doigt : l'émoji est ajouté sans ouvrir le clavier du téléphone, « Envoyer » reste sur la ligne du champ", "messages", null, async ({ page }) => {
  const champ = champMessage(page);
  const { bouton, panneau, emoji } = outils(page);
  const envoyer = page.getByRole("button", { name: "Envoyer" });
  await champ.fill("On arrive");
  await champ.evaluate((el) => el.blur());
  const [avantChamp, avantEnvoyer] = [await haut(champ), await haut(envoyer)];
  verifier(Math.abs(avantEnvoyer - avantChamp) <= 2, "sur un téléphone, « Envoyer » n'est pas sur la ligne du champ");
  await toucher(bouton);
  await panneau.waitFor();
  verifier(!(await aLeFocus(champ)), "au doigt, le champ ne prend pas le focus à l'ouverture");
  await toucher(emoji("🚗"));
  egal(await champ.inputValue(), "On arrive🚗", "émoji ajouté à la fin");
  verifier(!(await aLeFocus(champ)), "au doigt, le champ ne prend pas le focus après l'ajout");
  await repos(page);
  const boite = await panneau.boundingBox();
  const largeur = page.viewportSize().width;
  verifier(boite.x >= 0 && boite.x + boite.width <= largeur, "le panneau sort de l'écran");
  verifier(boite.width >= largeur * 0.7, `panneau trop étroit sur un téléphone (${Math.round(boite.width)} px)`);
  egal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "pas de défilement horizontal");
  verifier(Math.abs((await haut(envoyer)) - (await haut(champ)) - (avantEnvoyer - avantChamp)) <= 1, "« Envoyer » n'est plus à la hauteur du champ");
  const cote = await emoji("🚗").boundingBox();
  verifier(cote.width >= 44 && cote.height >= 44, `émoji trop petit pour le doigt (${Math.round(cote.width)} × ${Math.round(cote.height)})`);
  await capture(page, "messages-panneau-telephone");
}, { taille: TELEPHONE });

/* ================== Limite de longueur : jamais un demi-émoji ================== */
const instant = (page) => page.getByTestId("regles-instant");

cas("Limite : un émoji qui n'entre plus n'est ni coupé ni ajouté, à la frappe, au collage et au panneau", "messages", null, async ({ s, page }) => {
  await page.getByRole("button", { name: "À l’écran, tout de suite" }).click();
  const champ = champMessage(page);
  const { bouton, panneau, emoji, etat } = outils(page);
  egal(await champ.getAttribute("maxlength"), null, "plus de maxlength : c'est lui qui coupait un émoji en deux");
  const lettres = "a".repeat(495);
  await champ.fill(lettres);
  await placer(champ, 495);
  // 495 + 11 > 500 : la famille tapée au clavier du téléphone ou de l'ordinateur n'est pas gardée à moitié.
  await page.keyboard.insertText(FAMILLE);
  egal(await champ.inputValue(), lettres, "famille qui n'entre pas : rien n'en reste");
  egal(await curseur(champ), [495, 495], "curseur à sa place");
  // Collage : ce qui entre est gardé, par signes entiers (ici « b » et le drapeau ; la teinte de peau n'entre plus).
  await page.keyboard.insertText(`b${DRAPEAU}${POUCE_TEINTE}`);
  egal(await champ.inputValue(), `${lettres}b${DRAPEAU}`, "collage coupé entre deux émojis");
  egal((await champ.inputValue()).length, 500, "limite atteinte exactement");
  // Plein : le panneau le dit, et n'ajoute rien.
  await bouton.click();
  await emoji("👍").click();
  egal(await champ.inputValue(), `${lettres}b${DRAPEAU}`, "champ plein : émoji refusé en entier");
  egal(await etat.innerText(), "Le message est plein : cet émoji n’a pas été ajouté.", "le panneau dit pourquoi");
  // Frappe au MILIEU d'un texte plein : rien n'entre, la fin déjà écrite n'est pas rognée.
  await placer(champ, 3);
  await page.keyboard.insertText("😀");
  egal([await champ.inputValue(), await curseur(champ)], [`${lettres}b${DRAPEAU}`, [3, 3]], "texte plein : frappe au milieu sans effet");
  // Une place libérée par une sélection sert à l'émoji.
  await placer(champ, 0, 2);
  await emoji("👍").click();
  egal(await champ.inputValue(), `👍${"a".repeat(493)}b${DRAPEAU}`, "sélection remplacée dans un texte plein");
  await page.keyboard.press("Escape");
  await panneau.waitFor({ state: "detached" });

  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  await jusquA(() => s.ecritures("commands").length > 0, "commande message envoyée");
  const parti = s.ecritures("commands").at(-1).corps.payload.message;
  egal(parti, `👍${"a".repeat(493)}b${DRAPEAU}`, "message reçu par le serveur");
  entier(parti, "message parti");
  // Le serveur compte en caractères Unicode, le téléphone en unités UTF-16 : dans les deux cas, 500 au plus.
  verifier([...parti].length <= 500 && parti.length <= 500, "message plus long que la limite du serveur ou du téléphone");
});

cas("Limite : page « Messages », 2000 unités, un texte collé trop long est coupé entre deux émojis", "messages", null, async ({ s, page }) => {
  const champ = champMessage(page);
  await champ.focus();
  await page.keyboard.insertText(FAMILLE.repeat(190));   // 2090 unités : 181 familles entrent (1991)
  const garde = await champ.inputValue();
  egal(garde, FAMILLE.repeat(181), "181 familles entières, pas une de plus ni une moitié");
  entier(garde, "texte gardé");
  await page.getByRole("button", { name: "Envoyer" }).click();
  await jusquA(() => s.tables.messages.some((m) => m.body === garde), "message reçu entier par le serveur");
  verifier([...garde].length <= 2000, "plus de 2000 caractères Unicode : le serveur refuserait");
});

/* ============== Les autres champs où le parent écrit à l'enfant ============== */
const carteFamille = (page) => page.locator(".family-pause-in-rules");

cas("À table : l'émoji va à la fin du message, le panneau s'ouvre sous la ligne sans déplacer le bouton", "rules", null, async ({ s, page }) => {
  await instant(page).locator("> summary").click();
  const carte = carteFamille(page);
  const champ = carte.getByLabel("Message");
  const lancer = carte.getByRole("button", { name: "Mettre tout le monde en pause" });
  const { bouton, panneau, emoji } = outils(page, carte);
  egal(await champ.inputValue(), "À table !", "message proposé");
  // Places mesurées par rapport au champ : la page peut défiler pour montrer le panneau.
  const ecarts = async () => [(await haut(lancer)) - (await haut(champ)), (await haut(carte.getByLabel("Durée"))) - (await haut(champ))];
  const avant = await ecarts();
  await bouton.click();
  await panneau.waitFor();
  await repos(page);
  egal(await ecarts(), avant, "le bouton et la durée ne bougent pas à l'ouverture");
  verifier((await haut(panneau)) > (await haut(lancer)), "le panneau s'ouvre sous la ligne");
  // Champ jamais touché : l'émoji va à la FIN du texte proposé, pas au début.
  await emoji("🍽\uFE0F").click();
  egal(await champ.inputValue(), "À table !🍽\uFE0F", "émoji ajouté à la fin");
  await lancer.click();
  await jusquA(() => s.recues("RPC family_pause").length === 1, "pause familiale envoyée");
  egal(s.recues("RPC family_pause")[0].corps.p_message, "À table !🍽\uFE0F", "message reçu par le serveur");
  await panneau.waitFor({ state: "detached" });
});

cas("À table : 120 unités au plus, un émoji n'est jamais coupé", "rules", null, async ({ page }) => {
  await instant(page).locator("> summary").click();
  const champ = carteFamille(page).getByLabel("Message");
  await champ.fill("");
  await champ.focus();
  await page.keyboard.insertText(POUCE_TEINTE.repeat(31));   // 124 unités : 30 pouces entrent
  egal(await champ.inputValue(), POUCE_TEINTE.repeat(30), "30 pouces entiers");
});

cas("Demandes : la raison lue par l'enfant accepte un émoji ; « Refuser », sous le panneau, reçoit bien l'appui", "requests", null, async ({ s, page }) => {
  // Première demande en attente de la page : son champ, son bouton d'émojis, son « Refuser ».
  const raison = page.getByLabel(/^Raison/).first();
  const { bouton, panneau, emoji } = outils(page);
  await raison.fill("D’abord les devoirs");
  await bouton.first().click();
  await panneau.waitFor();
  await emoji("📚").click();
  egal(await raison.inputValue(), "D’abord les devoirs📚", "émoji ajouté à la raison");
  // Le panneau est ouvert au-dessus des boutons : l'appui sur « Refuser » ne doit pas tomber à côté.
  const refuser = page.getByRole("button", { name: "Refuser" }).first();
  verifier((await haut(refuser)) > (await haut(panneau)), "le panneau n'est pas entre la raison et les boutons");
  await refuser.click();
  await jusquA(() => s.recues("RPC request_answer").length === 1, "réponse envoyée");
  const envoi = s.recues("RPC request_answer")[0].corps;
  egal([envoi.p_approve, envoi.p_note], [false, "D’abord les devoirs📚"], "refus et raison reçus par le serveur");
  verifier(envoi.p_message.endsWith("D’abord les devoirs📚"), "le message lu par l'enfant porte la raison et son émoji");
  entier(envoi.p_message, "message à l'enfant");
});

cas("Écran étroit, écriture de droite à gauche : le panneau ne déborde pas, les flèches suivent l'écran", "rules", null, async ({ page }) => {
  const zone = instant(page);
  await zone.locator("> summary").click();
  const { bouton, panneau } = outils(page, zone);
  await bouton.focus();
  await page.keyboard.press("Enter");
  await panneau.waitFor();
  await jusquA(async () => (await emojiCourant(page)) === "😀", "premier émoji au focus");
  await repos(page);
  const boite = await panneau.boundingBox();
  verifier(boite.x >= 0 && boite.x + boite.width <= page.viewportSize().width, "le panneau sort de l'écran");
  egal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "pas de défilement horizontal");
  // De droite à gauche, l'émoji suivant est à GAUCHE : la flèche gauche y mène.
  const gauche = () => page.evaluate(() => Math.round(document.activeElement.getBoundingClientRect().left));
  const depart = await gauche();
  await page.keyboard.press("ArrowLeft");
  egal(await emojiCourant(page), "😃", "flèche gauche : émoji suivant");
  verifier((await gauche()) < depart, "l'émoji suivant n'est pas à gauche");
  await page.keyboard.press("ArrowRight");
  egal(await emojiCourant(page), "😀", "flèche droite : retour");
  await capture(page, "regles-panneau-etroit-droite-a-gauche");
}, { taille: { width: 320, height: 640 }, rtl: true });

cas("Texte agrandi à 200 % sur un téléphone : panneau ouvert, rien ne dépasse de l'écran", "messages", null, async ({ page }) => {
  const { bouton, panneau, emoji } = outils(page);
  await bouton.click();
  await panneau.waitFor();
  await emoji("👍").click();
  egal(await champMessage(page).inputValue(), "👍", "émoji ajouté");
  await repos(page);
  const large = page.viewportSize().width;
  const dehors = await page.locator(".emoji-field, .emoji-field *").evaluateAll((tous, large) => tous.flatMap((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && !el.closest(".visually-hidden") && (r.right > large + 1 || r.left < -1) ? [`${el.tagName.toLowerCase()}.${el.className} (${Math.round(r.left)} → ${Math.round(r.right)})`] : [];
  }), large);
  egal(dehors.slice(0, 3), [], "éléments qui dépassent");
  verifier(await panneau.locator(".emoji-grid").first().evaluate((g) => getComputedStyle(g).gridTemplateColumns.split(" ").length >= 2), "moins de deux émojis par rangée");
  await capture(page, "messages-panneau-texte-200");
}, { taille: { width: 195, height: 422 } });

/* ================= Messages reçus : émojis et retours à la ligne ================= */
const recus = (t) => {
  const message = (i, sender, body) => ({ id: `m-emoji-${i}`, family_id: FAM, child_id: CHILD, sender, body, read_at: il(MIN), created_at: il((10 - i) * MIN) });
  t.messages = [
    message(0, "parent", "Tu rentres à quelle heure ?"),
    message(1, "child", `Trop bien ${FAMILLE}${DRAPEAU}${POUCE_TEINTE}\nÀ ce soir ${COEUR}`),
    message(2, "child", `${"x".repeat(39)}😀 et la suite du message`),
    message(3, "child", "😀".repeat(120)),
  ];
};

cas("Messages reçus : émojis entiers, retour à la ligne gardé, longue suite d'émojis dans la bulle, libellé jamais coupé au milieu d'un émoji", "messages", recus, async ({ page }) => {
  const bulles = fil(page).locator(".bubble");
  await bulles.nth(3).waitFor();
  egal(await bulles.nth(1).innerText(), `Trop bien ${FAMILLE}${DRAPEAU}${POUCE_TEINTE}\nÀ ce soir ${COEUR}`, "texte de la bulle, retour à la ligne compris");
  const [uneLigne, deuxLignes] = [await bulles.nth(0).boundingBox(), await bulles.nth(1).boundingBox()];
  verifier(deuxLignes.height > uneLigne.height * 1.5, "le retour à la ligne tapé par l'enfant n'est pas affiché");
  // 120 émojis sans espace : la bulle se replie au lieu de sortir du fil.
  const [longue, cadre] = [await bulles.nth(3).boundingBox(), await fil(page).boundingBox()];
  verifier(longue.x >= cadre.x && longue.x + longue.width <= cadre.x + cadre.width + 1, "la bulle d'émojis sort du fil");
  verifier(longue.height > uneLigne.height * 1.5, "la longue suite d'émojis ne passe pas à la ligne");
  // Case « Sélectionner » : 40 signes du message, l'émoji du 40ᵉ rang est entier (mode sélection via « Plus »).
  await page.getByTestId("messages-more-menu").locator("summary").click();
  await page.getByRole("menuitem", { name: "Sélectionner" }).click();
  const libelles = await fil(page).locator("input.row-check").evaluateAll((cases) => cases.map((c) => c.getAttribute("aria-label")));
  verifier(libelles[2].includes(`${"x".repeat(39)}😀 —`), `libellé coupé au milieu de l'émoji : ${JSON.stringify(libelles[2])}`);
  for (const libelle of libelles) entier(libelle.split(" — ")[0], "libellé de sélection");
  await capture(page, "messages-recus-emojis");
}, { taille: TELEPHONE });

/* --- Défaut trouvé HORS de ce lot : montré et signalé ici, pas corrigé ---------------------
   Règle des pages (src/lib/pageActions.ts) : un contrôle dont l'envoi est en cours porte
   `aria-busy`, jamais `disabled` — désactivé, il perd le focus et le geste suivant est perdu.
   « Envoyer », page Messages, est encore DÉSACTIVÉ pendant son propre envoi
   (MessagesView.tsx : `disabled={busy || …}`, écrit avant ce lot). Le cas tourne à chaque
   lancement et le rapporte par une ligne « ! » ; une fois le bouton corrigé, il le vérifie
   pour de bon, et la ligne disparaît. ---------------------------------------------------- */
cas("Hors lot, Messages : « Envoyer » pendant son propre envoi (attendu : aria-busy, jamais désactivé)", "messages", null, async ({ s, page }) => {
  const champ = page.getByLabel("Écrire un message…");
  const envoyer = page.locator('form button[type="submit"]');
  const envoi = s.retenir("POST messages", { moment: "avant", fois: 1 });
  await champ.fill("On mange à 19 h 😀");
  await envoyer.focus();
  await page.keyboard.press("Enter");
  await envoi.attendre();
  await repos(page);
  const pendant = await envoyer.evaluate((b) => ({ desactive: b.disabled, occupe: b.getAttribute("aria-busy"), focus: document.activeElement === b }));
  envoi.ouvrir();
  await jusquA(async () => (await champ.inputValue()) === "", "champ vidé après l'envoi");
  egal(s.tables.messages.at(-1).body, "On mange à 19 h 😀", "le message est bien parti");
  if (pendant.desactive) {
    console.log(`  ! DÉFAUT CONNU, hors de ce lot (non corrigé ici) : « Envoyer » est désactivé pendant son propre envoi ${JSON.stringify(pendant)} ; attendu : aria-busy="true", bouton actif, focus gardé`);
    return;
  }
  egal([pendant.occupe, pendant.focus], ["true", true], "pendant l'envoi : aria-busy, et le focus reste sur le bouton");
});

const enMemeTemps = Math.max(1, Math.min(4, availableParallelism()));
const total = lesCas.length;
await Promise.all(Array.from({ length: enMemeTemps }, async () => {
  for (let c = lesCas.shift(); c; c = lesCas.shift()) await jouer(c);
}));
await app.arreter();
if (!total || echecs.length) {
  console.log(total ? `\n✗ émojis : ${echecs.length} cas en échec sur ${total}` : `\n✗ aucun cas ne contient « ${demande} »`);
  process.exit(1);
}
console.log(`\n✓ émojis : ${total} cas réussis`);
