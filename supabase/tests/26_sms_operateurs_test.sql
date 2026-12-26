-- =============================================================================
-- Tests LOT 26 — SMS du SOS par opérateur : Free Mobile gratuit et en libre-service.
--   A  opérateur et identifiants Free en ÉCRITURE SEULE (titulaire seulement, clé
--      illisible par tout client, chiffrée au repos, journal sans la clé) ;
--   B  routage free / twilio par numéro, requête signée v2, code de vérification par
--      Free, plafonds communs, refus d'identifiants, sonde ;
--   C  changement d'opérateur, retrait, cascade ; coffre Supabase Vault (bouchon).
-- Lancé par run.sh après 09_sos_enrichi_test.sql (réutilise t.act / t.ok / t.err /
-- t.leftovers / t.relay_* du LOT 20) ; crée ses propres acteurs.
-- pg_net est un BOUCHON (stubs.sql) : les requêtes sont enregistrées dans
-- net.http_request_queue et les tests écrivent les réponses de sos-relay.
-- Données fictives : famille « DURAND 26 » (Léa), numéros +33 6 00 00 00 0x,
-- identifiants Free FICTIFS (aucun compte réel).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set P   '26000000-0000-0000-0000-000000000011'
\set P2  '26000000-0000-0000-0000-000000000012'
\set PX  '26000000-0000-0000-0000-000000000013'
\set AL  '26000000-0000-0000-0000-000000000014'
\set FREE_USER '12345678'
\set FREE_KEY  'CleFictiveL26xYz'

-- Signature v2 attendue (même chaîne que la fonction sos-relay, LOT 26).
create or replace function t.relay_sig_v2_ok(p_request bigint)
returns boolean language sql as $$
  with b as (select t.relay_body(p_request) as j)
  select (j ->> 'v') = '2' and (j ->> 'sig') = encode(extensions.hmac(
           concat_ws(E'\n', 'v2', j ->> 'ts', j ->> 'id', j ->> 'channel', j ->> 'to', j ->> 'kind',
                     j ->> 'route', j ->> 'cred', j ->> 'payload'),
           (select hmac_secret from app.relay_config), 'sha256'), 'hex')
    from b;
$$;
grant execute on all functions in schema t to public;

insert into auth.users (id, email, is_anonymous) values
  (:'P', 'parent-26@exemple.fr', false), (:'P2', 'parent2-26@exemple.fr', false), (:'PX', 'autre-26@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true);

select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 26'))->>'id' as fam \gset
insert into public.children (family_id, display_name, age_profile) values (:'fam', 'Léa', 'preteen') returning id as lea \gset
select public.child_attest(:'lea', jsonb_build_object('parental_authority', true, 'child_informed', true,
                                                      'version', app.legal_version())) \g /dev/null
select (public.pairing_start(:'fam', :'lea'))->>'code' as code_l \gset
reset role;
insert into public.memberships (family_id, user_id, role) values (:'fam', :'P2', 'parent');
-- Un parent d'une AUTRE famille (compte adulte à part entière).
select t.act(:'PX', false); set role authenticated;
select (public.create_family('MARTIN 26'))->>'id' as famx \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"Pixel"}'::jsonb) ->> 'device_id' as dl \gset
reset role;
select t.ok(:'dl' is not null and app.has_parental_attestation(:'lea'), 'L26 mise en place : Léa appairée, textes en vigueur attestés');

-- Relais configuré, prestataire payant ABSENT, fonction antérieure au LOT 26 (pas de route Free).
update app.relay_config set function_url = 'https://relais.exemple.fr/functions/v1/sos-relay', enabled = true,
       sms_ready = false, whatsapp_ready = false, free_ready = false, probed_at = now(), probe_request_id = null,
       probe_error = null, console_url = 'https://exemple.github.io/console/',
       episode_cap = 10, daily_cap = 30, sos_reserve = 10, codes_daily_cap = 1000;

-- =============================================================================
-- A — Opérateur, identifiants Free en écriture seule
-- =============================================================================
select t.act(:'P', false); set role authenticated;
select t.ok((public.parent_phone_add('+33600000001', 'Papa', 'numericable') ->> 'error') = 'invalid_carrier',
            'A1 opérateur inconnu refusé');
select public.parent_phone_add('+33 6 00 00 00 01', 'Papa', 'free') as add_free \gset
select (:'add_free'::jsonb ->> 'id') as ph_free \gset
select t.ok((:'add_free'::jsonb ->> 'code_deferred') = 'true' and (select carrier::text from public.parent_phones where id = :'ph_free') = 'free',
            'A1 numéro Free ajouté : opérateur enregistré, code reporté après la saisie des identifiants');
select (public.parent_phone_add('+33600000002', 'Papa bureau') ->> 'id') as ph_other \gset
select t.ok((select carrier::text from public.parent_phones where id = :'ph_other') = 'other',
            'A1 sans opérateur précisé (ancienne console) : « autre / je ne sais pas »');
select t.ok((public.parent_phone_set_free_credentials(:'ph_free', 'abc', :'FREE_KEY') ->> 'error') = 'invalid_free_user',
            'A2 identifiant Free mal formé refusé');
select t.ok((public.parent_phone_set_free_credentials(:'ph_free', :'FREE_USER', 'clé avec espaces') ->> 'error') = 'invalid_free_key',
            'A2 clé mal formée refusée');
reset role;
-- Un autre parent, un co-parent de la même famille, un appareil d'enfant : jamais.
select t.act(:'PX', false); set role authenticated;
select t.ok((public.parent_phone_set_free_credentials(:'ph_free', :'FREE_USER', :'FREE_KEY') ->> 'error') = 'not_found',
            'A3 un autre parent ne pose pas d''identifiants sur ce numéro');
select t.ok((public.parent_phone_clear_free_credentials(:'ph_free') ->> 'error') = 'not_found', 'A3 … ni ne les retire');
select t.ok((public.parent_phone_set_carrier(:'ph_free', 'orange') ->> 'error') = 'not_found', 'A3 … ni ne change l''opérateur');
reset role;
select t.act(:'P2', false); set role authenticated;
select t.ok((public.parent_phone_set_free_credentials(:'ph_free', :'FREE_USER', :'FREE_KEY') ->> 'error') = 'not_found',
            'A3 le co-parent non plus : RPC réservée au TITULAIRE du numéro');
reset role;
select t.act(:'AL', true); set role authenticated;
select t.err(format('select public.parent_phone_set_free_credentials(%L, %L, %L)', :'ph_free', :'FREE_USER', :'FREE_KEY'),
             'adult_account_required', 'A3 un appareil enfant ne pose pas d''identifiants');
reset role;

select t.act(:'P', false); set role authenticated;
select public.parent_phone_set_free_credentials(:'ph_free', ' 1234 5678 ', :'FREE_KEY') as set1 \gset
select t.ok((:'set1'::jsonb ->> 'ok') = 'true' and (:'set1'::jsonb ->> 'stored_at') is not null,
            'A4 identifiants enregistrés par le titulaire (espaces de l''identifiant retirés)');
select t.ok(:'set1' !~ :'FREE_KEY' and :'set1' !~ :'FREE_USER', 'A4 la réponse ne contient ni la clé ni l''identifiant');
-- Illisible par tout client : table, clé de chiffrement et fonction de lecture.
select t.err($$select * from app.parent_phone_credentials$$, 'permission denied', 'A5 table des identifiants illisible par le parent');
select t.err($$select * from app.secret_keyring$$, 'permission denied', 'A5 clé de chiffrement illisible');
select t.err(format('select app.phone_credentials_plain(%L, %L)', :'ph_free', 'free'), 'permission denied', 'A5 lecture en clair impossible pour un client');
select public.sos_relay_overview() as ov1 \gset
select t.ok(:'ov1' !~ :'FREE_KEY' and :'ov1' !~ :'FREE_USER', 'A6 la vue d''ensemble ne rend jamais la clé ni l''identifiant');
select t.ok((select (p ->> 'carrier') = 'free' and (p -> 'free' ->> 'stored_at') is not null
               from jsonb_array_elements(:'ov1'::jsonb -> 'phones') p where p ->> 'id' = :'ph_free'),
            'A6 … seulement « clé enregistrée le … » et l''opérateur');
select t.ok((select array_agg(k order by k) from jsonb_object_keys((select p -> 'free' from jsonb_array_elements(:'ov1'::jsonb -> 'phones') p
                                                                      where p ->> 'id' = :'ph_free')) k)
            = array['auth_failed_at', 'last_ok_at', 'stored_at'], 'A6 état des identifiants : dates seulement');
reset role;
select t.act(:'AL', true); set role authenticated;
select t.err($$select * from app.parent_phone_credentials$$, 'permission denied', 'A5 illisible par l''appareil de l''enfant');
reset role;
-- Chiffré au repos (bouchon sans Vault : pgcrypto, clé HORS de la table).
select t.ok((select backend = 'pgcrypto' and vault_id is null and position(convert_to(:'FREE_KEY', 'UTF8') in ciphertext) = 0
               from app.parent_phone_credentials where provider = 'free' and phone_id = :'ph_free'),
            'A7 sans Vault : chiffré pgcrypto, la clé n''apparaît pas dans le chiffré');
select t.ok(not exists (select 1 from information_schema.columns
                         where table_schema = 'app' and table_name = 'parent_phone_credentials' and column_name in ('key', 'pass', 'secret')),
            'A7 aucune colonne en clair');
select t.ok((app.phone_credentials_plain(:'ph_free', 'free')::jsonb) = jsonb_build_object('user', :'FREE_USER', 'pass', :'FREE_KEY'),
            'A7 déchiffrable par le serveur seul (pour la requête signée vers sos-relay)');
-- Journal : sans la clé, sans l'identifiant, invisible pour l'enfant.
select t.ok(exists (select 1 from public.audit_log a where a.family_id = :'fam' and a.action = 'parent_phone.free_credentials_set'
                      and a.actor_id = :'P' and a.subject_child_id is null),
            'A8 journal : « identifiants Free enregistrés » par le titulaire');
select t.ok(not exists (select 1 from public.audit_log a where a.family_id = :'fam'
                         and (a.detail::text ~ :'FREE_KEY' or a.detail::text ~ :'FREE_USER')),
            'A8 le journal ne contient ni la clé ni l''identifiant');
select t.act(:'AL', true); set role authenticated;
select t.ok(coalesce((public.child_audit_log())::text, '') !~ 'free_credentials', 'A8 entrée absente du journal de l''enfant');
reset role;

-- =============================================================================
-- B — Routage par numéro
-- =============================================================================
select t.ok(app.relay_phone_route(:'ph_free', 'sms') is null and not app.relay_free_available(),
            'B1 fonction sans route Free (antérieure au LOT 26) : rien ne part, pas de faux espoir');
-- Sonde d'une fonction à jour : route Free déclarée, prestataire payant absent.
update app.relay_config set probe_error = 'relance', probed_at = null;
select app.relay_probe() \g /dev/null
select probe_request_id as probe from app.relay_config \gset
insert into net._http_response (id, status_code, content, timed_out)
values (:'probe', 200, '{"outcome":"status","sms":false,"whatsapp":false,"free":true,"routes":{"twilio":{"sms":false,"whatsapp":false},"free":{"sms":true,"whatsapp":false}}}', false);
select app.relay_probe() \g /dev/null
select t.ok((select free_ready and not sms_ready from app.relay_config) and app.relay_free_available(),
            'B2 sonde lue : route Free disponible, prestataire payant « pas encore configuré »');
select t.ok(app.relay_phone_route(:'ph_free', 'sms') = 'free'
            and app.relay_phone_route((select id from public.parent_phones where phone = '+33600000002'), 'sms') is null
            and app.relay_phone_route(:'ph_free', 'whatsapp') is null,
            'B2 numéro Free avec identifiants → route « free » ; autre opérateur sans prestataire → aucune ; jamais de WhatsApp par Free');

-- Vérification du numéro Free : le code part par Free (preuve de détention de la ligne).
select t.act(:'P', false); set role authenticated;
select public.parent_phone_send_code(:'ph_free') as sc \gset
reset role;
select t.ok((:'sc'::jsonb ->> 'channel') = 'sms' and (:'sc'::jsonb ->> 'route') = 'free', 'B3 code envoyé par SMS, route Free');
select o.id as code_row, o.request_id as code_req from app.sos_relay_outbox o
 where o.phone_id = :'ph_free' and o.kind = 'code' and o.status = 'sending' \gset
select t.relay_body(:'code_req') as code_body \gset
select t.ok(t.relay_sig_v2_ok(:'code_req') and (:'code_body'::jsonb ->> 'route') = 'free'
            and (:'code_body'::jsonb ->> 'to') = '+33600000001'
            and (:'code_body'::jsonb ->> 'cred')::jsonb = jsonb_build_object('user', :'FREE_USER', 'pass', :'FREE_KEY'),
            'B3 requête v2 signée : route et identifiants couverts par la signature HMAC');
select t.ok((select route from app.sos_relay_outbox where id = :'code_row') = 'free'
            and (select o::text from app.sos_relay_outbox o where o.id = :'code_row') !~ :'FREE_KEY'
            and not exists (select 1 from app.relay_attempts a where a::text ~ :'FREE_KEY'),
            'B4 file d''envoi et essais : route notée, jamais la clé');
select (:'code_body'::jsonb ->> 'payload')::jsonb ->> 'code' as the_code \gset
select t.relay_respond(:'code_row', 200, '{"outcome":"sent","provider_status":200,"route":"free"}');
select app.relay_collect(:'code_row', null) \g /dev/null
select t.ok((select last_ok_at is not null and auth_failed_at is null from app.parent_phone_credentials where provider = 'free' and phone_id = :'ph_free'),
            'B5 envoi accepté par Free : identifiants confirmés');
select t.act(:'P', false); set role authenticated;
select t.ok((public.parent_phone_verify(:'ph_free', :'the_code') ->> 'verified') = 'true', 'B5 code reçu sur la ligne Free : numéro vérifié');
select public.parent_phone_update(:'ph_free', null, true, null, true) \g /dev/null
select t.ok((select (p ->> 'free_ready')::boolean and (p ->> 'sms_ready')::boolean and p ->> 'sms_route' = 'free'
               from jsonb_array_elements(public.sos_relay_overview() -> 'phones') p where p ->> 'id' = :'ph_free'),
            'B5 état du numéro : free_ready, sms_ready, route « free »');
select t.ok((select not (p ->> 'sms_ready')::boolean and p ->> 'sms_route' is null
               from jsonb_array_elements(public.sos_relay_overview() -> 'phones') p where p ->> 'phone' = '+33600000002'),
            'B5 numéro d''un autre opérateur sans prestataire : sms_ready faux');
reset role;

-- Ce que lit l'enfant : SMS annoncé (une route existe pour un numéro coché).
select t.act(:'AL', true); set role authenticated;
select t.ok((public.sos_call_contacts() -> 'channels' ->> 'sms') = 'true', 'B6 l''enfant lit « SMS » : la route Free enverrait');
reset role;

-- Co-parent chez Orange : vérifié par le prestataire payant, une fois configuré.
select t.act(:'P2', false); set role authenticated;
select public.parent_phone_add('+33600000003', 'Maman', 'orange') as add_or \gset
reset role;
select (:'add_or'::jsonb ->> 'id') as ph_or \gset
select t.ok((:'add_or'::jsonb ->> 'error') = 'not_configured', 'B7 Orange sans prestataire payant : « pas encore configuré » (aucun code)');
update app.relay_config set sms_ready = true;
select t.ok(app.relay_phone_route(:'ph_or', 'sms') = 'twilio' and app.relay_phone_route(:'ph_free', 'sms') = 'free',
            'B7 prestataire configuré : Orange → « twilio » ; Free reste sur la route gratuite');
update public.parent_phones set verified_at = now(), sms_enabled = true where id = :'ph_or';

-- SOS : Free en v2, Orange en v1, tous deux signés.
select gen_random_uuid() as sos1 \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos1', :'fam', :'lea', :'dl', 'active');
reset role;
select o.request_id as req_free from app.sos_relay_outbox o where o.sos_id = :'sos1' and o.phone_id = :'ph_free' and o.kind = 'sos' \gset
select o.request_id as req_or from app.sos_relay_outbox o where o.sos_id = :'sos1' and o.phone_id = :'ph_or' and o.kind = 'sos' \gset
select t.ok(t.relay_sig_v2_ok(:'req_free') and (t.relay_body(:'req_free') ->> 'route') = 'free'
            and t.relay_sig_ok(:'req_or') and (t.relay_body(:'req_or') ->> 'route') is null
            and (t.relay_body(:'req_or') ->> 'cred') is null,
            'B8 SOS : numéro Free par la route gratuite (v2), numéro Orange par le prestataire (v1, sans identifiants)');
select t.ok((t.relay_body(:'req_free') ->> 'payload') !~* '(lat|lng|latitude|longitude|jpeg|base64)',
            'B8 aucune position ni photo dans le message relayé par Free');
select t.relay_answer_all('{"outcome":"sent","provider_status":200}');
select t.ok((select notified_at is not null from public.sos_events where id = :'sos1'), 'B8 SMS accepté : « tes parents ont été prévenus »');
select t.act(:'P', false); set role authenticated;
select public.sos_relay_overview() as ov2 \gset
reset role;
select t.ok((:'ov2'::jsonb ->> 'month_sms')::int = 0 and (:'ov2'::jsonb ->> 'month_sms_free')::int = 2,
            'B9 coût indicatif : les SMS Free (code + SOS) ne sont pas comptés comme payants');

-- Plafonds communs à toutes les routes du canal « sms ».
update app.relay_config set episode_cap = 2;
select t.act(:'AL', true); set role authenticated;
select public.sos_add_note(gen_random_uuid(), :'sos1', 'lost', null) \g /dev/null
reset role;
select t.ok(exists (select 1 from app.sos_relay_outbox where sos_id = :'sos1' and phone_id = :'ph_free'
                      and status = 'capped' and last_error = 'episode_cap'),
            'B10 plafond par SOS appliqué aussi à la route Free (« plafond atteint », visible)');
update app.relay_config set episode_cap = 10;

-- Identifiants refusés par Free (403) : signalés ; un SOS repart par le prestataire payant.
select gen_random_uuid() as sos2 \gset
update public.sos_events set status = 'resolved', ended_at = now() where id = :'sos1';
select t.relay_answer_all('{"outcome":"sent","provider_status":200}');
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos2', :'fam', :'lea', :'dl', 'active');
reset role;
select o.id as row2 from app.sos_relay_outbox o where o.sos_id = :'sos2' and o.phone_id = :'ph_free' and o.kind = 'sos' \gset
select t.relay_respond(:'row2', 200, '{"outcome":"rejected","provider_status":403,"error":"free_auth","route":"free"}');
select app.relay_collect(:'row2', null) \g /dev/null
select t.ok((select auth_failed_at is not null from app.parent_phone_credentials where provider = 'free' and phone_id = :'ph_free')
            and (select status = 'pending' from app.sos_relay_outbox where id = :'row2'),
            'B11 clé refusée par Free : signalée, et le SOS est repris (pas abandonné)');
select t.ok(app.relay_phone_route(:'ph_free', 'sms', 'sos') = 'twilio' and app.relay_phone_route(:'ph_free', 'sms', 'test') = 'free',
            'B11 … par le prestataire payant ; l''essai et le code restent sur Free (pour prouver une clé remplacée)');
update app.sos_relay_outbox set next_attempt_at = now() where id = :'row2';
select app.relay_dispatch(:'row2', null, 1) \g /dev/null
select t.ok((select route from app.sos_relay_outbox where id = :'row2') = 'twilio'
            and t.relay_sig_ok((select request_id from app.sos_relay_outbox where id = :'row2')),
            'B11 nouvel essai du SOS : route « twilio » (v1)');
select t.relay_answer_all('{"outcome":"sent","provider_status":201}');
-- Sans prestataire payant : la clé refusée reste un échec visible.
update app.relay_config set sms_ready = false;
select t.act(:'P', false); set role authenticated;
select (public.sos_relay_test(:'ph_free', 'sms') ->> 'id') as test1 \gset
reset role;
select t.ok((select route from app.sos_relay_outbox where id = :'test1') = 'free', 'B12 essai par Free malgré une clé refusée (vérifie la clé)');
select t.relay_respond(:'test1', 200, '{"outcome":"rejected","provider_status":403,"error":"free_auth","route":"free"}');
select app.relay_collect(:'test1', null) \g /dev/null
select t.ok((select status = 'failed' and last_error = 'free_auth' from app.sos_relay_outbox where id = :'test1'),
            'B12 essai refusé par Free : échec visible (« clé refusée »)');
-- Clé remplacée : l'état repart à zéro.
select t.act(:'P', false); set role authenticated;
select public.parent_phone_set_free_credentials(:'ph_free', :'FREE_USER', :'FREE_KEY' || 'B') \g /dev/null
reset role;
select t.ok((select auth_failed_at is null and last_ok_at is null from app.parent_phone_credentials where provider = 'free' and phone_id = :'ph_free')
            and app.relay_phone_route(:'ph_free', 'sms', 'sos') = 'free',
            'B12 clé remplacée : plus de refus mémorisé, route Free rétablie');
select t.ok((select count(*) from public.audit_log where family_id = :'fam' and action = 'parent_phone.free_credentials_set') = 2,
            'B12 chaque enregistrement de clé est journalisé');

-- 402 (trop de SMS) / 500 : reprise ; « not_configured » sur la route Free ne coupe que Free.
select t.act(:'P', false); set role authenticated;
select (public.sos_relay_test(:'ph_free', 'sms') ->> 'id') as test2 \gset
reset role;
select t.relay_respond(:'test2', 200, '{"outcome":"retry","provider_status":402,"error":"free_too_many","route":"free"}');
select app.relay_collect(:'test2', null) \g /dev/null
select t.ok((select status = 'pending' and last_error = 'retry' from app.sos_relay_outbox where id = :'test2'),
            'B13 Free 402 (trop de SMS) : envoi repris plus tard');
update app.relay_config set sms_ready = true;
update app.sos_relay_outbox set next_attempt_at = now() where id = :'test2';
select app.relay_dispatch(:'test2', null, 1) \g /dev/null
select t.relay_respond(:'test2', 200, '{"outcome":"not_configured","provider_status":null}');
select app.relay_collect(:'test2', null) \g /dev/null
select t.ok((select not free_ready and sms_ready from app.relay_config),
            'B13 « non configuré » sur la route Free : seule la route Free est coupée (le prestataire payant reste prêt)');
update app.relay_config set free_ready = true, sms_ready = false;

-- Essai AVANT vérification : possible par Free seulement (n'atteint que la ligne du titulaire).
select t.act(:'P', false); set role authenticated;
select (public.parent_phone_add('+33600000004', 'Papa portable', 'free') ->> 'id') as ph_free2 \gset
select public.parent_phone_set_free_credentials(:'ph_free2', '87654321', 'AutreCleFictive') \g /dev/null
select public.sos_relay_test(:'ph_free2', 'sms') as test3 \gset
select t.ok((:'test3'::jsonb ->> 'route') = 'free', 'B14 essai d''un numéro Free pas encore vérifié : accepté (route Free)');
select t.ok((public.sos_relay_test((select id from public.parent_phones where phone = '+33600000002'), 'sms') ->> 'error') = 'not_verified',
            'B14 … jamais pour un autre opérateur (un inconnu pourrait le recevoir)');
reset role;
select t.ok((select status = 'sending' and route = 'free' from app.sos_relay_outbox where id = (:'test3'::jsonb ->> 'id')::uuid),
            'B14 l''essai part (non écarté comme « destinataire non vérifié »)');
select t.relay_answer_all('{"outcome":"sent","provider_status":200}');

-- Plafonds des codes inchangés sur la route Free (3 par numéro en 24 h).
select t.act(:'P', false); set role authenticated;
select public.parent_phone_send_code(:'ph_free2') \g /dev/null
select public.parent_phone_send_code(:'ph_free2') \g /dev/null
select public.parent_phone_send_code(:'ph_free2') \g /dev/null
select t.ok((public.parent_phone_send_code(:'ph_free2') ->> 'error') = 'rate_limited', 'B15 codes plafonnés aussi par la route Free');
reset role;

-- =============================================================================
-- C — Opérateur changé, retrait, cascade ; coffre Supabase Vault
-- =============================================================================
select t.act(:'P', false); set role authenticated;
select t.ok((public.parent_phone_set_carrier(:'ph_free2', 'bouygues') ->> 'ok') = 'true', 'C1 opérateur changé (Bouygues Telecom)');
reset role;
select t.ok(not exists (select 1 from app.parent_phone_credentials where provider = 'free' and phone_id = :'ph_free2')
            and exists (select 1 from public.audit_log where family_id = :'fam' and action = 'parent_phone.free_credentials_cleared'),
            'C1 quitter Free retire les identifiants (journalisé)');
select t.act(:'P', false); set role authenticated;
select t.ok((public.parent_phone_clear_free_credentials(:'ph_free') ->> 'removed') = 'true', 'C2 « retirer » la clé');
select t.ok((select p -> 'free' from jsonb_array_elements(public.sos_relay_overview() -> 'phones') p where p ->> 'id' = :'ph_free') = 'null'::jsonb,
            'C2 la console n''affiche plus « clé enregistrée »');
select public.parent_phone_set_free_credentials(:'ph_free', :'FREE_USER', :'FREE_KEY') \g /dev/null
select public.parent_phone_delete(:'ph_free') \g /dev/null
reset role;
select t.ok(not exists (select 1 from app.parent_phone_credentials where provider = 'free' and phone_id = :'ph_free'),
            'C3 numéro supprimé : identifiants supprimés avec lui (cascade)');

-- Coffre Supabase Vault (bouchon minimal de l'extension, le temps du test).
create schema if not exists vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, description text, secret text);
create view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null)
returns uuid language sql as $$ insert into vault.secrets (name, description, secret) values (new_name, new_description, new_secret) returning id $$;
select t.ok(app.secret_vault_available(), 'C4 Vault détecté');
select t.act(:'P', false); set role authenticated;
select (public.parent_phone_add('+33600000005', 'Papa', 'free') ->> 'id') as ph_v \gset
select public.parent_phone_set_free_credentials(:'ph_v', :'FREE_USER', :'FREE_KEY') \g /dev/null
reset role;
select vault_id as v1 from app.parent_phone_credentials where provider = 'free' and phone_id = :'ph_v' \gset
select t.ok((select backend = 'vault' and ciphertext is null from app.parent_phone_credentials where provider = 'free' and phone_id = :'ph_v')
            and exists (select 1 from vault.secrets where id = :'v1'),
            'C4 avec Vault : le secret est confié au coffre, rien dans la table');
select t.ok((app.phone_credentials_plain(:'ph_v', 'free')::jsonb ->> 'pass') = :'FREE_KEY', 'C4 relu par le serveur seul via vault.decrypted_secrets');
select t.act(:'P', false); set role authenticated;
select public.parent_phone_set_free_credentials(:'ph_v', :'FREE_USER', :'FREE_KEY' || 'C') \g /dev/null
reset role;
select t.ok(not exists (select 1 from vault.secrets where id = :'v1') and (select count(*) from vault.secrets) = 1,
            'C5 clé remplacée : l''ancien secret est effacé du coffre');
select t.act(:'P', false); set role authenticated;
select public.parent_phone_delete(:'ph_v') \g /dev/null
reset role;
select t.ok((select count(*) from vault.secrets) = 0, 'C6 numéro supprimé : secret effacé du coffre (déclencheur)');
drop schema vault cascade;

-- =============================================================================
-- D — WhatsApp gratuit par CallMeBot (service NON officiel, choix explicite du
--     parent) ; textes légaux à DEUX NIVEAUX (seul CallMeBot exige la version en vigueur)
-- =============================================================================
\set CMB_KEY '7654321'
-- (LOT 28 : la version en vigueur monte à 2026-12-12 ; CallMeBot garde 2026-12-11 pour minimum.)
select t.ok(app.legal_version() >= '2026-12-11' and app.legal_base_version() = '2026-12-09'
            and app.legal_version_ok('2026-12-09') and app.legal_version_ok('2026-12-11')
            and not app.legal_version_ok('2026-12-01') and not app.legal_version_ok('legacy') and not app.legal_version_ok(null),
            'D1 versions : en vigueur 2026-12-11 ou plus récente, base 2026-12-09 (antérieure ou « legacy » : non)');
update app.relay_config set function_url = 'https://relais.exemple.fr/functions/v1/sos-relay', enabled = true,
       sms_ready = false, whatsapp_ready = false, free_ready = true, callmebot_ready = true;
-- Léa attestée sur la version de BASE seulement.
delete from public.consents where child_id = :'lea' and purpose in ('parental_authority', 'child_informed');
insert into public.consents (family_id, child_id, purpose, basis, granted, version, source) values
  (:'fam', :'lea', 'parental_authority', 'parental_authority', true, '2026-12-09', 'rpc'),
  (:'fam', :'lea', 'child_informed',     'parental_authority', true, '2026-12-09', 'rpc');
select t.ok(app.has_parental_attestation(:'lea') and not app.has_current_attestation(:'lea')
            and app.relay_terms_ok(:'P2') and not app.relay_callmebot_terms_ok(:'P2'),
            'D2 attestation de base : tout l''existant reste permis ; CallMeBot non');
select t.act(:'P', false); set role authenticated;
select (public.pairing_start(:'fam', :'lea')) ->> 'code' as code_d \gset
reset role;
select t.ok(:'code_d' is not null, 'D2 la nouvelle version ne bloque PAS l''appairage');
-- Co-parent : numéro Orange passé chez Free (SMS gratuit) — la route Free reste permise.
select t.act(:'P2', false); set role authenticated;
select public.parent_phone_set_carrier(:'ph_or', 'free') \g /dev/null
select public.parent_phone_set_free_credentials(:'ph_or', '11223344', 'CleFictiveCoParent') \g /dev/null
select t.ok((public.parent_phone_set_callmebot_key(:'ph_or', 'a b') ->> 'error') = 'invalid_callmebot_key', 'D3 clé CallMeBot mal formée refusée');
select t.ok((public.parent_phone_set_callmebot_key(:'ph_or', :'CMB_KEY') ->> 'error') = 'terms_required',
            'D3 activation de CallMeBot refusée tant que les textes EN VIGUEUR ne sont pas attestés');
select t.ok(not (public.sos_relay_overview() ->> 'callmebot_terms_ok')::boolean and (public.sos_relay_overview() ->> 'terms_ok')::boolean,
            'D3 la console le sait (callmebot_terms_ok faux) sans rien bloquer d''autre (terms_ok vrai)');
reset role;
select t.ok(app.relay_child_phone_ok(:'lea', :'ph_or', 'sms') and app.relay_phone_route(:'ph_or', 'sms', 'sos', :'lea') = 'free',
            'D3 … et le SMS Free d''un SOS de Léa part toujours (ré-attestation non exigée)');
select t.ok(not exists (select 1 from app.parent_phone_credentials where phone_id = :'ph_or' and provider = 'callmebot'),
            'D3 aucune clé CallMeBot enregistrée');

-- Ré-attestation sur la version en vigueur : CallMeBot devient possible.
select t.act(:'P', false); set role authenticated;
select public.child_attest(:'lea', jsonb_build_object('parental_authority', true, 'child_informed', true,
                                                      'version', app.legal_version())) \g /dev/null
reset role;
select t.ok(app.has_current_attestation(:'lea') and app.relay_callmebot_terms_ok(:'P2'), 'D4 ré-attestation : textes en vigueur acceptés');
select t.act(:'PX', false); set role authenticated;
select t.ok((public.parent_phone_set_callmebot_key(:'ph_or', :'CMB_KEY') ->> 'error') = 'not_found', 'D4 un autre parent ne pose pas de clé CallMeBot');
reset role;
select t.act(:'P', false); set role authenticated;
select t.ok((public.parent_phone_set_callmebot_key(:'ph_or', :'CMB_KEY') ->> 'error') = 'not_found', 'D4 … ni le co-parent (titulaire seulement)');
reset role;
update public.parent_phones set whatsapp_enabled = false where id = :'ph_or';
select t.act(:'P2', false); set role authenticated;
select public.parent_phone_set_callmebot_key(:'ph_or', :'CMB_KEY') as cmb1 \gset
select t.ok((:'cmb1'::jsonb ->> 'ok') = 'true' and :'cmb1' !~ :'CMB_KEY', 'D4 clé CallMeBot enregistrée, jamais rendue');
select public.sos_relay_overview() as ov_d \gset
select t.ok(:'ov_d' !~ :'CMB_KEY'
            and (select p -> 'callmebot' ->> 'stored_at' is not null and p ->> 'whatsapp_route' = 'callmebot'
                        and (p ->> 'whatsapp_enabled')::boolean
                   from jsonb_array_elements(:'ov_d'::jsonb -> 'phones') p where p ->> 'id' = :'ph_or'),
            'D4 vue d''ensemble : « clé enregistrée le … », route « callmebot », WhatsApp activé ; jamais la clé');
select t.err($$select * from app.parent_phone_credentials$$, 'permission denied', 'D4 clé illisible par le parent');
reset role;
select t.ok((select backend = 'pgcrypto' and position(convert_to(:'CMB_KEY', 'UTF8') in ciphertext) = 0
               from app.parent_phone_credentials where phone_id = :'ph_or' and provider = 'callmebot')
            and exists (select 1 from public.audit_log where family_id = :'fam' and action = 'parent_phone.callmebot_key_set'
                          and detail::text !~ :'CMB_KEY'),
            'D4 chiffrée au repos ; journalisée sans la clé');
select t.ok(app.relay_phone_route(:'ph_or', 'whatsapp', 'sos', :'lea') = 'callmebot', 'D5 WhatsApp de ce numéro → route « callmebot »');
update app.relay_config set callmebot_ready = false;
select t.ok(app.relay_phone_route(:'ph_or', 'whatsapp', 'sos', :'lea') is null,
            'D5 fonction sans route CallMeBot (et WhatsApp officiel absent) : rien ne part');
update app.relay_config set callmebot_ready = true;

-- SOS : WhatsApp par CallMeBot, CONTENU MINIMAL dès la base ; SMS par Free.
select gen_random_uuid() as sos3 \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos3', :'fam', :'lea', :'dl', 'active');
reset role;
select o.id as cmb_row, o.request_id as cmb_req from app.sos_relay_outbox o
 where o.sos_id = :'sos3' and o.phone_id = :'ph_or' and o.channel = 'whatsapp' and o.kind = 'sos' \gset
select t.relay_body(:'cmb_req') as cmb_body \gset
select t.ok(t.relay_sig_v2_ok(:'cmb_req') and (:'cmb_body'::jsonb ->> 'route') = 'callmebot'
            and (:'cmb_body'::jsonb ->> 'cred')::jsonb = jsonb_build_object('apikey', :'CMB_KEY')
            and (select route from app.sos_relay_outbox where id = :'cmb_row') = 'callmebot',
            'D6 SOS : WhatsApp par CallMeBot (v2 signée, clé couverte par la signature)');
select t.ok(exists (select 1 from app.sos_relay_outbox where sos_id = :'sos3' and phone_id = :'ph_or' and channel = 'sms' and route = 'free'),
            'D6 … et SMS par Free, en même temps');
select t.relay_answer_all('{"outcome":"sent","provider_status":200}');
select t.ok((select last_ok_at is not null from app.parent_phone_credentials where phone_id = :'ph_or' and provider = 'callmebot'),
            'D6 envoi accepté : clé CallMeBot confirmée');
-- Message libre de l'enfant : JAMAIS envoyé à CallMeBot.
select t.act(:'AL', true); set role authenticated;
select public.sos_add_note(gen_random_uuid(), :'sos3', null, 'Je suis cachée derrière le gymnase') \g /dev/null
reset role;
select o.id as cmb_upd from app.sos_relay_outbox o where o.sos_id = :'sos3' and o.phone_id = :'ph_or' and o.channel = 'whatsapp' and o.kind = 'update' \gset
update app.sos_relay_outbox set next_attempt_at = now() where id = :'cmb_upd';
-- Débit limité : un envoi CallMeBot vers ce numéro il y a moins de 20 s → attente.
update app.sos_relay_outbox set requested_at = clock_timestamp() where id = :'cmb_row';
select app.relay_dispatch(:'cmb_upd', null, 1) \g /dev/null
select t.ok((select status from app.sos_relay_outbox where id = :'cmb_upd') = 'pending',
            'D7 CallMeBot : deux envois vers un même numéro espacés de 20 s au moins (jamais de rafale)');
update app.sos_relay_outbox set requested_at = clock_timestamp() - interval '30 seconds' where id = :'cmb_row';
select app.relay_dispatch(:'cmb_upd', null, 1) \g /dev/null
select request_id as upd_req from app.sos_relay_outbox where id = :'cmb_upd' \gset
select t.ok((select status from app.sos_relay_outbox where id = :'cmb_upd') = 'sending'
            and ((t.relay_body(:'upd_req') ->> 'payload')::jsonb ? 'notes') is false
            and ((t.relay_body(:'upd_req') ->> 'payload')::jsonb ? 'photos') is false
            and t.relay_body(:'upd_req')::text !~ 'gymnase',
            'D7 message de l''enfant ajouté : la requête CallMeBot ne contient NI son texte NI le nombre de photos');
select t.ok(exists (select 1 from app.sos_relay_outbox o where o.sos_id = :'sos3' and o.channel = 'sms' and o.kind = 'update'),
            'D7 (le SMS Free, lui, portera le message de l''enfant, comme avant)');
select t.relay_answer_all('{"outcome":"sent","provider_status":200}');

-- Retour à la version de base : seul CallMeBot s'arrête.
delete from public.consents where child_id = :'lea' and version = app.legal_version();
insert into public.consents (family_id, child_id, purpose, basis, granted, version, source)
select :'fam', :'lea', x, 'parental_authority', true, '2026-12-09', 'rpc'
  from unnest(array['parental_authority', 'child_informed']) x
 where not exists (select 1 from public.consents c where c.child_id = :'lea' and c.purpose = x and c.version = '2026-12-09');
select t.ok(not app.relay_child_phone_ok(:'lea', :'ph_or', 'whatsapp') and app.relay_child_phone_ok(:'lea', :'ph_or', 'sms'),
            'D8 attestation de base seulement : WhatsApp CallMeBot coupé, SMS Free maintenu');
select t.act(:'AL', true); set role authenticated;
select public.sos_call_contacts() -> 'channels' as ch_d \gset
reset role;
select t.ok((:'ch_d'::jsonb ->> 'sms') = 'true' and (:'ch_d'::jsonb ->> 'whatsapp') = 'false',
            'D8 l''enfant lit « SMS » mais pas « WhatsApp » (jamais un canal annoncé qui ne servira pas)');
select t.act(:'P', false); set role authenticated;
select public.child_attest(:'lea', jsonb_build_object('parental_authority', true, 'child_informed', true,
                                                      'version', app.legal_version())) \g /dev/null
reset role;
select t.ok(app.has_current_attestation(:'lea'), 'D8 ré-attestée');

-- LOT 24 — SOS RÉPÉTÉ (type « repress ») sur les deux passerelles : même mise en file,
-- mêmes plafonds, même priorité ; CallMeBot garde un contenu minimal.
update app.sos_relay_outbox set requested_at = clock_timestamp() - interval '30 seconds'
 where phone_id = :'ph_or' and route = 'callmebot';                 -- débit : 20 s écoulées
update app.sos_relay_outbox set created_at = created_at - interval '121 seconds' where sos_id = :'sos3';   -- 2 min plus tard (0106)
select t.act(:'AL', true); set role authenticated;
select public.sos_repress(:'sos3') as rep \gset
reset role;
select t.ok((:'rep'::jsonb ->> 'alerted')::boolean is not false and (:'rep'::jsonb ->> 'repress_count')::int >= 1,
            'D8bis appui répété sur SOS : compté et relayé (LOT 24)');
select o.request_id as rep_free from app.sos_relay_outbox o
 where o.sos_id = :'sos3' and o.phone_id = :'ph_or' and o.kind = 'repress' and o.channel = 'sms' \gset
select o.request_id as rep_cmb from app.sos_relay_outbox o
 where o.sos_id = :'sos3' and o.phone_id = :'ph_or' and o.kind = 'repress' and o.channel = 'whatsapp' \gset
select t.ok(t.relay_sig_v2_ok(:'rep_free') and (t.relay_body(:'rep_free') ->> 'route') = 'free'
            and (t.relay_body(:'rep_free') ->> 'kind') = 'repress'
            and ((t.relay_body(:'rep_free') ->> 'payload')::jsonb ->> 'repress')::int >= 1,
            'D8bis relance par la route Free : v2 signée, type « repress », compteur d''appuis');
select t.ok(t.relay_sig_v2_ok(:'rep_cmb') and (t.relay_body(:'rep_cmb') ->> 'route') = 'callmebot'
            and (t.relay_body(:'rep_cmb') ->> 'kind') = 'repress'
            and ((t.relay_body(:'rep_cmb') ->> 'payload')::jsonb ? 'notes') is false
            and t.relay_body(:'rep_cmb')::text !~ 'gymnase',
            'D8bis relance par CallMeBot : type « repress », jamais le message de l''enfant');
select t.ok((select max_attempts from app.sos_relay_outbox where request_id = :'rep_cmb') = 10,
            'D8bis relance traitée comme un SOS (10 essais, réserve du plafond quotidien)');
select t.relay_answer_all('{"outcome":"sent","provider_status":200}');
-- Plafond par SOS appliqué à la relance, sur les deux routes.
update app.relay_config set episode_cap = 1;
update public.sos_events set last_realert_at = now() - interval '5 minutes' where id = :'sos3';
update app.sos_relay_outbox set created_at = created_at - interval '121 seconds' where sos_id = :'sos3';   -- 2 min plus tard (0106)
select t.act(:'AL', true); set role authenticated;
select public.sos_repress(:'sos3') \g /dev/null
reset role;
select t.ok((select count(*) from app.sos_relay_outbox where sos_id = :'sos3' and phone_id = :'ph_or'
               and kind = 'repress' and status = 'capped') = 2,
            'D8bis relance plafonnée (« plafond atteint ») sur la route Free ET sur CallMeBot');
update app.relay_config set episode_cap = 10;
-- Une relance en attente expire à la clôture du SOS (les deux routes).
update public.sos_events set last_realert_at = now() - interval '5 minutes' where id = :'sos3';
update app.sos_relay_outbox set requested_at = clock_timestamp() - interval '30 seconds'
 where phone_id = :'ph_or' and route = 'callmebot';
insert into app.sos_relay_outbox (kind, channel, family_id, sos_id, user_id, phone_id, next_attempt_at)
select 'repress', ch, :'fam', :'sos3', :'P2', :'ph_or', now() + interval '1 hour'
  from unnest(array['sms', 'whatsapp']) ch;
update public.sos_events set status = 'resolved', ended_at = now() where id = :'sos3';
update app.sos_relay_outbox set next_attempt_at = now() where sos_id = :'sos3' and kind = 'repress' and status = 'pending';
select app.relay_dispatch(null, :'sos3', 20) \g /dev/null
select t.ok(not exists (select 1 from app.sos_relay_outbox where sos_id = :'sos3' and kind = 'repress' and status in ('pending', 'sending'))
            and (select count(*) from app.sos_relay_outbox where sos_id = :'sos3' and kind = 'repress' and last_error = 'sos_ended') = 2,
            'D8bis relance en attente : expirée à la clôture du SOS, sur les deux routes');
select t.relay_answer_all('{"outcome":"sent","provider_status":200}');

-- Clé refusée par CallMeBot : signalée ; sans WhatsApp officiel, échec visible.
update app.sos_relay_outbox set requested_at = clock_timestamp() - interval '30 seconds'
 where phone_id = :'ph_or' and route = 'callmebot';                 -- débit : 20 s écoulées
select t.act(:'P2', false); set role authenticated;
select (public.sos_relay_test(:'ph_or', 'whatsapp') ->> 'id') as cmb_test \gset
reset role;
select t.relay_respond(:'cmb_test', 200, '{"outcome":"rejected","provider_status":200,"error":"callmebot_auth","route":"callmebot"}');
select app.relay_collect(:'cmb_test', null) \g /dev/null
select t.ok((select auth_failed_at is not null from app.parent_phone_credentials where phone_id = :'ph_or' and provider = 'callmebot')
            and (select status = 'failed' and last_error = 'callmebot_auth' from app.sos_relay_outbox where id = :'cmb_test'),
            'D9 clé refusée par CallMeBot : signalée au parent, échec visible');

-- Vérification d'un numéro par un code envoyé par CallMeBot.
select t.act(:'P', false); set role authenticated;
select public.parent_phone_set_callmebot_key(:'ph_other', '1234567') \g /dev/null
select public.parent_phone_send_code(:'ph_other', 'whatsapp') as sc_cmb \gset
reset role;
select t.ok((:'sc_cmb'::jsonb ->> 'channel') = 'whatsapp' and (:'sc_cmb'::jsonb ->> 'route') = 'callmebot'
            and exists (select 1 from app.sos_relay_outbox o where o.phone_id = :'ph_other' and o.kind = 'code'
                          and o.channel = 'whatsapp' and o.route = 'callmebot'),
            'D10 code de vérification envoyé par CallMeBot (preuve que la clé est celle de CE numéro)');

-- Retrait de la clé.
select t.act(:'P2', false); set role authenticated;
select t.ok((public.parent_phone_clear_callmebot_key(:'ph_or') ->> 'removed') = 'true', 'D11 « retirer la clé » CallMeBot');
reset role;
select t.ok(not exists (select 1 from app.parent_phone_credentials where phone_id = :'ph_or' and provider = 'callmebot')
            and exists (select 1 from app.parent_phone_credentials where phone_id = :'ph_or' and provider = 'free')
            and exists (select 1 from public.audit_log where family_id = :'fam' and action = 'parent_phone.callmebot_key_cleared'),
            'D11 clé CallMeBot effacée (journalisé), identifiants Free intacts');

-- --- Nettoyage ------------------------------------------------------------------------
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.sos_events,public.sos_notes,public.parent_alerts,app.push_outbox,public.parent_phones,app.phone_verifications,app.sos_relay_outbox,app.relay_attempts,public.consents,app.parent_phone_credentials}'
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id in (:'fam', :'famx');
delete from auth.users where id in (:'P', :'P2', :'PX', :'AL');
delete from app.relay_attempts where user_id in (:'P', :'P2', :'PX');
update app.relay_config set function_url = null, sms_ready = false, whatsapp_ready = false, free_ready = false,
       probe_request_id = null, probed_at = null, probe_error = null, console_url = null, codes_daily_cap = 30;
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'P', :'P2', :'PX', :'AL', :'fam', :'famx', :'lea', :'dl']::uuid[]) \gset
select t.ok(:'restes' = '',
            'L26 nettoyage : plus aucune ligne des tables écrites par le fichier ne référence ses familles, enfants, appareils et comptes'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
