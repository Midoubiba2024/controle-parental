export type Role = "owner" | "parent" | "guardian" | "child";
export type DeviceMode = "standard" | "reinforced";
export type AgeProfile = "young_child" | "preteen" | "teen";

export interface Family {
  id: string;
  name: string;
  created_at: string;
}

export interface Child {
  id: string;
  family_id: string;
  display_name: string;
  birth_date: string | null;
  age_profile: AgeProfile;
  user_id: string | null;
  created_at: string;
  /** LOT 15 : arrêt définitif de la supervision (majorité), posé par le serveur. */
  supervision_ended_at?: string | null;
  supervision_end_reason?: string | null;
}

export interface Device {
  id: string;
  family_id: string;
  child_id: string;
  platform: string;
  mode: DeviceMode;
  label: string | null;
  model: string | null;
  enrolled_at: string | null;
  last_seen_at: string | null;
  revoked_at: string | null;
}

/** Entrée du journal telle que renvoyée par public.family_audit_log (0049). */
export interface AuditEntry {
  id: string;
  action: string;
  actor_id?: string | null;
  actor_role: string | null;
  /** Nom affiché (ou e-mail) de l'adulte ; null : compte supprimé, appareil ou système. */
  actor_name?: string | null;
  subject_child_id: string | null;
  child_name?: string | null;
  target_table?: string | null;
  target_id?: string | null;
  /** Pour les actions sur un adulte (member.*) : son nom. */
  target_name?: string | null;
  created_at: string;
  detail: Record<string, unknown>;
}

/* --- LOT 15 — Compte, famille, consentements ----------------------------- */

export interface FamilyMember {
  user_id: string;
  role: Exclude<Role, "child">;
  display_name: string | null;
  email: string | null;
  joined_at: string;
  is_self: boolean;
  mfa_enabled: boolean;
}

export interface FamilyInvitation {
  id: string;
  family_id: string;
  email: string;
  role: "parent" | "guardian";
  expires_at: string;
  consumed_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export type ChildNoticeKind = "profile_changed" | "age_15" | "majority_soon" | "majority_reached" | "location_review" | "settings_reconciled";
export interface ChildNotice {
  id: string;
  family_id: string;
  child_id: string;
  kind: ChildNoticeKind;
  dedupe_key: string;
  payload: Record<string, unknown>;
  created_at: string;
  dismissed_at: string | null;
}

export interface Consent {
  id: string;
  child_id: string;
  purpose: string;
  basis: "parental_authority" | "child_assent" | "child_consent";
  granted: boolean;
  granted_by: string | null;
  version: string;
  source?: string;
  created_at: string;
}

export interface DataRequest {
  id: string;
  family_id: string;
  child_id: string;
  kind: "access" | "erasure";
  status: "pending" | "done" | "declined" | "cancelled";
  child_note: string | null;
  response_note: string | null;
  handled_at: string | null;
  created_at: string;
}

/* --- LOT 1 — Observation transparente (agrégats / métadonnées) ---------- */

export interface UsageDaily {
  id: string;
  child_id: string;
  device_id: string;
  day: string;               // YYYY-MM-DD
  package_name: string;
  app_label: string | null;
  category: string | null;
  total_foreground_ms: number;
  launch_count: number;
  last_used_at: string | null;
}

export interface AppInventory {
  id: string;
  child_id: string;
  device_id: string;
  package_name: string;
  app_label: string | null;
  category: string | null;
  is_system: boolean;
  installed_at: string | null;
  first_seen_at: string;
  last_seen_at: string;
  removed_at: string | null;
}

export interface DeviceStatus {
  id: string;
  device_id: string;
  child_id?: string;
  battery_level: number | null;
  is_charging: boolean | null;
  storage_total_bytes: number | null;
  storage_free_bytes: number | null;
  // LOT 8b — état des protections (null = non renseigné par un ancien client).
  perm_usage_access: boolean | null;
  perm_overlay: boolean | null;
  perm_notifications: boolean | null;
  perm_location: boolean | null;
  // LOT 13d — état du service de supervision et protections supplémentaires
  // (absents = ancien client ou migration 0034 non appliquée).
  supervision_state?: "active" | "stopped" | "start_refused" | "timed_out" | null;
  perm_device_admin?: boolean | null;
  battery_unrestricted?: boolean | null;
  // Tour 1 (migration 0034) — l'app est RÉELLEMENT propriétaire de l'appareil
  // (mode Renforcé actif). null/absent = ancien client : inconnu.
  is_device_owner?: boolean | null;
  // LOT 21 (migration 0080) — décalage NET de l'heure du téléphone depuis l'appairage
  // (minutes, signé), présent seulement s'il atteint 5 minutes.
  clock_shift_minutes?: number | null;
  captured_at: string;
  /** Heure d'ARRIVÉE sur le serveur (défaut now(), migration 0004) : ordre fiable des relevés. */
  created_at?: string;
  // Calculés par latestStatusPerDevice (lib/commands.ts) : date de la ligne la plus
  // récente (même réduite), « aucun relevé complet connu » et administrateur de
  // l'appareil RETIRÉ (passé de oui à non).
  signal_at?: string;
  reduced?: boolean;
  device_admin_removed?: boolean;
  /** LOT 17 (#37) — autorisations vues ACCORDÉES au moins une fois (lignes lues). */
  perm_ever_granted?: string[];
}

/** LOT 17 — état des relevés d'un appareil, tenu par le serveur (0060). */
export interface DeviceReportState {
  device_id: string;
  child_id: string;
  applied_interval_min: number | null;
  applied_at: string | null;
  /** Revue N5 (0061) : cadence de position accusée par l'appareil (s) ; null = appli plus ancienne. */
  applied_location_interval_sec?: number | null;
  applied_location_at?: string | null;
  last_report_at: string | null;
  granted_usage_access: boolean;
  granted_overlay: boolean;
  granted_notifications: boolean;
  granted_location: boolean;
}

/** LOT 17 — fréquence des relevés d'un enfant (0057). Sans ligne : 15 min. */
export interface ReportSettings {
  child_id: string;
  family_id: string;
  interval_min: number;
  updated_at: string;
}

export type CommDirection = "incoming" | "outgoing" | "missed" | "rejected" | "blocked";

export interface CommEvent {
  id: string;
  child_id: string;
  device_id: string;
  kind: "call";
  direction: CommDirection;
  /** Code du correspondant (sert à regrouper) ; null = numéro masqué. */
  counterparty_hash: string | null;
  /** LOT 38 — 4 derniers chiffres du numéro ; absent d'un serveur plus ancien. */
  counterparty_last4?: string | null;
  /** Lot B2 — numéro entier déchiffré par calls_list_with_numbers (si accord actif sur textes B2). */
  full_number?: string | null;
  /** Lot 39 — nom donné librement par le parent (jamais le carnet d'adresses de l'enfant). */
  contact_name?: string | null;
  duration_ms: number | null;
  occurred_at: string;
  created_at?: string;   // arrivée sur le serveur (LOT 30)
}

/* --- LOT 2 — Règles d'accès --------------------------------------------- */

export type RuleAction = "block" | "allow" | "limit" | "always_allow";
export type RuleTarget = "package" | "category";
export type ScheduleKind = "downtime" | "allowed" | "blocked" | "school";

export interface AccessPolicy {
  id: string;
  family_id: string;
  child_id: string;
  enforcement_mode: DeviceMode;
  daily_limit_minutes: number | null;
  /** Limite que le parent n'applique pas en ce moment, gardée pour être réaffichée (0108). */
  limit_set_aside?: { daily?: number; days?: Record<string, number> } | null;
  grace_enabled: boolean;
  grace_minutes: number;
  grace_uses_per_day: number;
  block_new_apps: boolean;
  max_content_rating: string | null;
  lock_system_settings: boolean;
  vacation_from: string | null;   // YYYY-MM-DD
  vacation_until: string | null;  // YYYY-MM-DD
  /** « Bravo ! » quand l'enfant s'arrête avant la fin (0120 ; absent = allumé). */
  finish_praise?: boolean;
  /** Mode vacances : les plannings « coucher » restent en vigueur (0101). */
  vacation_keep_bedtime?: boolean;
  /** Limites de temps communes à tous les appareils de l'enfant (0100). */
  shared_limit?: boolean;
  /** Lot B5 : alerte quotidienne réseaux sociaux et vidéo (minutes ; null = désactivée ; défaut 60). */
  social_video_alert_minutes?: number | null;
}

export interface ScreenTimeLimit {
  id: string;
  family_id: string;
  child_id: string;
  day_of_week: number | null;     // 0=dimanche … 6=samedi, null=défaut
  limit_minutes: number;
}

export interface AppRule {
  id: string;
  family_id: string;
  child_id: string;
  target_type: RuleTarget;
  target_value: string;
  parent_note?: string | null;
  action: RuleAction;
  daily_limit_minutes: number | null;
}

export interface Schedule {
  id: string;
  family_id: string;
  name: string;
  kind: ScheduleKind;
  created_at: string;
}

export interface ScheduleWindow {
  id: string;
  schedule_id: string;
  dow_mask: number;               // bitmask : bit 0=dimanche … bit 6=samedi
  start_minute: number;           // minutes depuis minuit local
  end_minute: number;             // end<=start ⇒ franchit minuit
}

export interface ChildSchedule {
  id: string;
  family_id: string;
  child_id: string;
  schedule_id: string;
  enabled: boolean;
}

// LOT 17 : refresh_report = « Actualiser maintenant » (relevé complet immédiat) ; LOT 18 : update_app = « Mettre à jour maintenant » ; LOT 19 : ring_stop.
export type CommandType = "lock_now" | "pause" | "resume" | "ring" | "message" | "locate" | "refresh_report" | "update_app" | "ring_stop";

/** LOT 19 — Accusé de l'appareil (public.command_receipts, écrit par la RPC command_receipt). */
export interface CommandReceipt {
  read_at: string | null;
  ring_ended_at: string | null;
  ring_end_reason: string | null;
}
export type CommandStatus = "pending" | "delivered" | "acked" | "failed" | "expired" | "cancelled";

export interface Command {
  id: string;
  family_id: string;
  child_id: string;
  device_id: string;
  type: CommandType;
  payload: Record<string, unknown>;
  status: CommandStatus;
  /** LOT 13d — ce qui s'est réellement passé sur l'appareil (code court). */
  result_code?: string | null;
  expires_at: string;
  delivered_at: string | null;
  acked_at: string | null;
  created_at: string;
  /** LOT 19 — accusé joint (objet ou tableau selon PostgREST ; absent avant 0066). */
  command_receipts?: CommandReceipt | CommandReceipt[] | null;
}

export type RequestKind = "extra_time" | "unblock_app" | "reward" | "browse";
export type RequestStatus = "pending" | "approved" | "denied" | "cancelled";

export interface AccessRequest {
  id: string;
  family_id: string;
  child_id: string;
  device_id: string | null;
  kind: RequestKind;
  payload: { minutes?: number; package_name?: string; scope?: "app" | "global"; domain?: string; [k: string]: unknown };
  status: RequestStatus;
  child_note: string | null;
  parent_note: string | null;
  /** Ce que le parent a accordé (0099) ; absent pour une réponse plus ancienne. */
  answer?: { minutes?: number; today?: boolean; withdrawn?: boolean } | null;
  decided_by: string | null;
  decided_at: string | null;
  /** Lot A7 (0112) : date de retrait de l'historique pour une validation d'application encore active. */
  history_hidden_at?: string | null;
  created_at: string;
}

export type GrantSource = "request" | "reward" | "manual";

export interface TimeGrant {
  id: string;
  family_id: string;
  child_id: string;
  grant_date: string;             // YYYY-MM-DD
  bonus_minutes: number;
  scope_package: string | null;
  /** Accord « aujourd'hui seulement » : application ou site (0099), sans minutes. */
  allow_package?: string | null;
  allow_domain?: string | null;
  source: GrantSource;
  request_id: string | null;
  created_at: string;
}

/* --- LOT 5 — Messagerie interne parent ↔ enfant ------------------------- */

export type MessageSender = "parent" | "child";

export interface Message {
  id: string;
  family_id: string;
  child_id: string;
  sender: MessageSender;
  body: string;
  read_at: string | null;
  created_at: string;
  /** Lot B7 : identifiant de la commande « message » dont ce fil est le miroir (absent avant 0116). */
  source_command_id?: string | null;
  /** Message cité (0121) ; la colonne est absente sur un serveur plus ancien. */
  reply_to?: string | null;
  created_by?: string | null;
}

/* --- LOT 3 — Localisation & Sécurité ------------------------------------ */

export type LocationMode = "off" | "on_demand" | "periodic";
export type LocationSource = "periodic" | "on_demand" | "sos";
export type GeofenceType = "home" | "school" | "custom";
export type GeofenceTransition = "enter" | "exit" | "dwell";
export type SosStatus = "active" | "acked" | "resolved";
export type SafetyAlertKind = "low_battery";

export interface LocationSettings {
  id: string;
  family_id: string;
  child_id: string;
  enabled: boolean;
  mode: LocationMode;
  periodic_interval_sec: number;
  retention_days: number;
  high_accuracy: boolean;
  // Alertes d'entrée/sortie de zones, indépendantes du mode (migration 0030).
  // Absent tant que la migration n'est pas appliquée.
  geofence_alerts_enabled?: boolean;
}

export interface LocationFix {
  id: string;
  child_id: string;
  device_id: string;
  captured_at: string;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  source: LocationSource;
  battery_level: number | null;
}

export interface Geofence {
  id: string;
  family_id: string;
  child_id: string;
  name: string;
  type: GeofenceType;
  center_lat: number;
  center_lng: number;
  radius_m: number;
  enabled: boolean;
  notify_enter: boolean;
  notify_exit: boolean;
  /** Arrivée attendue (0102) : minutes depuis minuit ; null : aucune. Jours : bit 0 = dimanche. */
  expected_minute?: number | null;
  expected_days?: number;
  created_at: string;
}

export interface GeofenceEvent {
  id: string;
  child_id: string;
  device_id: string;
  geofence_id: string | null;
  geofence_name: string | null;
  transition: GeofenceTransition;
  created_at?: string;
  occurred_at: string;
}

export interface SosEvent {
  id: string;
  family_id: string;
  child_id: string;
  device_id: string;
  status: SosStatus;
  message: string | null;
  started_at: string;
  acked_by: string | null;
  acked_at: string | null;
  ended_at: string | null;
  // LOT 14 — état réel de la prise en charge (posé par le serveur / les RPC).
  notified_at?: string | null;
  seen_at?: string | null;
  seen_by?: string | null;
  ack_shown_at?: string | null;
  // LOT 24 — appuis répétés de l'enfant sur SOS pendant cet épisode (posés par le serveur).
  repress_count?: number;
  last_repress_at?: string | null;
}

export interface SafetyAlert {
  id: string;
  child_id: string;
  device_id: string;
  kind: SafetyAlertKind;
  battery_level: number | null;
  location_fix_id: string | null;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  created_at: string;
}

/* --- LOT 4 — Filtrage réseau & contenu ---------------------------------- */

export type FilterCategory =
  | "adult" | "violence" | "gambling" | "drugs" | "weapons" | "hate"
  | "dating" | "social" | "ai_assistants" | "piracy" | "malware" | "ads_trackers";
export type FilterRuleAction = "allow" | "block";
export type YoutubeMode = "off" | "moderate" | "strict";
export type DomainEventAction = "blocked" | "allowed" | "rewritten";

export interface FilterPolicy {
  id: string;
  family_id: string;
  child_id: string;
  enabled: boolean;
  age_preset: AgeProfile;
  blocked_categories: FilterCategory[];
  safe_search: boolean;
  youtube_restriction: YoutubeMode;
  whitelist_only: boolean;
  ask_to_browse: boolean;
  log_allowed: boolean;
  retention_days: number;
}

export interface FilterRule {
  id: string;
  family_id: string;
  child_id: string;
  domain: string;
  action: FilterRuleAction;
  note: string | null;
  created_at: string;
}

export interface DomainEvent {
  id: string;
  family_id: string;
  child_id: string;
  device_id: string;
  domain: string;
  category: FilterCategory | null;
  action: DomainEventAction;
  occurred_at: string;
}

export interface FilterStatus {
  id: string;
  family_id: string;
  child_id: string;
  device_id: string;
  vpn_active: boolean;
  last_active_at: string | null;
  last_revoked_at: string | null;
  // LOT 13b (migration 0037) — absents tant que le serveur n'est pas migré.
  // bypass_reason : "private_dns" + vpn_active → CONTOURNÉ ; "private_dns" sans
  // vpn_active → SUSPENDU par le téléphone ; "other_vpn" → un autre VPN occupe la place ;
  // LOT 23 : "upstream_unreachable" sans vpn_active → SUSPENDU par le téléphone, plus aucun
  // service DNS ne répondait (reprise automatique). Texte libre validé par 0037 : sans migration.
  bypass_reason?: string | null;
  reactivation_requested_at?: string | null;     // demande du parent (horloge serveur)
  reactivation_notified_at?: string | null;      // notification VRAIMENT affichée (horloge serveur)
  notifications_blocked?: boolean | null;        // notifications de l'appli coupées sur le téléphone
  updated_at: string;
}

/** Ligne filter_status avec son appareil (select devices!inner(…)). */
export type FilterStatusWithDevice = FilterStatus & {
  devices?: Pick<Device, "id" | "label" | "model" | "revoked_at"> | null;
};

// (LOT 15 : la tranche d'âge est calculée par le SERVEUR — migration 0047. L'aperçu
// de l'assistant de création utilise lib/accountLogic.ts → ageProfileFor.)

/* --- LOT 6 — Bien-être & sécurité ado (signaux ON-DEVICE) --------------- */
// 🔴 LIGNE ROUGE : ces types ne portent QUE des métadonnées (catégorie, gravité,
// compteur, app source). Aucun champ de contenu/texte/extrait — voir
// docs/11-LOT6-BIEN-ETRE.md.

export type SafetyCategory =
  | "harassment" | "grooming" | "sexual_content" | "self_harm" | "drugs";
export type SafetySeverity = "low" | "medium" | "high";

export interface SafetySignal {
  id: string;
  family_id: string;
  child_id: string;
  device_id: string;
  category: SafetyCategory;
  severity: SafetySeverity;
  source_app: string | null;   // nom de paquet/libellé (métadonnée) — jamais le texte
  occurrence_count: number;
  occurred_at: string;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  created_at: string;
}

export interface SafetySettings {
  id: string;
  family_id: string;
  child_id: string;
  analysis_enabled: boolean;    // consentement (OFF par défaut, privacy by default)
  mutual_visibility: boolean;   // mode ado (K6)
  updated_at: string;
}

export interface SafetyStatus {
  id: string;
  family_id: string;
  child_id: string;
  device_id: string;
  analysis_active: boolean;     // l'analyse tourne (transparence on/off)
  last_active_at: string | null;
  last_revoked_at: string | null;
  updated_at: string;
}

export interface PrivacyPause {
  id: string;
  family_id: string;
  child_id: string;
  device_id: string;
  started_at: string;
  expires_at: string | null;
  ended_at: string | null;      // null = pause encore active (K8, non silencieuse)
  created_at: string;
}
