-- =============================================================================
-- Tests LOT 30 — Direct : relevé chaque minute quand la console est ouverte,
-- commandes rapides, heure du serveur (migrations 0092 à 0094).
-- Lancé tout seul par run.sh, sur le schéma final (outils t.* de 01, 04 et 08).
--   P battement de la console (public.parent_watch_beat) : droits, réponse
--   V validité fixée par le serveur (90 s), lue par le téléphone (device_sync_hint)
--   R mode rapide des commandes : deux parents ne se gênent pas
--   A appels « comme l'ancienne version » (console et appli enfant en service)
--   C capacité déclarée par l'appli enfant (public.device_direct_ack)
--   H heure du serveur : commands.acked_at, aux deux sorties de la garde
--   E rien d'autre ne change : règles, journal, conservation, export
--
-- Identifiants (convention du banc, en-tête de run.sh) : UUID 30000000-…, familles
-- « DURAND 30 » (Léa, Hugo) et « LEROY 30 », e-mails *-30@exemple.fr (fictifs).
-- Tout ce que ce fichier crée est supprimé à la fin, et vérifié.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PD  '30000000-0000-0000-0000-000000000001'
\set PD2 '30000000-0000-0000-0000-000000000002'
\set PX  '30000000-0000-0000-0000-000000000003'
\set DL  '30000000-0000-0000-0000-000000000011'
\set DL2 '30000000-0000-0000-0000-000000000012'
\set DH  '30000000-0000-0000-0000-000000000013'
\set DX  '30000000-0000-0000-0000-000000000014'

select t.noact();
insert into auth.users (id, email, is_anonymous) values
  (:'PD', 'parent-30@exemple.fr', false), (:'PD2', 'parent2-30@exemple.fr', false), (:'PX', 'autre-parent-30@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'DL', true), (:'DL2', true), (:'DH', true), (:'DX', true);

-- Famille DURAND : Léa (deux téléphones), Hugo (un téléphone), deux parents.
select t.act(:'PD', false); set role authenticated;
select (public.create_family('DURAND 30'))->>'id' as fd \gset
insert into public.children (family_id, display_name) values (:'fd', 'Léa') returning id as lea \gset
insert into public.children (family_id, display_name) values (:'fd', 'Hugo') returning id as hugo \gset
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code_l \gset
select (public.pairing_start(:'fd', :'hugo', 'standard'))->>'code' as code_h \gset
reset role;
insert into public.memberships (family_id, user_id, role) values (:'fd', :'PD2', 'parent');
select t.act(:'DL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"SM-E2E01"}'::jsonb) ->> 'device_id' as dev_l \gset
reset role;
select t.act(:'DH', true); set role authenticated;
select public.pairing_complete(:'code_h', '{"platform":"android","model":"SM-E2E01"}'::jsonb) ->> 'device_id' as dev_h \gset
reset role;
select t.act(:'PD', false); set role authenticated;
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code_l2 \gset
reset role;
select t.act(:'DL2', true); set role authenticated;
select public.pairing_complete(:'code_l2', '{"platform":"android","model":"SM-E2E01"}'::jsonb) ->> 'device_id' as dev_l2 \gset
reset role;
-- Autre famille.
select t.act(:'PX', false); set role authenticated;
select (public.create_family('LEROY 30'))->>'id' as fx \gset
insert into public.children (family_id, display_name) values (:'fx', 'Enfant voisin') returning id as cx \gset
select (public.pairing_start(:'fx', :'cx', 'standard'))->>'code' as code_x \gset
reset role;
select t.act(:'DX', true); set role authenticated;
select public.pairing_complete(:'code_x', '{"platform":"android","model":"SM-E2E01"}'::jsonb) ->> 'device_id' as dev_x \gset
reset role;
select t.ok(:'dev_l' is not null and :'dev_l2' is not null and :'dev_h' is not null and :'dev_x' is not null,
            'L30 mise en place : quatre téléphones appairés');

-- Signal léger tel que CE téléphone le lit (rôle et compte de l'appareil).
create or replace function t.l30_hint(p_uid uuid, p_device uuid)
returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform t.act(p_uid, true);
  set local role authenticated;
  v := public.device_sync_hint(p_device);
  reset role;
  return v;
end $$;
-- Battement tel que CE parent l'envoie.
create or replace function t.l30_beat(p_uid uuid, p_child uuid, p_fast boolean)
returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform t.act(p_uid, false);
  set local role authenticated;
  v := public.parent_watch_beat(p_child, p_fast);
  reset role;
  return v;
end $$;

-- =============================================================================
-- P — Battement de la console : droits et réponse
-- =============================================================================
select t.ok(t.l30_hint(:'DL', :'dev_l') @> '{"live_report_ms": 0, "fast_commands_ms": 0}'::jsonb,
            'P0 aucune console ouverte : le téléphone lit 0 (fréquence choisie par le parent)');
select t.ok(not has_function_privilege('anon', 'public.parent_watch_beat(uuid,boolean)', 'execute'),
            'P1 battement fermé aux visiteurs sans compte');
select t.act(:'DL', true); set role authenticated;
select t.errstate(format('select public.parent_watch_beat(%L)', :'lea'), '42501',
                  'P2 le téléphone de l''enfant ne peut pas se déclarer « console ouverte »');
reset role;
select t.act(:'PX', false); set role authenticated;
select t.err(format('select public.parent_watch_beat(%L)', :'lea'), '^direct : enfant inconnu$', 'P3 parent d''une autre famille : refusé');
select t.errstate(format('select public.parent_watch_beat(%L)', :'lea'), '42501', 'P3 … avec le code « interdit »');
select t.err('select public.parent_watch_beat(gen_random_uuid())', '^direct : enfant inconnu$', 'P3 enfant qui n''existe pas : MÊME réponse (rien n''est révélé)');
select t.err('select public.parent_watch_beat(null)', '^direct : enfant inconnu$', 'P3 enfant vide : même réponse');
reset role;
select t.ok(not exists (select 1 from app.parent_watch where child_id = :'lea'), 'P3 … et rien n''est écrit');

-- Un relevé du téléphone 1 ; le téléphone 2 n'a encore rien envoyé.
select t.act(:'DL', true); set role authenticated;
select public.device_report_ack(:'dev_l', 15, true) \g /dev/null
reset role;
select last_report_at as rep_l from public.device_report_state where device_id = :'dev_l' \gset

select t.l30_beat(:'PD', :'lea', false) as b1 \gset
select t.ok((:'b1'::jsonb ->> 'valid_ms')::int = 90000, 'P4 la durée de validité est fixée par le serveur : 90 s');
select t.ok(abs(extract(epoch from now() - (:'b1'::jsonb ->> 'server_now')::timestamptz)) < 30, 'P4 l''heure du serveur est rendue');
select t.ok(jsonb_array_length(:'b1'::jsonb -> 'devices') = 2
            and (select (x ->> 'last_report_at')::timestamptz = :'rep_l'::timestamptz
                   from jsonb_array_elements(:'b1'::jsonb -> 'devices') x where x ->> 'device_id' = :'dev_l')
            and (select x -> 'last_report_at' = 'null'::jsonb
                   from jsonb_array_elements(:'b1'::jsonb -> 'devices') x where x ->> 'device_id' = :'dev_l2'),
            'P5 le dernier relevé réussi de CHAQUE téléphone actif de l''enfant (vide s''il n''y en a pas)');
select t.ok(not exists (select 1 from jsonb_array_elements(:'b1'::jsonb -> 'devices') x
                         where x ->> 'device_id' in (:'dev_h', :'dev_x')),
            'P5 … et aucun téléphone d''un autre enfant');
-- Dernier signal : écrit par la relève des commandes, même sans relevé (appli plus ancienne).
update public.devices set last_seen_at = null where id = :'dev_l';
select t.act(:'DL', true); set role authenticated;
select count(*) from public.commands_pull(:'dev_l') \g /dev/null
reset role;
select t.ok((select (x ->> 'last_seen_at')::timestamptz > now() - interval '1 minute'
               from jsonb_array_elements(t.l30_beat(:'PD', :'lea', false) -> 'devices') x where x ->> 'device_id' = :'dev_l'),
            'P5 … avec son dernier signal, écrit par la relève des commandes');
select t.ok((select x ? 'direct_ack_at' and x -> 'direct_ack_at' = 'null'::jsonb
               from jsonb_array_elements(:'b1'::jsonb -> 'devices') x where x ->> 'device_id' = :'dev_l'),
            'P5 … et la déclaration de son appli : vide tant qu''elle n''est pas faite');
select t.ok(t.l30_beat(:'PD2', :'lea', false) ? 'valid_ms', 'P6 le second parent de la famille aussi');

-- Téléphone retiré : plus dans la réponse.
select t.act(:'PD', false); set role authenticated;
update public.devices set revoked_at = now() where id = :'dev_l2';
reset role;
select t.ok((select count(*) = 1 and min(x ->> 'device_id') = :'dev_l'
               from jsonb_array_elements(t.l30_beat(:'PD', :'lea', false) -> 'devices') x),
            'P7 un téléphone retiré n''est plus rendu');

-- Double authentification : un mot de passe seul (aal1) ne suffit plus.
insert into auth.mfa_factors (user_id, status) values (:'PD2', 'verified');
select set_config('request.jwt.claims', jsonb_build_object('sub', :'PD2', 'role', 'authenticated', 'is_anonymous', false, 'aal', 'aal1')::text, false) \g /dev/null
set role authenticated;
select t.err(format('select public.parent_watch_beat(%L)', :'lea'), 'mfa_required', 'P8 double authentification activée : refusé avec le seul mot de passe');
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub', :'PD2', 'role', 'authenticated', 'is_anonymous', false, 'aal', 'aal2')::text, false) \g /dev/null
set role authenticated;
select t.ok(public.parent_watch_beat(:'lea') ? 'valid_ms', 'P8 … accepté avec le code');
reset role;
delete from auth.mfa_factors where user_id = :'PD2';

-- Table interne : aucun client ne la lit (l'enfant ne voit pas QUEL parent regarde).
select t.ok(not has_table_privilege('authenticated', 'app.parent_watch', 'select')
            and not has_table_privilege('authenticated', 'app.parent_watch', 'insert')
            and not has_table_privilege('anon', 'app.parent_watch', 'select')
            and (select relrowsecurity from pg_class where oid = 'app.parent_watch'::regclass),
            'P9 table interne : ni lecture ni écriture par un client');
select t.ok((select count(*) = 0 from information_schema.columns
              where table_schema = 'app' and table_name = 'parent_watch' and column_name not in ('child_id', 'live_until', 'fast_until')),
            'P9 elle ne garde que deux échéances par enfant : ni auteur, ni historique');

-- =============================================================================
-- V — Validité : 90 s, puis retour tout seul à la fréquence choisie
-- =============================================================================
select t.l30_beat(:'PD', :'lea', false) \g /dev/null
select t.l30_hint(:'DL', :'dev_l') as h1 \gset
select t.ok((:'h1'::jsonb ->> 'live_report_ms')::int between 60000 and 90000,
            'V1 console ouverte : le téléphone lit le temps restant (' || (:'h1'::jsonb ->> 'live_report_ms') || ' ms, 90 s au plus)');
select t.ok((:'h1'::jsonb ->> 'fast_commands_ms')::int = 0, 'V1 … sans mode rapide des commandes (page « Règles d''accès » fermée)');
select t.ok((:'h1'::jsonb ->> 'report_interval_min')::int = 15, 'V1 … et la fréquence choisie par le parent est rendue telle quelle');
select t.ok((t.l30_hint(:'DH', :'dev_h') ->> 'live_report_ms')::int = 0, 'V2 le téléphone de Hugo n''est pas concerné : c''est Léa qui est affichée');

select t.noact();
update app.parent_watch set live_until = now() + interval '20 seconds' where child_id = :'lea';
select t.ok((t.l30_hint(:'DL', :'dev_l') ->> 'live_report_ms')::int between 10000 and 20000, 'V3 le temps restant diminue sans nouveau battement');
select t.l30_beat(:'PD', :'lea', false) \g /dev/null
select t.ok((t.l30_hint(:'DL', :'dev_l') ->> 'live_report_ms')::int > 60000, 'V3 un nouveau battement le prolonge');
select t.noact();
update app.parent_watch set live_until = now() - interval '1 second' where child_id = :'lea';
select t.ok((t.l30_hint(:'DL', :'dev_l') ->> 'live_report_ms')::int = 0, 'V4 console fermée, cachée ou plantée : échéance passée, jamais négatif');
-- Horloge du serveur reculée (échéance « dans une heure ») : toujours 90 s au plus.
select t.noact();
update app.parent_watch set live_until = now() + interval '1 hour', fast_until = now() + interval '1 hour' where child_id = :'lea';
select t.ok((t.l30_hint(:'DL', :'dev_l') ->> 'live_report_ms')::int = 90000
            and (t.l30_hint(:'DL', :'dev_l') ->> 'fast_commands_ms')::int = 90000, 'V5 jamais plus de 90 s, quelle que soit la ligne');
select t.l30_beat(:'PD', :'lea', false) \g /dev/null
select t.noact();
select t.ok((select live_until <= now() + interval '90 seconds' from app.parent_watch where child_id = :'lea'), 'V5 … et le battement suivant remet la ligne à 90 s');
select t.ok((select count(*) = 1 from app.parent_watch where child_id = :'lea'), 'V6 une seule ligne par enfant, réécrite à chaque battement');

-- =============================================================================
-- R — Mode rapide des commandes (page « Règles d'accès » ouverte)
-- =============================================================================
select t.noact();
update app.parent_watch set fast_until = null where child_id = :'lea';
select t.l30_beat(:'PD', :'lea', true) \g /dev/null
select t.l30_hint(:'DL', :'dev_l') as h2 \gset
select t.ok((:'h2'::jsonb ->> 'fast_commands_ms')::int between 60000 and 90000 and (:'h2'::jsonb ->> 'live_report_ms')::int between 60000 and 90000,
            'R1 page « Règles d''accès » : relève rapide des commandes ET relevé chaque minute');
-- L'autre parent regarde une autre page : il ne coupe pas le mode rapide du premier.
select t.l30_beat(:'PD2', :'lea', false) \g /dev/null
select t.ok((t.l30_hint(:'DL', :'dev_l') ->> 'fast_commands_ms')::int > 60000, 'R2 le battement de l''autre parent (autre page) ne coupe pas le mode rapide');
select t.noact();
update app.parent_watch set fast_until = now() - interval '1 second' where child_id = :'lea';
select t.l30_beat(:'PD', :'lea', false) \g /dev/null
select t.l30_hint(:'DL', :'dev_l') as h3 \gset
select t.ok((:'h3'::jsonb ->> 'fast_commands_ms')::int = 0 and (:'h3'::jsonb ->> 'live_report_ms')::int > 60000,
            'R3 page quittée : le mode rapide s''arrête à son échéance, le relevé chaque minute continue');
select t.act(:'PD', false); set role authenticated;
select t.ok(public.parent_watch_beat(:'lea', null) ? 'valid_ms', 'R4 mode rapide vide : traité comme « non »');
reset role;
select t.ok((t.l30_hint(:'DL', :'dev_l') ->> 'fast_commands_ms')::int = 0, 'R4 … aucun mode rapide');

-- =============================================================================
-- A — Appels « comme l'ancienne version » (déjà en service)
-- =============================================================================
-- Appli enfant d'avant ce lot : elle lit deux champs et ignore les autres.
select t.l30_hint(:'DL', :'dev_l') as h4 \gset
select t.ok(jsonb_typeof(:'h4'::jsonb -> 'rules_version') = 'number' and jsonb_typeof(:'h4'::jsonb -> 'report_interval_min') = 'number',
            'A1 ancienne appli enfant : les deux champs d''origine sont toujours là, du même type');
select t.act(:'DH', true); set role authenticated;
select t.errstate(format('select public.device_sync_hint(%L)', :'dev_l'), '42501', 'A1 garde inchangée : un autre téléphone est refusé');
reset role;
select t.act(:'DL', true); set role authenticated;
select t.ok((public.device_report_ack(:'dev_l', 15) ->> 'applied_interval_min')::int = 15, 'A2 ancien accusé de fréquence (sans relevé) : inchangé');
reset role;
-- Console d'avant ce lot : elle ne bat pas, lit device_report_state et règle la fréquence.
select t.act(:'PD', false); set role authenticated;
select t.ok((public.set_report_interval(:'lea', 30) ->> 'interval_min')::int = 30, 'A3 ancienne console : la fréquence se règle comme avant');
select t.ok((select count(*) = 1 from public.device_report_state where device_id = :'dev_l' and last_report_at is not null),
            'A3 … et l''état des relevés se lit comme avant');
reset role;
select t.ok((t.l30_hint(:'DL', :'dev_l') ->> 'report_interval_min')::int = 30, 'A3 … la fréquence choisie est transmise, console ouverte ou non');

-- =============================================================================
-- C — Capacité déclarée : l'appli enfant sait lire le temps restant
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
select t.ok((select direct_ack_at is null from public.device_report_state where device_id = :'dev_l'),
            'C1 rien de déclaré : la colonne existe et elle est vide (appli trop ancienne)');
reset role;
select t.act(:'DL', true); set role authenticated;
select t.ok(public.device_direct_ack(:'dev_l') ? 'direct_ack_at', 'C2 le téléphone déclare qu''il connaît le mode direct');
reset role;
select t.act(:'PD', false); set role authenticated;
select t.ok((select direct_ack_at > now() - interval '1 minute' and applied_interval_min = 15 and last_report_at = :'rep_l'::timestamptz
               from public.device_report_state where device_id = :'dev_l'),
            'C2 le parent le lit ; fréquence accusée et dernier relevé inchangés');
select t.ok((select (x ->> 'direct_ack_at')::timestamptz > now() - interval '1 minute'
               from jsonb_array_elements(public.parent_watch_beat(:'lea') -> 'devices') x where x ->> 'device_id' = :'dev_l'),
            'C2 … et le battement suivant la rend');
select t.errstate(format('select public.device_direct_ack(%L)', :'dev_l'), '42501', 'C3 le parent ne déclare rien à la place du téléphone');
reset role;
select t.act(:'DH', true); set role authenticated;
select t.errstate(format('select public.device_direct_ack(%L)', :'dev_l'), '42501', 'C3 un autre téléphone non plus');
select t.errstate('select public.device_direct_ack(null)', '42501', 'C3 appareil vide refusé');
-- Premier contact de Hugo : aucune ligne d'état n'existe encore.
select public.device_direct_ack(:'dev_h') \g /dev/null
reset role;
select t.ok((select direct_ack_at is not null and applied_interval_min is null and last_report_at is null
               from public.device_report_state where device_id = :'dev_h'),
            'C4 déclaration avant tout relevé : la ligne est créée, sans inventer de relevé ni de fréquence');
select t.act(:'DL2', true); set role authenticated;
select t.errstate(format('select public.device_direct_ack(%L)', :'dev_l2'), '42501', 'C5 téléphone retiré : refusé');
reset role;
select t.act(:'DL', true); set role authenticated;
select public.device_direct_ack(:'dev_l') \g /dev/null
select public.device_report_ack(:'dev_l', 30, true) \g /dev/null
reset role;
select t.ok((select direct_ack_at is not null and applied_interval_min = 30 from public.device_report_state where device_id = :'dev_l'),
            'C6 rejouable ; un accusé de relevé ne l''efface pas');
select t.ok(not has_function_privilege('anon', 'public.device_direct_ack(uuid)', 'execute'), 'C6 fermé aux visiteurs sans compte');

-- =============================================================================
-- H — Heure du serveur : commands.acked_at = réception du compte rendu
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_l', 'ring') returning id as c_ring \gset
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_l', 'locate') returning id as c_loc \gset
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_l', 'lock_now') returning id as c_lock \gset
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_l', 'pause') returning id as c_pause \gset
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_l', 'refresh_report') returning id as c_old \gset
reset role;
select t.act(:'DL', true); set role authenticated;
select public.commands_pull(:'dev_l') \g /dev/null
reset role;
select t.ok((select count(*) = 5 and bool_and(status::text = 'delivered' and acked_at is null)
               from public.commands where id in (:'c_ring', :'c_loc', :'c_lock', :'c_pause', :'c_old')),
            'H1 « reçue » : aucune heure d''exécution');

-- Téléphone dont l'horloge est fausse (en avance de 3 h, puis en retard d'un an).
select t.act(:'DL', true); set role authenticated;
update public.commands set status = 'acked', result_code = 'ringing', acked_at = now() + interval '3 hours' where id = :'c_ring';
update public.commands set status = 'acked', result_code = 'position_sent', acked_at = now() - interval '1 year' where id = :'c_loc';
-- Appli qui n'enverrait plus l'heure : datée quand même.
update public.commands set status = 'acked', result_code = 'report_sent' where id = :'c_old';
-- Échec : jamais daté, même si le téléphone envoie une heure.
update public.commands set status = 'failed', result_code = 'lock_in_call', acked_at = now() where id = :'c_lock';
reset role;
select t.ok((select acked_at between now() - interval '1 minute' and now() from public.commands where id = :'c_ring'),
            'H2 horloge du téléphone en avance de 3 h : l''heure retenue est celle du serveur');
select t.ok((select acked_at between now() - interval '1 minute' and now() from public.commands where id = :'c_loc'),
            'H2 horloge en retard d''un an : pareil');
select t.ok((select acked_at between now() - interval '1 minute' and now() from public.commands where id = :'c_old'),
            'H2 heure absente du compte rendu : datée par le serveur');
select t.ok((select status::text = 'failed' and acked_at is null from public.commands where id = :'c_lock'), 'H3 un échec n''est pas daté');

-- Durée d'une sonnerie : début (acked_at) et fin (ring_ended_at) sur la MÊME horloge.
select t.act(:'DL', true); set role authenticated;
select public.command_receipt(:'c_ring', 'ring_end', 0, 'child_button') \g /dev/null
reset role;
select t.ok((select r.ring_ended_at >= c.acked_at and r.ring_ended_at - c.acked_at < interval '1 minute'
               from public.commands c join public.command_receipts r on r.command_id = c.id where c.id = :'c_ring'),
            'H4 la fin d''une sonnerie suit son début (deux heures du serveur)');

-- Compte rendu tardif : expirée (avant exécution) → exécutée.
select t.noact();
update public.commands set expires_at = now() - interval '1 minute' where id = :'c_pause';
select t.act(:'DL', true); set role authenticated;
select public.commands_pull(:'dev_l') \g /dev/null
reset role;
select t.ok((select status::text = 'expired' and acked_at is null from public.commands where id = :'c_pause'), 'H5 (préparation) « expirée » : pas datée');
select t.act(:'DL', true); set role authenticated;
update public.commands set status = 'acked', result_code = 'paused', acked_at = '2020-01-01T00:00:00Z' where id = :'c_pause';
reset role;
select t.ok((select status::text = 'acked' and acked_at between now() - interval '1 minute' and now() from public.commands where id = :'c_pause'),
            'H5 compte rendu tardif accepté : daté par le serveur aussi');
select t.act(:'DL', true); set role authenticated;
select t.errstate(format($q$update public.commands set status = 'acked', result_code = 'paused' where id = %L$q$, :'c_pause'), '55000',
                  'H6 commande déjà close : toujours refusée (l''heure ne peut pas être réécrite)');
reset role;

-- Branches « serveur » et « parent » : inchangées.
select t.act(:'PD', false); set role authenticated;
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_l', 'resume') returning id as c_srv \gset
reset role;
begin;
select t.noact();
update public.commands set status = 'acked', result_code = 'resumed', acked_at = '2026-12-01T10:00:00Z' where id = :'c_srv';
select t.ok((select acked_at = '2026-12-01T10:00:00Z'::timestamptz from public.commands where id = :'c_srv'), 'H7 contexte serveur : heure écrite telle quelle, comme avant');
rollback;
begin;
select t.act(:'PD', false); set local role authenticated;
update public.commands set status = 'cancelled' where id = :'c_srv';
select t.ok((select status::text = 'cancelled' and acked_at is null from public.commands where id = :'c_srv'), 'H7 le parent annule comme avant, sans heure d''exécution');
rollback;

-- =============================================================================
-- E — Rien d'autre ne change
-- =============================================================================
select t.noact();
select rules_version as rv0 from app.child_sync_state where child_id = :'lea' \gset
select count(*) as journal0 from public.audit_log where family_id = :'fd' \gset
select t.l30_beat(:'PD', :'lea', true) \g /dev/null
select t.l30_beat(:'PD', :'lea', false) \g /dev/null
select t.noact();
select t.ok((select rules_version = :rv0 from app.child_sync_state where child_id = :'lea'),
            'E1 un battement ne réveille pas la synchronisation des règles');
select t.ok((select count(*) = :journal0 from public.audit_log where family_id = :'fd'), 'E1 … et n''écrit rien au journal');
select t.ok((select interval_min = 30 from public.report_settings where child_id = :'lea'), 'E1 … ni dans la fréquence choisie par le parent');
-- Conservation : la dernière échéance n'est pas gardée au-delà d'un jour.
select t.ok(exists (select 1 from app.retention_rules where name = 'parent_watch' and relation = 'app.parent_watch' and keep = interval '1 day'),
            'E2 conservation : un jour, inscrite au registre');
begin;
update app.parent_watch set live_until = now() - interval '25 hours' where child_id = :'lea';
select app.run_data_retention() ->> 'parent_watch' as purge \gset
select t.ok(:'purge'::int >= 1 and not exists (select 1 from app.parent_watch where child_id = :'lea'), 'E2 … et appliquée par le passage quotidien');
rollback;
-- Export RGPD : la déclaration de l'appli suit l'état des relevés, sans nouvelle rubrique.
select t.act(:'PD', false); set role authenticated;
select public.export_child_data(:'lea') -> 'device_report_state' as exp \gset
reset role;
select t.ok(exists (select 1 from jsonb_array_elements(:'exp'::jsonb) x where x ->> 'device_id' = :'dev_l' and x ->> 'direct_ack_at' is not null),
            'E3 l''export de l''enfant contient cette déclaration');

-- --- Nettoyage ------------------------------------------------------------------------
\set TABLES_ECRITES '{auth.users,auth.mfa_factors,app.pairing_attempts,app.parent_watch,app.child_sync_state,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.commands,public.command_receipts,public.report_settings,public.device_report_state,public.consents}'
select t.noact();
delete from public.families where id in (:'fd', :'fx');
delete from auth.users where id in (:'PD', :'PD2', :'PX', :'DL', :'DL2', :'DH', :'DX');
drop function t.l30_hint(uuid, uuid);
drop function t.l30_beat(uuid, uuid, boolean);
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'PD', :'PD2', :'PX', :'DL', :'DL2', :'DH', :'DX', :'fd', :'fx', :'lea', :'hugo', :'cx',
                         :'dev_l', :'dev_l2', :'dev_h', :'dev_x']::uuid[]) \gset
select t.ok(:'restes' = '',
            'L30 nettoyage : plus aucune ligne ne référence les acteurs de ce fichier'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
