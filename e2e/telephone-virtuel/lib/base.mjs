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
  async collecte(deviceId, depuis = null) {
    const tables = {
      usage_daily: "created_at", app_inventory: "first_seen_at", device_status: "created_at", comm_events: "created_at",
      location_fixes: "created_at", geofence_events: "created_at", domain_events: "created_at", safety_signals: "created_at",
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
