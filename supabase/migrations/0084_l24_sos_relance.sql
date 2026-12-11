-- =============================================================================
-- LOT 24 — SOS répété : un nouvel appui pendant un SOS en cours est un signal
-- d'urgence. Il ne crée PAS de nouvel épisode (l'appli réutilise le SOS en cours),
-- mais il n'est jamais perdu :
--   * public.sos_events.repress_count / last_repress_at : chaque appui répété est
--     compté sur l'épisode (console : « Léa a appuyé de nouveau sur SOS (×3, dernier
--     à 21:27) ») ;
--   * public.sos_repress(p_sos) : RPC de l'APPAREIL de l'enfant (SECURITY DEFINER ;
--     SOS de l'enfant courant, émis par un appareil à lui, encore ouvert). Elle compte
--     l'appui et ALERTE de nouveau les parents (notification + SMS / WhatsApp quand ils
--     sont configurés) AU PLUS UNE FOIS PAR 2 MINUTES ET PAR SOS
--     (app.sos_realert_due, même règle que SosRealert côté appli) : le premier appui
--     de relance alerte toujours ; les suivants dans la fenêtre sont seulement comptés.
--     Après « Aide en route », la relance alerte quand même (détail after_help) ;
--   * relais : nouveau type d'envoi 'repress' (« Relance : … ») — mise en file,
--     plafonds, revalidation à l'envoi et charge utile étendus en conséquence.
-- Aucune colonne écrite par le client : garde app.sos_guard_repress. Après la
-- clôture, la RPC répond « resolved » et l'appli crée un NOUVEL épisode.
--
-- L'Edge Function sos-relay doit être redéployée avec ce lot (texte « Relance ») ;
-- une version plus ancienne refuse proprement le type inconnu (envoi « rejected »).
--
-- ADDITIF, IDEMPOTENT.
-- =============================================================================

alter table public.sos_events add column if not exists repress_count integer not null default 0;
alter table public.sos_events add column if not exists last_repress_at timestamptz;
alter table public.sos_events add column if not exists last_realert_at timestamptz;
do $$ begin
  alter table public.sos_events add constraint sos_events_repress_count_bounds
    check (repress_count between 0 and 100000);
exception when duplicate_object then null; end $$;
comment on column public.sos_events.repress_count is
  'LOT24 : appuis répétés sur SOS pendant cet épisode (public.sos_repress). Aucun contenu.';
comment on column public.sos_events.last_repress_at is 'LOT24 : heure serveur du dernier appui répété.';
comment on column public.sos_events.last_realert_at is
  'LOT24 : heure serveur de la dernière nouvelle alerte aux parents pour un appui répété (au plus une par 2 min).';

-- --- Ni le téléphone ni un parent n'écrivent ces colonnes directement --------------
create or replace function app.sos_guard_repress()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if coalesce(new.repress_count, 0) <> 0 or new.last_repress_at is not null or new.last_realert_at is not null then
        raise exception 'sos : relances réservées au serveur' using errcode = '42501';
      end if;
    elsif new.repress_count is distinct from old.repress_count
       or new.last_repress_at is distinct from old.last_repress_at
       or new.last_realert_at is distinct from old.last_realert_at then
      raise exception 'sos : relances réservées au serveur' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function app.sos_guard_repress() from public, anon;
create or replace trigger trg_sos_guard_repress
  before insert or update on public.sos_events
  for each row execute function app.sos_guard_repress();

-- --- Règle PURE : une nouvelle alerte au plus toutes les 2 minutes, par SOS ---------
create or replace function app.sos_realert_due(p_last timestamptz, p_now timestamptz)
returns boolean
language sql immutable set search_path = ''
as $$
  select p_last is null or p_now - p_last >= interval '2 minutes';
$$;
revoke execute on function app.sos_realert_due(timestamptz, timestamptz) from public, anon, authenticated;

-- --- Type d'envoi 'repress' --------------------------------------------------------
alter table app.sos_relay_outbox drop constraint if exists sos_relay_outbox_kind_check;
alter table app.sos_relay_outbox add constraint sos_relay_outbox_kind_check
  check (kind in ('sos', 'update', 'ended', 'test', 'code', 'repress'));

-- Définitions de 0071, étendues au type 'repress' (le reste à l'identique).
create or replace function app.relay_counted(p_family uuid, p_channel text, p_sos uuid, p_since timestamptz)
returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::integer from app.sos_relay_outbox o
   where o.family_id = p_family and o.channel = p_channel
     and o.kind in ('sos', 'update', 'ended', 'repress')
     and o.status in ('pending', 'sending', 'sent')
     and (p_sos is null or o.sos_id = p_sos)
     and (p_since is null or o.created_at > p_since);
$$;
revoke execute on function app.relay_counted(uuid, text, uuid, timestamptz) from public, anon, authenticated;

create or replace function app.relay_enqueue(p_sos uuid, p_kind text)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  s        public.sos_events%rowtype;
  cfg      app.relay_config%rowtype;
  r        record;
  v_cap    boolean;
  v_reason text;
  n        integer := 0;
begin
  select * into s from public.sos_events where id = p_sos;
  if not found then return 0; end if;
  select * into cfg from app.relay_config where id;
  if not found then return 0; end if;
  -- SMS / WhatsApp seulement si le parent a accepté les textes EN VIGUEUR pour cet
  -- enfant (ils décrivent ces envois, le prestataire et le transfert hors UE) — vérifié
  -- par canal avec app.relay_child_channel_ok ci-dessous. La notification et la console
  -- ne dépendent pas de cette condition.
  -- Sérialise les mises en file d'un même SOS (plafonds exacts).
  perform pg_advisory_xact_lock(hashtextextended('cp.relay:' || s.family_id::text, 0));

  for r in
    select p.id as phone_id, p.user_id, ch.channel
      from public.memberships m
      join auth.users u on u.id = m.user_id and u.is_anonymous is not true
      join public.parent_phones p on p.user_id = m.user_id and p.verified_at is not null
      cross join lateral (values ('sms'), ('whatsapp')) as ch(channel)
     where m.family_id = s.family_id and m.role in ('owner', 'parent', 'guardian')
       and ((ch.channel = 'sms' and p.sms_enabled) or (ch.channel = 'whatsapp' and p.whatsapp_enabled))
     order by p.created_at
  loop
    continue when not app.relay_child_channel_ok(s.child_id, r.channel);
    if p_kind = 'update' then
      -- Message ajouté : un envoi encore en attente vers ce numéro portera aussi ce
      -- texte (le contenu est composé au moment de l'envoi) — regroupement.
      continue when exists (select 1 from app.sos_relay_outbox o
                             where o.sos_id = p_sos and o.phone_id = r.phone_id and o.channel = r.channel
                               and o.kind in ('sos', 'update') and o.status = 'pending');
    elsif p_kind = 'ended' then
      -- « SOS terminé » seulement vers un numéro qui a reçu le SOS.
      continue when not exists (select 1 from app.sos_relay_outbox o
                                 where o.sos_id = p_sos and o.phone_id = r.phone_id and o.channel = r.channel
                                   and o.kind = 'sos' and o.status in ('sending', 'sent'));
      -- Le SOS encore en attente ne part plus : « terminé » le remplace. Un message
      -- de l'enfant en attente part quand même (il peut compter après la fin).
      update app.sos_relay_outbox set status = 'expired', last_error = 'sos_ended'
       where sos_id = p_sos and phone_id = r.phone_id and channel = r.channel
         and kind in ('sos', 'repress') and status = 'pending';
    elsif p_kind = 'sos' then
      continue when exists (select 1 from app.sos_relay_outbox o
                             where o.sos_id = p_sos and o.phone_id = r.phone_id and o.channel = r.channel and o.kind = 'sos');
    elsif p_kind = 'repress' then
      -- LOT 24 — relance : la fenêtre de 2 min est tenue par public.sos_repress ; une relance
      -- encore en attente vers ce numéro portera le compteur à jour (composé à l'envoi).
      continue when exists (select 1 from app.sos_relay_outbox o
                             where o.sos_id = p_sos and o.phone_id = r.phone_id and o.channel = r.channel
                               and o.kind = 'repress' and o.status = 'pending');
    end if;

    v_cap := false;
    if app.relay_counted(s.family_id, r.channel, p_sos, null) >= cfg.episode_cap then
      v_cap := true; v_reason := 'episode_cap';
    elsif app.relay_counted(s.family_id, r.channel, null, now() - interval '24 hours')
          >= cfg.daily_cap + (case when p_kind in ('sos', 'repress') then cfg.sos_reserve else 0 end) then
      v_cap := true; v_reason := 'daily_cap';
    end if;
    if v_cap then
      -- Une seule trace « plafonné » par numéro, canal et SOS.
      if not exists (select 1 from app.sos_relay_outbox o
                      where o.sos_id = p_sos and o.phone_id = r.phone_id and o.channel = r.channel and o.status = 'capped') then
        insert into app.sos_relay_outbox (kind, channel, family_id, sos_id, user_id, phone_id, status, last_error)
        values (p_kind, r.channel, s.family_id, p_sos, r.user_id, r.phone_id, 'capped', v_reason);
      end if;
      continue;
    end if;

    insert into app.sos_relay_outbox (kind, channel, family_id, sos_id, user_id, phone_id,
                                      max_attempts, next_attempt_at, expires_at)
    values (p_kind, r.channel, s.family_id, p_sos, r.user_id, r.phone_id,
            case when p_kind in ('sos', 'repress') then 10 else 6 end,
            -- Message ajouté : 15 s de regroupement (l'enfant tape souvent plusieurs messages).
            now() + case when p_kind = 'update' then interval '15 seconds' else interval '0' end,
            now() + case when p_kind = 'ended' then interval '30 minutes' else interval '2 hours' end);
    n := n + 1;
  end loop;

  if n > 0 and p_kind <> 'update' then
    begin
      perform app.relay_dispatch(null, p_sos, 20);
    exception when others then
      perform app.alert_log_error('relay_dispatch_immediate', sqlstate, sqlerrm);
    end;
  end if;
  return n;
exception when others then
  perform app.alert_log_error('relay_enqueue', sqlstate, sqlerrm);
  return 0;
end;
$$;
revoke execute on function app.relay_enqueue(uuid, text) from public, anon, authenticated;

create or replace function app.relay_payload(p_outbox uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  o      app.sos_relay_outbox%rowtype;
  cfg    app.relay_config%rowtype;
  s      public.sos_events%rowtype;
  v_name text;
  v_link text;
  v_code text;
  v_photos integer := 0;
begin
  select * into o from app.sos_relay_outbox where id = p_outbox;
  select * into cfg from app.relay_config where id;
  if o.kind = 'code' then
    v_code := o.secret_payload ->> 'code';
    return jsonb_build_object('v', 1, 'lang', 'fr', 'kind', 'code', 'code', v_code);
  end if;
  if o.kind = 'test' then
    return jsonb_build_object('v', 1, 'lang', 'fr', 'kind', 'test',
                              'time', to_char(now() at time zone cfg.time_zone, 'HH24:MI'),
                              'link', coalesce(cfg.console_url, ''));
  end if;
  select * into s from public.sos_events where id = o.sos_id;
  select c.display_name into v_name from public.children c where c.id = s.child_id;
  -- Nombre de photos jointes (0073) : le message dit seulement « à voir dans la console ».
  if to_regprocedure('app.relay_payload_photos(uuid)') is not null then
    execute 'select app.relay_payload_photos($1)' into v_photos using p_outbox;
  end if;
  v_link := case when cfg.console_url is null then '' else
              cfg.console_url || case when position('?' in cfg.console_url) > 0 then '&' else '?' end
              || 'alert=sos&family=' || s.family_id::text || '&child=' || s.child_id::text || '&sos=' || s.id::text end;
  return jsonb_build_object(
    'v', 1, 'lang', 'fr', 'kind', o.kind,
    'child', left(coalesce(v_name, ''), 40),
    'time', to_char(s.started_at at time zone cfg.time_zone, 'HH24:MI'),
    'ended_time', case when s.ended_at is not null then to_char(s.ended_at at time zone cfg.time_zone, 'HH24:MI') end,
    'link', v_link,
    'photos', coalesce(v_photos, 0),
    -- LOT 24 — relance : nombre d'appuis répétés, et après « Aide en route » ?
    'repress', coalesce(s.repress_count, 0),
    'after_help', s.acked_at is not null,
    -- Les 3 derniers messages de l'enfant (rapides : code ; libres : texte).
    'notes', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('q', x.quick_code, 't', x.body)) order by x.created_at)
                         from (select n.quick_code, n.body, n.created_at from public.sos_notes n
                                where n.sos_id = s.id order by n.created_at desc limit 3) x), '[]'::jsonb));
end;
$$;
revoke execute on function app.relay_payload(uuid) from public, anon, authenticated;

create or replace function app.relay_dispatch(p_outbox uuid default null, p_sos uuid default null, p_limit integer default 50)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r     record;
  v_req bigint;
  n     integer := 0;
begin
  for r in
    select o.*, p.phone, p.verified_at, p.sms_enabled, p.whatsapp_enabled, p.user_id as phone_user
      from app.sos_relay_outbox o
      join public.parent_phones p on p.id = o.phone_id
     where o.status = 'pending' and o.next_attempt_at <= now()
       and (p_outbox is null or o.id = p_outbox)
       and (p_sos is null or o.sos_id = p_sos)
     order by (o.kind in ('sos', 'repress')) desc, o.created_at
     limit greatest(1, least(coalesce(p_limit, 50), 200))
     for update of o skip locked
  loop
    if r.expires_at <= now() then
      update app.sos_relay_outbox set status = 'expired', last_error = 'expired' where id = r.id;
      continue;
    end if;
    if not app.relay_channel_ready(r.channel) then
      continue;                                   -- reste en attente (configuration)
    end if;
    -- Destinataire revalidé à l'ENVOI : numéro toujours à lui, vérifié (sauf code),
    -- canal toujours voulu, toujours adulte de la famille.
    if r.phone_user <> r.user_id
       or not app.relay_phone_allowed(r.phone)
       or (r.kind <> 'code' and r.verified_at is null)
       or (r.kind in ('sos', 'update', 'ended', 'repress', 'test')
           and not ((r.channel = 'sms' and r.sms_enabled) or (r.channel = 'whatsapp' and r.whatsapp_enabled) or r.kind = 'test'))
       or (r.family_id is not null and not app.is_family_adult(r.family_id, r.user_id)) then
      update app.sos_relay_outbox set status = 'skipped', last_error = 'recipient_changed' where id = r.id;
      continue;
    end if;
    -- Textes en vigueur toujours attestés pour l'enfant de ce SOS (même prédicat que la mise en file).
    if r.kind in ('sos', 'update', 'ended', 'repress') and not exists (
         select 1 from public.sos_events s where s.id = r.sos_id and app.has_parental_attestation(s.child_id)) then
      update app.sos_relay_outbox set status = 'skipped', last_error = 'terms_required' where id = r.id;
      continue;
    end if;
    -- Un message ajouté à un SOS clos depuis plus de 30 min n'a plus d'objet.
    if r.kind = 'update' and exists (select 1 from public.sos_events s where s.id = r.sos_id
                                       and s.status::text = 'resolved' and s.ended_at < now() - interval '30 minutes') then
      update app.sos_relay_outbox set status = 'expired', last_error = 'sos_ended' where id = r.id;
      continue;
    end if;
    -- LOT 24 — une relance n'a plus d'objet une fois le SOS clos.
    if r.kind = 'repress' and exists (select 1 from public.sos_events s where s.id = r.sos_id and s.status::text = 'resolved') then
      update app.sos_relay_outbox set status = 'expired', last_error = 'sos_ended' where id = r.id;
      continue;
    end if;
    if r.kind = 'code' and (r.secret_payload is null or not exists (select 1 from app.phone_verifications v
                                         where v.phone_id = r.phone_id and v.expires_at > now())) then
      update app.sos_relay_outbox set status = 'expired', last_error = 'code_expired' where id = r.id;
      continue;
    end if;

    v_req := app.relay_post(r.id, r.channel, r.phone, r.kind, app.relay_payload(r.id)::text);
    update app.sos_relay_outbox
       set status = 'sending', attempts = attempts + 1, request_id = v_req, requested_at = clock_timestamp()
     where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function app.relay_dispatch(uuid, uuid, integer) from public, anon, authenticated;

-- --- Appui répété sur SOS (appareil de l'enfant) ----------------------------------
-- Réponse : {repress_count, alerted, after_help, last_repress_at}, ou {error} :
-- 'forbidden' (pas de session), 'not_found' (SOS d'un autre, inconnu), 'resolved'
-- (clos : l'appli crée alors un NOUVEL épisode). Jamais d'exception sur l'alerte.
create or replace function public.sos_repress(p_sos uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s            public.sos_events%rowtype;
  v_alert      boolean;
  v_after_help boolean;
begin
  if (select auth.uid()) is null then return jsonb_build_object('error', 'forbidden'); end if;
  select * into s from public.sos_events where id = p_sos for update;
  if not found or s.child_id is distinct from app.current_child_id()
     or s.device_id is null or not app.device_belongs_to_current_child(s.device_id) then
    return jsonb_build_object('error', 'not_found');
  end if;
  if s.status::text = 'resolved' or s.ended_at is not null then
    return jsonb_build_object('error', 'resolved');
  end if;
  v_alert := app.sos_realert_due(s.last_realert_at, now());
  v_after_help := s.acked_at is not null;
  update public.sos_events
     set repress_count = repress_count + 1,
         last_repress_at = now(),
         last_realert_at = case when v_alert then now() else last_realert_at end
   where id = p_sos
  returning * into s;
  if v_alert then
    begin
      perform app.alert_raise(s.family_id, s.child_id, s.device_id, 'sos', 'critical', 'sos_events', s.id,
                              jsonb_build_object('repress', s.repress_count, 'after_help', v_after_help),
                              null, null, now());
    exception when others then
      perform app.alert_log_error('sos_repress_alert', sqlstate, sqlerrm);
    end;
    begin
      perform app.relay_enqueue(s.id, 'repress');
    exception when others then
      perform app.alert_log_error('sos_repress_relay', sqlstate, sqlerrm);
    end;
  end if;
  return jsonb_build_object('repress_count', s.repress_count, 'alerted', v_alert,
                            'after_help', v_after_help, 'last_repress_at', s.last_repress_at);
end;
$$;
revoke execute on function public.sos_repress(uuid) from public, anon;
grant  execute on function public.sos_repress(uuid) to authenticated;
comment on function public.sos_repress(uuid) is
  'LOT24 : appui répété sur SOS pendant un SOS en cours (appareil de l''enfant) : compté, et nouvelle alerte aux parents au plus une fois par 2 minutes.';
