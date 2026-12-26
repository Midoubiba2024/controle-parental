-- =============================================================================
-- Idée 6 : prévenir le parent quand une arrivée attendue n'est pas signalée.
--
-- Pour une zone, le parent choisit une heure et des jours (« École, 8 h 30, lundi à
-- vendredi »). Dix minutes après, si aucune arrivée n'a été signalée, il reçoit UNE alerte.
--   * Rien de plus n'est relevé sur le téléphone : ce sont les arrivées et positions déjà
--     reçues. L'enfant le voit dans « Ce que voient mes parents ».
--   * L'alerte ne dit jamais que l'enfant est absent : le téléphone peut être éteint ou sans
--     réseau. Elle donne l'heure de son dernier signe.
--   * Jamais pendant les vacances réglées par le parent, ni un jour férié.
-- ADDITIF, ré-exécutable.
-- =============================================================================

alter table public.geofences add column if not exists expected_minute smallint;
alter table public.geofences add column if not exists expected_days smallint not null default 62;
alter table public.geofences drop constraint if exists geofences_expected_check;
alter table public.geofences add constraint geofences_expected_check
  check ((expected_minute is null or expected_minute between 0 and 1439) and expected_days between 1 and 127);
comment on column public.geofences.expected_minute is 'Arrivée attendue (minutes depuis minuit, heure de Paris) ; null : aucune alerte de retard.';
comment on column public.geofences.expected_days is 'Jours attendus : bit 0 = dimanche … bit 6 = samedi (62 = lundi à vendredi).';

alter table public.parent_alerts drop constraint if exists parent_alerts_type_check;
alter table public.parent_alerts add constraint parent_alerts_type_check
  check (type in ('sos', 'sos_ended', 'zone_enter', 'zone_exit', 'request', 'message', 'low_battery',
                  'protection_off', 'wellbeing', 'new_app', 'device_silent', 'device_removed', 'not_arrived'));
alter table public.alert_preferences drop constraint if exists alert_preferences_alert_type_check;
alter table public.alert_preferences add constraint alert_preferences_alert_type_check
  check (alert_type in ('sos', 'sos_ended', 'zone_enter', 'zone_exit', 'request', 'message', 'low_battery',
                        'protection_off', 'wellbeing', 'new_app', 'device_silent', 'device_removed', 'not_arrived'));

-- Jours fériés de France métropolitaine (Pâques : calcul grégorien de Meeus).
create or replace function app.is_public_holiday(p_day date)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  y integer := extract(year from p_day)::integer;
  a integer := y % 19;  b integer := y / 100;  c integer := y % 100;
  h integer; l integer; m integer;
  v_easter date;
begin
  h := (19 * a + b - b / 4 - (b - (b + 8) / 25 + 1) / 3 + 15) % 30;
  l := (32 + 2 * (b % 4) + 2 * (c / 4) - h - c % 4) % 7;
  m := (a + 11 * h + 22 * l) / 451;
  v_easter := make_date(y, (h + l - 7 * m + 114) / 31, (h + l - 7 * m + 114) % 31 + 1);
  return to_char(p_day, 'MM-DD') in ('01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25')
      or p_day - v_easter in (1, 39, 50);   -- lundi de Pâques, Ascension, lundi de Pentecôte
end;
$$;
revoke execute on function app.is_public_holiday(date) from public, anon, authenticated;

-- Appelée toutes les 5 minutes. p_now : pour les essais seulement.
create or replace function app.alerts_scan_arrivals(p_now timestamptz default now())
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_day date := (p_now at time zone 'Europe/Paris')::date;
  r     record;
  v_sign timestamptz;
  v_every integer;
  n     integer := 0;
begin
  if app.is_public_holiday(v_day) then return 0; end if;
  for r in
    select g.id, g.family_id, g.child_id, g.name, g.center_lat, g.center_lng, g.radius_m, g.expected_minute, x.due
      from public.geofences g
      cross join lateral (select (v_day + make_interval(mins => g.expected_minute)) at time zone 'Europe/Paris' as due) x
      join public.children c on c.id = g.child_id and c.supervision_ended_at is null
      left join public.location_settings ls on ls.child_id = g.child_id
      left join public.access_policies p on p.child_id = g.child_id
     -- Le téléphone ne signale les arrivées que si l'alerte « bien arrivé » de la zone est cochée.
     where g.expected_minute is not null and g.enabled and g.notify_enter and coalesce(ls.geofence_alerts_enabled, true)
       and (g.expected_days & (1 << extract(dow from v_day)::integer)) <> 0
       and p_now between x.due + interval '10 minutes' and x.due + interval '70 minutes'
       -- Zone créée ou changée après l'heure attendue : cela vaut pour la prochaine fois.
       and g.updated_at < x.due
       and not (coalesce(p.vacation_from <= v_day, p.vacation_until is not null) and coalesce(p.vacation_until >= v_day, true))
       and exists (select 1 from public.devices d where d.child_id = g.child_id and d.revoked_at is null and d.enrolled_at < x.due)
       and not exists (select 1 from public.parent_alerts a where a.type = 'not_arrived' and a.source_id = g.id and a.detail ->> 'day' = v_day::text)
       -- Arrivé : entrée signalée, ou position reçue dans la zone, depuis trois heures avant l'heure attendue.
       and not exists (select 1 from public.geofence_events e where e.geofence_id = g.id and e.transition::text in ('enter', 'dwell')
                         and e.occurred_at between x.due - interval '3 hours' and p_now)
  loop
    begin
      -- Distance à plat : exacte à quelques mètres près pour un rayon de 10 km au plus.
      if exists (select 1 from public.location_fixes f where f.child_id = r.child_id and f.captured_at between r.due - interval '3 hours' and p_now
                   and sqrt(power((f.latitude - r.center_lat) * 111320, 2)
                          + power((f.longitude - r.center_lng) * 111320 * cos(radians(r.center_lat)), 2)) <= r.radius_m) then
        continue;
      end if;
      select max(s.created_at) into v_sign from public.device_status s join public.devices d on d.id = s.device_id
       where d.child_id = r.child_id and d.revoked_at is null;
      -- Muet : aucun relevé depuis deux fois la fréquence choisie (au moins une demi-heure).
      select coalesce(max(s.interval_min), 15) into v_every from public.report_settings s where s.child_id = r.child_id;
      if app.alert_raise(r.family_id, r.child_id, null, 'not_arrived', 'warning', 'geofences', r.id,
                         jsonb_build_object('zone', left(r.name, 80), 'day', v_day, 'expected_minute', r.expected_minute, 'last_sign_at', v_sign,
                           'silent', coalesce(v_sign < p_now - make_interval(mins => greatest(30, 2 * v_every)), true)),
                         null, null, p_now) is not null then
        n := n + 1;
      end if;
    exception when others then
      perform app.alert_log_error('alerts_scan_arrivals', sqlstate, sqlerrm);
    end;
  end loop;
  return n;
end;
$$;
revoke execute on function app.alerts_scan_arrivals(timestamptz) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('alerts-arrivals', '*/5 * * * *', 'select app.alerts_scan_arrivals();');
  else
    raise notice 'pg_cron absente : planifier app.alerts_scan_arrivals toutes les 5 minutes.';
  end if;
exception when others then
  raise notice 'Planification pg_cron non faite par la migration (%).', sqlerrm;
end $$;
