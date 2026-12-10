// LOT 22 — Inscriptions sur invitation. Le serveur refuse toute création de compte
// par e-mail sans invitation vivante (hook « Before User Created », migration 0075),
// sauf pendant une FENÊTRE D'OUVERTURE que le propriétaire ouvre à la main
// (app.security_settings.signup_open_until, SETUP.md). Les parents FICTIFS du banc
// n'ont pas d'invitation : le banc ouvre donc la fenêtre, de façon EXPLICITE et
// VISIBLE dans le journal, le temps de les créer, puis la referme aussitôt.
// Accès superutilisateur à la base LOCALE uniquement : refusé pour toute autre adresse.

/** La base est-elle bien celle de la pile Supabase LOCALE (jamais un projet hébergé) ? */
export function baseLocale(url) {
  try {
    const hote = new URL(url).hostname;
    return ["127.0.0.1", "localhost", "::1", "[::1]"].includes(hote);
  } catch { return false; }
}

function exigerLocale(base) {
  if (!baseLocale(base.url)) {
    throw new Error("Fenêtre d'inscription : refusé, la base n'est pas la pile Supabase LOCALE du banc.");
  }
}

/** État de la fenêtre : { ouverte, jusqua }. */
export async function etatFenetre(base) {
  const [l] = await base.lignes("select signup_open_until as jusqua, coalesce(signup_open_until > now(), false) as ouverte from app.security_settings where id = 1");
  return l ?? { ouverte: false, jusqua: null };
}

export async function ouvrirFenetre(base, journal, motif, minutes = 10) {
  exigerLocale(base);
  await base.executer(`update app.security_settings set signup_open_until = now() + interval '${Number(minutes)} minutes', updated_at = now() where id = 1`);
  const { jusqua } = await etatFenetre(base);
  journal(`   🔓 FENÊTRE D'INSCRIPTION OUVERTE (base locale, superutilisateur) jusqu'à ${jusqua} — ${motif}`);
}

/** Referme la fenêtre et rend l'heure (horloge du serveur) de la fermeture. */
export async function fermerFenetre(base, journal, motif) {
  exigerLocale(base);
  await base.executer("update app.security_settings set signup_open_until = null, updated_at = now() where id = 1");
  const [{ maintenant }] = await base.lignes("select now() as maintenant");
  journal(`   🔒 FENÊTRE D'INSCRIPTION REFERMÉE à ${maintenant} — ${motif}`);
  return maintenant;
}

/**
 * Exécute `action` fenêtre ouverte, et la referme TOUJOURS ensuite (même en cas
 * d'échec). Mémorise dans `etat.fenetreFermeeA` l'heure de la dernière fermeture.
 */
export async function avecFenetreInscription({ base, journal, etat }, motif, action) {
  await ouvrirFenetre(base, journal, motif);
  try {
    return await action();
  } finally {
    const a = await fermerFenetre(base, journal, motif).catch((e) => { journal(`!! fenêtre d'inscription non refermée : ${e.message}`); return null; });
    if (etat && a) etat.fenetreFermeeA = a;
  }
}

/** Inscription par e-mail brute (même appel que la console) : { statut, donnees }. */
export async function inscriptionEmail(url, cle, email, motDePasse) {
  const r = await fetch(`${url}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: cle, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: motDePasse }),
  });
  const texte = await r.text();
  let donnees = null;
  try { donnees = texte ? JSON.parse(texte) : null; } catch { donnees = texte; }
  return { statut: r.status, donnees };
}

/** Inscription ANONYME brute (premier geste de l'appareil de l'enfant, docs/14 §2). */
export async function inscriptionAnonyme(url, cle) {
  const r = await fetch(`${url}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: cle, "Content-Type": "application/json" },
    body: "{}",
  });
  return { statut: r.status, donnees: await r.json().catch(() => null) };
}
