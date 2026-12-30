-- E2. L'appareil n'envoie que des codes. Le serveur fixe l'identité, l'ordre
-- d'arrivée et les durées. Une ligne d'ouverture et une de retour par épisode.
create table if not exists public.filter_state_events (
  device_id uuid not null references public.devices on delete cascade,
  event_id uuid not null,
  family_id uuid not null references public.families on delete cascade,
  child_id uuid not null references public.children on delete cascade,
  seq bigint check (seq > 0), -- NULL pour les versions sans séquence (530)
  episode_id uuid not null,
  state text not null check (state in ('interrupted','paused','active')),
  reason text not null check (reason in ('unspecified','revoked','other_vpn','private_dns',
    'upstream_unreachable','unstable_loop','parent_pause','restart','update')),
  certainty text not null check (certainty in ('observed','possible','unknown')),
  recovery text check (recovery in ('automatic','manual','unknown')),
  observed_at timestamptz,
  received_at timestamptz not null default clock_timestamp(),
  duration_seconds bigint check (duration_seconds >= 0),
  alerted boolean not null default false,
  primary key(device_id,event_id),
  unique(device_id,seq)
);
-- Une fin observée n'est retenue qu'avec un début observé valide.
-- Conserver séparément les deux réceptions pour le délai de l'alerte.
alter table public.filter_state_events
  add column if not exists observed_end_at timestamptz,
  add column if not exists received_end_at timestamptz;
create unique index if not exists filter_open_episode on public.filter_state_events(device_id)
  where duration_seconds is null;
create index if not exists filter_events_child on public.filter_state_events(child_id,received_at desc);
create index if not exists filter_events_family on public.filter_state_events(family_id,received_at desc);
create index if not exists filter_events_age on public.filter_state_events(received_at);
alter table public.filter_state_events enable row level security;
revoke all on public.filter_state_events from public, anon, authenticated, service_role;
grant select on public.filter_state_events to authenticated, service_role;
drop policy if exists filter_events_read on public.filter_state_events;
create policy filter_events_read on public.filter_state_events for select to authenticated
  using (received_at >= now() - interval '30 days' and
    (app.is_parent_of(family_id) or app.device_belongs_to_current_child(device_id)));

-- Le dernier numéro survit à la purge, même si le dernier message était
-- un simple battement. Pas de donnée historique dans cette table.
create table if not exists app.filter_position (
  device_id uuid primary key references public.devices on delete cascade,
  seq bigint not null
);
alter table app.filter_position enable row level security;
revoke all on app.filter_position from public, anon, authenticated, service_role;

create or replace function app.filter_transition(
  d public.devices, eid uuid, n bigint, observed timestamptz,
  new_state text, cause text, origin text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  opened public.filter_state_events;
  stamp timestamptz;
  duration bigint;
  valid_pair boolean;
begin
  select * into opened from public.filter_state_events
    where device_id = d.id and duration_seconds is null for update;
  stamp := clock_timestamp();
  if opened.state = new_state then
    -- Une révocation constatée reste connue au battement « coupé » suivant.
    if cause <> 'unspecified' and cause <> opened.reason then
      update public.filter_state_events set reason = cause,
        certainty = case when cause = 'other_vpn' then 'possible' else 'observed' end
        where device_id = d.id and event_id = opened.event_id;
    end if;
    return;
  end if;
  if opened.event_id is not null then
    valid_pair := opened.observed_at is not null and observed between opened.observed_at and stamp;
    duration := greatest(0, floor(extract(epoch from
      case when valid_pair then observed - opened.observed_at else stamp - opened.received_at end)));
    update public.filter_state_events set duration_seconds = duration,
      observed_end_at = case when valid_pair then observed end, received_end_at = stamp,
      recovery = case when new_state = 'active' then origin end
      where device_id = d.id and event_id = opened.event_id;
  elsif new_state = 'active' then
    return; -- un battement normal n'est pas une reprise
  end if;
  if new_state = 'active' then cause := opened.reason; end if;
  insert into public.filter_state_events(device_id,event_id,family_id,child_id,seq,
    episode_id,state,reason,certainty,recovery,observed_at,received_at,duration_seconds)
  values(d.id,eid,d.family_id,d.child_id,n,
    case when new_state = 'active' then opened.episode_id else eid end,new_state,cause,
    case cause when 'unspecified' then 'unknown' when 'other_vpn' then 'possible' else 'observed' end,
    case when new_state = 'active' then origin end,observed,stamp,
    case when new_state = 'active' then duration end);
end $$;
revoke all on function app.filter_transition(public.devices,uuid,bigint,timestamptz,text,text,text)
  from public, anon, authenticated, service_role;

-- Le marqueur ne couvre que l’écriture de l’état instantané. Le doublon
-- sort avant sa pose. Si l’écriture échoue, PostgreSQL annule le SET LOCAL.
create or replace function public.report_filter_state(
  p_device uuid, p_event uuid, p_seq bigint, p_observed timestamptz,
  p_vpn boolean, p_reason text, p_blocked boolean, p_recovery text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.devices;
  bypass text;
  previous public.filter_status;
  mode text;
  previous_marker text;
begin
  select * into d from public.devices where id = p_device and auth_user_id = auth.uid()
    and revoked_at is null and enrolled_at is not null for share;
  if not found or not app.device_belongs_to_current_child(p_device) then
    raise insufficient_privilege;
  end if;
  if p_seq is null or p_seq <= 0 or p_event is null or p_vpn is null
    or p_reason is null or p_reason not in ('active','unspecified','revoked','other_vpn','private_dns',
        'upstream_unreachable','unstable_loop','parent_pause','restart','update')
    or p_recovery is null or p_recovery not in ('automatic','manual','unknown')
    or (p_vpn and p_reason not in ('active','private_dns','parent_pause'))
    or (not p_vpn and p_reason = 'active') then
    raise invalid_parameter_value;
  end if;
  -- Sérialiser avant de contrôler l'identifiant. Un doublon portant même
  -- un numéro supérieur ne doit pas consommer le prochain numéro légitime.
  insert into app.filter_position values (p_device,0) on conflict do nothing;
  perform 1 from app.filter_position where device_id = p_device and seq < p_seq for update;
  if not found or exists (select from public.filter_state_events
    where device_id = p_device and event_id = p_event) then return; end if;
  update app.filter_position set seq = p_seq where device_id = p_device;

  select * into previous from public.filter_status where device_id = p_device for update;
  bypass := case when p_reason in ('other_vpn','private_dns','upstream_unreachable','unstable_loop') then p_reason end;
  previous_marker := current_setting('app.reporting_filter', true);
  perform set_config('app.reporting_filter','on',true);
  insert into public.filter_status(family_id,child_id,device_id,vpn_active,bypass_reason,
    notifications_blocked,last_active_at,last_revoked_at)
  values(d.family_id,d.child_id,d.id,p_vpn,bypass,p_blocked,
    case when p_vpn then now() end,case when p_reason = 'revoked' then now() end)
  on conflict(device_id) do update set vpn_active = excluded.vpn_active,
    bypass_reason = excluded.bypass_reason, notifications_blocked = excluded.notifications_blocked,
    last_active_at = coalesce(excluded.last_active_at, filter_status.last_active_at),
    last_revoked_at = coalesce(excluded.last_revoked_at, filter_status.last_revoked_at);
  perform set_config('app.reporting_filter',previous_marker,true);

  -- Un appareil jamais protégé n'a pas subi une coupure.
  if p_reason = 'unspecified' and previous.last_active_at is null and previous.vpn_active is not true then return; end if;
  mode := case p_reason when 'active' then 'active' when 'parent_pause' then 'paused' else 'interrupted' end;
  perform app.filter_transition(d,p_event,p_seq,
    case when p_observed between d.enrolled_at and clock_timestamp() then p_observed end,
    mode,p_reason,p_recovery);
end $$;
revoke all on function public.report_filter_state(uuid,uuid,bigint,timestamptz,boolean,text,boolean,text) from public, anon;
grant execute on function public.report_filter_state(uuid,uuid,bigint,timestamptz,boolean,text,boolean,text) to authenticated;

insert into app.retention_rules(name,relation,ts_expr,keep)
  values ('filter_state_events','public.filter_state_events','received_at',interval '30 days')
  on conflict(name) do update set keep = excluded.keep;
-- Au rejeu, enlever l'ancienne exception du brouillon. Les alertes suivent 0044 (90 jours).
delete from app.retention_rules where name = 'filter_alerts';
create or replace function app.export_filter_state_events(p_child uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(e) order by received_at),'[]'::jsonb)
    from public.filter_state_events e where child_id = p_child and received_at >= now() - interval '30 days';
$$;
revoke execute on function app.export_filter_state_events(uuid) from public, anon;
grant execute on function app.export_filter_state_events(uuid) to authenticated;
insert into app.rgpd_export_parts(key,fn,note) values
  ('filter_state_events','app.export_filter_state_events','Interruptions et reprises du filtre sur 30 jours')
  on conflict(key) do update set fn = excluded.fn, note = excluded.note;
-- Mêmes protections que 0045 et 0046, limitées à la nouvelle table.
-- Ne pas devoir recréer les règles de toutes les tables du schéma public.
drop policy if exists mfa_required on public.filter_state_events;
create policy mfa_required on public.filter_state_events as restrictive for all to authenticated
  using ((select app.mfa_ok())) with check ((select app.mfa_ok()));
create or replace trigger zz_family_consistency
  before insert or update of child_id, device_id, family_id on public.filter_state_events
  for each row execute function app.family_consistency_guard();

-- E5. Adaptateur pour les téléphones 530 : le même épisode, sans inventer
-- de motif ni déduire une révocation d'un ancien last_revoked_at.
create or replace function app.alert_on_filter_status()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  d public.devices;
  working boolean := new.vpn_active and new.bypass_reason is null;
begin
  if current_setting('app.reporting_filter', true) = 'on'
    or app.is_parent_of(new.family_id)
    or working = (old.vpn_active and old.bypass_reason is null) then return null; end if;
  select * into d from public.devices where id = new.device_id and auth_user_id = auth.uid()
    and revoked_at is null and child_id = new.child_id and family_id = new.family_id;
  if not found then return null; end if;
  if not working and not exists (select from public.filter_policy
      where child_id = d.child_id and enabled) then return null; end if;
  perform app.filter_transition(d,gen_random_uuid(),null,null,
    case when working then 'active' else 'interrupted' end,'unspecified','unknown');
  return null;
end $$;
revoke execute on function app.alert_on_filter_status() from public, anon, authenticated;
create or replace trigger trg_alert_on_filter_status
  after update of vpn_active,bypass_reason on public.filter_status
  for each row execute function app.alert_on_filter_status();

-- L'appelant verrouille la ligne de début. Pas de regroupement sur six
-- heures : deux vraies coupures longues donnent deux alertes distinctes.
create or replace function app.raise_filter_alert(e public.filter_state_events, seconds bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if e.state <> 'interrupted' or e.alerted or seconds < 90
    or not exists (select from public.devices where id = e.device_id and revoked_at is null)
    or exists (select from public.filter_policy where child_id = e.child_id and not enabled)
    then return false; end if;
  return app.alert_raise(e.family_id,e.child_id,e.device_id,'protection_off','warning',
    'filter_state_events',e.event_id,jsonb_build_object('protections',jsonb_build_array('filter_vpn'),
      'reason',e.reason,'duration_seconds',seconds,'restored',false),
    null,null,e.received_at) is not null;
end $$;
revoke execute on function app.raise_filter_alert(public.filter_state_events,bigint)
  from public, anon, authenticated, service_role;

create or replace function app.alerts_scan_filter()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  e public.filter_state_events;
  total integer := 0;
begin
  for e in select * from public.filter_state_events
    where state = 'interrupted' and duration_seconds is null and not alerted
      and received_at <= statement_timestamp() - interval '90 seconds'
    for update skip locked
  loop
    begin
      if app.raise_filter_alert(e,floor(extract(epoch from clock_timestamp() - e.received_at))::bigint) then
        update public.filter_state_events set alerted = true
          where device_id = e.device_id and event_id = e.event_id;
        total := total + 1;
      end if;
    exception when others then
      perform app.alert_log_error('alerts_scan_filter',sqlstate,sqlerrm);
    end;
  end loop;
  return total;
end $$;
revoke execute on function app.alerts_scan_filter() from public, anon, authenticated, service_role;

-- Retour entre l'échéance et le prochain passage de la tâche : appliquer
-- le même seuil. Clore sur place sans toucher aux lectures ni relancer le push.
create or replace function app.finish_filter_alert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  server_seconds bigint := greatest(0, floor(extract(epoch from new.received_end_at - old.received_at)));
begin
  if not old.alerted then
    new.alerted := app.raise_filter_alert(old,server_seconds);
  end if;
  if new.alerted then
    update public.parent_alerts set severity = 'info',
      detail = detail || jsonb_build_object('restored',new.recovery is not null,
        'paused',new.recovery is null,'recovery',new.recovery,
        'reason',new.reason,'duration_seconds',server_seconds)
      where device_id = new.device_id and source_table = 'filter_state_events'
        and source_id = new.event_id and type = 'protection_off';
  end if;
  return new;
end $$;
revoke execute on function app.finish_filter_alert() from public, anon, authenticated, service_role;
create or replace trigger trg_finish_filter_alert
  before update of duration_seconds on public.filter_state_events
  for each row when (old.state = 'interrupted' and old.duration_seconds is null and new.duration_seconds is not null)
  execute function app.finish_filter_alert();

do $$ begin
  if exists (select from pg_extension where extname = 'pg_cron') then
    -- L’extension appartient à la plateforme. Ne pas l’installer ni changer ses droits.
    begin
      perform cron.schedule('alerts-filter','30 seconds','select app.alerts_scan_filter();');
    exception when insufficient_privilege then
      raise warning 'Accès à pg_cron refusé. Planifier select app.alerts_scan_filter() toutes les 30 secondes avec le propriétaire de la fonction.';
    end;
  else
    raise notice 'Sans pg_cron, planifier select app.alerts_scan_filter() toutes les 30 secondes.';
  end if;
end $$;
