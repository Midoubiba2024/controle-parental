-- =============================================================================
-- Tests de 0104 — catégorie « Assistants IA ». Famille DURAND, Léa (fictives). Lancé par run.sh.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
\set P '44000000-0000-0000-0000-000000000001'
insert into auth.users (id, email, is_anonymous) values (:'P', 'parent-44@exemple.fr', false);
select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 44'))->>'id' as f \gset
insert into public.children (family_id, display_name) values (:'f', 'Léa') returning id as lea \gset
insert into public.filter_policy (family_id, child_id, blocked_categories) values (:'f', :'lea', '{adult,ai_assistants}')
  on conflict (child_id) do update set blocked_categories = '{adult,ai_assistants}';
select public.settings_export(:'lea') as fichier \gset
update public.filter_policy set blocked_categories = '{adult}' where child_id = :'lea';
select public.settings_restore(:'lea', :'fichier'::jsonb) \g /dev/null
select t.ok((select blocked_categories @> '{ai_assistants}' from public.filter_policy where child_id = :'lea'), '44 « Assistants IA » : bloquée, enregistrée dans un fichier, puis remise');
select public.rgpd_delete_family(:'f') \g /dev/null
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id = :'P';
\set TABLES_ECRITES '{auth.users,public.families,public.memberships,public.children,public.audit_log,public.filter_policy,public.access_policies}'
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'P', :'f', :'lea']::uuid[]) \gset
select t.ok(:'restes' = '', '44 nettoyage complet' || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
