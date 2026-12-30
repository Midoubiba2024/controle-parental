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
select public.report_filter_state(:'a2',:'ev',99,now(),false,'revoked',false,'unknown');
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
-- Le temps est avancé uniquement dans la base jetable, jamais sur le téléphone.
select t.ok(not exists(select from public.parent_alerts where device_id=:'a2' and type='protection_off'),
  'E5 interruption de quelques secondes sans alerte');
select t.act(:'B',true); set role authenticated;
select public.report_filter_state(:'a2',gen_random_uuid(),5,now(),false,'revoked',false,'unknown');
reset role;
update public.filter_state_events set received_at=clock_timestamp()-interval '85 seconds'
  where device_id=:'a2' and duration_seconds is null;
select app.alerts_scan_filter();
select t.ok(not exists(select from public.parent_alerts where device_id=:'a2' and type='protection_off'),
  'E5 même une révocation attend 90 secondes');
update public.filter_state_events set received_at=clock_timestamp()-interval '95 seconds'
  where device_id=:'a2' and duration_seconds is null;
select app.alerts_scan_filter();
select app.alerts_scan_filter();
select t.ok((select count(*)=1 and bool_and(detail->>'reason'='revoked' and (detail->>'duration_seconds')::int >= 90)
  from public.parent_alerts where device_id=:'a2' and type='protection_off'),'E5 sans nouveau battement une seule alerte motivée');
select id as alerte, push_round as tour, last_occurred_at as dernier from public.parent_alerts
  where device_id=:'a2' and type='protection_off' \gset
select t.act(:'B',true); set role authenticated;
select public.report_filter_state(:'a2',gen_random_uuid(),6,now(),true,'active',false,'manual');
reset role;
select t.ok((select detail->>'restored'='true' and detail->>'recovery'='manual' and push_round=:tour
  and last_occurred_at=:'dernier' and repeat_count=1 and severity='info'
  from public.parent_alerts where id=:'alerte'),'E5 même alerte rétablie sans nouveau son ni nouvelle occurrence');
select t.ok((select last_revoked_at is not null from public.filter_status where device_id=:'a2'),
  'E3 le retrait VPN constaté est daté');
select t.act(:'B',true); set role authenticated;
select public.report_filter_state(:'a2',gen_random_uuid(),7,now(),true,'parent_pause',false,'unknown');
reset role;
update public.filter_state_events set received_at=clock_timestamp()-interval '100 seconds'
  where device_id=:'a2' and duration_seconds is null;
select app.alerts_scan_filter();
select t.ok((select count(*)=1 from public.parent_alerts where device_id=:'a2' and type='protection_off')
  and exists(select from public.filter_state_events where device_id=:'a2' and reason='parent_pause'),
  'E5 une pause parentale reste dans l’historique sans alerte');
select t.act(:'B',true); set role authenticated;
select public.report_filter_state(:'a2',gen_random_uuid(),8,now(),true,'active',false,'automatic');
select public.report_filter_state(:'a2',gen_random_uuid(),9,now(),false,'upstream_unreachable',false,'unknown');
reset role;
update public.filter_state_events set received_at=clock_timestamp()-interval '92 seconds'
  where device_id=:'a2' and duration_seconds is null;
select t.act(:'B',true); set role authenticated;
select public.report_filter_state(:'a2',gen_random_uuid(),10,now(),true,'active',false,'automatic');
reset role;
select t.ok((select count(*)=1 and bool_and(detail->>'restored'='true' and severity='info')
  from public.parent_alerts where device_id=:'a2' and detail->>'reason'='upstream_unreachable'),
  'E5 retour après le seuil entre deux passages de la tâche');
-- Le client 530 ne connaît que filter_status.
select t.act(:'A',true); set role authenticated;
insert into public.filter_status(family_id,child_id,device_id,vpn_active) values(:'f',:'c',:'a1',true);
-- Une seule transaction et la même session pour les deux versions de l’application.
-- Une valeur témoin détecte aussi une remise à zéro au lieu d'une restauration.
select set_config('app.reporting_filter','temoin',true);
select gen_random_uuid() as ev530 \gset
select public.report_filter_state(:'a1',:'ev530',1,now(),true,'active',false,'unknown');
update public.filter_status set vpn_active=false where device_id=:'a1';
select t.ok(current_setting('app.reporting_filter')='temoin' and (select count(*)=1
  from public.filter_state_events where device_id=:'a1' and state='interrupted' and seq is null),
  'E5 écriture 530 après le succès de la RPC');
update public.filter_status set vpn_active=true where device_id=:'a1';
select public.report_filter_state(:'a1',:'ev530',1,now(),true,'active',false,'unknown');
update public.filter_status set vpn_active=false where device_id=:'a1';
select t.ok(current_setting('app.reporting_filter')='temoin' and (select count(*)=2
  from public.filter_state_events where device_id=:'a1' and state='interrupted' and seq is null),
  'E5 écriture 530 après un doublon de la RPC');
update public.filter_status set vpn_active=true where device_id=:'a1';
select t.errstate(format($q$select public.report_filter_state(%L,gen_random_uuid(),2,now(),false,'active',false,'unknown')$q$,:'a1'),
  '22023','E5 la RPC refuse un état contradictoire');
update public.filter_status set vpn_active=false where device_id=:'a1';
select t.ok(current_setting('app.reporting_filter')='temoin' and (select count(*)=3
  from public.filter_state_events where device_id=:'a1' and state='interrupted' and seq is null),
  'E5 écriture 530 après un refus de la RPC');
reset role;
update public.filter_state_events set received_at=clock_timestamp()-interval '100 seconds'
  where device_id=:'a1' and duration_seconds is null;
select app.alerts_scan_filter();
select t.ok((select count(*)=1 and bool_and(detail->>'reason'='unspecified') from public.parent_alerts
  where device_id=:'a1' and type='protection_off'),'E5 client 530, motif non précisé');
-- La file arrive en bloc. L'historique et l'alerte utilisent deux horloges distinctes.
update public.devices set enrolled_at=now()-interval '6 hours' where id=:'a2';
select t.act(:'B',true); set role authenticated;
select public.report_filter_state(:'a2',gen_random_uuid(),11,now()-interval '4 hours',false,'revoked',false,'unknown');
select public.report_filter_state(:'a2',gen_random_uuid(),12,now()-interval '1 hour',true,'active',false,'automatic');
select public.report_filter_state(:'a2',gen_random_uuid(),13,now()-interval '1 hour',false,'revoked',false,'unknown');
select public.report_filter_state(:'a2',gen_random_uuid(),14,now()+interval '2 hours',true,'active',false,'manual');
select public.report_filter_state(:'a2',gen_random_uuid(),15,now()-interval '1 hour',false,'revoked',false,'unknown');
select public.report_filter_state(:'a2',gen_random_uuid(),16,now()-interval '2 hours',true,'active',false,'manual');
reset role;
select app.alerts_scan_filter();
select t.ok((select duration_seconds=10800 and observed_at=now()-interval '4 hours'
  and observed_end_at=now()-interval '1 hour' and not alerted from public.filter_state_events
  where device_id=:'a2' and seq=11) and not exists(select from public.parent_alerts a
    join public.filter_state_events e on e.device_id=a.device_id and e.event_id=a.source_id
    where e.device_id=:'a2' and e.seq>=11),'E5 trois heures hors connexion, historique seul');
select t.ok((select count(*)=2 and bool_and(observed_end_at is null and received_end_at<=clock_timestamp()
  and duration_seconds=floor(extract(epoch from received_end_at-received_at)))
  from public.filter_state_events where device_id=:'a2' and seq in (13,15)),
  'E5 fin future ou horloge reculée, repli sur les deux réceptions');
-- La supervision ne peut plus émettre de rapport du filtre. Seul le signal
-- de retrait des notifications déclenche l’alerte existante de 0041.
select t.act(:'B',true); set role authenticated;
insert into public.device_status(family_id,child_id,device_id,perm_notifications,captured_at)
  values(:'f',:'c',:'a2',true,now()-interval '1 minute');
insert into public.device_status(family_id,child_id,device_id,perm_notifications,captured_at)
  values(:'f',:'c',:'a2',false,now());
reset role;
select t.act(:'P',false); set role authenticated;
select t.ok((select count(*)=1 from public.parent_alerts where device_id=:'a2' and type='protection_off'
  and detail->'protections'='["perm_notifications"]'::jsonb) and
  (select vpn_active from public.filter_status where device_id=:'a2') and
  (select max(seq)=16 from public.filter_state_events where device_id=:'a2'),
  'E5 alerte de notifications coupées malgré la fin des rapports du filtre');
reset role;
update public.filter_state_events set received_at=now()-interval '31 days' where device_id=:'a1';
update public.parent_alerts set created_at=now()-interval '31 days', occurred_at=now()-interval '31 days' where device_id=:'a1';
select app.run_data_retention();
select t.ok(not exists(select from public.filter_state_events where device_id=:'a1')
  and exists(select from public.parent_alerts where device_id=:'a1' and source_table='filter_state_events')
  and exists(select from public.parent_alerts where device_id=:'a2'),
  'E5 purge à 30 jours de l’historique seul');
update public.parent_alerts set created_at=now()-interval '91 days' where device_id=:'a1';
select app.run_data_retention();
select t.ok(not exists(select from public.parent_alerts where device_id=:'a1'),
  'E5 purge de l’alerte du filtre après 90 jours');
select t.act(:'P',false);
delete from public.children where id=:'c';
select t.ok(not exists(select from public.filter_state_events where family_id=:'f')
  and not exists(select from app.filter_position where device_id=:'a2'),'E2 effacement en cascade');
rollback;
