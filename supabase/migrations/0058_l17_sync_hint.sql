-- =============================================================================
-- LOT 17 (2/3) — Signal léger « règles modifiées » + réglages de cadence, relu
-- par le téléphone à CHAQUE relève des commandes (~15 s, écran allumé ou non).
--
-- Avant : les règles étaient resynchronisées toutes les ~1 min écran allumé et
-- ~5 min sinon. Désormais, toute modification par le parent d'une table lue par
-- le moteur de règles ou la localisation incrémente un compteur PAR ENFANT
-- (app.child_sync_state) ; le téléphone lit ce compteur avec la RPC
-- public.device_sync_hint (une petite requête, sans contenu) et resynchronise
-- aussitôt s'il a changé : règles appliquées en moins de 15 s.
--
-- La même réponse porte la fréquence des relevés choisie par le parent (0057),
-- appliquée elle aussi en moins de 15 s.
--
-- Tables suivies (écriture par le parent) :
--   par enfant  : access_policies, screen_time_limits, app_rules, child_schedules,
--                 time_grants, location_settings, geofences, report_settings ;
--   par famille : schedules (tous les enfants de la famille) ;
--   par planning: schedule_windows (→ schedules.family_id).
--
-- ADDITIF, IDEMPOTENT.
-- =============================================================================

create table if not exists app.child_sync_state (
  child_id       uuid primary key references public.children (id) on delete cascade,
  rules_version  bigint not null default 0,
  changed_at     timestamptz not null default now()
);
comment on table app.child_sync_state is
  'LOT17 : compteur de modifications des règles par enfant (signal léger lu par device_sync_hint). Aucun contenu.';
alter table app.child_sync_state enable row level security;
revoke all on app.child_sync_state from public, anon, authenticated;

-- Incrémente le compteur d'un enfant. Enfant en cours de suppression (cascade) :
-- rien n'est écrit (la ligne disparaîtrait de toute façon avec lui).
create or replace function app.bump_child_sync(p_child uuid)
returns void
language sql security definer set search_path = ''
as $$
  insert into app.child_sync_state as s (child_id, rules_version, changed_at)
  select p_child, 1, now()
   where p_child is not null
     and exists (select 1 from public.children c where c.id = p_child)
  on conflict (child_id) do update
    set rules_version = s.rules_version + 1, changed_at = now();
$$;
revoke execute on function app.bump_child_sync(uuid) from public, anon, authenticated;

-- Déclencheur générique. TG_ARGV[0] : 'child' (colonne child_id), 'family'
-- (colonne family_id → tous ses enfants), 'schedule' (colonne schedule_id →
-- famille du planning → tous ses enfants). Ancienne ET nouvelle ligne : un
-- déplacement d'un enfant à l'autre prévient les deux.
create or replace function app.trg_bump_child_sync()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_rows  jsonb[];
  v_row   jsonb;
  v_child uuid;
  v_fam   uuid;
begin
  if tg_op in ('UPDATE', 'DELETE') then v_rows := v_rows || to_jsonb(old); end if;
  if tg_op in ('UPDATE', 'INSERT') then v_rows := v_rows || to_jsonb(new); end if;
  foreach v_row in array v_rows loop
    if tg_argv[0] = 'child' then
      perform app.bump_child_sync((v_row ->> 'child_id')::uuid);
    else
      if tg_argv[0] = 'family' then
        v_fam := (v_row ->> 'family_id')::uuid;
      else
        select s.family_id into v_fam from public.schedules s where s.id = (v_row ->> 'schedule_id')::uuid;
      end if;
      for v_child in select c.id from public.children c where c.family_id = v_fam loop
        perform app.bump_child_sync(v_child);
      end loop;
    end if;
  end loop;
  return null;
end;
$$;
revoke execute on function app.trg_bump_child_sync() from public, anon, authenticated;

do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('access_policies', 'child'), ('screen_time_limits', 'child'), ('app_rules', 'child'),
      ('child_schedules', 'child'), ('time_grants', 'child'), ('location_settings', 'child'),
      ('geofences', 'child'), ('report_settings', 'child'),
      ('schedules', 'family'), ('schedule_windows', 'schedule')
    ) as v(tbl, mode)
  loop
    if to_regclass('public.' || r.tbl) is not null then
      execute format(
        'create or replace trigger trg_l17_sync_bump after insert or update or delete on public.%I
           for each row execute function app.trg_bump_child_sync(%L)', r.tbl, r.mode);
    end if;
  end loop;
end $$;

-- --- RPC de l'appareil -----------------------------------------------------------
-- Réponse : { rules_version, report_interval_min }. rules_version = 0 tant
-- qu'aucune règle n'a été modifiée depuis cette migration ; report_interval_min =
-- 15 sans réglage. Appareil inconnu, retiré ou d'un autre enfant : 42501.
create or replace function public.device_sync_hint(p_device uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_child   uuid;
  v_version bigint;
  v_minutes integer;
begin
  if p_device is null or not app.device_belongs_to_current_child(p_device) then
    raise exception 'synchro : appareil inconnu ou retiré' using errcode = '42501';
  end if;
  select d.child_id into v_child from public.devices d where d.id = p_device;
  select s.rules_version into v_version from app.child_sync_state s where s.child_id = v_child;
  select r.interval_min into v_minutes from public.report_settings r where r.child_id = v_child;
  return jsonb_build_object(
    'rules_version', coalesce(v_version, 0),
    'report_interval_min', coalesce(v_minutes, 15)
  );
end;
$$;
revoke execute on function public.device_sync_hint(uuid) from public, anon;
grant  execute on function public.device_sync_hint(uuid) to authenticated;

comment on function public.device_sync_hint(uuid) is
  'LOT17 : signal léger relu par l''appareil à chaque relève des commandes (~15 s) : version des règles de l''enfant et fréquence des relevés.';
