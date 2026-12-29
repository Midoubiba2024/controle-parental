-- =============================================================================
-- Tests de 0113 — Lot B (B4 positions 90 j, B5 alerte 60 min réseaux/vidéo,
-- B6 messages 90 j, nettoyage semaine par semaine, jauge étendue). Lancé par run.sh.
-- Données fictives : « DURAND 53 » (Léa).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PA '53000000-0000-0000-0000-000000000001'
\set AL '53000000-0000-0000-0000-000000000002'
\set MO 1048576

insert into auth.users (id, email, is_anonymous) values (:'PA', 'parent-53@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true);

select t.act(:'PA', false); set role authenticated;
select (public.create_family('DURAND 53'))->>'id' as fd \gset
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Léa', 'preteen') returning id as lea \gset
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code_l \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as dl \gset
reset role;

-- =============================================================================
-- A — B4 : défaut 90 jours sur location_settings (ligne créée avec l'enfant)
-- =============================================================================
select t.ok((select retention_days from public.location_settings where child_id = :'lea') = 90,
  '53 A location_settings : rétention par défaut à 90 jours');

-- =============================================================================
-- B — B5 : alerte 60 min réseaux sociaux & vidéo (messageries exclues, sans nom d'appli)
-- =============================================================================
select (now() at time zone 'Europe/Paris')::date as today \gset

-- 1) 120 min de WhatsApp (messagerie, même déclarée 'social') : AUCUNE alerte.
insert into public.usage_daily (family_id, child_id, device_id, day, package_name, app_label, category, total_foreground_ms, launch_count)
values (:'fd', :'lea', :'dl', :'today', 'com.whatsapp', 'WhatsApp', 'social', 120 * 60000, 15);
select t.ok(not exists (select 1 from public.parent_alerts where child_id = :'lea' and type = 'social_video_limit'),
  '53 B messagerie (WhatsApp) exclue de l''alerte réseaux sociaux / vidéo');

-- 2) 40 min de YouTube + 25 min d'Instagram = 65 min >= 60 min : UNE alerte, sans nom d'appli.
insert into public.usage_daily (family_id, child_id, device_id, day, package_name, app_label, category, total_foreground_ms, launch_count)
values
  (:'fd', :'lea', :'dl', :'today', 'com.google.android.youtube', 'YouTube', 'video', 40 * 60000, 5),
  (:'fd', :'lea', :'dl', :'today', 'com.instagram.android', 'Instagram', 'social', 25 * 60000, 8);
select t.ok((select count(*) from public.parent_alerts where child_id = :'lea' and type = 'social_video_limit') = 1,
  '53 B 65 min de vidéo + réseau social déclenchent exactement une alerte');
select t.ok((select detail::text not ilike '%youtube%' and detail::text not ilike '%instagram%'
               and (detail->>'threshold_minutes')::int = 60
               from public.parent_alerts where child_id = :'lea' and type = 'social_video_limit'),
  '53 B l''alerte ne nomme aucune application et indique le seuil (60 min)');

-- 3) Nouvel ajout dans la même journée : toujours UNE seule alerte.
insert into public.usage_daily (family_id, child_id, device_id, day, package_name, app_label, category, total_foreground_ms, launch_count)
values (:'fd', :'lea', :'dl', :'today', 'com.zhiliaoapp.musically', 'TikTok', 'social', 20 * 60000, 3);
select t.ok((select count(*) from public.parent_alerts where child_id = :'lea' and type = 'social_video_limit') = 1,
  '53 B une seule alerte par jour et par enfant');

-- =============================================================================
-- C — B6 : messages gardés 90 jours (et non plus 365)
-- =============================================================================
insert into public.messages (family_id, child_id, sender, body, created_at) values
  (:'fd', :'lea', 'parent', 'Message vieux de 100 jours', now() - interval '100 days'),
  (:'fd', :'lea', 'parent', 'Message récent de 20 jours', now() - interval '20 days');
select app.run_data_retention() \g /dev/null
select t.ok(not exists (select 1 from public.messages where child_id = :'lea' and body = 'Message vieux de 100 jours')
        and exists (select 1 from public.messages where child_id = :'lea' and body = 'Message récent de 20 jours'),
  '53 C conservation des messages : 90 jours (100 j purgé, 20 j gardé)');

-- =============================================================================
-- D — B6 : nettoyage semaine par semaine au-dessus de 80 %, respect des 7 jours et des SOS
-- =============================================================================
-- Positions : une vieille semaine (80 j), une récente (2 j), et un SOS non clôturé vieux de 25 j.
insert into public.sos_events (family_id, child_id, device_id, status, started_at)
values (:'fd', :'lea', :'dl', 'active', now() - interval '25 days');
insert into public.location_fixes (family_id, child_id, device_id, latitude, longitude, source, captured_at) values
  (:'fd', :'lea', :'dl', 48.85, 2.35, 'periodic', now() - interval '80 days'),
  (:'fd', :'lea', :'dl', 48.85, 2.35, 'sos',      now() - interval '25 days'),
  (:'fd', :'lea', :'dl', 48.85, 2.35, 'periodic', now() - interval '2 days');

-- Simuler 85 % de données vivantes (425 Mo sur 500 Mo) :
select app.run_storage_pressure_prune(now(), 1, 425 * :MO) as prune_res \gset
select t.ok((:'prune_res'::jsonb ->> 'pruned')::boolean = true,
  '53 D nettoyage déclenché à 85 % : ' || :'prune_res');
select t.ok(not exists (select 1 from public.location_fixes where child_id = :'lea' and source = 'periodic' and captured_at < now() - interval '20 days'),
  '53 D la semaine la plus ancienne (> 7 j) est effacée');
select t.ok(exists (select 1 from public.location_fixes where child_id = :'lea' and source = 'periodic' and captured_at > now() - interval '5 days'),
  '53 D les 7 derniers jours ne sont jamais touchés');
select t.ok(exists (select 1 from public.location_fixes where child_id = :'lea' and source = 'sos'),
  '53 D la position d''un SOS non clôturé est protégée');
select t.ok(exists (select 1 from public.parent_alerts where family_id = :'fd' and type = 'storage_warning')
        and exists (select 1 from public.parent_alerts where family_id = :'fd' and type = 'storage_pruned')
        and exists (select 1 from public.audit_log where family_id = :'fd' and action = 'storage.auto_pruned'),
  '53 D alerte 70 %, alerte d''effacement et entrée dans le journal d''audit créées');

-- =============================================================================
-- E — B6 : jauge étendue public.storage_usage(uuid)
-- =============================================================================
select t.act(:'PA', false); set role authenticated;
select public.storage_usage(:'fd') as su \gset
reset role;
select t.ok((:'su'::jsonb ? 'live_bytes')
        and (:'su'::jsonb ? 'attachments_bytes')
        and (:'su'::jsonb ->> 'attachments_limit_bytes')::bigint = 700 * :MO
        and ((:'su'::jsonb -> 'family') ? 'attachments'),
  '53 E storage_usage expose live_bytes, attachments_bytes, attachments_limit_bytes (700 Mo) et family.attachments');

-- Nettoyage des acteurs du test
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id = :'fd';
delete from auth.users where id in (:'PA', :'AL');
