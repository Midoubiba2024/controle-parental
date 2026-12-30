-- =============================================================================
-- Lot B (4/4) — B1 (réveil instantané par Web Push sur device_push_tokens,
-- charge utile vide, 1/2 s max, TTL 60 s, mêmes clés VAPID que push-send)
-- + B7 (message « À l'écran, tout de suite » reflété dans la conversation sans
-- double notification).
--
-- ADDITIF, IDEMPOTENT. Aucune nouvelle clé secrète, aucun doublon de table.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. B1 — Extension de la table existante public.device_push_tokens
-- -----------------------------------------------------------------------------
alter table public.device_push_tokens
  drop constraint if exists device_push_tokens_provider_check;
alter table public.device_push_tokens
  add constraint device_push_tokens_provider_check
  check (provider in ('fcm', 'apns', 'webpush'));

alter table public.device_push_tokens add column if not exists endpoint text;
alter table public.device_push_tokens add column if not exists p256dh text;
alter table public.device_push_tokens add column if not exists auth text;
alter table public.device_push_tokens add column if not exists last_wake_at timestamptz;

comment on table public.device_push_tokens is
  'Lot B1 : abonnements de réveil push des appareils enfant (fcm, apns, ou webpush/UnifiedPush). Aucune donnée personnelle dans les réveils.';

-- Les mêmes services de push que push-send (Google FCM, Mozilla, Windows, Apple ; aucun tiers supplémentaire).
create or replace function app.push_endpoint_allowed(p_endpoint text)
returns boolean
language sql immutable set search_path = ''
as $$
  select char_length(p_endpoint) between 20 and 2048
     and p_endpoint !~ '[\s@\\]'
     and (
       p_endpoint ~ '^https://fcm\.googleapis\.com/'
       or p_endpoint ~ '^https://jmt17\.google\.com/'
       or p_endpoint ~ '^https://([a-z0-9-]+\.)+push\.services\.mozilla\.com/'
       or p_endpoint ~ '^https://([a-z0-9-]+\.)+notify\.windows\.com/'
       or p_endpoint ~ '^https://([a-z0-9-]+\.)+push\.apple\.com/'
     );
$$;
revoke execute on function app.push_endpoint_allowed(text) from public, anon, authenticated;

-- Lecture de la clé publique VAPID (jamais la privée) par un appareil DÉJÀ appairé.
create or replace function public.device_push_vapid_key(p_device_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  d   public.devices := app.calls_calling_device(p_device_id);
  cfg app.push_config%rowtype;
begin
  select * into cfg from app.push_config where id;
  if not found or not app.push_ready() then
    return jsonb_build_object('ready', false, 'vapid_public_key', null);
  end if;
  return jsonb_build_object('ready', true, 'vapid_public_key', cfg.vapid_public_key);
end;
$$;
revoke execute on function public.device_push_vapid_key(uuid) from public, anon;
grant  execute on function public.device_push_vapid_key(uuid) to authenticated;

-- Enregistrement d'un abonnement Web Push par l'appareil enfant appairé (après appairage seulement).
create or replace function public.device_push_register(
  p_device_id uuid,
  p_endpoint  text,
  p_p256dh    text,
  p_auth      text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  d public.devices := app.calls_calling_device(p_device_id);
begin
  if not app.push_endpoint_allowed(p_endpoint) then
    raise exception 'invalid_push_endpoint' using errcode = '22023';
  end if;
  if coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{40,140}$'
     or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{16,40}$' then
    raise exception 'invalid_push_keys' using errcode = '22023';
  end if;

  insert into public.device_push_tokens (device_id, provider, token, endpoint, p256dh, auth, updated_at)
  values (d.id, 'webpush', p_endpoint, p_endpoint, p_p256dh, p_auth, now())
  on conflict (device_id, provider)
  do update set
    token      = excluded.token,
    endpoint   = excluded.endpoint,
    p256dh     = excluded.p256dh,
    auth       = excluded.auth,
    updated_at = now();

  return jsonb_build_object('ok', true);
end;
$$;
revoke execute on function public.device_push_register(uuid, text, text, text) from public, anon;
grant  execute on function public.device_push_register(uuid, text, text, text) to authenticated;

-- Effacement au retrait de l'appareil.
create or replace function public.device_push_unregister(p_device_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  d public.devices := app.calls_calling_device(p_device_id);
begin
  delete from public.device_push_tokens where device_id = d.id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke execute on function public.device_push_unregister(uuid) from public, anon;
grant  execute on function public.device_push_unregister(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 2. B1 — Réveil silencieux (charge utile vide {"w":1}, TTL 60 s, 1/2 s max)
--    Réutilise app.push_config et l'Edge Function push-send sans secret nouveau.
-- -----------------------------------------------------------------------------
create or replace function app.device_wake(p_device_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  cfg     app.push_config%rowtype;
  tok     public.device_push_tokens%rowtype;
  v_now   timestamptz := clock_timestamp();
  v_ts    bigint;
  v_id    uuid := gen_random_uuid();
  v_topic text;
  v_text  constant text := '{"w":1}';
  v_sig   text;
begin
  if p_device_id is null then return false; end if;

  select * into cfg from app.push_config where id;
  if not found or not app.push_ready() then
    return false;
  end if;

  select t.* into tok
    from public.device_push_tokens t
    join public.devices d on d.id = t.device_id and d.revoked_at is null
   where t.device_id = p_device_id
     and t.provider = 'webpush'
     and t.endpoint is not null
     and t.p256dh is not null
     and t.auth is not null
   for update of t skip locked;

  if not found then
    return false;
  end if;

  -- Limitation stricte : 1 réveil par appareil toutes les 2 secondes au plus.
  if tok.last_wake_at is not null and tok.last_wake_at > v_now - interval '2 seconds' then
    return false;
  end if;

  update public.device_push_tokens set last_wake_at = v_now where id = tok.id;

  v_ts    := floor(extract(epoch from v_now))::bigint;
  -- Sujet constant (propre à chaque abonnement, aucun identifiant d'appareil exposé).
  v_topic := 'wake';
  v_sig   := encode(extensions.hmac(
               concat_ws(E'\n', 'v1', v_ts::text, v_id::text, 'push',
                         tok.endpoint, tok.p256dh, tok.auth,
                         '60', 'high', v_topic, v_text),
               cfg.hmac_secret, 'sha256'), 'hex');

  perform net.http_post(
    url := cfg.function_url,
    body := jsonb_build_object(
      'v', 1, 'ts', v_ts, 'id', v_id, 'channel', 'push',
      'endpoint', tok.endpoint, 'p256dh', tok.p256dh, 'auth', tok.auth,
      'ttl', 60, 'urgency', 'high', 'topic', v_topic,
      'payload', v_text, 'sig', v_sig),
    params := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 5000);

  return true;
exception when others then
  perform app.alert_log_error('device_wake', sqlstate, sqlerrm);
  return false;
end;
$$;
revoke execute on function app.device_wake(uuid) from public, anon, authenticated;

create or replace function app.child_devices_wake(p_child_id uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  n integer := 0;
begin
  if p_child_id is null then return 0; end if;
  for r in
    select d.id from public.devices d
     where d.child_id = p_child_id and d.revoked_at is null
  loop
    if app.device_wake(r.id) then n := n + 1; end if;
  end loop;
  return n;
end;
$$;
revoke execute on function app.child_devices_wake(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. B7 — Miroir des messages « À l'écran, tout de suite » dans public.messages
--    (avec source_command_id pour éviter toute double notification sur l'enfant)
-- -----------------------------------------------------------------------------
alter table public.messages
  add column if not exists source_command_id uuid unique references public.commands (id) on delete set null;

comment on column public.messages.source_command_id is
  'Lot B7 : identifiant de la commande « message » dont ce fil est le miroir (permet de répondre dans la conversation sans notifier deux fois).';

-- Déclencheur sur public.commands : réveil immédiat + miroir conversation si type = 'message'.
create or replace function app.trg_commands_wake_and_mirror()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_text text;
begin
  perform app.device_wake(new.device_id);

  if new.type = 'message' then
    v_text := btrim(coalesce(new.payload ->> 'message', new.payload ->> 'text', new.payload ->> 'body', ''));
    if v_text <> '' then
      insert into public.messages (family_id, child_id, sender, body, source_command_id)
      values (new.family_id, new.child_id, 'parent', left(v_text, 2000), new.id)
      on conflict (source_command_id) do nothing;
    end if;
  end if;

  return new;
end;
$$;
revoke execute on function app.trg_commands_wake_and_mirror() from public, anon, authenticated;

drop trigger if exists trg_commands_wake_and_mirror on public.commands;
create trigger trg_commands_wake_and_mirror
  after insert on public.commands
  for each row execute function app.trg_commands_wake_and_mirror();

-- Déclencheurs de réveil sur messages du parent, réponses aux demandes et règles.
create or replace function app.trg_child_wake_on_message()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.sender = 'parent' and new.source_command_id is null then
    perform app.child_devices_wake(new.child_id);
  end if;
  return new;
end;
$$;
revoke execute on function app.trg_child_wake_on_message() from public, anon, authenticated;

drop trigger if exists trg_child_wake_on_message on public.messages;
create trigger trg_child_wake_on_message
  after insert on public.messages
  for each row execute function app.trg_child_wake_on_message();

create or replace function app.trg_child_wake_on_request_decision()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.status = 'pending' and new.status in ('approved', 'denied') then
    perform app.child_devices_wake(new.child_id);
  end if;
  return new;
end;
$$;
revoke execute on function app.trg_child_wake_on_request_decision() from public, anon, authenticated;

drop trigger if exists trg_child_wake_on_request_decision on public.requests;
create trigger trg_child_wake_on_request_decision
  after update of status on public.requests
  for each row execute function app.trg_child_wake_on_request_decision();

create or replace function app.trg_child_wake_on_policy_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform app.child_devices_wake(coalesce(new.child_id, old.child_id));
  return coalesce(new, old);
end;
$$;
revoke execute on function app.trg_child_wake_on_policy_change() from public, anon, authenticated;

-- Retrait d'un appareil (revoked_at) : effacement immédiat côté serveur de ses abonnements de réveil.
create or replace function app.trg_devices_revoke_purge_push()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.revoked_at is null and new.revoked_at is not null then
    delete from public.device_push_tokens where device_id = new.id;
  end if;
  return new;
end;
$$;
revoke execute on function app.trg_devices_revoke_purge_push() from public, anon, authenticated;

drop trigger if exists trg_devices_revoke_purge_push on public.devices;
create trigger trg_devices_revoke_purge_push
  after update of revoked_at on public.devices
  for each row execute function app.trg_devices_revoke_purge_push();

drop trigger if exists trg_child_wake_on_screen_limits on public.screen_time_limits;
create trigger trg_child_wake_on_screen_limits
  after insert or update or delete on public.screen_time_limits
  for each row execute function app.trg_child_wake_on_policy_change();

drop trigger if exists trg_child_wake_on_app_rules on public.app_rules;
create trigger trg_child_wake_on_app_rules
  after insert or update or delete on public.app_rules
  for each row execute function app.trg_child_wake_on_policy_change();

-- Réveil aussi pour les règles d'accès, le filtrage, la position, le bien-être, les zones et les plannings.
drop trigger if exists trg_child_wake_on_access_policies on public.access_policies;
create trigger trg_child_wake_on_access_policies
  after insert or update or delete on public.access_policies
  for each row execute function app.trg_child_wake_on_policy_change();

drop trigger if exists trg_child_wake_on_filter_policy on public.filter_policy;
create trigger trg_child_wake_on_filter_policy
  after insert or update or delete on public.filter_policy
  for each row execute function app.trg_child_wake_on_policy_change();

drop trigger if exists trg_child_wake_on_filter_rules on public.filter_rules;
create trigger trg_child_wake_on_filter_rules
  after insert or update or delete on public.filter_rules
  for each row execute function app.trg_child_wake_on_policy_change();

drop trigger if exists trg_child_wake_on_location_settings on public.location_settings;
create trigger trg_child_wake_on_location_settings
  after insert or update or delete on public.location_settings
  for each row execute function app.trg_child_wake_on_policy_change();

drop trigger if exists trg_child_wake_on_safety_settings on public.safety_settings;
create trigger trg_child_wake_on_safety_settings
  after insert or update or delete on public.safety_settings
  for each row execute function app.trg_child_wake_on_policy_change();

drop trigger if exists trg_child_wake_on_geofences on public.geofences;
create trigger trg_child_wake_on_geofences
  after insert or update or delete on public.geofences
  for each row execute function app.trg_child_wake_on_policy_change();

drop trigger if exists trg_child_wake_on_child_schedules on public.child_schedules;
create trigger trg_child_wake_on_child_schedules
  after insert or update or delete on public.child_schedules
  for each row execute function app.trg_child_wake_on_policy_change();

create or replace function app.trg_child_wake_on_schedule_window()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
begin
  for r in
    select cs.child_id from public.child_schedules cs
     where cs.schedule_id = coalesce(new.schedule_id, old.schedule_id)
  loop
    perform app.child_devices_wake(r.child_id);
  end loop;
  return coalesce(new, old);
end;
$$;
revoke execute on function app.trg_child_wake_on_schedule_window() from public, anon, authenticated;

drop trigger if exists trg_child_wake_on_schedule_windows on public.schedule_windows;
create trigger trg_child_wake_on_schedule_windows
  after insert or update or delete on public.schedule_windows
  for each row execute function app.trg_child_wake_on_schedule_window();
