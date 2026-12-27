import type { DatabaseLevel } from "./databaseUsage";
import type { ParentPhone, RelayChannel, RelayOverview } from "./sosRelay";
import type { TelegramOverview } from "./telegram";

/* =============================================================================
   LOT 32 — lignes d'état de la page Réglages (module PUR : aucun import à
   l'exécution, essais : scripts/test-logic-reglages.mjs).

   Une partie fermée ne montre que ces lignes, et une carte de numéro fermée que son
   état et ses alertes : ils doivent dire VRAI.
     - « actif » se gagne : chaque condition est vérifiée, et un champ que le
       serveur n'a pas envoyé donne « état non lu », jamais « actif » ni « inactif » ;
     - une ALERTE se voit toujours : elle passe avant l'état, et ne dépend pas de
       ce que l'on n'a pas pu lire à côté.
   Le module ne rend que des codes : les phrases sont dans le catalogue
   (views.settings.etat.<code>).
   ============================================================================= */

/** actif = ça marche ; neutre = rien à signaler ; attention = à surveiller ; alerte = à regarder ; inconnu = pas lu. */
export type Ton = "actif" | "neutre" | "attention" | "alerte" | "inconnu";

export type CodeEtat =
  | "push_active" | "push_inactive" | "push_ios" | "push_lockdown" | "push_unsupported" | "push_server"
  | "push_unread" | "push_denied" | "push_renew" | "push_failing"
  | "relay_unread" | "relay_none" | "relay_terms" | "phones_unverified"
  | "sms_free" | "sms_mixed" | "sms_active" | "sms_inactive" | "sms_unread" | "sms_failed" | "sms_no_route"
  | "free_refused"
  | "wa_callmebot" | "wa_mixed" | "wa_active" | "wa_inactive" | "wa_unread" | "wa_failed" | "wa_no_route"
  | "cmb_refused"
  | "tg_linked" | "tg_not_linked" | "tg_checking" | "tg_unavailable" | "tg_unread" | "tg_terms"
  | "tg_token_refused" | "tg_blocked"
  | "mfa_on" | "mfa_off" | "mfa_unread" | "mfa_no_codes" | "email_pending"
  | "db_attention" | "db_alert" | "db_full";

/** Une ligne : `count` numéros, dont `part` par la route gratuite ; `noms` = numéros concernés. */
export interface Ligne { code: CodeEtat; ton: Ton; count: number; part: number; noms: string[] }

const ligne = (code: CodeEtat, ton: Ton, plus: Partial<Omit<Ligne, "code" | "ton">> = {}): Ligne =>
  ({ code, ton, count: 0, part: 0, noms: [], ...plus });

const alerteNoms = (code: CodeEtat, noms: string[]): Ligne[] =>
  (noms.length > 0 ? [ligne(code, "alerte", { count: noms.length, noms })] : []);

/* --- Notifications de cet appareil ----------------------------------------- */

export interface EtatAppareil {
  /** Ce que le navigateur sait faire (lib/pushSupport.ts). */
  support: "ok" | "ios-needs-install" | "lockdown_suspected" | "unsupported";
  /** Le serveur sait-il envoyer des notifications ? null = lecture en cours ou en échec. */
  serveur: boolean | null;
  /** La liste des appareils abonnés a été lue. */
  lu: boolean;
  /** Cet appareil est dans la liste, abonnement en cours. */
  ici: boolean;
  /** Son dernier envoi a échoué. */
  enEchec: boolean;
  /** Son abonnement a pris fin : à réactiver. */
  expire: boolean;
  /** Le parent a refusé les notifications dans ce navigateur. */
  refusees: boolean;
}

const SANS_PUSH = {
  "ios-needs-install": "push_ios", lockdown_suspected: "push_lockdown", unsupported: "push_unsupported",
} as const;

export function etatNotifications(a: EtatAppareil): Ligne[] {
  if (a.support !== "ok") return [ligne(SANS_PUSH[a.support], "neutre")];
  const alertes: Ligne[] = [];
  if (a.ici) {
    if (a.enEchec) alertes.push(ligne("push_failing", "alerte"));
  } else if (a.refusees) {
    alertes.push(ligne("push_denied", "alerte"));
  } else if (a.expire) {
    alertes.push(ligne("push_renew", "alerte"));
  }
  if (a.serveur === false) return [...alertes, ligne("push_server", "neutre")];
  if (a.serveur === null || !a.lu) return alertes.length > 0 ? alertes : [ligne("push_unread", "inconnu")];
  if (a.ici) return [...alertes, ligne("push_active", "actif")];
  return alertes.length > 0 ? alertes : [ligne("push_inactive", "neutre")];
}

/* --- SMS et WhatsApp -------------------------------------------------------- */

/**
 * Un message partirait-il vers ce numéro par ce canal ? Même règle que
 * `phoneChannelReady` (lib/sosRelay.ts), sauf qu'un champ absent donne null.
 */
function route(o: RelayOverview, p: ParentPhone, ch: RelayChannel): boolean | null {
  const duNumero = ch === "sms" ? p.sms_ready : p.whatsapp_ready;
  if (typeof duNumero === "boolean") return duNumero;
  const duServeur = ch === "sms" ? o.sms_ready : o.whatsapp_ready;
  return typeof duServeur === "boolean" ? duServeur : null;
}

const coche = (p: ParentPhone, ch: RelayChannel): boolean | undefined => (ch === "sms" ? p.sms_enabled : p.whatsapp_enabled);

/** La clé personnelle (Free ou CallMeBot) de ce numéro a été refusée. */
const cleRefusee = (p: ParentPhone, ch: RelayChannel): boolean => !!(ch === "sms" ? p.free : p.callmebot)?.auth_failed_at;

/** Clé refusée et toujours employée : rien ne part. Le service payant, s'il est prêt, la remplace (0085). */
const cleBloquante = (p: ParentPhone, ch: RelayChannel): boolean =>
  cleRefusee(p, ch) && (ch === "sms" ? p.sms_route : p.whatsapp_route) !== "twilio";

/** Le DERNIER envoi a échoué (un envoi réussi depuis efface l'échec). */
export function dernierEnvoiEnEchec(p: ParentPhone, ch: RelayChannel): boolean {
  const s = p.channels?.[ch];
  return !!s?.last_failed_at && (!s.last_sent_at || s.last_failed_at > s.last_sent_at);
}

/**
 * Un SOS partirait-il vers ce numéro par ce canal ? true / false, ou null si l'on n'en
 * sait rien (champ absent). Un « non » certain l'emporte sur un champ inconnu.
 */
function partirait(o: RelayOverview, p: ParentPhone, ch: RelayChannel): boolean | null {
  const case_ = coche(p, ch);
  const pret = route(o, p, ch);
  if (case_ === false || p.verified === false || pret === false || o.terms_ok === false || cleBloquante(p, ch)) return false;
  return case_ === true && p.verified === true && pret === true && p.channels?.[ch] ? true : null;
}

/** Compté dans « actif sur N numéros », et dit sur la carte : un SOS partirait, et le dernier envoi n'a pas échoué. */
export const canalActif = (o: RelayOverview, p: ParentPhone, ch: RelayChannel): boolean | null =>
  (dernierEnvoiEnEchec(p, ch) ? false : partirait(o, p, ch));

const nom = (p: ParentPhone): string => p.label?.trim() || p.phone;

/** Codes propres à chaque canal : gratuit / en partie gratuit / autre route, inactif, non lu, alertes. */
const CODES = {
  sms: {
    gratuit: "sms_free", mixte: "sms_mixed", autre: "sms_active", inactif: "sms_inactive", nonLu: "sms_unread",
    refus: "free_refused", echec: "sms_failed", sansRoute: "sms_no_route",
  },
  whatsapp: {
    gratuit: "wa_callmebot", mixte: "wa_mixed", autre: "wa_active", inactif: "wa_inactive", nonLu: "wa_unread",
    refus: "cmb_refused", echec: "wa_failed", sansRoute: "wa_no_route",
  },
} as const satisfies Record<RelayChannel, Record<string, CodeEtat>>;

/** « Free » (ou CallMeBot) d'après la ROUTE rendue par le serveur, jamais d'après « clé enregistrée ». */
const parRouteGratuite = (p: ParentPhone, ch: RelayChannel): boolean =>
  (ch === "sms" ? p.sms_route === "free" : p.whatsapp_route === "callmebot");

/** Ce qui demande une action du parent sur ce numéro, pour ce canal. */
function alertesCanal(o: RelayOverview, p: ParentPhone, ch: RelayChannel) {
  const c = CODES[ch];
  return [
    ...(cleRefusee(p, ch) ? [c.refus] : []),
    // Clé bloquante : l'échec de l'envoi en est la conséquence, une seule alerte suffit.
    ...(coche(p, ch) && dernierEnvoiEnEchec(p, ch) && !cleBloquante(p, ch) ? [c.echec] : []),
    ...(coche(p, ch) && route(o, p, ch) === false ? [c.sansRoute] : []),
  ];
}

/** Toutes les alertes d'UN numéro : l'en-tête de sa carte les dit, et la carte s'ouvre d'elle-même. */
export const alertesNumero = (o: RelayOverview, p: ParentPhone) => [
  ...(p.verified === false ? ["phones_unverified" as const] : []),
  ...alertesCanal(o, p, "sms"), ...alertesCanal(o, p, "whatsapp"),
];

function etatCanal(o: RelayOverview, ch: RelayChannel, alerteCommune: boolean): Ligne[] {
  const c = CODES[ch];
  const parNumero = o.phones.map((p) => ({ p, actif: canalActif(o, p, ch) }));
  const alertes = [c.refus, c.echec, c.sansRoute].flatMap((code) =>
    alerteNoms(code, o.phones.filter((p) => (alertesCanal(o, p, ch) as CodeEtat[]).includes(code)).map(nom)));
  const actifs = parNumero.filter((x) => x.actif === true).map((x) => x.p);
  if (actifs.length > 0) {
    const part = actifs.filter((p) => parRouteGratuite(p, ch)).length;
    const code = part === 0 ? c.autre : part === actifs.length ? c.gratuit : c.mixte;
    return [...alertes, ligne(code, "actif", { count: actifs.length, part })];
  }
  if (alertes.length > 0 || alerteCommune) return alertes;
  return [parNumero.some((x) => x.actif === null) ? ligne(c.nonLu, "inconnu") : ligne(c.inactif, "neutre")];
}

/** WhatsApp ne se montre que s'il peut servir ici (prestataire, CallMeBot) ou s'il est coché. */
function whatsappConcerne(o: RelayOverview): boolean {
  return !!o.whatsapp_ready || !!o.callmebot_available || o.phones.some((p) => p.whatsapp_enabled);
}

export function etatRelais(o: RelayOverview | null): Ligne[] {
  if (!o || !Array.isArray(o.phones)) return [ligne("relay_unread", "inconnu")];
  const textes = o.terms_ok === false ? [ligne("relay_terms", "alerte")] : [];
  if (o.phones.length === 0) return [...textes, ligne("relay_none", "neutre")];
  const aVerifier = alerteNoms("phones_unverified", o.phones.filter((p) => p.verified === false).map(nom));
  // Textes à accepter ou aucun numéro vérifié : l'alerte dit déjà pourquoi rien n'est actif.
  const commune = textes.length > 0 || o.phones.every((p) => p.verified === false);
  return [
    ...textes, ...aVerifier,
    ...etatCanal(o, "sms", commune),
    ...(whatsappConcerne(o) ? etatCanal(o, "whatsapp", commune) : []),
  ];
}

/** État d'UN numéro, pour sa carte : ce qu'il reçoit vraiment. */
export type EtatNumero = "unverified" | "both" | "sms" | "whatsapp" | "unread" | "failed" | "none";
export function etatNumero(o: RelayOverview, p: ParentPhone): { code: EtatNumero; ton: Ton } {
  if (p.verified === false) return { code: "unverified", ton: "alerte" };
  const sms = canalActif(o, p, "sms");
  const whatsapp = canalActif(o, p, "whatsapp");
  if (sms && whatsapp) return { code: "both", ton: "actif" };
  if (sms) return { code: "sms", ton: "actif" };
  if (whatsapp) return { code: "whatsapp", ton: "actif" };
  if (sms === null || whatsapp === null) return { code: "unread", ton: "inconnu" };
  // Seul le dernier envoi a échoué : rien ne dit que le suivant ratera aussi.
  if (partirait(o, p, "sms") !== false || partirait(o, p, "whatsapp") !== false) return { code: "failed", ton: "alerte" };
  // Rien de coché : un choix du parent. Quelque chose de coché qui ne part pas : à regarder.
  return { code: "none", ton: p.sms_enabled || p.whatsapp_enabled ? "alerte" : "neutre" };
}

/* --- Telegram ---------------------------------------------------------------- */

export function etatTelegram(o: TelegramOverview | null): Ligne[] {
  if (!o || o.error || typeof o.available !== "boolean" || typeof o.terms_ok !== "boolean"
      || o.bot === undefined || o.link === undefined) return [ligne("tg_unread", "inconnu")];
  const alertes: Ligne[] = [];
  if (!o.terms_ok) alertes.push(ligne("tg_terms", "alerte"));
  if (o.bot?.auth_failed_at) alertes.push(ligne("tg_token_refused", "alerte"));
  if (o.link?.blocked_at) alertes.push(ligne("tg_blocked", "alerte"));
  if (alertes.length > 0) return alertes;
  if (!o.available) return [ligne("tg_unavailable", "neutre")];
  // Bot pas encore nommé, ou jeton remplacé que Telegram n'a pas encore accepté.
  if (o.bot && (!o.bot.username || o.bot.checking)) return [ligne("tg_checking", "neutre")];
  return [o.bot && o.link ? ligne("tg_linked", "actif") : ligne("tg_not_linked", "neutre")];
}

/* --- Mon compte et sécurité --------------------------------------------------- */

export interface EtatCompte {
  /** Double authentification activée ? null = pas (encore) lu. */
  mfa: boolean | null;
  /** Codes de secours restants ; null = pas (encore) lu. */
  codes: number | null;
  /** Une nouvelle adresse e-mail attend d'être confirmée. */
  adresseEnAttente: boolean;
}

export function etatCompte(c: EtatCompte): Ligne[] {
  return [
    ...(c.mfa && c.codes === 0 ? [ligne("mfa_no_codes", "alerte")] : []),
    ...(c.adresseEnAttente ? [ligne("email_pending", "alerte")] : []),
    c.mfa === null ? ligne("mfa_unread", "inconnu") : ligne(c.mfa ? "mfa_on" : "mfa_off", c.mfa ? "actif" : "neutre"),
  ];
}

/* --- À propos : place sur le serveur (lib/databaseUsage.ts) -------------------- */

/**
 * Rien tant qu'il reste de la place (ou que la jauge n'a pas été lue) ; une ligne dès
 * 70 % de la limite, une alerte dès 85 % (« limite dépassée » dès 100 %).
 * `count` = pourcentage utilisé.
 */
export function etatBase(niveau: DatabaseLevel | null, pourcent: number): Ligne[] {
  if (niveau === "alert") return [ligne(pourcent >= 100 ? "db_full" : "db_alert", "alerte", { count: pourcent })];
  if (niveau === "attention") return [ligne("db_attention", "attention", { count: pourcent })];
  return [];
}
