-- =============================================================================
-- Tests de 0114 — Lot B2 (numéros entiers chiffrés, effacement immédiat à l'arrêt,
-- jamais d'urgence/aide) + Lot 39 (noms donnés par le parent aux correspondants).
-- Données fictives : « DURAND 54 » (Léa).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PA '54000000-0000-0000-0000-000000000001'
\set AL '54000000-0000-0000-0000-000000000002'

insert into auth.users (id, email, is_anonymous) values (:'PA', 'parent-54@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true);

select t.act(:'PA', false); set role authenticated;
select (public.create_family('DURAND 54'))->>'id' as fd \gset
insert into public.children (family_id, display_name, age_profile, birth_date)
values (:'fd', 'Léa', 'preteen', current_date - interval '12 years') returning id as lea \gset
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code_l \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as dl \gset
reset role;

-- Attestation parent + accord de l'enfant sur la version B2.
select t.act(:'PA', false); set role authenticated;
select public.child_attest(:'lea', jsonb_build_object('parental_authority', true, 'child_informed', true, 'version', app.legal_calls_version())) \g /dev/null
reset role;
insert into public.call_sharing (device_id, family_id, child_id, active, since, basis, text_version, decision, decided_at)
values (:'dl', :'fd', :'lea', true, now() - interval '1 hour', 'child_assent', app.legal_calls_version(), 'accepted', now() - interval '1 hour');

-- Envoi de 3 appels : un normal (+33 6 39 98 00 01), un masqué (-2), un urgence (112) et un aide (3018).
select t.act(:'AL', true); set role authenticated;
select public.calls_report(:'dl', jsonb_build_array(
  jsonb_build_object('number', '06 39 98 00 01', 'direction', 'outgoing', 'duration_ms', 95000, 'occurred_at', to_char(now() - interval '10 minutes', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  jsonb_build_object('number', '-2', 'direction', 'incoming', 'duration_ms', 30000, 'occurred_at', to_char(now() - interval '8 minutes', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  jsonb_build_object('number', '112', 'direction', 'outgoing', 'duration_ms', 45000, 'occurred_at', to_char(now() - interval '6 minutes', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  jsonb_build_object('number', '3018', 'direction', 'outgoing', 'duration_ms', 60000, 'occurred_at', to_char(now() - interval '5 minutes', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
)) as rep \gset
reset role;
select t.ok((:'rep'::jsonb ->> 'status') = 'ok', '54 A calls_report accepte le lot');
select t.ok((select count(*) from public.comm_events where child_id = :'lea') = 2,
  '54 A seuls les 2 appels non protégés sont enregistrés (112 et 3018 ignorés)');
select t.ok((select count(*) from app.call_full_numbers where child_id = :'lea') = 1,
  '54 A un seul numéro complet chiffré stocké (le numéro masqué n''y est pas)');

-- B — Lecture par le parent : numéro complet déchiffré ; aucun accès direct à app.call_full_numbers
select t.act(:'PA', false); set role authenticated;
select t.err($$select * from app.call_full_numbers$$, 'permission denied',
  '54 B aucun accès client direct à app.call_full_numbers');
select public.calls_list_with_numbers(:'lea') as liste \gset
reset role;
select t.ok((:'liste'::jsonb -> 1 ->> 'full_number') = '+33639980001'
         or (:'liste'::jsonb -> 0 ->> 'full_number') = '+33639980001',
  '54 B le parent lit le numéro complet déchiffré via calls_list_with_numbers');

-- C — Lot 39 : le parent nomme le correspondant ; refus sur un numéro d'urgence (112)
select counterparty_hash as h_ami from public.comm_events where child_id = :'lea' and counterparty_hash is not null limit 1 \gset
select app.call_counterparty_code(:'fd', '112') as h_112 \gset
select t.act(:'PA', false); set role authenticated;
select public.call_contact_set(:'lea', :'h_ami', 'Mamie') as named \gset
select t.errstate($$select public.call_contact_set('$$ || :'lea' || $$', '$$ || :'h_112' || $$', 'Urgence')$$, '42501',
  '54 C impossible de nommer un numéro d''urgence/aide');
select public.calls_list_with_numbers(:'lea') as liste_nom \gset
reset role;
select t.ok(exists (select 1 from jsonb_array_elements(:'liste_nom'::jsonb) e where e ->> 'contact_name' = 'Mamie'),
  '54 C le nom donné par le parent apparaît dans calls_list_with_numbers');

-- D — Arrêt du partage : numéros complets supprimés immédiatement et liste vide
select t.act(:'PA', false); set role authenticated;
select public.calls_consent_stop(:'lea') \g /dev/null
select public.calls_list_with_numbers(:'lea') as liste_stop \gset
reset role;
select t.ok((select count(*) from app.call_full_numbers where child_id = :'lea') = 0,
  '54 D arrêt du partage : tous les numéros complets sont effacés aussitôt');
select t.ok(:'liste_stop'::jsonb = '[]'::jsonb,
  '54 D après arrêt du partage, calls_list_with_numbers ne montre plus aucun appel');

-- E — Point A3 (verrou calls_consent_lock dans calls_report) + Point C15 (retrait appareil + accord par appareil d'origine)
update public.call_sharing set active = true, since = now() - interval '1 hour', basis = 'child_assent', text_version = app.legal_calls_version(), decision = 'accepted'
 where device_id = :'dl';
begin;
select t.act(:'AL', true); set role authenticated;
select public.calls_report(:'dl', jsonb_build_array(
  jsonb_build_object('number', '06 39 98 00 99', 'direction', 'incoming', 'duration_ms', 12000, 'occurred_at', to_char(now() - interval '2 minutes', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
)) \g /dev/null
reset role;
-- Dans la même transaction, le verrou advisory exact de app.calls_consent_lock(lea) doit être tenu.
select t.ok(exists (
  select 1 from pg_locks
   where pid = pg_backend_pid()
     and locktype = 'advisory'
     and classid = hashtext('public.calls_consent')
     and objid = hashtext(:'lea')
     and granted
), '54 E (Point A3) calls_report acquiert le verrou app.calls_consent_lock(child_id) partagé avec l''arrêt/retrait');
commit;

-- Retrait de l'appareil (revoked_at) par le parent : ses numéros complets sont effacés aussitôt par le déclencheur.
select t.ok((select count(*) from app.call_full_numbers where device_id = :'dl') >= 1,
  '54 E un numéro complet est présent avant révocation de l''appareil');
select t.act(:'PA', false); set role authenticated;
update public.devices set revoked_at = now() where id = :'dl';
reset role;
select t.ok((select count(*) from app.call_full_numbers where device_id = :'dl') = 0,
  '54 E (Point C15) révoquer l''appareil efface aussitôt ses numéros complets');

-- Nettoyage des acteurs du test
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id = :'fd';
delete from auth.users where id in (:'PA', :'AL');
