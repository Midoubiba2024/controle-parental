-- =============================================================================
-- Tests de 0102 — arrivée attendue dans une zone, pas encore signalée.
-- Famille DURAND, Léa (fictive) ; lundi 7 juin 2027, heure de Paris (UTC + 2). Lancé par run.sh.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
\set P '43000000-0000-0000-0000-000000000001'
\set A1 '43000000-0000-0000-0000-000000000002'
insert into auth.users (id, email, is_anonymous) values (:'P', 'parent-43@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'A1', true);
select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 43'))->>'id' as f \gset
insert into public.children (family_id, display_name) values (:'f', 'Léa') returning id as lea \gset
insert into public.geofences (family_id, child_id, name, type, center_lat, center_lng, radius_m, expected_minute)
values (:'f', :'lea', 'École', 'school', 48.85, 2.35, 150, 510) returning id as ecole \gset
select t.ok((select expected_days = 62 from public.geofences where id = :'ecole'), '43 du lundi au vendredi par défaut');
select t.err(format('update public.geofences set expected_minute = 1440 where id = %L', :'ecole'), 'geofences_expected_check', '43 heure impossible refusée');
select t.err(format('update public.geofences set expected_days = 0 where id = %L', :'ecole'), 'geofences_expected_check', '43 aucun jour refusé');
reset role;
select t.ok((select bool_and(app.is_public_holiday(d)) from unnest('{2026-12-25,2027-03-29,2027-05-06,2027-05-17,2028-04-17,2028-05-25,2028-06-05,2027-07-14}'::date[]) d)
        and not (select bool_or(app.is_public_holiday(d)) from unnest('{2026-12-26,2027-03-28,2027-03-30,2027-06-07,2028-04-18}'::date[]) d), '43 jours fériés, Pâques comprise');

select app.alerts_scan_arrivals('2027-06-07 06:45+00') as n \gset
select t.ok(:n = 0, '43 aucun téléphone relié : aucune alerte');
select t.act(:'P', false); set role authenticated;
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as c1 \gset
reset role;
select t.act(:'A1', true); set role authenticated;
select public.pairing_complete(:'c1', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as d1 \gset
reset role;
select t.act(:'P', false);
insert into public.location_settings (family_id, child_id, geofence_alerts_enabled) values (:'f', :'lea', true)
  on conflict (child_id) do update set geofence_alerts_enabled = true;
-- Un passage, à l'heure donnée, puis les alertes sont effacées : combien de levées ?
create function pg_temp.passage(p_quand text) returns integer language plpgsql as $$
declare n integer;
begin
  n := app.alerts_scan_arrivals(p_quand::timestamptz);
  delete from public.parent_alerts where type = 'not_arrived';
  return n;
end $$;
select t.ok(pg_temp.passage('2027-06-07 06:39+00') = 0, '43 à 8 h 39 : trop tôt');
select t.ok(pg_temp.passage('2027-06-07 06:40+00') = 1, '43 à 8 h 40, arrivée attendue à 8 h 30 : une alerte');
select t.ok(pg_temp.passage('2027-06-07 07:41+00') = 0, '43 bien plus tard : plus d''alerte en retard');
select t.ok(pg_temp.passage('2027-06-06 06:45+00') = 0 and pg_temp.passage('2027-05-17 06:45+00') = 0, '43 ni le dimanche, ni le lundi de Pentecôte');
select t.ok(pg_temp.passage('2027-01-11 07:45+00') = 1 and pg_temp.passage('2027-01-11 06:45+00') = 0, '43 heure d''hiver suivie');

select app.alerts_scan_arrivals('2027-06-07 06:45+00') as n1 \gset
select app.alerts_scan_arrivals('2027-06-07 06:50+00') as n2 \gset
select t.ok(:n1 = 1 and :n2 = 0, '43 une seule alerte par arrivée attendue');
select t.ok((select severity = 'warning' and child_id = :'lea' and detail ->> 'zone' = 'École' and detail ->> 'expected_minute' = '510' and (detail ->> 'silent')::boolean
               from public.parent_alerts where family_id = :'f' and type = 'not_arrived'), '43 zone, heure attendue et dernier signe du téléphone');
select app.alerts_scan_arrivals('2027-06-08 06:45+00') as n3 \gset
select t.ok(:n3 = 1, '43 le lendemain : de nouveau');
delete from public.parent_alerts where type = 'not_arrived';

insert into public.device_status (family_id, child_id, device_id, battery_level, captured_at, created_at) values (:'f', :'lea', :'d1', 80, '2027-06-09 06:20+00', '2027-06-09 06:20+00');
select app.alerts_scan_arrivals('2027-06-09 06:45+00') as n4 \gset
select t.ok((select not (detail ->> 'silent')::boolean from public.parent_alerts where family_id = :'f' and type = 'not_arrived'), '43 téléphone qui donne des nouvelles : l''alerte ne le dit pas muet');
delete from public.parent_alerts where type = 'not_arrived';
insert into public.geofence_events (family_id, child_id, device_id, geofence_id, geofence_name, transition, occurred_at)
values (:'f', :'lea', :'d1', :'ecole', 'École', 'enter', '2027-06-07 06:20+00');
select t.ok(pg_temp.passage('2027-06-07 06:45+00') = 0, '43 arrivée signalée à 8 h 20 : rien');
select t.ok(pg_temp.passage('2027-06-08 06:45+00') = 1, '43 … l''arrivée de la veille ne compte pas');
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, source) values (:'f', :'lea', :'d1', '2027-06-08 06:30+00', 48.8505, 2.3505, 'periodic');
select t.ok(pg_temp.passage('2027-06-08 06:45+00') = 0, '43 position reçue dans la zone : rien');
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, source) values (:'f', :'lea', :'d1', '2027-06-09 06:30+00', 48.853, 2.35, 'periodic');
select t.ok(pg_temp.passage('2027-06-09 06:45+00') = 1, '43 position reçue à 330 m : alerte');

insert into public.access_policies (family_id, child_id, vacation_from, vacation_until) values (:'f', :'lea', '2027-07-03', '2027-08-31')
  on conflict (child_id) do update set vacation_from = '2027-07-03', vacation_until = '2027-08-31';
select t.ok(pg_temp.passage('2027-07-05 06:45+00') = 0 and pg_temp.passage('2027-07-02 06:45+00') = 1 and pg_temp.passage('2027-09-01 06:45+00') = 1, '43 jamais pendant les vacances');
update public.access_policies set vacation_from = null, vacation_until = null where child_id = :'lea';
select t.ok(pg_temp.passage('2027-07-05 06:45+00') = 1, '43 … vacances retirées : de nouveau');

update public.geofences set notify_enter = false where id = :'ecole';
select t.ok(pg_temp.passage('2027-06-10 06:45+00') = 0, '43 arrivées non signalées par le téléphone : pas de fausse alerte');
update public.geofences set notify_enter = true, enabled = false where id = :'ecole';
select t.ok(pg_temp.passage('2027-06-10 06:45+00') = 0, '43 zone désactivée : rien');
update public.geofences set enabled = true where id = :'ecole';
update public.location_settings set geofence_alerts_enabled = false where child_id = :'lea';
select t.ok(pg_temp.passage('2027-06-10 06:45+00') = 0, '43 alertes de zones coupées : rien');
update public.location_settings set geofence_alerts_enabled = true where child_id = :'lea';
select t.ok(pg_temp.passage((now() - interval '365 days')::text) = 0 and pg_temp.passage('2020-06-08 06:45+00') = 0, '43 zone créée après l''heure attendue : rien pour ce jour-là');
update public.devices set revoked_at = now() where id = :'d1';
select t.ok(pg_temp.passage('2027-06-10 06:45+00') = 0, '43 téléphone retiré : rien');
select t.act(:'P', false); set role authenticated;
select t.err('select app.alerts_scan_arrivals()', 'permission denied', '43 un compte ne lance pas le passage lui-même');
insert into public.alert_preferences (user_id, alert_type, push_enabled) values (:'P', 'not_arrived', false);
select t.ok((select not push_enabled from public.alert_preferences where alert_type = 'not_arrived'), '43 le parent peut couper cette notification');

-- --- Nettoyage ----------------------------------------------------------------------------------
select public.rgpd_delete_family(:'f') \g /dev/null
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id in (:'P', :'A1');
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.access_policies,public.geofences,public.geofence_events,public.location_fixes,public.location_settings,public.parent_alerts,public.alert_preferences}'
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'P', :'A1', :'f', :'lea', :'ecole', :'d1']::uuid[]) \gset
select t.ok(:'restes' = '', '43 nettoyage complet' || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
