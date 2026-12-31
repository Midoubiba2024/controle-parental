// La VRAIE console parent (apps/parent-web, construite pour le Supabase local) pilotée
// par Playwright, sans aucun réseau simulé : ce que le parent voit et clique.
import http from "node:http";
import { createReadStream, existsSync, statSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join, normalize } from "node:path";
import { jusqua } from "./outils.mjs";
import { retenir } from "./secrets.mjs";

/**
 * Bouton « Retirer l’appareil … » d'un téléphone. Quand l'enfant a déjà eu un téléphone du même
 * nom, la console y ajoute la date d'appairage (LOT 24) ; un téléphone retiré n'a plus de bouton.
 */
export function boutonRetirer(nomAppareil) {
  const nom = nomAppareil.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^Retirer l’appareil ${nom}( · appairé le \\d{2}/\\d{2} à \\d{2}:\\d{2})?$`);
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon" };

function servir(dossier) {
  const serveur = http.createServer((requete, reponse) => {
    let chemin = normalize(decodeURIComponent(new URL(requete.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
    let fichier = join(dossier, chemin);
    if (!existsSync(fichier) || statSync(fichier).isDirectory()) fichier = join(dossier, "index.html");
    reponse.writeHead(200, { "Content-Type": TYPES[extname(fichier)] || "application/octet-stream" });
    createReadStream(fichier).pipe(reponse);
  });
  return new Promise((resoudre) => serveur.listen(0, "127.0.0.1", () => resoudre(serveur)));
}

export class ConsoleParent {
  /**
   * @param dist        dossier apps/parent-web/dist (construit avec l'URL et la clé du Supabase LOCAL)
   * @param modules     dossier apps/parent-web (pour y trouver playwright-core)
   * @param navigateur  chemin de Chromium/Chrome (PW_CHROMIUM)
   */
  static async ouvrir({ dist, modules, navigateur, dossier, journal = () => {} }) {
    const c = new ConsoleParent();
    c.journal = journal;
    c.dossier = join(dossier, "captures");
    c.captures = [];
    mkdirSync(c.dossier, { recursive: true });
    c.serveur = await servir(dist);
    c.adresse = `http://127.0.0.1:${c.serveur.address().port}/`;
    const { chromium } = createRequire(join(modules, "package.json"))("playwright-core");
    const candidats = [navigateur, "/opt/pw-browsers/chromium", "/usr/bin/google-chrome", "/usr/bin/chromium-browser"].filter(Boolean);
    let executable = candidats.find((p) => existsSync(p) && statSync(p).isFile());
    if (!executable && existsSync("/opt/pw-browsers")) {
      const { lancer } = await import("./outils.mjs");
      executable = (await lancer("sh", ["-c", "ls /opt/pw-browsers/chromium-*/chrome-linux/chrome 2>/dev/null | head -1"])).sortie.trim() || undefined;
    }
    c.navigateur = await chromium.launch({ executablePath: executable, args: ["--no-sandbox"] });
    c.contexte = await c.navigateur.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    c.page = await c.contexte.newPage();
    c.erreurs = [];
    c.page.on("pageerror", (e) => c.erreurs.push(String(e)));
    await c.page.goto(c.adresse);
    return c;
  }

  async capture(nom, legende, scenario) {
    const fichier = `console-${nom}.png`;
    // Le code d'appairage n'apparaît jamais sur une capture publiée (dépôt public).
    await this.page.screenshot({ path: join(this.dossier, fichier), fullPage: false, mask: [this.page.locator(".ticket .digits")] });
    this.captures.push({ fichier, legende, scenario });
    return fichier;
  }

  /** Le parent crée son compte dans la console (ou se connecte s'il existe déjà). */
  async creerCompte(email, motDePasse) {
    const p = this.page;
    await p.locator("#login-email").waitFor({ timeout: 30_000 });
    await p.getByRole("button", { name: "Créer un compte parent" }).click();
    await p.locator("#login-email").fill(email);
    await p.locator("#login-password").fill(motDePasse);
    await p.locator("#login-confirm").fill(motDePasse);   // LOT 15 : confirmation exigée à l'inscription
    await p.locator("form button[type=submit]").click();
    // Selon la configuration, l'inscription connecte directement ou renvoie au formulaire de
    // connexion. LOT 15 : à la première connexion, la console propose d'abord la double
    // authentification (« Plus tard »).
    const offre = p.getByRole("button", { name: "Plus tard", exact: true });
    const suite = await Promise.race([
      p.getByPlaceholder("Nom du foyer").waitFor({ timeout: 20_000 }).then(() => "famille"),
      offre.waitFor({ timeout: 20_000 }).then(() => "offre"),
      p.getByText("Compte créé").waitFor({ timeout: 20_000 }).then(() => "connexion"),
    ]).catch(() => "inconnu");
    if (suite === "connexion" || suite === "inconnu") {
      await p.locator("#login-email").fill(email);
      await p.locator("#login-password").fill(motDePasse);
      await p.locator("form button[type=submit]").click();
    }
    if (suite !== "famille") {
      await Promise.race([offre.waitFor({ timeout: 20_000 }), p.getByPlaceholder("Nom du foyer").waitFor({ timeout: 20_000 })]).catch(() => {});
      if (await offre.isVisible().catch(() => false)) await offre.click();
      await p.getByPlaceholder("Nom du foyer").waitFor({ timeout: 20_000 });
    }
  }

  async creerFamille(nom) {
    const p = this.page;
    await p.getByPlaceholder("Nom du foyer").fill(nom);
    await p.getByRole("button", { name: "Créer la famille" }).click();
    await this.allerFamille();
  }

  /** Ouvre la vue « Famille » (enfants, appareils, appairage, journal d'audit). */
  async allerFamille() {
    const p = this.page;
    // LOT 15 : l'ajout d'un enfant est un assistant fermé par défaut ; la vue se
    // reconnaît à son bouton « Ajouter un enfant » (ou à l'assistant ouvert).
    const repere = p.locator('[data-testid="add-child"], [data-testid="child-wizard"]').first();
    if (await repere.isVisible().catch(() => false)) return;
    await jusqua(async () => {
      if (await repere.isVisible().catch(() => false)) return true;
      const liens = p.locator("nav button, nav a, aside button, aside a").filter({ hasText: /Famille/ });
      if (await liens.count()) await liens.first().click().catch(() => {});
      return repere.isVisible().catch(() => false);
    }, { delai: 30_000, pas: 1_000, quoi: "la vue « Famille » de la console" });
  }

  async ajouterEnfant(prenom, dateNaissance) {
    const p = this.page;
    await this.allerFamille();
    // LOT 15 : assistant en 3 étapes, une seule écriture à la fin (RPC child_create).
    const assistant = p.locator('[data-testid="child-wizard"]');
    if (!(await assistant.isVisible().catch(() => false))) await p.locator('[data-testid="add-child"]').click();
    await p.locator("#child-name").fill(prenom);
    await p.locator("#child-birth").fill(dateNaissance);
    await assistant.getByRole("button", { name: "Continuer" }).click();
    await p.locator("#wiz-authority").check();   // engagement : autorité parentale
    await p.locator("#wiz-informed").check();    // engagement : enfant informé
    await assistant.getByRole("button", { name: "Continuer" }).click();
    // Étape 3 : rien d'intrusif n'est coché d'avance (LOT 15). Les parcours éprouvent
    // ce que l'appli appliquait avant sans réglage : position à la demande et zones.
    await p.locator("#wiz-location").check();
    await p.locator("#wiz-zones").check();
    await assistant.getByRole("button", { name: "Créer le profil" }).click();
    await p.locator(".child-card").filter({ hasText: prenom }).first().waitFor({ timeout: 20_000 });
  }

  /** Clique « Générer un code d'appairage » sur la carte de l'enfant et lit le code AFFICHÉ. */
  async genererCode(prenom) {
    const carte = this.page.locator(".child-card").filter({ hasText: prenom }).first();
    await carte.getByRole("button", { name: /Générer un code/ }).click();
    const chiffres = carte.locator(".ticket .digits");
    await chiffres.waitFor({ timeout: 20_000 });
    const groupes = await carte.locator(".ticket .digits .grp").allTextContents();
    retenir(groupes.join(""), groupes.join("-"));
    return { affiche: groupes.join("-"), code: groupes.join("") };
  }

  /** Recharge la console et rend le texte de la carte de l'enfant (appareils reliés). */
  async carteEnfant(prenom) {
    await this.page.reload();
    await this.allerFamille();
    await this.page.locator(".child-card").first().waitFor({ timeout: 20_000 });
    const carte = this.page.locator(".child-card").filter({ hasText: prenom }).first();
    await carte.waitFor({ timeout: 20_000 });
    return (await carte.innerText()).replace(/\s+/g, " ");
  }

  async texteVueFamille() {
    await this.page.reload();
    await this.allerFamille();
    // Le formulaire s'affiche avant que les enfants et appareils soient chargés.
    await this.page.locator(".child-card").first().waitFor({ timeout: 20_000 });
    return (await this.page.locator("main").innerText().catch(() => this.page.locator("body").innerText())).replace(/\s+/g, " ");
  }

  /** « Retirer » l'appareil depuis la carte de l'enfant, avec la confirmation. */
  async retirerAppareil(prenom, nomAppareil) {
    await this.page.reload();
    await this.allerFamille();
    const carte = this.page.locator(".child-card").filter({ hasText: prenom }).first();
    await carte.getByRole("button", { name: boutonRetirer(nomAppareil) }).first().click();
    await carte.getByRole("button", { name: "Retirer l’appareil", exact: true }).click();
    await this.page.waitForTimeout(1_500);
  }

  async fermer() {
    await this.navigateur?.close().catch(() => {});
    await new Promise((r) => this.serveur?.close(() => r()) ?? r());
  }
}
