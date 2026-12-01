-- =============================================================================
-- LOT 13a — K16 : une demande EN ATTENTE ne peut pas être réécrite par l'appareil
-- (migration 0032, trigger app.requests_guard_child_update).
-- Sans 0032, les assertions « ne peut pas changer … » et « ne peut pas rouvrir »
-- ÉCHOUENT (la policy requests_update_child de 0008 les laissait passer).
-- Lancé par run.sh après 04 (famille « Famille Une », enfant Bob, appareil A8).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\set P1  '11111111-1111-1111-1111-111111111111'
\set A8  'aaaaaaaa-0000-0000-0000-000000000008'
\set R3  'bbbbbbbb-0000-0000-0000-000000000003'
\set R4  'bbbbbbbb-0000-0000-0000-000000000004'
\set R5  'bbbbbbbb-0000-0000-0000-000000000005'
\set R6  'bbbbbbbb-0000-0000-0000-000000000006'
\set R7  'bbbbbbbb-0000-0000-0000-000000000007'
\set P6  '66666666-6666-6666-6666-666666666666'
\set P7  '77777777-7777-7777-7777-777777777777'
\set A31 'aaaaaaaa-0000-0000-0000-000000000031'

select id as f1 from public.families where name = 'Famille Une' \gset
select id as c2 from public.children where display_name = 'Bob' \gset
select id as d8 from public.devices where auth_user_id = :'A8' \gset

-- --- L'appareil envoie deux demandes « +15 min sur une appli » -------------------
select t.act(:'A8', true); set role authenticated;
insert into public.requests (id, family_id, child_id, device_id, kind, payload, child_note)
values (:'R3', :'f1', :'c2', :'d8', 'extra_time', '{"minutes":15,"scope":"app","package_name":"com.exemple.jeu"}', 'Je finis ma partie'),
       (:'R4', :'f1', :'c2', :'d8', 'extra_time', '{"minutes":15,"scope":"global"}', null);

-- Renvoi identique (upsert du téléphone après une coupure réseau) : toujours permis.
insert into public.requests (id, family_id, child_id, device_id, kind, payload, child_note)
values (:'R3', :'f1', :'c2', :'d8', 'extra_time', '{"minutes":15,"scope":"app","package_name":"com.exemple.jeu"}', 'Je finis ma partie')
on conflict (id) do update set family_id = excluded.family_id, child_id = excluded.child_id,
  device_id = excluded.device_id, kind = excluded.kind, payload = excluded.payload, child_note = excluded.child_note;
select t.ok((select status = 'pending' and payload->>'minutes' = '15' from public.requests where id = :'R3'),
            'GARDE l''appareil peut renvoyer sa demande à l''identique (upsert, reste en attente)');

-- --- … mais ne peut plus la réécrire pendant qu'elle attend le parent -------------
select t.err(format('update public.requests set kind = %L, payload = %L where id = %L',
                    'unblock_app', '{"package_name":"com.exemple.jeu","reason":"new_app"}', :'R3'),
             'seule l''annulation', 'GARDE l''appareil ne peut pas changer le type d''une demande en attente');
select t.err(format('update public.requests set payload = %L where id = %L',
                    '{"minutes":240,"scope":"app","package_name":"com.exemple.jeu"}', :'R3'),
             'seule l''annulation', 'GARDE l''appareil ne peut pas changer les minutes d''une demande en attente');
select t.err(format('update public.requests set payload = %L where id = %L',
                    '{"minutes":15,"scope":"app","package_name":"com.exemple.autre"}', :'R3'),
             'seule l''annulation', 'GARDE l''appareil ne peut pas changer l''application visée');
select t.err(format('update public.requests set child_note = %L where id = %L', 'Autre chose', :'R3'),
             'seule l''annulation', 'GARDE l''appareil ne peut pas changer sa note une fois envoyée');
select t.err(format('update public.requests set status = %L where id = %L', 'approved', :'R3'),
             'interdit au compte enfant|row-level security', 'GARDE l''appareil ne peut pas accepter sa demande');

-- --- Il peut l'annuler, mais pas la rouvrir ---------------------------------------
update public.requests set status = 'cancelled' where id = :'R4';
select t.ok((select status = 'cancelled' from public.requests where id = :'R4'),
            'GARDE l''appareil peut annuler sa demande en attente');
select t.err(format('update public.requests set status = %L where id = %L', 'pending', :'R4'),
             'déjà tranchée ou annulée', 'GARDE l''appareil ne peut pas rouvrir une demande annulée');
reset role;

-- --- Le parent décide toujours (mise à jour GARDÉE, comme la console) -------------
select t.act(:'P1', false); set role authenticated;
with d as (
  update public.requests set status = 'approved', decided_by = :'P1', decided_at = now(), parent_note = 'D''accord'
   where id = :'R3' and status = 'pending' and kind = 'extra_time'
     and payload->>'minutes' = '15' and payload->>'scope' = 'app' and payload->>'package_name' = 'com.exemple.jeu'
     and payload->>'reason' is null and payload->>'domain' is null
  returning id)
select t.ok((select count(*) from d) = 1, 'GARDE le parent accepte la demande telle qu''affichée (1 ligne)');
insert into public.time_grants (family_id, child_id, bonus_minutes, scope_package, source, request_id)
values (:'f1', :'c2', 15, 'com.exemple.jeu', 'request', :'R3');
-- Demande annulée entre-temps : la mise à jour gardée ne porte sur rien.
with d as (
  update public.requests set status = 'approved', decided_by = :'P1', decided_at = now()
   where id = :'R4' and status = 'pending' and kind = 'extra_time'
  returning id)
select t.ok((select count(*) from d) = 0, 'GARDE la console ne décide pas une demande qui n''est plus en attente (0 ligne)');
reset role;

-- --- Une demande tranchée reste figée pour l'appareil -----------------------------
select t.act(:'A8', true); set role authenticated;
select t.err(format('update public.requests set status = %L, decided_by = null, decided_at = null where id = %L', 'cancelled', :'R3'),
             'seule l''annulation', 'GARDE l''appareil ne peut pas annuler une demande acceptée (même en effaçant le décideur)');
select t.err(format('update public.requests set status = %L where id = %L', 'cancelled', :'R3'),
             'déjà tranchée ou annulée|row-level security', 'GARDE l''appareil ne peut pas annuler une demande acceptée');
reset role;
select t.ok((select status = 'approved' and decided_by = :'P1'::uuid and payload->>'minutes' = '15'
             from public.requests where id = :'R3'),
            'GARDE la demande acceptée est intacte');

-- --- Tâches serveur et effacements : jamais bloqués -------------------------------
-- Suppression d'un appareil par le parent (device_id → NULL par la FK).
select t.act(:'P1', false); set role authenticated;
select (public.pairing_start(:'f1', :'c2'))->>'code' as code31 \gset
reset role;
insert into auth.users (id, is_anonymous) values (:'A31', true);
select t.act(:'A31', true); set role authenticated;
select public.pairing_complete(:'code31', '{"platform":"android","model":"Garde"}'::jsonb) ->> 'device_id' as d31 \gset
insert into public.requests (id, family_id, child_id, device_id, kind, payload, created_by)
values (:'R5', :'f1', :'c2', :'d31', 'extra_time', '{"minutes":15,"scope":"global"}', :'A31');
reset role;
select t.act(:'P1', false); set role authenticated;
delete from public.devices where id = :'d31';
reset role;
select t.ok((select device_id is null and status = 'pending' from public.requests where id = :'R5'),
            'GARDE suppression d''un appareil par le parent : la demande reste, device_id → NULL');
-- Compte de l'appareil supprimé SANS JWT (purge / tableau de bord) : created_by → NULL.
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id = :'A31';
select t.ok((select created_by is null and status = 'pending' from public.requests where id = :'R5'),
            'GARDE suppression du compte auteur sans JWT : la demande reste, created_by → NULL');

-- Compte d'un co-parent qui a TRANCHÉ une demande supprimé alors que la session
-- porte encore ses claims (comme 03, revue L12 #12) : son appartenance part en
-- cascade, is_parent_of est faux, mais decided_by → NULL doit passer.
insert into auth.users (id, email, is_anonymous) values (:'P7', 'parent7@example.test', false);
insert into public.memberships (family_id, user_id, role) values (:'f1', :'P7', 'parent');
select t.act(:'A8', true); set role authenticated;
insert into public.requests (id, family_id, child_id, device_id, kind, payload)
values (:'R7', :'f1', :'c2', :'d8', 'extra_time', '{"minutes":15,"scope":"global"}');
reset role;
select t.act(:'P7', false); set role authenticated;
update public.requests set status = 'denied', decided_by = :'P7', decided_at = now() where id = :'R7';
reset role;
delete from auth.users where id = :'P7';
select t.ok((select decided_by is null and status = 'denied' and decided_at is not null from public.requests where id = :'R7'),
            'GARDE suppression du compte d''un co-parent qui a tranché : la demande reste, decided_by → NULL');

-- Effacement RGPD d'une famille entière avec une demande en attente.
insert into auth.users (id, email, is_anonymous) values (:'P6', 'parent6@example.test', false);
select t.act(:'P6', false); set role authenticated;
select (public.create_family('Famille Garde'))->>'id' as f6 \gset
insert into public.children (family_id, display_name) values (:'f6', 'Zoé') returning id as c6 \gset
select (public.pairing_start(:'f6', :'c6'))->>'code' as code32 \gset
reset role;
insert into auth.users (id, is_anonymous) values ('aaaaaaaa-0000-0000-0000-000000000032', true);
select t.act('aaaaaaaa-0000-0000-0000-000000000032', true); set role authenticated;
select public.pairing_complete(:'code32', '{"platform":"android","model":"Garde 2"}'::jsonb) ->> 'device_id' as d32 \gset
insert into public.requests (id, family_id, child_id, device_id, kind, payload)
values (:'R6', :'f6', :'c6', :'d32', 'unblock_app', '{"package_name":"com.exemple.jeu","reason":"new_app"}');
reset role;
select t.act(:'P6', false); set role authenticated;
select public.rgpd_delete_family(:'f6') \g /dev/null
reset role;
select t.ok(not exists (select 1 from public.families where id = :'f6')
            and not exists (select 1 from public.requests where id = :'R6'),
            'GARDE effacement RGPD d''une famille avec une demande en attente : réussi');

\echo == tests de la garde des demandes terminés
