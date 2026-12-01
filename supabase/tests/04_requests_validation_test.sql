-- =============================================================================
-- LOT 13a — Demandes de l'enfant depuis l'écran de pause (table requests, 0008).
-- Aucune migration : on PROUVE que les règles existantes tiennent les nouveaux
-- usages. Le téléphone se fie désormais aux demandes de validation ACCEPTÉES
-- (kind = unblock_app, payload.reason = 'new_app') et aux bonus (time_grants) :
-- l'appareil enfant ne doit pouvoir ni s'accorder l'une, ni s'offrir l'autre.
-- Lancé par run.sh après 03 (famille « Famille Une », enfant Bob, appareil A8).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\set P1  '11111111-1111-1111-1111-111111111111'
\set A8  'aaaaaaaa-0000-0000-0000-000000000008'
\set R1  'bbbbbbbb-0000-0000-0000-000000000001'
\set R2  'bbbbbbbb-0000-0000-0000-000000000002'

select id as f1 from public.families where name = 'Famille Une' \gset
select id as c2 from public.children where display_name = 'Bob' \gset
select id as d8 from public.devices where auth_user_id = :'A8' \gset

-- --- L'appareil enfant envoie une demande de validation (identifiant choisi) ----
select t.act(:'A8', true); set role authenticated;
insert into public.requests (id, family_id, child_id, device_id, kind, payload)
values (:'R1', :'f1', :'c2', :'d8', 'unblock_app', '{"package_name":"com.exemple.nouvelle","reason":"new_app"}');
select t.ok((select status = 'pending' from public.requests where id = :'R1'),
            'DEMANDE l''appareil crée sa demande de validation (en attente) et relit son statut');

-- --- … mais ne peut ni la créer déjà acceptée, ni se l'accorder ------------------
select t.err(format('insert into public.requests (family_id, child_id, device_id, kind, payload, status) values (%L, %L, %L, %L, %L, %L)',
                    :'f1', :'c2', :'d8', 'unblock_app', '{"package_name":"com.exemple.triche","reason":"new_app"}', 'approved'),
             'row-level security', 'DEMANDE l''appareil ne peut pas créer une demande déjà acceptée');
-- Refus par la RLS (0008) ou, depuis 0032, par le garde-fou des demandes (K16).
select t.err(format('update public.requests set status = %L where id = %L', 'approved', :'R1'),
             'row-level security|interdit au compte enfant', 'DEMANDE l''appareil ne peut pas accepter sa propre demande');
select t.err(format('insert into public.time_grants (family_id, child_id, bonus_minutes) values (%L, %L, 15)', :'f1', :'c2'),
             'row-level security', 'BONUS l''appareil ne peut pas s''offrir un bonus');
reset role;

-- --- Le parent accepte : l'appareil lit la validation -----------------------------
select t.act(:'P1', false); set role authenticated;
update public.requests set status = 'approved', decided_by = :'P1', decided_at = now() where id = :'R1';
-- Validation directe par le parent (sans demande de l'enfant), depuis la console.
insert into public.requests (id, family_id, child_id, kind, payload, status, decided_by, decided_at)
values (:'R2', :'f1', :'c2', 'unblock_app', '{"package_name":"com.exemple.autre","reason":"new_app"}', 'approved', :'P1', now());
insert into public.time_grants (family_id, child_id, bonus_minutes, scope_package, grant_date)
values (:'f1', :'c2', 15, 'com.exemple.jeu', current_date);
reset role;

select t.act(:'A8', true); set role authenticated;
select t.ok((select count(*) from public.requests
             where child_id = :'c2' and kind = 'unblock_app' and status = 'approved' and payload->>'reason' = 'new_app') = 2,
            'DEMANDE l''appareil lit les validations accordées par le parent (demande acceptée + validation directe)');
select t.ok((select count(*) from public.time_grants
             where child_id = :'c2' and created_at >= now() - interval '1 minute' and scope_package = 'com.exemple.jeu') = 1,
            'BONUS l''appareil lit le bonus du jour par sa date de création');
-- Une demande déjà tranchée ne peut plus être rouverte par l'appareil.
select t.err(format('update public.requests set payload = %L where id = %L', '{"package_name":"com.exemple.triche","reason":"new_app"}', :'R2'),
             'row-level security|seule l''annulation', 'DEMANDE l''appareil ne peut pas réécrire une validation accordée');
reset role;
