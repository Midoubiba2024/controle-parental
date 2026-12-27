-- =============================================================================
-- Tests de 0109 — trajets par période : public.location_days et public.location_track.
-- Familles fictives « DURAND 49 » (Léa, deux appareils ; Hugo) et « MARTIN 49 ». Lancé par run.sh.
--   A droits : appelant seulement (RLS), jamais sans compte ; lecture seule
--   B jours : fuseau demandé, première et dernière heure, nombre, 92 jours au plus
--   C période : tout pour un jour, une position par 5, 15 ou 45 minutes au-delà ;
--     positions demandées et SOS toujours gardées ; deux appareils jamais mêlés ; bornes
--   D un jour effacé par le parent (history_erase) n'apparaît plus
--   E la consultation reste inscrite au journal par audit_view, comme avant
--   F volume : 25 000 positions en base, quelques milliers de lignes lues au plus
-- J = aujourd'hui (UTC) ; toutes les heures sont écrites en UTC.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
set timezone = 'UTC';
\set P  '49000000-0000-0000-0000-000000000001'
\set X  '49000000-0000-0000-0000-000000000002'
\set A1 '49000000-0000-0000-0000-000000000003'
\set A2 '49000000-0000-0000-0000-000000000004'
\set A3 '49000000-0000-0000-0000-000000000005'
insert into auth.users (id, email, is_anonymous) values (:'P', 'parent-49@exemple.fr', false), (:'X', 'autre-49@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'A1', true), (:'A2', true), (:'A3', true);
select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 49'))->>'id' as f \gset
insert into public.children (family_id, display_name) values (:'f', 'Léa') returning id as lea \gset
insert into public.children (family_id, display_name) values (:'f', 'Hugo') returning id as hugo \gset
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as c1 \gset
reset role;
select t.act(:'A1', true); set role authenticated;
select public.pairing_complete(:'c1', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as d1 \gset
reset role;
select t.act(:'P', false); set role authenticated;
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as c2 \gset
select (public.pairing_start(:'f', :'hugo', 'standard'))->>'code' as c3 \gset
reset role;
select t.act(:'A2', true); set role authenticated;
select public.pairing_complete(:'c2', '{"platform":"android","model":"Tablette de Léa"}'::jsonb) ->> 'device_id' as d2 \gset
reset role;
select t.act(:'A3', true); set role authenticated;
select public.pairing_complete(:'c3', '{"platform":"android","model":"Téléphone de Hugo"}'::jsonb) ->> 'device_id' as d3 \gset
reset role;
select t.act(:'X', false); set role authenticated;
select (public.create_family('MARTIN 49'))->>'id' as fm \gset
reset role;
select t.ok(:'d1' <> :'d2' and :'d3' is not null, '49 mise en place : Léa a deux appareils, Hugo un');

-- Minuit (UTC) d'un jour, compté depuis aujourd'hui : pg_temp.j(2) = minuit d'avant-hier.
create or replace function pg_temp.j(p_jours integer) returns timestamptz language sql stable as
  $$ select ((now() at time zone 'UTC')::date - p_jours)::timestamp at time zone 'UTC' $$;
-- Les points d'une réponse, en une ligne lisible : « HH:MI:SS source appareil ».
create or replace function pg_temp.points(p jsonb) returns text language sql stable as
  $$ select coalesce(string_agg(to_char((e ->> 't')::timestamptz at time zone 'UTC', 'HH24:MI:SS') || ' ' || (e ->> 'src') || ' ' || (e ->> 'dev'),
                               ', ' order by ord), '')
       from jsonb_array_elements(p -> 'points') with ordinality x(e, ord) $$;

-- Lignes passées par la RLS : app.is_parent_of est appelée une fois par ligne lue. Le compteur se lit
-- avant et après l'appel, dans la même transaction (il n'est pas toujours remis à zéro entre deux).
create or replace function pg_temp.lignes_lues() returns bigint language sql as
  $$ select coalesce(sum(calls), 0)::bigint from pg_stat_xact_user_functions where schemaname = 'app' and funcname = 'is_parent_of' $$;

-- --- Jeu de données de Léa (posé par le banc, comme le ferait son téléphone) -----------
-- Avant-hier, de 08:00 à 08:29 : une position par minute sur le téléphone ET sur la tablette
-- (ailleurs) ; une position demandée par le parent à 08:07:30 ; trois positions SOS vers 08:12.
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, accuracy_m, source)
select :'f', :'lea', :'d1', pg_temp.j(2) + make_interval(hours => 8, mins => g), 45.7772 + g * 0.0001, 4.8556, 12, 'periodic' from generate_series(0, 29) g;
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, accuracy_m, source)
select :'f', :'lea', :'d2', pg_temp.j(2) + make_interval(hours => 8, mins => g, secs => 20), 45.7000, 4.8000, 40, 'periodic' from generate_series(0, 29) g;
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, accuracy_m, source) values
  (:'f', :'lea', :'d1', pg_temp.j(2) + interval '08:07:30', 45.7780, 4.8560, 8, 'on_demand'),
  (:'f', :'lea', :'d1', pg_temp.j(2) + interval '08:12:10', 45.7785, 4.8561, 9, 'sos'),
  (:'f', :'lea', :'d1', pg_temp.j(2) + interval '08:12:22', 45.7785, 4.8562, 9, 'sos'),
  (:'f', :'lea', :'d1', pg_temp.j(2) + interval '08:12:34', 45.7786, 4.8563, 9, 'sos'),
  -- Il y a 3 jours à 23:30 UTC : déjà le lendemain à Paris.
  (:'f', :'lea', :'d1', pg_temp.j(3) + interval '23:30', 45.7772, 4.8556, 15, 'periodic'),
  -- Il y a 10 jours : quatre positions en 40 minutes.
  (:'f', :'lea', :'d1', pg_temp.j(10) + interval '12:00', 45.7800, 4.8600, 20, 'periodic'),
  (:'f', :'lea', :'d1', pg_temp.j(10) + interval '12:10', 45.7810, 4.8610, 20, 'periodic'),
  (:'f', :'lea', :'d1', pg_temp.j(10) + interval '12:20', 45.7820, 4.8620, 20, 'periodic'),
  (:'f', :'lea', :'d1', pg_temp.j(10) + interval '12:40', 45.7830, 4.8630, 20, 'periodic'),
  -- Il y a 40 jours : une position régulière, et une demandée une minute après.
  (:'f', :'lea', :'d1', pg_temp.j(40) + interval '09:00', 45.7900, 4.8700, 20, 'periodic'),
  (:'f', :'lea', :'d1', pg_temp.j(40) + interval '09:01', 45.7901, 4.8701, 6, 'on_demand'),
  -- Il y a 100 jours : hors des 92 jours (la purge ne l'a pas encore retirée).
  (:'f', :'lea', :'d1', pg_temp.j(100) + interval '10:00', 45.7900, 4.8700, 20, 'periodic');
-- Hugo : une position avant-hier.
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, accuracy_m, source)
values (:'f', :'hugo', :'d3', pg_temp.j(2) + interval '08:03', 45.6000, 4.7000, 10, 'periodic');

-- --- A) Nature et droits ----------------------------------------------------------------
select t.ok((select bool_and(not p.prosecdef and p.provolatile = 's'
                             and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'))
               and count(*) = 2
               from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('location_days', 'location_track')),
            '49 A1 deux fonctions de lecture (STABLE), droits de l''appelant, search_path fixé');
select t.ok(not has_function_privilege('anon', 'public.location_days(uuid,text)', 'execute')
            and not has_function_privilege('anon', 'public.location_track(uuid,timestamptz,timestamptz)', 'execute')
            and has_function_privilege('authenticated', 'public.location_days(uuid,text)', 'execute')
            and has_function_privilege('authenticated', 'public.location_track(uuid,timestamptz,timestamptz)', 'execute'),
            '49 A2 rien d''ouvert à un visiteur sans compte');
reset role; set role anon;
select t.err(format('select public.location_days(%L)', :'lea'), 'permission denied', '49 A3 jours : fermé sans compte');
select t.err(format('select public.location_track(%L, now() - interval ''1 day'', now())', :'lea'), 'permission denied', '49 A3 période : fermé sans compte');
reset role;

select t.act(:'P', false); set role authenticated;
select public.location_days(:'lea', 'UTC') as jours_parent \gset
select public.location_track(:'lea', pg_temp.j(2), pg_temp.j(1)) as jour_parent \gset
reset role;
select t.act(:'A1', true); set role authenticated;
select t.ok(public.location_days(:'lea', 'UTC') = :'jours_parent'::jsonb
            and public.location_track(:'lea', pg_temp.j(2), pg_temp.j(1)) = :'jour_parent'::jsonb,
            '49 A4 l''enfant lit ses propres positions, les mêmes que ses parents (transparence)');
reset role;
select t.act(:'A3', true); set role authenticated;
select t.ok(public.location_days(:'lea', 'UTC') = '[]'
            and public.location_track(:'lea', pg_temp.j(2), pg_temp.j(1)) -> 'points' = '[]'
            and public.location_track(:'lea', pg_temp.j(60), pg_temp.j(-1)) -> 'points' = '[]',
            '49 A5 un frère ne lit rien des positions de sa sœur');
reset role;
select t.act(:'X', false); set role authenticated;
select t.ok(public.location_days(:'lea', 'UTC') = '[]'
            and public.location_track(:'lea', pg_temp.j(2), pg_temp.j(1)) -> 'points' = '[]'
            and public.location_track(:'lea', pg_temp.j(60), pg_temp.j(-1)) -> 'points' = '[]',
            '49 A6 une autre famille ne lit rien');
reset role;

-- --- B) Les jours ------------------------------------------------------------------------
select t.act(:'P', false); set role authenticated;
select t.ok((select string_agg((e ->> 'day') || '=' || (e ->> 'count'), ' ' order by ord)
               from jsonb_array_elements(public.location_days(:'lea', 'UTC')) with ordinality x(e, ord))
            = format('%s=64 %s=1 %s=4 %s=2', pg_temp.j(2)::date, pg_temp.j(3)::date, pg_temp.j(10)::date, pg_temp.j(40)::date),
            '49 B1 jours du plus récent au plus ancien, avec leur nombre de positions ; rien au-delà de 92 jours');
select t.ok((select (e ->> 'first_at')::timestamptz = pg_temp.j(2) + interval '08:00'
                and (e ->> 'last_at')::timestamptz = pg_temp.j(2) + interval '08:29:20'
               from jsonb_array_elements(public.location_days(:'lea', 'UTC')) e where e ->> 'day' = pg_temp.j(2)::date::text),
            '49 B2 première et dernière heure du jour');
select t.ok((select string_agg((e ->> 'day') || '=' || (e ->> 'count'), ' ' order by ord)
               from jsonb_array_elements(public.location_days(:'lea', 'Europe/Paris')) with ordinality x(e, ord))
            = format('%s=65 %s=4 %s=2', pg_temp.j(2)::date, pg_temp.j(10)::date, pg_temp.j(40)::date),
            '49 B3 fuseau demandé : la position de 23:30 UTC compte pour le lendemain à Paris');
select t.ok(public.location_days(:'lea') = public.location_days(:'lea', 'UTC'), '49 B4 sans fuseau : UTC');
select t.err(format('select public.location_days(%L, %L)', :'lea', 'Mars/Olympus'), 'time zone', '49 B5 fuseau inconnu refusé');

-- --- C) Une période ----------------------------------------------------------------------
-- Un jour : tout, dans l'ordre du temps.
select t.ok((:'jour_parent'::jsonb ->> 'step_sec')::int = 0 and jsonb_array_length(:'jour_parent'::jsonb -> 'points') = 64
            and :'jour_parent'::jsonb -> 'truncated' = 'false'
            and :'jour_parent'::jsonb -> 'devices' = (select jsonb_agg(d order by d) from unnest(array[:'d1', :'d2']::uuid[]) d),
            '49 C1 un jour : toutes les positions (64), les deux appareils nommés');
select t.ok((select bool_and((e ->> 't')::timestamptz >= coalesce((prev ->> 't')::timestamptz, '-infinity'))
               from (select e, lag(e) over (order by ord) as prev from jsonb_array_elements(:'jour_parent'::jsonb -> 'points') with ordinality x(e, ord)) s),
            '49 C2 points rendus dans l''ordre du temps');
select t.ok((select jsonb_build_object('lat', 45.7780, 'lng', 4.8560, 'acc', 8, 'src', 'on_demand') <@ e
               from jsonb_array_elements(:'jour_parent'::jsonb -> 'points') e where (e ->> 't')::timestamptz = pg_temp.j(2) + interval '08:07:30'),
            '49 C3 chaque point : heure, latitude, longitude, précision, source — rien d''autre que ce que la table contient déjà');
-- Une semaine : une position par 5 minutes et par appareil ; demandée et SOS gardées.
select public.location_track(:'lea', pg_temp.j(6), pg_temp.j(-1)) as semaine \gset
select (case when :'d1' < :'d2' then 0 else 1 end) as r1, (case when :'d1' < :'d2' then 1 else 0 end) as r2 \gset
select t.ok((:'semaine'::jsonb ->> 'step_sec')::int = 300 and pg_temp.points(:'semaine'::jsonb) = replace(replace(
  '23:30:00 periodic A, 08:00:00 periodic A, 08:00:20 periodic B, 08:05:00 periodic A, 08:05:20 periodic B, 08:07:30 on_demand A, '
  || '08:10:00 periodic A, 08:10:20 periodic B, 08:12:10 sos A, 08:12:22 sos A, 08:12:34 sos A, 08:15:00 periodic A, 08:15:20 periodic B, '
  || '08:20:00 periodic A, 08:20:20 periodic B, 08:25:00 periodic A, 08:25:20 periodic B', 'A', :'r1'), 'B', :'r2'),
  '49 C4 une semaine : une position par 5 minutes et par appareil ; la position demandée et les 3 positions SOS sont gardées');
-- Un mois : une par 15 minutes. Il y a 10 jours : 12:00, 12:20, 12:40 (12:10 allégée).
select public.location_track(:'lea', pg_temp.j(29), pg_temp.j(-1)) as mois \gset
select t.ok((:'mois'::jsonb ->> 'step_sec')::int = 900
            and (select string_agg(to_char((e ->> 't')::timestamptz, 'HH24:MI'), ' ' order by ord)
                   from jsonb_array_elements(:'mois'::jsonb -> 'points') with ordinality x(e, ord)
                  where (e ->> 't')::timestamptz < pg_temp.j(9)) = '12:00 12:20 12:40',
            '49 C5 un mois : une position par 15 minutes');
select t.ok((select count(*) filter (where e ->> 'src' = 'sos') = 3 and count(*) filter (where e ->> 'src' = 'on_demand') = 1
               from jsonb_array_elements(:'mois'::jsonb -> 'points') e), '49 C6 un mois : positions demandées et SOS toujours gardées');
-- Trois mois : une par 45 minutes. Il y a 10 jours : 12:00 seule ; il y a 40 jours : la régulière ET la demandée.
select public.location_track(:'lea', pg_temp.j(89), pg_temp.j(-1)) as trimestre \gset
select t.ok((:'trimestre'::jsonb ->> 'step_sec')::int = 2700
            and (select string_agg(to_char((e ->> 't')::timestamptz, 'HH24:MI') || ' ' || (e ->> 'src'), ', ' order by ord)
                   from jsonb_array_elements(:'trimestre'::jsonb -> 'points') with ordinality x(e, ord)
                  where (e ->> 't')::timestamptz < pg_temp.j(9)) = '09:00 periodic, 09:01 on_demand, 12:00 periodic',
            '49 C7 trois mois : une position par 45 minutes ; la position demandée une minute après est gardée');
select t.ok((select count(*) filter (where e ->> 'src' = 'sos') = 3 and count(*) filter (where e ->> 'src' = 'on_demand') = 2
               from jsonb_array_elements(:'trimestre'::jsonb -> 'points') e), '49 C8 trois mois : positions demandées et SOS toujours gardées');
select t.ok(not exists (select 1 from jsonb_array_elements(:'trimestre'::jsonb -> 'points') e where (e ->> 'lat')::float8 = 45.6),
            '49 C9 jamais la position d''un autre enfant');
-- Longueurs charnières.
select t.ok((public.location_track(:'lea', pg_temp.j(2), pg_temp.j(2) + interval '25 hours') ->> 'step_sec')::int = 0
            and (public.location_track(:'lea', pg_temp.j(2), pg_temp.j(2) + interval '27 hours') ->> 'step_sec')::int = 300
            and (public.location_track(:'lea', pg_temp.j(9), pg_temp.j(1)) ->> 'step_sec')::int = 300
            and (public.location_track(:'lea', pg_temp.j(10), pg_temp.j(1)) ->> 'step_sec')::int = 900
            and (public.location_track(:'lea', pg_temp.j(33), pg_temp.j(1)) ->> 'step_sec')::int = 900
            and (public.location_track(:'lea', pg_temp.j(34), pg_temp.j(1)) ->> 'step_sec')::int = 2700,
            '49 C10 allègement choisi par la longueur : jour (même de 25 h), semaine, mois, au-delà');
select t.ok(public.location_track(:'lea', pg_temp.j(91), pg_temp.j(-1)) -> 'points' -> 0 ->> 't' is not null, '49 C11 92 jours acceptés');
select t.errstate(format('select public.location_track(%L, %L, %L)', :'lea', pg_temp.j(92), pg_temp.j(-1) + interval '1 second'), '22023', '49 C12 plus de 92 jours : refusé');
select t.err(format('select public.location_track(%L, %L, %L)', :'lea', pg_temp.j(92), pg_temp.j(-2)), 'period_too_long', '49 C12 … avec sa raison');
select t.err(format('select public.location_track(%L, %L, %L)', :'lea', pg_temp.j(1), pg_temp.j(2)), 'invalid_period', '49 C13 bornes inversées : refusé');
select t.err(format('select public.location_track(%L, %L, null)', :'lea', pg_temp.j(1)), 'invalid_period', '49 C13 borne absente : refusé');
select t.ok(public.location_track(:'lea', pg_temp.j(60), pg_temp.j(50)) = jsonb_build_object('step_sec', 900, 'truncated', false, 'devices', '[]'::jsonb, 'points', '[]'::jsonb),
            '49 C14 période sans position : réponse vide, sans erreur');
reset role;

-- --- D) Un jour effacé par le parent n'apparaît plus ---------------------------------------
select t.act(:'P', false); set role authenticated;
select jsonb_build_array(jsonb_build_object('from', pg_temp.j(10), 'to', pg_temp.j(9))) as jour10 \gset
select public.history_erase('locations', :'lea', p_periods => :'jour10'::jsonb, p_dry_run => true) as apercu \gset
select t.ok((:'apercu'::jsonb ->> 'count')::int = 4
            and public.location_days(:'lea', 'UTC') @> jsonb_build_array(jsonb_build_object('day', pg_temp.j(10)::date)),
            '49 D1 aperçu : 4 positions désignées, rien n''est encore effacé');
select public.history_erase('locations', :'lea', p_periods => :'jour10'::jsonb) as efface \gset
select t.ok((:'efface'::jsonb ->> 'deleted')::int = 4
            and not public.location_days(:'lea', 'UTC') @> jsonb_build_array(jsonb_build_object('day', pg_temp.j(10)::date))
            and public.location_days(:'lea', 'UTC') @> jsonb_build_array(jsonb_build_object('day', pg_temp.j(2)::date, 'count', 64)),
            '49 D2 le jour effacé n''est plus dans la liste ; les autres jours n''ont pas bougé');
select t.ok(public.location_track(:'lea', pg_temp.j(10), pg_temp.j(9)) -> 'points' = '[]'
            and not exists (select 1 from jsonb_array_elements(public.location_track(:'lea', pg_temp.j(89), pg_temp.j(-1)) -> 'points') e
                             where (e ->> 't')::timestamptz >= pg_temp.j(10) and (e ->> 't')::timestamptz < pg_temp.j(9)),
            '49 D3 … ni dans les trajets, quelle que soit la période demandée');
reset role;

-- --- E) Consultation journalisée, comme avant ----------------------------------------------
select count(*) as journal_avant from public.audit_log where subject_child_id = :'lea' and action like 'view.%' \gset
select t.ok(:'journal_avant' = 0, '49 E1 lire les jours et les trajets n''écrit rien (fonctions de lecture seule)');
select t.act(:'P', false); set role authenticated;
select t.ok(public.audit_view(:'lea', 'location_map') = '{"logged": true}' and public.audit_view(:'lea', 'location_map') = '{"logged": false}',
            '49 E2 l''ouverture de la carte est inscrite au journal par audit_view, une fois par demi-heure (inchangé)');
reset role;
select t.ok((select count(*) from public.audit_log where subject_child_id = :'lea' and action = 'view.location_map' and actor_id = :'P') = 1,
            '49 E3 une ligne « carte consultée » dans le journal de la famille');

-- --- F) Volume : beaucoup de positions en base, peu de lignes lues -------------------------
-- Hugo : une position toutes les 4 minutes depuis 60 jours (21 600), une position demandée au
-- milieu, et il y a 70 jours une journée à une position toutes les 20 secondes (4 100).
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, accuracy_m, source)
select :'f', :'hugo', :'d3', now() - make_interval(mins => 4 * g), 45.6 + (g % 400) * 0.00002, 4.7 + (g % 300) * 0.00002, 15, 'periodic'
  from generate_series(1, 21600) g;
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, accuracy_m, source)
values (:'f', :'hugo', :'d3', now() - interval '30 days 1 minute', 45.61, 4.71, 7, 'on_demand');
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, accuracy_m, source)
select :'f', :'hugo', :'d3', pg_temp.j(70) + make_interval(secs => 20 * g), 45.62, 4.72, 15, 'periodic' from generate_series(0, 4099) g;
analyze public.location_fixes;
set track_functions = 'all';
select t.act(:'P', false); set role authenticated;

begin;
select pg_temp.lignes_lues() as avant \gset
select public.location_track(:'hugo', now() - interval '90 days', now()) as gros \gset
select pg_temp.lignes_lues() - :avant as lues \gset
commit;
select t.ok(jsonb_array_length(:'gros'::jsonb -> 'points') between 1800 and 2100 and :lues < 3000,
            format('49 F1 trois mois sur 25 700 positions : %s points rendus, %s lignes lues', jsonb_array_length(:'gros'::jsonb -> 'points'), :lues));
select t.ok((select count(*) = 1 from jsonb_array_elements(:'gros'::jsonb -> 'points') e where e ->> 'src' = 'on_demand'),
            '49 F2 … et la position demandée par le parent y est');
begin;
select pg_temp.lignes_lues() as avant \gset
select public.location_track(:'hugo', now() - interval '7 days', now()) as semaine_h \gset
select pg_temp.lignes_lues() - :avant as lues \gset
commit;
select t.ok(jsonb_array_length(:'semaine_h'::jsonb -> 'points') between 1900 and 2020 and :lues < 2200,
            format('49 F3 une semaine : %s points rendus, %s lignes lues', jsonb_array_length(:'semaine_h'::jsonb -> 'points'), :lues));
begin;
select pg_temp.lignes_lues() as avant \gset
select public.location_track(:'hugo', pg_temp.j(70), pg_temp.j(69)) as plein \gset
select pg_temp.lignes_lues() - :avant as lues \gset
commit;
select t.ok(jsonb_array_length(:'plein'::jsonb -> 'points') = 4000 and :'plein'::jsonb -> 'truncated' = 'true' and :lues <= 4100
            and (:'plein'::jsonb -> 'points' -> 3999 ->> 't')::timestamptz = pg_temp.j(70) + make_interval(secs => 20 * 4099),
            format('49 F4 garde-fou : 4 000 points au plus (les plus récents), et la réponse le dit — %s lignes lues', :lues));
begin;
select pg_temp.lignes_lues() as avant \gset
select public.location_days(:'hugo', 'UTC') as jours_h \gset
select pg_temp.lignes_lues() - :avant as lues \gset
commit;
reset role;
select t.ok(jsonb_array_length(:'jours_h'::jsonb) between 61 and 62 and :lues < 3300,
            format('49 F5 liste des jours : %s jours, %s lignes lues', jsonb_array_length(:'jours_h'::jsonb), :lues));
-- Les jours comptés le sont exactement ; au-delà de 3 000 positions lues, le jour reste listé, sans nombre.
select t.ok((select bool_and(e ->> 'count' is null or (e ->> 'count')::bigint = (select count(*) from public.location_fixes x
                               where x.child_id = :'hugo' and (x.captured_at at time zone 'UTC')::date = (e ->> 'day')::date))
                and coalesce(sum((e ->> 'count')::bigint), 0) between 2000 and 3000
                and bool_and(e ->> 'first_at' is not null and e ->> 'last_at' is not null)
                and min((e ->> 'day')::date) filter (where e ->> 'count' is not null) > max((e ->> 'day')::date) filter (where e ->> 'count' is null)
               from jsonb_array_elements(:'jours_h'::jsonb) e),
            '49 F6 jours récents comptés exactement ; plus anciens listés avec leurs heures, sans nombre');
reset track_functions;

-- --- Nettoyage ---------------------------------------------------------------------------
select t.act(:'P', false); set role authenticated;
select public.rgpd_delete_family(:'f') \g /dev/null
reset role;
select t.act(:'X', false); set role authenticated;
select public.rgpd_delete_family(:'fm') \g /dev/null
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id in (:'P', :'X', :'A1', :'A2', :'A3');
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.location_fixes,app.erased_keys,app.erase_floors}'
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'P', :'X', :'A1', :'A2', :'A3', :'f', :'fm', :'lea', :'hugo', :'d1', :'d2', :'d3']::uuid[]) \gset
select t.ok(:'restes' = '', '49 nettoyage complet' || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
