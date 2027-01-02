-- AP-3 B. Le fuseau commun sert aussi au résumé. Verrouiller les noms IANA
-- pour ne pas dépendre du fuseau de la connexion ou du navigateur.
alter table public.families add column if not exists time_zone text not null default 'Europe/Paris';
create or replace function app.validate_family_zone() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (select from pg_timezone_names where name=new.time_zone and
      (name='UTC' or name like '%/%') and name not like 'posix/%' and name not like 'right/%')
    then raise invalid_parameter_value; end if;
  return new;
end $$;
create or replace trigger validate_family_zone before insert or update of time_zone on public.families
  for each row execute function app.validate_family_zone();

-- Une seule occurrence, aucun changement des plannings partagés.
create table if not exists public.evening_exceptions (
  child_id uuid primary key references public.children(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  assignment_id uuid not null references public.child_schedules(id) on delete cascade,
  window_id uuid not null references public.schedule_windows(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  time_zone text not null,
  note text check (char_length(note) between 1 and 160),
  check (starts_at < ends_at)
);
alter table public.evening_exceptions enable row level security;
revoke all on public.evening_exceptions from public, anon, authenticated;
grant select on public.evening_exceptions to authenticated;
drop policy if exists mfa_required on public.evening_exceptions;
create policy mfa_required on public.evening_exceptions as restrictive for all to authenticated
  using ((select app.mfa_ok())) with check ((select app.mfa_ok()));
drop policy if exists evening_read on public.evening_exceptions;
create policy evening_read on public.evening_exceptions for select to authenticated
  using (ends_at>now() and (app.is_parent_of(family_id) or child_id=app.current_child_id()));
create or replace trigger trg_l17_sync_bump after insert or update or delete on public.evening_exceptions
  for each row execute function app.trg_bump_child_sync('child');
create or replace trigger wake_on_evening after insert or update or delete on public.evening_exceptions
  for each row execute function app.trg_child_wake_on_policy_change();

-- Heure murale demandée : les heures absentes sont décalées du saut, les
-- heures doubles utilisent la seconde occurrence (AT TIME ZONE). Un délai
-- en minutes est une durée réelle, même lors d'un changement d'heure.
create or replace function app.evening_bounds(p_now timestamptz, zone_name text,
  mask int, lo int, hi int, until_minute int, delay_minutes int, lift boolean)
returns table(starts_at timestamptz,ends_at timestamptz)
language plpgsql stable set search_path = '' as $$
declare
  local_now timestamp:=p_now at time zone zone_name;
  evening date:=local_now::date;
  deadline timestamptz;
begin
  if num_nonnulls(until_minute,delay_minutes,nullif(lift,false))<>1
     or until_minute not between 0 and 1439 or delay_minutes not between 1 and 1440
     or lo>=1440 then raise invalid_parameter_value; end if;
  -- Après minuit, privilégier la nuit déjà commencée si elle se poursuit.
  if hi<=lo and local_now<evening+make_interval(mins=>hi)
     and (mask & (1<<extract(dow from evening-1)::int))<>0 then evening:=evening-1; end if;
  if (mask & (1<<extract(dow from evening)::int))=0 then raise invalid_parameter_value; end if;
  starts_at:=(evening+make_interval(mins=>lo)) at time zone zone_name;
  deadline:=(evening+make_interval(days=>(hi<=lo)::int,mins=>hi)) at time zone zone_name;
  ends_at:=case when lift then deadline
    when delay_minutes is not null then starts_at+make_interval(mins=>delay_minutes)
    else (evening+make_interval(days=>(until_minute<lo)::int,mins=>until_minute)) at time zone zone_name end;
  if ends_at<=greatest(starts_at,p_now) or ends_at>deadline then raise invalid_parameter_value; end if;
  return next;
end $$;
revoke execute on function app.evening_bounds(timestamptz,text,int,int,int,int,int,boolean) from public, anon, authenticated;

-- Un seul appel transactionnel pour la fratrie. Un parent ne peut choisir
-- ni la date, ni une fenêtre étrangère, ni avancer un blocage.
create or replace function public.set_evening(p_family uuid,p_targets jsonb,p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  target record; slot record; bounds record; zone_name text;
begin
  if not app.is_parent_of(p_family) then raise insufficient_privilege; end if;
  if jsonb_typeof(p_targets) is distinct from 'array' or jsonb_array_length(p_targets)=0
     or (select count(distinct t->>'child_id') from jsonb_array_elements(p_targets) t)
        <>jsonb_array_length(p_targets) then raise invalid_parameter_value; end if;
  select time_zone into strict zone_name from public.families where id=p_family;
  for target in select * from jsonb_to_recordset(p_targets)
    as x(child_id uuid,window_id uuid,until_minute int,delay_minutes int,lift boolean) order by child_id
  loop
    select cs.id, w.dow_mask,w.start_minute,w.end_minute into slot
      from public.child_schedules cs join public.children c on c.id=cs.child_id
      join public.schedules s on s.id=cs.schedule_id join public.schedule_windows w on w.schedule_id=s.id
      where cs.family_id=p_family and c.family_id=p_family and s.family_id=p_family
        and cs.child_id=target.child_id and cs.enabled and w.id=target.window_id
        and s.kind in ('downtime','blocked','school') for share;
    if not found then raise insufficient_privilege; end if;
    select * into strict bounds from app.evening_bounds(now(),zone_name,slot.dow_mask,slot.start_minute,
      slot.end_minute,target.until_minute,target.delay_minutes,target.lift);
    insert into public.evening_exceptions(child_id,family_id,assignment_id,window_id,starts_at,ends_at,time_zone,note)
      values(target.child_id,p_family,slot.id,target.window_id,bounds.starts_at,bounds.ends_at,zone_name,nullif(btrim(p_note),''))
      on conflict(child_id) do update set assignment_id=excluded.assignment_id,window_id=excluded.window_id,
        starts_at=excluded.starts_at,ends_at=excluded.ends_at,time_zone=excluded.time_zone,note=excluded.note;
  end loop;
end $$;

create or replace function public.cancel_evening(p_family uuid,p_children uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_parent_of(p_family) or exists (select from unnest(p_children) x
      where not exists(select from public.children where id=x and family_id=p_family)) then
    raise insufficient_privilege;
  end if;
  delete from public.evening_exceptions where family_id=p_family and child_id=any(p_children);
end $$;
revoke execute on function public.set_evening(uuid,jsonb,text), public.cancel_evening(uuid,uuid[]) from public, anon;
grant execute on function public.set_evening(uuid,jsonb,text), public.cancel_evening(uuid,uuid[]) to authenticated;

create or replace function app.export_evening(p_child uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(e)),'[]'::jsonb) from public.evening_exceptions e where e.child_id=p_child;
$$;
revoke execute on function app.export_evening(uuid) from public, anon;
grant execute on function app.export_evening(uuid) to authenticated;
insert into app.rgpd_export_parts(key,fn,note) values
 ('evening_exceptions','app.export_evening','Exception du soir et mot du parent')
on conflict (key) do update set fn=excluded.fn,note=excluded.note;
