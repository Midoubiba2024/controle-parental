// Recherche d'une adresse française pendant la frappe (demande du parent du 27/12/2026).
//
// Service public de géocodage de l'IGN (Géoplateforme, Base Adresse Nationale) : gratuit, sans
// compte ni clé. Il reçoit le texte tapé dans ce champ et, comme tout service appelé depuis une page
// web, l'adresse internet du parent et l'adresse du site (en-tête Origin, imposé par le navigateur) :
// ni l'enfant, ni la famille, ni sa position. Rien n'est gardé ici : ni cache, ni brouillon du champ.
const URL_RECHERCHE = "https://data.geopf.fr/geocodage/search";
const URL_INVERSE = "https://data.geopf.fr/geocodage/reverse";
/** Le service refuse moins de 3 caractères ; il en faut un peu plus pour une vraie proposition. */
export const ADRESSE_MIN = 4;
export const ADRESSES_MAX = 5;
/** Au-delà, la recherche est dite en panne : le parent n'attend pas devant un champ muet. */
const DELAI_MS = 8_000;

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

/**
 * Adresses proposées pour ce texte ; null si le service ne répond pas (panne, ou rien après
 * quelques secondes). Un texte qu'il refuse (HTTP 400) n'est pas une panne : aucune adresse.
 */
export async function chercherAdresses(texte: string, signal: AbortSignal, delaiMs = DELAI_MS): Promise<Adresse[] | null> {
  // Le service refuse un texte qui commence par de la ponctuation : elle n'aide pas à chercher.
  const q = texte.trim().replace(/^[^\p{L}\p{N}]+/u, "").slice(0, 200);
  if (q.length < ADRESSE_MIN) return [];
  // Un seul signal pour « le parent a continué à taper » et « trop long » (AbortSignal.any manque
  // aux navigateurs de 2023).
  const fin = new AbortController();
  const arreter = () => fin.abort();
  signal.addEventListener("abort", arreter);
  const minuteur = setTimeout(arreter, delaiMs);
  try {
    const r = await fetch(`${URL_RECHERCHE}?${new URLSearchParams({ q, limit: String(ADRESSES_MAX), autocomplete: "1" })}`,
      { signal: fin.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
    if (r.status === 400) return [];
    return r.ok ? lireAdresses(await r.json()) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(minuteur);
    signal.removeEventListener("abort", arreter);
  }
}

/**
 * Lot B4 — Géocodage inverse À LA DEMANDE explicite du parent (« Afficher l'adresse exacte »).
 * Appelle le service public de l'IGN (Géoplateforme, Base Adresse Nationale) avec les seules
 * coordonnées choisies (sans compte, sans cookie, sans Referer, sans cache).
 * Renvoie l'adresse lisible, "" si aucune adresse n'est connue à cet endroit, ou null en cas de panne.
 */
export async function adressePourPosition(
  lat: number, lng: number, signal?: AbortSignal, delaiMs = DELAI_MS,
): Promise<string | null> {
  if (!(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return "";
  const fin = new AbortController();
  const arreter = () => fin.abort();
  signal?.addEventListener("abort", arreter);
  const minuteur = setTimeout(arreter, delaiMs);
  try {
    const params = new URLSearchParams({
      lon: lng.toFixed(6),
      lat: lat.toFixed(6),
      limit: "1",
    });
    const r = await fetch(`${URL_INVERSE}?${params}`, {
      signal: fin.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
    });
    if (r.status === 400 || r.status === 404) return "";
    if (!r.ok) return null;
    const found = lireAdresses(await r.json());
    return found[0]?.label ?? "";
  } catch {
    return null;
  } finally {
    clearTimeout(minuteur);
    signal?.removeEventListener("abort", arreter);
  }
}
