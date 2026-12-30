// Lecture DIRECTE de la base du Supabase local (superutilisateur) : c'est le « juge »
// des essais. On y cherche les lignes attendues… et surtout les lignes ABSENTES.
import { lancer } from "./outils.mjs";

export class Base {
  constructor(url) { this.url = url; }

  /** Exécute une requête et rend ses lignes sous forme d'objets. */
  async lignes(requete) {
    const enveloppe = `select coalesce(json_agg(_ligne), '[]'::json) from (${requete}) _ligne`;
    const { sortie } = await lancer("psql", [this.url, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-c", enveloppe], { delai: 30_000 });
    return JSON.parse(sortie.trim() || "[]");
  }

  /** Exécute une instruction sans résultat (réservé à la préparation d'un essai : expirer un code, etc.). */
  async executer(instruction) {
    await lancer("psql", [this.url, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-c", instruction], { delai: 30_000 });
  }

  async compter(table, condition = "true") {
    const [{ n }] = await this.lignes(`select count(*)::int as n from ${table} where ${condition}`);
    return n;
  }

  /** Nombre de lignes de chaque table de collecte pour un appareil (pour prouver « rien de collecté »). */
  /**
   * `etats` : compter aussi les tables d'ÉTAT (filtre actif ou coupé, analyse active ou
   * non). Signaler une coupure au parent est voulu ; ce n'est pas de la collecte.
   */
  async collecte(deviceId, depuis = null, { etats = false } = {}) {
    // Une remontée peut METTRE À JOUR une ligne existante (upsert) : elle compte aussi.
    const tables = {
      usage_daily: "greatest(created_at, updated_at)", app_inventory: "greatest(first_seen_at, updated_at)",
      device_status: "created_at", comm_events: "created_at", location_fixes: "created_at", geofence_events: "created_at",
      domain_events: "created_at", filter_state_events: "received_at", safety_signals: "created_at",
      ...(etats ? { safety_status: "updated_at", filter_status: "updated_at" } : {}),
    };
    const resultat = {};
    for (const [table, colonne] of Object.entries(tables)) {
      const borne = depuis ? ` and ${colonne} > '${depuis}'` : "";
      resultat[table] = await this.compter(`public.${table}`, `device_id = '${deviceId}'${borne}`);
    }
    return resultat;
  }

  async maintenant() {
    const [{ t }] = await this.lignes("select now() as t");
    return t;
  }
}
