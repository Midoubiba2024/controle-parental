/* =============================================================================
   LOT 20 — SOS enrichi : relais vers le téléphone du parent (SMS, WhatsApp),
   numéros vérifiés, numéro de l'enfant, messages de l'enfant sur son SOS.
   Tout passe par les RPC du serveur (0070–0072) : la console n'affiche que ce
   que le serveur sait faire (canal « pas encore configuré » sans secrets).
   ============================================================================= */
import { supabase } from "./supabase";
import { errorMessage } from "../i18n";

export type RelayChannel = "sms" | "whatsapp";
export const RELAY_CHANNELS: readonly RelayChannel[] = ["sms", "whatsapp"];

export interface ChannelState { last_sent_at: string | null; last_failed_at: string | null; last_error: string | null }
export interface ParentPhone {
  id: string; phone: string; label: string; verified: boolean;
  sms_enabled: boolean; whatsapp_enabled: boolean; show_to_child: boolean; code_pending: boolean;
  channels: Record<RelayChannel, ChannelState>;
}
export interface RelayOverview {
  sms_ready: boolean; whatsapp_ready: boolean; function_configured: boolean; probed_at: string | null;
  episode_cap: number; daily_cap: number; sms_cost_cents: number; whatsapp_cost_cents: number;
  month_sms: number; month_whatsapp: number; phones: ParentPhone[];
}
export type RpcResult<T> = { data: T; error: null } | { data: null; error: string };

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<RpcResult<T>> {
  const { data, error } = await supabase.rpc(name, args ?? {});
  if (error) return { data: null, error: errorMessage(error) };
  return { data: data as T, error: null };
}

export function relayReady(o: RelayOverview | null, ch: RelayChannel): boolean {
  return !!o && (ch === "sms" ? o.sms_ready : o.whatsapp_ready);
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

/** Affichage lisible d'un numéro E.164 (« +33 6 39 98 00 01 » pour la France). */
export function formatPhone(e164: string): string {
  const fr = /^\+33([1-9])(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(e164);
  return fr ? `+33 ${fr[1]} ${fr[2]} ${fr[3]} ${fr[4]} ${fr[5]}` : e164;
}

export const loadRelayOverview = () => rpc<RelayOverview & { error?: string }>("sos_relay_overview");

export type AddPhoneResult = { id?: string; code_sent?: boolean; channel?: RelayChannel; error?: string };
export const addPhone = (phone: string, label: string) => rpc<AddPhoneResult>("parent_phone_add", { p_phone: phone, p_label: label });
export const resendCode = (id: string) => rpc<AddPhoneResult>("parent_phone_send_code", { p_id: id });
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
  kind: "sos" | "update" | "ended"; channel: RelayChannel; label: string; mine: boolean;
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
// Bucket PRIVÉ : la console lit par liens signés de courte durée (2 min), jamais publics.
export const SOS_PHOTOS_BUCKET = "sos-photos";
export const SOS_PHOTO_URL_TTL_S = 120;
export interface SosPhotoView { id: string; created_at: string; width: number | null; height: number | null; url: string | null }

export async function loadSosPhotos(sosId: string): Promise<SosPhotoView[]> {
  const { data } = await supabase.from("sos_photos").select("id,path,created_at,width,height")
    .eq("sos_id", sosId).eq("state", "ready").order("created_at");
  const rows = (data ?? []) as { id: string; path: string; created_at: string; width: number | null; height: number | null }[];
  if (rows.length === 0) return [];
  const { data: signed } = await supabase.storage.from(SOS_PHOTOS_BUCKET).createSignedUrls(rows.map((r) => r.path), SOS_PHOTO_URL_TTL_S);
  const byPath = new Map((signed ?? []).map((s) => [s.path, s.signedUrl] as const));
  return rows.map((r) => ({ id: r.id, created_at: r.created_at, width: r.width, height: r.height, url: byPath.get(r.path) ?? null }));
}

/**
 * Retire du stockage les fichiers des photos effacées (30 jours, SOS, enfant, famille) :
 * la base garde leur chemin, la console les supprime par l'API Storage (aucune clé de
 * service), puis la base oublie la trace. Silencieux : relancé à chaque ouverture.
 */
export async function purgeSosPhotos(): Promise<number> {
  const { data } = await supabase.rpc("sos_photos_purge_due");
  const paths = ((data as { paths?: string[] } | null)?.paths ?? []).filter((p) => typeof p === "string");
  if (paths.length === 0) return 0;
  await supabase.storage.from(SOS_PHOTOS_BUCKET).remove(paths);
  const { data: n } = await supabase.rpc("sos_photos_purged", { p_paths: paths });
  return typeof n === "number" ? n : 0;
}
