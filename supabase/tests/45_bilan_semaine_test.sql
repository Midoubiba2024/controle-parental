-- =============================================================================
-- Tests de 0105 — bilan de la semaine. Famille DURAND, Léa et Hugo (fictifs).
-- Semaine du lundi 31 mai au dimanche 6 juin 2027, lue le mercredi 9. Lancé par run.sh.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
\set P '45000000-0000-0000-0000-000000000001'
\set X '45000000-0000-0000-0000-000000000002'
\set A1 '45000000-0000-0000-0000-000000000003'
\set A2 '45000000-0000-0000-0000-000000000004'
insert into auth.users (id, email, is_anonymous) values (:'P', 'parent-45@exemple.fr', false), (:'X', 'autre-45@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'A1', true), (:'A2', true);
select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 45'))->>'id' as f \gset
insert into public.children (family_id, display_name) values (:'f', 'Léa') returning id as lea \gset
insert into public.children (family_id, display_name) values (:'f', 'Hugo') returning id as hugo \gset
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as c1 \gset
select (public.pairing_start(:'f', :'hugo', 'standard'))->>'code' as c2 \gset
reset role;
select t.act(:'A1', true); set role authenticated;
select public.pairing_complete(:'c1', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as d1 \gset
reset role;
select t.act(:'A2', true); set role authenticated;
select public.pairing_complete(:'c2', '{"platform":"android","model":"Téléphone de Hugo"}'::jsonb) ->> 'device_id' as d2 \gset
reset role;
select t.act(:'P', false);
select t.ok(public.week_summary(:'lea', '2027-06-09') is null, '45 aucun relevé : pas de bilan');
insert into public.usage_daily (family_id, child_id, device_id, day, package_name, app_label, total_foreground_ms)
select :'f', :'lea', :'d1', d::date, p, l, m * 60000 from (values
  ('2027-05-31', 'com.exemple.jeu', 'Jeu', 60), ('2027-05-31', 'com.exemple.video', 'Vidéos', 30),
  ('2027-06-02', 'com.exemple.jeu', 'Jeu', 40),
  ('2027-06-05', 'com.exemple.video', 'Vidéos', 110), ('2027-06-05', 'com.exemple.jeu', 'Jeu', 60),
  ('2027-06-07', 'com.exemple.jeu', 'Jeu', 900), ('2027-05-30', 'com.exemple.jeu', 'Jeu', 200)) v(d, p, l, m);
select t.ok(public.week_summary(:'lea', '2027-06-09') = '{"week_start": "2027-05-31", "days": 3, "avg_ms": 6000000, "previous_avg_ms": null,
  "top_app": {"package": "com.exemple.jeu", "label": "Jeu", "ms": 9600000}, "longest": {"day": "2027-06-05", "ms": 10200000}, "shortest": {"day": "2027-06-02", "ms": 2400000}}',
  '45 moyenne, application la plus utilisée, jours extrêmes ; ni le dimanche d''avant, ni cette semaine');
select t.ok(public.week_summary(:'lea', '2027-06-07') = public.week_summary(:'lea', '2027-06-13') and public.week_summary(:'lea', '2027-06-14') is null, '45 le même bilan du lundi au dimanche');
insert into public.usage_daily (family_id, child_id, device_id, day, package_name, total_foreground_ms)
select :'f', :'lea', :'d1', d, 'com.exemple.jeu2', 3600000 from unnest('{2027-05-24,2027-05-26}'::date[]) d;
select t.ok(public.week_summary(:'lea', '2027-06-09') ->> 'previous_avg_ms' = '6400000', '45 comparaison dès trois jours la semaine d''avant');
select public.week_summary(:'lea', '2027-06-09') as parent \gset
set role authenticated;
select t.ok(public.week_summary(:'lea', '2027-06-09') = :'parent'::jsonb, '45 le parent lit le bilan');
reset role;
select t.act(:'A1', true); set role authenticated;
select t.ok(public.week_summary(:'lea', '2027-06-09') = :'parent'::jsonb, '45 l''enfant lit EXACTEMENT les mêmes chiffres');
reset role;
select t.act(:'A2', true); set role authenticated;
select t.ok(public.week_summary(:'lea', '2027-06-09') is null, '45 un frère ne lit pas le bilan de sa sœur');
reset role;
select t.act(:'X', false); set role authenticated;
select t.ok(public.week_summary(:'lea', '2027-06-09') is null, '45 une autre famille non plus');
reset role;
select t.ok(not has_function_privilege('anon', 'public.week_summary(uuid,date)', 'execute'), '45 rien d''ouvert à un visiteur anonyme');
select t.act(:'P', false); set role authenticated;
select public.rgpd_delete_family(:'f') \g /dev/null
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id in (:'P', :'X', :'A1', :'A2');
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.usage_daily}'
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'P', :'X', :'A1', :'A2', :'f', :'lea', :'hugo', :'d1', :'d2']::uuid[]) \gset
select t.ok(:'restes' = '', '45 nettoyage complet' || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
