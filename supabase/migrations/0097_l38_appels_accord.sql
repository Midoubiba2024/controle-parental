-- =============================================================================
-- LOT 38 (2/2) — Appels : l'accord de l'enfant pour le détail de ses appels.
--
-- Sans accord de l'enfant, RIEN n'est lu dans son journal d'appels, rien n'est
-- envoyé, rien n'est enregistré. Avec son accord : des métadonnées seulement (type,
-- date, heure, durée, 4 derniers chiffres du numéro). Jamais le contenu d'un appel,
-- jamais un nom de contact, jamais le numéro entier, jamais un appel d'urgence ou
-- d'aide (0096, docs/26-APPELS-ACCORD.md).
--
-- CE FICHIER :
--   1. app.legal_calls_version : première version des textes qui décrit ces appels.
--   2. public.call_consent_requests : demandes du parent (une seule en attente par
--      enfant ; « reçue » = date de la première lecture par un téléphone).
--   3. public.call_sharing : l'accord, PAR TÉLÉPHONE APPAIRÉ. Un nouvel appairage
--      crée un nouvel appareil : il commence toujours « coupé ».
--   4. Règles communes (âge, textes, délai entre deux demandes, état en vigueur).
--   5. Parent : calls_consent_view, calls_consent_request, calls_consent_stop.
--      Le parent demande, ou arrête. Il ne peut JAMAIS accepter à la place de l'enfant.
--   6. Téléphone de l'enfant : calls_consent_sync, calls_consent_answer.
--      Un accord est limité en nombre ; un refus ou un retrait, JAMAIS.
--   7. calls_report : seule porte d'entrée des appels.
--   8. Droit d'accès (export) et conservation.
--
-- Chaque accord pose un nouveau plancher (« since », heure du SERVEUR) : ni les
-- appels d'avant, ni ceux passés entre un retrait et un nouvel accord ne sont reçus.
--
-- Registre des accords (public.consents, 0048) : finalité « call_details », une
-- ligne par décision, device_id laissé vide (sinon ces lignes épuiseraient la limite
-- quotidienne de child_record_assent, et l'enfant ne pourrait plus répondre sur la
-- supervision). L'appareil est dans call_sharing.
--
-- ADDITIF, IDEMPOTENT. Dépend de 0031, 0045 à 0050, 0061, 0086, 0087 et 0096.
-- =============================================================================

-- =============================================================================
-- 1) Textes qui décrivent les appels
--    Volontairement plus récente que la version en vigueur au moment de ce fichier :
--    personne ne peut accepter avant que les textes décrivent ce partage (0098).
-- =============================================================================
create or replace function app.legal_calls_version()
returns text
language sql immutable set search_path = ''
as $$ select '2026-12-26'::text $$;
revoke execute on function app.legal_calls_version() from public, anon;
grant  execute on function app.legal_calls_version() to authenticated;
comment on function app.legal_calls_version() is
  'LOT38 : version minimale des textes pour le détail des appels. La monter demande un nouvel accord de l''enfant (et une nouvelle attestation avant 15 ans).';

-- Attestation d'un parent sur ces textes (même modèle que Telegram, 0087).
create or replace function app.has_calls_attestation(p_child uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$ select app.has_attestation_since(p_child, app.legal_calls_version()); $$;
revoke execute on function app.has_calls_attestation(uuid) from public, anon;
grant  execute on function app.has_calls_attestation(uuid) to authenticated;

-- =============================================================================
-- 2) Demandes du parent
-- =============================================================================
create table if not exists public.call_consent_requests (
  id            uuid primary key default gen_random_uuid(),
  family_id     uuid not null references public.families (id) on delete cascade,
  child_id      uuid not null references public.children (id) on delete cascade,
  requested_by  uuid references auth.users (id) on delete set null,
  requested_at  timestamptz not null default now(),
  received_at   timestamptz,
  status        text not null default 'pending' check (status in ('pending', 'accepted', 'refused', 'cancelled')),
  answered_at   timestamptz,
  check ((status = 'pending') = (answered_at is null))
);
create unique index if not exists call_consent_requests_one_pending
  on public.call_consent_requests (child_id) where status = 'pending';
create index if not exists idx_call_consent_requests_child
  on public.call_consent_requests (child_id, requested_at desc);
comment on table public.call_consent_requests is
  'LOT38 : demandes d''accord du parent pour le détail des appels. received_at = première lecture par un téléphone de l''enfant.';

alter table public.call_consent_requests enable row level security;
do $$ begin
  create policy call_consent_requests_select on public.call_consent_requests
    for select to authenticated
    using (app.is_parent_of(family_id) or coalesce(child_id = app.current_child_id(), false));
exception when duplicate_object then null; end $$;
-- Aucune policy d'écriture : RPC uniquement.
revoke all on public.call_consent_requests from anon, authenticated;
grant select on public.call_consent_requests to authenticated;

-- =============================================================================
-- 3) L'accord, par téléphone appairé
-- =============================================================================
create table if not exists public.call_sharing (
  device_id        uuid primary key references public.devices (id) on delete cascade,
  family_id        uuid not null references public.families (id) on delete cascade,
  child_id         uuid not null references public.children (id) on delete cascade,
  active           boolean not null default false,
  since            timestamptz,                    -- début de l'accord en cours (plancher)
  basis            text check (basis in ('child_assent', 'child_consent')),
  text_version     text,                           -- textes montrés à l'enfant quand il a accepté
  decision         text check (decision in ('accepted', 'refused', 'withdrawn', 'stopped')),
  decided_at       timestamptz,
  stop_count       integer not null default 0 check (stop_count >= 0),
  supported_since  timestamptz not null default now(),
  can_read         boolean,                        -- autorisation Android donnée sur ce téléphone
  check (not active or (since is not null and basis is not null and text_version is not null))
);
create index if not exists idx_call_sharing_child on public.call_sharing (child_id);
comment on table public.call_sharing is
  'LOT38 : par téléphone appairé, l''accord de l''enfant pour le détail de ses appels. Une ligne existe dès que l''application sait lire une demande (supported_since). stop_count = arrêts et annulations du parent.';

alter table public.call_sharing enable row level security;
do $$ begin
  create policy call_sharing_select on public.call_sharing
    for select to authenticated
    using (app.is_parent_of(family_id) or coalesce(child_id = app.current_child_id(), false));
exception when duplicate_object then null; end $$;
revoke all on public.call_sharing from anon, authenticated;
grant select on public.call_sharing to authenticated;

-- =============================================================================
-- 4) Règles communes
-- =============================================================================
-- Avant 15 ans : l'accord de l'enfant (avec l'attestation d'un parent). À partir de
-- 15 ans : le consentement du jeune. Même seuil que child_record_assent (0048).
create or replace function app.calls_basis(p_birth date)
returns text
language sql stable set search_path = ''
as $$
  select case when p_birth is not null and app.age_years(p_birth) >= 15 then 'child_consent' else 'child_assent' end;
$$;
revoke execute on function app.calls_basis(date) from public, anon, authenticated;

create or replace function app.calls_terms_ok(p_child uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select app.calls_basis(c.birth_date) = 'child_consent' from public.children c where c.id = p_child), false)
      or app.has_calls_attestation(p_child);
$$;
revoke execute on function app.calls_terms_ok(uuid) from public, anon, authenticated;

-- État EN VIGUEUR sur un téléphone, seule règle lue par toutes les fonctions :
--   'on'    : partage en cours ;
--   'age'   : l'accord ne correspond plus à l'âge (15 ans passés : le jeune choisit
--             lui-même ; date de naissance corrigée : il faut l'attestation d'un parent) ;
--   'terms' : accord donné sur des textes devenus trop anciens, à redemander ;
--   'off'   : coupé (jamais accepté, refusé, retiré, arrêté, téléphone retiré…).
create or replace function app.calls_sharing_status(p_device uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select case when not s.active then 'off'
                when s.basis <> app.calls_basis(c.birth_date) then 'age'
                when s.text_version < app.legal_calls_version() then 'terms'
                else 'on' end
      from public.call_sharing s
      join public.devices d  on d.id = s.device_id and d.child_id = s.child_id and d.revoked_at is null
      join public.children c on c.id = s.child_id and c.supervision_ended_at is null
     where s.device_id = p_device), 'off');
$$;
revoke execute on function app.calls_sharing_status(uuid) from public, anon, authenticated;

-- Après un refus ou un retrait de l'enfant : 7 jours avant une nouvelle demande.
-- (Un arrêt ou une annulation par le parent n'ouvre pas ce délai.)
create or replace function app.calls_next_request_at(p_child uuid)
returns timestamptz
language sql stable security definer set search_path = ''
as $$
  select case when not k.granted and k.created_at > now() - interval '7 days'
              then k.created_at + interval '7 days' end
    from public.consents k
   where k.child_id = p_child and k.purpose = 'call_details'
     and k.basis in ('child_assent', 'child_consent')
   order by k.created_at desc
   limit 1;
$$;
revoke execute on function app.calls_next_request_at(uuid) from public, anon, authenticated;

-- Une décision à la fois par enfant (demande, réponse, arrêt).
create or replace function app.calls_consent_lock(p_child uuid)
returns void
language sql volatile set search_path = ''
as $$ select pg_advisory_xact_lock(hashtext('public.calls_consent'), hashtext(p_child::text)); $$;
revoke execute on function app.calls_consent_lock(uuid) from public, anon, authenticated;

-- Le téléphone qui appelle : appairé, non révoqué, et bien celui qu'il annonce (un
-- envoi préparé avant un nouvel appairage ne peut pas arriver dans le nouveau).
create or replace function app.calls_calling_device(p_device_id uuid)
returns public.devices
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  d     public.devices;
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  select x.* into d from public.devices x
   where x.id = p_device_id and x.auth_user_id = v_uid and x.revoked_at is null;
  if d.id is null then
    raise exception 'device_required' using errcode = '42501';
  end if;
  return d;
end;
$$;
revoke execute on function app.calls_calling_device(uuid) from public, anon, authenticated;

-- L'enfant désigné par un adulte de SA famille.
create or replace function app.calls_managed_child(p_child_id uuid)
returns public.children
language plpgsql stable security definer set search_path = ''
as $$
declare
  c public.children;
begin
  perform app.assert_adult();
  select x.* into c from public.children x where x.id = p_child_id;
  if c.id is null or not app.is_parent_of(c.family_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return c;
end;
$$;
revoke execute on function app.calls_managed_child(uuid) from public, anon, authenticated;

-- Ce que voit la console.
create or replace function app.calls_consent_state(p_child uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'basis',           app.calls_basis(c.birth_date),
    'terms_ok',        app.calls_terms_ok(c.id),
    'terms_version',   app.legal_calls_version(),
    -- Téléphones appairés ; supported = l'application sait lire une demande.
    'phones',          coalesce((
      select jsonb_agg(jsonb_build_object(
               'device_id', d.id, 'supported', s.device_id is not null,
               'sharing', x.sharing, 'since', case when x.sharing = 'on' then s.since end,
               'can_read', s.can_read, 'decision', s.decision, 'decided_at', s.decided_at)
             order by d.created_at, d.id)
        from public.devices d
        cross join lateral (select app.calls_sharing_status(d.id) as sharing) x
        left join public.call_sharing s on s.device_id = d.id
       where d.child_id = c.id and d.revoked_at is null), '[]'::jsonb),
    'request',         (
      select jsonb_build_object('id', r.id, 'status', r.status, 'requested_at', r.requested_at,
                                'received_at', r.received_at, 'answered_at', r.answered_at)
        from public.call_consent_requests r
       where r.child_id = c.id
       order by r.requested_at desc
       limit 1),
    'next_request_at', app.calls_next_request_at(c.id),
    'server_time',     now())
    from public.children c
   where c.id = p_child;
$$;
revoke execute on function app.calls_consent_state(uuid) from public, anon, authenticated;

-- Ce que voit le téléphone de l'enfant.
create or replace function app.calls_device_state(p_device uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'sharing',     x.sharing,
    'since',       case when x.sharing = 'on' then s.since end,
    'decision',    s.decision,
    'decided_at',  s.decided_at,
    'stops',       coalesce(s.stop_count, 0),
    'basis',       app.calls_basis(c.birth_date),
    'terms_ok',    app.calls_terms_ok(c.id),
    'request',     case when x.sharing <> 'on' then (
      select jsonb_build_object('id', r.id, 'requested_at', r.requested_at)
        from public.call_consent_requests r
       where r.child_id = c.id and r.status = 'pending') end,
    'server_time', now())
    from public.devices d
    join public.children c on c.id = d.child_id
    cross join lateral (select app.calls_sharing_status(d.id) as sharing) x
    left join public.call_sharing s on s.device_id = d.id
   where d.id = p_device;
$$;
revoke execute on function app.calls_device_state(uuid) from public, anon, authenticated;

-- =============================================================================
-- 5) Parent : voir, demander, arrêter
-- =============================================================================
create or replace function public.calls_consent_view(p_child_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  c public.children := app.calls_managed_child(p_child_id);
begin
  return app.calls_consent_state(c.id);
end;
$$;
revoke execute on function public.calls_consent_view(uuid) from public, anon;
grant  execute on function public.calls_consent_view(uuid) to authenticated;
comment on function public.calls_consent_view(uuid) is
  'LOT38 : état de l''accord « appels » d''un enfant pour la console (adulte de la famille).';

create or replace function public.calls_consent_request(p_child_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c    public.children := app.calls_managed_child(p_child_id);
  v_id uuid;
begin
  if c.supervision_ended_at is not null then
    raise exception 'supervision_ended' using errcode = '42501';
  end if;
  perform app.calls_consent_lock(c.id);
  if not app.calls_terms_ok(c.id) then
    raise exception 'calls_terms_required' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.devices d where d.child_id = c.id and d.revoked_at is null) then
    raise exception 'calls_no_phone' using errcode = 'P0001';
  end if;
  -- Déjà partagé, et aucun autre téléphone capable de répondre.
  if exists (select 1 from public.devices d where d.child_id = c.id and app.calls_sharing_status(d.id) = 'on')
     and not exists (select 1 from public.call_sharing s join public.devices d on d.id = s.device_id
                      where s.child_id = c.id and d.revoked_at is null and app.calls_sharing_status(d.id) <> 'on') then
    raise exception 'calls_already_shared' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.call_consent_requests r where r.child_id = c.id and r.status = 'pending') then
    raise exception 'calls_request_pending' using errcode = 'P0001';
  end if;
  if app.calls_next_request_at(c.id) is not null then
    raise exception 'calls_request_too_soon' using errcode = 'P0001';
  end if;
  -- Une notification part à chaque demande : demander, annuler, redemander sans fin
  -- serait une pression sur l'enfant.
  if (select count(*) from public.call_consent_requests r
       where r.child_id = c.id and r.requested_at > now() - interval '24 hours') >= 3 then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;

  insert into public.call_consent_requests (family_id, child_id, requested_by)
  values (c.family_id, c.id, (select auth.uid())) returning id into v_id;
  perform app.audit(c.family_id, 'calls.requested', c.id, 'call_consent_requests', v_id);
  return app.calls_consent_state(c.id);
end;
$$;
revoke execute on function public.calls_consent_request(uuid) from public, anon;
grant  execute on function public.calls_consent_request(uuid) to authenticated;
comment on function public.calls_consent_request(uuid) is
  'LOT38 : un parent demande à l''enfant son accord pour le détail des appels. Une seule demande en attente ; 7 jours après un refus ou un retrait. Erreurs : calls_terms_required, calls_no_phone, calls_already_shared, calls_request_pending, calls_request_too_soon, too_many_requests.';

-- Arrêter le partage, ou annuler une demande sans réponse. Sans effet (ni journal)
-- s'il n'y a ni partage ni demande. L'enfant peut réactiver ensuite.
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
  update public.call_consent_requests r set status = 'cancelled', answered_at = now()
   where r.child_id = c.id and r.status = 'pending' returning r.id into v_request;
  select array_agg(s.device_id) into v_stopped from public.call_sharing s where s.child_id = c.id and s.active;
  if v_request is null and v_stopped is null then
    return app.calls_consent_state(c.id);
  end if;

  -- stop_count : un accord donné sur le téléphone AVANT qu'il apprenne cet arrêt ne
  -- l'annule pas (calls_consent_answer).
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
comment on function public.calls_consent_stop(uuid) is
  'LOT38 : un parent arrête le partage des appels, ou annule sa demande. L''historique déjà partagé reste (public.history_erase l''efface).';

-- =============================================================================
-- 6) Téléphone de l'enfant : lire une demande, répondre, activer, couper
-- =============================================================================
create or replace function public.calls_consent_sync(p_device_id uuid, p_can_read boolean default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  d public.devices := app.calls_calling_device(p_device_id);
begin
  perform app.calls_consent_lock(d.child_id);
  -- Écritures seulement quand quelque chose change : le téléphone relit souvent.
  insert into public.call_sharing (device_id, family_id, child_id, can_read)
  values (d.id, d.family_id, d.child_id, p_can_read)
  on conflict (device_id) do nothing;
  update public.call_sharing s set can_read = p_can_read
   where s.device_id = d.id and s.can_read is distinct from p_can_read;
  update public.call_consent_requests r set received_at = now()
   where r.child_id = d.child_id and r.status = 'pending' and r.received_at is null;
  return app.calls_device_state(d.id);
end;
$$;
revoke execute on function public.calls_consent_sync(uuid, boolean) from public, anon;
grant  execute on function public.calls_consent_sync(uuid, boolean) to authenticated;
comment on function public.calls_consent_sync(uuid, boolean) is
  'LOT38 : le téléphone lit la demande en attente et l''état du partage. Une application qui n''appelle jamais cette fonction est trop ancienne : la console ne promet rien.';

-- La décision de l'enfant. Fonction rejouable (réponse perdue, file hors réseau) :
-- elle amène à un ÉTAT, elle n'ajoute rien si cet état est déjà atteint.
-- p_request_id : la demande qu'il refuse (NULL : interrupteur des réglages) ; un refus
--                ne ferme que CETTE demande, un accord ferme celle qui attend.
-- p_stops      : nombre d'arrêts du parent connus du téléphone au moment du choix.
-- Réponse : l'état du téléphone, plus « result » :
--   ok | terms_required | update_required | stopped_meanwhile | rate_limited.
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
  -- Attend la fin d'un envoi d'appels en cours : après cette ligne, plus aucun ne passe.
  select x.* into s from public.call_sharing x where x.device_id = d.id for update;
  v_basis := app.calls_basis(c.birth_date);

  -- --- Refus ou retrait : jamais limité, jamais refusé --------------------------------
  if not p_accept then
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

  -- --- Accord ---------------------------------------------------------------------------
  if app.calls_sharing_status(d.id) = 'on' then
    null;                                    -- déjà en cours : le plancher ne bouge pas
  elsif (app.legal_version_ok(p_version) and p_version >= app.legal_calls_version()) is not true then
    v_result := 'update_required';           -- l'application montre des textes trop anciens
  elsif not app.calls_terms_ok(c.id) then
    v_result := 'terms_required';
  elsif coalesce(p_stops, 0) < s.stop_count then
    v_result := 'stopped_meanwhile';         -- le parent a arrêté sans que le téléphone le sache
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
comment on function public.calls_consent_answer(uuid, boolean, uuid, integer, text, text) is
  'LOT38 : l''enfant accepte, refuse, active ou coupe le partage du détail de ses appels, depuis SON téléphone. Un refus ou un retrait n''est jamais limité.';

-- =============================================================================
-- 7) Envoi des appels : SEULE porte d'entrée de comm_events
--    p_calls : [{ "number": texte ou null, "direction": …, "duration_ms": entier ou
--    null, "occurred_at": date ISO }], 200 lignes au plus.
--    Réponse : { "status": "ok" | "not_shared" | "rate_limited" }, sans aucun compte
--    (un compte révélerait qu'un appel d'urgence ou d'aide a été écarté).
--    Le numéro est remplacé ici même par son code et ses 4 derniers chiffres ; il n'est
--    ni gardé, ni journalisé, ni renvoyé, et n'apparaît dans aucun message d'erreur.
-- =============================================================================
-- Date ISO lisible, sinon NULL : jamais d'erreur qui citerait la valeur reçue.
create or replace function app.calls_instant(p_text text)
returns timestamptz
language plpgsql stable set search_path = ''
as $$
begin
  if p_text ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$' then
    return p_text::timestamptz;
  end if;
  return null;
exception when data_exception then
  return null;
end;
$$;
revoke execute on function app.calls_instant(text) from public, anon, authenticated;

create or replace function public.calls_report(p_device_id uuid, p_calls jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  d       public.devices := app.calls_calling_device(p_device_id);
  v_since timestamptz;
  v_n     integer;
begin
  if jsonb_typeof(p_calls) is distinct from 'array' then
    raise exception 'invalid_calls' using errcode = '22023';
  end if;
  v_n := jsonb_array_length(p_calls);
  if v_n > 200 then
    raise exception 'invalid_calls' using errcode = '22023';
  end if;

  -- « for share » : un retrait en cours est attendu, puis respecté.
  select s.since into v_since from public.call_sharing s where s.device_id = d.id for share;
  if app.calls_sharing_status(d.id) <> 'on' then
    return jsonb_build_object('status', 'not_shared');
  end if;
  if v_n + (select count(*) from public.comm_events e
             where e.device_id = d.id and e.created_at > now() - interval '24 hours') > 1000 then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  with recus as materialized (
    select r.value ->> 'direction'                       as direction,
           app.calls_instant(r.value ->> 'occurred_at')  as occurred_at,
           r.value ->> 'duration_ms'                     as duration_ms,
           r.value ->> 'number'                          as brut
      from jsonb_array_elements(p_calls) r(value)
  ), appels as materialized (
    select x.direction, x.occurred_at, x.duration_ms, app.call_number_normalize(x.brut) as numero
      from recus x
     where x.direction in ('incoming', 'outgoing', 'missed', 'rejected', 'blocked')
       -- Ni avant l'accord, ni dans le futur (10 minutes : horloges mal réglées).
       and x.occurred_at >= v_since and x.occurred_at <= now() + interval '10 minutes'
       and char_length(coalesce(x.brut, '')) <= 256
  )
  insert into public.comm_events (family_id, child_id, device_id, kind, direction,
                                  counterparty_hash, counterparty_last4, duration_ms, occurred_at)
  select d.family_id, d.child_id, d.id, 'call', a.direction::app.comm_direction,
         app.call_counterparty_code(d.family_id, a.numero), app.call_number_last4(a.numero),
         case when a.duration_ms ~ '^[0-9]{1,10}$' then a.duration_ms::bigint end,
         a.occurred_at
    from appels a
   where not app.call_number_protected(a.numero)        -- urgence et aide : jamais
  on conflict on constraint comm_events_dedup_key do nothing;

  return jsonb_build_object('status', 'ok');
end;
$$;
revoke execute on function public.calls_report(uuid, jsonb) from public, anon;
grant  execute on function public.calls_report(uuid, jsonb) to authenticated;
comment on function public.calls_report(uuid, jsonb) is
  'LOT38 : envoi des appels par le téléphone, seulement si l''enfant l''a accepté. Le numéro devient un code et ses 4 derniers chiffres avant l''enregistrement ; urgence et aide ignorées sans erreur ni compte.';

-- =============================================================================
-- 8) Droit d'accès et conservation
-- =============================================================================
create or replace function app.export_call_consent_requests(p_child uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.requested_at), '[]'::jsonb)
    from public.call_consent_requests t where t.child_id = p_child;
$$;
revoke execute on function app.export_call_consent_requests(uuid) from public, anon;
grant  execute on function app.export_call_consent_requests(uuid) to authenticated;

create or replace function app.export_call_sharing(p_child uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.supported_since), '[]'::jsonb)
    from public.call_sharing t where t.child_id = p_child;
$$;
revoke execute on function app.export_call_sharing(uuid) from public, anon;
grant  execute on function app.export_call_sharing(uuid) to authenticated;

insert into app.rgpd_export_parts (key, fn, note) values
  ('call_consent_requests', 'app.export_call_consent_requests', 'LOT 38 : demandes d''accord pour le détail des appels'),
  ('call_sharing',          'app.export_call_sharing',          'LOT 38 : accord pour le détail des appels, par téléphone')
on conflict (key) do update set fn = excluded.fn, note = excluded.note;

-- Les appels eux-mêmes gardent leur règle (90 jours, 0050) et l'accord son registre
-- (public.consents). Une demande encore en attente n'est jamais supprimée.
insert into app.retention_rules (name, relation, ts_expr, keep, condition, note) values
  ('call_consent_requests_closed', 'public.call_consent_requests', 'answered_at', interval '365 days', null,
     'Demandes d''accord « appels » traitées ou annulées : 1 an.'),
  ('call_sharing_revoked', 'public.call_sharing',
     '(select d.revoked_at from public.devices d where d.id = call_sharing.device_id)', interval '365 days', null,
     'Réglage « appels » d''un téléphone retiré : 1 an après son retrait.')
on conflict (name) do update
  set relation = excluded.relation, ts_expr = excluded.ts_expr, keep = excluded.keep,
      condition = excluded.condition, note = excluded.note;

-- --- Compatibilité LOT 15 : règle de double authentification et gardes famille ---------
do $$
begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
