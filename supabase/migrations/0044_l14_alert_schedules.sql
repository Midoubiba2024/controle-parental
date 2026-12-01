-- =============================================================================
-- LOT 14 — Prévenir le parent (5/5) : tâches planifiées et rétention.
--
--   alerts-push-tick      chaque minute : réponses pg_net, reprises, péremption
--   alerts-silent-devices chaque heure  : appareil silencieux depuis trop longtemps
--   alerts-retention      chaque nuit   : purge des alertes et de la file
--
-- pg_cron : si l'extension est installée, les tâches sont (re)planifiées par
-- cette migration (cron.schedule remplace une tâche de même nom). Sinon un
-- message l'indique et la planification reste à faire (docs/17, mise en service).
--
-- ADDITIF, IDEMPOTENT. Dépend de 0040–0043.
-- =============================================================================

-- --- Appareil silencieux -----------------------------------------------------------
-- Appareil appairé, non retiré, sans aucun relevé d'état depuis
-- app.push_config.silent_after_hours (défaut 24 h). Une seule alerte par épisode
-- de silence : pas de nouvelle alerte tant que l'appareil n'a pas redonné signe.
create or replace function app.alerts_scan_silent_devices()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_hours integer;
  r       record;
  n       integer := 0;
begin
  select c.silent_after_hours into v_hours from app.push_config c where c.id;
  v_hours := coalesce(v_hours, 24);
  for r in
    select d.id, d.family_id, d.child_id,
           greatest(d.enrolled_at, coalesce((select max(s.created_at) from public.device_status s
                                              where s.device_id = d.id), d.enrolled_at)) as last_sign
      from public.devices d
     where d.revoked_at is null and d.enrolled_at is not null
  loop
    if r.last_sign < now() - make_interval(hours => v_hours)
       and not exists (select 1 from public.parent_alerts a
                        where a.device_id = r.id and a.type = 'device_silent' and a.created_at > r.last_sign) then
      begin
        if app.alert_raise(r.family_id, r.child_id, r.id, 'device_silent', 'warning',
                           'devices', r.id, jsonb_build_object('last_sign_at', r.last_sign),
                           null, null, now()) is not null then
          n := n + 1;
        end if;
      exception when others then
        perform app.alert_log_error('alerts_scan_silent_devices', sqlstate, sqlerrm);
      end;
    end if;
  end loop;
  return n;
end;
$$;
revoke execute on function app.alerts_scan_silent_devices() from public, anon, authenticated;

-- --- Rétention ---------------------------------------------------------------------
--   parent_alerts : 90 j (SOS : 365 j, comme sos_events) ;
--   push_outbox   : 7 j (journal technique d'envoi) ;
--   abonnements désactivés (expirés) : 30 j ;  app.alert_errors : 30 j.
create or replace function app.run_alert_retention()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r jsonb := '{}'::jsonb;
  n bigint;
begin
  delete from public.parent_alerts
   where (type <> 'sos' and created_at < now() - interval '90 days')
      or (type = 'sos' and created_at < now() - interval '365 days');
  get diagnostics n = row_count; r := jsonb_set(r, '{parent_alerts}', to_jsonb(n));

  delete from app.push_outbox where created_at < now() - interval '7 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{push_outbox}', to_jsonb(n));

  delete from app.push_subscriptions where disabled_at is not null and disabled_at < now() - interval '30 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{push_subscriptions}', to_jsonb(n));

  delete from app.alert_errors where created_at < now() - interval '30 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{alert_errors}', to_jsonb(n));
  return r;
end;
$$;
revoke execute on function app.run_alert_retention() from public, anon, authenticated;

-- --- Planification (pg_cron) -------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('alerts-push-tick',      '* * * * *',  'select app.push_tick();');
    perform cron.schedule('alerts-silent-devices', '7 * * * *',  'select app.alerts_scan_silent_devices();');
    perform cron.schedule('alerts-retention',      '40 3 * * *', 'select app.run_alert_retention();');
  else
    raise notice 'pg_cron absente : planifier app.push_tick (chaque minute), app.alerts_scan_silent_devices (chaque heure) et app.run_alert_retention (chaque nuit) — voir docs/17.';
  end if;
exception when others then
  raise notice 'Planification pg_cron non faite par la migration (%). Voir docs/17, mise en service.', sqlerrm;
end $$;
