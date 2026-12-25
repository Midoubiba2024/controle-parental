-- =============================================================================
-- Tests LOT 19 — message des parents en plein écran (#38) et arrêt de la
-- sonnerie (#39) : niveau du message, commande ring_stop, accusés de l'appareil
-- (public.command_receipts, RPC public.command_receipt) et leur cloisonnement.
-- Exécuté par run.sh APRÈS 01 à 08 (outils t.* de 01 et 08 déjà créés). Crée
-- ses propres acteurs : ne dépend d'aucune donnée des tests précédents.
--
-- Identifiants (convention du banc, cf. en-tête de run.sh) : UUID
-- 19000000-0000-0000-0000-00000000009N (9 = ce fichier), familles
-- « DURAND 19-09 » (enfant Léa) et « LEROY 19-09 », e-mails *-1909@exemple.fr
-- (fictifs). Tout ce que ce fichier crée est supprimé à la fin, et vérifié.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PD  '19000000-0000-0000-0000-000000000091'
\set PX  '19000000-0000-0000-0000-000000000092'
\set DA  '19000000-0000-0000-0000-000000000093'
\set DB  '19000000-0000-0000-0000-000000000094'
\set DX  '19000000-0000-0000-0000-000000000095'

select t.noact();
insert into auth.users (id, email, is_anonymous) values
  (:'PD', 'parent-1909@exemple.fr', false),
  (:'PX', 'autre-parent-1909@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'DA', true), (:'DB', true), (:'DX', true);

-- Famille DURAND : Léa, deux téléphones (A et B). Autre famille : un téléphone X.
select t.act(:'PD', false); set role authenticated;
select (public.create_family('DURAND 19-09'))->>'id' as fd \gset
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
select (public.create_family('LEROY 19-09'))->>'id' as fx \gset
insert into public.children (family_id, display_name) values (:'fx', 'Enfant voisin') returning id as cx \gset
select (public.pairing_start(:'fx', :'cx', 'standard'))->>'code' as code_x \gset
reset role;
select t.act(:'DX', true); set role authenticated;
select public.pairing_complete(:'code_x', '{"platform":"android","model":"Téléphone X"}'::jsonb) ->> 'device_id' as dev_x \gset
reset role;
select t.ok(:'dev_a' is not null and :'dev_b' is not null and :'dev_x' is not null, 'L19 mise en place : trois appareils appairés');

-- =============================================================================
-- M1 — Niveau du message, commande ring_stop
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
insert into public.commands (family_id, child_id, device_id, type, payload)
  values (:'fd', :'lea', :'dev_a', 'message', '{"message": "Viens dîner, c''est prêt !", "level": "important"}') returning id as m_imp \gset
insert into public.commands (family_id, child_id, device_id, type, payload)
  values (:'fd', :'lea', :'dev_a', 'message', '{"message": "Rentre avant 19 h", "level": "important"}') returning id as m_imp2 \gset
insert into public.commands (family_id, child_id, device_id, type, payload)
  values (:'fd', :'lea', :'dev_a', 'message', '{"message": "Bonne nuit", "level": "important"}') returning id as m_imp3 \gset
insert into public.commands (family_id, child_id, device_id, type, payload)
  values (:'fd', :'lea', :'dev_a', 'message', '{"message": "À tout à l''heure", "level": "normal"}') returning id as m_norm \gset
insert into public.commands (family_id, child_id, device_id, type, payload)
  values (:'fd', :'lea', :'dev_a', 'message', '{"message": "Sans niveau (console d''avant)"}') returning id as m_old \gset
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_a', 'ring') returning id as r1 \gset
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_a', 'ring_stop') returning id as rs \gset
select t.ok((select count(*) = 3 from public.commands where id in (:'m_imp', :'m_norm', :'m_old') and status::text = 'pending'),
            'M1 messages Important, Normal et sans niveau acceptés');
select t.ok((select expires_at between now() + interval '1 minute 50 seconds' and now() + interval '2 minutes 10 seconds'
             from public.commands where id = :'rs'),
            'M1 « Arrêter la sonnerie » : 2 minutes pour être reçue (une sonnerie dure 60 s au plus)');
select t.ok((select expires_at between now() + interval '119 minutes' and now() + interval '121 minutes' from public.commands where id = :'m_imp'),
            'M1 message Important : 2 heures pour être reçu, comme avant');
select t.errstate(format($q$insert into public.commands (family_id, child_id, device_id, type, payload) values (%L, %L, %L, 'message', '{"message": "x", "level": "urgent"}')$q$, :'fd', :'lea', :'dev_a'),
            '22023', 'M1 niveau inconnu refusé');
select t.errstate(format($q$insert into public.commands (family_id, child_id, device_id, type, payload) values (%L, %L, %L, 'message', '{"message": "x", "level": 2}')$q$, :'fd', :'lea', :'dev_a'),
            '22023', 'M1 niveau non textuel refusé');
select t.errstate(format($q$insert into public.commands (family_id, child_id, device_id, type, payload) values (%L, %L, %L, 'ring', '{"level": "important"}')$q$, :'fd', :'lea', :'dev_a'),
            '22023', 'M1 niveau refusé hors commande message');
reset role;

-- =============================================================================
-- M2 — Les accusés ne s'écrivent QUE par la RPC (aucune écriture directe)
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
select t.errstate(format($q$insert into public.command_receipts (command_id, family_id, child_id, device_id, read_at) values (%L, %L, %L, %L, now())$q$, :'m_imp', :'fd', :'lea', :'dev_a'),
            '42501', 'M2 le parent ne peut pas écrire un accusé (il ne peut pas se faire croire que c''est lu)');
select t.errstate(format('select public.command_receipt(%L, %L)', :'m_imp', 'read'),
            '42501', 'M2 le parent ne peut pas marquer lu par la RPC');
reset role;
select t.act(:'DA', true); set role authenticated;
select t.errstate(format($q$insert into public.command_receipts (command_id, family_id, child_id, device_id, read_at) values (%L, %L, %L, %L, now())$q$, :'m_imp', :'fd', :'lea', :'dev_a'),
            '42501', 'M2 l''appareil ne peut pas écrire un accusé directement');
-- Message pas encore relevé ni affiché : rien à marquer lu.
select t.errstate(format('select public.command_receipt(%L, %L)', :'m_imp', 'read'),
            '55000', 'M2 un message pas encore affiché ne peut pas être marqué lu');
-- Relève puis affichage (compte rendu « exécuté »).
select jsonb_array_length(public.commands_pull(:'dev_a')) as n_pull \gset
update public.commands set status = 'acked', acked_at = now(), result_code = 'message_fullscreen' where id in (:'m_imp', :'m_imp2', :'m_imp3');
update public.commands set status = 'acked', acked_at = now(), result_code = 'message_shown' where id in (:'m_norm', :'m_old');
update public.commands set status = 'acked', acked_at = now(), result_code = 'ringing' where id = :'r1';
update public.commands set status = 'acked', acked_at = now(), result_code = 'ring_stopped' where id = :'rs';
reset role;
select t.ok(:n_pull = 7, 'M2 l''appareil relève ses 7 commandes (dont ring_stop)');

-- =============================================================================
-- M3 — Accusé de lecture : seul l'appareil destinataire
-- =============================================================================
select t.act(:'DB', true); set role authenticated;
select t.errstate(format('select public.command_receipt(%L, %L)', :'m_imp', 'read'),
            '42501', 'M3 l''autre téléphone de Léa ne peut pas marquer lu un message destiné au téléphone A');
reset role;
select t.act(:'DX', true); set role authenticated;
select t.errstate(format('select public.command_receipt(%L, %L)', :'m_imp', 'read'),
            '42501', 'M3 un appareil d''une autre famille ne peut pas marquer lu');
select t.ok((select count(*) = 0 from public.command_receipts), 'M3 un appareil d''une autre famille ne lit aucun accusé');
reset role;
select t.act(:'DA', true); set role authenticated;
select t.errstate(format('select public.command_receipt(%L, %L)', :'r1', 'read'),
            '22023', 'M3 « lu » refusé pour une commande qui n''est pas un message');
select t.errstate(format('select public.command_receipt(%L, %L, 0, %L)', :'m_imp', 'read', 'parent'),
            '22023', 'M3 « lu » n''a pas de raison');
select t.errstate(format('select public.command_receipt(%L, %L)', :'m_imp', 'vu'),
            '22023', 'M3 événement inconnu refusé');
select t.errstate(format('select public.command_receipt(%L, %L)', gen_random_uuid(), 'read'),
            '42501', 'M3 commande inconnue : même réponse qu''un appareil étranger (rien n''est révélé)');
reset role;
-- Message reçu il y a 10 minutes (contexte serveur : la garde des commandes le permet).
select t.noact();
update public.commands set delivered_at = now() - interval '10 minutes' where id = :'m_imp';
select t.act(:'DA', true); set role authenticated;
-- « J'ai lu » touché il y a 30 s (réseau revenu depuis) : l'heure est celle du geste.
select (public.command_receipt(:'m_imp', 'read', 30000)) ->> 'read_at' as read1 \gset
-- Âge plus grand que le temps écoulé depuis la réception : borné à la réception.
select (public.command_receipt(:'m_imp2', 'read', 3600000)) ->> 'read_at' as read_floor \gset
reset role;
select t.ok(:'read_floor'::timestamptz >= (select delivered_at from public.commands where id = :'m_imp2'),
            'M3 âge trop grand : heure de lecture bornée à la réception du message');
select t.ok((select read_at between now() - interval '31 seconds' and now() - interval '29 seconds'
             from public.command_receipts where command_id = :'m_imp'),
            'M3 heure de lecture = heure du geste (temps écoulé mesuré sur le téléphone)');
select t.act(:'DA', true); set role authenticated;
select public.command_receipt(:'m_imp', 'read', 0) ->> 'read_at' as read2 \gset
select t.ok(:'read1' = :'read2', 'M3 accusé rejoué : la première heure de lecture est conservée');
select public.command_receipt(:'m_imp3', 'read', -5000) ->> 'read_at' as read_neg \gset
-- Message Normal (une notification, sans « J'ai lu ») ou sans niveau : pas d'accusé de lecture.
select t.errstate(format('select public.command_receipt(%L, %L)', :'m_norm', 'read'),
            '22023', 'M3 « lu » refusé pour un message Normal');
select t.errstate(format('select public.command_receipt(%L, %L)', :'m_old', 'read'),
            '22023', 'M3 « lu » refusé pour un message sans niveau (console d''avant le LOT 19)');
select t.ok(:'read_neg'::timestamptz <= now(), 'M3 âge négatif : jamais une heure de lecture dans le futur');
select t.ok((select count(*) = 3 from public.command_receipts), 'M3 l''appareil destinataire lit ses accusés');
reset role;

-- Le parent lit « Lu à … » ; l'autre famille ne voit rien.
select t.act(:'PD', false); set role authenticated;
select t.ok((select read_at is not null and device_id = :'dev_a' from public.command_receipts where command_id = :'m_imp'),
            'M3 le parent de la famille lit l''heure de lecture');
select t.ok((select r.read_at is not null from public.commands c join public.command_receipts r on r.command_id = c.id where c.id = :'m_imp'),
            'M3 la console peut joindre commande et accusé');
select t.errstate(format($q$update public.command_receipts set read_at = null where command_id = %L$q$, :'m_imp'),
            '42501', 'M3 le parent ne peut pas effacer une lecture');
reset role;
select t.act(:'PX', false); set role authenticated;
select t.ok((select count(*) = 0 from public.command_receipts), 'M3 un parent d''une autre famille ne voit aucun accusé');
reset role;
select t.act(:'DB', true); set role authenticated;
select t.ok((select count(*) = 0 from public.command_receipts), 'M3 l''autre téléphone du même enfant ne lit pas les accusés du téléphone A');
reset role;

-- =============================================================================
-- M4 — Fin de la sonnerie et sa raison
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_a', 'ring') returning id as r_fail \gset
reset role;
select t.act(:'DA', true); set role authenticated;
select jsonb_array_length(public.commands_pull(:'dev_a')) as n_pull2a \gset
update public.commands set status = 'failed', result_code = 'ring_in_call' where id = :'r_fail';
reset role;
-- LOT 29 (0090) : deux sonneries identiques n'attendent plus ensemble ; la seconde part
-- une fois la première relevée.
select t.act(:'PD', false); set role authenticated;
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_a', 'ring') returning id as r2 \gset
reset role;
select t.act(:'DA', true); set role authenticated;
select jsonb_array_length(public.commands_pull(:'dev_a')) as n_pull2b \gset
select t.errstate(format('select public.command_receipt(%L, %L, 0, %L)', :'r2', 'ring_end', 'timeout'),
            '55000', 'M4 sonnerie pas encore lancée : pas de fin à rapporter');
update public.commands set status = 'acked', acked_at = now(), result_code = 'ringing' where id = :'r2';
select t.errstate(format('select public.command_receipt(%L, %L, 0, %L)', :'r_fail', 'ring_end', 'timeout'),
            '55000', 'M4 une sonnerie refusée (appel en cours) n''a pas de fin');
select t.errstate(format('select public.command_receipt(%L, %L, 0, %L)', :'r1', 'ring_end', 'oubli'),
            '22023', 'M4 raison inconnue refusée');
select t.errstate(format('select public.command_receipt(%L, %L, 0, %L)', :'r1', 'ring_end', 'call'),
            '22023', 'M4 confidentialité : la raison « call » (début d''un appel) est refusée — aucune donnée dérivée d''un appel');
select t.errstate(format('select public.command_receipt(%L, %L)', :'r1', 'ring_end'),
            '22023', 'M4 fin de sonnerie sans raison refusée');
select t.errstate(format('select public.command_receipt(%L, %L, 0, %L)', :'m_imp', 'ring_end', 'parent'),
            '22023', 'M4 fin de sonnerie refusée pour un message');
select t.errstate(format('select public.command_receipt(%L, %L, 0, %L)', :'rs', 'ring_end', 'parent'),
            '22023', 'M4 la commande « arrêter » n''est pas une sonnerie');
select public.command_receipt(:'r1', 'ring_end', 2000, 'child_button') ->> 'ring_end_reason' as why1 \gset
select public.command_receipt(:'r1', 'ring_end', 0, 'timeout') ->> 'ring_end_reason' as why1b \gset
select public.command_receipt(:'r2', 'ring_end', 0, 'parent') ->> 'ring_end_reason' as why2 \gset
reset role;
select t.ok(:n_pull2a = 1 and :n_pull2b = 1, 'M4 deux nouvelles sonneries relevées, une par relève');
select t.ok(:'why1' = 'child_button' and :'why1b' = 'child_button',
            'M4 « arrêtée par l''enfant » ; un second accusé ne réécrit pas la première raison');
select t.ok(:'why2' = 'parent', 'M4 « arrêtée par vous » (commande ring_stop)');
select t.ok((select ring_ended_at >= (select acked_at from public.commands where id = :'r1') - interval '1 second'
                    and ring_ended_at <= now()
             from public.command_receipts where command_id = :'r1'),
            'M4 heure de fin bornée par le lancement de la sonnerie');
select t.act(:'DB', true); set role authenticated;
select t.errstate(format('select public.command_receipt(%L, %L, 0, %L)', :'r1', 'ring_end', 'child_key'),
            '42501', 'M4 un autre appareil ne peut pas rapporter la fin de cette sonnerie');
reset role;
select t.act(:'PD', false); set role authenticated;
select t.ok((select string_agg(ring_end_reason, ',' order by ring_end_reason) = 'child_button,parent'
             from public.command_receipts where command_id in (:'r1', :'r2')),
            'M4 le parent lit l''état final de chaque sonnerie');
reset role;

-- Droit d'accès (0067) : les accusés de Léa sont exportables, et la clé command_receipts
-- figure dans l'export complet (registre app.rgpd_export_parts du LOT 17).
select t.act(:'PD', false); set role authenticated;
select app.export_command_receipts(:'lea') as receipts_lea \gset
select public.export_child_data(:'lea') as export_lea \gset
reset role;
select t.ok(jsonb_array_length(:'receipts_lea'::jsonb) = 5
            and (:'receipts_lea'::jsonb) @> jsonb_build_array(jsonb_build_object('command_id', :'r2', 'ring_end_reason', 'parent')),
            'M4 export RGPD : les 5 accusés de Léa (lectures, fins de sonnerie) sont exportables');
select t.ok(exists (select 1 from app.rgpd_export_parts where key = 'command_receipts' and fn = 'app.export_command_receipts'),
            'M4 export RGPD : inscription au registre app.rgpd_export_parts (LOT 17)');
select t.ok(jsonb_array_length(:'export_lea'::jsonb -> 'command_receipts') = 5,
            'M4 export RGPD : clé command_receipts dans l''export complet de Léa');
select t.act(:'PX', false); set role authenticated;
select t.ok(jsonb_array_length(app.export_command_receipts(:'lea')) = 0,
            'M4 export RGPD : un parent d''une autre famille n''exporte aucun accusé de Léa');
reset role;

-- Contrainte : raison et heure vont ensemble ; raisons connues seulement (défense en profondeur).
select t.noact();
select t.errstate(format($q$update public.command_receipts set ring_end_reason = 'oubli' where command_id = %L$q$, :'r1'),
            '23514', 'M4 contrainte : raison de fin inconnue refusée même côté serveur');
select t.errstate(format($q$update public.command_receipts set ring_end_reason = 'call' where command_id = %L$q$, :'r1'),
            '23514', 'M4 contrainte : « call » refusé même côté serveur (confidentialité des appels)');
select t.errstate(format($q$update public.command_receipts set ring_ended_at = null where command_id = %L$q$, :'r1'),
            '23514', 'M4 contrainte : pas de raison sans heure de fin');

-- =============================================================================
-- M5 — Appareil retiré : plus aucun accusé ; cascade avec la commande
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
insert into public.commands (family_id, child_id, device_id, type, payload)
  values (:'fd', :'lea', :'dev_a', 'message', '{"message": "Dernier message", "level": "important"}') returning id as m_last \gset
reset role;
select t.act(:'DA', true); set role authenticated;
select jsonb_array_length(public.commands_pull(:'dev_a')) as n_pull3 \gset
update public.commands set status = 'acked', acked_at = now(), result_code = 'message_shown' where id = :'m_last';
reset role;
select t.noact();
update public.devices set revoked_at = now() where id = :'dev_a';
select t.act(:'DA', true); set role authenticated;
select t.errstate(format('select public.command_receipt(%L, %L)', :'m_last', 'read'),
            '42501', 'M5 appareil retiré : plus d''accusé de lecture (aucune donnée d''un autre appairage)');
select t.ok((select count(*) = 0 from public.command_receipts), 'M5 appareil retiré : il ne lit plus ses accusés');
reset role;
select t.noact();
delete from public.commands where id = :'m_imp';
select t.ok(not exists (select 1 from public.command_receipts where command_id = :'m_imp'),
            'M5 accusé supprimé avec sa commande (purge à 30 jours, effacement RGPD)');
select t.ok(not has_table_privilege('anon', 'public.command_receipts', 'select')
            and not has_function_privilege('anon', 'public.command_receipt(uuid, text, bigint, text)', 'execute')
            and not has_table_privilege('authenticated', 'public.command_receipts', 'insert')
            and not has_table_privilege('authenticated', 'public.command_receipts', 'update')
            and not has_table_privilege('authenticated', 'public.command_receipts', 'delete'),
            'M5 droits : rien pour anon, lecture seule pour les comptes connectés');

-- =============================================================================
-- M6 — Garde-fous génériques du LOT 15 appliqués à la nouvelle table
-- =============================================================================
select t.ok(exists (select 1 from pg_policy where polrelid = 'public.command_receipts'::regclass and polname = 'mfa_required' and not polpermissive),
            'M6 LOT 15 : politique restrictive mfa_required sur command_receipts');
select t.ok(exists (select 1 from pg_trigger where tgrelid = 'public.command_receipts'::regclass and tgname = 'zz_family_consistency'),
            'M6 LOT 15 : déclencheur zz_family_consistency sur command_receipts');
select t.ok(exists (select 1 from app.retention_rules where name = 'command_receipts' and relation = 'public.command_receipts' and keep = interval '30 days'),
            'M6 LOT 15 : conservation 30 jours inscrite au registre app.retention_rules');

-- =============================================================================
-- Nettoyage : tout ce que ce fichier a créé (convention de run.sh).
-- =============================================================================
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.commands,public.command_receipts,app.device_endings}'
select t.noact();
delete from public.families where id in (:'fd', :'fx');
delete from app.device_endings where device_id in (:'dev_a', :'dev_b', :'dev_x');
delete from auth.users where id in (:'PD', :'PX', :'DA', :'DB', :'DX');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'PD', :'PX', :'DA', :'DB', :'DX', :'fd', :'fx', :'lea', :'cx',
                         :'dev_a', :'dev_b', :'dev_x']::uuid[]) \gset
select t.ok(:'restes' = '',
            'L19 nettoyage : plus aucune ligne des tables écrites par le fichier ne référence ses familles, enfants, appareils et comptes'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
