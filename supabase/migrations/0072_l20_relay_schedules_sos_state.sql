-- =============================================================================
-- LOT 20 — SOS enrichi (3/3) : tâches planifiées du relais, rétention, et état
-- VRAI du SOS affiché à l'enfant tenant compte du relais SMS / WhatsApp.
--
--   sos-relay-tick       toutes les 15 s (sinon chaque minute) : sonde, réponses,
--                        reprises, péremption, envois dus
--   sos-relay-retention  chaque nuit : essais et codes (30 j), codes périmés
--   (les envois d'un SOS partent avec lui : cascade sur sos_events, 365 j)
--
-- public.sos_delivery_state (0043) est REDÉFINIE à l'identique, sauf can_notify :
-- un SMS / WhatsApp en cours ou accepté vers un parent compte comme un moyen de
-- prévenir (sinon l'enfant lirait « aucun téléphone de parent ne peut recevoir
-- ton alerte » alors qu'un SMS part). notified_at est posé par app.relay_collect
-- quand le prestataire accepte le message du SOS (0071).
--
-- ADDITIF, IDEMPOTENT. Dépend de 0040–0044, 0070, 0071.
-- =============================================================================

create or replace function app.run_relay_retention()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r jsonb := '{}'::jsonb;
  n bigint;
begin
  delete from app.sos_relay_outbox where kind in ('test', 'code') and created_at < now() - interval '30 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{relay_outbox}', to_jsonb(n));
  -- Filet : une trace d'envoi ne survit pas à son SOS (déjà en cascade) ni à un an.
  delete from app.sos_relay_outbox where created_at < now() - interval '365 days';
  delete from app.phone_verifications where expires_at < now() - interval '1 day';
  get diagnostics n = row_count; r := jsonb_set(r, '{phone_verifications}', to_jsonb(n));
  -- Numéro jamais vérifié depuis 30 jours : retiré.
  delete from public.parent_phones where verified_at is null and created_at < now() - interval '30 days';
  delete from app.relay_attempts where attempted_at < now() - interval '24 hours';
  return r;
end;
$$;
revoke execute on function app.run_relay_retention() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.schedule('sos-relay-tick', '15 seconds', 'select app.relay_tick();');
    exception when others then
      perform cron.schedule('sos-relay-tick', '* * * * *', 'select app.relay_tick();');
    end;
    -- Registre de conservation du LOT 15 présent : la purge quotidienne commune
    -- (data-retention-daily) applique ces durées ; pas de tâche propre.
    if to_regclass('app.retention_rules') is null then
      perform cron.schedule('sos-relay-retention', '50 3 * * *', 'select app.run_relay_retention();');
    elsif exists (select 1 from cron.job where jobname = 'sos-relay-retention') then
      perform cron.unschedule('sos-relay-retention');
    end if;
  else
    raise notice 'pg_cron absente : planifier app.relay_tick (toutes les 15 s, ou chaque minute) et app.run_relay_retention (chaque nuit) — voir SETUP.md.';
  end if;
exception when others then
  raise notice 'Planification pg_cron non faite par la migration (%). Voir SETUP.md.', sqlerrm;
end $$;

-- Durées de conservation dans le registre du LOT 15 (s'il existe ; sinon
-- app.run_relay_retention, planifiée ci-dessus, fait la même chose).
do $$
begin
  if to_regclass('app.retention_rules') is not null then
    insert into app.retention_rules (name, relation, ts_expr, keep, condition, note) values
      ('sos_relay_tests_codes', 'app.sos_relay_outbox', 'created_at', interval '30 days', 'kind in (''test'', ''code'')',
         'LOT 20 : essais et codes de vérification envoyés aux parents : 30 jours.'),
      ('sos_relay_outbox', 'app.sos_relay_outbox', 'created_at', interval '365 days', null,
         'LOT 20 : trace des SMS / WhatsApp d''un SOS : comme le SOS, 365 jours.'),
      ('phone_verifications', 'app.phone_verifications', 'expires_at', interval '1 day', null,
         'LOT 20 : codes de vérification périmés : 1 jour après péremption.'),
      ('parent_phones_unverified', 'public.parent_phones', 'created_at', interval '30 days',
         'verified_at is null',
         'LOT 20 : numéro jamais vérifié : 30 jours.'),
      ('relay_attempts', 'app.relay_attempts', 'attempted_at', interval '24 hours', null,
         'LOT 20 : essais d''envoi de codes et de messages d''essai (plafonds) : 24 heures.')
    on conflict (name) do update
      set relation = excluded.relation, ts_expr = excluded.ts_expr, keep = excluded.keep,
          condition = excluded.condition, note = excluded.note;
  end if;
end $$;

-- =============================================================================
-- État de prise en charge d'un SOS (0043), relais compris.
-- =============================================================================
create or replace function public.sos_delivery_state(p_sos uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s        public.sos_events%rowtype;
  v_alert  uuid;
  v_targets integer;
  v_reason text;
  v_subs   boolean;
  v_can    boolean;
  v_relay  boolean;
begin
  if (select auth.uid()) is null then return jsonb_build_object('error', 'forbidden'); end if;
  select * into s from public.sos_events where id = p_sos;
  if not found
     or not (coalesce(s.child_id = app.current_child_id(), false) or coalesce(app.is_parent_of(s.family_id), false)) then
    return jsonb_build_object('error', 'not_found');
  end if;

  select a.id, a.push_targets into v_alert, v_targets
    from public.parent_alerts a
   where a.source_table = 'sos_events' and a.source_id = p_sos and a.type = 'sos'
   order by a.created_at limit 1;
  if v_alert is not null and s.notified_at is null and s.status::text <> 'resolved' then
    begin
      perform app.sos_release_deferred(v_alert);
      perform app.push_collect(v_alert, null);
      perform app.push_dispatch(v_alert, null, 20);
    exception when others then
      perform app.alert_log_error('sos_delivery_state', sqlstate, sqlerrm);
    end;
  end if;
  -- LOT 20 : le relais de CE SOS avance aussi (réponses, reprises).
  if s.notified_at is null and s.status::text <> 'resolved' then
    begin
      perform app.relay_collect(null, p_sos);
      perform app.relay_dispatch(null, p_sos, 20);
    exception when others then
      perform app.alert_log_error('sos_delivery_state_relay', sqlstate, sqlerrm);
    end;
  end if;
  select * into s from public.sos_events where id = p_sos;

  v_targets := (select count(*) from app.push_outbox o
                 where o.alert_id = v_alert and o.channel = 'push'
                   and o.status in ('pending', 'sending', 'sent'));
  v_can := coalesce(v_targets, 0) > 0;
  select a.push_skip_reason into v_reason from public.parent_alerts a where a.id = v_alert;
  if not v_can and v_reason in ('deferred', 'throttled') then
    v_subs := exists (select 1 from app.push_subscriptions ps
                        join public.memberships m on m.user_id = ps.user_id
                       where m.family_id = s.family_id and m.role in ('owner', 'parent', 'guardian')
                         and ps.disabled_at is null);
    v_can := case when not v_subs then false when v_reason = 'deferred' then true else null end;
  end if;
  -- SMS / WhatsApp du SOS accepté par le prestataire, ou en cours sur un canal qui
  -- enverrait ENCORE (même prédicat que l'envoi : app.relay_child_channel_ok).
  v_relay := exists (select 1 from app.sos_relay_outbox r
                      where r.sos_id = p_sos and r.kind = 'sos'
                        and (r.status = 'sent'
                             or (r.status in ('pending', 'sending') and app.relay_child_channel_ok(s.child_id, r.channel))));
  if v_relay then v_can := true; end if;

  return jsonb_build_object(
    'id', s.id, 'status', s.status::text,
    'started_at', s.started_at, 'notified_at', s.notified_at, 'seen_at', s.seen_at,
    'acked_at', s.acked_at, 'ack_shown_at', s.ack_shown_at, 'ended_at', s.ended_at,
    'can_notify', v_can,
    'server_time', now());
end;
$$;
revoke execute on function public.sos_delivery_state(uuid) from public, anon;
grant execute on function public.sos_delivery_state(uuid) to authenticated;
