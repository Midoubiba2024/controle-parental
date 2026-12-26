-- =============================================================================
-- Tests LOT 24 — SOS répété (0084) : un nouvel appui pendant un SOS en cours est
-- compté sur le MÊME épisode, et les parents sont alertés de nouveau au plus une
-- fois par 2 minutes et par SOS (notification + SMS / WhatsApp quand configurés).
-- Lancé par run.sh en dernier (réutilise t.act / t.ok / t.err / t.leftovers).
-- pg_net est un BOUCHON (stubs.sql). Données fictives : famille « DURAND 24 »
-- (Léa, Tom), « MARTIN 24 » (Zoé), numéro de la plage réservée à la fiction.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PA  '24000000-0000-0000-0000-000000000011'
\set PB  '24000000-0000-0000-0000-000000000012'
\set AL  '24000000-0000-0000-0000-000000000013'
\set ATM '24000000-0000-0000-0000-000000000014'

insert into auth.users (id, email, is_anonymous) values
  (:'PA', 'parent-24@exemple.fr', false), (:'PB', 'autre-24@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true), (:'ATM', true);

select t.act(:'PA', false); set role authenticated;
select (public.create_family('DURAND 24'))->>'id' as fd \gset
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Léa', 'preteen') returning id as lea \gset
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Tom', 'young_child') returning id as tom \gset
select public.child_attest(:'lea', jsonb_build_object('parental_authority', true, 'child_informed', true, 'version', app.legal_version())) \g /dev/null
select public.child_attest(:'tom', jsonb_build_object('parental_authority', true, 'child_informed', true, 'version', app.legal_version())) \g /dev/null
select (public.pairing_start(:'fd', :'lea'))->>'code' as code_l \gset
select (public.pairing_start(:'fd', :'tom'))->>'code' as code_t \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"Pixel"}'::jsonb) ->> 'device_id' as dl \gset
reset role;
select t.act(:'ATM', true); set role authenticated;
select public.pairing_complete(:'code_t', '{"platform":"android","model":"Tablette"}'::jsonb) ->> 'device_id' as dt \gset
reset role;
select t.ok(:'dl' is not null and :'dt' is not null, 'L24 mise en place : 2 appareils appairés');

-- Relais configuré, numéro du parent vérifié (posé par le banc : la vérification est
-- éprouvée par 09_sos_enrichi_test.sql).
update app.relay_config set function_url = 'https://relais.exemple.fr/sos-relay', enabled = true,
       sms_ready = true, whatsapp_ready = false, episode_cap = 10, daily_cap = 500, sos_reserve = 10, console_url = null;
insert into public.parent_phones (user_id, phone, label, verified_at, sms_enabled)
values (:'PA', '+33639980024', 'Papa', now(), true) returning id as ph \gset

-- --- Règle pure ---------------------------------------------------------------------
select t.ok(app.sos_realert_due(null, now()), 'R0 aucune relance encore : la première alerte toujours');
select t.ok(not app.sos_realert_due(now() - interval '119 seconds', now()), 'R0 moins de 2 min après la dernière : seulement comptée');
select t.ok(app.sos_realert_due(now() - interval '120 seconds', now()), 'R0 2 min après : nouvelle alerte');

-- --- SOS de Léa, puis appuis répétés --------------------------------------------------
select gen_random_uuid() as sos \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos', :'fd', :'lea', :'dl', 'active');
reset role;
select count(*) as alertes0 from public.parent_alerts where source_id = :'sos' and type = 'sos' \gset
select count(*) as sms0 from app.sos_relay_outbox where sos_id = :'sos' and kind = 'sos' \gset
select t.ok(:'alertes0'::int = 1 and :'sms0'::int = 1, 'R1 mise en place : le SOS a son alerte et son SMS');

select t.act(:'AL', true); set role authenticated;
select public.sos_repress(:'sos') as r1 \gset
reset role;
select t.ok((:'r1'::jsonb ->> 'repress_count')::int = 1 and (:'r1'::jsonb ->> 'alerted')::boolean
            and not (:'r1'::jsonb ->> 'after_help')::boolean,
            'R1 premier appui répété : compté (×1) et les parents sont alertés de nouveau');
select t.ok((select count(*) from public.parent_alerts where source_id = :'sos' and type = 'sos') = 2
            and (select (detail ->> 'repress')::int from public.parent_alerts
                  where source_id = :'sos' and type = 'sos' order by created_at desc limit 1) = 1,
            'R1 nouvelle alerte « sos » sur le même épisode, avec le nombre d''appuis');
select t.ok((select count(*) from app.sos_relay_outbox where sos_id = :'sos' and kind = 'repress') = 0,
            'R1 mais aucun SMS de relance dans la foulée du premier (0106)');
select t.ok((select count(*) from public.sos_events where device_id = :'dl') = 1, 'R1 aucun nouvel épisode');

select t.act(:'AL', true); set role authenticated;
select public.sos_repress(:'sos') as r2 \gset
select public.sos_repress(:'sos') as r3 \gset
reset role;
select t.ok((:'r3'::jsonb ->> 'repress_count')::int = 3 and not (:'r2'::jsonb ->> 'alerted')::boolean
            and not (:'r3'::jsonb ->> 'alerted')::boolean,
            'R2 appuis suivants dans les 2 min : comptés (×3), sans nouvelle alerte');
select t.ok((select count(*) from public.parent_alerts where source_id = :'sos' and type = 'sos') = 2
            and (select count(*) from app.sos_relay_outbox where sos_id = :'sos' and kind = 'repress') = 0,
            'R2 ni notification ni SMS de plus dans la fenêtre');
select t.ok((select repress_count = 3 and last_repress_at is not null from public.sos_events where id = :'sos'),
            'R2 le compteur et l''heure du dernier appui sont sur l''épisode (fiche SOS de la console)');

-- 0106 — les messages ont leur propre fenêtre : 2 min après le PREMIER SMS, un appui relance
-- par SMS, même si la notification, elle, vient de repartir.
select t.ok(not app.relay_repress_due(:'sos', (select max(created_at) from app.sos_relay_outbox where sos_id = :'sos') + interval '119 seconds')
            and app.relay_repress_due(:'sos', (select max(created_at) from app.sos_relay_outbox where sos_id = :'sos') + interval '120 seconds')
            and app.relay_repress_due(gen_random_uuid(), now()),
            'R2bis relance par message : pas avant 2 min après le dernier ; due si aucun n''est parti');
update app.sos_relay_outbox set created_at = created_at - interval '121 seconds' where sos_id = :'sos';
select t.act(:'AL', true); set role authenticated;
select public.sos_repress(:'sos') as r3b \gset
select public.sos_repress(:'sos') as r3c \gset
reset role;
select t.ok((:'r3b'::jsonb ->> 'alerted')::boolean and not (:'r3c'::jsonb ->> 'alerted')::boolean
            and (select count(*) from app.sos_relay_outbox where sos_id = :'sos' and kind = 'repress') = 1
            and (select count(*) from public.parent_alerts where source_id = :'sos' and type = 'sos') = 2,
            'R2bis 2 min après le premier SMS : UN SMS de relance, l''appui suivant n''en ajoute pas');

-- Charge utile du SMS de relance : le nombre d'appuis, jamais de position.
select t.ok((select (app.relay_payload(o.id) ->> 'repress')::int = 5 and (app.relay_payload(o.id) ->> 'kind') = 'repress'
                    and not (app.relay_payload(o.id) ? 'latitude')
               from app.sos_relay_outbox o where o.sos_id = :'sos' and o.kind = 'repress' limit 1),
            'R3 le SMS de relance porte le compteur à jour (composé à l''envoi), sans position');

select t.act(:'AL', true); set role authenticated;
select t.err($$update public.sos_events set repress_count = 99 where id = '$$ || :'sos' || $$'$$,
             'relances réservées au serveur', 'R5 l''appareil n''écrit pas le compteur directement');
reset role;

-- 2 minutes plus tard (horloge du serveur simulée), puis « Aide en route » du parent.
update public.sos_events set last_realert_at = now() - interval '121 seconds' where id = :'sos';
set session_replication_role = replica;
update public.sos_events set status = 'acked', acked_by = :'PA', acked_at = now() where id = :'sos';
set session_replication_role = origin;
select t.act(:'AL', true); set role authenticated;
select public.sos_repress(:'sos') as r4 \gset
reset role;
select t.ok((:'r4'::jsonb ->> 'alerted')::boolean and (:'r4'::jsonb ->> 'after_help')::boolean
            and (:'r4'::jsonb ->> 'repress_count')::int = 6,
            'R4 après 2 min, et même après « Aide en route » : les parents sont alertés de nouveau');
select t.ok((select (detail ->> 'after_help')::boolean from public.parent_alerts
              where source_id = :'sos' and type = 'sos' order by created_at desc limit 1),
            'R4 l''alerte dit « relance après Aide en route »');

-- --- Droits ---------------------------------------------------------------------------
select t.act(:'PA', false); set role authenticated;
select t.err($$update public.sos_events set last_realert_at = null where id = '$$ || :'sos' || $$'$$,
             'relances réservées au serveur', 'R5 un parent ne réarme pas la fenêtre');
select t.ok((public.sos_repress(:'sos') ->> 'error') = 'not_found', 'R6 un parent n''appuie pas à la place de l''enfant');
reset role;
select t.act(:'ATM', true); set role authenticated;
select t.ok((public.sos_repress(:'sos') ->> 'error') = 'not_found', 'R6 un autre enfant de la famille ne relance pas le SOS de Léa');
reset role;
select t.act(:'PB', false); set role authenticated;
select t.ok((public.sos_repress(:'sos') ->> 'error') = 'not_found', 'R6 un adulte d''une autre famille non plus');
reset role;
select t.act(:'AL', true); set role authenticated;
select t.err($$insert into public.sos_events (id, family_id, child_id, device_id, status, repress_count) values (gen_random_uuid(), '$$
             || :'fd' || $$', '$$ || :'lea' || $$', '$$ || :'dl' || $$', 'active', 5)$$,
             'relances réservées au serveur', 'R5 un SOS ne naît pas avec un compteur');
reset role;

-- --- Clôture : plus de relance, un nouvel appui crée un NOUVEL épisode (côté appli) ----
set session_replication_role = replica;
update public.sos_events set status = 'resolved', ended_at = now() where id = :'sos';
set session_replication_role = origin;
select t.act(:'AL', true); set role authenticated;
select t.ok((public.sos_repress(:'sos') ->> 'error') = 'resolved', 'R7 SOS clos : « resolved » (l''appli crée un nouvel épisode)');
reset role;
select t.ok((select repress_count from public.sos_events where id = :'sos') = 6, 'R7 rien compté sur un SOS clos');
select t.ok(not exists (select 1 from app.sos_relay_outbox where sos_id = :'sos' and kind = 'repress' and status = 'pending'),
            'R7 aucune relance laissée en attente après la clôture');

-- --- Nettoyage ------------------------------------------------------------------------
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.sos_events,public.parent_alerts,public.parent_alert_reads,app.push_outbox,public.parent_phones,app.sos_relay_outbox,public.consents}'
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id = :'fd';
delete from auth.users where id in (:'PA', :'PB', :'AL', :'ATM');
update app.relay_config set function_url = null, sms_ready = false, whatsapp_ready = false, probe_request_id = null,
       probed_at = null, console_url = null;
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'PA', :'PB', :'AL', :'ATM', :'fd', :'lea', :'tom', :'dl', :'dt', :'sos']::uuid[]) \gset
select t.ok(:'restes' = '',
            'L24 nettoyage : plus aucune ligne des tables écrites par le fichier ne référence ses familles, enfants, appareils et comptes'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
