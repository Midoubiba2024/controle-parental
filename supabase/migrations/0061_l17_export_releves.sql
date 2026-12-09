-- =============================================================================
-- LOT 17 — REGISTRE D'EXPORT RGPD (décision d'architecture, même principe que
-- app.retention_rules du LOT 15).
--
-- Plusieurs lots ajoutent des données à l'export (public.export_child_data).
-- Redéfinir la fonction EN ENTIER dans chaque lot ferait perdre en production les
-- clés des autres (la dernière migration appliquée gagne). Désormais :
--   * public.export_child_data est redéfinie UNE DERNIÈRE FOIS ici : corps de 0051
--     + toutes les parties du registre app.rgpd_export_parts ;
--   * chaque lot n'ENREGISTRE que sa partie :
--       insert into app.rgpd_export_parts (key, fn, note)
--       values ('<clé>', 'app.export_<clé>', '<lot / contenu>')
--       on conflict (key) do update set fn = excluded.fn, note = excluded.note;
--   * contrat d'une partie : app.export_<clé>(p_child uuid) returns jsonb, STABLE,
--     SECURITY INVOKER (la RLS de l'appelant s'applique), search_path vide,
--     exécutable par authenticated seulement ; '[]'::jsonb si rien.
--   * chaque clé a son titre dans la version lisible de la console
--     (views.privacy.exportReadable.sections.<clé>, contrôlé par test:logic).
-- Parties du LOT 17 : report_settings (fréquence des relevés), device_report_state
-- (état des relevés par appareil).
-- ADDITIF, IDEMPOTENT. Dépend de 0051, 0057 et 0060.
-- =============================================================================

-- fn : nom QUALIFIÉ « schéma.fonction » en TEXTE (jamais un type reg* : pg_upgrade
-- refuse toute table utilisateur qui en contient, et une fonction supprimée y
-- laisserait un identifiant orphelin). Résolu à chaque export (to_regprocedure).
create table if not exists app.rgpd_export_parts (
  key  text primary key check (key ~ '^[a-z][a-z0-9_]{0,59}$'),
  fn   text not null,
  note text
);
-- Version de travail de ce lot (jamais installée en production) : colonne reg* → texte.
do $$ begin
  if (select a.atttypid from pg_attribute a
       where a.attrelid = 'app.rgpd_export_parts'::regclass and a.attname = 'fn') = 'regproc'::regtype then
    alter table app.rgpd_export_parts alter column fn type text using fn::text;
  end if;
end $$;

-- Rubriques de base de l'export (corps de 0051) : jamais reprises par une partie.
create or replace function app.rgpd_export_base_keys()
returns text[]
language sql immutable set search_path = ''
as $$
  select array['export_metadata', 'child', 'family', 'devices', 'consents', 'usage_daily', 'app_inventory', 'device_status', 'comm_events', 'access_policies', 'screen_time_limits', 'app_rules', 'child_schedules', 'commands', 'requests', 'time_grants', 'messages', 'location_settings', 'location_fixes', 'geofences', 'geofence_events', 'sos_events', 'safety_alerts', 'filter_policy', 'filter_rules', 'domain_events', 'filter_status', 'safety_signals', 'safety_settings', 'safety_status', 'privacy_pauses', 'audit_log', 'child_notices', 'device_push_tokens', 'schedules', 'schedule_windows', 'data_requests', 'parent_alerts']::text[];
$$;
revoke execute on function app.rgpd_export_base_keys() from public, anon, authenticated;

-- Contrôle À L'INSCRIPTION (une partie fautive ne doit jamais couper l'export de
-- toutes les familles à l'exécution) : clé hors rubriques de base ; fonction
-- existante « schéma.fonction(uuid) », renvoyant jsonb, STABLE, SECURITY INVOKER.
-- Le nom est enregistré sous sa forme qualifiée canonique.
create or replace function app.rgpd_export_parts_check()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_proc regprocedure;
  v_def  record;
begin
  if new.key = any (app.rgpd_export_base_keys()) then
    raise exception 'rgpd_export_parts : la clé % est une rubrique de base de l''export', new.key
      using errcode = '23514';
  end if;
  v_proc := to_regprocedure(new.fn || '(uuid)');
  if v_proc is null then
    raise exception 'rgpd_export_parts : fonction %(uuid) introuvable', new.fn using errcode = '42883';
  end if;
  select p.prosecdef, p.provolatile, p.prorettype, p.pronargs into v_def
    from pg_catalog.pg_proc p where p.oid = v_proc;
  if v_def.prosecdef or v_def.provolatile <> 's' or v_def.prorettype <> 'jsonb'::regtype or v_def.pronargs <> 1 then
    raise exception 'rgpd_export_parts : % doit être STABLE, SECURITY INVOKER, (uuid) → jsonb', new.fn
      using errcode = '23514';
  end if;
  new.fn := v_proc::regproc::text;
  return new;
end;
$$;
revoke execute on function app.rgpd_export_parts_check() from public, anon, authenticated;
create or replace trigger trg_rgpd_export_parts_check
  before insert or update on app.rgpd_export_parts
  for each row execute function app.rgpd_export_parts_check();
alter table app.rgpd_export_parts enable row level security;
revoke all on table app.rgpd_export_parts from public, anon, authenticated;
comment on table app.rgpd_export_parts is
  'LOT17 : registre des parties de l''export RGPD (clé → fonction app.export_<clé>(uuid) returns jsonb, SECURITY INVOKER). Écrit par les migrations uniquement.';

-- Lecture du registre par l'export (SECURITY INVOKER : l'appelant n'a aucun droit
-- sur la table) : clé et fonction seulement, dans l'ordre des clés.
create or replace function app.rgpd_export_part_list()
returns table (key text, fn text)
language sql stable security definer set search_path = ''
as $$
  select r.key, r.fn from app.rgpd_export_parts r order by r.key;
$$;
revoke execute on function app.rgpd_export_part_list() from public, anon;
grant  execute on function app.rgpd_export_part_list() to authenticated;

-- --- Parties du LOT 17 -------------------------------------------------------------
create or replace function app.export_report_settings(p_child uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.report_settings t where t.child_id = p_child;
$$;
revoke execute on function app.export_report_settings(uuid) from public, anon;
grant  execute on function app.export_report_settings(uuid) to authenticated;

create or replace function app.export_device_report_state(p_child uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.device_report_state t where t.child_id = p_child;
$$;
revoke execute on function app.export_device_report_state(uuid) from public, anon;
grant  execute on function app.export_device_report_state(uuid) to authenticated;

insert into app.rgpd_export_parts (key, fn, note) values
  ('report_settings', 'app.export_report_settings', 'LOT 17 : fréquence des relevés choisie par le parent'),
  ('device_report_state', 'app.export_device_report_state', 'LOT 17 : état des relevés par appareil (fréquence appliquée, dernier relevé, autorisations déjà accordées)')
on conflict (key) do update set fn = excluded.fn, note = excluded.note;

-- --- Index des clés étrangères des tables du lot (revue N3) ---------------------------
create index if not exists idx_report_settings_updated_by on public.report_settings (updated_by);
create index if not exists idx_device_report_state_family on public.device_report_state (family_id);

-- --- Position périodique : cadence APPLIQUÉE accusée par l'appareil (revue N5) -------
-- Une appli d'avant le LOT 17 applique au moins 300 s et n'accuse rien : la console
-- affiche « en attente d'application » tant que l'accusé ne correspond pas au réglage.
alter table public.device_report_state add column if not exists applied_location_interval_sec integer;
alter table public.device_report_state add column if not exists applied_location_at timestamptz;
do $$ begin
  alter table public.device_report_state
    add constraint device_report_state_location_bounds
    check (applied_location_interval_sec is null or applied_location_interval_sec between 60 and 21600);
exception when duplicate_object then null; end $$;

create or replace function public.device_location_ack(p_device uuid, p_interval_sec integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_dev public.devices;
begin
  if p_device is null or not app.device_belongs_to_current_child(p_device) then
    raise exception 'position : appareil inconnu ou retiré' using errcode = '42501';
  end if;
  if p_interval_sec is null or p_interval_sec not between 60 and 21600 then
    raise exception 'position : cadence invalide (60 à 21600 s)' using errcode = '22023';
  end if;
  select * into v_dev from public.devices d where d.id = p_device;
  insert into public.device_report_state as s (device_id, family_id, child_id, applied_location_interval_sec, applied_location_at)
  values (p_device, v_dev.family_id, v_dev.child_id, p_interval_sec, now())
  on conflict (device_id) do update set
    applied_location_at = case when s.applied_location_interval_sec is distinct from excluded.applied_location_interval_sec
                               then now() else coalesce(s.applied_location_at, now()) end,
    applied_location_interval_sec = excluded.applied_location_interval_sec,
    updated_at = now();
  return jsonb_build_object('applied_location_interval_sec', p_interval_sec);
end;
$$;
revoke execute on function public.device_location_ack(uuid, integer) from public, anon;
grant  execute on function public.device_location_ack(uuid, integer) to authenticated;

-- --- Export : corps de 0051 + registre ---------------------------------------------
create or replace function public.export_child_data(p_child_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_family uuid;
  v_out    jsonb;
  v_part   jsonb;
  v_proc   regprocedure;
  p        record;
begin
  select c.family_id into v_family from public.children c where c.id = p_child_id;
  if v_family is null then
    raise exception 'enfant introuvable';
  end if;
  if not app.is_parent_of(v_family) then
    raise exception 'accès refusé : autorité parentale requise sur cette famille';
  end if;

  v_out := jsonb_build_object(
    'export_metadata', jsonb_build_object(
      'exported_at', now(),
      'child_id',    p_child_id,
      'family_id',   v_family,
      'format',      'rgpd-access-v2',
      'scope',       'Toutes les données de l''enfant (métadonnées et agrégats ; aucun contenu de tiers — voir docs/02-CONFORMITE.md).'
    ),
    'child',             (select to_jsonb(t) from public.children t where t.id = p_child_id),
    'family',            (select to_jsonb(t) from public.families t where t.id = v_family),
    'devices',           (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.devices t where t.child_id = p_child_id),
    'consents',          (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.consents t where t.child_id = p_child_id),
    'usage_daily',       (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.usage_daily t where t.child_id = p_child_id),
    'app_inventory',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.app_inventory t where t.child_id = p_child_id),
    'device_status',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.device_status t where t.child_id = p_child_id),
    'comm_events',       (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.comm_events t where t.child_id = p_child_id),
    'access_policies',   (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.access_policies t where t.child_id = p_child_id),
    'screen_time_limits',(select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.screen_time_limits t where t.child_id = p_child_id),
    'app_rules',         (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.app_rules t where t.child_id = p_child_id),
    'child_schedules',   (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.child_schedules t where t.child_id = p_child_id),
    'commands',          (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.commands t where t.child_id = p_child_id),
    'requests',          (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.requests t where t.child_id = p_child_id),
    'time_grants',       (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.time_grants t where t.child_id = p_child_id),
    'messages',          (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.messages t where t.child_id = p_child_id),
    'location_settings', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.location_settings t where t.child_id = p_child_id),
    'location_fixes',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.location_fixes t where t.child_id = p_child_id),
    'geofences',         (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.geofences t where t.child_id = p_child_id),
    'geofence_events',   (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.geofence_events t where t.child_id = p_child_id),
    'sos_events',        (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.sos_events t where t.child_id = p_child_id),
    'safety_alerts',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.safety_alerts t where t.child_id = p_child_id),
    'filter_policy',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.filter_policy t where t.child_id = p_child_id),
    'filter_rules',      (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.filter_rules t where t.child_id = p_child_id),
    'domain_events',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.domain_events t where t.child_id = p_child_id),
    'filter_status',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.filter_status t where t.child_id = p_child_id),
    'safety_signals',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.safety_signals t where t.child_id = p_child_id),
    'safety_settings',   (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.safety_settings t where t.child_id = p_child_id),
    'safety_status',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.safety_status t where t.child_id = p_child_id),
    'privacy_pauses',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.privacy_pauses t where t.child_id = p_child_id),
    'audit_log',         (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.audit_log t where t.subject_child_id = p_child_id)
  ) || jsonb_build_object(
    'child_notices',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.child_notices t where t.child_id = p_child_id),
    -- Jetons de notification des appareils de l'enfant (identifiants techniques).
    'device_push_tokens',(select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.device_push_tokens t
                           where t.device_id in (select d.id from public.devices d where d.child_id = p_child_id)),
    -- Plannings horaires attribués à l'enfant (réutilisables, au niveau famille).
    'schedules',         (select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from public.schedules s
                           where s.id in (select cs.schedule_id from public.child_schedules cs where cs.child_id = p_child_id)),
    'schedule_windows',  (select coalesce(jsonb_agg(to_jsonb(w)), '[]'::jsonb) from public.schedule_windows w
                           where w.schedule_id in (select cs.schedule_id from public.child_schedules cs where cs.child_id = p_child_id)),
    'data_requests',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.data_requests t where t.child_id = p_child_id),
    -- Alertes envoyées aux parents au sujet de l'enfant (LOT 14).
    'parent_alerts',     app.export_child_alerts(p_child_id)
  );

  -- Parties enregistrées par les lots (registre app.rgpd_export_parts, LOT 17) :
  -- une clé déjà présente fait échouer l'export (jamais d'écrasement silencieux) ;
  -- une partie en erreur aussi (jamais d'export incomplet en silence).
  for p in select r.key, r.fn from app.rgpd_export_part_list() r loop
    if v_out ? p.key then
      raise exception 'rgpd_export_parts : clé % déjà présente', p.key;
    end if;
    v_proc := to_regprocedure(p.fn || '(uuid)');
    if v_proc is null then
      raise exception 'rgpd_export_parts : fonction %(uuid) introuvable pour la clé %', p.fn, p.key;
    end if;
    execute format('select %s($1)', v_proc::regproc::text) using p_child_id into v_part;
    v_out := v_out || jsonb_build_object(p.key, coalesce(v_part, '[]'::jsonb));
  end loop;

  -- Journalise l'accès (transparence K3 — visible de l'enfant dans « mes données »).
  perform app.audit(v_family, 'rgpd.export', p_child_id, 'children', p_child_id,
                     jsonb_build_object('via', 'export_child_data'));

  return v_out;
end;
$$;

revoke execute on function public.export_child_data(uuid) from public, anon;
grant execute on function public.export_child_data(uuid) to authenticated;

-- --- LOT 15 : nouvelles tables du LOT 17 soumises aux mêmes règles (double
-- authentification, cohérence famille ↔ enfant) — dernière migration du lot.
do $$ begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
