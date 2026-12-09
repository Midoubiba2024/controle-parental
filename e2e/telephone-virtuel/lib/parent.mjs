// Le rôle du PARENT joué par l'API du Supabase local, avec les MÊMES appels que la
// console web (apps/parent-web) : inscription par e-mail, puis PostgREST sous son jeton.
// Aucune clé de service : le parent n'a que les droits que la base lui accorde (RLS).
import { readFileSync } from "node:fs";
import { retenir } from "./secrets.mjs";

// Version en vigueur des textes, telle que la console l'envoie (src/lib/legal.ts) : depuis le
// LOT 20, seule une attestation sur cette version permet d'appairer (app.has_parental_attestation).
const LEGAL_VERSION = readFileSync(new URL("../../../apps/parent-web/src/lib/legal.ts", import.meta.url), "utf8")
  .match(/LEGAL_VERSION = "(\d{4}-\d{2}-\d{2})"/)[1];

export class Parent {
  constructor(url, cle) { this.url = url; this.cle = cle; this.session = null; this.jetonLe = 0; }

  async #appel(chemin, { methode = "GET", corps, jeton, entetes = {} } = {}) {
    const reponse = await fetch(`${this.url}${chemin}`, {
      method: methode,
      headers: {
        apikey: this.cle,
        "Content-Type": "application/json",
        ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}),
        ...entetes,
      },
      body: corps === undefined ? undefined : JSON.stringify(corps),
    });
    const texte = await reponse.text();
    let donnees = null;
    try { donnees = texte ? JSON.parse(texte) : null; } catch { donnees = texte; }
    return { statut: reponse.status, donnees };
  }

  /** Inscription (ou connexion si le compte existe déjà) d'un parent fictif. */
  static async inscrire(url, cle, email, motDePasse) {
    const parent = new Parent(url, cle);
    parent.email = email;
    let r = await parent.#appel("/auth/v1/signup", { methode: "POST", corps: { email, password: motDePasse } });
    if (r.statut >= 400 || !r.donnees?.access_token) {
      r = await parent.#appel("/auth/v1/token?grant_type=password", { methode: "POST", corps: { email, password: motDePasse } });
    }
    if (!r.donnees?.access_token) throw new Error(`Inscription du parent ${email} impossible : ${JSON.stringify(r.donnees)}`);
    parent.#memoriser(r.donnees);
    return parent;
  }

  /** Connexion d'un parent déjà inscrit (par exemple depuis la console web). */
  static async connecter(url, cle, email, motDePasse) {
    const parent = new Parent(url, cle);
    parent.email = email;
    const r = await parent.#appel("/auth/v1/token?grant_type=password", { methode: "POST", corps: { email, password: motDePasse } });
    if (!r.donnees?.access_token) throw new Error(`Connexion du parent ${email} impossible : ${JSON.stringify(r.donnees)}`);
    parent.#memoriser(r.donnees);
    return parent;
  }

  #memoriser(session) { this.session = session; this.jetonLe = Date.now(); this.id = session.user?.id ?? this.id; }

  /** Jeton d'accès, renouvelé toutes les 20 minutes (il expire au bout d'une heure). */
  async jeton() {
    if (Date.now() - this.jetonLe > 20 * 60_000) await this.rafraichir();
    return this.session.access_token;
  }

  async rafraichir() {
    const r = await this.#appel("/auth/v1/token?grant_type=refresh_token", { methode: "POST", corps: { refresh_token: this.session.refresh_token } });
    if (!r.donnees?.access_token) throw new Error(`Renouvellement de session impossible : ${JSON.stringify(r.donnees)}`);
    this.#memoriser(r.donnees);
  }

  /** Appel PostgREST ; lève une erreur lisible si la base refuse (sauf `brut`). */
  async rest(chemin, { methode = "GET", corps, prefer, brut = false } = {}) {
    const r = await this.#appel(`/rest/v1/${chemin}`, {
      methode, corps, jeton: await this.jeton(),
      entetes: prefer ? { Prefer: prefer } : {},
    });
    if (!brut && r.statut >= 400) throw new Error(`Refus de la base (${methode} ${chemin}) : HTTP ${r.statut} ${JSON.stringify(r.donnees)}`);
    return brut ? r : r.donnees;
  }

  lire(table, filtre = "select=*") { return this.rest(`${table}?${filtre}`); }
  inserer(table, ligne) { return this.rest(table, { methode: "POST", corps: ligne, prefer: "return=representation" }); }
  enregistrer(table, ligne, conflit) {
    return this.rest(`${table}?on_conflict=${conflit}`, { methode: "POST", corps: ligne, prefer: "resolution=merge-duplicates,return=representation" });
  }
  modifier(table, filtre, changement) { return this.rest(`${table}?${filtre}`, { methode: "PATCH", corps: changement, prefer: "return=representation" }); }
  supprimer(table, filtre) { return this.rest(`${table}?${filtre}`, { methode: "DELETE", prefer: "return=representation" }); }
  rpc(nom, parametres) { return this.rest(`rpc/${nom}`, { methode: "POST", corps: parametres }); }

  // --- Famille, enfants, appairage (mêmes écritures que FamilyView.tsx) ---------

  async creerFamille(nom) {
    const famille = await this.rpc("create_family", { p_name: nom });
    await this.rafraichir();   // le jeton porte désormais la famille (hook de jeton)
    return famille;
  }

  /**
   * LOT 15 : création par la RPC child_create (comme l'assistant de la console), attestation
   * comprise — sans elle, pairing_start refuse tout code (attestation_required). La tranche
   * d'âge est calculée par le serveur depuis la date de naissance. `reglages` (p_setup) : par
   * défaut, ce que l'appli appliquait sans ligne de réglage avant le LOT 15 (position à la
   * demande, alertes de zones, filtrage).
   */
  async creerEnfant(familleId, prenom, dateNaissance, profil, reglages = { location: "on_demand", geofence_alerts: true, filtering: true }) {
    const enfant = await this.rpc("child_create", {
      p_family_id: familleId, p_display_name: prenom, p_birth_date: dateNaissance,
      p_attestation: { parental_authority: true, child_informed: true, version: LEGAL_VERSION },
      p_setup: reglages,
    });
    if (profil && enfant?.age_profile !== profil) {
      throw new Error(`Tranche d'âge calculée par le serveur pour ${prenom} : ${enfant?.age_profile} (attendu : ${profil}).`);
    }
    return enfant;
  }

  /** Code d'appairage à 10 caractères (RPC pairing_start, comme le bouton de la console). */
  async genererCode(familleId, enfantId, mode = "standard") {
    const code = await this.rpc("pairing_start", { p_family_id: familleId, p_child_id: enfantId, p_mode: mode });
    retenir(code?.code, code?.code_display);
    return code;
  }

  /** « Retirer l'appareil » (même écriture que la console). */
  retirerAppareil(appareilId) {
    return this.modifier("devices", `id=eq.${appareilId}&revoked_at=is.null`, { revoked_at: new Date().toISOString() });
  }

  // --- Règles, commandes, réglages ---------------------------------------------

  regleAppli(cible, action, limiteMinutes = null) {
    return this.enregistrer("app_rules", {
      family_id: cible.familleId, child_id: cible.enfantId, target_type: "package", target_value: cible.paquet,
      action, daily_limit_minutes: action === "limit" ? limiteMinutes : null,
    }, "child_id,target_type,target_value");
  }
  retirerRegleAppli(cible) { return this.supprimer("app_rules", `child_id=eq.${cible.enfantId}&target_type=eq.package&target_value=eq.${cible.paquet}`); }

  bonus(cible, minutes, paquet = null, jour = undefined) {
    return this.inserer("time_grants", { family_id: cible.familleId, child_id: cible.enfantId, bonus_minutes: minutes, scope_package: paquet, source: "manual", ...(jour ? { grant_date: jour } : {}) });
  }

  commande(cible, type, charge = {}, supplement = {}) {
    return this.inserer("commands", { family_id: cible.familleId, child_id: cible.enfantId, device_id: cible.appareilId, type, payload: charge, ...supplement });
  }

  message(cible, texte) {
    return this.inserer("messages", { family_id: cible.familleId, child_id: cible.enfantId, sender: "parent", body: texte });
  }

  politique(cible, changement) {
    return this.enregistrer("access_policies", { family_id: cible.familleId, child_id: cible.enfantId, ...changement }, "child_id");
  }

  localisation(cible, changement) {
    return this.enregistrer("location_settings", { family_id: cible.familleId, child_id: cible.enfantId, ...changement }, "child_id");
  }

  filtrage(cible, changement) {
    return this.enregistrer("filter_policy", { family_id: cible.familleId, child_id: cible.enfantId, ...changement }, "child_id");
  }
  regleSite(cible, domaine, action) {
    return this.enregistrer("filter_rules", { family_id: cible.familleId, child_id: cible.enfantId, domain: domaine, action }, "child_id,domain");
  }

  bienEtre(cible, changement) {
    return this.enregistrer("safety_settings", { family_id: cible.familleId, child_id: cible.enfantId, ...changement }, "child_id");
  }

  /** Planning (coucher, plage réservée…) avec une fenêtre, assigné à l'enfant. */
  async planning(cible, nom, genre, fenetre) {
    const [planning] = await this.inserer("schedules", { family_id: cible.familleId, name: nom, kind: genre });
    await this.inserer("schedule_windows", { schedule_id: planning.id, dow_mask: fenetre.jours ?? 127, start_minute: fenetre.debut, end_minute: fenetre.fin });
    await this.enregistrer("child_schedules", { family_id: cible.familleId, child_id: cible.enfantId, schedule_id: planning.id, enabled: true }, "child_id,schedule_id");
    return planning;
  }
  async retirerPlanning(planningId) { await this.supprimer("schedules", `id=eq.${planningId}`); }
}

/**
 * Un SECOND appareil joué par l'API (tablette fictive) : session anonyme puis RPC
 * pairing_complete, exactement le protocole de docs/14-APPAIRAGE.md. Sert à consommer
 * un code (« déjà utilisé ») et aux essais de cloisonnement.
 */
export async function appairerParApi(url, cle, code, modele = "Tablette fictive") {
  const entetes = { apikey: cle, "Content-Type": "application/json" };
  const inscription = await (await fetch(`${url}/auth/v1/signup`, { method: "POST", headers: entetes, body: "{}" })).json();
  if (!inscription.access_token) throw new Error(`Session anonyme refusée : ${JSON.stringify(inscription)}`);
  const reponse = await fetch(`${url}/rest/v1/rpc/pairing_complete`, {
    method: "POST",
    headers: { ...entetes, Authorization: `Bearer ${inscription.access_token}` },
    body: JSON.stringify({ p_code: code, p_device: { platform: "android", model: modele, os_version: "Android 14", label: modele } }),
  });
  const resultat = await reponse.json();
  // Session renouvelée : le jeton porte alors l'enfant et la famille (hook de jeton).
  const nouveau = await (await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST", headers: entetes, body: JSON.stringify({ refresh_token: inscription.refresh_token }),
  })).json();
  const jeton = nouveau.access_token ?? inscription.access_token;
  const lire = async (chemin) => {
    const r = await fetch(`${url}/rest/v1/${chemin}`, { headers: { ...entetes, Authorization: `Bearer ${jeton}` } });
    return { statut: r.status, donnees: await r.json().catch(() => null) };
  };
  return { resultat, jeton, lire };
}
