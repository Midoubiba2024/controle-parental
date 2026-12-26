-- =============================================================================
-- Tests LOT 20 — SOS enrichi : messages de l'enfant, relais SMS / WhatsApp,
-- numéros vérifiés, plafonds, signature HMAC, contacts « Appeler ».
-- Lancé par run.sh après 04_alerts_test.sql (réutilise t.act / t.ok / t.err /
-- t.leftovers) ; crée ses propres acteurs. pg_net est un BOUCHON (stubs.sql) : les
-- requêtes sont enregistrées dans net.http_request_queue et les tests écrivent les
-- réponses de l'Edge Function `sos-relay`.
-- Données fictives : familles « DURAND 20-09 » (Léa, Tom) et « MARTIN 20-09 » (Zoé),
-- numéros de la plage réservée à la fiction (+33 6 39 98 …).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PA  '20000000-0000-0000-0000-000000000091'
\set PA2 '20000000-0000-0000-0000-000000000092'
\set PB  '20000000-0000-0000-0000-000000000093'
\set AL  '20000000-0000-0000-0000-000000000094'
\set ATM '20000000-0000-0000-0000-000000000095'
\set AZ  '20000000-0000-0000-0000-000000000096'

-- Réponse simulée de la fonction de relais pour une ligne de la file.
create or replace function t.relay_respond(p_outbox uuid, p_status integer, p_content text)
returns void language sql as $$
  insert into net._http_response (id, status_code, content_type, content, timed_out)
  select o.request_id, p_status, 'application/json', p_content, false
    from app.sos_relay_outbox o where o.id = p_outbox;
$$;
-- Corps JSON d'une requête enregistrée.
create or replace function t.relay_body(p_request bigint)
returns jsonb language sql as $$
  select convert_from(q.body, 'UTF8')::jsonb from net.http_request_queue q where q.id = p_request;
$$;
-- Signature attendue (même chaîne que la fonction sos-relay).
create or replace function t.relay_sig_ok(p_request bigint)
returns boolean language sql as $$
  with b as (select t.relay_body(p_request) as j)
  select (j ->> 'sig') = encode(extensions.hmac(
           concat_ws(E'\n', 'v1', j ->> 'ts', j ->> 'id', j ->> 'channel', j ->> 'to', j ->> 'kind', j ->> 'payload'),
           (select hmac_secret from app.relay_config), 'sha256'), 'hex')
    from b;
$$;
-- Toutes les lignes « sending » reçoivent la réponse donnée, puis un tour de lecture.
create or replace function t.relay_answer_all(p_content text)
returns void language plpgsql as $$
declare r record;
begin
  for r in select id from app.sos_relay_outbox where status = 'sending' loop
    perform t.relay_respond(r.id, 200, p_content);
  end loop;
  perform app.relay_collect(null, null);
end $$;
grant execute on all functions in schema t to public;

insert into auth.users (id, email, is_anonymous) values
  (:'PA', 'parent-2009@exemple.fr', false), (:'PA2', 'parent2-2009@exemple.fr', false), (:'PB', 'autre-2009@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true), (:'ATM', true), (:'AZ', true);

select t.act(:'PA', false); set role authenticated;
select (public.create_family('DURAND 20-09'))->>'id' as fd \gset
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Léa', 'preteen') returning id as lea \gset
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Tom', 'young_child') returning id as tom \gset
-- Co-parent posé par le banc (superutilisateur) : depuis le LOT 15, l'appartenance
-- passe par une invitation (RPC) ; ce fichier teste le SOS, pas l'invitation.
reset role;
insert into public.memberships (family_id, user_id, role) values (:'fd', :'PA2', 'parent');
select t.act(:'PA', false); set role authenticated;
select (public.pairing_start(:'fd', :'lea'))->>'code' as code_l \gset
select (public.pairing_start(:'fd', :'tom'))->>'code' as code_t \gset
reset role;
select t.act(:'PB', false); set role authenticated;
select (public.create_family('MARTIN 20-09'))->>'id' as fm \gset
insert into public.children (family_id, display_name, age_profile) values (:'fm', 'Zoé', 'teen') returning id as zoe \gset
select (public.pairing_start(:'fm', :'zoe'))->>'code' as code_z \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"Pixel"}'::jsonb) ->> 'device_id' as dl \gset
reset role;
select t.act(:'ATM', true); set role authenticated;
select public.pairing_complete(:'code_t', '{"platform":"android","model":"Tablette"}'::jsonb) ->> 'device_id' as dt \gset
reset role;
select t.act(:'AZ', true); set role authenticated;
select public.pairing_complete(:'code_z', '{"platform":"android","model":"Galaxy"}'::jsonb) ->> 'device_id' as dz \gset
reset role;
select t.ok(:'dl' is not null and :'dt' is not null and :'dz' is not null, 'L20 mise en place : 3 appareils appairés');

-- Configuration du relais remise à zéro (le banc partage la ligne unique).
update app.relay_config set function_url = null, sms_ready = false, whatsapp_ready = false,
       probed_at = null, probe_request_id = null, probe_error = null, enabled = true, console_url = null;

-- =============================================================================
-- A — Messages de l'enfant (sos_notes)
-- =============================================================================
select gen_random_uuid() as sos1 \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos1', :'fd', :'lea', :'dl', 'active');
reset role;
select t.ok(not exists (select 1 from app.sos_relay_outbox where sos_id = :'sos1'),
            'A0 SOS enregistré tout de suite, sans aucun relais tant que rien n''est configuré');
select t.act(:'AL', true); set role authenticated;
select gen_random_uuid() as n1 \gset
select t.ok((public.sos_add_note(:'n1', :'sos1', 'lost', null) ->> 'id') = :'n1', 'A1 l''enfant ajoute un message rapide à SON SOS ouvert');
select t.ok((public.sos_add_note(:'n1', :'sos1', 'lost', null) ->> 'id') = :'n1'
            and (select count(*) from public.sos_notes where sos_id = :'sos1') = 1,
            'A2 rejeu du même identifiant (file hors ligne) : aucun doublon');
select t.ok((public.sos_add_note(gen_random_uuid(), :'sos1', null, E'Je suis   perdue\nprès de la gare') ->> 'id') is not null,
            'A3 texte libre accepté');
select t.ok((select body from public.sos_notes where sos_id = :'sos1' and body is not null) = 'Je suis   perdue près de la gare',
            'A3 caractères de contrôle retirés du texte libre');
select t.ok((public.sos_add_note(gen_random_uuid(), :'sos1', null, repeat('a', 201)) ->> 'error') = 'invalid', 'A4 plus de 200 caractères : refusé');
select t.ok((public.sos_add_note(gen_random_uuid(), :'sos1', 'autre', null) ->> 'error') = 'invalid', 'A4 message rapide inconnu : refusé');
select t.ok((public.sos_add_note(gen_random_uuid(), :'sos1', null, '   ') ->> 'error') = 'invalid', 'A4 message vide : refusé');
select t.err($$insert into public.sos_notes (id, sos_id, family_id, child_id, quick_code) values (gen_random_uuid(), '$$ || :'sos1' || $$', '$$ || :'fd' || $$', '$$ || :'lea' || $$', 'lost')$$,
             'permission denied', 'A5 aucune écriture directe dans sos_notes (RPC uniquement)');
select t.ok((select count(*) from public.sos_notes where sos_id = :'sos1') = 2, 'A6 l''enfant relit ses propres messages (transparence)');
reset role;
-- Un autre enfant, une autre famille : ni écriture ni lecture.
select t.act(:'ATM', true); set role authenticated;
select t.ok((public.sos_add_note(gen_random_uuid(), :'sos1', 'lost', null) ->> 'error') = 'not_allowed', 'A7 un autre enfant n''écrit pas sur le SOS de Léa');
select t.ok((select count(*) from public.sos_notes) = 0, 'A7 un autre enfant de la famille ne lit pas les messages de Léa');
reset role;
select t.act(:'AZ', true); set role authenticated;
select t.ok((select count(*) from public.sos_notes) = 0, 'A8 un enfant d''une autre famille ne lit rien');
reset role;
select t.act(:'PB', false); set role authenticated;
select t.ok((select count(*) from public.sos_notes) = 0, 'A8 un parent d''une autre famille ne lit rien');
reset role;
select t.act(:'PA2', false); set role authenticated;
select t.ok((select count(*) from public.sos_notes where sos_id = :'sos1') = 2, 'A9 le co-parent lit les messages du SOS');
select t.ok((public.sos_add_note(gen_random_uuid(), :'sos1', 'lost', null) ->> 'error') = 'not_allowed', 'A9 un parent n''écrit pas à la place de l''enfant');
reset role;
select t.ok((select (detail ->> 'notes')::int from public.parent_alerts where source_id = :'sos1' and type = 'sos') = 2
            and (select count(*) from public.parent_alerts where source_id = :'sos1') = 1,
            'A10 l''alerte « sos » est mise à jour (2 messages), aucune nouvelle alerte par message');
-- SOS clos depuis plus de 30 min : plus de complément.
update public.sos_events set status = 'resolved', ended_at = now() where id = :'sos1';
select t.act(:'AL', true); set role authenticated;
select t.ok((public.sos_add_note(gen_random_uuid(), :'sos1', 'call_me', null) ->> 'id') is not null,
            'A11 SOS clos depuis moins de 30 min : un message mis en file hors ligne arrive encore');
reset role;
-- (garde 0036 : un épisode clos ne change plus — on vieillit la ligne sans déclencheur)
set session_replication_role = replica;
update public.sos_events set ended_at = now() - interval '31 minutes' where id = :'sos1';
set session_replication_role = origin;
select t.act(:'AL', true); set role authenticated;
select t.ok((public.sos_add_note(gen_random_uuid(), :'sos1', 'call_me', null) ->> 'error') = 'not_allowed',
            'A11 SOS clos depuis plus de 30 min : refusé');
reset role;
select t.act(:'PA', false); set role authenticated;
select t.ok(jsonb_array_length(app.export_sos_notes(:'lea')) = 3, 'A12 export RGPD : les messages de l''enfant y figurent');
reset role;

-- =============================================================================
-- B — Numéros des parents, vérification, cloisonnement
-- =============================================================================
select t.act(:'PA', false); set role authenticated;
select t.ok((public.parent_phone_add('06 39 98 00 01', 'Papa') ->> 'error') = 'invalid_phone', 'B1 numéro sans indicatif international : refusé');
select public.parent_phone_add('+33 6 39 98 00 01', 'Papa') as add1 \gset
select (:'add1'::jsonb ->> 'id') as ph1 \gset
select t.ok((:'add1'::jsonb ->> 'error') = 'not_configured' and :'ph1' is not null,
            'B2 numéro enregistré ; code non envoyé tant que le relais n''est pas configuré');
select t.ok((select phone from public.parent_phones where id = :'ph1') = '+33639980001', 'B2 numéro normalisé (E.164)');
select t.ok((public.parent_phone_add('+33639980001', 'Papa') ->> 'error') = 'duplicate', 'B3 doublon refusé');
select t.err($$update public.parent_phones set verified_at = now()$$, 'permission denied', 'B4 la vérification ne se pose pas en direct');
select t.err($$insert into public.parent_phones (user_id, phone, label) values (auth.uid(), '+33639980009', 'X')$$, 'permission denied',
             'B4 aucune insertion directe');
select t.ok((public.sos_relay_test(:'ph1', 'sms') ->> 'error') = 'not_verified', 'B5 test refusé vers un numéro non vérifié');
select t.ok((public.sos_relay_overview() ->> 'sms_ready') = 'false' and (public.sos_relay_overview() ->> 'function_configured') = 'false',
            'B6 vue d''ensemble : relais « pas encore configuré »');
reset role;
select t.act(:'PB', false); set role authenticated;
select t.ok((select count(*) from public.parent_phones) = 0, 'B7 un autre parent ne voit pas les numéros');
select t.ok((public.parent_phone_verify(:'ph1', '000000') ->> 'error') = 'not_found', 'B7 un autre parent ne vérifie pas le numéro');
select t.ok(not public.parent_phone_delete(:'ph1'), 'B7 un autre parent ne supprime pas le numéro');
reset role;
select t.act(:'AL', true); set role authenticated;
select t.err($$select public.parent_phone_add('+33639980002', 'Moi')$$, 'adult_account_required', 'B8 un appareil enfant n''enregistre pas de numéro (app.assert_adult)');
select t.ok((select count(*) from public.parent_phones) = 0, 'B8 un appareil enfant ne lit pas la table des numéros');
-- Contacts « Appeler » : seulement des numéros VÉRIFIÉS (jamais une faute de frappe).
select t.ok(jsonb_array_length(public.sos_call_contacts() -> 'contacts') = 0,
            'B9 numéro pas encore vérifié : jamais montré à l''enfant');
-- (LOT 28 : clé « telegram » ajoutée par 0087 ; absente sur les fonctions du LOT 20.)
select t.ok((public.sos_call_contacts() -> 'channels') - 'telegram' = '{"push": false, "sms": false, "whatsapp": false}'::jsonb
            and coalesce(public.sos_call_contacts() -> 'channels' ->> 'telegram', 'false') = 'false',
            'B9 l''enfant voit par quels moyens ses parents sont prévenus (aucun pour l''instant)');
reset role;
select t.act(:'AZ', true); set role authenticated;
select t.ok(jsonb_array_length(public.sos_call_contacts() -> 'contacts') = 0, 'B9 un enfant d''une autre famille ne reçoit aucun numéro');
reset role;
select t.act(:'PA', false); set role authenticated;
select public.parent_phone_update(:'ph1', null, null, null, false) \g /dev/null
reset role;
select t.act(:'PA', false); set role authenticated;
select public.parent_phone_update(:'ph1', null, null, null, true) \g /dev/null
select t.ok((public.parent_phone_add('+33899123456', 'Surtaxé') ->> 'error') = 'country_not_allowed', 'B10 numéro surtaxé (08…) refusé');
select t.ok((public.parent_phone_add('+12025550123', 'Ailleurs') ->> 'error') = 'country_not_allowed', 'B10 indicatif hors liste autorisée refusé');
reset role;

-- Numéro de l'enfant (bouton « Appeler Léa » de la console).
select t.act(:'PA2', false); set role authenticated;
insert into public.child_phones (child_id, family_id, phone) values (:'lea', :'fd', '+33639980011');
reset role;
select t.act(:'PB', false); set role authenticated;
select t.err($$insert into public.child_phones (child_id, family_id, phone) values ('$$ || :'tom' || $$', '$$ || :'fd' || $$', '+33639980012')$$,
             'row-level security', 'B11 un parent d''une autre famille n''écrit pas le numéro d''un enfant');
select t.ok((select count(*) from public.child_phones) = 0, 'B11 ni ne le lit');
reset role;
select t.act(:'AL', true); set role authenticated;
select t.ok((select phone from public.child_phones) = '+33639980011', 'B12 Léa voit son propre numéro (transparence)');
update public.child_phones set phone = '+33639980099';
delete from public.child_phones;
reset role;
select t.ok((select phone from public.child_phones where child_id = :'lea') = '+33639980011', 'B12 l''enfant ne le modifie ni ne le supprime');
select t.act(:'AL', true); set role authenticated;
reset role;

-- =============================================================================
-- C — Configuration (sonde signée) et vérification du numéro
-- =============================================================================
select t.err($$select app.relay_configure('http://exemple.fr/f')$$, 'adresse', 'C1 relay_configure refuse une adresse non https');
select app.relay_configure('https://projet-exemple.supabase.co/functions/v1/sos-relay', 'https://exemple.github.io/console/') \g /dev/null
select probe_request_id as probe from app.relay_config \gset
select t.ok(:'probe' is not null and (t.relay_body(:'probe') ->> 'channel') = 'status' and t.relay_sig_ok(:'probe'),
            'C2 configuration : sonde d''état signée (HMAC) envoyée à la fonction');
select t.ok(not app.relay_channel_ready('sms'), 'C3 tant que la fonction n''a pas répondu, aucun canal n''est prêt');
-- Fonction sans secrets WhatsApp : seul le SMS est prêt.
insert into net._http_response (id, status_code, content, timed_out)
values (:'probe', 200, '{"outcome":"status","sms":true,"whatsapp":false}', false);
select app.relay_probe() \g /dev/null
select t.ok(app.relay_channel_ready('sms') and not app.relay_channel_ready('whatsapp'),
            'C4 sonde lue : SMS configuré, WhatsApp « pas encore configuré »');
select t.act(:'PA', false); set role authenticated;
select t.ok((public.parent_phone_send_code(:'ph1') ->> 'channel') = 'sms', 'C5 code de vérification envoyé par SMS');
reset role;
select o.id as code_row, o.request_id as code_req from app.sos_relay_outbox o where o.phone_id = :'ph1' and o.kind = 'code' and o.status = 'sending' \gset
select (t.relay_body(:'code_req') ->> 'payload')::jsonb ->> 'code' as the_code \gset
select t.ok(t.relay_sig_ok(:'code_req') and :'the_code' ~ '^[0-9]{6}$' and (t.relay_body(:'code_req') ->> 'to') = '+33639980001',
            'C6 requête du code signée, vers le bon numéro, code à 6 chiffres');
select t.ok((select code_hash <> :'the_code' from app.phone_verifications where phone_id = :'ph1'),
            'C6 le code n''est conservé qu''en empreinte (et en clair le temps de l''envoi)');
select t.relay_respond(:'code_row', 200, '{"outcome":"sent","provider_status":201,"provider_ref":"SM0001"}');
select app.relay_collect(:'code_row', null) \g /dev/null
select t.ok((select secret_payload is null from app.sos_relay_outbox where id = :'code_row')
            and not exists (select 1 from information_schema.columns where table_schema = 'app' and table_name = 'phone_verifications' and column_name = 'pending_code'),
            'C7 code envoyé : plus aucun code en clair en base (seulement son empreinte)');
select t.act(:'PA', false); set role authenticated;
select t.ok((public.parent_phone_verify(:'ph1', case when :'the_code' = '000000' then '000001' else '000000' end) ->> 'error') = 'wrong_code',
            'C8 mauvais code refusé');
select t.ok((public.parent_phone_verify(:'ph1', :'the_code') ->> 'verified') = 'true', 'C9 bon code : numéro vérifié');
reset role;
-- Deuxième numéro (co-parent), vérifié de la même façon ; WhatsApp demandé.
select t.act(:'PA2', false); set role authenticated;
select (public.parent_phone_add('+33639980002', 'Maman') ->> 'id') as ph2 \gset
select public.parent_phone_update(:'ph2', null, true, true, true) \g /dev/null
reset role;
select o.request_id as code_req2 from app.sos_relay_outbox o where o.phone_id = :'ph2' and o.kind = 'code' \gset
select (t.relay_body(:'code_req2') ->> 'payload')::jsonb ->> 'code' as code2 \gset
select t.act(:'PA2', false); set role authenticated;
select t.ok((public.parent_phone_verify(:'ph2', :'code2') ->> 'verified') = 'true', 'C10 numéro du co-parent vérifié');
reset role;
select t.relay_answer_all('{"outcome":"sent","provider_status":201}');
select t.act(:'AL', true); set role authenticated;
select t.ok((public.sos_call_contacts() -> 'contacts' -> 0 ->> 'phone') = '+33639980001'
            and (public.sos_call_contacts() -> 'contacts' -> 0 ->> 'label') = 'Papa'
            and (public.sos_call_contacts() -> 'channels' ->> 'sms') = 'true',
            'C11 numéro vérifié : l''appareil de Léa reçoit « Papa » et sait que le SMS est actif');
reset role;
select t.act(:'PA', false); set role authenticated;
select public.parent_phone_update(:'ph1', null, null, null, false) \g /dev/null
reset role;
select t.act(:'AL', true); set role authenticated;
select t.ok(jsonb_array_length(public.sos_call_contacts() -> 'contacts') = 1, 'C11 numéro retiré de l''appareil quand le parent ne veut plus le montrer');
reset role;
select t.act(:'PA', false); set role authenticated;
select public.parent_phone_update(:'ph1', null, null, null, true) \g /dev/null
reset role;

-- Plafonds des codes (contre l'envoi de SMS à n'importe quel numéro aux frais de la famille) :
-- comptés sur des essais que supprimer un numéro n'efface PAS.
select t.act(:'PA', false); set role authenticated;
select public.parent_phone_add('+33639980021', 'Essai') ->> 'id' as px \gset
select public.parent_phone_delete(:'px') \g /dev/null
select public.parent_phone_add('+33639980021', 'Essai') ->> 'id' as px \gset
select public.parent_phone_delete(:'px') \g /dev/null
select public.parent_phone_add('+33639980021', 'Essai') ->> 'id' as px \gset
select t.ok((public.parent_phone_send_code(:'px') ->> 'error') = 'rate_limited',
            'C12 boucle ajout / suppression : 3 codes par numéro de destination en 24 h, puis refus');
select public.parent_phone_delete(:'px') \g /dev/null
-- Codes du compte en 24 h : ph1, puis 3 pour +33639980021 ; le 5e passe, le 6e est refusé.
select public.parent_phone_add('+33639980022', 'Essai 2') ->> 'id' as px2 \gset
select public.parent_phone_add('+33639980024', 'Essai 3') as add3 \gset
select t.ok((:'add3'::jsonb ->> 'error') = 'rate_limited', 'C12 5 codes par compte en 24 h, puis refus');
select public.parent_phone_delete(:'px2') \g /dev/null
select public.parent_phone_delete((:'add3'::jsonb ->> 'id')::uuid) \g /dev/null
reset role;
update app.relay_config set codes_daily_cap = (select count(*) from app.relay_attempts where kind = 'code' and attempted_at > now() - interval '24 hours');
select t.act(:'PA2', false); set role authenticated;
select public.parent_phone_add('+33639980023', 'Coupe-circuit') ->> 'id' as py \gset
select t.ok((public.parent_phone_send_code(:'py') ->> 'error') = 'rate_limited', 'C13 coupe-circuit global du projet atteint : plus aucun code');
select public.parent_phone_delete(:'py') \g /dev/null
reset role;
update app.relay_config set codes_daily_cap = 30;

-- =============================================================================
-- D — SOS relayé : immédiat, signé, sans position ; messages regroupés ; fin
-- =============================================================================
select gen_random_uuid() as sos2 \gset
select max(id) as q_before from net.http_request_queue \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos2', :'fd', :'lea', :'dl', 'active');
reset role;
select t.ok((select count(*) from app.sos_relay_outbox where sos_id = :'sos2' and kind = 'sos' and channel = 'sms' and status = 'sending') = 2,
            'D1 SOS : un SMS par numéro vérifié des parents, parti IMMÉDIATEMENT (dans la transaction du SOS)');
select t.ok(not exists (select 1 from app.sos_relay_outbox where sos_id = :'sos2' and channel = 'whatsapp'),
            'D2 WhatsApp non configuré : aucun envoi WhatsApp (canal désactivé proprement)');
select t.ok((select bool_and(t.relay_sig_ok(o.request_id)) from app.sos_relay_outbox o where o.sos_id = :'sos2'),
            'D3 chaque requête de relais est signée (HMAC)');
select o.request_id as sos_req from app.sos_relay_outbox o where o.sos_id = :'sos2' and o.phone_id = :'ph1' \gset
select t.relay_body(:'sos_req') as sos_body \gset
select t.ok((:'sos_body'::jsonb ->> 'payload')::jsonb ->> 'child' = 'Léa'
            and (:'sos_body'::jsonb ->> 'payload')::jsonb ->> 'time' ~ '^[0-9]{2}:[0-9]{2}$'
            and (:'sos_body'::jsonb ->> 'payload')::jsonb ->> 'link' like 'https://exemple.github.io/console/?alert=sos&%sos=' || :'sos2',
            'D4 contenu : prénom, heure, lien vers la fiche du SOS');
select t.ok(:'sos_body' !~* '(latitude|longitude|"lat"|"lng"|\.jpg|storage)', 'D5 jamais de position ni de photo (fichier) dans la requête de relais');
select t.ok((select sms_ready from app.relay_config) and not exists (
              select 1 from net.http_request_queue q where q.id > :'q_before' and q.url !~ '/sos-relay$'),
            'D6 aucune autre adresse appelée que la fonction de relais');
-- Avant toute réponse : l'enfant ne lit pas « prévenus », mais l'envoi compte (can_notify).
select t.act(:'AL', true); set role authenticated;
select t.ok((public.sos_delivery_state(:'sos2') ->> 'can_notify') = 'true' and (public.sos_delivery_state(:'sos2') ->> 'notified_at') is null,
            'D7 sans abonné Web Push mais SMS en cours : can_notify vrai, pas encore « prévenus »');
reset role;
select t.relay_answer_all('{"outcome":"sent","provider_status":201,"provider_ref":"SM0002"}');
select t.ok((select notified_at is not null from public.sos_events where id = :'sos2'),
            'D8 SMS accepté par le prestataire : l''enfant peut lire « tes parents ont été prévenus »');
-- Deux messages de l'enfant : un seul envoi « update » par numéro (regroupement).
select t.act(:'AL', true); set role authenticated;
select public.sos_add_note(gen_random_uuid(), :'sos2', 'lost', null) \g /dev/null
select public.sos_add_note(gen_random_uuid(), :'sos2', null, 'Près de la gare') \g /dev/null
reset role;
select t.ok((select count(*) from app.sos_relay_outbox where sos_id = :'sos2' and kind = 'update') = 2
            and (select bool_and(status = 'pending' and next_attempt_at > now()) from app.sos_relay_outbox where sos_id = :'sos2' and kind = 'update'),
            'D9 deux messages → un envoi par numéro, différé de 15 s pour les regrouper');
update app.sos_relay_outbox set next_attempt_at = now() where sos_id = :'sos2' and kind = 'update';
select app.relay_dispatch(null, :'sos2', 10) \g /dev/null
select o.request_id as upd_req from app.sos_relay_outbox o where o.sos_id = :'sos2' and o.kind = 'update' and o.phone_id = :'ph1' \gset
select t.ok(jsonb_array_length(((t.relay_body(:'upd_req') ->> 'payload')::jsonb) -> 'notes') = 2
            and ((t.relay_body(:'upd_req') ->> 'payload')::jsonb) -> 'notes' -> 1 ->> 't' = 'Près de la gare'
            and ((t.relay_body(:'upd_req') ->> 'payload')::jsonb) -> 'notes' -> 0 ->> 'q' = 'lost',
            'D10 l''envoi porte les messages de l''enfant (code rapide et texte libre)');
-- Refus temporaire puis définitif.
select o.id as upd1 from app.sos_relay_outbox o where o.sos_id = :'sos2' and o.kind = 'update' and o.phone_id = :'ph1' \gset
select o.id as upd2 from app.sos_relay_outbox o where o.sos_id = :'sos2' and o.kind = 'update' and o.phone_id = :'ph2' \gset
select t.relay_respond(:'upd1', 200, '{"outcome":"retry","provider_status":429}');
select t.relay_respond(:'upd2', 200, '{"outcome":"rejected","provider_status":400,"error":"21211"}');
select app.relay_collect(null, :'sos2') \g /dev/null
select t.ok((select status = 'pending' and next_attempt_at > now() from app.sos_relay_outbox where id = :'upd1')
            and (select status = 'failed' and last_error = '21211' from app.sos_relay_outbox where id = :'upd2'),
            'D11 refus temporaire → reprise différée ; refus définitif → échec affiché');
-- Fonction absente (404) : reprise, jamais un abandon silencieux.
update app.sos_relay_outbox set next_attempt_at = now() where id = :'upd1';
select app.relay_dispatch(:'upd1', null, 1) \g /dev/null
select t.relay_respond(:'upd1', 404, '{}');
select app.relay_collect(:'upd1', null) \g /dev/null
select t.ok((select status = 'pending' and last_error = 'function_http_404' from app.sos_relay_outbox where id = :'upd1'),
            'D12 réponse HTTP inattendue de la fonction : reprise');
-- Statut par canal visible sur la fiche du SOS, pour les parents de la famille seulement.
select t.act(:'PA', false); set role authenticated;
select t.ok(jsonb_array_length(public.sos_relay_status(:'sos2') -> 'items') = 4, 'D13 fiche du SOS : statut de chaque envoi (2 SOS, 2 messages)');
select t.ok(public.sos_relay_status(:'sos2')::text !~ '\+33', 'D13 la fiche ne montre pas les numéros (nom d''affichage seulement)');
reset role;
select t.act(:'PB', false); set role authenticated;
select t.ok((public.sos_relay_status(:'sos2') ->> 'error') = 'not_found', 'D14 un parent d''une autre famille ne voit rien');
reset role;
select t.act(:'AL', true); set role authenticated;
select t.err($$select public.sos_relay_status('$$ || :'sos2' || $$')$$, 'adult_account_required', 'D14 l''appareil enfant ne lit pas la file de relais (app.assert_adult)');
-- Fin du SOS par l'enfant : « SOS terminé » vers les numéros qui ont reçu le SOS.
update public.sos_events set status = 'resolved', ended_at = now() where id = :'sos2';
reset role;
select t.ok((select count(*) from app.sos_relay_outbox where sos_id = :'sos2' and kind = 'ended') = 2
            and (select status from app.sos_relay_outbox where id = :'upd1') = 'pending',
            'D15 SOS terminé : un message de fin par numéro prévenu');

-- =============================================================================
-- E — Plafonds anti-dérapage de coût
-- =============================================================================
update app.relay_config set episode_cap = 3, daily_cap = 6, sos_reserve = 4;
select gen_random_uuid() as sos3 \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos3', :'fd', :'lea', :'dl', 'active');
reset role;
select t.relay_answer_all('{"outcome":"sent","provider_status":201}');
select t.act(:'AL', true); set role authenticated;
select public.sos_add_note(gen_random_uuid(), :'sos3', 'danger', null) \g /dev/null
reset role;
update app.sos_relay_outbox set status = 'sent' where sos_id = :'sos3' and kind = 'update' and phone_id = :'ph1';
select t.act(:'AL', true); set role authenticated;
select public.sos_add_note(gen_random_uuid(), :'sos3', null, 'Encore') \g /dev/null
reset role;
select t.ok((select count(*) from app.sos_relay_outbox where sos_id = :'sos3' and status = 'capped' and last_error = 'episode_cap') >= 1
            and (select count(*) from app.sos_relay_outbox where sos_id = :'sos3' and status in ('pending', 'sending', 'sent')) <= 3,
            'E1 plafond par épisode : au-delà, envoi « plafonné », visible, rien ne part');
-- Plafond quotidien : le premier SMS d'un nouveau SOS garde une réserve.
select gen_random_uuid() as sos4 \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos4', :'fd', :'lea', :'dl', 'active');
reset role;
select t.ok((select count(*) from app.sos_relay_outbox where sos_id = :'sos4' and kind = 'sos' and status = 'sending') = 2,
            'E2 plafond quotidien atteint : le SMS d''un NOUVEAU SOS passe encore (réserve)');
select gen_random_uuid() as sos5 \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos5', :'fd', :'lea', :'dl', 'active');
reset role;
select t.ok((select count(*) from app.sos_relay_outbox where sos_id = :'sos5' and status = 'capped' and last_error = 'daily_cap') = 2,
            'E3 réserve épuisée : plus aucun SMS, plafond quotidien affiché');
select t.ok(exists (select 1 from public.sos_events where id = :'sos5')
            and exists (select 1 from public.parent_alerts where source_id = :'sos5' and type = 'sos'),
            'E4 un SOS plafonné côté SMS reste enregistré et alerte la console (le SOS passe toujours)');
update app.relay_config set episode_cap = 10, daily_cap = 30, sos_reserve = 10;

-- =============================================================================
-- G — Photos jointes au SOS (règle n° 1, exception §2 bis) : gardées EN BASE,
--     3 au plus, 600 Ko, JPEG réel, lecture journalisée, 30 jours, RGPD.
-- =============================================================================
-- « JPEG » FICTIF : octets magiques + quelques octets (la base ne décode pas l'image).
select encode('\xffd8ffe000104a46494600'::bytea || decode(repeat('ab', 2000), 'hex') || '\xffd9'::bytea, 'base64') as jpg \gset
select gen_random_uuid() as sos7 \gset
select gen_random_uuid() as ph_a \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos7', :'fd', :'lea', :'dl', 'active');
select t.ok((public.sos_photo_upload(:'ph_a', :'sos7', :'jpg', 1600, 1200) ->> 'id') = :'ph_a', 'G1 l''appareil de l''enfant joint une photo à SON SOS');
select t.ok((public.sos_photo_upload(:'ph_a', :'sos7', :'jpg', 1600, 1200) ->> 'id') = :'ph_a', 'G1 rejeu (file hors ligne) : même photo, aucun doublon');
select t.ok((public.sos_photo_upload(gen_random_uuid(), :'sos7', encode('PNG-fictif'::bytea, 'base64')) ->> 'error') = 'invalid', 'G2 pas un JPEG (octets magiques) : refusé');
select t.ok((public.sos_photo_upload(gen_random_uuid(), :'sos7', 'pas du base64 !') ->> 'error') = 'invalid', 'G2 base64 illisible : refusé');
select t.ok((public.sos_photo_upload(gen_random_uuid(), :'sos7', encode('\xffd8ff'::bytea || decode(repeat('00', 614400), 'hex'), 'base64')) ->> 'error') = 'too_large',
            'G2 plus de 600 Ko : refusé');
select t.ok((public.sos_photo_upload(gen_random_uuid(), :'sos7', :'jpg', 4000, 3000) ->> 'error') = 'invalid', 'G2 photo non réduite (plus de 1600 px) : refusée');
select public.sos_photo_upload(gen_random_uuid(), :'sos7', :'jpg') \g /dev/null
select public.sos_photo_upload(gen_random_uuid(), :'sos7', :'jpg') \g /dev/null
select t.ok((public.sos_photo_upload(gen_random_uuid(), :'sos7', :'jpg') ->> 'error') = 'too_many', 'G3 trois photos au plus par SOS');
select t.ok((select count(*) from public.sos_photos) = 0, 'G4 l''enfant ne relit pas les photos (lecture réservée aux parents)');
select t.err($$select public.sos_photo_get('$$ || :'ph_a' || $$')$$, 'adult_account_required', 'G4 ni par la RPC de lecture');
select t.err($$select * from app.sos_photo_blobs$$, 'permission denied', 'G4 l''image est dans une table privée');
reset role;
select t.act(:'ATM', true); set role authenticated;
select t.ok((public.sos_photo_upload(gen_random_uuid(), :'sos7', :'jpg') ->> 'error') = 'not_allowed', 'G5 un autre enfant n''ajoute pas de photo au SOS de Léa');
reset role;
select t.act(:'PA', false); set role authenticated;
select t.ok((select count(*) from public.sos_photos where sos_id = :'sos7') = 3, 'G6 le parent de la famille voit les métadonnées des photos');
select t.ok((public.sos_photo_get(:'ph_a') ->> 'jpeg_base64') = replace(:'jpg', E'\n', '')
              or replace(public.sos_photo_get(:'ph_a') ->> 'jpeg_base64', E'\n', '') = replace(:'jpg', E'\n', ''),
            'G6 … et l''image, par la RPC de lecture');
select public.sos_photo_get(:'ph_a') \g /dev/null
reset role;
select t.ok((select count(*) from public.audit_log where action = 'view.sos_photo' and subject_child_id = :'lea' and actor_id = :'PA') = 1,
            'G7 consultation journalisée (« view.sos_photo »), une fois par 30 minutes');
select t.act(:'PB', false); set role authenticated;
select t.ok((select count(*) from public.sos_photos) = 0 and (public.sos_photo_get(:'ph_a') ->> 'error') = 'not_found',
            'G8 un parent d''une autre famille ne voit rien');
reset role;
select t.ok((select (detail ->> 'photos')::int from public.parent_alerts where source_id = :'sos7' and type = 'sos') = 3,
            'G9 alerte « sos » : compteur de photos, jamais de nouvelle alerte');
update app.sos_relay_outbox set next_attempt_at = now() where sos_id = :'sos7' and kind = 'update' and status = 'pending';
select app.relay_dispatch(null, :'sos7', 10) \g /dev/null
select o.request_id as ph_req from app.sos_relay_outbox o where o.sos_id = :'sos7' and o.kind = 'update' and o.status = 'sending' limit 1 \gset
select t.ok(((t.relay_body(:'ph_req') ->> 'payload')::jsonb ->> 'photos')::int = 3,
            'G10 le relais porte le NOMBRE de photos');
-- Signature et identifiants exclus : tirés au hasard en hexadécimal, ils contiennent parfois « ffd8 »
-- (vu le 26/12/2026, sans aucune image). Tout le reste du corps est examiné.
select t.ok(regexp_replace((t.relay_body(:'ph_req') - 'sig')::text,
                           '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}', '', 'g') !~* 'ffd8|/9j/',
            'G10 … jamais l''image');
-- 30 jours : la photo ET son image disparaissent (purge commune du LOT 15 si elle existe).
update public.sos_photos set created_at = now() - interval '31 days' where id = :'ph_a';
select (to_regprocedure('app.run_data_retention()') is not null) as purge_commune \gset
\if :purge_commune
select app.run_data_retention() \g /dev/null
\else
select app.run_sos_photo_retention() \g /dev/null
\endif
select t.ok(not exists (select 1 from public.sos_photos where id = :'ph_a') and not exists (select 1 from app.sos_photo_blobs where photo_id = :'ph_a')
            and (select count(*) from public.sos_photos where sos_id = :'sos7') = 2,
            'G11 effacement automatique à 30 jours : ligne ET image (les photos récentes restent)');
select t.act(:'PA', false); set role authenticated;
select t.ok((public.sos_photo_get(:'ph_a') ->> 'error') = 'not_found', 'G11 … la photo n''est plus lisible');
reset role;
-- Suppression du compte du parent propriétaire (LOT 15) : la famille et ses photos partent.
select gen_random_uuid() as sos8 \gset
select gen_random_uuid() as ph_z \gset
select t.act(:'AZ', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos8', :'fm', :'zoe', :'dz', 'active');
select public.sos_photo_upload(:'ph_z', :'sos8', :'jpg') \g /dev/null
reset role;
select t.ok(exists (select 1 from app.sos_photo_blobs where photo_id = :'ph_z'), 'G12 photo de Zoé enregistrée');
select (to_regprocedure('public.delete_my_account(jsonb)') is not null) as suppr_compte \gset
\if :suppr_compte
select set_config('request.jwt.claims', jsonb_build_object('sub', :'PB', 'role', 'authenticated', 'aal', 'aal1', 'is_anonymous', false,
         'amr', jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', floor(extract(epoch from now()))::bigint)))::text, false) \g /dev/null
set role authenticated;
select public.delete_my_account(jsonb_build_array(jsonb_build_object('family_id', :'fm', 'action', 'delete'))) \g /dev/null
reset role;
\else
delete from public.families where id = :'fm';
\endif
select t.ok(not exists (select 1 from public.sos_photos where id = :'ph_z') and not exists (select 1 from app.sos_photo_blobs where photo_id = :'ph_z'),
            'G12 compte du parent supprimé (famille supprimée avec lui) : photo et image effacées');
select t.ok(jsonb_array_length(app.sos_photos_export_full(:'lea')) = 0,
            'G13 export : rien sans l''autorité parentale (appelant non parent)');
select t.act(:'PA', false); set role authenticated;
select jsonb_build_object('sos_notes', app.export_sos_notes(:'lea'), 'sos_photos', app.export_sos_photos(:'lea'),
                          'child_phones', app.export_child_phones(:'lea'), 'sos_relay', app.export_sos_relay(:'lea')) as exp \gset
reset role;
select t.ok(jsonb_array_length(:'exp'::jsonb -> 'sos_notes') >= 3 and jsonb_array_length(:'exp'::jsonb -> 'sos_photos') = 2
            and (:'exp'::jsonb -> 'sos_photos' -> 0 ->> 'jpeg_base64') is not null
            and jsonb_array_length(:'exp'::jsonb -> 'child_phones') = 1 and jsonb_array_length(:'exp'::jsonb -> 'sos_relay') >= 1
            and :'exp' !~ '\+33639980001' and :'exp' !~* 'https?://',
            'G14 parties d''export du LOT 20 (messages, photos avec leur image, numéro de l''enfant, envois de ses SOS) — jamais le numéro d''un parent ni d''URL');
select t.act(:'PA2', false); set role authenticated;
select t.ok(app.export_sos_notes(:'zoe') = '[]'::jsonb and app.export_sos_photos(:'zoe') = '[]'::jsonb,
            'G14 rien pour un enfant d''une autre famille');
reset role;
select t.ok((select count(*) from app.rgpd_export_parts where key in ('sos_notes', 'sos_photos', 'child_phones', 'sos_relay')) = 4,
            'G15 clés du LOT 20 inscrites au registre des parties d''export');
select t.act(:'PA', false); set role authenticated;
select public.export_child_data(:'lea') as full_exp \gset
reset role;
select t.ok(:'full_exp'::jsonb ?& array['sos_notes', 'sos_photos', 'child_phones', 'sos_relay'], 'G15 export_child_data porte les clés du LOT 20');
select t.ok((select count(*) from app.rgpd_export_parts where key in ('sos_notes', 'sos_photos', 'child_phones', 'sos_relay')
               and fn in ('app.export_sos_notes', 'app.export_sos_photos', 'app.export_child_phones', 'app.export_sos_relay')) = 4,
            'G15 fonctions inscrites sous leur nom qualifié (contrôle du registre passé)');

-- =============================================================================
-- F — Essai, configuration retirée, retrait du parent, rétention, RGPD
-- =============================================================================
select t.act(:'PA', false); set role authenticated;
select (public.sos_relay_test(:'ph1', 'sms') ->> 'id') as test1 \gset
select t.ok(:'test1' is not null and (public.sos_relay_test(:'ph1', 'whatsapp') ->> 'error') = 'not_configured',
            'F1 « Envoyer un test » : SMS parti ; WhatsApp « pas encore configuré »');
reset role;
select t.relay_respond(:'test1', 200, '{"outcome":"not_configured"}');
select t.act(:'PA', false); set role authenticated;
select t.ok((public.sos_relay_test_status(:'test1') ->> 'error') = 'not_configured', 'F2 secrets retirés côté fonction : l''essai le dit');
select t.ok((public.sos_relay_overview() ->> 'sms_ready') = 'false', 'F2 et le canal redevient « pas encore configuré »');
reset role;
update app.relay_config set sms_ready = true;
-- Co-parent retiré de la famille : ses envois en attente ne partent plus.
select gen_random_uuid() as sos6 \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos6', :'fd', :'lea', :'dl', 'active');
select public.sos_add_note(gen_random_uuid(), :'sos6', 'lost', null) \g /dev/null
reset role;
delete from public.memberships where family_id = :'fd' and user_id = :'PA2';
update app.sos_relay_outbox set next_attempt_at = now() where sos_id = :'sos6' and status = 'pending';
select app.relay_dispatch(null, :'sos6', 10) \g /dev/null
select t.ok((select status from app.sos_relay_outbox where sos_id = :'sos6' and kind = 'update' and phone_id = :'ph2') = 'skipped',
            'F3 co-parent retiré de la famille : son envoi en attente ne part plus');
-- Rétention : essais anciens purgés.
update app.sos_relay_outbox set created_at = now() - interval '31 days' where id = :'test1';
select (app.run_relay_retention() ->> 'relay_outbox')::int as purged \gset
select t.ok(:'purged' >= 1 and not exists (select 1 from app.sos_relay_outbox where id = :'test1'),
            'F4 rétention : essais de plus de 30 jours purgés');
-- Effacement RGPD de l'enfant : messages et envois de ses SOS disparaissent.
select t.act(:'PA', false); set role authenticated;
select public.rgpd_delete_child(:'lea') \g /dev/null
reset role;
select t.ok(not exists (select 1 from public.sos_notes where child_id = :'lea')
            and not exists (select 1 from app.sos_relay_outbox where sos_id in (:'sos1', :'sos2', :'sos3', :'sos4', :'sos5', :'sos6'))
            and not exists (select 1 from public.child_phones where child_id = :'lea')
            and not exists (select 1 from public.sos_photos where child_id = :'lea')
            and not exists (select 1 from app.sos_photo_blobs b where not exists (select 1 from public.sos_photos p where p.id = b.photo_id)),
            'F5 effacement RGPD de l''enfant : messages, photos (image comprise), relais de ses SOS et son numéro disparaissent');
delete from auth.users where id = :'PA2';
select t.ok(not exists (select 1 from public.parent_phones where user_id = :'PA2'), 'F6 compte parent supprimé : ses numéros disparaissent');
select t.ok(not exists (select 1 from information_schema.role_table_grants
                         where table_schema = 'app' and table_name in ('relay_config', 'sos_relay_outbox', 'phone_verifications')
                           and grantee in ('anon', 'authenticated')),
            'F7 tables privées du relais : aucun droit client');

-- =============================================================================
-- H — Règles du LOT 15 posées sur les nouvelles tables publiques du lot
-- =============================================================================
select t.ok((select count(distinct tablename) from pg_policies
              where schemaname = 'public' and policyname = 'mfa_required'
                and tablename in ('sos_notes', 'parent_phones', 'child_phones', 'sos_photos')) = 4,
            'H1 double authentification (mfa_required) sur sos_notes, parent_phones, child_phones, sos_photos');
select t.ok((select count(distinct c.relname) from pg_trigger g join pg_class c on c.oid = g.tgrelid
              where g.tgname = 'zz_family_consistency' and c.relname in ('sos_notes', 'child_phones', 'sos_photos')) = 3,
            'H2 garde de cohérence famille ↔ enfant ↔ appareil (zz_family_consistency) sur sos_notes, child_phones, sos_photos');
select t.ok((select count(*) from public.audit_log where action = 'child_phone.set') >= 1,
            'H3 journal : numéro de l''enfant enregistré (jamais le numéro lui-même)');
select t.ok(not exists (select 1 from public.audit_log where action like 'child_phone.%' and detail::text ~ '\+33'),
            'H3 … le journal ne contient jamais le numéro');

-- =============================================================================
-- I — Textes en vigueur exigés (attestation versionnée), pays tiers refusés,
--     « prévenus » seulement par un canal encore prêt
-- =============================================================================
select t.act(:'PA', false); set role authenticated;
select t.ok((public.parent_phone_add('+2693212345', 'Comores') ->> 'error') = 'country_not_allowed', 'I1 +269 (Comores, pays tiers) refusé');
select t.ok((public.parent_phone_add('+687751234', 'Nouméa') ->> 'error') = 'country_not_allowed', 'I1 +687 (Nouvelle-Calédonie, hors UE) refusé');
select t.ok((public.parent_phone_add('+689871234', 'Papeete') ->> 'error') = 'country_not_allowed', 'I1 +689 (Polynésie, hors UE) refusé');
reset role;
select t.ok(app.relay_phone_allowed('+262639123456') and app.relay_phone_allowed('+596696123456'),
            'I1 régions d''outre-mer (+262 Réunion / Mayotte, +596 Martinique) acceptées');

-- Attestation d'une version ANTÉRIEURE des textes : plus valable.
update app.relay_config set function_url = 'https://relais.exemple.fr/sos-relay', enabled = true,
       sms_ready = true, whatsapp_ready = false, episode_cap = 10, daily_cap = 500, sos_reserve = 10;
update public.parent_phones set sms_enabled = true where id = :'ph1';
update public.sos_events set status = 'resolved', ended_at = now() where device_id = :'dt' and status::text <> 'resolved';
delete from public.consents where child_id = :'tom';
insert into public.consents (family_id, child_id, purpose, basis, granted, version, source) values
  (:'fd', :'tom', 'parental_authority', 'parental_authority', true, '2026-12-01', 'rpc'),
  (:'fd', :'tom', 'child_informed',     'parental_authority', true, '2026-12-01', 'rpc');
select t.ok(not app.has_parental_attestation(:'tom'), 'I2 attestation sur une version antérieure des textes : plus valable');
select t.act(:'PA', false); set role authenticated;
do $$ begin
  perform public.pairing_start((select family_id from public.children where display_name = 'Tom' and family_id in
                                  (select family_id from public.memberships where user_id = (select auth.uid())) limit 1),
                               (select id from public.children where display_name = 'Tom' and family_id in
                                  (select family_id from public.memberships where user_id = (select auth.uid())) limit 1));
  raise exception 'pas_refuse';
exception when others then
  if sqlerrm <> 'attestation_required' then raise; end if;
end $$;
select t.ok(true, 'I2 nouvel appairage refusé tant que les textes en vigueur ne sont pas attestés (attestation_required)');
select t.ok((public.parent_phone_update(:'ph1', p_sms => true) ->> 'error') = 'terms_required',
            'I2 activer le SMS exige les textes en vigueur (terms_required)');
select t.ok((public.sos_relay_overview() ->> 'terms_ok')::boolean is false, 'I2 la console sait que les textes sont à accepter');
reset role;
select gen_random_uuid() as sos3 \gset
select t.act(:'ATM', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos3', :'fd', :'tom', :'dt', 'active');
reset role;
select t.ok(not exists (select 1 from app.sos_relay_outbox where sos_id = :'sos3'),
            'I2 SOS d''un enfant non attesté en version courante : aucun SMS / WhatsApp');
select t.ok(exists (select 1 from public.parent_alerts a where a.type = 'sos' and a.source_id = :'sos3'),
            'I2 … mais l''alerte « sos » des parents (console, notification) est bien créée');
-- L'appareil déjà appairé continue de collecter : une vraie écriture de l'enfant passe.
select t.act(:'ATM', true); set role authenticated;
insert into public.usage_daily (family_id, child_id, device_id, day, package_name, total_foreground_ms)
values (:'fd', :'tom', :'dt', current_date, 'fr.exemple.jeu-i2', 1000);
-- Ce que l'enfant lit : aucun SMS annoncé (même prédicat que l'envoi).
select (public.sos_call_contacts() -> 'channels' ->> 'sms') as ch_sms_old \gset
reset role;
select t.ok(exists (select 1 from public.usage_daily where device_id = :'dt' and package_name = 'fr.exemple.jeu-i2'),
            'I2 l''appareil déjà appairé continue d''envoyer ses relevés (temps d''écran)');
select t.ok(:'ch_sms_old' = 'false', 'I2 l''enfant ne lit pas « SMS » tant que le relais n''enverrait rien');
-- Côté parent : rien d'activé, aucun appel au prestataire avant l'acceptation des textes.
select t.act(:'PA', false); set role authenticated;
select public.parent_phone_add('+33639980077', 'Papi') as add_old \gset
reset role;
select t.ok((:'add_old'::jsonb ->> 'error') = 'terms_required' and (:'add_old'::jsonb ->> 'id') is not null,
            'I2 numéro enregistré, mais aucun code envoyé (terms_required)');
select t.ok(not (select sms_enabled from public.parent_phones where id = (:'add_old'::jsonb ->> 'id')::uuid)
            and not exists (select 1 from app.sos_relay_outbox o where o.phone_id = (:'add_old'::jsonb ->> 'id')::uuid),
            'I2 … SMS non activé, aucun message en file pour ce numéro');
select t.act(:'PA', false); set role authenticated;
select t.ok((public.sos_relay_test(:'ph1', 'sms') ->> 'error') = 'terms_required', 'I2 « Envoyer un test » refusé (terms_required)');
reset role;
-- Enfant dont la supervision est terminée (18 ans) : ne bloque pas les canaux.
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Max', 'teen') returning id as max \gset
delete from public.consents where child_id = :'max';
update public.children set supervision_ended_at = now() where id = :'max';
select t.ok(not app.relay_terms_ok(:'PA') and app.relay_terms_ok(gen_random_uuid()),
            'I2 relay_terms_ok : faux tant que Tom n''est pas ré-attesté ; vrai sans aucun enfant');

-- Ré-attestation sur les textes en vigueur : tout revient.
select t.act(:'PA', false); set role authenticated;
select public.child_attest(:'tom', jsonb_build_object('parental_authority', true, 'child_informed', true,
                                                      'version', app.legal_version())) \g /dev/null
select t.ok(app.has_parental_attestation(:'tom'), 'I3 ré-attestation sur les textes en vigueur : valable');
select t.ok((public.sos_relay_overview() ->> 'terms_ok')::boolean,
            'I3 la console n''affiche plus « textes à accepter » pour Tom');
select t.ok((public.sos_relay_test(:'ph1', 'sms') ->> 'error') is distinct from 'terms_required', 'I3 « Envoyer un test » de nouveau possible');
reset role;
select t.ok(app.relay_terms_ok(:'PA'), 'I3 enfant à la supervision terminée (Max, non attesté) : ne bloque pas les canaux');
update public.children set supervision_ended_at = null where id = :'max';
select t.ok(not app.relay_terms_ok(:'PA'), 'I3 … mais un enfant encore supervisé non attesté les bloque');
delete from public.children where id = :'max';
select t.act(:'ATM', true); set role authenticated;
select (public.sos_call_contacts() -> 'channels' ->> 'sms') as ch_sms_new \gset
reset role;
select t.ok(:'ch_sms_new' = 'true', 'I3 l''enfant lit de nouveau « SMS » (le relais enverrait)');
delete from public.parent_phones where id = (:'add_old'::jsonb ->> 'id')::uuid;
select t.ok(app.relay_enqueue(:'sos3', 'sos') >= 1, 'I3 SOS relayé de nouveau une fois les textes acceptés');

-- « Prévenus » : un envoi en attente sur un canal qui n'est PLUS prêt ne compte pas.
update app.sos_relay_outbox set status = 'pending', request_id = null where sos_id = :'sos3';
update app.relay_config set sms_ready = false, whatsapp_ready = false;
select t.act(:'ATM', true); set role authenticated;
select (public.sos_delivery_state(:'sos3') ->> 'can_notify') as can3 \gset
reset role;
select t.ok(:'can3' is distinct from 'true', 'I4 canal coupé : l''enfant n''est pas dit « prévenu » par un SMS qui ne partira pas');
update app.relay_config set sms_ready = true;
select t.act(:'ATM', true); set role authenticated;
select (public.sos_delivery_state(:'sos3') ->> 'can_notify') as can4 \gset
reset role;
select t.ok(:'can4' = 'true', 'I4 canal prêt : un SMS en cours compte');
update app.sos_relay_outbox set status = 'failed' where sos_id = :'sos3' and status in ('pending', 'sending');
update public.sos_events set status = 'resolved', ended_at = now() where id = :'sos3';

-- --- Nettoyage ------------------------------------------------------------------------
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.sos_events,public.sos_notes,public.parent_alerts,public.parent_alert_reads,app.push_outbox,public.parent_phones,public.child_phones,app.phone_verifications,app.sos_relay_outbox,public.sos_photos,app.sos_photo_blobs,app.relay_attempts,public.usage_daily,public.consents}'
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id in (:'fd', :'fm');
delete from auth.users where id in (:'PA', :'PA2', :'PB', :'AL', :'ATM', :'AZ');
-- Essais d'envoi : volontairement sans cascade (plafonds) ; le banc les retire lui-même.
delete from app.relay_attempts where user_id in (:'PA', :'PA2', :'PB');
update app.relay_config set function_url = null, sms_ready = false, whatsapp_ready = false, probe_request_id = null,
       probed_at = null, console_url = null;
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'PA', :'PA2', :'PB', :'AL', :'ATM', :'AZ', :'fd', :'fm', :'lea', :'tom', :'zoe', :'dl', :'dt', :'dz']::uuid[]) \gset
select t.ok(:'restes' = '',
            'L20 nettoyage : plus aucune ligne des tables écrites par le fichier ne référence ses familles, enfants, appareils et comptes'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
