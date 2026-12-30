// Libellés traduits pour les valeurs techniques (enums, codes d'action) affichées
// dans la console. Objectif : jamais de code brut côté interface. Les textes
// vivent dans le catalogue i18n (enums.* / audit.*).
import { HISTORY_KINDS, type HistoryKind } from "./historyKinds";
import { t } from "../i18n";
import { auditActionKey } from "./accountLogic";
import type { AgeProfile, AuditEntry, Role } from "./types";

const AGE_PROFILES: readonly AgeProfile[] = ["young_child", "preteen", "teen"];
const ROLES: readonly Role[] = ["owner", "parent", "guardian", "child"];

export function ageProfileLabel(p: AgeProfile | string): string {
  return (AGE_PROFILES as readonly string[]).includes(p) ? t(`enums.ageProfile.${p as AgeProfile}`) : String(p);
}

export function roleLabel(r: string | null | undefined): string {
  if (r && (ROLES as readonly string[]).includes(r)) return t(`enums.role.${r as Role}`);
  return r ?? t("common.none");
}

/**
 * Actions du journal (« rgpd.delete_child » → clé audit.actions.rgpd_delete_child).
 * Liste tenue à jour avec le serveur : `npm run test:logic` vérifie que chaque
 * action émise par les migrations a un libellé français ici.
 */
export const AUDIT_ACTIONS = [
  "family_created", "pairing_code_created", "device_enrolled", "device_revoked",
  "rgpd_export", "rgpd_delete_child", "rgpd_delete_family",
  "access_policies_insert", "access_policies_update", "access_policies_delete",
  "screen_time_limits_insert", "screen_time_limits_update", "screen_time_limits_delete",
  "app_rules_insert", "app_rules_update", "app_rules_delete",
  "child_schedules_insert", "child_schedules_update", "child_schedules_delete",
  "filter_policy_insert", "filter_policy_update", "filter_policy_delete",
  "filter_rules_insert", "filter_rules_update", "filter_rules_delete",
  "safety_settings_insert", "safety_settings_update", "safety_settings_delete",
  "location_settings_insert", "location_settings_update", "location_settings_delete",
  "geofences_insert", "geofences_update", "geofences_delete",
  "time_grants_insert", "time_grants_update", "time_grants_delete",
  "schedules_insert", "schedules_update", "schedules_delete",
  "schedule_windows_insert", "schedule_windows_update", "schedule_windows_delete",
  "request_decided",
  "command_lock_now", "command_pause", "command_resume", "command_ring", "command_message",
  "command_locate", "command_cancelled", "command_ring_stop",
  "view_location_map", "view_web_history", "view_wellbeing_alerts", "view_call_log",
  "member_invited", "member_invitation_revoked", "member_joined", "member_role_changed",
  "member_removed", "member_left", "member_owner_transferred", "member_renamed", "device_deleted",
  "account_mfa_enabled", "account_mfa_disabled", "child_sensitive_reconciled",
  "child_created", "child_profile_updated", "child_age_profile_changed", "child_purged_after_majority",
  "supervision_ended",
  "consent_parent_attested", "consent_child_recorded",
  // LOT 38 — accord de l'enfant pour le détail de ses appels.
  "calls_requested", "calls_cancelled", "calls_accepted", "calls_refused", "calls_withdrawn", "calls_stopped",
  "rights_requested", "rights_handled", "rights_cancelled",
  "account_mfa_recovery_codes_generated", "account_mfa_recovery_used",
  // LOT 17 : fréquence des relevés, « Actualiser maintenant » (journal du LOT 15 : command.<type>).
  "report_settings_insert", "report_settings_update", "report_settings_delete", "command_refresh_report",
  // LOT 18 : « Mettre à jour maintenant » (commande update_app, journal du LOT 15).
  "command_update_app",
  // LOT 20 — numéro du téléphone de l'enfant (bouton « Appeler <prénom> »).
  "child_phone_set", "child_phone_removed", "view_sos_photo",
  // LOT 26 — identifiants « SMS gratuits Free » d'un numéro de parent (jamais la clé).
  "parent_phone_free_credentials_set", "parent_phone_free_credentials_cleared",
  "parent_phone_callmebot_key_set", "parent_phone_callmebot_key_cleared",
  // LOT 28 — bot Telegram de la famille et comptes reliés (jamais le jeton ni la conversation).
  "telegram_bot_token_set", "telegram_bot_token_cleared", "telegram_linked", "telegram_unlinked",
  // LOT 25 — effacement d'un historique.
  "history_erased",
  // Lot B6 — nettoyage automatique par semaine sous pression du stockage.
  "storage_auto_pruned",
] as const;
type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** Libellé français d'une action ; action inconnue → « Autre action » (jamais de code technique). */
export function auditActionLabel(action: string): string {
  const key = auditActionKey(action);
  if ((AUDIT_ACTIONS as readonly string[]).includes(key)) return t(`audit.actions.${key as AuditAction}`);
  return t("audit.fallback");
}

/** Qui a agi : « Vous », le nom de l'adulte, l'appareil de l'enfant, ou « Automatique ». */
export function auditActorLabel(a: AuditEntry, selfId?: string | null): string {
  if (a.actor_role === "child") {
    return a.child_name ? t("audit.actor.device", { name: a.child_name }) : t("audit.actor.deviceUnknown");
  }
  if (selfId && a.actor_id === selfId) return t("audit.actor.you");
  if (a.actor_name) return a.actor_name;
  if (a.actor_role) return a.actor_id ? roleLabel(a.actor_role) : t("audit.actor.deleted");
  return a.actor_id ? t("audit.actor.deleted") : t("audit.actor.system");
}

/** Précision facultative sous l'action (changement de rôle, de tranche, nom d'une zone…). */
export function auditDetailLabel(a: AuditEntry): string | null {
  const d = a.detail ?? {};
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const key = auditActionKey(a.action);
  // Entrée d'un enfant effacé : conservée (qui, quoi, quand) mais sans détail.
  if (d.erased === true) return t("audit.detail.erased");
  if (key === "member_renamed") {
    const name = (v: unknown) => str(v) ?? t("audit.detail.noName");
    return t("audit.detail.renamed", { from: name(d.from), to: name(d.to) });
  }
  if (key === "member_role_changed" && str(d.to)) {
    const change = str(d.from) ? t("audit.detail.roleChange", { from: roleLabel(str(d.from)), to: roleLabel(str(d.to)) }) : roleLabel(str(d.to));
    return a.target_name ? `${t("audit.detail.about", { name: a.target_name })} · ${change}` : change;
  }
  if (key.startsWith("member_") && a.target_name) return t("audit.detail.about", { name: a.target_name });
  if (key === "child_age_profile_changed" && str(d.from) && str(d.to)) {
    return t("audit.detail.profileChange", { from: ageProfileLabel(str(d.from)!), to: ageProfileLabel(str(d.to)!) });
  }
  if (key === "history_erased" && str(d.kind) && (HISTORY_KINDS as readonly string[]).includes(str(d.kind)!)) {
    return t("audit.detail.erasedHistory", { count: Number(d.count ?? 0) || 0, kind: t(`erase.kinds.${str(d.kind) as HistoryKind}`) });
  }
  if (str(d.label)) return t("audit.detail.label", { label: str(d.label)! });
  return null;
}
