-- =============================================================================
-- LOT 18 (1/2) — Mises à jour automatiques de l'app enfant : STRUCTURE.
--
-- Voir docs/22-MISES-A-JOUR-AUTO.md. Suite : 0063 (RPC de compte rendu, alerte).
--
--   * app.command_type + 'update_app' : bouton « Mettre à jour maintenant » de la
--     console. Il ne sert qu'à FORCER un nouvel essai (après un échec) : le
--     téléphone vérifie de lui-même chaque minute. Ajouté seul ici : PostgreSQL
--     interdit d'utiliser une nouvelle valeur d'enum dans la transaction qui l'ajoute.
--     Durée de vie de la commande : celle par défaut (10 minutes, 0035).
--   * public.app_update_status : UNE ligne par appareil — version installée,
--     version disponible vue par le téléphone (et depuis quand), état de la mise à
--     jour, date de la dernière installation. Métadonnées techniques uniquement :
--     aucun contenu, aucune donnée de l'enfant.
--     Lecture : parents de la famille et l'enfant lui-même (transparence).
--     Écriture : UNIQUEMENT par la RPC public.app_update_report (0063), appelée
--     par l'appareil ; aucun droit d'écriture direct pour personne.
--     Effacement : en cascade avec l'appareil (donc avec l'enfant et la famille).
--
-- ADDITIF et IDEMPOTENT (ré-exécutable).
-- =============================================================================

alter type app.command_type add value if not exists 'update_app';

create table if not exists public.app_update_status (
  device_id               uuid primary key references public.devices (id) on delete cascade,
  family_id               uuid not null references public.families (id) on delete cascade,
  child_id                uuid not null references public.children (id) on delete cascade,
  -- Version INSTALLÉE (BuildConfig.VERSION_CODE / VERSION_NAME de l'appareil).
  version_code            integer not null check (version_code between 1 and 2100000000),
  version_name            text check (version_name is null or char_length(version_name) <= 64),
  -- Version la plus récente publiée, telle que le téléphone l'a lue (null : jamais lue).
  available_version_code  integer check (available_version_code is null or available_version_code between 1 and 2100000000),
  available_version_name  text check (available_version_name is null or char_length(available_version_name) <= 64),
  -- Heure SERVEUR à laquelle le téléphone a signalé cette version disponible pour la
  -- première fois (calculée par la RPC, jamais fournie par le téléphone).
  available_since         timestamptz,
  state                   text not null check (state in (
                            'unknown', 'up_to_date', 'update_available', 'downloading', 'installing',
                            'needs_permission', 'pending_user_action', 'failed', 'incompatible', 'check_failed')),
  -- Raison courte (report, échec…) : code, jamais de texte libre.
  detail                  text check (detail is null or detail ~ '^[a-z][a-z0-9_]{0,63}$'),
  -- Dernière installation OBSERVÉE (passage à une version plus récente), heure serveur.
  installed_at            timestamptz,
  previous_version_code   integer,
  -- Alerte « en retard » : début du retard pour lequel elle a été levée, et quand
  -- (une alerte par franchissement du seuil d'une heure, au plus une par 24 h).
  alerted_since           timestamptz,
  alerted_at              timestamptz,
  reported_at             timestamptz not null default now(),
  created_at              timestamptz not null default now()
);
alter table public.app_update_status add column if not exists alerted_since timestamptz;
alter table public.app_update_status add column if not exists alerted_at timestamptz;
comment on table public.app_update_status is
  'LOT18 : état des mises à jour automatiques de l''app enfant, une ligne par appareil. Écrite uniquement par public.app_update_report (appareil). Lecture : parents de la famille et l''enfant.';
comment on column public.app_update_status.state is
  'LOT18 : unknown (pas encore de manifeste lu), up_to_date, update_available (nouvelle version, installation imminente ou reportée : voir detail), downloading, installing, needs_permission (« Installer des applis inconnues » non accordé), pending_user_action (Android demande un appui), failed (voir detail ; nouvel essai automatique), incompatible (APK installé signé par une autre clé, ex. version DEBUG : réinstaller la version release), check_failed (manifeste injoignable depuis longtemps).';
comment on column public.app_update_status.available_since is
  'LOT18 : heure serveur de la première annonce de available_version_code par le téléphone ; sert à l''alerte « en retard depuis plus d''une heure ».';

create index if not exists idx_app_update_status_family on public.app_update_status (family_id);
create index if not exists idx_app_update_status_child  on public.app_update_status (child_id);

alter table public.app_update_status enable row level security;
do $$ begin
  create policy app_update_status_select_parent on public.app_update_status
    for select to authenticated using (app.is_parent_of(family_id));
exception when duplicate_object then null; end $$;
-- Transparence : l'enfant lit l'état de SES appareils (jamais ceux d'un frère ou d'une sœur).
do $$ begin
  create policy app_update_status_select_child on public.app_update_status
    for select to authenticated using (coalesce(child_id = app.current_child_id(), false));
exception when duplicate_object then null; end $$;
-- Aucune policy INSERT / UPDATE / DELETE : écriture par la RPC (propriétaire).
revoke all on public.app_update_status from anon, authenticated;
grant select on public.app_update_status to authenticated;
