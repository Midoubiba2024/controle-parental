// LOT 15 — Logique PURE du compte parent et de la famille (aucune dépendance :
// ni React, ni Supabase, ni i18n) : testée par `npm run test:logic`.
import type { AgeProfile } from "./types";

/* ----------------------------- Mots de passe ---------------------------- */

/** Longueur minimale d'un NOUVEAU mot de passe (création, changement, oubli). */
export const PASSWORD_MIN = 10;

export type PasswordIssue = "tooShort" | "mismatch" | "sameAsEmail";

/** Premier problème d'un nouveau mot de passe, ou null s'il est acceptable. */
export function passwordIssue(password: string, confirm?: string, email?: string | null): PasswordIssue | null {
  if (password.length < PASSWORD_MIN) return "tooShort";
  if (email && password.trim().toLowerCase() === email.trim().toLowerCase()) return "sameAsEmail";
  if (confirm !== undefined && confirm !== password) return "mismatch";
  return null;
}

/* ------------------------ Codes (TOTP, Crockford) ----------------------- */

/** Code à 6 chiffres d'une application de codes : chiffres seuls, 6 au plus. */
export function normalizeTotp(input: string): string {
  return input.replace(/\D+/g, "").slice(0, 6);
}
export function isTotp(code: string): boolean {
  return /^\d{6}$/.test(code);
}

const SPACES_DASHES = /[\s  ​-‍ ⁠﻿‐-―−﹘﹣－-]+/g;

/**
 * Code de 10 caractères base32 Crockford (invitation, code de secours) : même
 * normalisation que le serveur (app.pairing_code_normalize) — espaces et tirets
 * retirés, majuscules, O→0, I/L→1. Le serveur reste l'arbitre.
 */
export function normalizeCode(input: string): string {
  return input.replace(SPACES_DASHES, "").toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1");
}
export function isCode(code: string): boolean {
  return /^[0-9A-HJKMNP-TV-Z]{10}$/.test(code);
}
/** « 7KQ2M-X9D4F » (un code d'une autre longueur est rendu tel quel). */
export function formatCode(code: string): string {
  const raw = normalizeCode(code);
  return raw.length === 10 ? `${raw.slice(0, 5)}-${raw.slice(5)}` : raw;
}

/* ------------------------- Lien d'une invitation ------------------------- */

export interface InviteLink { code: string; email: string }
/** Adresse à envoyer à l'adulte invité : le code et l'adresse e-mail sont dans le fragment. */
export function inviteUrl(base: string, invite: InviteLink): string {
  return `${base}#${new URLSearchParams({ invitation: normalizeCode(invite.code), adresse: invite.email })}`;
}
/** Lit ce lien ; null si ce n'en est pas un, ou si le code n'en est pas un. */
export function parseInviteLink(hash: string): InviteLink | null {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const code = normalizeCode(p.get("invitation") ?? "");
  if (!isCode(code)) return null;
  const email = (p.get("adresse") ?? "").trim();
  return { code, email: /^[^\s@]+@[^\s@]+$/.test(email) && email.length <= 254 ? email : "" };
}

/* ----------------------- Retour depuis un e-mail ------------------------ */

export type AuthCallback =
  | { kind: "none" }
  | { kind: "recovery" }
  | { kind: "error"; code: string }
  // Changement d'adresse e-mail (« changement sécurisé » : un lien à CHAQUE adresse).
  | { kind: "email_change_partial" }   // premier lien ouvert, l'autre reste à ouvrir
  | { kind: "email_change" };          // dernier lien ouvert : l'adresse a changé

/**
 * Lit ce que Supabase Auth a placé dans l'adresse au retour d'un lien reçu par
 * e-mail (fragment `#…`, ou `?…` selon le flux) : lien de réinitialisation
 * (`type=recovery`) ou erreur (`error_code=otp_expired` : lien expiré ou déjà
 * utilisé). Ne lit jamais les jetons eux-mêmes.
 */
export function parseAuthCallback(hash: string, search = ""): AuthCallback {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  for (const [k, v] of new URLSearchParams(search.replace(/^\?/, ""))) if (!params.has(k)) params.set(k, v);
  const error = params.get("error_code") || params.get("error");
  if (error) return { kind: "error", code: error };
  if (params.get("type") === "recovery") return { kind: "recovery" };
  if (params.get("type") === "email_change") return { kind: "email_change" };
  // Supabase Auth n'envoie un « message » qu'à mi-parcours d'un changement d'adresse
  // (« Confirmation link accepted. Please proceed to confirm link sent to the other email »).
  if (params.get("message")) return { kind: "email_change_partial" };
  return { kind: "none" };
}

/**
 * Adresse de retour des e-mails : la page de la console elle-même, sans fragment
 * ni paramètres. Fonctionne à la racine d'un domaine comme sous un sous-chemin
 * (GitHub Pages : https://…github.io/controle-parental/) — aucune route serveur.
 */
export function appBaseUrl(loc: { origin: string; pathname: string }): string {
  return `${loc.origin}${loc.pathname}`;
}

/* --------------------------------- Âge ---------------------------------- */

function parseDay(s: string | null | undefined): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s ?? "");
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}

/** Âge révolu (années) à la date `today` (date locale) ; null si date absente, invalide ou future. */
export function ageYears(birth: string | null | undefined, today: Date = new Date()): number | null {
  const b = parseDay(birth);
  if (!b) return null;
  let years = today.getFullYear() - b.y;
  const month = today.getMonth() + 1;
  if (month < b.m || (month === b.m && today.getDate() < b.d)) years--;
  return years >= 0 ? years : null;
}

/**
 * Tranche d'âge telle que le SERVEUR la calcule (app.age_profile_for, 0047).
 * Sert uniquement à l'aperçu dans l'assistant : la valeur enregistrée est
 * toujours celle du serveur.
 */
export function ageProfileFor(birth: string | null | undefined, today: Date = new Date()): AgeProfile {
  const age = ageYears(birth, today);
  if (age == null || age < 11) return "young_child";
  return age < 15 ? "preteen" : "teen";
}

export type BirthIssue = "missing" | "invalid" | "future" | "adult";

/** Contrôle d'une date de naissance saisie (mêmes règles que le serveur). */
export function birthIssue(birth: string, today: Date = new Date()): BirthIssue | null {
  if (!birth) return "missing";
  const b = parseDay(birth);
  if (!b) return "invalid";
  const age = ageYears(birth, today);
  if (age == null) return "future";
  if (age >= 18) return "adult";
  return null;
}

/**
 * Date des 18 ans (AAAA-MM-JJ), ou null. Même règle que le serveur
 * (app.majority_date) : né un 29 février → le 1er mars d'une année non bissextile.
 */
export function majorityDate(birth: string | null | undefined): string | null {
  const b = parseDay(birth);
  if (!b) return null;
  const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const [m, d] = b.m === 2 && b.d === 29 && !leap(b.y + 18) ? [3, 1] : [b.m, b.d];
  return `${b.y + 18}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/* ----------------------- Assistant de création -------------------------- */

export interface WizardSetup {
  /** Limite quotidienne de temps d'écran, en minutes ; null = pas de limite. */
  screen_time_minutes: number | null;
  filtering: boolean;
  location: "off" | "on_demand";
  geofence_alerts: boolean;
}

/**
 * Point de départ de l'assistant : RIEN d'intrusif n'est coché d'avance
 * (position et zones éteintes, quel que soit l'âge). Seul le filtrage web, qui
 * protège sans rien remonter de plus que les sites bloqués, est proposé coché.
 */
export function defaultSetup(): WizardSetup {
  return { screen_time_minutes: null, filtering: true, location: "off", geofence_alerts: false };
}

/** Durée d'écran quotidienne SUGGÉRÉE selon la tranche d'âge (jamais appliquée d'office). */
export function suggestedScreenMinutes(profile: AgeProfile): number {
  return profile === "young_child" ? 60 : profile === "preteen" ? 120 : 180;
}

/** Charge utile `p_setup` de public.child_create. */
export function setupPayload(setup: WizardSetup): Record<string, unknown> {
  const out: Record<string, unknown> = {
    filtering: setup.filtering,
    location: setup.location,
    geofence_alerts: setup.geofence_alerts,
  };
  if (setup.screen_time_minutes != null) out.screen_time_minutes = Math.round(setup.screen_time_minutes);
  return out;
}

/* ---------------------- Suppression du compte --------------------------- */

export interface DeletionFamily {
  family_id: string;
  name: string;
  role: string;
  children: number;
  sole_owner: boolean;
  sole_adult: boolean;
  other_adults: { user_id: string; role: string; display_name: string | null; email: string | null }[];
}
export type DeletionChoice = { action: "delete" } | { action: "transfer"; new_owner: string };
export type DeletionDecision = { family_id: string } & DeletionChoice;

/** Sort d'une famille si le compte est supprimé (sans décision à prendre). */
export function deletionOutcome(f: DeletionFamily): "family_deleted" | "decision_needed" | "leave" {
  if (f.role === "owner" && f.sole_adult) return "family_deleted";
  if (f.role === "owner" && f.sole_owner) return "decision_needed";
  return "leave";
}

/**
 * Décisions à envoyer à public.delete_my_account, ou null s'il en manque une.
 * Seul adulte : la suppression de la famille est la seule issue (ajoutée d'office,
 * après confirmation explicite à l'écran). Dernier propriétaire avec d'autres
 * adultes : le choix de l'utilisateur est exigé.
 */
export function buildDeletionDecisions(
  families: DeletionFamily[], choices: Record<string, DeletionChoice | undefined>,
): DeletionDecision[] | null {
  const out: DeletionDecision[] = [];
  for (const f of families) {
    const outcome = deletionOutcome(f);
    if (outcome === "family_deleted") out.push({ family_id: f.family_id, action: "delete" });
    else if (outcome === "decision_needed") {
      const c = choices[f.family_id];
      if (!c) return null;
      if (c.action === "transfer") {
        if (!f.other_adults.some((a) => a.user_id === c.new_owner)) return null;
        out.push({ family_id: f.family_id, action: "transfer", new_owner: c.new_owner });
      } else out.push({ family_id: f.family_id, action: "delete" });
    }
  }
  return out;
}

/* ------------------------------ Journal --------------------------------- */

/** Clé de catalogue d'une action du journal : « rgpd.delete_child » → « rgpd_delete_child ». */
export function auditActionKey(action: string | null | undefined): string {
  return (action ?? "").replace(/\./g, "_");
}

/** Vue de la console → consultation sensible à signaler (public.audit_view), ou null. */
export function sensitiveViewFor(view: string): "location_map" | "web_history" | "wellbeing_alerts" | "call_log" | null {
  switch (view) {
    case "location": case "security": return "location_map";
    case "filter": return "web_history";
    case "wellbeing": return "wellbeing_alerts";
    case "calls": return "call_log";
    default: return null;
  }
}
