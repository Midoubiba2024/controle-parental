-- =============================================================================
-- Tests de 0107 — coffre du mot de passe de la boîte d'envoi. Comptes et secrets fictifs.
-- Lancé par run.sh (réutilise t.ok / t.err / t.act3).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
\set P  '47000000-0000-0000-0000-000000000001'
\set P2 '47000000-0000-0000-0000-000000000002'
\set AL '47000000-0000-0000-0000-000000000003'
insert into auth.users (id, email, is_anonymous) values (:'P', 'parent-47@exemple.fr', false), (:'P2', 'coparent-47@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true);
select t.act3(:'P', false, 'aal1') \g /dev/null
set role authenticated;
select (public.create_family('DURAND 47'))->>'id' as f \gset
reset role;
insert into public.memberships (family_id, user_id, role) values (:'f', :'P2', 'parent');
select t.act3(:'P', false, 'aal1', interval '0 seconds') \g /dev/null
set role authenticated;
select t.ok(public.account_secret_status() = '{"stored_at": null}' and public.account_secret_reveal() ->> 'error' = 'not_found', '47 coffre vide au départ');
select t.ok(public.account_secret_set(repeat('x', 201)) ->> 'error' = 'too_long', '47 secret trop long refusé');
select t.ok(public.account_secret_set(' Secret-Fictif-1 ') ->> 'stored_at' is not null, '47 secret rangé');
select t.ok(public.account_secret_reveal() = '{"secret": " Secret-Fictif-1 "}', '47 relu à l''identique par son propriétaire, juste après s''être identifié');
select t.ok(public.account_secret_status()::text !~ 'Fictif', '47 l''état ne contient jamais le secret');
select public.account_secret_set('Autre-Fictif-2') \g /dev/null
select t.ok(public.account_secret_reveal() ->> 'secret' = 'Autre-Fictif-2', '47 secret remplacé');
select t.err('select * from app.account_secrets', 'permission denied', '47 table illisible par un client');
reset role;
select t.ok((select count(*) = 1 and bool_and(coalesce(convert_from(ciphertext, 'LATIN1'), '') !~ 'Fictif') from app.account_secrets where user_id = :'P'), '47 un seul secret par compte, jamais en clair dans la table');

select t.act3(:'P', false, 'aal1', interval '121 seconds') \g /dev/null
set role authenticated;
select t.ok(public.account_secret_reveal() = '{"error": "reauth_required"}', '47 session ouverte depuis plus de 2 minutes : identité redemandée');
reset role;
select t.act3(:'P2', false, 'aal1', interval '0 seconds') \g /dev/null
set role authenticated;
select t.ok(public.account_secret_status() = '{"stored_at": null}' and public.account_secret_reveal() ->> 'error' = 'not_found', '47 un autre parent n''en voit rien');
reset role;
select t.act3(:'AL', true, 'aal1', interval '0 seconds') \g /dev/null
set role authenticated;
select t.err('select public.account_secret_reveal()', '', '47 l''appareil de l''enfant est refusé');
select t.err('select public.account_secret_status()', '', '47 … même pour savoir s''il y a un secret');
reset role;
set role anon;
select t.err('select public.account_secret_reveal()', 'permission denied', '47 sans connexion : refusé');
reset role;

select t.act3(:'P', false, 'aal1', interval '0 seconds') \g /dev/null
set role authenticated;
select t.ok(public.account_secret_set('') = '{"stored_at": null}', '47 retrait accepté');
select t.ok(public.account_secret_reveal() ->> 'error' = 'not_found', '47 secret retiré');
select public.account_secret_set('Encore-Fictif-3') \g /dev/null
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id = :'f';
delete from auth.users where id in (:'P', :'P2', :'AL');
select t.ok(not exists (select 1 from app.account_secrets where user_id = :'P'), '47 effacé avec le compte');
