-- =============================================================================
-- Limite du jour : le temps déjà relevé avant un nouvel appairage compte aussi.
--
-- Avant : un téléphone appairé de nouveau dans la journée (réinstallation, changement
-- d'application) repartait de zéro, alors que la console additionnait toute la journée de
-- l'enfant. Les deux applications se contredisaient, et la limite du jour recommençait.
--
-- usage_share ajoute la somme du jour des appareils RETIRÉS de l'enfant. Cette somme vient de
-- usage_daily, avec la même règle que la console (dailyUsage, apps/parent-web/src/lib/rules.ts) :
-- les deux affichent donc le même temps. Rien de nouveau n'est collecté ni gardé, et le
-- téléphone ne lit toujours rien d'avant son appairage : il reçoit une somme du serveur.
-- Limite par appareil (shared_limit = false) : rien ne change.
-- ADDITIF, ré-exécutable.
-- =============================================================================

-- Fonctions du téléphone hors du temps d'écran : mêmes paquets que SystemExemptions.kt et que
-- NOT_COUNTED_SYSTEM_PACKAGES de la console (écart vérifié : scripts/check-exemptions.mjs).
create or replace function app.not_counted_package(p_package text)
returns boolean
language sql immutable set search_path = ''
as $$
  select p_package = any (array[
    'fr.controleparental.child',
    'fr.coconfamilial.enfant',
    'android',
    'com.android.systemui',
    'com.android.packageinstaller',
    'com.google.android.packageinstaller',
    'com.android.permissioncontroller',
    'com.google.android.permissioncontroller',
    'com.android.dialer',
    'com.google.android.dialer',
    'com.samsung.android.dialer',
    'com.android.phone',
    'com.android.server.telecom',
    'com.android.emergency',
    'com.android.incallui',
    'com.samsung.android.incallui',
    'com.google.android.apps.safetyhub'
  ]);
$$;
revoke execute on function app.not_counted_package(text) from public, anon, authenticated;

-- Temps COMPTÉ du jour sur les appareils retirés de l'enfant, par application.
create or replace function app.earlier_usage(p_child uuid, p_day date, p_device uuid)
returns table (device_id uuid, package_name text, category text, action text, ms bigint)
language sql stable set search_path = ''
as $$
  select u.device_id, u.package_name, u.category, a.action, u.total_foreground_ms
    from public.usage_daily u
    join public.devices d on d.id = u.device_id and d.revoked_at is not null
    left join lateral (select r.action::text as action from public.app_rules r
                        where r.child_id = p_child and r.target_type = 'package' and r.target_value = u.package_name) a on true
   where u.child_id = p_child and u.day = p_day and u.device_id <> p_device and u.total_foreground_ms > 0
     and not app.not_counted_package(u.package_name)
     and a.action is distinct from 'always_allow'
     -- « Toujours autoriser » une catégorie, sauf règle « Bloquer » ou « Limiter » de l'application.
     and (a.action in ('block', 'limit') or not exists (
           select 1 from public.app_rules c where c.child_id = p_child and c.target_type = 'category'
              and c.target_value = u.category and c.action = 'always_allow'));
$$;
revoke execute on function app.earlier_usage(uuid, date, uuid) from public, anon, authenticated;

-- Réponse : comme avant. En plus, seulement si un appareil retiré a servi aujourd'hui :
--   earlier_ms = part de counted_ms relevée avant le nouvel appairage ;
--   active     = autres appareils encore appairés (others compte aussi les appareils retirés).
create or replace function public.usage_share(
  p_device uuid, p_day date, p_counted_ms bigint, p_by_category jsonb default '{}', p_by_app jsonb default '{}'
) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_child   uuid;
  v_shared  boolean;
  v_others  integer;
  v_earlier integer := 0;
  v_past    bigint := 0;
  v_ms      bigint;
  v_cat     jsonb;
  v_app     jsonb;
  v_reply   jsonb;
begin
  if p_device is null or not app.device_belongs_to_current_child(p_device) then
    raise exception 'temps commun : appareil inconnu ou retiré' using errcode = '42501';
  end if;
  if p_day is null or p_day not between current_date - 1 and current_date + 1
     or p_counted_ms is null or p_counted_ms not between 0 and 90000000
     or not app.valid_usage_map(p_by_category, 40) or not app.valid_usage_map(p_by_app, 300) then
    raise exception 'temps commun : valeurs invalides' using errcode = '22023';
  end if;
  select d.child_id into v_child from public.devices d where d.id = p_device;
  select coalesce((select p.shared_limit from public.access_policies p where p.child_id = v_child), true) into v_shared;
  select count(*) into v_others from public.devices d
   where d.child_id = v_child and d.id <> p_device and d.revoked_at is null;
  if v_shared then
    select count(distinct e.device_id), coalesce(sum(e.ms), 0) into v_earlier, v_past
      from app.earlier_usage(v_child, p_day, p_device) e;
  end if;

  delete from app.device_day_usage u where u.day < current_date - 2;
  if not v_shared or v_others = 0 then
    delete from app.device_day_usage u where u.child_id = v_child;
    if v_earlier = 0 then
      return jsonb_build_object('shared', false, 'others', v_others);
    end if;
  else
    insert into app.device_day_usage (device_id, child_id, day, counted_ms, by_category, by_app)
    values (p_device, v_child, p_day, p_counted_ms, p_by_category, p_by_app)
    on conflict (device_id, day) do update
      set counted_ms = excluded.counted_ms, by_category = excluded.by_category, by_app = excluded.by_app, updated_at = now();
  end if;

  with autres as (
    select u.counted_ms, u.by_category, u.by_app from app.device_day_usage u
      join public.devices d on d.id = u.device_id and d.revoked_at is null
     where u.child_id = v_child and u.day = p_day and u.device_id <> p_device
  ), avant as (
    select * from app.earlier_usage(v_child, p_day, p_device)
  ), categories as (
    select e.key, e.value::bigint as ms from autres, lateral jsonb_each_text(autres.by_category) e
    union all
    -- Une application « Autoriser » échappe aux règles de sa catégorie (QuotaUsage.kt).
    select a.category, a.ms from avant a where a.category is not null and a.action is distinct from 'allow'
  ), applis as (
    select e.key, e.value::bigint as ms from autres, lateral jsonb_each_text(autres.by_app) e
    union all
    select a.package_name, a.ms from avant a where a.action = 'limit'
  )
  select coalesce((select sum(autres.counted_ms) from autres), 0) + v_past,
         (select coalesce(jsonb_object_agg(s.key, s.ms), '{}') from (select c.key, sum(c.ms) as ms from categories c group by c.key) s),
         (select coalesce(jsonb_object_agg(s.key, s.ms), '{}') from (select c.key, sum(c.ms) as ms from applis c group by c.key) s)
    into v_ms, v_cat, v_app;

  v_reply := jsonb_build_object('shared', true, 'others', v_others + v_earlier, 'counted_ms', v_ms, 'by_category', v_cat, 'by_app', v_app);
  if v_earlier > 0 then
    v_reply := v_reply || jsonb_build_object('active', v_others, 'earlier_ms', v_past);
  end if;
  return v_reply;
end;
$$;
revoke execute on function public.usage_share(uuid, date, bigint, jsonb, jsonb) from public, anon;
grant  execute on function public.usage_share(uuid, date, bigint, jsonb, jsonb) to authenticated;
comment on function public.usage_share(uuid, date, bigint, jsonb, jsonb) is
  'Limite commune : l''appareil dépose son temps compté du jour et reçoit la somme de ses autres appareils, y compris ceux retirés aujourd''hui.';
