// LOT 15 — Famille : adultes, invitations, notes d'âge, accords, demandes de
// l'enfant, journal. Toutes les écritures passent par des RPC (0046–0051).
import { supabase } from "./supabase";
import { LEGAL_VERSION } from "./legal";
import { errorMessage, t } from "../i18n";
import { sensitiveViewFor } from "./accountLogic";
import type {
  AuditEntry, ChildNotice, Consent, DataRequest, FamilyInvitation, FamilyMember,
} from "./types";

type Result<T> = { data?: T; error?: string };

export async function listMembers(familyId: string): Promise<Result<FamilyMember[]>> {
  const { data, error } = await supabase.rpc("family_members", { p_family_id: familyId });
  return error ? { error: errorMessage(error) } : { data: (data ?? []) as FamilyMember[] };
}

/** Invitations en attente (lisibles par le propriétaire seulement ; sinon liste vide). */
export async function listInvitations(familyId: string): Promise<FamilyInvitation[]> {
  const { data, error } = await supabase.from("family_invitations")
    .select("id,family_id,email,role,expires_at,consumed_at,revoked_at,created_at")
    .eq("family_id", familyId).is("consumed_at", null).is("revoked_at", null)
    .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false });
  return error ? [] : (data as FamilyInvitation[]);
}

export interface InviteResult { invitation_id: string; code: string; code_display: string; expires_at: string; role: string; email: string }

export async function createInvitation(familyId: string, email: string, role: string): Promise<Result<InviteResult>> {
  const { data, error } = await supabase.rpc("family_invite_create", { p_family_id: familyId, p_email: email, p_role: role });
  return error ? { error: errorMessage(error) } : { data: data as InviteResult };
}

export async function revokeInvitation(id: string): Promise<string | null> {
  const { error } = await supabase.rpc("family_invite_revoke", { p_invitation_id: id });
  return error ? errorMessage(error) : null;
}

/** Message correspondant à une erreur RENVOYÉE par family_invite_accept. */
export function inviteErrorMessage(code: string | undefined, retryAfterSeconds?: number): string {
  switch (code) {
    case "invalid_code_format": case "code_not_found": return t("errors.inviteCodeInvalid");
    case "code_expired": return t("errors.inviteCodeExpired");
    case "code_already_used": return t("errors.inviteCodeUsed");
    case "too_many_attempts":
      return t("auth.recovery.retryIn", { count: Math.max(1, Math.ceil((retryAfterSeconds ?? 900) / 60)) });
    default: return errorMessage({ code });
  }
}

export async function acceptInvitation(code: string): Promise<Result<{ family_id: string; family_name: string; role: string }>> {
  const { data, error } = await supabase.rpc("family_invite_accept", { p_code: code });
  if (error) return { error: errorMessage(error) };
  const r = (data ?? {}) as { error?: string; retry_after_seconds?: number; family_id?: string; family_name?: string; role?: string };
  if (r.error || !r.family_id) return { error: inviteErrorMessage(r.error, r.retry_after_seconds) };
  return { data: { family_id: r.family_id, family_name: r.family_name ?? "", role: r.role ?? "parent" } };
}

export async function setMemberRole(familyId: string, userId: string, role: string): Promise<string | null> {
  const { error } = await supabase.rpc("family_member_set_role", { p_family_id: familyId, p_user_id: userId, p_role: role });
  return error ? errorMessage(error) : null;
}

export async function removeMember(familyId: string, userId: string): Promise<string | null> {
  const { error } = await supabase.rpc("family_member_remove", { p_family_id: familyId, p_user_id: userId });
  return error ? errorMessage(error) : null;
}

export async function setMyName(familyId: string, name: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("family_member_set_name", { p_family_id: familyId, p_name: name });
  if (error) return errorMessage(error);
  const code = (data as { error?: string } | null)?.error;
  return code ? errorMessage({ message: code }) : null;
}

/* --- Journal -------------------------------------------------------------- */

/** Curseur de pagination du journal : la dernière entrée reçue (date + identifiant). */
export interface AuditCursor { at: string; id: string }

export async function loadAudit(familyId: string, opts: { childId?: string | null; before?: AuditCursor | null; limit?: number } = {}): Promise<Result<AuditEntry[]>> {
  const { data, error } = await supabase.rpc("family_audit_log", {
    p_family_id: familyId, p_limit: opts.limit ?? 50, p_child_id: opts.childId ?? null,
    p_before: opts.before?.at ?? null, p_before_id: opts.before?.id ?? null,
  });
  return error ? { error: errorMessage(error) } : { data: (data ?? []) as AuditEntry[] };
}

/**
 * Signale l'ouverture d'une page sensible (carte, historique des sites, alertes
 * de sécurité ado, journal des appels). Le serveur limite à une entrée par
 * 30 minutes ; on évite en plus les appels répétés dans la même session.
 * Sans effet et sans erreur visible si l'appel échoue (la page s'affiche quand même).
 */
const reported = new Map<string, number>();
/** À la déconnexion : un autre compte ouvert ensuite dans l'onglet repart de zéro. */
export function resetSensitiveViews(): void { reported.clear(); }
export function reportSensitiveView(view: string, childId: string | null | undefined, userId: string | null | undefined): void {
  const what = sensitiveViewFor(view);
  if (!what || !childId || !userId) return;
  // Clé PAR ADULTE : le serveur compte une entrée par adulte, enfant et page.
  const k = `${userId}:${childId}:${what}`;
  const last = reported.get(k) ?? 0;
  if (Date.now() - last < 25 * 60_000) return;
  reported.set(k, Date.now());
  void supabase.rpc("audit_view", { p_child_id: childId, p_what: what }).then(({ error }) => {
    if (error) reported.delete(k);
  });
}

/* --- Notes d'âge, accords, demandes ---------------------------------------- */

export async function listNotices(familyId: string): Promise<ChildNotice[]> {
  const { data, error } = await supabase.from("child_notices").select("*")
    .eq("family_id", familyId).is("dismissed_at", null).order("created_at", { ascending: false });
  return error ? [] : (data as ChildNotice[]);
}

export async function dismissNotice(id: string): Promise<string | null> {
  const { error } = await supabase.rpc("child_notice_dismiss", { p_notice_id: id });
  return error ? errorMessage(error) : null;
}

export async function listConsents(childId: string): Promise<Result<Consent[]>> {
  const { data, error } = await supabase.from("consents").select("*")
    .eq("child_id", childId).order("created_at", { ascending: false });
  return error ? { error: errorMessage(error) } : { data: data as Consent[] };
}

/**
 * Enfants de la famille dont l'attestation du parent est enregistrée SUR LES TEXTES EN
 * VIGUEUR (LEGAL_VERSION = app.legal_version()) : une attestation d'une version
 * antérieure ne compte plus, l'encadré d'attestation réapparaît (même règle que
 * app.has_parental_attestation côté serveur).
 */
export async function attestedChildIds(familyId: string): Promise<Set<string> | null> {
  const { data, error } = await supabase.from("consents").select("child_id,purpose,granted")
    .eq("family_id", familyId).eq("basis", "parental_authority").eq("granted", true)
    .eq("version", LEGAL_VERSION)
    .in("purpose", ["parental_authority", "child_informed"]);
  if (error) return null;
  const seen = new Map<string, Set<string>>();
  for (const r of data as { child_id: string; purpose: string }[]) {
    if (!seen.has(r.child_id)) seen.set(r.child_id, new Set());
    seen.get(r.child_id)!.add(r.purpose);
  }
  return new Set([...seen].filter(([, p]) => p.size === 2).map(([id]) => id));
}

export async function attestChild(childId: string, attestation: Record<string, unknown>): Promise<string | null> {
  const { error } = await supabase.rpc("child_attest", { p_child_id: childId, p_attestation: attestation });
  return error ? errorMessage(error) : null;
}

export async function createChild(
  familyId: string, name: string, birth: string, attestation: Record<string, unknown>, setup: Record<string, unknown>,
): Promise<string | null> {
  const { error } = await supabase.rpc("child_create", {
    p_family_id: familyId, p_display_name: name, p_birth_date: birth, p_attestation: attestation, p_setup: setup,
  });
  return error ? errorMessage(error) : null;
}

export async function updateChildProfile(childId: string, name: string, birth: string | null): Promise<string | null> {
  const { error } = await supabase.from("children").update({ display_name: name, birth_date: birth }).eq("id", childId);
  return error ? errorMessage(error) : null;
}

export async function listDataRequests(childId: string): Promise<Result<DataRequest[]>> {
  const { data, error } = await supabase.from("data_requests").select("*")
    .eq("child_id", childId).order("created_at", { ascending: false });
  return error ? { error: errorMessage(error) } : { data: data as DataRequest[] };
}

export async function handleDataRequest(id: string, status: "done" | "declined", note?: string): Promise<string | null> {
  const { error } = await supabase.rpc("data_request_handle", { p_request_id: id, p_status: status, p_note: note ?? null });
  return error ? errorMessage(error) : null;
}
