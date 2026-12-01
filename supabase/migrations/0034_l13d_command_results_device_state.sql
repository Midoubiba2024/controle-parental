-- =============================================================================
-- LOT 13d (1/3) — Résultat des commandes et état de la supervision : STRUCTURE.
--
-- Uniquement des ajouts de structure (valeur d'enum, colonnes, contraintes). Les
-- fonctions qui s'en servent sont dans 0035 : PostgreSQL interdit d'utiliser une
-- nouvelle valeur d'enum dans la transaction qui l'ajoute.
--
--   * app.command_status + 'failed' : l'appareil a reçu la commande mais n'a pas
--     pu l'exécuter (la raison est dans commands.result_code).
--   * commands.result_code : ce qui s'est RÉELLEMENT passé sur l'appareil
--     (« écran verrouillé », « simple pause », « partage de position désactivé »…).
--     Code court, jamais de contenu ni de donnée personnelle.
--   * device_status : état de la supervision elle-même (active / arrêtée et
--     pourquoi) + deux protections de plus (administrateur de l'appareil,
--     batterie sans restriction) + is_device_owner (l'app est réellement
--     propriétaire de l'appareil, mode Renforcé). Mêmes policies que le reste
--     de la table, qui portent sur la LIGNE et non sur des colonnes (INSERT par
--     l'appareil propriétaire : enfant, appareil et famille vérifiés ; SELECT
--     parent + enfant ; pas d'UPDATE) et droits de table (pas de GRANT par
--     colonne) : aucune nouvelle policy ni aucun nouveau droit nécessaire.
--
-- ADDITIF et IDEMPOTENT. Aucune donnée de contenu.
-- =============================================================================

alter type app.command_status add value if not exists 'failed';

alter table public.commands
  add column if not exists result_code text;

do $$ begin
  alter table public.commands
    add constraint commands_result_code_format
    check (result_code is null or result_code ~ '^[a-z][a-z0-9_]{0,63}$');
exception when duplicate_object then null; end $$;

comment on column public.commands.result_code is
  'LOT13d : résultat rapporté par l''appareil (ou par le serveur pour une expiration). Code court (ex. screen_locked, paused_no_device_admin, location_sharing_off, expired_before_delivery) ; jamais de contenu.';

alter table public.device_status
  add column if not exists supervision_state    text,
  add column if not exists perm_device_admin    boolean,
  add column if not exists battery_unrestricted boolean,
  add column if not exists is_device_owner      boolean;

do $$ begin
  alter table public.device_status
    add constraint device_status_supervision_state_known
    check (supervision_state is null
           or supervision_state in ('active', 'stopped', 'start_refused', 'timed_out'));
exception when duplicate_object then null; end $$;

comment on column public.device_status.supervision_state is
  'LOT13d : état du service de supervision. active = notification visible et règles appliquées ; start_refused = Android a refusé le démarrage en arrière-plan ; timed_out = arrêté par la limite de durée d''Android ; stopped = arrêté pour une autre raison. NULL = ancien client.';
comment on column public.device_status.perm_device_admin is
  'LOT13d : « administrateur de l''appareil » actif (verrouillage de l''écran à distance). false = retiré ou jamais activé. NULL = ancien client.';
comment on column public.device_status.battery_unrestricted is
  'LOT13d : l''app est exemptée de l''optimisation de batterie (relance fiable en arrière-plan). NULL = ancien client.';
comment on column public.device_status.is_device_owner is
  'LOT13d : l''app est réellement propriétaire de l''appareil (mode Renforcé, DevicePolicyManager.isDeviceOwnerApp). false = mode Standard ou statut rendu. NULL = ancien client.';
