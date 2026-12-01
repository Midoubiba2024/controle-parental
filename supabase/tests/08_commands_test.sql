-- =============================================================================
-- Tests LOT 13d — commandes (date limite, résultat, relève, compte rendu
-- tardif, errcodes 55000 / 42501), branche « contexte serveur » du garde-fou,
-- état de la supervision dans device_status, garde-fou SOS côté parent, état
-- faisant autorité public.device_supervision_state (revue S2).
-- Exécuté par run.sh APRÈS 01 à 07 (outils t.* de 01 déjà créés). Crée ses
-- propres acteurs : ne dépend d'aucune donnée des tests précédents.
--
-- Identifiants (convention du banc, cf. en-tête de run.sh) : UUID
-- 13d00000-0000-0000-0000-00000000008N (8 = ce fichier), familles
-- « DURAND 13d-08 » (enfant Léa) et « LEROY 13d-08 », e-mails *-13d08@exemple.fr
-- (fictifs). Tout ce que ce fichier crée est supprimé à la fin, et vérifié.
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

\set PD  '13d00000-0000-0000-0000-000000000081'
\set PX  '13d00000-0000-0000-0000-000000000082'
\set DA  '13d00000-0000-0000-0000-000000000083'
\set DB  '13d00000-0000-0000-0000-000000000084'
\set DX  '13d00000-0000-0000-0000-000000000085'

select t.noact();
insert into auth.users (id, email, is_anonymous) values
  (:'PD', 'parent-13d08@exemple.fr', false),
  (:'PX', 'autre-parent-13d08@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'DA', true), (:'DB', true), (:'DX', true);

-- Famille DURAND : Léa, deux téléphones (A et B). Autre famille : un téléphone X.
select t.act(:'PD', false); set role authenticated;
select (public.create_family('DURAND 13d-08'))->>'id' as fd \gset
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
select (public.create_family('LEROY 13d-08'))->>'id' as fx \gset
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
-- Errcodes (contrat) : 55000 = état (déjà clôturée, pas encore expirée) ;
-- 42501 = interdit (statut, champ immuable, autre appareil).
select t.errstate(format($q$update public.commands set status = 'delivered' where id = %L$q$, :'c_lock'), '55000', 'C3 une commande exécutée ne bouge plus');
select t.errstate(format($q$update public.commands set status = 'failed', result_code = 'ring_in_call' where id = %L$q$, :'c_lock'), '55000', 'C3 une commande exécutée ne passe pas en échec');
select t.errstate(format($q$update public.commands set status = 'acked' where id = %L$q$, :'c_locate'), '55000', 'C3 une commande en échec ne bouge plus');
select t.errstate(format($q$update public.commands set status = 'cancelled' where id = %L$q$, :'c_pause'), '42501', 'C3 l''appareil ne peut pas annuler une commande');
select t.errstate(format($q$update public.commands set status = 'pending' where id = %L$q$, :'c_pause'), '42501', 'C3 l''appareil ne peut pas remettre une commande en attente');
select t.errstate(format($q$update public.commands set status = 'expired' where id = %L$q$, :'c_pause'), '55000', 'C3 l''appareil ne peut pas déclarer expirée une commande encore valable');
select t.errstate(format($q$update public.commands set payload = '{}'::jsonb where id = %L$q$, :'c_pause30'), '42501', 'C3 l''appareil ne peut pas modifier la charge utile');
select t.errstate(format($q$update public.commands set expires_at = now() + interval '1 day' where id = %L$q$, :'c_pause'), '42501', 'C3 l''appareil ne peut pas repousser la date limite');
select t.errstate(format($q$update public.commands set type = 'lock_now' where id = %L$q$, :'c_pause'), '42501', 'C3 l''appareil ne peut pas changer le type d''une commande');
select t.errstate(format($q$update public.commands set status = 'failed', result_code = 'Texte libre !' where id = %L$q$, :'c_ring'), '23514', 'C3 le résultat est un code court, jamais du texte libre');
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
-- C5 — Compte rendu TARDIF (revue S9) : une commande exécutée juste avant la
-- date limite mais dont le compte rendu arrive après (réseau coupé) a été
-- marquée « expirée (avant exécution) » par la relève ou par la passe serveur.
-- L'appareil peut alors rapporter ce qui s'est réellement passé : SA commande,
-- expired_before_execution seulement, vers acked / failed avec un code qui ne
-- commence pas par « expired ». Identité, charge utile, date limite immuables.
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_a', 'lock_now') returning id as c_late_lock \gset
reset role;
select t.act(:'DA', true); set role authenticated;
select public.commands_pull(:'dev_a') \g /dev/null
reset role;
select t.ok((select status::text = 'delivered' from public.commands where id = :'c_late_lock'), 'C5 (préparation) verrouillage reçu par le téléphone A');
-- Exécuté juste avant l'échéance, puis réseau coupé : le compte rendu n'arrive pas.
select t.noact();
update public.commands set expires_at = now() - interval '1 minute' where id in (:'c_late_lock', :'c_pause');
select t.act(:'DA', true); set role authenticated;
select public.commands_pull(:'dev_a') \g /dev/null
reset role;
select t.ok((select bool_and(status::text = 'expired' and result_code = 'expired_before_execution')
             from public.commands where id in (:'c_late_lock', :'c_pause')),
            'C5 (préparation) reçues puis échues → « expirées (avant exécution) »');

-- Ce qui reste refusé.
select t.act(:'DB', true); set role authenticated;
select t.errstate(format($q$update public.commands set status = 'acked', result_code = 'screen_locked' where id = %L$q$, :'c_late_lock'), '42501',
            'C5 compte rendu tardif refusé depuis un AUTRE appareil (même enfant)');
select t.errstate(format($q$update public.commands set status = 'acked', result_code = 'screen_locked' where id = %L$q$, :'c_old_lock'), '55000',
            'C5 une commande que l''appareil a lui-même déclarée expirée reste close');
reset role;
select t.act(:'DA', true); set role authenticated;
select t.errstate(format($q$update public.commands set status = 'acked', result_code = 'ring_played' where id = %L$q$, :'c_old_ring'), '55000',
            'C5 une commande expirée AVANT réception (expired_before_delivery) n''est jamais convertible');
select t.errstate(format($q$update public.commands set status = 'acked', result_code = 'expired_x' where id = %L$q$, :'c_late_lock'), '55000',
            'C5 compte rendu tardif refusé vers un code « expired… »');
select t.errstate(format($q$update public.commands set status = 'failed', result_code = 'expired_on_device' where id = %L$q$, :'c_late_lock'), '55000',
            'C5 compte rendu tardif refusé vers expired_on_device');
select t.errstate(format($q$update public.commands set status = 'acked', result_code = null where id = %L$q$, :'c_late_lock'), '55000',
            'C5 compte rendu tardif refusé sans code de résultat');
select t.errstate(format($q$update public.commands set status = 'delivered', result_code = 'screen_locked' where id = %L$q$, :'c_late_lock'), '55000',
            'C5 une commande expirée ne redevient pas « reçue »');
select t.errstate(format($q$update public.commands set status = 'acked', result_code = 'screen_locked', expires_at = now() + interval '1 hour' where id = %L$q$, :'c_late_lock'), '42501',
            'C5 la date limite reste immuable pendant un compte rendu tardif');
select t.errstate(format($q$update public.commands set status = 'acked', result_code = 'screen_locked', payload = '{"message":"x"}'::jsonb where id = %L$q$, :'c_late_lock'), '42501',
            'C5 la charge utile reste immuable pendant un compte rendu tardif');
-- Ce qui est accepté.
update public.commands set status = 'acked', acked_at = now(), result_code = 'screen_locked' where id = :'c_late_lock';
update public.commands set status = 'failed', result_code = 'paused_supervision_stopped' where id = :'c_pause';
reset role;
select t.ok((select status::text = 'acked' and result_code = 'screen_locked' and acked_at is not null
             from public.commands where id = :'c_late_lock'),
            'C5 compte rendu tardif accepté : expirée (avant exécution) → exécutée, « screen_locked »');
select t.ok((select status::text = 'failed' and result_code = 'paused_supervision_stopped' from public.commands where id = :'c_pause'),
            'C5 échec tardif accepté : expirée (avant exécution) → échec avec sa raison');
select t.act(:'DA', true); set role authenticated;
select t.errstate(format($q$update public.commands set status = 'failed', result_code = 'ring_in_call' where id = %L$q$, :'c_late_lock'), '55000',
            'C5 une commande acked (après compte rendu tardif) reste close');
select t.errstate(format($q$update public.commands set status = 'expired', result_code = 'expired_before_execution' where id = %L$q$, :'c_late_lock'), '55000',
            'C5 une commande acked ne redevient pas « expirée »');
reset role;
select t.act(:'PD', false); set role authenticated;
select t.ok((select result_code = 'screen_locked' from public.commands where id = :'c_late_lock'),
            'C5 le parent voit le résultat réel (« écran verrouillé ») au lieu de « non exécutée à temps »');
reset role;

-- =============================================================================
-- B1 — Branche « contexte serveur » du garde-fou (auth.uid() nul ET rôle de
-- session ni authenticated ni anon) : INATTEIGNABLE par un client PostgREST.
-- PostgREST fait set_config('role', <rôle du JWT>, true) à chaque requête ; une
-- fonction SECURITY DEFINER change current_user, PAS le paramètre « role ». Même
-- une mise à jour relayée par une fonction SECURITY DEFINER (propriétaire
-- postgres, RLS contournée) reste donc soumise aux règles « appareil ».
-- =============================================================================
create or replace function t.role_seen()
returns text language sql security definer set search_path = '' as $$
  select current_user::text || '/' || coalesce(current_setting('role', true), 'none');
$$;
create or replace function t.relay_expire(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.commands set status = 'expired', result_code = 'expired_by_relay' where id = p_id;
end $$;
grant execute on function t.role_seen(), t.relay_expire(uuid) to public;

select t.noact(); set role anon;
select t.ok(t.role_seen() = 'postgres/anon', 'B1 dans une fonction SECURITY DEFINER, le rôle de session reste « anon » (current_user = propriétaire)');
select t.errstate(format('select t.relay_expire(%L)', :'c_pause30'), '42501',
            'B1 requête anonyme (rôle anon, sans JWT) relayée par une fonction SECURITY DEFINER : pas de contexte serveur');
reset role;
-- Exactement comme PostgREST : rôle et claims posés par set_config(..., true).
begin;
select set_config('role', 'authenticated', true), set_config('request.jwt.claims', '{"role":"authenticated"}', true) \g /dev/null
select t.ok(t.role_seen() = 'postgres/authenticated' and auth.uid() is null, 'B1 (PostgREST) jeton authenticated sans « sub » : rôle de session authenticated, auth.uid() nul');
select t.errstate(format('select t.relay_expire(%L)', :'c_pause30'), '42501',
            'B1 jeton authenticated sans « sub » relayé : pas de contexte serveur');
commit;
reset role;
select t.ok((select status::text = 'delivered' from public.commands where id = :'c_pause30'), 'B1 la commande n''a pas bougé');
-- Contexte serveur réel (pg_cron, SQL Editor : aucun SET ROLE, aucun JWT) : libre.
begin;
select t.noact();
select t.ok(t.role_seen() = 'postgres/none', 'B1 contexte serveur : aucun rôle de session');
select t.relay_expire(:'c_pause30') \g /dev/null
select t.ok((select status::text = 'expired' from public.commands where id = :'c_pause30'), 'B1 en contexte serveur, la branche serveur s''applique (mise à jour libre)');
rollback;
select t.ok((select status::text = 'delivered' from public.commands where id = :'c_pause30'), 'B1 (annulé) la commande est restée « reçue »');
-- La clé service_role (serveur uniquement, jamais sur l'appareil) est un contexte serveur.
begin;
select t.noact(); set local role service_role;
select t.relay_expire(:'c_pause30') \g /dev/null
select t.ok((select status::text = 'expired' from public.commands where id = :'c_pause30'), 'B1 la clé service_role (serveur) est un contexte serveur');
rollback;

-- =============================================================================
-- D1 — État de la supervision et protections dans device_status
-- =============================================================================
select t.act(:'DA', true); set role authenticated;
insert into public.device_status (family_id, child_id, device_id, supervision_state, perm_device_admin, battery_unrestricted, perm_notifications, is_device_owner)
  values (:'fd', :'lea', :'dev_a', 'start_refused', false, false, true, true);
select t.errstate(format($q$insert into public.device_status (family_id, child_id, device_id, supervision_state) values (%L, %L, %L, 'caché')$q$, :'fd', :'lea', :'dev_a'),
            '23514', 'D1 état de supervision inconnu refusé');
reset role;
select t.act(:'PD', false); set role authenticated;
select t.ok((select supervision_state = 'start_refused' and perm_device_admin = false and battery_level is null
             from public.device_status where device_id = :'dev_a' order by captured_at desc limit 1),
            'D1 le parent voit « supervision arrêtée » et « administrateur retiré » (ligne réduite, sans batterie ni stockage)');
select t.ok((select is_device_owner from public.device_status where device_id = :'dev_a' order by captured_at desc limit 1),
            'D1 l''appareil déclare être propriétaire de l''appareil (is_device_owner), le parent le lit (policies existantes)');
reset role;
select t.ok(col_description('public.device_status'::regclass,
              (select attnum from pg_attribute where attrelid = 'public.device_status'::regclass and attname = 'is_device_owner')) is not null,
            'D1 device_status.is_device_owner est documentée (commentaire)');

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

-- =============================================================================
-- R — État de supervision FAISANT AUTORITÉ (revue S2) :
-- public.device_supervision_state(p_device). Seul {"state":"removed"} autorise
-- l'appareil à rendre (irréversiblement) le statut de propriétaire de
-- l'appareil. Une lecture vide de devices (RLS durcie, appartenance supprimée,
-- base restaurée) ne doit JAMAIS produire « removed ».
-- =============================================================================
\set DC  '13d00000-0000-0000-0000-000000000086'
\set DZ  '13d00000-0000-0000-0000-000000000087'
insert into auth.users (id, is_anonymous) values (:'DC', true), (:'DZ', true);
select t.act(:'PD', false); set role authenticated;
select (public.pairing_start(:'fd', :'lea', 'reinforced'))->>'code' as code_c \gset
reset role;
select t.act(:'DC', true); set role authenticated;
select public.pairing_complete(:'code_c', '{"platform":"android","model":"Téléphone C"}'::jsonb) ->> 'device_id' as dev_c \gset
reset role;
select t.act(:'PD', false); set role authenticated;
select (public.pairing_start(:'fd', :'lea', 'reinforced'))->>'code' as code_z \gset
reset role;
select t.act(:'DZ', true); set role authenticated;
select public.pairing_complete(:'code_z', '{"platform":"android","model":"Téléphone Z"}'::jsonb) ->> 'device_id' as dev_z \gset
reset role;
select t.ok(:'dev_c' is not null and :'dev_z' is not null, 'R (préparation) deux téléphones Renforcé de plus pour Léa (C et Z)');

-- R1 — Forme de la RPC et de la table des fins.
select t.ok((select prosecdef and proconfig @> array['search_path=""']
             from pg_proc where oid = 'public.device_supervision_state(uuid)'::regprocedure),
            'R1 device_supervision_state : SECURITY DEFINER, search_path vide');
select t.ok(has_function_privilege('authenticated', 'public.device_supervision_state(uuid)', 'execute')
            and not has_function_privilege('anon', 'public.device_supervision_state(uuid)', 'execute')
            and not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                            where p.oid = 'public.device_supervision_state(uuid)'::regprocedure
                              and a.grantee = 0),
            'R1 device_supervision_state : EXECUTE pour authenticated seulement (ni PUBLIC, ni anon)');
select t.ok((select relrowsecurity from pg_class where oid = 'app.device_endings'::regclass)
            and not exists (select 1 from pg_policies where schemaname = 'app' and tablename = 'device_endings')
            and not has_table_privilege('authenticated', 'app.device_endings', 'select, insert, update, delete, truncate')
            and not has_table_privilege('anon', 'app.device_endings', 'select, insert, update, delete, truncate'),
            'R1 app.device_endings : RLS activée sans policy, aucun droit pour anon / authenticated');

-- R2 — Appareil actif.
select t.act(:'DA', true); set role authenticated;
select t.ok((select count(*) from public.devices where id = :'dev_a') = 1, 'R2 un appareil actif lit sa propre ligne devices (SELECT sous son JWT)');
select t.ok(public.device_supervision_state(:'dev_a') = '{"state":"active"}'::jsonb, 'R2 appareil actif → {"state":"active"}');
select t.ok(public.device_supervision_state(null) = '{"state":"unknown"}'::jsonb
            and public.device_supervision_state(gen_random_uuid()) = '{"state":"unknown"}'::jsonb,
            'R2 appareil absent ou inconnu → {"state":"unknown"}');
select t.errstate('select count(*) from app.device_endings', '42501', 'R2 un appareil ne lit pas la table des fins');
select t.errstate(format($q$insert into app.device_endings (device_id, auth_user_id, reason) values (%L, %L, 'erased')$q$, :'dev_b', :'DA'), '42501',
            'R2 un appareil ne peut pas fabriquer la fin d''un appareil');
reset role;
select t.act(:'DB', true); set role authenticated;
select t.ok(public.device_supervision_state(:'dev_a') = '{"state":"unknown"}'::jsonb, 'R2 un autre appareil du même enfant interrogeant A → unknown');
reset role;
select t.act(:'DX', true); set role authenticated;
select t.ok(public.device_supervision_state(:'dev_a') = '{"state":"unknown"}'::jsonb, 'R2 un appareil d''une autre famille interrogeant A → unknown');
reset role;
select t.act(:'PD', false); set role authenticated;
select t.ok(public.device_supervision_state(:'dev_a') = '{"state":"unknown"}'::jsonb, 'R2 le parent interrogeant A → unknown');
reset role;
select t.noact(); set role anon;
select t.errstate(format('select public.device_supervision_state(%L)', :'dev_a'), '42501', 'R2 anon → refusé (aucun droit EXECUTE)');
reset role;

-- R3 — Retiré par le parent (révocation).
select t.act(:'DC', true); set role authenticated;
select t.ok(public.device_supervision_state(:'dev_c') = '{"state":"active"}'::jsonb, 'R3 (préparation) téléphone C actif');
reset role;
select t.act(:'PD', false); set role authenticated;
update public.devices set revoked_at = now() where id = :'dev_c';
select t.ok(public.device_supervision_state(:'dev_c') = '{"state":"unknown"}'::jsonb, 'R3 le parent interrogeant C retiré → unknown');
reset role;
select t.act(:'DC', true); set role authenticated;
select t.ok(public.device_supervision_state(:'dev_c') = '{"state":"removed","reason":"parent_removed"}'::jsonb,
            'R3 retiré par le parent → {"state":"removed","reason":"parent_removed"}');
select t.ok(not exists (select 1 from public.devices where id = :'dev_c'),
            'R3 (rappel) la lecture de devices ne voit plus rien : c''est la RPC qui fait foi');
reset role;
select t.act(:'DA', true); set role authenticated;
select t.ok(public.device_supervision_state(:'dev_c') = '{"state":"unknown"}'::jsonb,
            'R3 un autre appareil n''apprend pas qu''un appareil a été retiré (unknown)');
reset role;
select t.ok((select count(*) = 1 and bool_and(auth_user_id = :'DC' and reason = 'parent_removed')
             from app.device_endings where device_id = :'dev_c'),
            'R3 une seule trace (appareil, compte, parent_removed)');
-- Retiré PUIS supprimé : la première raison reste (on conflict do nothing).
select t.act(:'PD', false); set role authenticated;
delete from public.devices where id = :'dev_c';
reset role;
select t.act(:'DC', true); set role authenticated;
select t.ok(public.device_supervision_state(:'dev_c') = '{"state":"removed","reason":"parent_removed"}'::jsonb,
            'R3 retiré puis supprimé : toujours removed / parent_removed');
reset role;
-- Appareil historique sans compte d'appareil : aucune trace (personne pour la lire).
select t.act(:'PD', false); set role authenticated;
insert into public.devices (family_id, child_id, label) values (:'fd', :'lea', 'Ancien téléphone') returning id as dev_old \gset
update public.devices set revoked_at = now() where id = :'dev_old';
reset role;
select t.ok(not exists (select 1 from app.device_endings where device_id = :'dev_old'), 'R3 appareil historique sans compte : pas de trace');

-- R4 — Appartenance supprimée SANS révocation (RLS « durcie », incident) :
-- la lecture de devices devient vide, mais jamais « removed ».
select t.noact();
delete from public.memberships where user_id = :'DB';
select t.act(:'DB', true); set role authenticated;
select t.ok(not exists (select 1 from public.devices where id = :'dev_b'),
            'R4 appartenance supprimée : la lecture de devices est vide (ancien signal, ambigu)');
select public.device_supervision_state(:'dev_b') as st_b \gset
reset role;
select t.ok(:'st_b'::jsonb ->> 'state' in ('active', 'unknown'), 'R4 appartenance supprimée → ' || :'st_b' || ', jamais removed');
select t.ok(:'st_b'::jsonb = '{"state":"active"}'::jsonb, 'R4 la ligne devices non révoquée fait foi : active');
select t.ok(not exists (select 1 from app.device_endings where device_id = :'dev_b'), 'R4 aucune trace de fin');

-- R5 — Supprimé par l'effacement RGPD (cascade depuis children).
select t.act(:'PX', false); set role authenticated;
select public.rgpd_delete_child(:'cx') \g /dev/null
reset role;
select t.ok(not exists (select 1 from public.devices where id = :'dev_x'), 'R5 (préparation) effacement RGPD de l''enfant voisin : appareil X supprimé');
select t.act(:'DX', true); set role authenticated;
select t.ok(public.device_supervision_state(:'dev_x') = '{"state":"removed","reason":"erased"}'::jsonb,
            'R5 supprimé par l''effacement RGPD (rgpd_delete_child) → {"state":"removed","reason":"erased"}');
reset role;
select t.act(:'DA', true); set role authenticated;
select t.ok(public.device_supervision_state(:'dev_x') = '{"state":"unknown"}'::jsonb, 'R5 un appareil d''une autre famille interrogeant X effacé → unknown');
reset role;

-- R6 — Compte auth de l'appareil supprimé (devices_guard : revoked_at posé,
-- auth_user_id → NULL) : aucune trace, personne ne pourrait la lire.
select t.noact();
delete from auth.users where id = :'DZ';
select t.ok((select revoked_at is not null and auth_user_id is null from public.devices where id = :'dev_z'),
            'R6 (préparation) compte supprimé : appareil révoqué par devices_guard');
select t.ok(not exists (select 1 from app.device_endings where device_id = :'dev_z'), 'R6 compte supprimé : aucune trace de fin');
select t.act(:'DZ', true); set role authenticated;
select t.ok(public.device_supervision_state(:'dev_z') = '{"state":"unknown"}'::jsonb, 'R6 ancien jeton de ce compte → unknown, jamais removed');
reset role;
select t.noact();

-- =============================================================================
-- Nettoyage : tout ce que ce fichier a créé (convention de run.sh).
-- Familles → cascade (enfants, appareils, commandes, SOS, device_status, codes,
-- appartenances, audit_log) ; la suppression des appareils en cascade écrit leur
-- trace de fin dans app.device_endings (table de CE lot, écrite par CE fichier :
-- elle est donc nettoyée et vérifiée ici) ; puis comptes auth
-- (→ app.pairing_attempts en cascade).
-- =============================================================================
-- Outil de nettoyage (identique à celui de 04 à 07 : chaque fichier est autonome).
create or replace function t.leftovers(p_tables text[], p_ids uuid[])
returns table (tbl text, col text, n bigint) language plpgsql as $$
declare r record; v_tbl text;
begin
  foreach v_tbl in array p_tables loop
    if to_regclass(v_tbl) is null then
      raise exception 'ECHEC t.leftovers : table % introuvable (liste des tables écrites à mettre à jour)', v_tbl;
    end if;
  end loop;
  for r in
    select format('%I.%I', s.nspname, c.relname) as rel, a.attname
      from pg_attribute a
      join pg_class c     on c.oid = a.attrelid
      join pg_namespace s on s.oid = c.relnamespace
     where c.oid in (select to_regclass(x) from unnest(p_tables) x)
       and a.atttypid = 'uuid'::regtype and a.attnum > 0 and not a.attisdropped
     order by 1, 2
  loop
    execute format('select count(*) from %s where %I = any($1)', r.rel, r.attname) into n using p_ids;
    if n > 0 then
      tbl := r.rel; col := r.attname;
      return next;
    end if;
  end loop;
end $$;

\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.commands,public.device_status,public.sos_events,app.device_endings}'
select t.noact();
delete from public.families where id in (:'fd', :'fx');
delete from app.device_endings
 where device_id in (:'dev_a', :'dev_b', :'dev_c', :'dev_x', :'dev_z', :'dev_old');
delete from auth.users where id in (:'PD', :'PX', :'DA', :'DB', :'DX', :'DC', :'DZ');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'PD', :'PX', :'DA', :'DB', :'DX', :'DC', :'DZ', :'fd', :'fx', :'lea', :'cx',
                         :'dev_a', :'dev_b', :'dev_c', :'dev_x', :'dev_z', :'dev_old']::uuid[]) \gset
select t.ok(:'restes' = '',
            'L13D nettoyage : plus aucune ligne des tables écrites par le fichier ne référence ses familles, enfants, appareils et comptes'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
