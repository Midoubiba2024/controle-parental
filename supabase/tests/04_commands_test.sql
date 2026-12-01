-- =============================================================================
-- Tests LOT 13d — commandes (date limite, résultat, relève), état de la
-- supervision dans device_status, garde-fou SOS côté parent.
-- Exécuté par run.sh APRÈS 01 / 02 / 03 (outils t.* déjà créés). Données
-- fictives : famille DURAND, enfant Léa.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

-- Contexte SERVEUR : aucun JWT (pg_cron, SQL Editor).
create or replace function t.noact()
returns void language sql as $$
  select set_config('request.jwt.claims', '', false);
$$;
grant execute on function t.noact() to public;

\set PD  '44444444-4444-4444-4444-444444444444'
\set PX  '55555555-5555-5555-5555-555555555555'
\set DA  'bbbbbbbb-0000-0000-0000-000000000001'
\set DB  'bbbbbbbb-0000-0000-0000-000000000002'
\set DX  'bbbbbbbb-0000-0000-0000-000000000003'

select t.noact();
insert into auth.users (id, email, is_anonymous) values
  (:'PD', 'parent@exemple.fr', false),
  (:'PX', 'autre-parent@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'DA', true), (:'DB', true), (:'DX', true);

-- Famille DURAND : Léa, deux téléphones (A et B). Autre famille : un téléphone X.
select t.act(:'PD', false); set role authenticated;
select (public.create_family('Famille DURAND'))->>'id' as fd \gset
insert into public.children (family_id, display_name) values (:'fd', 'Léa') returning id as lea \gset
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code_a \gset
reset role;
select t.act(:'DA', true); set role authenticated;
select public.pairing_complete(:'code_a', '{"platform":"android","model":"Téléphone A"}'::jsonb) ->> 'device_id' as dev_a \gset
reset role;
select t.act(:'PD', false); set role authenticated;
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code_b \gset
reset role;
select t.act(:'DB', true); set role authenticated;
select public.pairing_complete(:'code_b', '{"platform":"android","model":"Téléphone B"}'::jsonb) ->> 'device_id' as dev_b \gset
reset role;

select t.act(:'PX', false); set role authenticated;
select (public.create_family('Famille voisine'))->>'id' as fx \gset
insert into public.children (family_id, display_name) values (:'fx', 'Enfant voisin') returning id as cx \gset
select (public.pairing_start(:'fx', :'cx', 'standard'))->>'code' as code_x \gset
reset role;
select t.act(:'DX', true); set role authenticated;
select public.pairing_complete(:'code_x', '{"platform":"android","model":"Téléphone X"}'::jsonb) ->> 'device_id' as dev_x \gset
reset role;
select t.ok(:'dev_a' is not null and :'dev_b' is not null and :'dev_x' is not null, 'CMD mise en place : trois appareils appairés');

-- =============================================================================
-- C1 — Insertion : durée de vie fixée par le serveur, charge utile validée
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
insert into public.commands (family_id, child_id, device_id, type, expires_at, status, result_code)
  values (:'fd', :'lea', :'dev_a', 'lock_now', now() + interval '1 year', 'acked', 'screen_locked') returning id as c_lock \gset
insert into public.commands (family_id, child_id, device_id, type, payload)
  values (:'fd', :'lea', :'dev_a', 'pause', '{"duration_minutes": 30}') returning id as c_pause30 \gset
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_a', 'pause') returning id as c_pause \gset
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_a', 'resume') returning id as c_resume \gset
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_a', 'ring') returning id as c_ring \gset
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_a', 'locate') returning id as c_locate \gset
select t.ok((select status::text = 'pending' and result_code is null
                    and expires_at between now() + interval '14 minutes' and now() + interval '16 minutes'
             from public.commands where id = :'c_lock'),
            'C1 verrouillage : 15 minutes, statut « envoyée » et résultat vide imposés (le client ne peut pas allonger)');
select t.ok((select expires_at between now() + interval '29 minutes' and now() + interval '31 minutes' from public.commands where id = :'c_pause30'),
            'C1 pause de 30 minutes : la commande expire quand la pause aurait fini');
select t.ok((select expires_at between now() + interval '119 minutes' and now() + interval '121 minutes' from public.commands where id = :'c_pause'),
            'C1 pause sans durée : 2 heures pour être reçue');
select t.ok((select expires_at > now() + interval '6 days' from public.commands where id = :'c_resume'),
            'C1 reprise : 7 jours (une pause ne reste jamais bloquée)');
select t.ok((select bool_and(expires_at between now() + interval '9 minutes' and now() + interval '11 minutes')
             from public.commands where id in (:'c_ring', :'c_locate')),
            'C1 sonnerie et position : 10 minutes');
select t.errstate(format($q$insert into public.commands (family_id, child_id, device_id, type, payload) values (%L, %L, %L, 'pause', '{"duration_minutes": 0}')$q$, :'fd', :'lea', :'dev_a'),
            '22023', 'C1 durée de pause 0 refusée');
select t.errstate(format($q$insert into public.commands (family_id, child_id, device_id, type, payload) values (%L, %L, %L, 'pause', '{"duration_minutes": 5000}')$q$, :'fd', :'lea', :'dev_a'),
            '22023', 'C1 durée de pause de plus de 24 heures refusée');
select t.errstate(format($q$insert into public.commands (family_id, child_id, device_id, type, payload) values (%L, %L, %L, 'pause', '{"duration_minutes": "30"}')$q$, :'fd', :'lea', :'dev_a'),
            '22023', 'C1 durée de pause non numérique refusée');
select t.errstate(format($q$insert into public.commands (family_id, child_id, device_id, type, payload) values (%L, %L, %L, 'ring', '{"duration_minutes": 30}')$q$, :'fd', :'lea', :'dev_a'),
            '22023', 'C1 durée refusée hors commande de pause');
select t.errstate(format($q$insert into public.commands (family_id, child_id, device_id, type, payload) values (%L, %L, %L, 'message', jsonb_build_object('message', repeat('a', 501)))$q$, :'fd', :'lea', :'dev_a'),
            '22023', 'C1 message de plus de 500 caractères refusé');
reset role;

-- =============================================================================
-- C2 — Relève par l'appareil
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
select t.errstate(format('select public.commands_pull(%L)', :'dev_a'), '42501', 'C2 un parent ne peut pas relever les commandes d''un appareil');
reset role;
select t.act(:'DX', true); set role authenticated;
select t.errstate(format('select public.commands_pull(%L)', :'dev_a'), '42501', 'C2 un appareil d''une autre famille ne peut pas relever ces commandes');
reset role;
select t.act(:'DB', true); set role authenticated;
select t.errstate(format('select public.commands_pull(%L)', :'dev_a'), '42501', 'C2 l''autre téléphone du même enfant ne peut pas relever les commandes du téléphone A');
reset role;
select t.noact();
update public.devices set last_seen_at = now() - interval '1 hour' where id = :'dev_a';

select t.act(:'DA', true); set role authenticated;
select public.commands_pull(:'dev_a') as pull1 \gset
reset role;
select t.ok(jsonb_array_length(:'pull1'::jsonb) = 6, 'C2 la relève renvoie les 6 commandes en attente');
select t.ok((:'pull1'::jsonb -> 0 ->> 'id') = :'c_lock' and (:'pull1'::jsonb -> 5 ->> 'id') = :'c_locate',
            'C2 commandes renvoyées dans l''ordre d''envoi');
select t.ok((select bool_and((e ->> 'remaining_ms')::bigint > 0) from jsonb_array_elements(:'pull1'::jsonb) e)
            and (select (e ->> 'remaining_ms')::bigint between 29 * 60000 and 30 * 60000
                 from jsonb_array_elements(:'pull1'::jsonb) e where e ->> 'id' = :'c_pause30'),
            'C2 temps restant calculé par le serveur (pause de 30 minutes : un peu moins de 30 minutes)');
select t.ok((select bool_and(status::text = 'delivered' and delivered_at is not null) from public.commands where device_id = :'dev_a'),
            'C2 les commandes relevées passent à « reçue »');
select t.ok((select last_seen_at > now() - interval '1 minute' from public.devices where id = :'dev_a'),
            'C2 la relève met à jour le dernier signal de l''appareil');
select t.act(:'DA', true); set role authenticated;
select t.ok(jsonb_array_length(public.commands_pull(:'dev_a')) = 6, 'C2 une commande reçue mais non close est renvoyée à la relève suivante');
reset role;

-- =============================================================================
-- C3 — Résultat rapporté par l'appareil, et ce qu'il ne peut PAS faire
-- =============================================================================
select t.act(:'DA', true); set role authenticated;
update public.commands set status = 'acked', acked_at = now(), result_code = 'paused_no_device_admin' where id = :'c_lock';
update public.commands set status = 'failed', result_code = 'location_sharing_off' where id = :'c_locate';
select t.ok((select status::text = 'acked' and result_code = 'paused_no_device_admin' from public.commands where id = :'c_lock'),
            'C3 exécution rapportée avec ce qui s''est réellement passé (simple pause)');
select t.ok((select status::text = 'failed' and result_code = 'location_sharing_off' from public.commands where id = :'c_locate'),
            'C3 échec rapporté avec sa raison');
select t.err(format($q$update public.commands set status = 'delivered' where id = %L$q$, :'c_lock'), 'déjà clôturée', 'C3 une commande exécutée ne bouge plus');
select t.err(format($q$update public.commands set status = 'acked' where id = %L$q$, :'c_locate'), 'déjà clôturée', 'C3 une commande en échec ne bouge plus');
select t.err(format($q$update public.commands set status = 'cancelled' where id = %L$q$, :'c_pause'), 'interdit au compte enfant', 'C3 l''appareil ne peut pas annuler une commande');
select t.err(format($q$update public.commands set status = 'pending' where id = %L$q$, :'c_pause'), 'interdit au compte enfant', 'C3 l''appareil ne peut pas remettre une commande en attente');
select t.err(format($q$update public.commands set status = 'expired' where id = %L$q$, :'c_pause'), 'pas encore expirée', 'C3 l''appareil ne peut pas déclarer expirée une commande encore valable');
select t.err(format($q$update public.commands set payload = '{}'::jsonb where id = %L$q$, :'c_pause30'), 'accusé de réception', 'C3 l''appareil ne peut pas modifier la charge utile');
select t.err(format($q$update public.commands set expires_at = now() + interval '1 day' where id = %L$q$, :'c_pause'), 'accusé de réception', 'C3 l''appareil ne peut pas repousser la date limite');
select t.err(format($q$update public.commands set status = 'failed', result_code = 'Texte libre !' where id = %L$q$, :'c_ring'), 'commands_result_code_format', 'C3 le résultat est un code court, jamais du texte libre');
reset role;

-- L'autre téléphone du même enfant voit la commande (même enfant) mais ne peut pas la modifier.
select t.act(:'DB', true); set role authenticated;
select t.errstate(format($q$update public.commands set status = 'acked' where id = %L$q$, :'c_ring'), '42501',
            'C3 un appareil ne modifie que SES commandes (autre téléphone du même enfant refusé)');
reset role;
-- Un appareil d'une autre famille ne voit rien : aucune ligne modifiée.
select t.act(:'DX', true); set role authenticated;
update public.commands set status = 'acked' where id = :'c_ring';
reset role;
select t.ok((select status::text = 'delivered' from public.commands where id = :'c_ring'), 'C3 un appareil d''une autre famille ne modifie rien');

-- Le parent garde la main (annulation).
select t.act(:'PD', false); set role authenticated;
update public.commands set status = 'cancelled' where id = :'c_resume';
reset role;
select t.ok((select status::text = 'cancelled' from public.commands where id = :'c_resume'), 'C3 le parent peut annuler une commande');

-- =============================================================================
-- C4 — Commandes échues : jamais remises à l'appareil
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_a', 'ring') returning id as c_old_ring \gset
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_b', 'lock_now') returning id as c_old_lock \gset
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_b', 'pause') returning id as c_b_pause \gset
reset role;
-- Le téléphone était éteint : le temps passe (contexte serveur, sans JWT).
select t.noact();
update public.commands set expires_at = now() - interval '1 minute' where id in (:'c_old_ring', :'c_old_lock', :'c_ring');
select t.ok((select status::text = 'pending' from public.commands where id = :'c_old_ring'), 'C4 (contexte serveur) la date limite a pu être reculée pour le test');

select t.act(:'DA', true); set role authenticated;
select public.commands_pull(:'dev_a') as pull2 \gset
reset role;
select t.ok(not exists (select 1 from jsonb_array_elements(:'pull2'::jsonb) e where e ->> 'id' in (:'c_old_ring', :'c_ring')),
            'C4 une commande échue n''est jamais remise à l''appareil');
select t.ok((select status::text = 'expired' and result_code = 'expired_before_delivery' from public.commands where id = :'c_old_ring'),
            'C4 sonnerie jamais reçue → « expirée » (avant réception)');
select t.ok((select status::text = 'expired' and result_code = 'expired_before_execution' from public.commands where id = :'c_ring'),
            'C4 sonnerie reçue mais jamais exécutée → « expirée » (avant exécution)');
select t.ok((select status::text = 'pending' from public.commands where id = :'c_old_lock'),
            'C4 la relève du téléphone A ne touche pas aux commandes du téléphone B');

-- L'appareil peut lui-même déclarer expirée une commande réellement échue.
select t.act(:'DB', true); set role authenticated;
update public.commands set status = 'expired', result_code = 'expired_on_device' where id = :'c_old_lock';
reset role;
select t.ok((select status::text = 'expired' and result_code = 'expired_on_device' from public.commands where id = :'c_old_lock'),
            'C4 l''appareil marque « expirée » une commande dont la date limite est passée');

-- Passe serveur : appareil qui ne se reconnecte jamais.
select t.noact();
update public.commands set expires_at = now() - interval '1 minute' where id = :'c_b_pause';
select t.act(:'PD', false); set role authenticated;
select t.errstate('select app.expire_stale_commands()', '42501', 'C4 la passe serveur n''est pas appelable par un client');
reset role;
select t.noact();
select t.ok(app.expire_stale_commands() = 1, 'C4 la passe serveur marque la commande échue restante');
select t.ok((select status::text = 'expired' and result_code = 'expired_before_delivery' from public.commands where id = :'c_b_pause'),
            'C4 commande d''un appareil silencieux → « expirée » en base');
select t.ok(app.expire_stale_commands() = 0, 'C4 la passe serveur est rejouable sans effet');

-- =============================================================================
-- D1 — État de la supervision et protections dans device_status
-- =============================================================================
select t.act(:'DA', true); set role authenticated;
insert into public.device_status (family_id, child_id, device_id, supervision_state, perm_device_admin, battery_unrestricted, perm_notifications)
  values (:'fd', :'lea', :'dev_a', 'start_refused', false, false, true);
select t.errstate(format($q$insert into public.device_status (family_id, child_id, device_id, supervision_state) values (%L, %L, %L, 'caché')$q$, :'fd', :'lea', :'dev_a'),
            '23514', 'D1 état de supervision inconnu refusé');
reset role;
select t.act(:'PD', false); set role authenticated;
select t.ok((select supervision_state = 'start_refused' and perm_device_admin = false and battery_level is null
             from public.device_status where device_id = :'dev_a' order by captured_at desc limit 1),
            'D1 le parent voit « supervision arrêtée » et « administrateur retiré » (ligne réduite, sans batterie ni stockage)');
reset role;

-- =============================================================================
-- S1 — SOS : un épisode clos ne se rouvre pas, son début ne se modifie pas
-- =============================================================================
select t.act(:'DA', true); set role authenticated;
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dev_a') returning id as sos1 \gset
insert into public.sos_events (family_id, child_id, device_id) values (:'fd', :'lea', :'dev_a') returning id as sos2 \gset
reset role;
select t.act(:'PD', false); set role authenticated;
select t.errstate(format($q$update public.sos_events set started_at = now() - interval '1 day' where id = %L$q$, :'sos1'), '42501',
            'S1 un parent ne peut pas modifier le début d''un SOS');
select t.errstate(format($q$update public.sos_events set device_id = %L where id = %L$q$, :'dev_b', :'sos1'), '42501',
            'S1 un parent ne peut pas rattacher un SOS à un autre appareil');
update public.sos_events set status = 'acked', acked_by = :'PD', acked_at = now() where id = :'sos1';
select t.ok((select status::text = 'acked' from public.sos_events where id = :'sos1'), 'S1 le parent peut toujours acquitter un SOS');
select t.errstate(format($q$update public.sos_events set status = 'active' where id = %L$q$, :'sos1'), '42501',
            'S1 un SOS acquitté ne redevient pas « actif »');
update public.sos_events set status = 'resolved', ended_at = now() where id = :'sos1';
select t.ok((select status::text = 'resolved' from public.sos_events where id = :'sos1'), 'S1 le parent peut toujours clore un SOS');
select t.errstate(format($q$update public.sos_events set status = 'active', ended_at = null where id = %L$q$, :'sos1'), '42501',
            'S1 un parent ne peut pas rouvrir un SOS clos');
select t.errstate(format($q$update public.sos_events set ended_at = now() + interval '1 hour' where id = %L$q$, :'sos1'), '42501',
            'S1 la date de fin d''un SOS clos ne change plus');
reset role;
select t.act(:'DA', true); set role authenticated;
update public.sos_events set status = 'resolved', ended_at = now() where id = :'sos2';
select t.errstate(format($q$update public.sos_events set status = 'active' where id = %L$q$, :'sos2'), '42501',
            'S1 l''enfant ne peut pas non plus rouvrir un SOS clos');
select t.ok((select count(*) = 2 from public.sos_events where child_id = :'lea' and status::text = 'resolved'),
            'S1 l''enfant peut toujours clore son SOS');
reset role;
select t.noact();
