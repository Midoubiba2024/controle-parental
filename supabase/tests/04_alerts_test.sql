-- =============================================================================
-- Tests LOT 14 — centre d'alertes, file d'envoi Web Push, état VRAI du SOS.
-- Lancé par run.sh après 01–03 (réutilise les outils du schéma t).
-- pg_net est un BOUCHON (stubs.sql) : les requêtes sont enregistrées dans
-- net.http_request_queue et les tests écrivent les réponses de l'Edge Function.
-- Données fictives : famille DURAND (Léa, Tom), famille MARTIN (Zoé).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PA  'bbbbbbbb-0000-0000-0000-000000000001'
\set PA2 'bbbbbbbb-0000-0000-0000-000000000002'
\set PB  'bbbbbbbb-0000-0000-0000-000000000003'
\set AL  'cccccccc-0000-0000-0000-000000000001'
\set ATM 'cccccccc-0000-0000-0000-000000000002'
\set AZ  'cccccccc-0000-0000-0000-000000000003'
\set VAPID 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U'
\set EP1 'https://fcm.googleapis.com/fcm/send/durand-parent-1'
\set EP2 'https://updates.push.services.mozilla.com/wpush/v2/durand-parent-2'
\set EP3 'https://web.push.apple.com/martin-parent'
\set K1 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM'
\set K2 'tBHItJI5svbpez7KI4CCXg'

-- Réponse simulée de l'Edge Function pour la requête pg_net d'une ligne de la file.
create or replace function t.respond(p_outbox uuid, p_status integer, p_content text, p_timed_out boolean default false)
returns void language sql as $$
  insert into net._http_response (id, status_code, content_type, content, timed_out)
  select o.request_id, p_status, 'application/json', p_content, p_timed_out
    from app.push_outbox o where o.id = p_outbox;
$$;
-- Signature attendue d'une requête enregistrée (même chaîne que la fonction).
create or replace function t.sig_ok(p_request bigint)
returns boolean language sql as $$
  with b as (select convert_from(q.body, 'UTF8')::jsonb as j from net.http_request_queue q where q.id = p_request)
  select (j ->> 'sig') = encode(extensions.hmac(
           concat_ws(E'\n', 'v1', j ->> 'ts', j ->> 'id', j ->> 'channel', j ->> 'endpoint', j ->> 'p256dh',
                     j ->> 'auth', j ->> 'ttl', j ->> 'urgency', j ->> 'topic', j ->> 'payload'),
           (select hmac_secret from app.push_config), 'sha256'), 'hex')
    from b;
$$;
grant execute on all functions in schema t to public;

insert into auth.users (id, email, is_anonymous) values
  (:'PA', 'parent@exemple.fr', false), (:'PA2', 'parent2@exemple.fr', false), (:'PB', 'autre@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true), (:'ATM', true), (:'AZ', true);

-- --- Familles, enfants, appareils (chemins légitimes) ----------------------------
select t.act(:'PA', false); set role authenticated;
select (public.create_family('Famille DURAND'))->>'id' as fd \gset
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Léa', 'preteen') returning id as lea \gset
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Tom', 'young_child') returning id as tom \gset
insert into public.memberships (family_id, user_id, role) values (:'fd', :'PA2', 'parent');
select (public.pairing_start(:'fd', :'lea'))->>'code' as code_l \gset
select (public.pairing_start(:'fd', :'tom'))->>'code' as code_t \gset
reset role;
select t.act(:'PB', false); set role authenticated;
select (public.create_family('Famille MARTIN'))->>'id' as fm \gset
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
select t.ok(:'dl' is not null and :'dt' is not null and :'dz' is not null, 'L14 mise en place : 3 appareils appairés');

-- =============================================================================
-- A — Configuration, abonnements, cloisonnement
-- =============================================================================
select t.ok((select char_length(hmac_secret) = 64 from app.push_config), 'A1 secret HMAC généré en base (64 hex), jamais commité');
select t.act(:'PA', false); set role authenticated;
select t.ok((public.alerts_capabilities() ->> 'push_ready') = 'false' and public.alerts_capabilities() -> 'vapid_public_key' = 'null'::jsonb,
            'A2 serveur non configuré : push_ready = false, aucune clé servie');
select t.ok((public.push_send_test(gen_random_uuid()) ->> 'error') = 'not_configured', 'A2 essai refusé tant que le serveur n''est pas configuré');
reset role;
select t.err($$select app.push_configure('http://exemple.fr/f', 'x')$$, 'adresse', 'A3 push_configure refuse une adresse non https');
select app.push_configure('https://projet-exemple.supabase.co/functions/v1/push-send', :'VAPID') \g /dev/null
select t.act(:'PA', false); set role authenticated;
select t.ok((public.alerts_capabilities() ->> 'push_ready') = 'true'
            and (public.alerts_capabilities() ->> 'vapid_public_key') = :'VAPID'
            and (public.alerts_capabilities() ->> 'email_available') = 'false',
            'A3 serveur configuré : push_ready, clé PUBLIQUE servie, e-mail indisponible');
select t.errstate($$select app.push_configure('https://x.fr/f', 'k')$$, '42501', 'A4 un parent ne peut pas appeler app.push_configure');
select t.errstate($$select hmac_secret from app.push_config$$, '42501', 'A4 un parent ne peut pas lire le secret');
select t.ok((public.push_subscribe('https://evil.exemple.fr/push', :'K1', :'K2', 'x') ->> 'error') = 'endpoint_not_allowed',
            'A5 adresse de push hors liste fermée refusée');
select t.ok((public.push_subscribe('https://fcm.googleapis.com.evil.fr/x/yyyyyyyy', :'K1', :'K2', 'x') ->> 'error') = 'endpoint_not_allowed',
            'A5 faux domaine fcm.googleapis.com.evil.fr refusé');
select t.ok((public.push_subscribe(:'EP1', 'court', :'K2', 'x') ->> 'error') = 'invalid_keys', 'A5 clés invalides refusées');
select (public.push_subscribe(:'EP1', :'K1', :'K2', 'Ordinateur · Chrome')) ->> 'id' as s1 \gset
select t.ok(:'s1' is not null, 'A6 le parent abonne son navigateur');
select t.ok((public.push_subscribe(:'EP1', :'K1', :'K2', 'Ordinateur · Chrome') ->> 'id') = :'s1', 'A6 réabonnement de la même adresse : même ligne');
select t.ok((select count(*) = 1 and bool_and(endpoint_hash = encode(extensions.digest(:'EP1', 'sha256'), 'hex')) from public.push_subscriptions_list()),
            'A6 liste : 1 appareil, reconnu par l''empreinte de son adresse');
reset role;
select t.act(:'PA2', false); set role authenticated;
select (public.push_subscribe(:'EP2', :'K1', :'K2', 'iPhone')) ->> 'id' as s2 \gset
select t.ok((select count(*) = 1 from public.push_subscriptions_list()), 'A7 le second parent ne voit que SON abonnement');
reset role;
select t.act(:'PB', false); set role authenticated;
select (public.push_subscribe(:'EP3', :'K1', :'K2', 'iPhone')) ->> 'id' as s3 \gset
reset role;
-- Appareil enfant : ni abonnement, ni lecture, ni préférences.
select t.act(:'AL', true); set role authenticated;
select t.ok((public.push_subscribe('https://fcm.googleapis.com/fcm/send/enfant', :'K1', :'K2', 'x') ->> 'error') = 'forbidden',
            'A8 un appareil enfant ne peut pas s''abonner');
select t.ok((select count(*) = 0 from public.push_subscriptions_list()), 'A8 un appareil enfant ne liste aucun abonnement');
select t.errstate($$select * from app.push_subscriptions$$, '42501', 'A8 un appareil enfant ne peut pas lire app.push_subscriptions');
select t.errstate($$select * from app.push_outbox$$, '42501', 'A8 un appareil enfant ne peut pas lire la file d''envoi');
select t.ok((public.alerts_capabilities() ->> 'push_ready') = 'false', 'A8 un appareil enfant ne reçoit aucune capacité');
select t.errstate(format($$insert into public.alert_preferences (user_id, alert_type, push_enabled) values (%L, 'request', false)$$, :'AL'),
                  '42501', 'A8 un appareil enfant ne peut pas écrire de préférences');
select t.ok(public.push_unsubscribe(:'s1'::uuid) is false, 'A8 un appareil enfant ne peut pas retirer l''abonnement d''un parent');
reset role;
select t.act(:'PB', false); set role authenticated;
select t.ok(public.push_unsubscribe(:'s1'::uuid) is false, 'A9 un parent d''une autre famille ne peut pas retirer cet abonnement');
select t.errstate($$select * from app.push_subscriptions$$, '42501', 'A9 un parent ne peut pas lire la table des abonnements (adresses, clés)');
reset role;

-- =============================================================================
-- B — SOS : alerte, envoi signé, état vrai, gardes
-- =============================================================================
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dl') returning id as sos1 \gset
select t.ok((select count(*) = 1 and bool_and(child_id = :'lea' and type = 'sos') from public.parent_alerts),
            'B1 transparence : l''appareil de Léa lit SON alerte SOS, et rien d''autre');
select public.sos_delivery_state(:'sos1') as st1 \gset
reset role;
select t.act(:'ATM', true); set role authenticated;
select t.ok((select count(*) = 0 from public.parent_alerts), 'B1 l''appareil de Tom ne lit pas les alertes de sa sœur');
reset role;
select t.act(:'AZ', true); set role authenticated;
select t.ok((select count(*) = 0 from public.parent_alerts), 'B1 l''appareil d''une autre famille ne lit rien');
reset role;
select t.ok((select count(*) = 1 from public.parent_alerts where family_id = :'fd' and type = 'sos' and severity = 'critical'
              and source_id = :'sos1' and child_id = :'lea'), 'B1 SOS → une alerte critique pour la famille DURAND');
select id as al1 from public.parent_alerts where source_id = :'sos1' \gset
select t.ok((select count(*) = 0 from public.parent_alerts where family_id = :'fm'), 'B1 aucune alerte pour la famille MARTIN');
select t.ok((select count(*) = 2 and count(distinct user_id) = 2 and bool_and(status = 'sending' and urgency = 'high')
               from app.push_outbox where alert_id = :'al1'), 'B2 file : une notification par abonnement des 2 parents DURAND, partie');
select t.ok(not exists (select 1 from app.push_outbox where user_id = :'PB'), 'B2 rien n''est envoyé au parent MARTIN');
select t.ok((select count(*) = 2 and bool_and(t.sig_ok(q.id)) and bool_and(q.url = 'https://projet-exemple.supabase.co/functions/v1/push-send')
               from net.http_request_queue q), 'B3 deux requêtes pg_net, signature HMAC valide');
select t.ok((select bool_and((convert_from(q.body, 'UTF8')::jsonb ->> 'payload')::jsonb ?& array['type','child_name','alert_id']
                         and not (convert_from(q.body, 'UTF8')::jsonb ->> 'payload')::jsonb ?| array['latitude','longitude','lat','lng','detail','category','message'])
               from net.http_request_queue q), 'B3 message poussé sobre : type et prénom, ni position ni détail');
select t.ok((convert_from((select body from net.http_request_queue order by id limit 1), 'UTF8')::jsonb ->> 'payload')::jsonb ->> 'child_name' = 'Léa',
            'B3 le prénom accentué traverse la sérialisation intact');
select t.ok((:'st1'::jsonb ->> 'status') = 'active' and (:'st1'::jsonb -> 'notified_at') = 'null'::jsonb and (:'st1'::jsonb ->> 'can_notify') = 'true',
            'B4 état vu par l''enfant : SOS enregistré, PAS encore notifié, un parent est joignable');

-- RLS du centre d'alertes.
select t.act(:'PA', false); set role authenticated;
select t.ok((select count(*) = 1 from public.parent_alerts) and public.alerts_unread_count(:'fd') = 1, 'B5 le parent DURAND voit l''alerte (1 non lue)');
select t.errstate(format($$update public.parent_alerts set push_state = 'sent' where id = %L$$, :'al1'), '42501', 'B5 un parent ne peut pas modifier une alerte');
select t.errstate(format($$insert into public.parent_alerts (family_id, type, severity) values (%L, 'sos', 'critical')$$, :'fd'), '42501', 'B5 un parent ne peut pas créer une alerte');
select t.errstate(format($$update public.sos_events set notified_at = now() where id = %L$$, :'sos1'), '42501', 'B5 un parent ne peut pas poser notified_at en direct');
reset role;
select t.act(:'PB', false); set role authenticated;
select t.ok((select count(*) = 0 from public.parent_alerts) and public.alerts_unread_count(:'fd') = 0, 'B6 le parent MARTIN ne voit rien de la famille DURAND');
select t.ok(public.alerts_mark_read(array[:'al1'::uuid]) = 0, 'B6 le parent MARTIN ne peut pas marquer lue une alerte DURAND');
select t.ok((public.sos_mark_seen(:'sos1') ->> 'error') = 'not_found', 'B6 le parent MARTIN ne peut pas marquer « vu » le SOS de Léa');
select t.ok((public.sos_delivery_state(:'sos1') ->> 'error') = 'not_found', 'B6 le parent MARTIN ne lit pas l''état du SOS de Léa');
reset role;

-- L'appareil ne peut rien falsifier.
select t.act(:'AL', true); set role authenticated;
select t.errstate(format($$update public.sos_events set notified_at = now() where id = %L$$, :'sos1'), '42501', 'B7 l''enfant ne peut pas poser notified_at');
select t.errstate(format($$update public.sos_events set seen_at = now() where id = %L$$, :'sos1'), '42501', 'B7 l''enfant ne peut pas poser seen_at');
select t.errstate(format($$update public.sos_events set ack_shown_at = now() where id = %L$$, :'sos1'), '42501', 'B7 l''enfant ne peut pas poser ack_shown_at en direct');
select t.errstate(format($$insert into public.sos_events (family_id, child_id, device_id, notified_at) values (%L, %L, %L, now())$$, :'fd', :'lea', :'dl'),
                  '42501', 'B7 l''enfant ne peut pas créer un SOS déjà « notifié »');
select t.ok(public.sos_ack_shown(:'sos1') is false, 'B7 « Aide en route affichée » refusé tant qu''aucun parent n''a répondu');
select t.ok((public.sos_mark_seen(:'sos1') ->> 'error') in ('forbidden', 'not_found'), 'B7 l''enfant ne peut pas marquer son SOS « vu »');
reset role;
select t.act(:'AZ', true); set role authenticated;
select t.ok((public.sos_delivery_state(:'sos1') ->> 'error') = 'not_found', 'B7 un appareil d''une autre famille ne lit pas l''état du SOS');
reset role;

-- La fonction répond : une notification acceptée → notified_at (par le serveur).
select id as o1 from app.push_outbox where alert_id = :'al1' and user_id = :'PA' \gset
select id as o2 from app.push_outbox where alert_id = :'al1' and user_id = :'PA2' \gset
select t.respond(:'o1', 200, '{"outcome":"sent","push_status":201}');
select t.act(:'AL', true); set role authenticated;
select public.sos_delivery_state(:'sos1') as st2 \gset
reset role;
select t.ok((:'st2'::jsonb ->> 'notified_at') is not null and (:'st2'::jsonb -> 'seen_at') = 'null'::jsonb,
            'B8 après acceptation par le service de push : l''enfant lit notified_at (posé par le serveur)');
select t.ok((select push_state = 'sent' and push_sent = 1 and push_targets = 2 and first_notified_at is not null from public.parent_alerts where id = :'al1'),
            'B8 état de livraison visible sur l''alerte : 1 envoyée sur 2');
select t.ok((select last_success_at is not null from app.push_subscriptions where id = :'s1'), 'B8 dernier succès noté sur l''abonnement');

-- Un parent voit, puis répond ; l'enfant accuse l'affichage.
select t.act(:'PA', false); set role authenticated;
select t.ok((public.sos_mark_seen(:'sos1') ->> 'seen_at') is not null, 'B9 le parent a vu le SOS : seen_at posé');
select t.ok(public.alerts_unread_count(:'fd') = 0, 'B9 … et l''alerte est lue pour lui');
update public.sos_events set status = 'acked', acked_by = :'PA', acked_at = now() where id = :'sos1';
reset role;
select t.act(:'PA2', false); set role authenticated;
select t.ok(public.alerts_unread_count(:'fd') = 1, 'B9 lu / non lu est PAR PARENT : toujours non lue pour le second parent');
reset role;
-- Seconde réponse APRÈS l'accusé du parent : la mise à jour serveur ne doit pas être refusée.
select t.respond(:'o2', 200, '{"outcome":"sent","push_status":201}');
select t.act(:'AL', true); set role authenticated;
select public.sos_delivery_state(:'sos1') as st3 \gset
select t.ok((:'st3'::jsonb ->> 'status') = 'acked' and (:'st3'::jsonb ->> 'acked_at') is not null, 'B10 l''enfant lit « Aide en route »');
select t.ok(public.sos_ack_shown(:'sos1') is true and public.sos_ack_shown(:'sos1') is false, 'B10 l''appli enfant signale l''affichage (une seule fois)');
update public.sos_events set status = 'resolved', ended_at = now() where id = :'sos1';
reset role;
select t.ok((select ack_shown_at is not null and status = 'resolved' from public.sos_events where id = :'sos1'),
            'B10 ack_shown_at posé ; l''enfant peut toujours clore son SOS');
select app.push_collect(null, null) \g /dev/null
select t.ok((select push_sent = 2 from public.parent_alerts where id = :'al1'), 'B10 seconde livraison comptée (2 sur 2)');
select t.act(:'AZ', true); set role authenticated;
select t.ok(public.sos_ack_shown(:'sos1') is false, 'B10 un autre appareil ne peut pas signaler l''affichage');
reset role;

-- « Aide en route » sans passage par « vu » : seen_at suit acked_at.
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dl') returning id as sos2 \gset
reset role;
select t.act(:'PA', false); set role authenticated;
update public.sos_events set status = 'acked', acked_by = :'PA', acked_at = now() where id = :'sos2';
reset role;
select t.ok((select seen_at = acked_at and seen_by = :'PA' from public.sos_events where id = :'sos2'), 'B11 « Aide en route » vaut « vu »');

-- =============================================================================
-- C — File : reprise, abonnement expiré, abandon, péremption, serveur non prêt
-- =============================================================================
select id as al2 from public.parent_alerts where source_id = :'sos2' \gset
select id as o3 from app.push_outbox where alert_id = :'al2' and user_id = :'PA' \gset
select id as o4 from app.push_outbox where alert_id = :'al2' and user_id = :'PA2' \gset
-- C1 : délai dépassé → reprise avec délai, puis nouvel envoi.
select t.respond(:'o3', null, null, true);
select app.push_collect(:'al2', null) \g /dev/null
select t.ok((select status = 'pending' and attempts = 1 and next_attempt_at > now() and last_error = 'timeout' from app.push_outbox where id = :'o3'),
            'C1 délai dépassé → remise en attente avec délai');
select t.ok(app.push_dispatch(:'al2', null, 10) = 0, 'C1 pas de nouvel envoi avant l''échéance');
update app.push_outbox set next_attempt_at = now() - interval '1 second' where id = :'o3';
select t.ok(app.push_dispatch(:'al2', null, 10) = 1, 'C1 à l''échéance → nouvelle requête');
select t.ok((select attempts = 2 and status = 'sending' from app.push_outbox where id = :'o3'), 'C1 … comptée comme tentative 2');
-- C2 : signature refusée par la fonction (401) → reprise, rien n'est marqué envoyé.
select t.respond(:'o3', 401, '{"error":"bad_signature"}');
select app.push_collect(:'al2', null) \g /dev/null
select t.ok((select status = 'pending' and last_error = 'function_http_401' from app.push_outbox where id = :'o3')
            and (select notified_at is null from public.sos_events where id = :'sos2'),
            'C2 signature refusée (401) → reprise ; le SOS n''est PAS marqué notifié');
-- C3 : abonnement expiré → désactivé, ligne close.
select t.respond(:'o4', 200, '{"outcome":"gone","push_status":410}');
select app.push_collect(:'al2', null) \g /dev/null
select t.ok((select status = 'gone' from app.push_outbox where id = :'o4')
            and (select disabled_at is not null and disabled_reason = 'gone' from app.push_subscriptions where id = :'s2'),
            'C3 abonnement expiré (410) → abonnement désactivé');
select t.act(:'PA2', false); set role authenticated;
select t.ok((select disabled_at is not null from public.push_subscriptions_list()), 'C3 le parent voit que cet appareil ne reçoit plus les alertes');
reset role;
-- C4 : requête perdue (aucune réponse) → reprise.
update app.push_outbox set next_attempt_at = now() - interval '1 second' where id = :'o3';
select app.push_dispatch(:'al2', null, 10) \g /dev/null
update app.push_outbox set requested_at = now() - interval '2 minutes' where id = :'o3';
select app.push_collect(:'al2', null) \g /dev/null
select t.ok((select status = 'pending' and last_error = 'no_response' and attempts = 3 from app.push_outbox where id = :'o3'),
            'C4 aucune réponse pg_net après 45 s → reprise (jamais perdu en silence)');
-- C5 : un SOS n'est jamais abandonné avant sa péremption (panne prolongée de la fonction).
update app.push_outbox set attempts = max_attempts - 1, next_attempt_at = now() - interval '1 second' where id = :'o3';
select app.push_dispatch(:'al2', null, 10) \g /dev/null
select t.respond(:'o3', 200, '{"outcome":"retry","push_status":503}');
select app.push_collect(:'al2', null) \g /dev/null
select t.ok((select status = 'pending' and attempts >= max_attempts from app.push_outbox where id = :'o3'),
            'C5 SOS : toujours repris au-delà du nombre d''essais d''une alerte ordinaire');
update app.push_outbox set expires_at = now() - interval '1 second' where id = :'o3';
select app.push_tick() \g /dev/null
select t.ok((select status = 'expired' from app.push_outbox where id = :'o3')
            and (select push_state = 'failed' and push_sent = 0 from public.parent_alerts where id = :'al2')
            and (select notified_at is null from public.sos_events where id = :'sos2'),
            'C5 … abandonné seulement à péremption : alerte « échec », SOS jamais marqué notifié');
select t.act(:'AL', true); set role authenticated;
select t.ok((public.sos_delivery_state(:'sos2') -> 'notified_at') = 'null'::jsonb, 'C5 l''enfant lit toujours « non notifié »');
reset role;
-- C6 : refus définitif.
select t.act(:'PA2', false); set role authenticated;
select t.ok((public.push_subscribe(:'EP2', :'K1', :'K2', 'iPhone') ->> 'id') = :'s2', 'C6 le parent réactive son appareil (même ligne)');
reset role;
select t.ok((select disabled_at is null from app.push_subscriptions where id = :'s2'), 'C6 abonnement réactivé');
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dl') returning id as sos3 \gset
reset role;
select id as al3 from public.parent_alerts where source_id = :'sos3' \gset
select t.respond(o.id, 200, '{"outcome":"rejected","push_status":403}') from app.push_outbox o where o.alert_id = :'al3';
select app.push_collect(:'al3', null) \g /dev/null
select t.ok((select bool_and(status = 'failed' and last_error = 'rejected') from app.push_outbox where alert_id = :'al3')
            and (select push_state = 'failed' from public.parent_alerts where id = :'al3'), 'C6 refus définitif (403) → échec sans reprise');
-- C7 : serveur non prêt → la file attend, puis repart.
update app.push_config set push_enabled = false;
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dl') returning id as sos4 \gset
reset role;
select id as al4 from public.parent_alerts where source_id = :'sos4' \gset
select t.ok((select count(*) = 2 and bool_and(status = 'pending' and request_id is null) from app.push_outbox where alert_id = :'al4')
            and (select push_state = 'pending' from public.parent_alerts where id = :'al4'),
            'C7 serveur non prêt : le SOS est enregistré, les envois ATTENDENT dans la file');
update app.push_config set push_enabled = true;
select t.ok((app.push_tick() ->> 'dispatched')::int = 2, 'C7 la tâche planifiée reprend les envois dès que le serveur est prêt');
-- C8 : péremption.
update app.push_outbox set status = 'pending', expires_at = now() - interval '1 minute' where alert_id = :'al4';
select t.ok((app.push_tick() ->> 'expired')::int = 2, 'C8 envoi trop ancien → périmé');
select t.ok((select bool_and(status = 'expired') from app.push_outbox where alert_id = :'al4')
            and (select push_state = 'failed' from public.parent_alerts where id = :'al4'), 'C8 … plus jamais poussé, état « échec » visible');
-- C9 : un déclencheur d'alerte en panne ne bloque JAMAIS le SOS.
alter table app.push_outbox add constraint tmp_panne check (kind = 'test') not valid;
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dl') returning id as sos5 \gset
reset role;
alter table app.push_outbox drop constraint tmp_panne;
select t.ok(exists (select 1 from public.sos_events where id = :'sos5')
            and exists (select 1 from public.parent_alerts where source_id = :'sos5')
            and exists (select 1 from app.alert_errors where source = 'alert_fanout'),
            'C9 panne de la file : le SOS et son alerte existent quand même, l''erreur est consignée');
update public.parent_alerts set created_at = now() - interval '30 seconds' where source_id = :'sos5' and type = 'sos';
select app.push_tick() \g /dev/null
select t.ok((select count(*) = 2 from app.push_outbox o join public.parent_alerts a on a.id = o.alert_id where a.source_id = :'sos5')
            and (select push_state in ('pending', 'sent') from public.parent_alerts where source_id = :'sos5' and type = 'sos'),
            'C9 … et la tâche planifiée réinscrit l''alerte en file une fois la panne passée');
-- C10 : notification d'essai.
select t.act(:'PA', false); set role authenticated;
select (public.push_send_test(:'s1')) ->> 'id' as tst \gset
select t.ok(:'tst' is not null and (public.push_test_status(:'tst') ->> 'status') = 'sending', 'C10 notification d''essai partie');
select t.ok((public.push_send_test(:'s2') ->> 'error') = 'subscription_not_found', 'C10 pas d''essai vers l''abonnement d''un autre parent');
reset role;
select t.ok((select (convert_from(q.body, 'UTF8')::jsonb ->> 'payload')::jsonb ->> 'kind' = 'test' and t.sig_ok(q.id)
               from net.http_request_queue q order by q.id desc limit 1), 'C10 essai : message « test », signé');
select t.respond(:'tst', 200, '{"outcome":"sent","push_status":201}');
select t.act(:'PA', false); set role authenticated;
select t.ok((public.push_test_status(:'tst') ->> 'status') = 'sent', 'C10 essai confirmé « envoyé »');
select public.push_send_test(:'s1') \g /dev/null
select public.push_send_test(:'s1') \g /dev/null
select public.push_send_test(:'s1') \g /dev/null
select public.push_send_test(:'s1') \g /dev/null
select t.ok((public.push_send_test(:'s1') ->> 'error') = 'rate_limited', 'C10 essais limités à 5 par 10 minutes');
reset role;
select id as tst2 from app.push_outbox where kind = 'test' and status = 'sending' order by created_at desc limit 1 \gset
update app.push_outbox set attempts = max_attempts where id = :'tst2';
select t.respond(:'tst2', 200, '{"outcome":"retry","push_status":503}');
select app.push_collect(null, :'tst2') \g /dev/null
select t.ok((select status = 'failed' from app.push_outbox where id = :'tst2'), 'C10 une notification d''essai n''est pas reprise au-delà de ses essais');
select t.act(:'PA', false); set role authenticated;
reset role;
select t.act(:'PB', false); set role authenticated;
select t.ok((public.push_test_status(:'tst') ->> 'error') = 'not_found', 'C10 un autre parent ne lit pas l''état de cet essai');
reset role;

-- =============================================================================
-- D — Autres déclencheurs, dédoublonnage, limitation, préférences
-- =============================================================================
create or replace function t.n_alerts(p_family uuid, p_type text) returns bigint language sql as
$$ select count(*) from public.parent_alerts where family_id = p_family and type = p_type $$;
grant execute on all functions in schema t to public;

-- D1 : zones.
select t.act(:'PA', false); set role authenticated;
insert into public.geofences (family_id, child_id, name, type, center_lat, center_lng, notify_enter, notify_exit)
  values (:'fd', :'lea', 'École', 'school', 48.85, 2.35, true, false) returning id as g1 \gset
reset role;
select t.act(:'AL', true); set role authenticated;
insert into public.geofence_events (family_id, child_id, device_id, geofence_id, geofence_name, transition) values (:'fd', :'lea', :'dl', :'g1', 'École', 'enter');
insert into public.geofence_events (family_id, child_id, device_id, geofence_id, geofence_name, transition) values (:'fd', :'lea', :'dl', :'g1', 'École', 'enter');
insert into public.geofence_events (family_id, child_id, device_id, geofence_id, geofence_name, transition) values (:'fd', :'lea', :'dl', :'g1', 'École', 'exit');
insert into public.geofence_events (family_id, child_id, device_id, geofence_id, geofence_name, transition) values (:'fd', :'lea', :'dl', :'g1', 'École', 'dwell');
reset role;
select t.ok(t.n_alerts(:'fd', 'zone_enter') = 1 and (select repeat_count = 2 and detail ->> 'zone' = 'École' from public.parent_alerts where family_id = :'fd' and type = 'zone_enter'),
            'D1 arrivée dans une zone → 1 alerte ; rebond dans les 5 min → dédoublonné (×2)');
select t.ok(t.n_alerts(:'fd', 'zone_exit') = 0, 'D1 sortie non demandée par le parent (notify_exit = false) et « dwell » → aucune alerte');
select t.ok((select count(*) from app.push_outbox o join public.parent_alerts a on a.id = o.alert_id where a.type = 'zone_enter') = 2,
            'D1 la répétition ne renvoie PAS de notification (2 = une par parent, une seule fois)');
select t.ok(not exists (select 1 from app.push_outbox o join public.parent_alerts a on a.id = o.alert_id
                         where a.type = 'zone_enter' and o.payload::text like '%École%'),
            'D1 le nom de la zone n''est PAS dans la notification');
select t.act(:'PA', false); set role authenticated;
insert into public.location_settings (family_id, child_id, geofence_alerts_enabled) values (:'fd', :'lea', false);
update public.geofences set notify_exit = true where id = :'g1';
reset role;
select t.act(:'AL', true); set role authenticated;
insert into public.geofence_events (family_id, child_id, device_id, geofence_id, geofence_name, transition) values (:'fd', :'lea', :'dl', :'g1', 'École', 'exit');
reset role;
select t.ok(t.n_alerts(:'fd', 'zone_exit') = 0, 'D1 « Alertes de zones » désactivées (0030) → aucune alerte');
select t.act(:'PA', false); set role authenticated;
update public.location_settings set geofence_alerts_enabled = true, enabled = true, mode = 'periodic' where child_id = :'lea';
reset role;
select t.act(:'AL', true); set role authenticated;
insert into public.geofence_events (family_id, child_id, device_id, geofence_id, geofence_name, transition, occurred_at)
  values (:'fd', :'lea', :'dl', :'g1', 'École', 'exit', now() - interval '3 hours');
reset role;
select t.ok((select push_state <> 'skipped' and occurred_at < now() - interval '2 hours'
               from public.parent_alerts where family_id = :'fd' and type = 'zone_exit'),
            'D1 sortie remontée 3 h après → alerte à la vraie heure, notifiée (l''heure du téléphone ne décide pas)');

-- D2 : demandes ; préférences ; limitation.
select t.act(:'PA2', false); set role authenticated;
insert into public.alert_preferences (user_id, alert_type, push_enabled) values (:'PA2', 'request', false);
select t.errstate(format($$insert into public.alert_preferences (user_id, alert_type, push_enabled) values (%L, 'sos', false)$$, :'PA2'),
                  '23514', 'D2 le SOS ne peut pas être coupé');
select t.errstate(format($$insert into public.alert_preferences (user_id, alert_type, push_enabled) values (%L, 'new_app', false)$$, :'PA'),
                  '42501', 'D2 un parent ne peut pas écrire les préférences d''un autre');
select t.errstate(format($$insert into public.alert_preferences (user_id, alert_type, email_enabled) values (%L, 'new_app', true)$$, :'PA2'),
                  '23514', 'D2 l''e-mail n''existe que pour le SOS');
reset role;
select t.act(:'AL', true); set role authenticated;
insert into public.requests (family_id, child_id, device_id, kind, payload) values (:'fd', :'lea', :'dl', 'extra_time', '{"minutes":15}');
reset role;
select t.ok(t.n_alerts(:'fd', 'request') = 1
            and (select count(*) = 1 and bool_and(o.user_id = :'PA') from app.push_outbox o join public.parent_alerts a on a.id = o.alert_id where a.type = 'request'),
            'D2 demande de l''enfant → alerte ; notification seulement au parent qui ne l''a pas coupée');
select t.act(:'PA', false); set role authenticated;
insert into public.requests (family_id, child_id, kind, payload, status) values (:'fd', :'lea', 'reward', '{"minutes":10}', 'pending');
reset role;
select t.ok(t.n_alerts(:'fd', 'request') = 1, 'D2 demande saisie par un parent → aucune alerte');
select t.act(:'AL', true); set role authenticated;
insert into public.requests (family_id, child_id, device_id, kind, payload) select :'fd', :'lea', :'dl', 'extra_time', '{"minutes":5}' from generate_series(1, 34);
reset role;
select t.ok(t.n_alerts(:'fd', 'request') = 30, 'D2 rafale de 35 demandes → 30 alertes au plus en 10 min');
select t.ok((select count(*) = 5 from public.parent_alerts where family_id = :'fd' and type = 'request' and push_state <> 'skipped')
            and (select count(*) = 25 from public.parent_alerts where family_id = :'fd' and type = 'request' and push_skip_reason = 'throttled'),
            'D2 seules les 5 premières sont notifiées, les suivantes sont créées sans notification');
select t.ok((select count(*) = 35 from public.requests where child_id = :'lea' and device_id is not null), 'D2 les 35 demandes d''origine restent en base');

-- D3 : batterie faible.
select t.act(:'AL', true); set role authenticated;
insert into public.safety_alerts (family_id, child_id, device_id, kind, battery_level) values (:'fd', :'lea', :'dl', 'low_battery', 12);
insert into public.safety_alerts (family_id, child_id, device_id, kind, battery_level) values (:'fd', :'lea', :'dl', 'low_battery', 9);
reset role;
select t.ok(t.n_alerts(:'fd', 'low_battery') = 1 and (select repeat_count = 2 and (detail ->> 'battery_level')::int = 9 from public.parent_alerts where family_id = :'fd' and type = 'low_battery'),
            'D3 batterie faible → 1 alerte, répétition dédoublonnée (niveau mis à jour)');

-- D4 : protection coupée.
select t.act(:'AL', true); set role authenticated;
insert into public.device_status (family_id, child_id, device_id, battery_level, perm_usage_access, perm_overlay, perm_notifications, perm_location, captured_at)
  values (:'fd', :'lea', :'dl', 80, true, true, true, true, now() - interval '3 minutes');
insert into public.device_status (family_id, child_id, device_id, battery_level, perm_usage_access, perm_overlay, perm_notifications, perm_location, captured_at)
  values (:'fd', :'lea', :'dl', 79, false, true, true, false, now() - interval '2 minutes');
insert into public.device_status (family_id, child_id, device_id, battery_level, perm_usage_access, perm_overlay, perm_notifications, perm_location, captured_at)
  values (:'fd', :'lea', :'dl', 78, false, true, true, false, now() - interval '1 minutes');
reset role;
select t.ok(t.n_alerts(:'fd', 'protection_off') = 1
            and (select detail -> 'protections' = '["perm_usage_access","perm_location"]'::jsonb and repeat_count = 1 from public.parent_alerts where family_id = :'fd' and type = 'protection_off'),
            'D4 autorisations retirées → 1 alerte sur la TRANSITION (pas à chaque relevé)');
select t.act(:'ATM', true); set role authenticated;
insert into public.device_status (family_id, child_id, device_id, battery_level, perm_usage_access, perm_overlay, perm_notifications, perm_location)
  values (:'fd', :'tom', :'dt', 50, true, true, true, false);
reset role;
select t.ok(t.n_alerts(:'fd', 'protection_off') = 1, 'D4 position refusée alors que le partage n''est pas demandé pour Tom → aucune alerte');
select t.act(:'PA', false); set role authenticated;
insert into public.filter_policy (family_id, child_id, enabled) values (:'fd', :'lea', true);
reset role;
select t.act(:'AL', true); set role authenticated;
insert into public.filter_status (family_id, child_id, device_id, vpn_active) values (:'fd', :'lea', :'dl', true);
update public.filter_status set vpn_active = false where device_id = :'dl';
reset role;
select t.ok((select count(*) = 1 from public.parent_alerts where family_id = :'fd' and type = 'protection_off' and detail -> 'protections' = '["filter_vpn"]'::jsonb),
            'D4 filtre Internet coupé (VPN actif → inactif) → alerte');

-- D5 : bien-être — catégorie et gravité seulement, préado / ado seulement.
insert into public.safety_settings (family_id, child_id, analysis_enabled) values (:'fd', :'lea', true), (:'fd', :'tom', true)
  on conflict (child_id) do update set analysis_enabled = true;
insert into public.safety_signals (family_id, child_id, device_id, category, severity, source_app)
  select :'fd', :'lea', :'dl', (enum_range(null::app.safety_category))[1], 'high', 'com.exemple.chat';
insert into public.safety_signals (family_id, child_id, device_id, category, severity)
  select :'fd', :'tom', :'dt', (enum_range(null::app.safety_category))[1], 'high';
select t.ok(t.n_alerts(:'fd', 'wellbeing') = 1
            and (select child_id = :'lea' and severity = 'critical'
                        and (select array_agg(k order by k) from jsonb_object_keys(detail) k) = array['category', 'severity']
                   from public.parent_alerts where family_id = :'fd' and type = 'wellbeing'),
            'D5 bien-être → alerte avec catégorie et gravité SEULEMENT ; jamais pour un jeune enfant');
select t.ok(not exists (select 1 from app.push_outbox o join public.parent_alerts a on a.id = o.alert_id
                         where a.type = 'wellbeing' and (o.payload ? 'category' or o.payload::text like '%exemple.chat%')),
            'D5 la notification de bien-être ne contient ni catégorie ni application');

-- D6 : nouvelle application après la liste de départ.
select t.act(:'AL', true); set role authenticated;
insert into public.app_inventory (family_id, child_id, device_id, package_name, app_label) values (:'fd', :'lea', :'dl', 'fr.exemple.depart1', 'Départ 1'), (:'fd', :'lea', :'dl', 'fr.exemple.depart2', 'Départ 2');
reset role;
select t.ok(t.n_alerts(:'fd', 'new_app') = 0, 'D6 liste de départ (juste après l''appairage) → aucune alerte');
update public.devices set enrolled_at = now() - interval '3 days' where id = :'dl';
update public.app_inventory set first_seen_at = now() - interval '3 days' where device_id = :'dl';
select t.act(:'AL', true); set role authenticated;
insert into public.app_inventory (family_id, child_id, device_id, package_name, app_label) values (:'fd', :'lea', :'dl', 'fr.exemple.jeu', 'Jeu Exemple');
insert into public.app_inventory (family_id, child_id, device_id, package_name, app_label) values (:'fd', :'lea', :'dl', 'fr.exemple.video', 'Vidéo Exemple');
insert into public.app_inventory (family_id, child_id, device_id, package_name, app_label, is_system) values (:'fd', :'lea', :'dl', 'com.android.systeme', 'Système', true);
reset role;
select t.ok(t.n_alerts(:'fd', 'new_app') = 1
            and (select detail -> 'apps' = '["Jeu Exemple","Vidéo Exemple"]'::jsonb and repeat_count = 2 from public.parent_alerts where family_id = :'fd' and type = 'new_app'),
            'D6 nouvelles applications → 1 alerte regroupée (noms dans la console) ; système ignoré');

-- D7 : appareil silencieux (tâche planifiée).
select t.ok(app.alerts_scan_silent_devices() = 0, 'D7 appareils récents → aucun silence');
update public.device_status set created_at = now() - interval '30 hours' where device_id = :'dl';
select t.ok(app.alerts_scan_silent_devices() = 1 and t.n_alerts(:'fd', 'device_silent') = 1 and t.n_alerts(:'fm', 'device_silent') = 0,
            'D7 aucun relevé depuis 30 h → 1 alerte, pour la bonne famille');
select t.ok(app.alerts_scan_silent_devices() = 0 and t.n_alerts(:'fd', 'device_silent') = 1, 'D7 pas de nouvelle alerte tant que le silence dure');
select t.act(:'AL', true); set role authenticated;
insert into public.device_status (family_id, child_id, device_id, battery_level) values (:'fd', :'lea', :'dl', 60);
reset role;
update public.device_status set created_at = now() - interval '26 hours' where device_id = :'dl' and battery_level = 60;
update public.parent_alerts set created_at = now() - interval '29 hours' where family_id = :'fd' and type = 'device_silent';
select t.ok(app.alerts_scan_silent_devices() = 1 and t.n_alerts(:'fd', 'device_silent') = 2, 'D7 nouvel épisode de silence après un signe de vie → nouvelle alerte');

-- D8 : appareil retiré.
select t.act(:'PB', false); set role authenticated;
update public.devices set revoked_at = now() where id = :'dz';
reset role;
select t.ok(t.n_alerts(:'fm', 'device_removed') = 0, 'D8 appareil retiré par un parent → aucune alerte');
delete from auth.users where id = :'ATM';
select t.ok(t.n_alerts(:'fd', 'device_removed') = 1 and (select device_id = :'dt' from public.parent_alerts where family_id = :'fd' and type = 'device_removed'),
            'D8 appareil retiré sans action d''un parent (compte supprimé) → alerte');

-- D9 : e-mail du SOS — inactif par défaut, actif seulement si configuré ET demandé.
select t.ok(not exists (select 1 from app.push_outbox where channel = 'email'), 'D9 aucun e-mail tant qu''aucun fournisseur n''est configuré');
select app.push_configure('https://projet-exemple.supabase.co/functions/v1/push-send', :'VAPID', true) \g /dev/null
select t.act(:'PA', false); set role authenticated;
select t.ok((public.alerts_capabilities() ->> 'email_available') = 'true', 'D9 fournisseur configuré → la console peut proposer l''e-mail');
insert into public.alert_preferences (user_id, alert_type, push_enabled, email_enabled) values (:'PA', 'sos', true, true);
reset role;
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dl') returning id as sos6 \gset
reset role;
select t.ok((select count(*) = 1 and bool_and(o.payload ->> 'to' = 'parent@exemple.fr' and o.user_id = :'PA')
               from app.push_outbox o join public.parent_alerts a on a.id = o.alert_id where a.source_id = :'sos6' and o.channel = 'email'),
            'D9 SOS → un e-mail en file pour le seul parent qui l''a demandé');
select app.push_configure('https://projet-exemple.supabase.co/functions/v1/push-send', :'VAPID', false) \g /dev/null

select t.ok((select count(*) = 1 and bool_and(source = 'alert_fanout') from app.alert_errors),
            'D9 bis aucun déclencheur n''a consigné d''erreur (hors panne provoquée en C9)');

-- =============================================================================
-- E — Corrections de la revue adversariale (sécurité, honnêteté, robustesse)
-- =============================================================================
\set PX 'bbbbbbbb-0000-0000-0000-000000000009'
\set EP4 'https://fcm.googleapis.com/fcm/send/durand-parent-4'

-- E1 : droits EXPLICITES (indépendants des privilèges par défaut du schéma public).
select t.ok(has_table_privilege('authenticated', 'public.parent_alerts', 'SELECT')
            and not has_table_privilege('authenticated', 'public.parent_alerts', 'INSERT')
            and not has_table_privilege('authenticated', 'public.parent_alerts', 'UPDATE')
            and not has_table_privilege('authenticated', 'public.parent_alerts', 'DELETE')
            and not has_table_privilege('anon', 'public.parent_alerts', 'SELECT')
            and not has_table_privilege('authenticated', 'public.parent_alert_reads', 'INSERT')
            and not has_table_privilege('anon', 'public.alert_preferences', 'SELECT')
            and not has_table_privilege('authenticated', 'app.push_outbox', 'SELECT')
            and not has_table_privilege('authenticated', 'app.push_subscriptions', 'SELECT')
            and not has_table_privilege('authenticated', 'app.push_config', 'SELECT'),
            'E1 droits explicites : lecture seule des alertes, rien sur les tables privées');
select t.ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'app'
     and (p.proname like 'alert%' or p.proname like 'push%'
          or p.proname in ('is_adult_account', 'run_alert_retention', 'sos_guard_delivery', 'alerts_scan_silent_devices', 'alerts_export_child'))
     and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('anon', p.oid, 'EXECUTE'))),
  'E1 aucune fonction app.* du lot n''est exécutable par un client');

-- E2 : un abonnement ne se « vole » pas par son adresse.
insert into auth.users (id, email, is_anonymous) values (:'PX', 'sansfamille@exemple.fr', false);
select t.act(:'PX', false); set role authenticated;
select t.ok((public.push_subscribe(:'EP1', :'K1', :'K2', 'x') ->> 'error') = 'forbidden', 'E2 un compte sans famille ne peut pas s''abonner');
reset role;
select t.act(:'PB', false); set role authenticated;
select t.ok((public.push_subscribe(:'EP1', :'K1', :'K2', 'Pirate') ->> 'error') = 'endpoint_in_use',
            'E2 un parent d''une autre famille ne prend pas l''abonnement d''un navigateur, même avec les mêmes clés');
reset role;
select t.ok((select user_id = :'PA' and label = 'Ordinateur · Chrome' from app.push_subscriptions where id = :'s1'),
            'E2 l''abonnement reste au parent DURAND, libellé intact');
select t.act(:'PA2', false); set role authenticated;
select t.ok((public.push_subscribe(:'EP1', 'B' || repeat('x', 86), :'K2', 'Mac') ->> 'error') = 'endpoint_in_use',
            'E2 un co-parent sans les mêmes clés ne prend pas l''abonnement');
select t.ok((public.push_subscribe(:'EP1', :'K1', :'K2', 'Mac partagé') ->> 'id') = :'s1',
            'E2 navigateur partagé : un co-parent avec les mêmes clés le reprend');
reset role;
select t.ok((select user_id = :'PA2' and label = 'Mac partagé' and last_success_at is null from app.push_subscriptions where id = :'s1'),
            'E2 reprise : historique remis à zéro');
select t.act(:'PA', false); set role authenticated;
select t.ok((public.push_subscribe(:'EP1', :'K1', :'K2', 'Ordinateur · Chrome') ->> 'id') = :'s1', 'E2 … et le parent le reprend à son tour');

-- E3 : le rafraîchissement au démarrage ne recrée jamais un abonnement retiré.
select (public.push_subscribe(:'EP4', :'K1', :'K2', 'Tablette')) ->> 'id' as s4 \gset
select t.ok(public.push_unsubscribe(:'s4'::uuid), 'E3 appareil retiré depuis un autre appareil');
select t.ok((public.push_subscribe(:'EP4', :'K1', :'K2', 'Tablette', true) ->> 'error') = 'not_found'
            and not exists (select 1 from public.push_subscriptions_list() where id = :'s4'::uuid),
            'E3 son rafraîchissement automatique ne le réabonne pas');
select t.ok((public.push_subscribe(:'EP1', :'K1', :'K2', null, true) ->> 'id') = :'s1', 'E3 rafraîchissement d''un abonnement existant : accepté');
reset role;
select t.act(:'PA2', false); set role authenticated;
select public.push_subscribe(:'EP1', :'K1', :'K2', null, true) ->> 'error' as refresh_other \gset
reset role;
select t.ok(:'refresh_other' = 'other_owner' and (select user_id = :'PA' from app.push_subscriptions where id = :'s1'),
            'E3 navigateur partagé : le rafraîchissement par l''autre parent ne touche pas l''abonnement (erreur distincte)');

-- E4 : destinataire revérifié à l'envoi (co-parent retiré de la famille entre-temps).
update app.push_config set push_enabled = false;
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dl') returning id as sos7 \gset
reset role;
select t.act(:'PA', false); set role authenticated;
delete from public.memberships where family_id = :'fd' and user_id = :'PA2';
reset role;
update app.push_config set push_enabled = true;
select app.push_tick() \g /dev/null
select t.ok((select status = 'failed' and last_error = 'recipient_changed' from app.push_outbox o
               join public.parent_alerts a on a.id = o.alert_id where a.source_id = :'sos7' and o.user_id = :'PA2'),
            'E4 co-parent retiré avant l''envoi → rien ne lui est envoyé');
select t.ok((select status = 'sending' from app.push_outbox o
               join public.parent_alerts a on a.id = o.alert_id where a.source_id = :'sos7' and o.user_id = :'PA'),
            'E4 … le parent restant reçoit l''envoi');
insert into public.memberships (family_id, user_id, role) values (:'fd', :'PA2', 'parent');

-- E5 : une écriture d'un PARENT sur l'état du filtre ne fabrique pas d'alerte.
select count(*) as prot_before from public.parent_alerts where family_id = :'fd' and type = 'protection_off' \gset
select t.act(:'PA', false); set role authenticated;
update public.filter_status set vpn_active = true where device_id = :'dl';
update public.filter_status set vpn_active = false where device_id = :'dl';
reset role;
select t.ok((select count(*) from public.parent_alerts where family_id = :'fd' and type = 'protection_off') = :prot_before,
            'E5 un parent qui coupe l''état du filtre ne crée pas d''alerte « protection coupée »');

-- E6 : « vu » = heure serveur et compte qui agit, jamais des valeurs du client.
select t.act(:'PA', false); set role authenticated;
update public.sos_events set status = 'acked', acked_by = :'PB', acked_at = '2000-01-01' where id = :'sos7';
reset role;
select t.ok((select seen_by = :'PA' and seen_at > now() - interval '1 minute' from public.sos_events where id = :'sos7'),
            'E6 « Aide en route » : seen_by = le parent qui agit, seen_at = heure serveur');

-- E7 : la fin d'un SOS prévient les parents et remplace la notification du SOS.
select t.act(:'AL', true); set role authenticated;
update public.sos_events set status = 'resolved', ended_at = now() where id = :'sos7';
reset role;
select t.ok((select count(*) = 1 and bool_and(severity = 'info') from public.parent_alerts where source_id = :'sos7' and type = 'sos_ended'),
            'E7 SOS clos → alerte « SOS terminé »');
select t.ok((select count(distinct convert_from(q.body, 'UTF8')::jsonb ->> 'topic') = 1
                and count(*) filter (where (convert_from(q.body, 'UTF8')::jsonb ->> 'payload')::jsonb ->> 'type' = 'sos_ended') >= 1
                and count(*) filter (where (convert_from(q.body, 'UTF8')::jsonb ->> 'payload')::jsonb ->> 'type' = 'sos') >= 1
               from net.http_request_queue q
              where (convert_from(q.body, 'UTF8')::jsonb ->> 'payload')::jsonb ->> 'episode' = :'sos7'),
            'E7 « SOS terminé » et « SOS » partagent le même Topic (épisode) : l''un remplace l''autre');
select t.act(:'PA', false); set role authenticated;
select t.errstate(format($$insert into public.alert_preferences (user_id, alert_type, push_enabled) values (%L, 'sos_ended', false)$$, :'PA'),
                  '23514', 'E7 la fin du SOS ne peut pas être coupée');
reset role;

-- E8 : un SOS est toujours créé et sa notification n'est JAMAIS abandonnée : après
-- 10 SOS notifiés en 10 min, elle est différée (au plus une par minute et par enfant).
select count(*) as sos_before from public.parent_alerts where family_id = :'fd' and type = 'sos' \gset
select clock_timestamp() as e8_t0 \gset
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) select :'fd', :'lea', :'dl' from generate_series(1, 32);
reset role;
select t.ok((select count(*) from public.parent_alerts where family_id = :'fd' and type = 'sos') = :sos_before + 32,
            'E8 32 SOS en rafale → 32 alertes : aucun SOS n''est perdu');
select t.ok((select count(*) from public.parent_alerts where family_id = :'fd' and type = 'sos' and push_state in ('pending', 'sent')
              and created_at > now() - interval '10 minutes') = 10
            and (select count(*) from public.parent_alerts where family_id = :'fd' and type = 'sos' and created_at >= :'e8_t0'
                  and push_state = 'none' and push_skip_reason = 'deferred') > 0
            and not exists (select 1 from public.parent_alerts where family_id = :'fd' and type = 'sos' and created_at >= :'e8_t0'
                             and push_state = 'skipped'),
            'E8 … 10 notifications de SOS en 10 min, les suivantes DIFFÉRÉES (aucune abandonnée)');
select a.source_id as sos_def from public.parent_alerts a
 where a.family_id = :'fd' and a.type = 'sos' and a.push_skip_reason = 'deferred' order by a.created_at, a.id limit 1 \gset
select a.source_id as sos_last from public.parent_alerts a
 where a.family_id = :'fd' and a.type = 'sos' and a.push_skip_reason = 'deferred' order by a.created_at desc, a.id desc limit 1 \gset
select t.act(:'AL', true); set role authenticated;
select t.ok((public.sos_delivery_state(:'sos_def') ->> 'can_notify') = 'true'
            and (public.sos_delivery_state(:'sos_def') ->> 'notified_at') is null,
            'E8 SOS différé : l''enfant lit « envoi en cours », jamais « partie » ni « aucun appareil »');
reset role;
select app.push_tick() \g /dev/null
select t.ok((select count(*) from public.parent_alerts where family_id = :'fd' and type = 'sos' and created_at >= :'e8_t0'
              and push_skip_reason = 'deferred') > 1,
            'E8 … rien ne repart tant qu''une notification de SOS de l''enfant date de moins d''une minute');
-- Une minute plus tard (simulée) : le SOS différé le plus récent part, les autres sont couverts par lui.
update app.push_outbox o set created_at = o.created_at - interval '2 minutes'
  from public.parent_alerts a where a.id = o.alert_id and a.child_id = :'lea' and a.type = 'sos';
select app.push_tick() \g /dev/null
select t.ok((select a.push_state in ('pending', 'sent') and exists (select 1 from app.push_outbox o where o.alert_id = a.id and o.channel = 'push')
               from public.parent_alerts a where a.source_id = :'sos_last' and a.type = 'sos')
            and not exists (select 1 from public.parent_alerts where family_id = :'fd' and type = 'sos' and push_skip_reason = 'deferred')
            and (select push_state = 'skipped' and push_skip_reason = 'throttled' from public.parent_alerts where source_id = :'sos_def' and type = 'sos'),
            'E8 une minute plus tard : le SOS différé le plus récent part, les plus anciens sont couverts par lui');
select t.act(:'AL', true); set role authenticated;
select t.ok((public.sos_delivery_state(:'sos_def') -> 'can_notify') = 'null'::jsonb,
            'E8 SOS couvert par un plus récent : ni « envoi en cours » ni « aucun appareil » (état inconnu → conseil d''appeler)');
reset role;
create temp table l14_subs0 as select id from app.push_subscriptions where disabled_at is null;
update app.push_subscriptions set disabled_at = now() where id in (select id from l14_subs0);
select t.act(:'AL', true); set role authenticated;
select t.ok((public.sos_delivery_state(:'sos_def') ->> 'can_notify') = 'false',
            'E8 … et plus aucun appareil de parent abonné : conseil d''appeler tout de suite');
reset role;
update app.push_subscriptions set disabled_at = null where id in (select id from l14_subs0);
drop table l14_subs0;
select t.act(:'AL', true); set role authenticated;
update public.sos_events set status = 'resolved', ended_at = now() where child_id = :'lea' and status <> 'resolved';
reset role;
select t.ok((select count(*) = 32
                    and bool_and((a.push_state in ('pending', 'sent')) = (e.push_skip_reason is distinct from 'sos_not_notified'))
                    and count(*) filter (where e.push_state in ('pending', 'sent')) between 1 and 10
               from public.parent_alerts e join public.parent_alerts a on a.source_id = e.source_id and a.type = 'sos'
              where e.type = 'sos_ended' and e.family_id = :'fd' and a.created_at >= :'e8_t0'),
            'E8 « SOS terminé » ne part que pour un SOS notifié, au plus 10 en 10 min');

-- E8 bis : des SOS ouverts puis clos par erreur ne font pas taire un vrai SOS (au plus différé).
update public.parent_alerts set created_at = created_at - interval '11 minutes' where family_id = :'fd' and type in ('sos', 'sos_ended');
update app.push_outbox o set created_at = o.created_at - interval '11 minutes'
  from public.parent_alerts a where a.id = o.alert_id and a.child_id = :'lea' and a.type in ('sos', 'sos_ended');
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) select :'fd', :'lea', :'dl' from generate_series(1, 10);
update public.sos_events set status = 'resolved', ended_at = now() where child_id = :'lea' and status <> 'resolved';
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dl') returning id as sos_real \gset
reset role;
select t.ok((select push_skip_reason = 'deferred' from public.parent_alerts where source_id = :'sos_real' and type = 'sos'),
            'E8 bis 10 SOS clos puis un vrai SOS dans la minute : différé, pas abandonné');
update app.push_outbox o set created_at = o.created_at - interval '2 minutes'
  from public.parent_alerts a where a.id = o.alert_id and a.child_id = :'lea' and a.type = 'sos';
select t.act(:'AL', true); set role authenticated;
select t.ok((public.sos_delivery_state(:'sos_real') ->> 'can_notify') = 'true', 'E8 bis … la carte SOS de l''enfant suffit à le faire partir');
reset role;
select t.ok((select a.push_state in ('pending', 'sent') and exists (select 1 from app.push_outbox o where o.alert_id = a.id and o.channel = 'push')
               from public.parent_alerts a where a.source_id = :'sos_real' and a.type = 'sos'),
            'E8 bis … et le vrai SOS est notifié');
select t.act(:'AL', true); set role authenticated;
update public.sos_events set status = 'resolved', ended_at = now() where child_id = :'lea' and status <> 'resolved';
reset role;

-- E8 ter : des SOS jamais partis (aucun abonné) ne retardent pas le suivant.
update public.parent_alerts set created_at = created_at - interval '11 minutes' where family_id = :'fd' and type in ('sos', 'sos_ended');
update app.push_outbox o set created_at = o.created_at - interval '11 minutes'
  from public.parent_alerts a where a.id = o.alert_id and a.child_id = :'lea' and a.type in ('sos', 'sos_ended');
create temp table l14_subs as select id from app.push_subscriptions where disabled_at is null;
update app.push_subscriptions set disabled_at = now() where id in (select id from l14_subs);
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) select :'fd', :'lea', :'dl' from generate_series(1, 12);
reset role;
select t.ok((select count(*) from public.parent_alerts where family_id = :'fd' and type = 'sos'
              and created_at > now() - interval '1 minute' and push_skip_reason = 'no_subscriber') = 12,
            'E8 ter 12 SOS sans aucun appareil abonné : rien n''est parti');
update app.push_subscriptions set disabled_at = null where id in (select id from l14_subs);
drop table l14_subs;
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dl') returning id as sos_after \gset
reset role;
select t.ok((select a.push_state in ('pending', 'sent') from public.parent_alerts a where a.source_id = :'sos_after' and a.type = 'sos'),
            'E8 ter … un parent s''abonne : le SOS suivant est notifié tout de suite');
select t.act(:'AL', true); set role authenticated;
update public.sos_events set status = 'resolved', ended_at = now() where child_id = :'lea' and status <> 'resolved';
reset role;
select t.ok((select count(*) = 12 and bool_and(e.push_skip_reason = 'sos_not_notified')
               from public.parent_alerts e join public.parent_alerts a on a.source_id = e.source_id and a.type = 'sos'
              where e.type = 'sos_ended' and a.push_skip_reason = 'no_subscriber' and a.created_at > now() - interval '1 minute'),
            'E8 ter … et aucun « SOS terminé » pour un SOS qui n''avait pas eu de notification');
-- Fenêtre de rafale écoulée pour la suite des essais.
update public.parent_alerts set created_at = created_at - interval '11 minutes' where family_id = :'fd' and type in ('sos', 'sos_ended');
update app.push_outbox o set created_at = o.created_at - interval '11 minutes'
  from public.parent_alerts a where a.id = o.alert_id and a.child_id = :'lea' and a.type in ('sos', 'sos_ended');

-- E9 : message de l'enfant → alerte sans le texte ; regroupée ; rien pour un message du parent.
select t.act(:'AL', true); set role authenticated;
insert into public.messages (family_id, child_id, sender, body) values (:'fd', :'lea', 'child', 'Texte privé de test');
insert into public.messages (family_id, child_id, sender, body) values (:'fd', :'lea', 'child', 'Second texte privé');
reset role;
select t.act(:'PA', false); set role authenticated;
insert into public.messages (family_id, child_id, sender, body) values (:'fd', :'lea', 'parent', 'Réponse du parent');
reset role;
select t.ok((select count(*) = 1 and bool_and(repeat_count = 2 and detail = '{}'::jsonb) from public.parent_alerts where family_id = :'fd' and type = 'message'),
            'E9 deux messages de l''enfant → 1 alerte regroupée, sans contenu ; aucun pour le message du parent');
select t.ok(not exists (select 1 from app.push_outbox where payload::text like '%privé%')
            and not exists (select 1 from public.parent_alerts where detail::text like '%privé%'),
            'E9 le texte d''un message n''est jamais dans une alerte ni une notification');

-- E10 : bien-être — rien pendant une pause de confidentialité, rien si l'analyse est coupée.
select count(*) as wb_before from public.parent_alerts where family_id = :'fd' and type = 'wellbeing' \gset
insert into public.privacy_pauses (family_id, child_id, device_id, started_at) values (:'fd', :'lea', :'dl', now() - interval '1 minute');
insert into public.safety_signals (family_id, child_id, device_id, category, severity)
  select :'fd', :'lea', :'dl', (enum_range(null::app.safety_category))[2], 'high';
update public.privacy_pauses set ended_at = now() where child_id = :'lea' and ended_at is null;
update public.safety_settings set analysis_enabled = false where child_id = :'lea';
insert into public.safety_signals (family_id, child_id, device_id, category, severity)
  select :'fd', :'lea', :'dl', (enum_range(null::app.safety_category))[3], 'high';
select t.ok((select count(*) from public.parent_alerts where family_id = :'fd' and type = 'wellbeing') = :wb_before,
            'E10 aucun signal de bien-être poussé pendant une pause de l''ado, ni analyse coupée');
-- Une pause « close dans le futur » (ended_at posé par l'appareil) ou une horloge reculée n'étouffent rien.
update public.safety_settings set analysis_enabled = true where child_id = :'lea';
insert into public.privacy_pauses (family_id, child_id, device_id, started_at, ended_at)
  values (:'fd', :'lea', :'dl', '2000-01-01', '2099-01-01');
insert into public.safety_signals (family_id, child_id, device_id, category, severity, occurred_at)
  select :'fd', :'lea', :'dl', (enum_range(null::app.safety_category))[5], 'high', '2000-06-01';
select t.ok((select count(*) from public.parent_alerts where family_id = :'fd' and type = 'wellbeing') = :wb_before + 1,
            'E10 pause « close dans le futur » et horloge reculée : l''alerte existe quand même');
delete from public.privacy_pauses where child_id = :'lea' and started_at = '2000-01-01';
update public.safety_settings set analysis_enabled = false where child_id = :'lea';

-- E11 : un e-mail accepté ne vaut pas « téléphone prévenu ».
select id as mail6 from app.push_outbox o where o.channel = 'email'
   and o.alert_id = (select a.id from public.parent_alerts a where a.source_id = :'sos6' and a.type = 'sos') \gset
update app.push_outbox set status = 'sending', request_id = coalesce(request_id, 999999), requested_at = now() where id = :'mail6';
update app.push_outbox set status = 'sending', requested_at = now()
 where alert_id = (select a.id from public.parent_alerts a where a.source_id = :'sos6' and a.type = 'sos') and channel = 'push';
select t.respond(:'mail6', 200, '{"outcome":"sent","push_status":200}');
select app.push_collect((select a.id from public.parent_alerts a where a.source_id = :'sos6' and a.type = 'sos'), null) \g /dev/null
select t.ok((select notified_at is null from public.sos_events where id = :'sos6')
            and (select push_state = 'sent' and push_sent = 0 from public.parent_alerts where source_id = :'sos6' and type = 'sos'),
            'E11 e-mail accepté seul : alerte « envoyée », mais l''enfant ne lit PAS « l''alerte est partie »');

-- E12 : export RGPD — les alertes d'un enfant sont exportables (fonction à brancher sur 0022).
select t.ok(jsonb_array_length(app.alerts_export_child(:'lea')) > 0
            and not (app.alerts_export_child(:'lea')::text like '%' || :'fm' || '%'),
            'E12 export : les alertes de Léa, sans rien d''une autre famille');

-- E13 : une panne de l'envoi immédiat (pg_net) n'annule pas la file du SOS.
alter function net.http_post(text, jsonb, jsonb, jsonb, integer) rename to http_post_ok;
create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
  headers jsonb default '{}'::jsonb, timeout_milliseconds integer default 2000)
returns bigint language plpgsql as $f$ begin raise exception 'Couldn''t set URL'; end $f$;
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dl') returning id as sos8 \gset
reset role;
select t.ok((select count(*) = 2 and bool_and(o.status = 'pending') from app.push_outbox o
               join public.parent_alerts a on a.id = o.alert_id where a.source_id = :'sos8')
            and exists (select 1 from app.alert_errors where source = 'push_dispatch_immediate'),
            'E13 pg_net en panne à l''envoi immédiat : le SOS reste en file (erreur consignée)');
drop function net.http_post(text, jsonb, jsonb, jsonb, integer);
alter function net.http_post_ok(text, jsonb, jsonb, jsonb, integer) rename to http_post;
select app.push_tick() \g /dev/null
select t.ok((select count(*) = 2 and bool_and(o.status = 'sending') from app.push_outbox o
               join public.parent_alerts a on a.id = o.alert_id where a.source_id = :'sos8'),
            'E13 … et la tâche planifiée l''envoie dès que pg_net répond');
select t.act(:'AL', true); set role authenticated;
update public.sos_events set status = 'resolved', ended_at = now() where id = :'sos8';
reset role;

-- E14 : SOS clos pendant que son envoi attend : le « SOS » ne repasse pas après « SOS terminé ».
update app.push_config set push_enabled = false;
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dl') returning id as sos9 \gset
update public.sos_events set status = 'resolved', ended_at = now() where id = :'sos9';
reset role;
update app.push_config set push_enabled = true;
select app.push_tick() \g /dev/null
select t.ok((select bool_and(o.status = 'expired' and o.last_error = 'sos_ended') from app.push_outbox o
               join public.parent_alerts a on a.id = o.alert_id where a.source_id = :'sos9' and a.type = 'sos')
            and (select bool_and(o.status = 'sending') from app.push_outbox o
               join public.parent_alerts a on a.id = o.alert_id where a.source_id = :'sos9' and a.type = 'sos_ended'),
            'E14 SOS clos avant l''envoi : seul « SOS terminé » part');

-- E15 : désabonnement pendant un envoi : l'état de livraison ne reste pas « en cours ».
update app.push_config set push_enabled = false;
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dl') returning id as sos10 \gset
reset role;
select t.act(:'PA', false); set role authenticated;
select public.push_unsubscribe(:'s1'::uuid) \g /dev/null
reset role;
select t.act(:'PA2', false); set role authenticated;
select public.push_unsubscribe(:'s2'::uuid) \g /dev/null
reset role;
update app.push_config set push_enabled = true;
select t.ok((select push_state = 'failed' from public.parent_alerts where source_id = :'sos10' and type = 'sos'),
            'E15 plus aucun appareil abonné pendant l''envoi → alerte « échec », pas « en cours » pour toujours');
select t.act(:'AL', true); set role authenticated;
update public.sos_events set status = 'resolved', ended_at = now() where id = :'sos10';
reset role;

-- E16 : une montée de gravité du bien-être n'est pas absorbée par le dédoublonnage.
update public.safety_settings set analysis_enabled = true where child_id = :'lea';
select count(*) as wb0 from public.parent_alerts where family_id = :'fd' and type = 'wellbeing' \gset
insert into public.safety_signals (family_id, child_id, device_id, category, severity)
  select :'fd', :'lea', :'dl', (enum_range(null::app.safety_category))[4], 'low';
insert into public.safety_signals (family_id, child_id, device_id, category, severity)
  select :'fd', :'lea', :'dl', (enum_range(null::app.safety_category))[4], 'high';
select t.ok((select count(*) from public.parent_alerts where family_id = :'fd' and type = 'wellbeing') = :wb0 + 2
            and exists (select 1 from public.parent_alerts where family_id = :'fd' and type = 'wellbeing' and severity = 'critical'
                         and created_at > now() - interval '1 minute'),
            'E16 bien-être « faible » puis « élevé » : deux alertes, la seconde urgente');

-- E17 : e-mail du SOS plafonné à 3 par enfant et par parent en 10 min ; un e-mail
-- jamais parti (périmé) ne compte pas dans le plafond.
update app.push_outbox set created_at = created_at - interval '11 minutes' where channel = 'email';
select app.push_configure('https://projet-exemple.supabase.co/functions/v1/push-send', :'VAPID', true) \g /dev/null
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) select :'fd', :'lea', :'dl' from generate_series(1, 4);
reset role;
select t.ok((select count(*) from app.push_outbox o join public.parent_alerts a on a.id = o.alert_id
              where o.channel = 'email' and o.user_id = :'PA' and a.child_id = :'lea'
                and o.created_at > now() - interval '10 minutes') = 3,
            'E17 4 SOS en rafale → 3 e-mails au plus pour ce parent');
select t.ok((select count(*) from public.parent_alerts a where a.child_id = :'lea' and a.type = 'sos'
              and a.created_at > now() - interval '1 minute' and a.push_skip_reason = 'throttled') = 1,
            'E17 … le 4e (e-mail seul canal, plafonné) est marqué « trop rapprochées », pas « aucun appareil »');
select t.respond(o.id, 200, '{"outcome":"retry","push_status":503}') from app.push_outbox o
  join public.parent_alerts a on a.id = o.alert_id
 where o.channel = 'email' and a.child_id = :'lea' and o.status = 'sending' \g /dev/null
select app.push_collect(null, null) \g /dev/null
select t.act(:'AL', true); set role authenticated;
update public.sos_events set status = 'resolved', ended_at = now() where child_id = :'lea' and status <> 'resolved';
reset role;
update app.push_outbox set next_attempt_at = now() where channel = 'email' and status = 'pending';
select app.push_dispatch(null, null, 50) \g /dev/null
select t.act(:'AL', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dl') returning id as sos_mail \gset
reset role;
select t.ok((select count(*) from app.push_outbox o join public.parent_alerts a on a.id = o.alert_id
              where a.source_id = :'sos_mail' and o.channel = 'email' and o.user_id = :'PA') = 1,
            'E17 … des e-mails jamais partis (SOS clos avant la reprise) ne retiennent pas celui du SOS suivant');
-- E-mails PARTIS pour des SOS ensuite clos par erreur : ils ne retiennent pas non plus un vrai SOS.
update app.push_outbox o set status = 'sent'
  from public.parent_alerts a where a.id = o.alert_id and o.channel = 'email' and a.child_id = :'lea'
   and o.created_at > now() - interval '10 minutes';
select t.act(:'AL', true); set role authenticated;
update public.sos_events set status = 'resolved', ended_at = now() where child_id = :'lea' and status <> 'resolved';
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dl') returning id as sos_mail2 \gset
reset role;
select t.ok((select count(*) from app.push_outbox o join public.parent_alerts a on a.id = o.alert_id
              where a.source_id = :'sos_mail2' and o.channel = 'email' and o.user_id = :'PA') = 1,
            'E17 … ni des e-mails partis pour des SOS clos par erreur');
select t.act(:'AL', true); set role authenticated;
update public.sos_events set status = 'resolved', ended_at = now() where child_id = :'lea' and status <> 'resolved';
reset role;
select app.push_configure('https://projet-exemple.supabase.co/functions/v1/push-send', :'VAPID', false) \g /dev/null

-- D10 : lu / non lu en masse, rétention, effacement.
select t.act(:'PA', false); set role authenticated;
select t.ok(public.alerts_mark_all_read(:'fd') > 0, 'D10 « tout marquer comme lu »');
select t.ok(public.alerts_unread_count(:'fd') = 0, 'D10 … plus aucune alerte non lue');
select t.ok(public.alerts_mark_all_read(:'fm') = 0, 'D10 … seulement pour sa famille');
select t.ok((select count(*) > 0 from public.parent_alerts a where exists (select 1 from public.parent_alert_reads r where r.alert_id = a.id)),
            'D10 le parent lit ses propres marques de lecture');
reset role;
select t.act(:'PA2', false); set role authenticated;
select t.ok((select count(*) = 0 from public.parent_alert_reads where user_id = :'PA'), 'D10 un parent ne lit pas les marques de lecture de l''autre');
reset role;
update public.parent_alerts set created_at = now() - interval '100 days' where family_id = :'fd' and type = 'low_battery';
update public.parent_alerts set created_at = now() - interval '100 days' where source_id = :'sos1';
select t.ok((app.run_alert_retention() ->> 'parent_alerts')::int = 1 and exists (select 1 from public.parent_alerts where source_id = :'sos1'),
            'D10 rétention : alerte ordinaire purgée après 90 j, SOS conservé');
select t.act(:'PA', false); set role authenticated;
select public.rgpd_delete_child(:'lea') \g /dev/null
reset role;
select t.ok(not exists (select 1 from public.parent_alerts where child_id = :'lea')
            and not exists (select 1 from app.push_outbox o where o.alert_id is not null and not exists (select 1 from public.parent_alerts a where a.id = o.alert_id)),
            'D10 effacement RGPD de l''enfant → ses alertes et leurs envois disparaissent (cascade)');
delete from auth.users where id = :'PA2';
select t.ok(not exists (select 1 from app.push_subscriptions where user_id = :'PA2'), 'D10 compte parent supprimé → ses abonnements disparaissent');
