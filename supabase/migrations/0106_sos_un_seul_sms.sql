-- =============================================================================
-- 0106 — SOS : un seul SMS, sans doublon ni relance immédiate (demande du parent, 26/12/2026).
--
-- Constat du vrai essai du 25/12/2026 : un second appui 2 s après le premier envoyait aussitôt
-- « Relance », et deux numéros enregistrés avec les mêmes identifiants Free faisaient tout
-- arriver en double : 8 SMS sur un seul téléphone pour un SOS.
--
--   * messages (SMS, WhatsApp, Telegram) : une relance part au plus tôt 2 minutes après le
--     dernier message de ce SOS, le PREMIER compris. La notification de l'application garde sa
--     règle : le premier appui répété alerte tout de suite, puis au plus une fois par 2 minutes ;
--   * mêmes identifiants Free = même ligne : un seul SMS ;
--   * le texte (un seul SMS, sans lien) est dans la fonction `sos-relay`.
-- Le premier SMS d'un SOS n'est jamais retardé. Aucune donnée supprimée, aucun droit de plus.
-- =============================================================================

-- --- Relance par message : due ? ---------------------------------------------------
create or replace function app.relay_repress_due(p_sos uuid, p_now timestamptz)
returns boolean
language sql stable security definer set search_path = ''
as $$
  -- « capped » n'est pas un message parti : il ne retarde rien.
  select app.sos_realert_due(max(o.created_at), p_now)
    from app.sos_relay_outbox o
   where o.sos_id = p_sos and o.kind in ('sos', 'repress')
     and o.status in ('pending', 'sending', 'sent');
$$;
revoke execute on function app.relay_repress_due(uuid, timestamptz) from public, anon, authenticated;

-- --- Ligne Free derrière un numéro --------------------------------------------------
-- Empreinte des identifiants (comparée dans la même exécution, jamais gardée ni renvoyée).
-- null : autre route, ou identifiants illisibles. Dans le doute on envoie : un doublon vaut
-- mieux qu'un SOS perdu.
create or replace function app.relay_free_line(p_phone uuid, p_kind text, p_child uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
begin
  if app.relay_phone_route(p_phone, 'sms', p_kind, p_child) is distinct from 'free' then return null; end if;
  return encode(extensions.digest(app.phone_credentials_plain(p_phone, 'free'), 'sha256'), 'hex');
exception when others then
  return null;
end;
$$;
revoke execute on function app.relay_free_line(uuid, text, uuid) from public, anon, authenticated;

-- --- Mise en file (0087), sans doublon ----------------------------------------------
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
  v_line   text;
  v_lines  text[] := '{}';
begin
  select * into s from public.sos_events where id = p_sos;
  if not found then return 0; end if;
  select * into cfg from app.relay_config where id;
  if not found then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended('cp.relay:' || s.family_id::text, 0));

  for r in
    select x.* from (
      select p.id as phone_id, null::uuid as link_id, p.user_id, ch.channel, p.created_at as ord
        from public.memberships m
        join auth.users u on u.id = m.user_id and u.is_anonymous is not true
        join public.parent_phones p on p.user_id = m.user_id and p.verified_at is not null
        cross join lateral (values ('sms'), ('whatsapp')) as ch(channel)
       where m.family_id = s.family_id and m.role in ('owner', 'parent', 'guardian')
         and ((ch.channel = 'sms' and p.sms_enabled) or (ch.channel = 'whatsapp' and p.whatsapp_enabled))
      union all
      -- LOT 28 : comptes Telegram liés au bot de la famille.
      select null::uuid, l.id, l.user_id, 'telegram', l.linked_at
        from app.telegram_links l
       where l.family_id = s.family_id
    ) x
    order by x.ord
  loop
    continue when not app.relay_child_target_ok(s.child_id, r.phone_id, r.link_id, r.channel);
    -- 0106 — deux numéros enregistrés avec les MÊMES identifiants Free sont une seule ligne :
    -- le même téléphone recevrait deux fois le même SMS. Seul le plus ancien est servi.
    if r.channel = 'sms' then
      v_line := app.relay_free_line(r.phone_id, p_kind, s.child_id);
      continue when v_line = any (v_lines);
      if v_line is not null then v_lines := v_lines || v_line; end if;
    end if;
    if p_kind = 'update' then
      continue when exists (select 1 from app.sos_relay_outbox o
                             where o.sos_id = p_sos and o.channel = r.channel
                               and o.phone_id is not distinct from r.phone_id
                               and o.telegram_link_id is not distinct from r.link_id
                               and o.kind in ('sos', 'update') and o.status = 'pending');
    elsif p_kind = 'ended' then
      continue when not exists (select 1 from app.sos_relay_outbox o
                                 where o.sos_id = p_sos and o.channel = r.channel
                                   and o.phone_id is not distinct from r.phone_id
                                   and o.telegram_link_id is not distinct from r.link_id
                                   and o.kind = 'sos' and o.status in ('sending', 'sent'));
      update app.sos_relay_outbox set status = 'expired', last_error = 'sos_ended'
       where sos_id = p_sos and channel = r.channel
         and phone_id is not distinct from r.phone_id and telegram_link_id is not distinct from r.link_id
         and kind in ('sos', 'repress') and status = 'pending';
    elsif p_kind = 'repress' then
      -- LOT 24 — relance : la fenêtre de 2 min est tenue par public.sos_repress ; une relance
      -- encore en attente vers cette cible portera le compteur à jour (composé à l'envoi).
      continue when exists (select 1 from app.sos_relay_outbox o
                             where o.sos_id = p_sos and o.channel = r.channel
                               and o.phone_id is not distinct from r.phone_id
                               and o.telegram_link_id is not distinct from r.link_id
                               and o.kind = 'repress' and o.status = 'pending');
    elsif p_kind = 'sos' then
      continue when exists (select 1 from app.sos_relay_outbox o
                             where o.sos_id = p_sos and o.channel = r.channel
                               and o.phone_id is not distinct from r.phone_id
                               and o.telegram_link_id is not distinct from r.link_id
                               and o.kind = 'sos');
    end if;

    -- Plafonds par canal (« telegram » compté à part, comme sms et whatsapp).
    v_cap := false;
    if app.relay_counted(s.family_id, r.channel, p_sos, null) >= cfg.episode_cap then
      v_cap := true; v_reason := 'episode_cap';
    elsif app.relay_counted(s.family_id, r.channel, null, now() - interval '24 hours')
          >= cfg.daily_cap + (case when p_kind in ('sos', 'repress') then cfg.sos_reserve else 0 end) then
      v_cap := true; v_reason := 'daily_cap';
    end if;
    if v_cap then
      if not exists (select 1 from app.sos_relay_outbox o
                      where o.sos_id = p_sos and o.channel = r.channel
                        and o.phone_id is not distinct from r.phone_id
                        and o.telegram_link_id is not distinct from r.link_id and o.status = 'capped') then
        insert into app.sos_relay_outbox (kind, channel, family_id, sos_id, user_id, phone_id, telegram_link_id, status, last_error)
        values (p_kind, r.channel, s.family_id, p_sos, r.user_id, r.phone_id, r.link_id, 'capped', v_reason);
      end if;
      continue;
    end if;

    insert into app.sos_relay_outbox (kind, channel, family_id, sos_id, user_id, phone_id, telegram_link_id,
                                      max_attempts, next_attempt_at, expires_at)
    values (p_kind, r.channel, s.family_id, p_sos, r.user_id, r.phone_id, r.link_id,
            case when p_kind in ('sos', 'repress') then 10 else 6 end,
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

-- --- Appui répété (0084), relance par message à part ---------------------------------
create or replace function public.sos_repress(p_sos uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s            public.sos_events%rowtype;
  v_alert      boolean;
  v_after_help boolean;
  v_sent       integer := 0;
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
  end if;
  -- 0106 — SMS, WhatsApp et Telegram ont LEUR fenêtre, comptée depuis le dernier message parti
  -- pour ce SOS (le premier compris) : pas de relance immédiate, mais jamais plus de 2 min de
  -- silence forcé pour un enfant qui appuie encore.
  if app.relay_repress_due(s.id, now()) then
    begin
      v_sent := app.relay_enqueue(s.id, 'repress');
    exception when others then
      perform app.alert_log_error('sos_repress_relay', sqlstate, sqlerrm);
    end;
  end if;
  return jsonb_build_object('repress_count', s.repress_count, 'alerted', v_alert or v_sent > 0,
                            'after_help', v_after_help, 'last_repress_at', s.last_repress_at);
end;
$$;
revoke execute on function public.sos_repress(uuid) from public, anon;
grant  execute on function public.sos_repress(uuid) to authenticated;
comment on function public.sos_repress(uuid) is
  'Appui répété sur SOS pendant un SOS en cours (appareil de l''enfant) : compté ; notification au plus une fois par 2 minutes, message (SMS, WhatsApp, Telegram) au plus tôt 2 minutes après le précédent, le premier compris.';
