-- =============================================================================
-- Tests de 0119 — après un nouvel appairage le même jour, le temps déjà relevé compte encore.
-- Famille DURAND, enfant Léa (ancien téléphone retiré, puis le même appairé de nouveau) et Hugo.
-- Lancé par run.sh.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
\set P '57000000-0000-0000-0000-000000000001'
\set A1 '57000000-0000-0000-0000-000000000002'
\set A2 '57000000-0000-0000-0000-000000000003'
\set A3 '57000000-0000-0000-0000-000000000004'
\set A4 '57000000-0000-0000-0000-000000000005'
insert into auth.users (id, email, is_anonymous) values (:'P', 'parent-57@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'A1', true), (:'A2', true), (:'A3', true), (:'A4', true);
select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 57'))->>'id' as f \gset
insert into public.children (family_id, display_name) values (:'f', 'Léa') returning id as lea \gset
insert into public.children (family_id, display_name) values (:'f', 'Hugo') returning id as hugo \gset
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as c1 \gset
select (public.pairing_start(:'f', :'hugo', 'standard'))->>'code' as c3 \gset
reset role;
select t.act(:'A1', true); set role authenticated;
select public.pairing_complete(:'c1', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as avant \gset
reset role;
select t.act(:'A3', true); set role authenticated;
select public.pairing_complete(:'c3', '{"platform":"android","model":"Téléphone de Hugo"}'::jsonb) ->> 'device_id' as telh \gset
reset role;

-- Le matin, l'ancien appairage a relevé : 50 min de jeu, 20 min de vidéo, 10 min de lecture
-- (toujours autorisée), 4 min de téléphone, 5 min de musique (catégorie toujours autorisée),
-- 3 min de dessin (« Autoriser »). Hier : 2 h de jeu. Hugo : 30 min de jeu.
insert into public.usage_daily (family_id, child_id, device_id, day, package_name, category, total_foreground_ms) values
  (:'f', :'lea', :'avant', current_date, 'com.exemple.jeu', 'game', 3000000),
  (:'f', :'lea', :'avant', current_date, 'com.exemple.video', 'video', 1200000),
  (:'f', :'lea', :'avant', current_date, 'com.exemple.lecture', 'education', 600000),
  (:'f', :'lea', :'avant', current_date, 'com.samsung.android.dialer', 'other', 240000),
  (:'f', :'lea', :'avant', current_date, 'com.exemple.musique', 'audio', 300000),
  (:'f', :'lea', :'avant', current_date, 'com.exemple.dessin', 'game', 180000),
  (:'f', :'lea', :'avant', current_date - 1, 'com.exemple.jeu', 'game', 7200000),
  (:'f', :'hugo', :'telh', current_date, 'com.exemple.jeu', 'game', 1800000);
select t.act(:'P', false); set role authenticated;
insert into public.app_rules (family_id, child_id, target_type, target_value, action, daily_limit_minutes) values
  (:'f', :'lea', 'package', 'com.exemple.jeu', 'limit', 90),
  (:'f', :'lea', 'package', 'com.exemple.lecture', 'always_allow', null),
  (:'f', :'lea', 'package', 'com.exemple.dessin', 'allow', null),
  (:'f', :'lea', 'category', 'audio', 'always_allow', null);

-- --- L'application est installée de nouveau : ancien appairage retiré, nouveau créé ----------
update public.devices set revoked_at = now() where id = :'avant';
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as c2 \gset
reset role;
select t.act(:'A2', true); set role authenticated;
select public.pairing_complete(:'c2', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as tel \gset
select public.usage_share(:'tel', current_date, 60000, '{"game": 60000}', '{"com.exemple.jeu": 60000}') as r \gset
select t.ok(:'r'::jsonb = '{"shared": true, "others": 1, "counted_ms": 4380000, "by_category": {"game": 3000000, "video": 1200000}, "by_app": {"com.exemple.jeu": 3000000}, "active": 0, "earlier_ms": 4380000}',
            '57 le temps du matin compte : jeu 50 + vidéo 20 + dessin 3 = 73 min, sans le toujours autorisé ni le téléphone — reçu : ' || :'r');
select t.ok((public.usage_share(:'tel', current_date - 1, 0) ->> 'counted_ms') = '7200000', '57 chaque jour garde son propre temps');
select t.ok((public.usage_share(:'tel', current_date + 1, 0)) = '{"shared": false, "others": 0}', '57 le lendemain repart de zéro');
reset role;
select t.ok(not exists (select 1 from app.device_day_usage where child_id = :'lea'), '57 un seul appareil appairé : rien n''est gardé en plus');

-- --- Même somme que la console : application bloquée ou limitée dans une catégorie autorisée --
select t.act(:'P', false); set role authenticated;
insert into public.app_rules (family_id, child_id, target_type, target_value, action) values (:'f', :'lea', 'package', 'com.exemple.musique', 'block');
reset role;
select t.act(:'A2', true); set role authenticated;
select t.ok((public.usage_share(:'tel', current_date, 0) ->> 'earlier_ms') = '4680000', '57 une règle « Bloquer » de l''application passe avant sa catégorie toujours autorisée');
reset role;
select t.act(:'P', false); set role authenticated;
delete from public.app_rules where child_id = :'lea' and target_value = 'com.exemple.musique';

-- --- Avec une tablette encore appairée : les deux sommes s'ajoutent --------------------------
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as c4 \gset
reset role;
select t.act(:'A4', true); set role authenticated;
select public.pairing_complete(:'c4', '{"platform":"android","model":"Tablette de Léa"}'::jsonb) ->> 'device_id' as tab \gset
select public.usage_share(:'tab', current_date, 600000, '{"game": 600000}', '{"com.exemple.jeu": 600000}') as r \gset
select t.ok((:'r'::jsonb ->> 'counted_ms') = '4380000' and (:'r'::jsonb ->> 'active') = '1' and (:'r'::jsonb ->> 'others') = '2',
            '57 la tablette reçoit aussi le temps du matin');
reset role;
select t.act(:'A2', true); set role authenticated;
select public.usage_share(:'tel', current_date, 60000) as r \gset
select t.ok(:'r'::jsonb = '{"shared": true, "others": 2, "counted_ms": 4980000, "by_category": {"game": 3600000, "video": 1200000}, "by_app": {"com.exemple.jeu": 3600000}, "active": 1, "earlier_ms": 4380000}',
            '57 tablette + matin, sans compter deux fois — reçu : ' || :'r');
reset role;

-- --- Limite par appareil, autre enfant, fonctions internes ------------------------------------
select t.act(:'P', false); set role authenticated;
insert into public.access_policies (family_id, child_id, shared_limit) values (:'f', :'lea', false)
  on conflict (child_id) do update set shared_limit = false;
reset role;
select t.act(:'A2', true); set role authenticated;
select t.ok((public.usage_share(:'tel', current_date, 60000)) = '{"shared": false, "others": 1}', '57 limite par appareil : rien n''est ajouté');
select t.err('select * from app.earlier_usage(gen_random_uuid(), current_date, gen_random_uuid())', 'permission denied', '57 le détail du matin n''est pas lisible par l''appareil');
reset role;
select t.act(:'A3', true); set role authenticated;
select t.ok((public.usage_share(:'telh', current_date, 60000)) = '{"shared": false, "others": 0}', '57 Hugo ne reçoit jamais le temps de Léa');
reset role;

-- --- Nettoyage ----------------------------------------------------------------------------------
select t.act(:'P', false); set role authenticated;
select public.rgpd_delete_family(:'f') \g /dev/null
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id in (:'P', :'A1', :'A2', :'A3', :'A4');
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,app.device_day_usage,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.access_policies,public.app_rules,public.usage_daily}'
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'P', :'A1', :'A2', :'A3', :'A4', :'f', :'lea', :'hugo', :'avant', :'tel', :'tab', :'telh']::uuid[]) \gset
select t.ok(:'restes' = '', '57 nettoyage complet' || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
