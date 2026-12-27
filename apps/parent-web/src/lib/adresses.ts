// Recherche d'une adresse française pendant la frappe (demande du parent du 27/12/2026).
//
// Service public de géocodage de l'IGN (Géoplateforme, Base Adresse Nationale) : gratuit, sans
// compte ni clé. Il ne reçoit QUE le texte tapé dans ce champ : ni l'enfant, ni la famille, ni
// sa position. Rien n'est gardé ici.
const URL_RECHERCHE = "https://data.geopf.fr/geocodage/search";
/** Le service refuse moins de 3 caractères ; il en faut un peu plus pour une vraie proposition. */
export const ADRESSE_MIN = 4;
export const ADRESSES_MAX = 5;

export interface Adresse { label: string; lat: number; lng: number }

/** Réponse GeoJSON → adresses lisibles (tout ce qui n'a pas un nom et une position est ignoré). */
export function lireAdresses(corps: unknown): Adresse[] {
  const features = (corps as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return [];
  const vues = new Set<string>();
  return features.flatMap((f): Adresse[] => {
    const label: unknown = f?.properties?.label;
    const [lng, lat]: unknown[] = Array.isArray(f?.geometry?.coordinates) ? f.geometry.coordinates : [];
    if (typeof label !== "string" || !label || typeof lat !== "number" || typeof lng !== "number") return [];
    if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180) || vues.has(label)) return [];
    vues.add(label);
    return [{ label, lat, lng }];
  }).slice(0, ADRESSES_MAX);
}

/** Adresses proposées pour ce texte ; null si le service ne répond pas. */
export async function chercherAdresses(texte: string, signal: AbortSignal): Promise<Adresse[] | null> {
  const q = texte.trim().slice(0, 200);
  if (q.length < ADRESSE_MIN) return [];
  try {
    const r = await fetch(`${URL_RECHERCHE}?${new URLSearchParams({ q, limit: String(ADRESSES_MAX), autocomplete: "1" })}`,
      { signal, credentials: "omit", referrerPolicy: "no-referrer" });
    return r.ok ? lireAdresses(await r.json()) : null;
  } catch {
    return null;
  }
}
