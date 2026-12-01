-- =============================================================================
-- LOT 14 — Prévenir le parent (1/5) : SCHÉMA du centre d'alertes, des abonnements
-- Web Push, de la file d'envoi et de l'état de livraison du SOS.
--
-- Voir docs/17-ALERTES-PARENT.md. Suite : 0041 (déclencheurs), 0042 (envoi),
-- 0043 (état VRAI du SOS), 0044 (tâches planifiées, rétention).
--
-- PRINCIPES
--   * La base est la SOURCE DE VÉRITÉ : une alerte existe (public.parent_alerts)
--     même si aucune notification ne part. La notification n'est qu'un signal.
--   * Aucune clé service_role nulle part. Les écritures viennent de déclencheurs
--     et de RPC SECURITY DEFINER (search_path figé à '').
--   * LIGNES ROUGES : une alerte ne contient jamais de contenu. Bien-être :
--     catégorie et gravité seulement. La notification poussée ne contient ni
--     position ni détail (elle s'affiche sur un écran verrouillé).
--   * Tables « privées » (abonnements, secret, file) dans le schéma `app`, non
--     exposé par PostgREST, RLS activée SANS policy, aucun privilège client —
--     même modèle que app.pairing_attempts / app.pairing_pepper (0031).
--
-- ADDITIF, IDEMPOTENT, ré-exécutable. Aucune dépendance à un lot en cours.
-- =============================================================================

-- =============================================================================
-- 1) public.parent_alerts — le centre d'alertes de la famille.
--    Lecture : adultes de la famille. Écriture : déclencheurs uniquement.
-- =============================================================================
create table if not exists public.parent_alerts (
  id                uuid primary key default gen_random_uuid(),
  family_id         uuid not null references public.families (id) on delete cascade,
  child_id          uuid references public.children (id) on delete cascade,
  device_id         uuid references public.devices (id) on delete set null,
  type              text not null check (type in (
                      'sos', 'sos_ended', 'zone_enter', 'zone_exit', 'request', 'message', 'low_battery',
                      'protection_off', 'wellbeing', 'new_app', 'device_silent', 'device_removed')),
  severity          text not null check (severity in ('info', 'warning', 'critical')),
  -- Lien vers l'événement d'origine (la console en déduit la page concernée).
  source_table      text,
  source_id         uuid,
  -- Détail NON sensible, affiché seulement dans la console (derrière la connexion).
  detail            jsonb not null default '{}'::jsonb,
  -- Dédoublonnage : une répétition dans la fenêtre (comptée depuis created_at, voir
  -- app.alert_raise) incrémente repeat_count et repousse last_occurred_at.
  dedup_key         text,
  repeat_count      integer not null default 1 check (repeat_count >= 1),
  occurred_at       timestamptz not null default now(),   -- moment de l'événement
  last_occurred_at  timestamptz not null default now(),   -- dernière répétition (heure serveur)
  created_at        timestamptz not null default now(),   -- heure serveur
  -- État de livraison des notifications (mis à jour par app.push_collect) :
  --   none    : pas encore traité ;      pending : envoi en cours ou en reprise ;
  --   sent    : au moins une notification acceptée par un service de push ;
  --   failed  : aucun envoi n'a abouti ; skipped : aucun envoi tenté (voir raison).
  push_state        text not null default 'none'
                      check (push_state in ('none', 'pending', 'sent', 'failed', 'skipped')),
  -- deferred : SOS dont la notification est DIFFÉRÉE (push_state reste « none »)
  -- jusqu'à app.sos_release_deferred ; sos_not_notified : fin d'un SOS qui n'avait
  -- pas eu de notification (rien à remplacer) ; muted : des appareils sont abonnés
  -- mais tous leurs titulaires ont coupé ce type d'alerte ; no_subscriber : aucun
  -- adulte de la famille n'a d'appareil abonné.
  push_skip_reason  text check (push_skip_reason is null or push_skip_reason in
                      ('no_subscriber', 'muted', 'throttled', 'deferred', 'sos_not_notified')),
  -- push_targets / push_sent / push_state décrivent la DERNIÈRE notification de
  -- l'alerte (push_round) : une répétition peut la notifier de nouveau (0041).
  push_targets      integer not null default 0,
  push_sent         integer not null default 0,
  first_notified_at timestamptz,
  push_round        integer not null default 0
);
-- Base DÉJÀ créée par une version antérieure de ce lot : « create table if not
-- exists » ne la modifie pas. Colonne et listes fermées (types, raisons) remises
-- à leur valeur finale ici, de façon ré-exécutable (sinon un « SOS différé »
-- serait refusé par l'ancienne contrainte et l'alerte du SOS ne serait pas créée).
-- Raison obsolète « stale » (ancienne version) : effacée, elle n'est plus affichable.
alter table public.parent_alerts add column if not exists push_round integer not null default 0;
alter table public.parent_alerts drop constraint if exists parent_alerts_push_skip_reason_check;
update public.parent_alerts set push_skip_reason = null
 where push_skip_reason is not null
   and push_skip_reason not in ('no_subscriber', 'muted', 'throttled', 'deferred', 'sos_not_notified');
alter table public.parent_alerts add constraint parent_alerts_push_skip_reason_check
  check (push_skip_reason is null or push_skip_reason in
         ('no_subscriber', 'muted', 'throttled', 'deferred', 'sos_not_notified'));
alter table public.parent_alerts drop constraint if exists parent_alerts_type_check;
alter table public.parent_alerts add constraint parent_alerts_type_check
  check (type in ('sos', 'sos_ended', 'zone_enter', 'zone_exit', 'request', 'message', 'low_battery',
                  'protection_off', 'wellbeing', 'new_app', 'device_silent', 'device_removed'));
comment on table public.parent_alerts is
  'LOT14 : centre d''alertes des parents. Alimenté par déclencheurs ; jamais de contenu (bien-être : catégorie et gravité seulement).';
create index if not exists idx_parent_alerts_family on public.parent_alerts (family_id, created_at desc);
-- Fenêtre de dédoublonnage comptée depuis la CRÉATION de l'alerte (0041).
drop index if exists public.idx_parent_alerts_dedup;
create index if not exists idx_parent_alerts_dedup_created on public.parent_alerts (family_id, dedup_key, created_at desc)
  where dedup_key is not null;
create index if not exists idx_parent_alerts_child  on public.parent_alerts (child_id, type, created_at desc);
create index if not exists idx_parent_alerts_source on public.parent_alerts (source_id) where source_id is not null;
create index if not exists idx_parent_alerts_device on public.parent_alerts (device_id) where device_id is not null;
-- Reprise des alertes non inscrites en file (push_tick, toutes les 15 s) : index partiel.
create index if not exists idx_parent_alerts_unrouted on public.parent_alerts (created_at) where push_state = 'none';

alter table public.parent_alerts enable row level security;
do $$ begin
  create policy parent_alerts_select on public.parent_alerts
    for select to authenticated using (app.is_parent_of(family_id));
exception when duplicate_object then null; end $$;
-- Transparence (K2/K3) : l'enfant peut lire les alertes LE concernant — elles ne
-- portent que sur ses propres données, qu'il lit déjà ailleurs (positions, zones,
-- demandes, signaux de bien-être…). coalesce : current_child_id() est NULL pour
-- un parent. Jamais les alertes d'un frère ou d'une sœur.
do $$ begin
  create policy parent_alerts_select_child on public.parent_alerts
    for select to authenticated using (coalesce(child_id = app.current_child_id(), false));
exception when duplicate_object then null; end $$;
-- Aucune policy INSERT/UPDATE/DELETE : écriture par déclencheurs (propriétaire).
-- Droits EXPLICITES (ne pas dépendre des privilèges par défaut du schéma public).
revoke all on public.parent_alerts from anon, authenticated;
grant select on public.parent_alerts to authenticated;

-- =============================================================================
-- 2) public.parent_alert_reads — lu / non lu, PAR PARENT (un parent qui lit une
--    alerte ne la masque pas à l'autre). Écrit par les RPC alerts_mark_*.
-- =============================================================================
create table if not exists public.parent_alert_reads (
  alert_id  uuid not null references public.parent_alerts (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  read_at   timestamptz not null default now(),
  primary key (alert_id, user_id)
);
create index if not exists idx_parent_alert_reads_user on public.parent_alert_reads (user_id);
alter table public.parent_alert_reads enable row level security;
do $$ begin
  create policy parent_alert_reads_select on public.parent_alert_reads
    for select to authenticated using (user_id = (select auth.uid()));
exception when duplicate_object then null; end $$;
revoke all on public.parent_alert_reads from anon, authenticated;
grant select on public.parent_alert_reads to authenticated;

-- =============================================================================
-- 3) public.alert_preferences — préférences PAR PARENT et par type d'alerte.
--    Pas de ligne = valeur par défaut (notification activée). Le SOS ne peut pas
--    être coupé. L'e-mail n'existe que pour le SOS (et seulement si le serveur a
--    un fournisseur configuré — voir public.alerts_capabilities()).
-- =============================================================================
create table if not exists public.alert_preferences (
  user_id        uuid not null references auth.users (id) on delete cascade,
  alert_type     text not null check (alert_type in (
                   'sos', 'sos_ended', 'zone_enter', 'zone_exit', 'request', 'message', 'low_battery',
                   'protection_off', 'wellbeing', 'new_app', 'device_silent', 'device_removed')),
  push_enabled   boolean not null default true,
  email_enabled  boolean not null default false,
  updated_at     timestamptz not null default now(),
  primary key (user_id, alert_type),
  constraint alert_preferences_sos_always_on check (alert_type not in ('sos', 'sos_ended') or push_enabled),
  constraint alert_preferences_email_sos_only check (alert_type = 'sos' or not email_enabled)
);
-- Base déjà créée (voir parent_alerts ci-dessus) : listes et règles finales.
alter table public.alert_preferences drop constraint if exists alert_preferences_alert_type_check;
alter table public.alert_preferences add constraint alert_preferences_alert_type_check
  check (alert_type in ('sos', 'sos_ended', 'zone_enter', 'zone_exit', 'request', 'message', 'low_battery',
                        'protection_off', 'wellbeing', 'new_app', 'device_silent', 'device_removed'));
alter table public.alert_preferences drop constraint if exists alert_preferences_sos_always_on;
alter table public.alert_preferences add constraint alert_preferences_sos_always_on
  check (alert_type not in ('sos', 'sos_ended') or push_enabled);
create or replace trigger trg_alert_preferences_touch before update on public.alert_preferences
  for each row execute function app.touch_updated_at();
alter table public.alert_preferences enable row level security;
-- Un compte d'appareil (session anonyme) n'a pas de préférences.
do $$ begin
  create policy alert_preferences_select on public.alert_preferences
    for select to authenticated
    using (user_id = (select auth.uid()) and not app.jwt_is_anonymous());
exception when duplicate_object then null; end $$;
do $$ begin
  create policy alert_preferences_insert on public.alert_preferences
    for insert to authenticated
    with check (user_id = (select auth.uid()) and not app.jwt_is_anonymous());
exception when duplicate_object then null; end $$;
do $$ begin
  create policy alert_preferences_update on public.alert_preferences
    for update to authenticated
    using (user_id = (select auth.uid()) and not app.jwt_is_anonymous())
    with check (user_id = (select auth.uid()) and not app.jwt_is_anonymous());
exception when duplicate_object then null; end $$;
do $$ begin
  create policy alert_preferences_delete on public.alert_preferences
    for delete to authenticated
    using (user_id = (select auth.uid()) and not app.jwt_is_anonymous());
exception when duplicate_object then null; end $$;
revoke all on public.alert_preferences from anon, authenticated;
grant select, insert, update, delete on public.alert_preferences to authenticated;

-- =============================================================================
-- 4) app.push_subscriptions — abonnements Web Push des parents (un par
--    navigateur / console installée). PRIVÉ : l'adresse et les clés d'un
--    abonnement ne sont lisibles par AUCUN client (ni parent, ni appareil enfant).
--    Accès par les RPC public.push_* (0042).
-- =============================================================================
create table if not exists app.push_subscriptions (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  endpoint         text not null unique check (char_length(endpoint) between 20 and 2048),
  p256dh           text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth             text not null check (auth ~ '^[A-Za-z0-9_-]{16,32}$'),
  label            text check (label is null or char_length(label) <= 80),
  created_at       timestamptz not null default now(),
  refreshed_at     timestamptz not null default now(),
  last_success_at  timestamptz,
  last_failure_at  timestamptz,
  last_error       text,
  -- Abonnement refusé par le service de push (expiré, révoqué dans le navigateur).
  disabled_at      timestamptz,
  disabled_reason  text
);
create index if not exists idx_push_subscriptions_user on app.push_subscriptions (user_id);
alter table app.push_subscriptions enable row level security;
revoke all on table app.push_subscriptions from public, anon, authenticated;

-- =============================================================================
-- 5) app.push_config — configuration de l'envoi (ligne unique). PRIVÉ.
--    hmac_secret : secret partagé entre la base et l'Edge Function `push-send`
--    (signature de chaque requête). Généré EN BASE, jamais commité. La fonction
--    reçoit la même valeur dans son secret d'environnement PUSH_HMAC_SECRET.
--    vapid_public_key : clé PUBLIQUE VAPID (publique par nature), servie à la
--    console par public.alerts_capabilities(). La clé PRIVÉE n'est JAMAIS en base.
-- =============================================================================
create table if not exists app.push_config (
  id                  boolean primary key default true check (id),
  hmac_secret         text not null check (char_length(hmac_secret) >= 32),
  function_url        text check (function_url is null or function_url ~ '^https://[^\s]+$'),
  vapid_public_key    text check (vapid_public_key is null or vapid_public_key ~ '^[A-Za-z0-9_-]{86,88}$'),
  push_enabled        boolean not null default true,
  email_enabled       boolean not null default false,
  -- Appareil « silencieux » : aucun relevé depuis ce nombre d'heures.
  silent_after_hours  integer not null default 24 check (silent_after_hours between 2 and 720),
  updated_at          timestamptz not null default now()
);
alter table app.push_config enable row level security;
revoke all on table app.push_config from public, anon, authenticated;
insert into app.push_config (id, hmac_secret)
values (true, encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (id) do nothing;

-- =============================================================================
-- 6) app.push_outbox — file d'envoi. pg_net est asynchrone et ne garantit pas la
--    livraison : chaque notification à envoyer est d'abord ÉCRITE ici (dans la
--    transaction de l'événement), puis tentée, puis reprise par une tâche
--    planifiée tant qu'elle n'est ni confirmée ni périmée. PRIVÉ.
--      pending  → à envoyer (ou à reprendre à next_attempt_at)
--      sending  → requête pg_net partie (request_id), réponse attendue
--      sent     → acceptée par le service de push (ou l'e-mail par le fournisseur)
--      gone     → abonnement expiré (désactivé)
--      failed   → abandon après max_attempts, ou refus définitif
--      expired  → trop ancienne pour être encore utile (expires_at)
-- =============================================================================
create table if not exists app.push_outbox (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null default 'alert' check (kind in ('alert', 'test')),
  channel          text not null default 'push' check (channel in ('push', 'email')),
  alert_id         uuid references public.parent_alerts (id) on delete cascade,
  user_id          uuid not null references auth.users (id) on delete cascade,
  subscription_id  uuid references app.push_subscriptions (id) on delete cascade,
  payload          jsonb not null,
  urgency          text not null default 'normal' check (urgency in ('normal', 'high')),
  ttl_seconds      integer not null default 14400 check (ttl_seconds between 0 and 86400),
  max_attempts     integer not null default 5 check (max_attempts between 1 and 30),
  status           text not null default 'pending'
                     check (status in ('pending', 'sending', 'sent', 'gone', 'failed', 'expired')),
  attempts         integer not null default 0,
  next_attempt_at  timestamptz not null default now(),
  expires_at       timestamptz not null default now() + interval '24 hours',
  request_id       bigint,
  requested_at     timestamptz,
  last_status      integer,
  last_error       text,
  created_at       timestamptz not null default now(),
  sent_at          timestamptz,
  -- Numéro de la notification de l'alerte (parent_alerts.push_round) à laquelle
  -- appartient la ligne : l'état affiché ne compte que la dernière.
  alert_round      integer not null default 0
);
alter table app.push_outbox add column if not exists alert_round integer not null default 0;
create index if not exists idx_push_outbox_due    on app.push_outbox (next_attempt_at) where status = 'pending';
create index if not exists idx_push_outbox_sending on app.push_outbox (requested_at) where status = 'sending';
create index if not exists idx_push_outbox_alert   on app.push_outbox (alert_id);
create index if not exists idx_push_outbox_user    on app.push_outbox (user_id, created_at desc);
create index if not exists idx_push_outbox_sub     on app.push_outbox (subscription_id);
alter table app.push_outbox enable row level security;
revoke all on table app.push_outbox from public, anon, authenticated;

-- =============================================================================
-- 7) app.alert_errors — un déclencheur d'alerte ne doit JAMAIS faire échouer
--    l'événement d'origine (un SOS doit toujours s'enregistrer). Toute erreur est
--    interceptée et consignée ici (jamais de donnée personnelle). PRIVÉ.
-- =============================================================================
create table if not exists app.alert_errors (
  id          bigint generated always as identity primary key,
  source      text not null,
  sqlstate    text,
  message     text,
  created_at  timestamptz not null default now()
);
alter table app.alert_errors enable row level security;
revoke all on table app.alert_errors from public, anon, authenticated;

-- =============================================================================
-- 8) sos_events — état VRAI de la prise en charge, affiché à l'enfant.
--      notified_at  : première notification acceptée par un service de push
--                     (posé par le serveur — app.push_collect) ;
--      seen_at/by   : un parent a eu le SOS sous les yeux dans la console
--                     (RPC public.sos_mark_seen) ;
--      ack_shown_at : l'application de l'enfant a affiché « Aide en route »
--                     (RPC public.sos_ack_shown) — la console le montre au parent.
--    Ces colonnes ne sont modifiables par AUCUN client en direct (garde 0043).
-- =============================================================================
alter table public.sos_events
  add column if not exists notified_at  timestamptz,
  add column if not exists seen_at      timestamptz,
  add column if not exists seen_by      uuid references auth.users (id) on delete set null,
  add column if not exists ack_shown_at timestamptz;
create index if not exists idx_sos_events_seen_by on public.sos_events (seen_by) where seen_by is not null;

comment on column public.sos_events.notified_at is
  'Première notification du SOS acceptée par un service de push. Posé par le serveur uniquement.';
comment on column public.sos_events.seen_at is
  'Un parent a vu le SOS dans la console (RPC sos_mark_seen).';
comment on column public.sos_events.ack_shown_at is
  'L''application de l''enfant a affiché « Aide en route » (RPC sos_ack_shown).';

-- =============================================================================
-- 9) Realtime : la cloche et la page « Alertes » se mettent à jour en direct.
--    La RLS s'applique au flux (chaque parent ne reçoit que sa famille).
-- =============================================================================
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'parent_alerts'
  ) then
    alter publication supabase_realtime add table public.parent_alerts;
  end if;
exception
  when undefined_object then
    raise notice 'publication supabase_realtime absente — Realtime non activé';
end $$;
