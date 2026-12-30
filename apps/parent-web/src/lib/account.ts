// LOT 15 — Compte parent : double authentification (TOTP, Supabase Auth),
// codes de secours (RPC 0045), mot de passe, e-mail, suppression (RPC 0046).
import { supabase } from "./supabase";
import { purgeAllAttachmentsBeforeDelete } from "./attachments";
import { errorMessage, t } from "../i18n";
import { isTotp } from "./accountLogic";
import { appBaseUrl, type DeletionDecision, type DeletionFamily } from "./accountLogic";

export interface MfaState {
  /** Niveau de la session courante. */
  level: "aal1" | "aal2";
  /** Un facteur vérifié existe et la session n'a pas encore présenté de code. */
  needsChallenge: boolean;
  /** Double authentification active sur le compte. */
  enabled: boolean;
  /** Facteur TOTP vérifié (le premier), s'il y en a un. */
  factorId: string | null;
  /** Mode du service (app.security_settings) : la double authentification est obligatoire. */
  required: boolean;
}

/** État de la double authentification ; null si la lecture a échoué (réseau). */
export async function loadMfaState(): Promise<MfaState | null> {
  // Toute exception (jeton illisible, réseau) donne null : la console propose alors
  // de réessayer ou de se déconnecter, au lieu de rester bloquée sur « Chargement… ».
  const [aal, factors, status] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
    // Mode du service : une erreur (migration 0045 absente) vaut « proposée ».
    recoveryStatus(),
  ]).catch(() => [null, null, null] as const);
  if (!aal || !factors || aal.error || factors.error) return null;
  const verified = factors.data.totp[0] ?? null;
  const level = aal.data.currentLevel === "aal2" ? "aal2" : "aal1";
  return {
    level, enabled: !!verified, factorId: verified?.id ?? null,
    needsChallenge: !!verified && level !== "aal2", required: status?.mfa_mode === "required",
  };
}

/** Vérifie un code à 6 chiffres pour la session courante (passage en aal2). */
export async function verifyTotp(factorId: string, code: string): Promise<string | null> {
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  return error ? errorMessage(error) : null;
}

/** `uri` : lien otpauth:// (ouvre directement l'application de codes sur le téléphone). */
export interface Enrollment { factorId: string; qr: string; secret: string; uri: string }

/** Démarre l'inscription d'un facteur TOTP (les essais inachevés sont retirés d'abord). */
// Inscriptions sérialisées : en développement, StrictMode lance l'effet deux fois
// d'affilée ; deux inscriptions simultanées se marcheraient dessus.
let enrollQueue: Promise<unknown> = Promise.resolve();
export function startEnrollment(): Promise<{ data?: Enrollment; error?: string }> {
  const run = enrollQueue.then(doStartEnrollment, doStartEnrollment);
  enrollQueue = run;
  return run;
}
async function doStartEnrollment(): Promise<{ data?: Enrollment; error?: string }> {
  const list = await supabase.auth.mfa.listFactors();
  if (list.error) return { error: errorMessage(list.error) };
  for (const f of list.data.all) {
    if (f.factor_type === "totp" && f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  // issuer : nom affiché par l'application de codes (« Supervision »).
  // friendlyName : unique par compte côté Supabase Auth (suffixe aléatoire court).
  const suffix = Math.random().toString(36).slice(2, 6);
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp", issuer: t("dashboard.brand"), friendlyName: `${t("dashboard.brandSub")} ${suffix}`,
  });
  if (error || !data) return { error: errorMessage(error) };
  return { data: { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret, uri: data.totp.uri } };
}

export async function cancelEnrollment(factorId: string): Promise<void> {
  await supabase.auth.mfa.unenroll({ factorId });
}

/**
 * Trace au journal de chaque famille l'activation ou la désactivation de la
 * double authentification (RPC account_mfa_changed : le serveur lit l'état réel
 * et n'écrit que s'il a changé). Sans effet visible si l'appel échoue.
 */
export async function recordMfaChange(): Promise<void> {
  await supabase.rpc("account_mfa_changed").then(() => undefined, () => undefined);
}

/** Désactive la double authentification (exige une session aal2, côté Supabase Auth). */
export async function disableMfa(factorId: string): Promise<string | null> {
  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) return errorMessage(error);
  // Le jeton courant porte encore aal2 : on le renouvelle pour refléter l'état réel.
  await supabase.auth.refreshSession();
  await recordMfaChange();
  return null;
}

export interface RecoveryStatus { mfa_mode?: "opt_in" | "required"; mfa_enabled: boolean; codes_remaining: number; generated_at: string | null }

export async function recoveryStatus(): Promise<RecoveryStatus | null> {
  const { data, error } = await supabase.rpc("mfa_recovery_status");
  return error ? null : (data as RecoveryStatus);
}

/** Crée 8 codes de secours (remplace les précédents). Affichés une seule fois. */
export async function generateRecoveryCodes(): Promise<{ codes?: string[]; error?: string }> {
  const { data, error } = await supabase.rpc("mfa_recovery_generate");
  if (error) return { error: errorMessage(error) };
  return { codes: ((data as { codes?: string[] })?.codes ?? []) };
}

/**
 * Utilise un code de secours : la double authentification est retirée du compte.
 * Les erreurs métier sont RENVOYÉES par la RPC ({ error, retry_after_seconds }).
 */
export async function consumeRecoveryCode(code: string): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("mfa_recovery_consume", { p_code: code });
  if (error) return { ok: false, error: errorMessage(error) };
  const r = (data ?? {}) as { recovered?: boolean; error?: string; retry_after_seconds?: number };
  if (r.recovered) { await supabase.auth.refreshSession(); return { ok: true }; }
  if (r.error === "too_many_attempts") {
    return { ok: false, error: t("auth.recovery.retryIn", { count: Math.max(1, Math.ceil((r.retry_after_seconds ?? 900) / 60)) }) };
  }
  if (r.error === "code_not_found" || r.error === "invalid_code_format") return { ok: false, error: t("errors.recoveryCodeInvalid") };
  return { ok: false, error: errorMessage({ code: r.error }) };
}

/** Adresse de retour des liens reçus par e-mail (page de la console, chemin relatif compris). */
export function emailRedirectUrl(): string {
  return appBaseUrl(window.location);
}

export async function requestPasswordReset(email: string): Promise<string | null> {
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: emailRedirectUrl() });
  return error ? errorMessage(error) : null;
}

export async function updatePassword(password: string): Promise<string | null> {
  const { error } = await supabase.auth.updateUser({ password });
  return error ? errorMessage(error) : null;
}

/**
 * Changement de mot de passe depuis les Réglages. Avec `secure_password_change`
 * (config.toml, SETUP), Supabase refuse quand la connexion date de plus de
 * 24 h (`reauthentication_needed`) : on demande alors un code par e-mail
 * (`auth.reauthenticate()`), puis on renvoie le mot de passe AVEC ce code
 * (`nonce`). Vérifier un code TOTP ne suffit pas (il ne rajeunit pas la connexion).
 */
export async function changePassword(password: string, nonce?: string): Promise<{ error: string | null; needsCode?: boolean; codeInvalid?: boolean }> {
  const { error } = await supabase.auth.updateUser(nonce ? { password, nonce } : { password });
  if (!error) return { error: null };
  // Code faux ou expiré : le prochain envoi en redemandera un (pas de blocage).
  if ((error as { code?: string }).code === "reauthentication_not_valid") return { error: errorMessage(error), codeInvalid: true };
  if ((error as { code?: string }).code === "reauthentication_needed" && !nonce) {
    const sent = await supabase.auth.reauthenticate();
    if (sent.error) return { error: errorMessage(sent.error) };
    return { error: null, needsCode: true };
  }
  return { error: errorMessage(error) };
}

export async function updateEmail(email: string): Promise<string | null> {
  const { error } = await supabase.auth.updateUser({ email }, { emailRedirectTo: emailRedirectUrl() });
  return error ? errorMessage(error) : null;
}

// Adresse qui envoie les e-mails de l'application (réglée dans Supabase, pas ici) : un aide-mémoire du
// parent, gardé dans SON compte (user_metadata). Son mot de passe va dans le coffre (ci-dessous), jamais ici.
const SENDER_KEY = "app_sender_email";
export function senderEmail(metadata: Record<string, unknown> | undefined): string {
  const v = metadata?.[SENDER_KEY];
  return typeof v === "string" ? v : "";
}
export async function saveSenderEmail(email: string): Promise<string | null> {
  const { error } = await supabase.auth.updateUser({ data: { [SENDER_KEY]: email || null } });
  return error ? errorMessage(error) : null;
}
/** Boîte Gmail de cette adresse, dans un nouvel onglet ; null pour un autre fournisseur. */
export function gmailUrl(email: string): string | null {
  return /^[^\s@]+@gmail\.com$/i.test(email) ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}` : null;
}

/* Coffre (0107) : mot de passe de cette boîte, chiffré sur le serveur, relu par ce seul compte et
   seulement juste après une nouvelle preuve d'identité (le serveur la vérifie). */
type VaultReply = { stored_at?: string | null; secret?: string; error?: string };
async function vault(fn: string, args?: Record<string, unknown>): Promise<VaultReply> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { error: errorMessage(error) };
  const r = data as VaultReply | null;
  if (!r) return { error: t("errors.generic") };
  return r.error ? { error: t(r.error === "reauth_required" ? "views.settings.account.vault.reauth" : "errors.generic") } : r;
}
export const vaultStatus = () => vault("account_secret_status");
export const vaultSave = (secret: string) => vault("account_secret_set", { p_secret: secret });
export const vaultReveal = () => vault("account_secret_reveal");

/**
 * Confirme l'identité juste avant une action irréversible (suppression du compte :
 * le serveur exige une authentification de moins de 10 minutes). Avec la double
 * authentification : un nouveau code à 6 chiffres sur la session courante (elle
 * reste en aal2, la console ne change pas d'écran). Sinon : le mot de passe.
 */
export async function reauthenticate(opts: { email: string; password?: string; factorId?: string | null; code?: string }): Promise<string | null> {
  if (opts.factorId) {
    if (!opts.code || !isTotp(opts.code)) return t("errors.mfaCodeInvalid");
    return verifyTotp(opts.factorId, opts.code);
  }
  const { error } = await supabase.auth.signInWithPassword({ email: opts.email, password: opts.password ?? "" });
  return error ? errorMessage(error) : null;
}

export async function deletionPreview(): Promise<{ families?: DeletionFamily[]; error?: string }> {
  const { data, error } = await supabase.rpc("account_deletion_preview");
  if (error) return { error: errorMessage(error) };
  return { families: ((data as { families?: DeletionFamily[] })?.families ?? []) };
}

export async function deleteAccount(decisions: DeletionDecision[]): Promise<string | null> {
  // Point B.2 : pour chaque famille supprimée avec le compte, effacer d'abord ses
  // pièces jointes dans Storage tant que le propriétaire en a encore le droit.
  for (const d of decisions) {
    if (d.action === "delete") {
      const purged = await purgeAllAttachmentsBeforeDelete(d.family_id, null);
      if (purged.remaining > 0 || purged.error) {
        return t("views.privacy.attachmentsPurgeFailed");
      }
    }
  }
  const { error } = await supabase.rpc("delete_my_account", { p_decisions: decisions });
  if (error) return errorMessage(error);
  // Le compte n'existe plus : on efface seulement la session locale.
  await supabase.auth.signOut({ scope: "local" });
  return null;
}

/* --- Proposition d'activation à la première connexion -------------------- */
// Mémorisée DANS LE COMPTE (user_metadata) : proposée une fois par compte, pas
// une fois par navigateur. Un rappel discret reste affiché ensuite.
const OFFER_KEY = "mfa_offer_seen_at";

export function mfaOfferSeen(metadata: Record<string, unknown> | undefined): boolean {
  return typeof metadata?.[OFFER_KEY] === "string";
}

export async function markMfaOfferSeen(): Promise<void> {
  await supabase.auth.updateUser({ data: { [OFFER_KEY]: new Date().toISOString() } });
}
