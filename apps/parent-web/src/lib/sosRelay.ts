/* =============================================================================
   LOT 20 — SOS enrichi : relais vers le téléphone du parent (SMS, WhatsApp),
   numéros vérifiés, numéro de l'enfant, messages de l'enfant sur son SOS.
   Tout passe par les RPC du serveur (0070–0072) : la console n'affiche que ce
   que le serveur sait faire (canal « pas encore configuré » sans secrets).
   ============================================================================= */
import { supabase } from "./supabase";
import { errorMessage, t } from "../i18n";

export type RelayChannel = "sms" | "whatsapp";
export const RELAY_CHANNELS: readonly RelayChannel[] = ["sms", "whatsapp"];

export interface ChannelState { last_sent_at: string | null; last_failed_at: string | null; last_error: string | null }

/** LOT 26 — opérateur déclaré du numéro (0085, public.phone_carrier). */
export type Carrier = "free" | "orange" | "sfr" | "bouygues" | "other";
export const CARRIERS: readonly Carrier[] = ["free", "orange", "sfr", "bouygues", "other"];
export const isCarrier = (v: unknown): v is Carrier => typeof v === "string" && (CARRIERS as readonly string[]).includes(v);

/**
 * État des identifiants Free d'un numéro : des DATES seulement. La clé est saisie en
 * écriture seule : ni le serveur ni la console ne la relisent jamais.
 */
export interface FreeCredentialsState { stored_at: string; last_ok_at: string | null; auth_failed_at: string | null }

export interface ParentPhone {
  id: string; phone: string; label: string; verified: boolean;
  sms_enabled: boolean; whatsapp_enabled: boolean; show_to_child: boolean; code_pending: boolean;
  channels: Record<RelayChannel, ChannelState>;
  /** LOT 26 (absents d'un serveur plus ancien). */
  carrier?: Carrier;
  free?: FreeCredentialsState | null;
  /** Le SMS partirait par la route gratuite Free. */
  free_ready?: boolean;
  /** Un SMS partirait vers ce numéro (Free ou service payant). */
  sms_ready?: boolean;
  sms_route?: "free" | "twilio" | null;
  /** LOT 26 — WhatsApp gratuit par CallMeBot (service NON officiel) : dates seulement. */
  callmebot?: FreeCredentialsState | null;
  whatsapp_ready?: boolean;
  whatsapp_route?: "callmebot" | "twilio" | null;
}
export interface RelayOverview {
  sms_ready: boolean; whatsapp_ready: boolean; function_configured: boolean; probed_at: string | null;
  /** Textes en vigueur acceptés pour tous ses enfants (sinon aucun SMS / WhatsApp). */
  terms_ok?: boolean;
  episode_cap: number; daily_cap: number; sms_cost_cents: number; whatsapp_cost_cents: number;
  month_sms: number; month_whatsapp: number; phones: ParentPhone[];
  /** LOT 26 : route Free empruntable (fonction à jour), SMS gratuits partis ce mois-ci. */
  free_available?: boolean;
  month_sms_free?: number;
  /** LOT 26 : route CallMeBot empruntable ; textes EN VIGUEUR attestés (exigés pour l'activer). */
  callmebot_available?: boolean;
  callmebot_terms_ok?: boolean;
  month_whatsapp_free?: number;
}
export type RpcResult<T> = { data: T; error: null } | { data: null; error: string };

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<RpcResult<T>> {
  const { data, error } = await supabase.rpc(name, args ?? {});
  if (error) return { data: null, error: errorMessage(error) };
  // Réponse vide (serveur plus ancien, réseau coupé en route) : une erreur, jamais un plantage.
  if (data === null || data === undefined) return { data: null, error: t("errors.generic") };
  return { data: data as T, error: null };
}

export function relayReady(o: RelayOverview | null, ch: RelayChannel): boolean {
  return !!o && (ch === "sms" ? o.sms_ready : o.whatsapp_ready);
}

/** Un message partirait-il vers CE numéro sur ce canal ? (SMS : Free ou service payant.) */
export function phoneChannelReady(o: RelayOverview | null, p: ParentPhone, ch: RelayChannel): boolean {
  if (ch === "sms" && typeof p.sms_ready === "boolean") return p.sms_ready;
  if (ch === "whatsapp" && typeof p.whatsapp_ready === "boolean") return p.whatsapp_ready;
  return relayReady(o, ch);
}

/**
 * Numéro saisi → format international (E.164). Un numéro français à 10 chiffres
 * (06…, 07…, 01…) devient +33… ; « 00 » devient « + ». Null si invalide.
 */
export function normalizePhone(raw: string, defaultCountry = "33"): string | null {
  let s = raw.replace(/[\s.()\-  ]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  if (/^0[1-9][0-9]{8}$/.test(s) && defaultCountry === "33") s = "+33" + s.slice(1);
  return /^\+[1-9][0-9]{7,14}$/.test(s) ? s : null;
}

/**
 * Affichage lisible d'un numéro E.164 (« +33 6 39 98 00 01 » pour la France).
 * Groupes séparés par des espaces INSÉCABLES : un numéro ne se coupe jamais en fin de
 * ligne, quelle que soit la largeur de l'écran (LOT 26).
 */
export function formatPhone(e164: string): string {
  const fr = /^\+33([1-9])(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(e164);
  return fr ? ["+33", fr[1], fr[2], fr[3], fr[4], fr[5]].join("\u00a0") : e164;
}

export const loadRelayOverview = () => rpc<RelayOverview & { error?: string }>("sos_relay_overview");

export type AddPhoneResult = {
  id?: string; code_sent?: boolean; channel?: RelayChannel; error?: string;
  /** LOT 26 : numéro Free — le code part après l'enregistrement des identifiants. */
  code_deferred?: boolean; route?: "free" | "twilio" | null;
};
export const addPhone = (phone: string, label: string, carrier: Carrier) =>
  rpc<AddPhoneResult>("parent_phone_add", { p_phone: phone, p_label: label, p_carrier: carrier });
export const setPhoneCarrier = (id: string, carrier: Carrier) =>
  rpc<{ ok?: boolean; error?: string }>("parent_phone_set_carrier", { p_id: id, p_carrier: carrier });
/** Identifiants Free en ÉCRITURE SEULE : rien n'est jamais rendu (ni clé ni identifiant). */
export const setFreeCredentials = (id: string, user: string, key: string) =>
  rpc<{ ok?: boolean; stored_at?: string; error?: string }>("parent_phone_set_free_credentials", { p_id: id, p_user: user, p_key: key });
/** Clé CallMeBot en ÉCRITURE SEULE (WhatsApp gratuit, service non officiel). */
export const setCallMeBotKey = (id: string, key: string) =>
  rpc<{ ok?: boolean; stored_at?: string; error?: string }>("parent_phone_set_callmebot_key", { p_id: id, p_key: key });
export const clearCallMeBotKey = (id: string) =>
  rpc<{ ok?: boolean; removed?: boolean; error?: string }>("parent_phone_clear_callmebot_key", { p_id: id });
export const clearFreeCredentials = (id: string) =>
  rpc<{ ok?: boolean; removed?: boolean; error?: string }>("parent_phone_clear_free_credentials", { p_id: id });
export const resendCode = (id: string) => rpc<AddPhoneResult>("parent_phone_send_code", { p_id: id });
/** LOT 26 — code envoyé sur un canal précis (WhatsApp : par CallMeBot si une clé est enregistrée). */
export const sendCodeVia = (id: string, channel: RelayChannel) =>
  rpc<AddPhoneResult>("parent_phone_send_code", { p_id: id, p_channel: channel });
export const verifyPhone = (id: string, code: string) =>
  rpc<{ verified?: boolean; error?: string; attempts_left?: number }>("parent_phone_verify", { p_id: id, p_code: code });
export const updatePhone = (id: string, patch: { label?: string; sms?: boolean; whatsapp?: boolean; show_to_child?: boolean }) =>
  rpc<{ ok?: boolean; error?: string }>("parent_phone_update", {
    p_id: id, p_label: patch.label ?? null, p_sms: patch.sms ?? null,
    p_whatsapp: patch.whatsapp ?? null, p_show_to_child: patch.show_to_child ?? null,
  });
export const deletePhone = (id: string) => rpc<boolean>("parent_phone_delete", { p_id: id });

export type RelayTestResult = "sent" | "pending" | "failed" | "not_configured" | "not_verified" | "rate_limited";
/** Envoie un essai puis relit son état quelques secondes. */
export async function sendRelayTest(phoneId: string, channel: RelayChannel): Promise<{ result: RelayTestResult; error?: string | null }> {
  const start = await rpc<{ id?: string; error?: string }>("sos_relay_test", { p_phone: phoneId, p_channel: channel });
  if (start.error !== null) return { result: "failed", error: start.error };
  const e = start.data.error;
  if (e === "not_configured" || e === "not_verified" || e === "rate_limited") return { result: e };
  if (!start.data.id) return { result: "failed", error: e ?? null };
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const st = await rpc<{ status?: string; error?: string }>("sos_relay_test_status", { p_id: start.data.id });
    const s = st.data?.status;
    if (s === "sent") return { result: "sent" };
    if (s === "failed" || s === "expired" || s === "skipped") {
      return { result: st.data?.error === "not_configured" ? "not_configured" : "failed", error: st.data?.error ?? null };
    }
  }
  return { result: "pending" };
}

// --- Fiche du SOS ---------------------------------------------------------------
export interface RelayItem {
  /** LOT 28 : « telegram » (sans numéro : label null). */
  kind: "sos" | "update" | "ended"; channel: RelayChannel | "telegram"; label: string | null; mine: boolean;
  status: "pending" | "sending" | "sent" | "failed" | "expired" | "capped" | "skipped";
  error: string | null; attempts: number; created_at: string; sent_at: string | null;
}
export const loadRelayStatus = (sosId: string) => rpc<{ items?: RelayItem[]; error?: string }>("sos_relay_status", { p_sos: sosId });

export type QuickCode = "lost" | "danger" | "call_me" | "battery_low";
export const QUICK_CODES: readonly QuickCode[] = ["lost", "danger", "call_me", "battery_low"];
export interface SosNote { id: string; sos_id: string; quick_code: QuickCode | null; body: string | null; created_at: string }
export async function loadSosNotes(sosId: string): Promise<SosNote[]> {
  const { data } = await supabase.from("sos_notes").select("id,sos_id,quick_code,body,created_at")
    .eq("sos_id", sosId).order("created_at");
  return (data ?? []) as SosNote[];
}

// --- Numéro du téléphone de l'enfant (« Appeler <prénom> ») -----------------------------
export async function loadChildPhone(childId: string): Promise<string | null> {
  const { data } = await supabase.from("child_phones").select("phone").eq("child_id", childId).maybeSingle();
  return (data as { phone: string } | null)?.phone ?? null;
}
export async function saveChildPhone(childId: string, familyId: string, phone: string | null): Promise<string | null> {
  const { error } = phone
    ? await supabase.from("child_phones").upsert({ child_id: childId, family_id: familyId, phone }, { onConflict: "child_id" })
    : await supabase.from("child_phones").delete().eq("child_id", childId);
  return error ? errorMessage(error) : null;
}

// --- Photos jointes par l'enfant (règle n° 1, exception §2 bis) ------------------------
// Gardées EN BASE (jamais dans un stockage de fichiers) : la console lit chaque image
// par la RPC sos_photo_get, qui vérifie l'autorité parentale et journalise la
// consultation (« view.sos_photo »). L'image n'est jamais mise en cache par la console.
export interface SosPhotoView { id: string; created_at: string; width: number | null; height: number | null; url: string | null }

export async function loadSosPhotos(sosId: string): Promise<SosPhotoView[]> {
  const { data } = await supabase.from("sos_photos").select("id,created_at,width,height")
    .eq("sos_id", sosId).order("created_at");
  const rows = (data ?? []) as { id: string; created_at: string; width: number | null; height: number | null }[];
  return Promise.all(rows.map(async (r) => {
    const { data: got } = await supabase.rpc("sos_photo_get", { p_photo: r.id });
    const b64 = (got as { jpeg_base64?: string } | null)?.jpeg_base64?.replace(/\s/g, "");
    return { ...r, url: b64 ? `data:image/jpeg;base64,${b64}` : null };
  }));
}
