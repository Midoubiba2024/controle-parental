-- =============================================================================
-- Lot B (2/4) — B2 (numéros entiers des appels avec accord explicite de
-- l'enfant) + Lot 39 (§16.3 : noms donnés par le parent à des correspondants).
--
-- Principes de confidentialité et de compatibilité :
--   1. Table privée chiffrée app.call_full_numbers : aucun accès direct par un
--      rôle client (anon / authenticated). Le numéro complet n'est stocké que si
--      l'accord actif de l'appareil porte sur les textes >= app.legal_full_calls_version()
--      ('2026-12-29'), jamais pour un numéro masqué ni pour un numéro d'urgence
--      ou d'aide (app.call_number_protected).
--   2. Suppression immédiate : dès que le parent arrête le partage
--      (calls_consent_stop) ou que l'enfant le retire/refuse (calls_consent_answer),
--      tous les numéros complets de cet enfant / appareil sont effacés aussitôt.
--   3. Lecture réservée aux adultes : public.calls_list_with_numbers(p_child_id)
--      ne renvoie aucun appel si le partage est coupé/refusé (B2), et déchiffre
--      le numéro complet uniquement quand il existe (les appels antérieurs à B2
--      gardent leurs 4 derniers chiffres).
--   4. Lot 39 : public.call_contacts permet au parent de nommer lui-même un
--      correspondant (sans jamais lire le carnet d'adresses de l'enfant ni
--      accepter un numéro d'urgence/d'aide).
--
-- ADDITIF, IDEMPOTENT. Compatible avec les tests LOT 38 (textes 2026-12-26).
-- =============================================================================

-- 1) Version minimale des textes pour la conservation chiffrée du numéro entier
create or replace function app.legal_full_calls_version()
returns text
language sql immutable set search_path = ''
as $$ select '2026-12-29'::text $$;
revoke execute on function app.legal_full_calls_version() from public, anon;
grant  execute on function app.legal_full_calls_version() to authenticated;

-- 2) Table privée chiffrée des numéros entiers (supprimée en cascade avec comm_events)
create table if not exists app.call_full_numbers (
  comm_event_id uuid primary key references public.comm_events (id) on delete cascade,
  family_id     uuid not null references public.families (id) on delete cascade,
  child_id      uuid not null references public.children (id) on delete cascade,
  device_id     uuid not null references public.devices (id) on delete cascade,
  number_enc    bytea not null,
  created_at    timestamptz not null default now()
);
create index if not exists idx_call_full_numbers_child on app.call_full_numbers (child_id);
create index if not exists idx_call_full_numbers_device on app.call_full_numbers (device_id);
alter table app.call_full_numbers enable row level security;
revoke all on table app.call_full_numbers from public, anon, authenticated;
comment on table app.call_full_numbers is
  'Lot B2 : numéros entiers d''appels chiffrés côté serveur (pgp_sym_encrypt), accessibles uniquement via public.calls_list_with_numbers lorsque l''accord de l''enfant est actif. Effacés immédiatement à l''arrêt du partage.';

-- 3) Lot 39 : noms donnés par le parent à des correspondants (jamais le carnet de l'enfant)
create table if not exists public.call_contacts (
  family_id         uuid not null references public.families (id) on delete cascade,
  child_id          uuid not null references public.children (id) on delete cascade,
  counterparty_hash text not null check (counterparty_hash ~ '^[0-9a-f]{64}$'),
  display_name      text not null check (char_length(btrim(display_name)) between 1 and 60),
  created_by        uuid references auth.users (id) on delete set null,
  updated_at        timestamptz not null default now(),
  primary key (child_id, counterparty_hash)
);
create index if not exists idx_call_contacts_family on public.call_contacts (family_id);
alter table public.call_contacts enable row level security;
do $$ begin
  create policy call_contacts_select on public.call_contacts
    for select to authenticated
    using (app.is_parent_of(family_id));
exception when duplicate_object then null; end $$;
revoke all on table public.call_contacts from anon, authenticated;
grant select on table public.call_contacts to authenticated;
comment on table public.call_contacts is
  'Lot 39 : noms donnés librement par un parent à des correspondants d''appels. Jamais issus du carnet d''adresses de l''enfant.';

-- Liste fermée des numéros protégés pour refuser qu'un parent nomme un hash d'urgence/aide.
create or replace function app.call_hash_is_protected(p_family uuid, p_hash text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
      from unnest(array[
        '112', '15', '17', '18', '114', '115', '116000', '116006', '116111', '116117',
        '119', '191', '196', '197', '3018', '3020', '3114', '3919',
        '+33800235236', '+33800112112'
      ]) as num
     where app.call_counterparty_code(p_family, num) = p_hash
  );
$$;
revoke execute on function app.call_hash_is_protected(uuid, text) from public, anon, authenticated;

create or replace function public.call_contact_set(
  p_child_id          uuid,
  p_counterparty_hash text,
  p_display_name      text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c      public.children := app.calls_managed_child(p_child_id);
  v_name text := btrim(coalesce(p_display_name, ''));
begin
  if p_counterparty_hash is null or p_counterparty_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_counterparty' using errcode = '22023';
  end if;
  if app.call_hash_is_protected(c.family_id, p_counterparty_hash) then
    raise exception 'protected_number' using errcode = '42501';
  end if;

  if v_name = '' then
    delete from public.call_contacts
     where child_id = c.id and counterparty_hash = p_counterparty_hash;
    return jsonb_build_object('ok', true, 'display_name', null);
  end if;

  if char_length(v_name) > 60 then
    v_name := left(v_name, 60);
  end if;

  insert into public.call_contacts (family_id, child_id, counterparty_hash, display_name, created_by, updated_at)
  values (c.family_id, c.id, p_counterparty_hash, v_name, (select auth.uid()), now())
  on conflict (child_id, counterparty_hash)
  do update set display_name = excluded.display_name,
                created_by   = excluded.created_by,
                updated_at   = now();

  return jsonb_build_object('ok', true, 'display_name', v_name);
end;
$$;
revoke execute on function public.call_contact_set(uuid, text, text) from public, anon;
grant  execute on function public.call_contact_set(uuid, text, text) to authenticated;
comment on function public.call_contact_set(uuid, text, text) is
  'Lot 39 : enregistre ou efface le nom donné par un parent à un correspondant (jamais un numéro d''urgence ou d''aide).';

-- 4) Mise à jour de calls_consent_stop : effacement immédiat de app.call_full_numbers
create or replace function public.calls_consent_stop(p_child_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c         public.children := app.calls_managed_child(p_child_id);
  v_request uuid;
  v_stopped uuid[];
begin
  perform app.calls_consent_lock(c.id);
  -- Lot B2 : dès l'arrêt du partage, tous les numéros complets de cet enfant sont effacés aussitôt.
  delete from app.call_full_numbers where child_id = c.id;

  update public.call_consent_requests r set status = 'cancelled', answered_at = now()
   where r.child_id = c.id and r.status = 'pending' returning r.id into v_request;
  select array_agg(s.device_id) into v_stopped from public.call_sharing s where s.child_id = c.id and s.active;
  if v_request is null and v_stopped is null then
    return app.calls_consent_state(c.id);
  end if;

  update public.call_sharing s
     set stop_count = s.stop_count + 1,
         decision   = case when s.active then 'stopped' else s.decision end,
         decided_at = case when s.active then now() else s.decided_at end,
         active = false, since = null, basis = null, text_version = null
   where s.child_id = c.id;

  if v_request is not null then
    perform app.audit(c.family_id, 'calls.cancelled', c.id, 'call_consent_requests', v_request);
  end if;
  if v_stopped is not null then
    insert into public.consents (family_id, child_id, purpose, basis, granted, granted_by, version, source)
    values (c.family_id, c.id, 'call_details', 'parental_authority', false, (select auth.uid()),
            app.legal_version(), 'deactivation');
    perform app.audit(c.family_id, 'calls.stopped', c.id, 'call_sharing', v_stopped[1]);
  end if;
  return app.calls_consent_state(c.id);
end;
$$;
revoke execute on function public.calls_consent_stop(uuid) from public, anon;
grant  execute on function public.calls_consent_stop(uuid) to authenticated;

-- 5) Mise à jour de calls_consent_answer : effacement immédiat de app.call_full_numbers sur refus/retrait
create or replace function public.calls_consent_answer(
  p_device_id uuid, p_accept boolean, p_request_id uuid default null,
  p_stops integer default 0, p_version text default null, p_text_hash text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  d         public.devices := app.calls_calling_device(p_device_id);
  c         public.children;
  s         public.call_sharing;
  v_basis   text;
  v_version text := app.consent_version(p_version);
  v_hash    text := case when p_text_hash ~ '^[0-9a-f]{64}$' then p_text_hash end;
  v_request uuid;
  v_result  text := 'ok';
begin
  if p_accept is null then
    raise exception 'missing_params' using errcode = '22023';
  end if;
  perform app.calls_consent_lock(d.child_id);
  insert into public.call_sharing (device_id, family_id, child_id)
  values (d.id, d.family_id, d.child_id) on conflict (device_id) do nothing;
  select x.* into c from public.children x where x.id = d.child_id;
  select x.* into s from public.call_sharing x where x.device_id = d.id for update;
  v_basis := app.calls_basis(c.birth_date);

  if not p_accept then
    -- Lot B2 : refus ou retrait de l'enfant -> effacement immédiat des numéros complets de cet appareil.
    delete from app.call_full_numbers where device_id = d.id;

    if s.active then
      update public.call_sharing x
         set active = false, since = null, basis = null, text_version = null,
             decision = 'withdrawn', decided_at = now()
       where x.device_id = d.id;
      insert into public.consents (family_id, child_id, purpose, basis, granted, granted_by, version, text_hash, source)
      values (d.family_id, d.child_id, 'call_details', v_basis, false, (select auth.uid()), v_version, v_hash, 'deactivation');
      perform app.audit(d.family_id, 'calls.withdrawn', d.child_id, 'call_sharing', d.id);
    end if;
    update public.call_consent_requests r
       set status = 'refused', answered_at = now(), received_at = coalesce(r.received_at, now())
     where r.id = p_request_id and r.child_id = d.child_id and r.status = 'pending' returning r.id into v_request;
    if v_request is not null then
      update public.call_sharing x set decision = 'refused', decided_at = now() where x.device_id = d.id;
      insert into public.consents (family_id, child_id, purpose, basis, granted, granted_by, version, text_hash, source)
      values (d.family_id, d.child_id, 'call_details', v_basis, false, (select auth.uid()), v_version, v_hash, 'rpc');
      perform app.audit(d.family_id, 'calls.refused', d.child_id, 'call_consent_requests', v_request);
    end if;
    return app.calls_device_state(d.id) || jsonb_build_object('result', v_result);
  end if;

  if app.calls_sharing_status(d.id) = 'on' then
    null;
  elsif (app.legal_version_ok(p_version) and p_version >= app.legal_calls_version()) is not true then
    v_result := 'update_required';
  elsif not app.calls_terms_ok(c.id) then
    v_result := 'terms_required';
  elsif coalesce(p_stops, 0) < s.stop_count then
    v_result := 'stopped_meanwhile';
  elsif (select count(*) from public.consents k
          where k.child_id = c.id and k.purpose = 'call_details' and k.granted
            and k.created_at > now() - interval '24 hours') >= 10 then
    v_result := 'rate_limited';
  else
    update public.call_sharing x
       set active = true, since = now(), basis = v_basis, text_version = p_version,
           decision = 'accepted', decided_at = now()
     where x.device_id = d.id;
    update public.call_consent_requests r
       set status = 'accepted', answered_at = now(), received_at = coalesce(r.received_at, now())
     where r.child_id = d.child_id and r.status = 'pending' returning r.id into v_request;
    insert into public.consents (family_id, child_id, purpose, basis, granted, granted_by, version, text_hash, source)
    values (d.family_id, d.child_id, 'call_details', v_basis, true, (select auth.uid()), v_version, v_hash, 'rpc');
    perform app.audit(d.family_id, 'calls.accepted', d.child_id, 'call_sharing', d.id,
                      jsonb_build_object('requested', v_request is not null));
  end if;
  return app.calls_device_state(d.id) || jsonb_build_object('result', v_result);
end;
$$;
revoke execute on function public.calls_consent_answer(uuid, boolean, uuid, integer, text, text) from public, anon;
grant  execute on function public.calls_consent_answer(uuid, boolean, uuid, integer, text, text) to authenticated;

-- 6) Mise à jour de calls_report : chiffre le numéro entier dans app.call_full_numbers
--    UNIQUEMENT si l'enfant a accepté les textes >= app.legal_full_calls_version(),
--    jamais pour un numéro masqué ni pour un numéro d'urgence ou d'aide.
create or replace function public.calls_report(p_device_id uuid, p_calls jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  d            public.devices := app.calls_calling_device(p_device_id);
  v_since      timestamptz;
  v_version    text;
  v_store_full boolean := false;
  v_secret     text;
  v_n          integer;
  r_call       record;
  v_hash       text;
  v_ev_id      uuid;
begin
  if jsonb_typeof(p_calls) is distinct from 'array' then
    raise exception 'invalid_calls' using errcode = '22023';
  end if;
  v_n := jsonb_array_length(p_calls);
  if v_n > 200 then
    raise exception 'invalid_calls' using errcode = '22023';
  end if;

  -- Verrou identique à calls_consent_stop / calls_consent_answer : sérialise tout envoi
  -- avec un arrêt ou un retrait d'accord, afin qu'aucun numéro complet ne survive à l'arrêt.
  perform app.calls_consent_lock(d.child_id);
  select s.since, s.text_version into v_since, v_version
    from public.call_sharing s where s.device_id = d.id for share;
  if app.calls_sharing_status(d.id) <> 'on' then
    return jsonb_build_object('status', 'not_shared');
  end if;
  if v_n + (select count(*) from public.comm_events e
             where e.device_id = d.id and e.created_at > now() - interval '24 hours') > 1000 then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  v_store_full := coalesce(v_version >= app.legal_full_calls_version(), false);
  if v_store_full then
    select c.hmac_secret into v_secret from app.call_hash_config c where c.id;
  end if;

  for r_call in
    with recus as materialized (
      select r.value ->> 'direction'                       as direction,
             app.calls_instant(r.value ->> 'occurred_at')  as occurred_at,
             r.value ->> 'duration_ms'                     as duration_ms,
             r.value ->> 'number'                          as brut
        from jsonb_array_elements(p_calls) r(value)
       where jsonb_typeof(r.value) = 'object'
    )
    select x.direction, x.occurred_at, x.duration_ms,
           app.call_number_normalize(x.brut) as numero
      from recus x
     where x.direction in ('incoming', 'outgoing', 'missed', 'rejected', 'blocked')
       and x.occurred_at >= v_since and x.occurred_at <= now() + interval '10 minutes'
       and char_length(coalesce(x.brut, '')) <= 256
  loop
    if app.call_number_protected(r_call.numero) then
      continue;
    end if;
    v_hash := app.call_counterparty_code(d.family_id, r_call.numero);
    v_ev_id := null;

    insert into public.comm_events (family_id, child_id, device_id, kind, direction,
                                    counterparty_hash, counterparty_last4, duration_ms, occurred_at)
    values (
      d.family_id, d.child_id, d.id, 'call', r_call.direction::app.comm_direction,
      v_hash, app.call_number_last4(r_call.numero),
      case when r_call.duration_ms ~ '^[0-9]{1,10}$' then r_call.duration_ms::bigint end,
      r_call.occurred_at
    )
    on conflict on constraint comm_events_dedup_key do nothing
    returning id into v_ev_id;

    if v_ev_id is not null and v_store_full and v_secret is not null and nullif(r_call.numero, '') is not null then
      insert into app.call_full_numbers (comm_event_id, family_id, child_id, device_id, number_enc)
      values (v_ev_id, d.family_id, d.child_id, d.id, extensions.pgp_sym_encrypt(r_call.numero, v_secret))
      on conflict (comm_event_id) do nothing;
    end if;
  end loop;

  return jsonb_build_object('status', 'ok');
end;
$$;
revoke execute on function public.calls_report(uuid, jsonb) from public, anon;
grant  execute on function public.calls_report(uuid, jsonb) to authenticated;

-- 7) Lecture parent : renvoie les appels avec le numéro complet déchiffré (si accord actif)
--    et le nom donné par le parent (Lot 39). Si l'enfant a refusé ou arrêté le partage
--    (aucun appareil actif), renvoie un tableau vide (B2).
create or replace function public.calls_list_with_numbers(
  p_child_id uuid,
  p_limit    integer default 500
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  c        public.children := app.calls_managed_child(p_child_id);
  v_secret text;
  v_lim    integer := greatest(1, least(coalesce(p_limit, 500), 1000));
begin
  -- Lot B2 : lorsque le partage n'est actif sur aucun appareil, calls_list_with_numbers
  -- ne déchiffre aucun numéro et renvoie [] ; l'historique déjà partagé dans comm_events
  -- reste régi par docs/26 (effacement par le parent ou expiration à 90 jours).
  if not exists (
    select 1 from public.devices d
     where d.child_id = c.id
       and d.revoked_at is null
       and app.calls_sharing_status(d.id) = 'on'
  ) then
    return '[]'::jsonb;
  end if;

  select h.hmac_secret into v_secret from app.call_hash_config h where h.id;

  return coalesce((
    select jsonb_agg(row_json order by occurred_at desc)
      from (
        select e.occurred_at,
               jsonb_build_object(
                 'id', e.id,
                 'child_id', e.child_id,
                 'device_id', e.device_id,
                 'kind', e.kind,
                 'direction', e.direction,
                 'counterparty_hash', e.counterparty_hash,
                 'counterparty_last4', e.counterparty_last4,
                 'full_number', case
                   when fn.number_enc is not null
                    and v_secret is not null
                    and ed.revoked_at is null
                    and app.calls_sharing_status(e.device_id) = 'on'
                     then extensions.pgp_sym_decrypt(fn.number_enc, v_secret)
                   else null
                 end,
                 'contact_name', cc.display_name,
                 'duration_ms', e.duration_ms,
                 'occurred_at', e.occurred_at,
                 'created_at', e.created_at
               ) as row_json
          from public.comm_events e
          left join public.devices ed on ed.id = e.device_id
          left join app.call_full_numbers fn on fn.comm_event_id = e.id
          left join public.call_contacts cc
            on cc.child_id = e.child_id and cc.counterparty_hash = e.counterparty_hash
         where e.child_id = c.id
         order by e.occurred_at desc
         limit v_lim
      ) q
  ), '[]'::jsonb);
end;
$$;
revoke execute on function public.calls_list_with_numbers(uuid, integer) from public, anon;
grant  execute on function public.calls_list_with_numbers(uuid, integer) to authenticated;
comment on function public.calls_list_with_numbers(uuid, integer) is
  'Lot B2 + Lot 39 : appels de l''enfant avec numéro entier déchiffré uniquement si l''accord est actif sur l''appareil d''origine non révoqué, et nom donné par le parent. Renvoie [] si le partage n''est actif sur aucun appareil (l''historique déjà partagé reste géré selon docs/26).';

-- Retrait d'un appareil (revoked_at) : effacement immédiat côté serveur des numéros complets chiffrés de cet appareil.
create or replace function app.trg_devices_revoke_purge_calls()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.revoked_at is null and new.revoked_at is not null then
    delete from app.call_full_numbers where device_id = new.id;
  end if;
  return new;
end;
$$;
revoke execute on function app.trg_devices_revoke_purge_calls() from public, anon, authenticated;

drop trigger if exists trg_devices_revoke_purge_calls on public.devices;
create trigger trg_devices_revoke_purge_calls
  after update of revoked_at on public.devices
  for each row execute function app.trg_devices_revoke_purge_calls();

-- 8) Export RGPD pour call_contacts
create or replace function app.export_call_contacts(p_child uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'counterparty_hash', t.counterparty_hash,
    'display_name', t.display_name,
    'updated_at', t.updated_at
  ) order by t.display_name), '[]'::jsonb)
    from public.call_contacts t where t.child_id = p_child;
$$;
revoke execute on function app.export_call_contacts(uuid) from public, anon;
grant  execute on function app.export_call_contacts(uuid) to authenticated;

insert into app.rgpd_export_parts (key, fn, note) values
  ('call_contacts', 'app.export_call_contacts', 'Lot 39 : noms donnés par un parent aux correspondants d''appels')
on conflict (key) do update set fn = excluded.fn, note = excluded.note;

do $$
begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
