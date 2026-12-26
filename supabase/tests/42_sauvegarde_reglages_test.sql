-- =============================================================================
-- Tests de 0103 — réglages enregistrés dans un fichier, puis remis (settings_export / settings_restore).
-- Famille DURAND, Léa et Hugo (fictifs). Lancé par run.sh.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
\set P '42000000-0000-0000-0000-000000000001'
\set X '42000000-0000-0000-0000-000000000002'
\set A1 '42000000-0000-0000-0000-000000000003'
insert into auth.users (id, email, is_anonymous) values (:'P', 'parent-42@exemple.fr', false), (:'X', 'autre-42@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'A1', true);
select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 42'))->>'id' as f \gset
insert into public.children (family_id, display_name, birth_date) values (:'f', 'Léa', current_date - interval '12 years') returning id as lea \gset
insert into public.children (family_id, display_name, birth_date) values (:'f', 'Hugo', current_date - interval '6 years') returning id as hugo \gset
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as c1 \gset
reset role;
select t.act(:'A1', true); set role authenticated;
select public.pairing_complete(:'c1', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as d1 \gset
reset role;
select t.act(:'P', false); set role authenticated;

-- --- Les réglages de Léa --------------------------------------------------------------------
insert into public.access_policies (family_id, child_id, daily_limit_minutes, shared_limit, grace_minutes, block_new_apps, vacation_from, vacation_until)
values (:'f', :'lea', 120, false, 5, true, current_date + 10, current_date + 20)
on conflict (child_id) do update set daily_limit_minutes = 120, shared_limit = false, grace_minutes = 5, block_new_apps = true, vacation_from = current_date + 10, vacation_until = current_date + 20;
insert into public.screen_time_limits (family_id, child_id, day_of_week, limit_minutes) values (:'f', :'lea', null, 90), (:'f', :'lea', 6, 180);
insert into public.app_rules (family_id, child_id, target_type, target_value, action, daily_limit_minutes)
values (:'f', :'lea', 'package', 'com.exemple.jeu', 'limit', 30), (:'f', :'lea', 'package', 'com.exemple.video', 'block', null);
insert into public.schedules (family_id, name, kind) values (:'f', 'Coucher', 'downtime') returning id as s1 \gset
insert into public.schedule_windows (schedule_id, dow_mask, start_minute, end_minute) values (:'s1', 31, 1260, 420), (:'s1', 96, 1320, 480);
insert into public.child_schedules (family_id, child_id, schedule_id) values (:'f', :'lea', :'s1');
insert into public.filter_policy (family_id, child_id, enabled, age_preset, blocked_categories, log_allowed, retention_days)
values (:'f', :'lea', true, 'preteen', '{adult,gambling}', true, 60)
on conflict (child_id) do update set enabled = true, age_preset = 'preteen', blocked_categories = '{adult,gambling}', log_allowed = true, retention_days = 60;
insert into public.filter_rules (family_id, child_id, domain, action, note) values (:'f', :'lea', 'jeux.exemple.fr', 'block', 'trop long'), (:'f', :'lea', 'ecole.exemple.fr', 'allow', null);
insert into public.geofences (family_id, child_id, name, type, center_lat, center_lng, radius_m, expected_minute, expected_days) values (:'f', :'lea', 'École', 'school', 48.85, 2.35, 200, 510, 30) returning id as g1 \gset
insert into public.report_settings (family_id, child_id, interval_min) values (:'f', :'lea', 5) on conflict (child_id) do update set interval_min = 5;

select public.settings_export(:'lea') as fichier \gset
select t.ok(:'fichier'::jsonb ->> 'version' = '1' and jsonb_array_length(:'fichier'::jsonb -> 'apps') = 2 and jsonb_array_length(:'fichier'::jsonb -> 'sites') = 2
        and jsonb_array_length(:'fichier'::jsonb -> 'schedules' -> 0 -> 'windows') = 2 and jsonb_array_length(:'fichier'::jsonb -> 'places') = 1, '42 le fichier contient les réglages');
select t.ok(:'fichier' !~ (:'lea' || '|' || :'f' || '|' || :'P' || '|log_allowed|retention|analysis|enforcement_mode|phone'),
            '42 … et rien d''autre : aucun identifiant, aucun suivi, aucun numéro');

-- --- Tout change, puis on remet --------------------------------------------------------------
select id as regle_jeu from public.app_rules where child_id = :'lea' and target_value = 'com.exemple.jeu' \gset
select t.ok(public.settings_restore(:'lea', :'fichier'::jsonb) = '{"apps": 2, "sites": 2, "places": 1, "schedules": 1}', '42 remettre des réglages identiques : accepté');
select t.ok((select count(*) = 1 from public.schedules where family_id = :'f') and exists (select 1 from public.app_rules where id = :'regle_jeu'), '42 … rien n''est dédoublé ni recréé');
update public.access_policies set daily_limit_minutes = 10, shared_limit = true, block_new_apps = false, vacation_from = null, vacation_until = null where child_id = :'lea';
delete from public.screen_time_limits where child_id = :'lea';
insert into public.screen_time_limits (family_id, child_id, day_of_week, limit_minutes) values (:'f', :'lea', 6, 5), (:'f', :'lea', 1, 5);
update public.app_rules set action = 'allow', daily_limit_minutes = null where child_id = :'lea';
insert into public.app_rules (family_id, child_id, target_type, target_value, action) values (:'f', :'lea', 'package', 'com.exemple.autre', 'block');
delete from public.schedule_windows where schedule_id = :'s1' and dow_mask = 96;
insert into public.schedules (family_id, name, kind) values (:'f', 'Devoirs', 'blocked') returning id as s2 \gset
insert into public.child_schedules (family_id, child_id, schedule_id) values (:'f', :'lea', :'s2');
update public.filter_policy set enabled = false, blocked_categories = '{}', log_allowed = false, retention_days = 7 where child_id = :'lea';
delete from public.filter_rules where child_id = :'lea' and domain = 'jeux.exemple.fr';
insert into public.filter_rules (family_id, child_id, domain, action) values (:'f', :'lea', 'autre.exemple.fr', 'block');
update public.geofences set radius_m = 900, expected_minute = null, expected_days = 62 where id = :'g1';
insert into public.geofences (family_id, child_id, name, center_lat, center_lng) values (:'f', :'lea', 'Piscine', 48.8, 2.3) returning id as g2 \gset
select public.settings_export(:'lea') as avant \gset

select public.settings_restore(:'lea', :'fichier'::jsonb) \g /dev/null
select t.ok((public.settings_export(:'lea') - 'places') = (:'fichier'::jsonb - 'places'), '42 tout est revenu : règles, limites, applications, plannings, filtrage, sites, relevés');
select t.ok((select radius_m = 200 and enabled and expected_minute = 510 and expected_days = 30 from public.geofences where id = :'g1') and (select not enabled from public.geofences where id = :'g2'), '42 lieu remis en place ; un lieu absent du fichier est désactivé, pas effacé');
select t.ok((select count(*) = 2 from public.schedules where family_id = :'f') and (select count(*) = 2 from public.schedule_windows where schedule_id = :'s1'), '42 planning remis sur place ; « Devoirs » reste dans la famille, sans être appliqué');
select t.ok((select not log_allowed and retention_days = 7 from public.filter_policy where child_id = :'lea'), '42 l''historique complet des sites n''est JAMAIS réactivé par un fichier');
select t.ok((select count(*) = 0 from public.location_settings where child_id = :'lea' and enabled) and (select count(*) = 0 from public.safety_settings where child_id = :'lea' and analysis_enabled), '42 … ni la localisation, ni l''analyse');
select public.settings_restore(:'lea', :'avant'::jsonb) \g /dev/null
select t.ok(public.settings_export(:'lea') = :'avant'::jsonb, '42 « Revenir aux réglages d''avant » : exactement ceux d''avant');
select public.settings_restore(:'lea', :'fichier'::jsonb) \g /dev/null

-- --- Pour un autre enfant ----------------------------------------------------------------------
select public.settings_restore(:'hugo', :'fichier'::jsonb) \g /dev/null
select t.ok((public.settings_export(:'hugo') -> 'apps') = (:'fichier'::jsonb -> 'apps') and (select count(*) = 1 from public.child_schedules where child_id = :'hugo' and schedule_id = :'s1'),
            '42 les réglages de Léa pour Hugo : mêmes règles, même planning partagé');
select public.settings_restore(:'hugo', jsonb_set(:'fichier'::jsonb, '{schedules,0,windows,0,start_minute}', '1200')) \g /dev/null
select t.ok((select min(start_minute) = 1260 from public.schedule_windows where schedule_id = :'s1') and (select count(*) = 1 from public.child_schedules where child_id = :'hugo' and schedule_id <> :'s1'),
            '42 autre heure de coucher pour Hugo : un planning à lui, celui de Léa ne bouge pas');

-- --- Vacances passées, catégorie inconnue, fichiers refusés ---------------------------------------
select public.settings_restore(:'lea', jsonb_set(jsonb_set(:'fichier'::jsonb, '{rules,vacation_from}', '"2020-07-01"'), '{rules,vacation_until}', '"2020-08-31"')) \g /dev/null
select t.ok((select vacation_from is null and vacation_until is null from public.access_policies where child_id = :'lea'), '42 des vacances passées ne reviennent pas');
select public.settings_restore(:'lea', jsonb_set(:'fichier'::jsonb, '{filter,blocked_categories}', '["adult", "categorie_future"]')) \g /dev/null
select t.ok((select blocked_categories::text = '{adult}' from public.filter_policy where child_id = :'lea'), '42 catégorie inconnue de ce serveur : ignorée');
select public.settings_restore(:'lea', :'fichier'::jsonb) \g /dev/null
select public.settings_export(:'lea') as reference \gset
select t.err(format('select public.settings_restore(%L, %L)', :'lea', '{"version": 2}'), 'settings_file_version', '42 fichier d''une autre version : refus');
select t.err(format('select public.settings_restore(%L, %L)', :'lea', '[]'), 'settings_file_invalid', '42 fichier sans réglages : refus');
select t.err(format('select public.settings_restore(%L, %L::jsonb)', :'lea', (:'fichier'::jsonb - 'sites')), 'settings_file_invalid', '42 partie absente : refus, jamais lue comme « vide »');
select t.err(format('select public.settings_restore(%L, %L::jsonb)', :'lea', jsonb_set(:'fichier'::jsonb, '{places,0,radius_m}', '5')), 'settings_file_invalid', '42 valeur hors limites en FIN de fichier : refus');
select t.err(format('select public.settings_restore(%L, %L::jsonb)', :'lea', jsonb_set(:'fichier'::jsonb, '{apps,1,action}', '"exploser"')), 'settings_file_invalid', '42 action inconnue : refus');
select t.ok(public.settings_export(:'lea') = :'reference'::jsonb, '42 après un refus, rien n''a changé (tout ou rien)');
reset role;

-- --- Droits ----------------------------------------------------------------------------------
select t.act(:'X', false); set role authenticated;
select t.err(format('select public.settings_export(%L)', :'lea'), 'réservés aux parents', '42 un parent d''une autre famille ne lit pas les réglages');
select t.err(format('select public.settings_restore(%L, %L::jsonb)', :'lea', :'fichier'), 'réservés aux parents', '42 … et ne les change pas');
reset role;
select t.act(:'A1', true); set role authenticated;
select t.err(format('select public.settings_restore(%L, %L::jsonb)', :'lea', :'fichier'), 'réservés aux parents', '42 l''appareil de l''enfant ne change pas ses réglages');
reset role;
select t.ok(not has_function_privilege('anon', 'public.settings_export(uuid)', 'execute') and not has_function_privilege('anon', 'public.settings_restore(uuid,jsonb)', 'execute'), '42 rien d''ouvert à un visiteur anonyme');

-- --- Nettoyage ----------------------------------------------------------------------------------
select t.act(:'P', false); set role authenticated;
select public.rgpd_delete_family(:'f') \g /dev/null
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id in (:'P', :'X', :'A1');
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.access_policies,public.screen_time_limits,public.app_rules,public.schedules,public.schedule_windows,public.child_schedules,public.filter_policy,public.filter_rules,public.geofences,public.report_settings,public.consents}'
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'P', :'X', :'A1', :'f', :'lea', :'hugo', :'d1']::uuid[]) \gset
select t.ok(:'restes' = '', '42 nettoyage complet' || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
