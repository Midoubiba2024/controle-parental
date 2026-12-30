-- E2/E5. Deux appareils du même enfant, sessions et droits réels du banc.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
begin;
\set P 'ea000000-0000-0000-0000-000000000001'
\set A 'ea000000-0000-0000-0000-000000000002'
\set B 'ea000000-0000-0000-0000-000000000003'
insert into auth.users(id,email,is_anonymous) values (:'P','parent-ea@exemple.fr',false);
insert into auth.users(id,is_anonymous) values (:'A',true),(:'B',true);
select t.act(:'P',false); set role authenticated;
select public.create_family('DURAND E') ->> 'id' as f \gset
insert into public.children(family_id,display_name) values (:'f','Léa') returning id as c \gset
insert into public.filter_policy(family_id,child_id,enabled) values (:'f',:'c',true);
select public.pairing_start(:'f',:'c','standard') ->> 'code' as code \gset
reset role;
select t.act(:'A',true); set role authenticated;
select public.pairing_complete(:'code','{"platform":"android"}') ->> 'device_id' as a1 \gset
reset role;
select t.act(:'P',false); set role authenticated;
select public.pairing_start(:'f',:'c','standard') ->> 'code' as code \gset
reset role;
select t.act(:'B',true); set role authenticated;
select public.pairing_complete(:'code','{"platform":"android"}') ->> 'device_id' as a2 \gset
select gen_random_uuid() as ev \gset
select public.report_filter_state(:'a2',gen_random_uuid(),1,now(),true,'active',false,'unknown');
select public.report_filter_state(:'a2',:'ev',3,'2099-01-01',false,'unstable_loop',false,'unknown');
select public.report_filter_state(:'a2',:'ev',3,'2099-01-01',false,'unstable_loop',false,'unknown');
select public.report_filter_state(:'a2',gen_random_uuid(),2,now(),true,'active',false,'unknown');
select t.ok((select count(*)=1 and bool_and(reason='unstable_loop' and observed_at is null)
  from public.filter_state_events) and (select not vpn_active and last_revoked_at is null
  from public.filter_status where device_id=:'a2'),'E2 doublon, heure future et retour ancien sans effet');
select public.report_filter_state(:'a2',gen_random_uuid(),4,'2000-01-01',true,'active',false,'automatic');
select t.ok((select count(*)=2 and count(distinct episode_id)=1 and
  bool_and(observed_at is null and duration_seconds between 0 and 5 and recovery='automatic')
  from public.filter_state_events),'E2 retour automatique, horloge reculée ignorée');
select t.errstate(format($q$select public.report_filter_state(%L,gen_random_uuid(),5,now(),false,'site.exemple',false,'unknown')$q$,:'a2'),
  '22023','E2 aucun texte libre');
select t.errstate('delete from public.filter_state_events','42501','E2 aucun effacement direct');
select t.errstate('insert into public.filter_state_events default values','42501','E2 aucun ajout direct');
reset role;
select t.act(:'A',true); set role authenticated;
select t.ok(not exists(select from public.filter_state_events),'E2 autre appareil de Léa isolé');
select t.errstate(format($q$select public.report_filter_state(%L,gen_random_uuid(),5,now(),false,'revoked',false,'unknown')$q$,:'a2'),
  '42501','E2 pas de changement sous un autre appairage');
reset role;
select t.act(:'P',false); set role authenticated;
select t.ok(jsonb_array_length(public.export_child_data(:'c')->'filter_state_events')=2,'E2 export parent');
select t.errstate('update public.filter_state_events set alerted=false','42501','E2 parent en lecture seule');
reset role;
select t.ok(exists(select from app.retention_rules where name='filter_state_events' and keep=interval '30 days'),'E2 conservation');
delete from public.children where id=:'c';
select t.ok(not exists(select from public.filter_state_events where family_id=:'f')
  and not exists(select from app.filter_position where device_id=:'a2'),'E2 effacement en cascade');
rollback;
