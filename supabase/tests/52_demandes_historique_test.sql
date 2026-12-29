-- =============================================================================
-- Tests de 0112 — Lot A7 : vider l'historique des demandes tout en gardant les
-- validations d'applications. Lancé par run.sh.
-- Données fictives : « DURAND 52 » (Léa).
--   A purge automatique à 180 j : efface une demande refusée ancienne, garde
--     une validation d'application de plus de 180 j
--   B demande en attente : toujours protégée
--   C « Tout effacer » : retire la validation de l'historique (history_hidden_at),
--     efface les textes libres (child_note, parent_note, answer), réduit payload
--     au strict nécessaire, garde l'autorisation lisible, annonce hidden_approvals
--   D idempotence : relancer « Tout effacer » ne recompte plus la validation masquée
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PA '52000000-0000-0000-0000-000000000001'
\set AL '52000000-0000-0000-0000-000000000002'

insert into auth.users (id, email, is_anonymous) values (:'PA', 'parent-52@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true);

select t.act(:'PA', false); set role authenticated;
select (public.create_family('DURAND 52'))->>'id' as fd \gset
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Léa', 'young_child') returning id as lea \gset
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code_l \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as dl \gset
reset role;
select t.ok(:'dl' is not null, '52 mise en place : famille et appareil appairé');

-- Jeu de données : une validation d'appli ancienne (200 j), une demande refusée ancienne (200 j), une demande en attente.
insert into public.requests (family_id, child_id, device_id, kind, status, payload, child_note, parent_note, answer, decided_at, created_at)
values (:'fd', :'lea', :'dl', 'unblock_app', 'approved',
        '{"package_name":"com.exemple.jeu","reason":"new_app","extra":"secret"}'::jsonb,
        'S''il te plaît maman', 'Oui d''accord', '{"today":false}'::jsonb,
        now() - interval '200 days', now() - interval '200 days')
returning id as req_ok \gset

insert into public.requests (family_id, child_id, device_id, kind, status, payload, child_note, parent_note, decided_at, created_at)
values (:'fd', :'lea', :'dl', 'extra_time', 'denied', '{"minutes":30}'::jsonb, 'Stp', 'Demain',
        now() - interval '200 days', now() - interval '200 days')
returning id as req_d \gset

insert into public.requests (family_id, child_id, device_id, kind, status, payload, child_note)
values (:'fd', :'lea', :'dl', 'extra_time', 'pending', '{"minutes":15}'::jsonb, 'Encore 15 min')
returning id as req_p \gset

-- A — Purge automatique à 180 jours
select app.run_data_retention() \g /dev/null
select t.ok(not exists (select 1 from public.requests where id = :'req_d'),
            '52 A purge 180 j : la demande refusée ancienne est supprimée');
select t.ok(exists (select 1 from public.requests where id = :'req_ok'),
            '52 A purge 180 j : la validation d''application de 200 j est conservée');

-- B — Demande en attente toujours protégée
select t.act(:'PA', false); set role authenticated;
select public.history_erase(p_kind => 'requests', p_family_id => :'fd', p_ids => array[:'req_p']::uuid[], p_dry_run => true) as res_p \gset
reset role;
select t.ok((:'res_p'::jsonb ->> 'error') = 'protected',
            '52 B demande en attente protégée lors d''une sélection');

-- C — « Tout effacer » masque la validation, supprime les textes, réduit payload et garde l'autorisation
select t.act(:'PA', false); set role authenticated;
select public.history_erase(p_kind => 'requests', p_family_id => :'fd', p_all => true, p_dry_run => false) as res_all \gset
reset role;
select t.ok((:'res_all'::jsonb ->> 'deleted') = '1'
        and (:'res_all'::jsonb ->> 'hidden_approvals') = '1'
        and (:'res_all'::jsonb ->> 'kept') = '1',
            '52 C tout effacer : 1 validation retirée de l''historique, 1 demande en attente conservée — ' || :'res_all');

select t.ok(not exists (select 1 from public.requests where family_id = :'fd' and status <> 'pending' and history_hidden_at is null),
            '52 C l''historique visible des demandes est vide');

select t.ok(exists (select 1 from public.requests
                     where id = :'req_ok'
                       and history_hidden_at is not null
                       and child_note is null
                       and parent_note is null
                       and answer is null
                       and payload = '{"package_name":"com.exemple.jeu","reason":"new_app"}'::jsonb),
            '52 C validation conservée, textes libres effacés, payload réduit au strict nécessaire');

-- D — Relancer « Tout effacer » : rien de plus à effacer
select t.act(:'PA', false); set role authenticated;
select public.history_erase(p_kind => 'requests', p_family_id => :'fd', p_all => true, p_dry_run => true) as res_again \gset
reset role;
select t.ok((:'res_again'::jsonb ->> 'count') = '0',
            '52 D idempotence : la validation déjà masquée n''est plus recomptée');

-- --- Nettoyage ------------------------------------------------------------------------
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.parent_alerts,public.parent_alert_reads,public.requests,app.erased_keys,app.erase_floors}'
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id = :'fd';
delete from auth.users where id in (:'PA', :'AL');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'PA', :'AL', :'fd', :'lea', :'dl']::uuid[]) \gset
select t.ok(:'restes' = '', '52 nettoyage complet' || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
