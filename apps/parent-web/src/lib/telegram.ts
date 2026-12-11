/* =============================================================================
   LOT 28 — Alertes SOS par Telegram (Bot API officielle, gratuite).
   Un bot PAR FAMILLE, créé par le parent avec @BotFather ; chaque adulte lie SON
   compte Telegram par un lien t.me à usage unique, puis « Vérifier ».
   Tout passe par les RPC du serveur (0086). Le jeton du bot est saisi en ÉCRITURE
   SEULE : ni le serveur ni la console ne le relisent jamais ; la console ne voit
   jamais non plus le numéro de conversation (chat_id) d'un parent.
   ============================================================================= */
import { supabase } from "./supabase";
import { errorMessage, t } from "../i18n";

export interface TelegramBotState {
  /** Nom du bot (lu par getMe) ; null tant que Telegram n'a pas répondu. */
  username: string | null;
  stored_at: string; checked_at: string | null; last_ok_at: string | null; auth_failed_at: string | null;
  /** Lecture du nom du bot en cours. */
  checking: boolean;
}
export interface TelegramLinkState { linked_at: string; last_ok_at: string | null; blocked_at: string | null }
export interface TelegramOverview {
  /** La fonction de relais sait emprunter la route Telegram. */
  available: boolean;
  function_configured: boolean;
  /** Textes 2026-12-12 attestés pour tous les enfants de la famille (exigés pour Telegram SEULEMENT). */
  terms_ok: boolean;
  /** Propriétaire ou parent : peut enregistrer / retirer le jeton du bot. */
  can_manage: boolean;
  bot: TelegramBotState | null;
  /** Liaison du compte Telegram de l'adulte CONNECTÉ (dates seulement). */
  link: TelegramLinkState | null;
  linked_adults: number;
  /** Un lien de liaison encore valable a été demandé (le code lui-même n'est jamais relu). */
  code_expires_at: string | null;
  month_sent: number;
  error?: string;
}
export type RpcResult<T> = { data: T; error: null } | { data: null; error: string };

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<RpcResult<T>> {
  const { data, error } = await supabase.rpc(name, args ?? {});
  if (error) return { data: null, error: errorMessage(error) };
  if (data === null || data === undefined) return { data: null, error: t("errors.generic") };
  return { data: data as T, error: null };
}

/** Format d'un jeton BotFather (« 123456789:AA… ») — même règle que le serveur. */
export const TELEGRAM_TOKEN_RE = /^[0-9]{5,16}:[A-Za-z0-9_-]{30,64}$/;
export const isTelegramToken = (s: string): boolean => TELEGRAM_TOKEN_RE.test(s.trim());

/** Lien de liaison accepté par la console : t.me, bot nommé, code hexadécimal (jamais un autre site). */
export const isTelegramLinkUrl = (u: unknown): u is string =>
  typeof u === "string" && /^https:\/\/t\.me\/[A-Za-z0-9_]{5,32}\?start=[0-9a-f]{32}$/.test(u);

export const loadTelegramOverview = (familyId: string) => rpc<TelegramOverview>("telegram_overview", { p_family: familyId });
/** Jeton en ÉCRITURE SEULE : rien n'est jamais rendu. */
export const setTelegramToken = (familyId: string, token: string) =>
  rpc<{ ok?: boolean; job_id?: string; links_cleared?: boolean; stored_at?: string; error?: string }>(
    "telegram_bot_set_token", { p_family: familyId, p_token: token.trim() });
export const clearTelegramBot = (familyId: string) =>
  rpc<{ ok?: boolean; removed?: boolean; error?: string }>("telegram_bot_clear", { p_family: familyId });
export const startTelegramLink = (familyId: string) =>
  rpc<{ url?: string; bot_username?: string; expires_at?: string; error?: string }>("telegram_link_start", { p_family: familyId });
export const unlinkTelegram = (familyId: string) =>
  rpc<{ ok?: boolean; removed?: boolean; error?: string }>("telegram_unlink", { p_family: familyId });

export interface TelegramJobStatus {
  kind?: "getme" | "link"; status?: "pending" | "sending" | "done" | "failed" | "expired";
  result?: string | null; linked?: boolean; bot_username?: string | null; error?: string;
}
export const telegramJobStatus = (jobId: string) => rpc<TelegramJobStatus>("telegram_job_status", { p_job: jobId });

export type LinkCheckResult =
  | "linked" | "not_found" | "pending" | "code_expired" | "bot_not_ready" | "not_configured"
  | "terms_required" | "rate_limited" | "telegram_auth" | "telegram_conflict" | "failed";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * « Vérifier » : la base demande à sos-relay de chercher « /start <code> » (getUpdates),
 * puis la console relit l'état quelques secondes.
 */
export async function checkTelegramLink(familyId: string, pollMs = 1200, tries = 8): Promise<{ result: LinkCheckResult; error?: string }> {
  const start = await rpc<{ job_id?: string; error?: string }>("telegram_link_check", { p_family: familyId });
  if (start.error !== null) return { result: "failed", error: start.error };
  const e = start.data.error;
  if (e === "code_expired" || e === "bot_not_ready" || e === "not_configured" || e === "terms_required" || e === "rate_limited") return { result: e };
  if (!start.data.job_id) return { result: "failed" };
  for (let i = 0; i < tries; i++) {
    await wait(pollMs);
    const st = await telegramJobStatus(start.data.job_id);
    if (st.error !== null) return { result: "failed", error: st.error };
    const s = st.data.status;
    if (s === "done" || s === "failed" || s === "expired") {
      if (st.data.linked && st.data.result === "linked") return { result: "linked" };
      const r = st.data.result ?? "";
      if (r === "not_found") return { result: "not_found" };
      if (r === "code_expired" || r === "telegram_auth" || r === "telegram_conflict" || r === "not_configured") return { result: r };
      return { result: "failed" };
    }
  }
  return { result: "pending" };
}

export type TelegramTestResult = "sent" | "pending" | "failed" | "blocked" | "not_linked" | "not_configured" | "terms_required" | "rate_limited";

/** « Envoyer un message d'essai » sur SON compte Telegram ; état relu par sos_relay_test_status. */
export async function sendTelegramTest(familyId: string, pollMs = 1500, tries = 8): Promise<{ result: TelegramTestResult; error?: string | null }> {
  const start = await rpc<{ id?: string; error?: string }>("telegram_test", { p_family: familyId });
  if (start.error !== null) return { result: "failed", error: start.error };
  const e = start.data.error;
  if (e === "not_linked" || e === "not_configured" || e === "terms_required" || e === "rate_limited") return { result: e };
  if (!start.data.id) return { result: "failed" };
  for (let i = 0; i < tries; i++) {
    await wait(pollMs);
    const st = await rpc<{ status?: string; error?: string }>("sos_relay_test_status", { p_id: start.data.id });
    const s = st.data?.status;
    if (s === "sent") return { result: "sent" };
    if (s === "failed" || s === "expired" || s === "skipped") {
      return { result: st.data?.error === "telegram_blocked" || st.data?.error === "telegram_chat" ? "blocked" : "failed", error: st.data?.error ?? null };
    }
  }
  return { result: "pending" };
}
