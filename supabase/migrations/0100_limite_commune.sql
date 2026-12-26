-- =============================================================================
-- Limite de temps commune à tous les appareils d'un enfant (idée 4).
--
-- Avant : chaque appareil ne comptait que son propre temps. Avec un téléphone et une
-- tablette, « 2 h par jour » en donnait 4.
--
-- 1. access_policies.shared_limit : compter ensemble (vrai par défaut, le plus protecteur ;
--    sans effet pour un enfant qui n'a qu'un appareil). Réglable par le parent.
-- 2. app.device_day_usage : pour la journée, le temps DÉJÀ COMPTÉ par le moteur de règles de
--    chaque appareil (total, par catégorie, et pour les seules applications qui ont une
--    limite). Rien de nouveau n'est collecté : ce sont des sommes du temps d'écran déjà
--    relevé (usage_daily). Schéma non exposé, gardé deux jours, effacé avec l'appareil,
--    jamais écrit si la limite n'est pas commune ou si l'enfant n'a qu'un appareil.
-- 3. public.usage_share : l'appareil dépose le sien et reçoit la somme des autres.
-- ADDITIF, ré-exécutable.
-- =============================================================================

alter table public.access_policies add column if not exists shared_limit boolean not null default true;
comment on column public.access_policies.shared_limit is
  'Limites de temps communes à tous les appareils de l''enfant (sinon : chacun les siennes).';

create table if not exists app.device_day_usage (
  device_id   uuid not null references public.devices (id) on delete cascade,
  child_id    uuid not null references public.children (id) on delete cascade,
  day         date not null,                         -- jour LOCAL de l'appareil
  counted_ms  bigint not null check (counted_ms between 0 and 90000000),   -- 25 h : changement d'heure
  by_category jsonb not null default '{}'::jsonb,
  by_app      jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  primary key (device_id, day)
);
create index if not exists idx_device_day_usage_child on app.device_day_usage (child_id, day);
alter table app.device_day_usage enable row level security;   -- aucune policy : fonctions seulement
revoke all on app.device_day_usage from public, anon, authenticated;

-- { nom : millisecondes } : objet borné, valeurs entières plausibles.
create or replace function app.valid_usage_map(p jsonb, p_max integer)
returns boolean
language sql immutable set search_path = ''
as $$
  select case when p is null or jsonb_typeof(p) <> 'object' then false else
    (select count(*) <= p_max and coalesce(bool_and(
        char_length(e.key) between 1 and 255 and jsonb_typeof(e.value) = 'number'
        and e.value::text ~ '^[0-9]{1,8}$' and e.value::text::bigint <= 90000000), true)
       from jsonb_each(p) e) end;
$$;
revoke execute on function app.valid_usage_map(jsonb, integer) from public, anon, authenticated;

create or replace function public.usage_share(
  p_device uuid, p_day date, p_counted_ms bigint, p_by_category jsonb default '{}', p_by_app jsonb default '{}'
) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_child  uuid;
  v_shared boolean;
  v_others integer;
  v_ms     bigint;
  v_cat    jsonb;
  v_app    jsonb;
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

  delete from app.device_day_usage u where u.day < current_date - 2;
  if not v_shared or v_others = 0 then
    delete from app.device_day_usage u where u.child_id = v_child;
    return jsonb_build_object('shared', false, 'others', v_others);
  end if;

  insert into app.device_day_usage (device_id, child_id, day, counted_ms, by_category, by_app)
  values (p_device, v_child, p_day, p_counted_ms, p_by_category, p_by_app)
  on conflict (device_id, day) do update
    set counted_ms = excluded.counted_ms, by_category = excluded.by_category, by_app = excluded.by_app, updated_at = now();

  select coalesce(sum(u.counted_ms), 0),
         (select coalesce(jsonb_object_agg(s.key, s.ms), '{}') from (
            select e.key, sum(e.value::bigint) as ms from app.device_day_usage u2
              join public.devices d2 on d2.id = u2.device_id and d2.revoked_at is null
              cross join lateral jsonb_each_text(u2.by_category) e
             where u2.child_id = v_child and u2.day = p_day and u2.device_id <> p_device group by e.key) s),
         (select coalesce(jsonb_object_agg(s.key, s.ms), '{}') from (
            select e.key, sum(e.value::bigint) as ms from app.device_day_usage u2
              join public.devices d2 on d2.id = u2.device_id and d2.revoked_at is null
              cross join lateral jsonb_each_text(u2.by_app) e
             where u2.child_id = v_child and u2.day = p_day and u2.device_id <> p_device group by e.key) s)
    into v_ms, v_cat, v_app
    from app.device_day_usage u
    join public.devices d on d.id = u.device_id and d.revoked_at is null
   where u.child_id = v_child and u.day = p_day and u.device_id <> p_device;

  return jsonb_build_object('shared', true, 'others', v_others, 'counted_ms', v_ms, 'by_category', v_cat, 'by_app', v_app);
end;
$$;
revoke execute on function public.usage_share(uuid, date, bigint, jsonb, jsonb) from public, anon;
grant  execute on function public.usage_share(uuid, date, bigint, jsonb, jsonb) to authenticated;
comment on function public.usage_share(uuid, date, bigint, jsonb, jsonb) is
  'Limite commune : l''appareil dépose son temps compté du jour et reçoit la somme de ses autres appareils.';
