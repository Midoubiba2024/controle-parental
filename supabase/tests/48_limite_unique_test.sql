-- =============================================================================
-- Tests de 0108 — la limite quotidienne OU les limites par jour. Famille DURAND, Léa (fictives).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
\set P '48000000-0000-0000-0000-000000000001'
\set Q '48000000-0000-0000-0000-000000000002'
insert into auth.users (id, email, is_anonymous) values (:'P', 'parent-48@exemple.fr', false), (:'Q', 'voisin-48@exemple.fr', false);
select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 48'))->>'id' as f \gset
insert into public.children (family_id, display_name) values (:'f', 'Léa') returning id as lea \gset

create or replace function pg_temp.jours(p uuid) returns text language sql as
  $$ select coalesce(string_agg(day_of_week || '=' || limit_minutes, ' ' order by day_of_week), '') from public.screen_time_limits where child_id = p $$;

select public.time_limits_save(:'lea', 'daily', 60) \g /dev/null
select t.ok((select daily_limit_minutes = 60 and limit_set_aside is null from public.access_policies where child_id = :'lea') and pg_temp.jours(:'lea') = '',
            '48 limite quotidienne : seule en vigueur, rien de côté');
select public.time_limits_save(:'lea', 'weekday', null, '{"6":120,"0":90}') \g /dev/null
select t.ok((select daily_limit_minutes is null and limit_set_aside = '{"daily":60}' from public.access_policies where child_id = :'lea')
            and pg_temp.jours(:'lea') = '0=90 6=120', '48 limites par jour : la quotidienne ne s''applique plus, elle est gardée de côté');
select public.time_limits_save(:'lea', 'weekday', null, '{"6":100}') \g /dev/null
select t.ok((select limit_set_aside = '{"daily":60}' from public.access_policies where child_id = :'lea') and pg_temp.jours(:'lea') = '6=100',
            '48 un jour vidé n''a plus de limite ; la quotidienne reste de côté');
select public.time_limits_save(:'lea', 'daily', 45) \g /dev/null
select t.ok((select daily_limit_minutes = 45 and limit_set_aside = '{"days":{"6":100}}' from public.access_policies where child_id = :'lea')
            and pg_temp.jours(:'lea') = '', '48 retour à la quotidienne : les limites par jour s''arrêtent et restent de côté');
select public.time_limits_save(:'lea', 'daily', null) \g /dev/null
select t.ok((select daily_limit_minutes is null and limit_set_aside = '{"days":{"6":100}}' from public.access_policies where child_id = :'lea'),
            '48 quotidienne vide : aucune limite, rien d''oublié');
-- Une famille d'avant 0108 a les deux : rien ne bouge tant qu'elle n'enregistre pas ; puis une seule reste.
update public.access_policies set daily_limit_minutes = 80, limit_set_aside = null where child_id = :'lea';
insert into public.screen_time_limits (family_id, child_id, day_of_week, limit_minutes) values (:'f', :'lea', 3, 30);
select public.time_limits_save(:'lea', 'weekday', null, '{"3":30}') \g /dev/null
select t.ok((select daily_limit_minutes is null and limit_set_aside = '{"daily":80}' from public.access_policies where child_id = :'lea')
            and pg_temp.jours(:'lea') = '3=30', '48 famille avec les deux limites : une seule après enregistrement');

-- Fichier de réglages : la limite en réserve part avec, et revient.
select public.settings_export(:'lea') as fichier \gset
select t.ok(:'fichier'::jsonb -> 'rules' -> 'limit_set_aside' = '{"daily":80}', '48 le fichier de réglages emporte la limite en réserve');
select public.time_limits_save(:'lea', 'daily', 45) \g /dev/null
select public.settings_restore(:'lea', :'fichier'::jsonb) \g /dev/null
select t.ok((select daily_limit_minutes is null and limit_set_aside = '{"daily":80}' from public.access_policies where child_id = :'lea')
            and pg_temp.jours(:'lea') = '3=30', '48 … et la remet : limites par jour appliquées, quotidienne en réserve');
select public.settings_restore(:'lea', (:'fichier'::jsonb #- '{rules,limit_set_aside}')) \g /dev/null
select t.ok((select limit_set_aside is null from public.access_policies where child_id = :'lea') and pg_temp.jours(:'lea') = '3=30',
            '48 fichier d''avant cette version : aucune réserve ne reste');
select public.time_limits_save(:'lea', 'daily', 80) \g /dev/null
select public.time_limits_save(:'lea', 'weekday', null, '{"3":30}') \g /dev/null

select t.err(format('select public.time_limits_save(%L, %L)', :'lea', 'autre'), 'time_limits_invalid', '48 mode inconnu refusé');
select t.err(format('select public.time_limits_save(%L, %L, null, %L)', :'lea', 'weekday', '{}'), 'time_limits_invalid', '48 par jour sans aucun jour : refusé');
select t.err(format('select public.time_limits_save(%L, %L, null, %L)', :'lea', 'weekday', '{"7":10}'), 'time_limits_invalid', '48 jour inconnu refusé');
select t.err(format('select public.time_limits_save(%L, %L, null, %L)', :'lea', 'weekday', '{"1":2000}'), 'time_limits_invalid', '48 plus de 24 h refusé');
select t.err(format('select public.time_limits_save(%L, %L, -5)', :'lea', 'daily'), 'time_limits_invalid', '48 limite négative refusée');
select t.ok(pg_temp.jours(:'lea') = '3=30', '48 un refus ne change rien');

reset role; select t.act(:'Q', false); set role authenticated;
select t.err(format('select public.time_limits_save(%L, %L, 10)', :'lea', 'daily'), 'parents de la famille', '48 un adulte d''une autre famille ne change rien');
reset role; set role anon;
select t.err(format('select public.time_limits_save(%L, %L, 10)', :'lea', 'daily'), 'permission denied', '48 fermé sans compte');
reset role; select t.act(:'P', false); set role authenticated;

select public.rgpd_delete_family(:'f') \g /dev/null
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id in (:'P', :'Q');
\set TABLES_ECRITES '{auth.users,public.families,public.memberships,public.children,public.audit_log,public.access_policies,public.screen_time_limits}'
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'P', :'Q', :'f', :'lea']::uuid[]) \gset
select t.ok(:'restes' = '', '48 nettoyage complet' || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
