-- AP-3 B. Même nuit après minuit, durée réelle et heure murale.
\set ON_ERROR_STOP 1
begin;
select t.ok((select starts_at='2027-01-02 19:00Z' and ends_at='2027-01-02 23:45Z'
  from app.evening_bounds('2027-01-02 23:10Z','Europe/Paris',64,1200,420,45,null,false)), '61 après minuit, samedi soir');
select t.ok((select ends_at='2027-03-28 01:30Z' from app.evening_bounds(
  '2027-03-27 17:00Z','Europe/Paris',127,1200,420,150,null,false)), '61 heure absente au printemps');
select t.ok((select ends_at='2027-10-31 01:30Z' from app.evening_bounds(
  '2027-10-30 17:00Z','Europe/Paris',127,1200,420,150,null,false)), '61 deuxième 02 h 30 en automne');
select t.ok((select ends_at-starts_at=interval '6 hours' from app.evening_bounds(
  '2027-03-27 17:00Z','Europe/Paris',127,1260,420,null,360,false)), '61 six heures réelles');
select t.errstate($$select app.evening_bounds('2027-01-02 17:00Z','Europe/Paris',127,1200,420,1140,null,false)$$,
  '22023','61 pas de prolongation au soir suivant');

\set P '61000000-0000-0000-0000-000000000001'
\set X '61000000-0000-0000-0000-000000000002'
\set L '61000000-0000-0000-0000-000000000003'
insert into auth.users(id,is_anonymous) values (:'P',false),(:'X',false),(:'L',true);
select t.act(:'P',false); set role authenticated;
select public.create_family('DURAND 61')->>'id' as f \gset
insert into public.children(family_id,display_name) values (:'f','Léa') returning id as lea \gset
insert into public.children(family_id,display_name) values (:'f','Hugo') returning id as hugo \gset
select public.pairing_start(:'f',:'lea','standard')->>'code' as code \gset
insert into public.schedules(family_id,name,kind) values (:'f','Repos','downtime') returning id as s \gset
insert into public.child_schedules(family_id,child_id,schedule_id) values (:'f',:'lea',:'s'),(:'f',:'hugo',:'s');
insert into public.schedule_windows(schedule_id,dow_mask,start_minute,end_minute) values (:'s',127,0,1440) returning id as w \gset
select jsonb_agg(jsonb_build_object('child_id',child_id,'window_id',:'w','lift',true)) as targets
  from public.child_schedules where schedule_id=:'s' \gset
select public.set_evening(:'f',:'targets','Film en famille');
select t.ok(public.export_child_data(:'lea')->'evening_exceptions' @>
  jsonb_build_array(jsonb_build_object('child_id',:'lea','note','Film en famille')),'61 export du soir');
select t.ok((select count(*)=2 and bool_and(note='Film en famille') from public.evening_exceptions),'61 fratrie, note');
reset role;
select t.act(:'X',false); set role authenticated;
select public.create_family('MARTIN 61');
select t.ok(not exists(select from public.evening_exceptions),'61 autre famille invisible');
select t.errstate(format('select public.set_evening(%L,%L)',:'f',:'targets'),'42501','61 parent étranger refusé');
reset role;
select t.act(:'L',true); set role authenticated;
select public.pairing_complete(:'code','{"platform":"android","model":"Téléphone de Léa"}');
select t.ok((select count(*)=1 and bool_and(child_id=:'lea') from public.evening_exceptions),'61 seul son mot');
select t.errstate(format('select public.cancel_evening(%L,array[%L::uuid])',:'f',:'lea'),'42501','61 annulation interdite');
reset role;
select t.act(:'P',false); set role authenticated;
select public.cancel_evening(:'f',array[:'lea'::uuid,:'hugo'::uuid]);
select t.ok(not exists(select from public.evening_exceptions) and
 (select end_minute=1440 from public.schedule_windows where id=:'w'),'61 annulation, planning intact');
rollback;
