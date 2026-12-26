-- =============================================================================
-- Tests de 0099 — réponses plus précises aux demandes (public.request_answer).
--   A  minutes choisies par le parent, raison, message à l'enfant
--   B  « aujourd'hui seulement » : application, site ; aucune règle durable
--   C  accord durable : comme avant, règles « Bloquer » d'un site retirées
--   D  bloquer ensuite, ou « Retirer » : l'accord du jour s'arrête
--   E  tout ou rien ; une demande déjà tranchée n'est jamais retranchée
--   F  droits : appareil de l'enfant, autre famille, anonyme
-- Famille DURAND, enfant Léa (fictifs). Lancé par run.sh.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set P '39000000-0000-0000-0000-000000000001'
\set A '39000000-0000-0000-0000-000000000002'
\set X '39000000-0000-0000-0000-000000000003'
\set R1 '39000000-0000-0000-0000-000000000011'
\set R2 '39000000-0000-0000-0000-000000000012'
\set R3 '39000000-0000-0000-0000-000000000013'
\set R4 '39000000-0000-0000-0000-000000000014'
\set R5 '39000000-0000-0000-0000-000000000015'
\set R6 '39000000-0000-0000-0000-000000000016'
\set R7 '39000000-0000-0000-0000-000000000017'
\set R8 '39000000-0000-0000-0000-000000000018'
\set R9 '39000000-0000-0000-0000-000000000019'

insert into auth.users (id, email, is_anonymous) values (:'P', 'parent-39@exemple.fr', false), (:'X', 'autre-39@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'A', true);
select t.act(:'X', false); set role authenticated;
select (public.create_family('DURAND 39 autre'))->>'id' as fx \gset
reset role;
select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 39'))->>'id' as f \gset
insert into public.children (family_id, display_name) values (:'f', 'Léa') returning id as c \gset
select (public.pairing_start(:'f', :'c', 'standard'))->>'code' as code \gset
insert into public.filter_policy (family_id, child_id, ask_to_browse) values (:'f', :'c', true)
  on conflict (child_id) do update set ask_to_browse = true;
reset role;
select t.act(:'A', true); set role authenticated;
select public.pairing_complete(:'code', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as d \gset
insert into public.requests (id, family_id, child_id, device_id, kind, payload) values
  (:'R1', :'f', :'c', :'d', 'extra_time', '{"minutes":15,"scope":"app","package_name":"com.exemple.jeu"}'),
  (:'R2', :'f', :'c', :'d', 'unblock_app', '{"package_name":"com.exemple.video","reason":"blocked"}'),
  (:'R3', :'f', :'c', :'d', 'browse', '{"domain":"www.exemple.fr"}'),
  (:'R4', :'f', :'c', :'d', 'unblock_app', '{"package_name":"com.exemple.dessin","reason":"blocked"}'),
  (:'R5', :'f', :'c', :'d', 'browse', '{"domain":"autre.exemple.org"}'),
  (:'R6', :'f', :'c', :'d', 'extra_time', '{"minutes":15,"scope":"global"}'),
  (:'R7', :'f', :'c', :'d', 'unblock_app', '{"package_name":"com.exemple.nouvelle","reason":"new_app"}'),
  (:'R8', :'f', :'c', :'d', 'extra_time', '{"minutes":15,"scope":"global"}'),
  (:'R9', :'f', :'c', :'d', 'unblock_app', '{"package_name":"com.exemple.radio","reason":"blocked"}');

-- --- F : l'enfant ne tranche rien et ne s'accorde rien ------------------------------
select t.err(format('select public.request_answer(%L, true)', :'R1'), 'not_allowed', 'F l''appareil de l''enfant ne peut pas répondre à sa demande');
select t.err(format('insert into public.time_grants (family_id, child_id, bonus_minutes, allow_package) values (%L, %L, 0, %L)', :'f', :'c', 'com.exemple.jeu'),
             'row-level security', 'F l''appareil ne peut pas s''autoriser une application pour la journée');
reset role;
select t.act(:'X', false); set role authenticated;
select t.ok((public.request_answer(:'R1', true) ->> 'decided') = 'false', 'F un parent d''une autre famille ne voit pas la demande');
reset role;
select t.ok(not has_function_privilege('anon', 'public.request_answer(uuid,boolean,integer,boolean,text,text,date,uuid[])', 'execute')
            and not has_function_privilege('anon', 'public.request_withdraw_today(uuid)', 'execute'), 'F rien n''est ouvert à un visiteur anonyme');

-- --- A : minutes choisies, raison, message --------------------------------------------
select t.act(:'P', false); set role authenticated;
select public.request_answer(:'R1', true, p_minutes => 30, p_note => '  Bravo pour tes devoirs  ', p_message => 'Ta demande est acceptée : 30 minutes.', p_day => current_date) as a1 \gset
select t.ok(:'a1'::jsonb = '{"decided": true, "told": true}', 'A réponse enregistrée et dite à l''enfant');
select t.ok(exists (select 1 from public.time_grants where request_id = :'R1' and bonus_minutes = 30 and scope_package = 'com.exemple.jeu'
                    and source = 'request' and allow_package is null and granted_by = :'P'), 'A 30 minutes accordées sur l''application, au lieu des 15 demandées');
select t.ok(exists (select 1 from public.requests where id = :'R1' and status = 'approved' and parent_note = 'Bravo pour tes devoirs'
                    and answer = '{"minutes": 30}' and decided_by = :'P'), 'A l''historique garde les minutes et la raison');
select t.ok(exists (select 1 from public.commands where device_id = :'d' and type = 'message' and payload = '{"message": "Ta demande est acceptée : 30 minutes.", "level": "normal", "sound": false}'),
            'A le message part sur le téléphone qui a demandé');
select t.ok((public.request_answer(:'R1', false) ->> 'decided') = 'false'
            and (select count(*) from public.time_grants where request_id = :'R1') = 1, 'E une demande tranchée n''est jamais retranchée');
select t.err(format('select public.request_answer(%L, true, p_minutes => 0)', :'R6'), 'invalid_minutes', 'E zéro minute : refusé');
select t.err(format('select public.request_answer(%L, true, p_minutes => 601)', :'R6'), 'invalid_minutes', 'E plus de 10 heures : refusé');
select t.err(format('select public.request_answer(%L, false, p_note => repeat(%L, 201))', :'R6', 'a'), 'answer_too_long', 'E raison trop longue : refusée');
select t.ok((select status from public.requests where id = :'R6') = 'pending'
            and not exists (select 1 from public.time_grants where request_id = :'R6'), 'E après une erreur, la demande attend toujours et rien n''est accordé');
select t.ok((public.request_answer(:'R6', false, p_note => 'Il est tard') ->> 'told') = 'false', 'A refus sans phrase à montrer : aucun message');
select t.ok(exists (select 1 from public.requests where id = :'R6' and status = 'denied' and parent_note = 'Il est tard' and answer is null)
            and not exists (select 1 from public.time_grants where request_id = :'R6'), 'A refus : la raison est gardée, aucun bonus');
select public.request_answer(:'R8', true) as z1 \gset
select t.ok((:'z1'::jsonb ->> 'decided') = 'true'
            and (select bonus_minutes from public.time_grants where request_id = :'R8') = 15, 'A sans choix : les minutes demandées');
select public.request_answer(:'R7', true) as z2 \gset
select t.ok((:'z2'::jsonb ->> 'decided') = 'true' and not exists (select 1 from public.time_grants where request_id = :'R7')
            and not exists (select 1 from public.app_rules where child_id = :'c' and target_value = 'com.exemple.nouvelle'), 'C nouvelle application validée : aucune règle créée, comme avant');

-- --- B : aujourd'hui seulement ----------------------------------------------------------
insert into public.app_rules (family_id, child_id, target_type, target_value, action) values (:'f', :'c', 'package', 'com.exemple.video', 'block');
insert into public.filter_rules (family_id, child_id, domain, action) values (:'f', :'c', 'exemple.fr', 'block') returning id as regle \gset
select public.request_answer(:'R2', true, p_today => true) as z3 \gset
select t.ok((:'z3'::jsonb ->> 'decided') = 'true'
            and exists (select 1 from public.time_grants where request_id = :'R2' and allow_package = 'com.exemple.video' and bonus_minutes = 0)
            and (select action from public.app_rules where child_id = :'c' and target_value = 'com.exemple.video') = 'block'
            and (select answer from public.requests where id = :'R2') = '{"today": true}', 'B application : ouverte pour la journée, la règle « Bloquer » reste');
select public.request_answer(:'R3', true, p_today => true) as z4 \gset
select t.ok((:'z4'::jsonb ->> 'decided') = 'true'
            and exists (select 1 from public.time_grants where request_id = :'R3' and allow_domain = 'exemple.fr')
            and (select action from public.filter_rules where id = :'regle') = 'block', 'B site : ouvert pour la journée (« www. » retiré), la liste noire reste');
reset role;
select t.act(:'A', true); set role authenticated;
select t.ok((select count(*) from public.time_grants where child_id = :'c' and (allow_package is not null or allow_domain is not null)) = 2,
            'B l''appareil lit ses accords du jour');
reset role;
select t.act(:'P', false); set role authenticated;
select t.err(format('insert into public.time_grants (family_id, child_id, bonus_minutes, allow_package) values (%L, %L, 15, %L)', :'f', :'c', 'com.exemple.jeu'),
             'time_grants_allow_check', 'B un accord du jour ne porte jamais de minutes');

-- --- D : l'accord du jour s'arrête --------------------------------------------------------
update public.app_rules set action = 'block' where child_id = :'c' and target_value = 'com.exemple.video';
select t.ok(not exists (select 1 from public.time_grants where request_id = :'R2'), 'D bloquer de nouveau l''application retire l''accord du jour');
insert into public.filter_rules (family_id, child_id, domain, action) values (:'f', :'c', 'sans-rapport.fr', 'block');
select t.ok(exists (select 1 from public.time_grants where request_id = :'R3'), 'D bloquer un autre site n''y touche pas');
insert into public.filter_rules (family_id, child_id, domain, action) values (:'f', :'c', 'm.exemple.fr', 'block');
select t.ok(not exists (select 1 from public.time_grants where request_id = :'R3'), 'D bloquer une adresse du site retire l''accord du jour');
select public.request_answer(:'R9', true, p_today => true) as z5 \gset
select public.request_withdraw_today(:'R9') as z9 \gset
select t.ok((:'z5'::jsonb ->> 'decided') = 'true' and :'z9'::boolean
            and not exists (select 1 from public.time_grants where request_id = :'R9')
            and (select answer from public.requests where id = :'R9') = '{"today": true, "withdrawn": true}', 'D « Retirer » : l''accord du jour s''arrête, l''historique le dit');
select public.request_withdraw_today(:'R1') as z6 \gset
select t.ok(not :'z6'::boolean and exists (select 1 from public.time_grants where request_id = :'R1'), 'D « Retirer » ne touche jamais un bonus de temps');

-- --- C : accord durable -------------------------------------------------------------------
select public.request_answer(:'R4', true) as z7 \gset
select t.ok((:'z7'::jsonb ->> 'decided') = 'true'
            and (select action from public.app_rules where child_id = :'c' and target_value = 'com.exemple.dessin') = 'allow'
            and not exists (select 1 from public.time_grants where request_id = :'R4'), 'C application autorisée pour de bon, comme avant');
insert into public.filter_rules (family_id, child_id, domain, action) values (:'f', :'c', 'exemple.org', 'block') returning id as regle2 \gset
select public.request_answer(:'R5', true, p_unblock => array[:'regle2']::uuid[]) as z8 \gset
select t.ok((:'z8'::jsonb ->> 'decided') = 'true'
            and not exists (select 1 from public.filter_rules where id = :'regle2')
            and (select action || ' ' || note from public.filter_rules where child_id = :'c' and domain = 'autre.exemple.org') = 'allow ask_to_browse',
            'C site autorisé pour de bon ; la règle « Bloquer » confirmée est retirée');

-- --- Nettoyage ------------------------------------------------------------------------------
select public.rgpd_delete_family(:'f') \g /dev/null
reset role;
select t.act(:'X', false); set role authenticated;
select public.rgpd_delete_family(:'fx') \g /dev/null
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id in (:'P', :'A', :'X');
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.requests,public.time_grants,public.commands,public.app_rules,public.filter_rules,public.filter_policy}'
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'P', :'A', :'X', :'f', :'fx', :'c', :'d']::uuid[]) \gset
select t.ok(:'restes' = '', '39 nettoyage complet' || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
