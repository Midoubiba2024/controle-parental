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
select t.ok(jsonb_array_length(app.sos_notes_export_child(:'lea')) = 3, 'A12 export RGPD : les messages de l''enfant y figurent');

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
-- Contacts « Appeler » : numéros montrés à l'enfant, même non vérifiés.
select t.ok((public.sos_call_contacts() -> 'contacts' -> 0 ->> 'phone') = '+33639980001'
            and (public.sos_call_contacts() -> 'contacts' -> 0 ->> 'label') = 'Papa',
            'B9 l''appareil de Léa reçoit le numéro de « Papa » pour le bouton « Appeler »');
reset role;
select t.act(:'AZ', true); set role authenticated;
select t.ok(jsonb_array_length(public.sos_call_contacts() -> 'contacts') = 0, 'B9 un enfant d''une autre famille ne reçoit aucun numéro');
reset role;
select t.act(:'PA', false); set role authenticated;
select public.parent_phone_update(:'ph1', null, null, null, false) \g /dev/null
reset role;
select t.act(:'AL', true); set role authenticated;
select t.ok(jsonb_array_length(public.sos_call_contacts() -> 'contacts') = 0, 'B10 numéro retiré de l''appareil quand le parent ne veut plus le montrer');
reset role;
select t.act(:'PA', false); set role authenticated;
select public.parent_phone_update(:'ph1', null, null, null, true) \g /dev/null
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
select t.ok((select pending_code is null from app.phone_verifications where phone_id = :'ph1'),
            'C7 code accepté par le prestataire : plus de code en clair en base');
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
-- G — Photos jointes au SOS (règle n° 1, exception §2 bis) : bucket privé, RLS,
--     3 au plus, 30 jours, RGPD. Le SOS ne les attend jamais (envoi séparé).
-- =============================================================================
select t.ok((select not public and allowed_mime_types = array['image/jpeg'] and file_size_limit = 2097152
               from storage.buckets where id = 'sos-photos'),
            'G0 bucket sos-photos PRIVÉ, JPEG seulement, 2 Mo au plus');
select gen_random_uuid() as sos7 \gset
select gen_random_uuid() as ph_a \gset
select gen_random_uuid() as ph_b \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (id, family_id, child_id, device_id, status) values (:'sos7', :'fd', :'lea', :'dl', 'active');
select public.sos_photo_register(:'ph_a', :'sos7', 120000, 1600, 1200) ->> 'path' as path_a \gset
select t.ok(:'path_a' = :'fd' || '/' || :'sos7' || '/' || :'ph_a' || '.jpg', 'G1 photo enregistrée par l''appareil de l''enfant, chemin {famille}/{sos}/{photo}.jpg');
select t.ok((public.sos_photo_register(:'ph_a', :'sos7', 120000) ->> 'path') = :'path_a', 'G1 rejeu (file hors ligne) : même photo, aucun doublon');
select t.ok((public.sos_photo_uploaded(:'ph_a') ->> 'error') = 'not_uploaded', 'G2 pas visible tant que le fichier n''est pas déposé');
-- Dépôt : seulement à son chemin enregistré, une seule fois.
insert into storage.objects (bucket_id, name) values ('sos-photos', :'path_a');
select t.err($$insert into storage.objects (bucket_id, name) values ('sos-photos', '$$ || :'fd' || $$/$$ || :'sos7' || $$/autre.jpg')$$,
             'row-level security', 'G3 aucun dépôt hors d''une photo enregistrée');
select t.ok((public.sos_photo_uploaded(:'ph_a') ->> 'state') = 'ready', 'G4 fichier déposé : photo prête');
select t.err($$insert into storage.objects (bucket_id, name) values ('sos-photos', '$$ || :'path_a' || $$')$$,
             'row-level security|duplicate', 'G4 aucun second dépôt au même chemin');
select t.ok((select count(*) from storage.objects where bucket_id = 'sos-photos') = 0, 'G5 l''enfant ne relit pas les photos (lecture réservée aux parents)');
select t.ok((select count(*) from public.sos_photos) = 0, 'G5 ni leurs métadonnées');
select public.sos_photo_register(:'ph_b', :'sos7', 90000) \g /dev/null
select public.sos_photo_register(gen_random_uuid(), :'sos7', 90000) \g /dev/null
select t.ok((public.sos_photo_register(gen_random_uuid(), :'sos7', 90000) ->> 'error') = 'too_many', 'G6 trois photos au plus par SOS');
select t.ok((public.sos_photo_register(gen_random_uuid(), :'sos7', 3000000) ->> 'error') in ('invalid', 'too_many'), 'G6 photo trop lourde refusée');
reset role;
select t.act(:'ATM', true); set role authenticated;
select t.ok((public.sos_photo_register(gen_random_uuid(), :'sos7', 1000) ->> 'error') = 'not_allowed', 'G7 un autre enfant n''ajoute pas de photo au SOS de Léa');
select t.err($$insert into storage.objects (bucket_id, name) values ('sos-photos', '$$ || :'fd' || $$/$$ || :'sos7' || $$/$$ || :'ph_b' || $$.jpg')$$,
             'row-level security', 'G7 ni ne dépose le fichier d''une photo de Léa');
reset role;
select t.act(:'PA', false); set role authenticated;
select t.ok((select count(*) from storage.objects where bucket_id = 'sos-photos' and name = :'path_a') = 1
            and (select count(*) from public.sos_photos where sos_id = :'sos7' and state = 'ready') = 1,
            'G8 le parent de la famille lit la photo prête');
reset role;
select t.act(:'PB', false); set role authenticated;
select t.ok((select count(*) from storage.objects where bucket_id = 'sos-photos') = 0 and (select count(*) from public.sos_photos) = 0,
            'G8 un parent d''une autre famille ne lit rien');
update storage.objects set name = 'x' where bucket_id = 'sos-photos';   -- aucune règle de modification : sans effet
delete from storage.objects where bucket_id = 'sos-photos';             -- suppression réservée aux parents de la famille
reset role;
select t.ok((select name from storage.objects where bucket_id = 'sos-photos' and name = :'path_a') is not null, 'G8 photo intacte : ni modifiée ni supprimée par un parent d''une autre famille');
select t.ok((select (detail ->> 'photos')::int from public.parent_alerts where source_id = :'sos7' and type = 'sos') = 1,
            'G9 alerte « sos » : compteur de photos, jamais de nouvelle alerte');
select t.ok((select count(*) from app.sos_relay_outbox where sos_id = :'sos7' and kind = 'update') >= 1,
            'G10 photo prête : un message de relais l''annonce (à voir dans la console)');
update app.sos_relay_outbox set next_attempt_at = now() where sos_id = :'sos7' and kind = 'update' and status = 'pending';
select app.relay_dispatch(null, :'sos7', 10) \g /dev/null
select o.request_id as ph_req from app.sos_relay_outbox o where o.sos_id = :'sos7' and o.kind = 'update' and o.status = 'sending' limit 1 \gset
select t.ok(((t.relay_body(:'ph_req') ->> 'payload')::jsonb ->> 'photos')::int = 1
            and t.relay_body(:'ph_req')::text !~ '\.jpg',
            'G10 le relais porte le NOMBRE de photos, jamais la photo ni son chemin');
-- 30 jours : la photo et son fichier disparaissent ; la console reçoit le chemin à retirer.
update public.sos_photos set created_at = now() - interval '31 days' where id = :'ph_a';
select (app.run_sos_photo_retention() ->> 'sos_photos')::int as purged_ph \gset
select t.ok(:'purged_ph' >= 1 and not exists (select 1 from public.sos_photos where id = :'ph_a')
            and not exists (select 1 from storage.objects where name = :'path_a'),
            'G11 effacement automatique à 30 jours (ligne et fiche du fichier)');
select t.act(:'PA', false); set role authenticated;
select t.ok(public.sos_photos_purge_due() -> 'paths' ? :'path_a', 'G12 la console d''un parent reçoit le fichier à retirer par l''API Storage');
select t.ok(public.sos_photos_purged(array[:'path_a']) = 1, 'G12 puis la trace est oubliée');
reset role;
select t.act(:'PB', false); set role authenticated;
select t.ok(jsonb_array_length(public.sos_photos_purge_due() -> 'paths') = 0, 'G12 jamais les chemins d''une autre famille');
reset role;
select t.ok(jsonb_array_length(app.sos_photos_export_child(:'lea')) >= 1, 'G13 export RGPD : métadonnées des photos de l''enfant');
select t.act(:'PA', false); set role authenticated;
select jsonb_build_object('sos_notes', app.export_sos_notes(:'lea'), 'sos_photos', app.export_sos_photos(:'lea'),
                          'child_phones', app.export_child_phones(:'lea'), 'sos_relay', app.export_sos_relay(:'lea')) as exp \gset
reset role;
select t.ok(jsonb_array_length(:'exp'::jsonb -> 'sos_notes') >= 3 and jsonb_array_length(:'exp'::jsonb -> 'sos_photos') >= 1
            and jsonb_array_length(:'exp'::jsonb -> 'child_phones') = 1 and jsonb_array_length(:'exp'::jsonb -> 'sos_relay') >= 1
            and :'exp' !~ '\+33639980001' and :'exp' !~* 'https?://',
            'G14 parties d''export du LOT 20 (messages, photos, numéro de l''enfant, envois de ses SOS) — jamais le numéro d''un parent ni d''URL');
select t.act(:'PB', false); set role authenticated;
select t.ok(app.export_sos_notes(:'lea') = '[]'::jsonb and app.export_sos_photos(:'lea') = '[]'::jsonb
            and app.export_child_phones(:'lea') = '[]'::jsonb and app.export_sos_relay(:'lea') = '[]'::jsonb,
            'G14 un parent d''une autre famille n''exporte rien');
reset role;
-- Registre du LOT 17 (app.rgpd_export_parts) : les quatre clés y sont, et l'export complet les porte.
select (to_regclass('app.rgpd_export_parts') is not null) as registre \gset
\if :registre
select t.ok((select count(*) from app.rgpd_export_parts where key in ('sos_notes', 'sos_photos', 'child_phones', 'sos_relay')) = 4,
            'G15 clés du LOT 20 inscrites au registre des parties d''export');
select t.act(:'PA', false); set role authenticated;
select public.export_child_data(:'lea') as full_exp \gset
reset role;
select t.ok(:'full_exp'::jsonb ?& array['sos_notes', 'sos_photos', 'child_phones', 'sos_relay'], 'G15 export_child_data porte les clés du LOT 20');
\else
\echo '   (registre app.rgpd_export_parts absent — LOT 17 pas encore fusionné : G15 non joué)'
\endif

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
            and exists (select 1 from app.sos_photo_tombstones where path like :'fd' || '/' || :'sos7' || '/%'),
            'F5 effacement RGPD de l''enfant : messages, photos (fichiers à retirer tracés), relais de ses SOS et son numéro disparaissent');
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
select t.ok((select count(*) from public.audit_log where action = 'child_phone_set') >= 1,
            'H3 journal : numéro de l''enfant enregistré (jamais le numéro lui-même)');
select t.ok(not exists (select 1 from public.audit_log where action like 'child_phone%' and detail::text ~ '\+33'),
            'H3 … le journal ne contient jamais le numéro');

-- --- Nettoyage ------------------------------------------------------------------------
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.sos_events,public.sos_notes,public.parent_alerts,public.parent_alert_reads,app.push_outbox,public.parent_phones,public.child_phones,app.phone_verifications,app.sos_relay_outbox,public.sos_photos}'
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id in (:'fd', :'fm');
delete from auth.users where id in (:'PA', :'PA2', :'PB', :'AL', :'ATM', :'AZ');
delete from app.sos_photo_tombstones where path like :'fd' || '/%';
delete from storage.objects where bucket_id = 'sos-photos' and name like :'fd' || '/%';
update app.relay_config set function_url = null, sms_ready = false, whatsapp_ready = false, probe_request_id = null,
       probed_at = null, console_url = null;
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'PA', :'PA2', :'PB', :'AL', :'ATM', :'AZ', :'fd', :'fm', :'lea', :'tom', :'zoe', :'dl', :'dt', :'dz']::uuid[]) \gset
select t.ok(:'restes' = '',
            'L20 nettoyage : plus aucune ligne des tables écrites par le fichier ne référence ses familles, enfants, appareils et comptes'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
