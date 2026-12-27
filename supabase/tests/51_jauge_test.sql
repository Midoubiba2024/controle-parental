-- =============================================================================
-- Tests de 0111 — jauge de la base (public.database_usage). Lancé par run.sh.
-- Données fictives : « DURAND 51 » (Léa, deux adultes) et « MARTIN 51 » (Zoé).
--   A  droits : chaque adulte de la famille lit ; ni une autre famille, ni l'enfant, ni
--      un visiteur ; la limite n'est lisible que par la fonction
--   B  total de toutes les bases, comme l'hébergeur le compte ; limite = la constante
--   C  parts : place de la table × lignes de la famille / lignes de la table ; rien d'une
--      autre famille (0 sans ligne à soi, même si l'autre en a)
--   D  un historique effacé EN ENTIER ne pèse plus ; effacé en partie, la table ne rétrécit pas
--      (la base garde la place libérée) ; la fonction ne fait que lire
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PA  '51000000-0000-0000-0000-000000000001'
\set PA2 '51000000-0000-0000-0000-000000000002'
\set PB  '51000000-0000-0000-0000-000000000003'
\set AL  '51000000-0000-0000-0000-000000000004'
\set AZ  '51000000-0000-0000-0000-000000000005'
\set MO  1048576

insert into auth.users (id, email, is_anonymous) values
  (:'PA', 'parent-51@exemple.fr', false), (:'PA2', 'parent2-51@exemple.fr', false), (:'PB', 'autre-51@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true), (:'AZ', true);

select t.act(:'PA', false); set role authenticated;
select (public.create_family('DURAND 51'))->>'id' as fd \gset
insert into public.children (family_id, display_name) values (:'fd', 'Léa') returning id as lea \gset
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code_l \gset
reset role;
insert into public.memberships (family_id, user_id, role) values (:'fd', :'PA2', 'parent');
select t.act(:'PB', false); set role authenticated;
select (public.create_family('MARTIN 51'))->>'id' as fm \gset
insert into public.children (family_id, display_name) values (:'fm', 'Zoé') returning id as zoe \gset
select (public.pairing_start(:'fm', :'zoe', 'standard'))->>'code' as code_z \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as dl \gset
reset role;
select t.act(:'AZ', true); set role authenticated;
select public.pairing_complete(:'code_z', '{"platform":"android","model":"Téléphone de Zoé"}'::jsonb) ->> 'device_id' as dz \gset
reset role;
select t.ok(:'dl' is not null and :'dz' is not null, '51 mise en place : deux familles, un appareil chacune');

-- =============================================================================
-- A — Droits
-- =============================================================================
select t.act(:'PA', false); set role authenticated;
select public.database_usage(:'fd') as vide \gset
reset role;
select t.ok(:'vide'::jsonb -> 'family' = '{"locations": 0, "sos_photos": 0, "web": 0, "messages": 0}',
  '51 A famille sans historique : les quatre parts sont à 0');
select t.ok((select array_agg(k order by k) from jsonb_object_keys(:'vide'::jsonb) k) = '{database_bytes,family,limit_bytes,measured_at}',
  '51 A la réponse ne contient que le total, la limite, les parts de la famille et l''heure de la mesure');
select t.act(:'PA2', false); set role authenticated;
select t.ok(public.database_usage(:'fd') -> 'family' = :'vide'::jsonb -> 'family', '51 A le second adulte de la famille lit la même chose');
reset role;
select t.act(:'PB', false); set role authenticated;
select t.errstate($$select public.database_usage('$$ || :'fd' || $$')$$, '42501', '51 A un parent d''une autre famille est refusé');
reset role;
select t.act(:'AL', true); set role authenticated;
select t.errstate($$select public.database_usage('$$ || :'fd' || $$')$$, '42501', '51 A l''appareil de l''enfant est refusé');
reset role;
select t.act(:'PA', false); set role authenticated;
select t.errstate($$select public.database_usage(null)$$, '42501', '51 A sans famille : refusé');
select t.errstate($$select public.database_usage(gen_random_uuid())$$, '42501', '51 A famille inconnue : refusé, comme une famille qui n''est pas la sienne');
select t.err($$select app.database_limit_bytes()$$, 'permission denied', '51 A la limite ne se lit pas directement');
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
set role anon;
select t.err($$select public.database_usage('$$ || :'fd' || $$')$$, 'permission denied', '51 A un visiteur sans compte ne peut pas appeler la fonction');
reset role;
select t.ok(not has_function_privilege('anon', 'public.database_usage(uuid)', 'execute')
        and has_function_privilege('authenticated', 'public.database_usage(uuid)', 'execute')
        and not has_function_privilege('anon', 'app.database_limit_bytes()', 'execute')
        and not has_function_privilege('authenticated', 'app.database_limit_bytes()', 'execute'),
  '51 A droits d''exécution : comptes connectés seulement ; la constante reste privée');
select t.ok((select p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']
               from pg_proc p where p.oid = 'public.database_usage(uuid)'::regprocedure),
  '51 A fonction de lecture (stable), search_path fixé');

-- =============================================================================
-- B — Total et limite
-- =============================================================================
select sum(pg_database_size(oid))::bigint as toutes, pg_database_size(current_database()) as celle_ci from pg_database \gset
select t.ok(abs((:'vide'::jsonb ->> 'database_bytes')::bigint - :toutes) < :MO and :toutes > :celle_ci,
  '51 B total : toutes les bases du serveur (comme l''hébergeur le compte), pas seulement celle-ci');
select t.ok((:'vide'::jsonb ->> 'limit_bytes')::bigint = 500 * :MO, '51 B limite : 500 Mo, la constante documentée');
select t.ok((:'vide'::jsonb ->> 'measured_at')::timestamptz between now() - interval '1 minute' and now() + interval '1 minute', '51 B heure de la mesure');

-- =============================================================================
-- C — Parts de la famille, rien d'une autre
-- =============================================================================
-- DURAND : 30 positions, 6 lignes du journal des sites, 4 messages, une photo de 1 000 octets.
-- MARTIN : 10 positions, une photo de 3 000 octets ; ni journal ni message.
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, source)
select :'fd', :'lea', :'dl', now() - make_interval(mins => g), 48.85, 2.35, 'periodic' from generate_series(1, 30) g;
insert into public.location_fixes (family_id, child_id, device_id, captured_at, latitude, longitude, source)
select :'fm', :'zoe', :'dz', now() - make_interval(mins => g), 45.75, 4.85, 'periodic' from generate_series(1, 10) g;
insert into public.domain_events (family_id, child_id, device_id, domain, action, occurred_at)
select :'fd', :'lea', :'dl', 'jeu-fictif.exemple', 'blocked', now() - make_interval(hours => g) from generate_series(1, 6) g;
insert into public.messages (family_id, child_id, sender, body, created_by)
select :'fd', :'lea', 'parent', 'On mange à 19 h 😀', :'PA' from generate_series(1, 4);
select gen_random_uuid() as sos_l, gen_random_uuid() as sos_z, gen_random_uuid() as ph_l, gen_random_uuid() as ph_z \gset
insert into public.sos_events (id, family_id, child_id, device_id, status, started_at, ended_at) values
  (:'sos_l', :'fd', :'lea', :'dl', 'resolved', now() - interval '3 days', now() - interval '3 days' + interval '5 minutes'),
  (:'sos_z', :'fm', :'zoe', :'dz', 'resolved', now() - interval '2 days', now() - interval '2 days' + interval '5 minutes');
insert into public.sos_photos (id, sos_id, family_id, child_id, device_id, bytes) values
  (:'ph_l', :'sos_l', :'fd', :'lea', :'dl', 1000), (:'ph_z', :'sos_z', :'fm', :'zoe', :'dz', 3000);
insert into app.sos_photo_blobs (photo_id, jpeg) values
  (:'ph_l', decode(repeat('ff', 1000), 'hex')), (:'ph_z', decode(repeat('ff', 3000), 'hex'));

select t.act(:'PA', false); set role authenticated;
select public.database_usage(:'fd') -> 'family' as durand \gset
reset role;
select t.act(:'PB', false); set role authenticated;
select public.database_usage(:'fm') -> 'family' as martin \gset
reset role;
select t.ok((:'durand'::jsonb ->> 'locations')::bigint > 0 and (:'durand'::jsonb ->> 'web')::bigint > 0
        and (:'durand'::jsonb ->> 'messages')::bigint > 0 and (:'durand'::jsonb ->> 'sos_photos')::bigint > 0,
  '51 C chaque historique de la famille pèse quelque chose');
select t.ok((:'durand'::jsonb ->> 'locations')::bigint =
  (select round(pg_total_relation_size('public.location_fixes')::numeric * 30 / count(*))::bigint from public.location_fixes),
  '51 C positions : place de la table (index compris) × lignes de la famille / lignes de la table');
select t.ok(abs((:'durand'::jsonb ->> 'locations')::bigint - 3 * (:'martin'::jsonb ->> 'locations')::bigint) <= 2,
  '51 C trois fois plus de positions : une part trois fois plus grande');
select t.ok(abs((:'martin'::jsonb ->> 'sos_photos')::bigint - 3 * (:'durand'::jsonb ->> 'sos_photos')::bigint) <= 2,
  '51 C photos : au prorata du poids des images');
select t.ok((:'martin'::jsonb ->> 'web')::bigint = 0 and (:'martin'::jsonb ->> 'messages')::bigint = 0,
  '51 C rien d''une autre famille : sans journal ni message à soi, 0 (l''autre famille en a)');
select t.ok((:'durand'::jsonb ->> 'messages')::bigint <= pg_total_relation_size('public.messages')
        and (:'durand'::jsonb ->> 'locations')::bigint + (:'martin'::jsonb ->> 'locations')::bigint <= pg_total_relation_size('public.location_fixes') + 1,
  '51 C les parts ne dépassent jamais la place de la table');

-- =============================================================================
-- D — Un historique effacé ne pèse plus ; lecture seule
-- =============================================================================
select t.act(:'PA', false); set role authenticated;
select (public.history_erase('locations', p_child_id => :'lea', p_all => true) ->> 'deleted')::int as effacees \gset
select public.database_usage(:'fd') -> 'family' as apres \gset
reset role;
select t.ok(:effacees = 30 and (:'apres'::jsonb ->> 'locations')::bigint = 0 and :'apres'::jsonb - 'locations' = :'durand'::jsonb - 'locations',
  '51 D positions effacées : leur part tombe à 0, les autres parts ne changent pas');
select t.act(:'PB', false); set role authenticated;
select t.ok((public.database_usage(:'fm') -> 'family' ->> 'locations')::bigint > 0, '51 D les positions de l''autre famille sont toujours là');
reset role;
-- Effacement PARTIEL (2 messages sur 4) : la base garde la place libérée pour ce qui s'enregistrera
-- ensuite, la table ne rétrécit pas ; la part reste « place de la table × lignes de la famille /
-- lignes de la table ». L'application parent ne promet donc pas une baisse (note de la jauge).
-- VACUUM d'abord : ce que la base pouvait rendre d'elle-même l'est déjà, la mesure ne bouge plus.
vacuum public.messages;
select pg_total_relation_size('public.messages') as place_avant \gset
select t.act(:'PA', false); set role authenticated;
select (public.history_erase('messages', :'lea',
          p_ids => (select array_agg(x.id) from (select id from public.messages where child_id = :'lea' order by id limit 2) x)) ->> 'deleted')::int as retires \gset
select public.database_usage(:'fd') -> 'family' ->> 'messages' as part_apres, pg_total_relation_size('public.messages') as place_apres \gset
reset role;
select count(*) as lignes_apres, count(*) filter (where family_id = :'fd') as les_siennes from public.messages \gset
select t.ok(:retires = 2 and :les_siennes = 2 and :place_apres >= :place_avant,
  '51 D effacement partiel (2 messages sur 4) : la table ne rétrécit pas, la base garde la place libérée');
select t.ok(:part_apres > 0 and :part_apres = round(:place_apres::numeric * :les_siennes / :lignes_apres)::bigint
        and (:lignes_apres > :les_siennes or :part_apres = :place_apres),
  '51 D effacement partiel : la part suit le prorata des lignes ; seule dans la table, la famille garde toute sa place (aucune baisse promise à l''écran)');
select count(*) as journal_avant from public.audit_log \gset
select t.act(:'PA', false); set role authenticated;
select public.database_usage(:'fd') \g /dev/null
reset role;
select t.ok((select count(*) from public.audit_log) = :journal_avant, '51 D lire la jauge n''écrit rien (pas même une ligne de journal)');

-- --- Nettoyage ------------------------------------------------------------------------
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.sos_events,public.parent_alerts,public.parent_alert_reads,app.push_outbox,app.sos_relay_outbox,public.sos_photos,app.sos_photo_blobs,public.location_fixes,public.domain_events,public.messages,app.erased_keys,app.erase_floors}'
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id in (:'fd', :'fm');
delete from auth.users where id in (:'PA', :'PA2', :'PB', :'AL', :'AZ');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'PA', :'PA2', :'PB', :'AL', :'AZ', :'fd', :'fm', :'lea', :'zoe', :'dl', :'dz']::uuid[]) \gset
select t.ok(:'restes' = '', '51 nettoyage complet' || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
