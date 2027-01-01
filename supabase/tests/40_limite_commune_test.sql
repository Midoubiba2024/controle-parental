-- =============================================================================
-- Tests de 0100 — limite de temps commune (public.usage_share).
-- Famille DURAND, enfant Léa (téléphone et tablette) et Hugo (fictifs). Lancé par run.sh.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
\set P '40000000-0000-0000-0000-000000000001'
\set A1 '40000000-0000-0000-0000-000000000002'
\set A2 '40000000-0000-0000-0000-000000000003'
\set A3 '40000000-0000-0000-0000-000000000004'
insert into auth.users (id, email, is_anonymous) values (:'P', 'parent-40@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'A1', true), (:'A2', true), (:'A3', true);
select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 40'))->>'id' as f \gset
insert into public.children (family_id, display_name) values (:'f', 'Léa') returning id as lea \gset
insert into public.children (family_id, display_name) values (:'f', 'Hugo') returning id as hugo \gset
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as c1 \gset
reset role;
select t.act(:'A1', true); set role authenticated;
select public.pairing_complete(:'c1', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as tel \gset

-- --- Un seul appareil : rien n'est gardé --------------------------------------------
select public.usage_share(:'tel', current_date, 600000, '{"game": 600000}', '{"com.exemple.jeu": 600000}') as r \gset
select t.ok(:'r'::jsonb = '{"shared": false, "others": 0}', '40 un seul appareil : pas de limite commune');
reset role;
select t.ok(not exists (select 1 from app.device_day_usage where child_id = :'lea'), '40 un seul appareil : aucun temps gardé');

select t.act(:'P', false); set role authenticated;
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as c2 \gset
select (public.pairing_start(:'f', :'hugo', 'standard'))->>'code' as c3 \gset
reset role;
select t.act(:'A2', true); set role authenticated;
select public.pairing_complete(:'c2', '{"platform":"android","model":"Tablette de Léa"}'::jsonb) ->> 'device_id' as tab \gset
reset role;
select t.act(:'A3', true); set role authenticated;
select public.pairing_complete(:'c3', '{"platform":"android","model":"Téléphone de Hugo"}'::jsonb) ->> 'device_id' as telh \gset
reset role;

-- --- Téléphone et tablette : chacun reçoit le temps de l'autre --------------------------
select t.act(:'A1', true); set role authenticated;
select public.usage_share(:'tel', current_date, 1800000, '{"game": 1200000, "video": 600000}', '{"com.exemple.jeu": 1200000}') as r \gset
select t.ok(:'r'::jsonb = '{"shared": true, "others": 1, "counted_ms": 0, "by_category": {}, "by_app": {}}', '40 la tablette n''a encore rien compté');
reset role;
select t.act(:'A2', true); set role authenticated;
select public.usage_share(:'tab', current_date, 300000, '{"game": 300000}', '{"com.exemple.jeu": 300000}') as r \gset
select t.ok(:'r'::jsonb = '{"shared": true, "others": 1, "counted_ms": 1800000, "by_category": {"game": 1200000, "video": 600000}, "by_app": {"com.exemple.jeu": 1200000}}',
            '40 la tablette reçoit le temps du téléphone, sans le sien');
select t.err(format('select public.usage_share(%L, current_date, 0)', :'tel'), 'inconnu ou retiré', '40 un appareil ne parle jamais au nom d''un autre');
select t.err('select 1 from app.device_day_usage', 'permission denied', '40 la table n''est pas lisible directement');
reset role;
select t.act(:'A1', true); set role authenticated;
select public.usage_share(:'tel', current_date, 2400000, '{"game": 2400000}') as r \gset
select t.ok((:'r'::jsonb ->> 'counted_ms') = '300000', '40 un nouvel envoi remplace le précédent et reçoit le temps de la tablette');
select t.ok((public.usage_share(:'tel', current_date + 1, 0) ->> 'counted_ms') = '0', '40 le lendemain repart de zéro');

-- --- Valeurs refusées -----------------------------------------------------------------------
select t.err(format('select public.usage_share(%L, current_date - 3, 0)', :'tel'), 'valeurs invalides', '40 jour trop ancien refusé');
select t.err(format('select public.usage_share(%L, current_date, 90000001)', :'tel'), 'valeurs invalides', '40 plus de 25 heures refusé');
select t.err(format('select public.usage_share(%L, current_date, 0, %L)', :'tel', '{"game": -5}'), 'valeurs invalides', '40 temps négatif refusé');
select t.err(format('select public.usage_share(%L, current_date, 0, %L)', :'tel', '[1]'), 'valeurs invalides', '40 autre chose qu''un objet refusé');
reset role;

-- --- Un enfant à la fois, appareil retiré, réglage du parent ---------------------------------
select t.act(:'A3', true); set role authenticated;
select t.ok((public.usage_share(:'telh', current_date, 60000)) = '{"shared": false, "others": 0}', '40 Hugo n''est jamais compté avec Léa');
reset role;
select t.act(:'P', false); set role authenticated;
insert into public.access_policies (family_id, child_id, shared_limit) values (:'f', :'lea', false)
  on conflict (child_id) do update set shared_limit = false;
reset role;
select t.act(:'A1', true); set role authenticated;
select t.ok((public.usage_share(:'tel', current_date, 60000) ->> 'shared') = 'false', '40 le parent choisit une limite par appareil : plus de temps commun');
reset role;
select t.ok(not exists (select 1 from app.device_day_usage where child_id = :'lea'), '40 … et rien n''est gardé');
select t.act(:'P', false); set role authenticated;
update public.access_policies set shared_limit = true where child_id = :'lea';
reset role;
select t.act(:'A2', true); set role authenticated;
select public.usage_share(:'tab', current_date, 300000) \g /dev/null
reset role;
select t.act(:'P', false); set role authenticated;
update public.devices set revoked_at = now() where id = :'tab';
reset role;
select t.act(:'A1', true); set role authenticated;
select t.ok((public.usage_share(:'tel', current_date, 60000) ->> 'others') = '0', '40 une tablette retirée, sans temps relevé aujourd''hui, ne compte plus');
reset role;
select t.ok(not has_function_privilege('anon', 'public.usage_share(uuid,date,bigint,jsonb,jsonb)', 'execute'), '40 rien d''ouvert à un visiteur anonyme');

-- --- Nettoyage ----------------------------------------------------------------------------------
select t.act(:'P', false); set role authenticated;
select public.rgpd_delete_family(:'f') \g /dev/null
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id in (:'P', :'A1', :'A2', :'A3');
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,app.device_day_usage,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.access_policies}'
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'P', :'A1', :'A2', :'A3', :'f', :'lea', :'hugo', :'tel', :'tab', :'telh']::uuid[]) \gset
select t.ok(:'restes' = '', '40 nettoyage complet' || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
