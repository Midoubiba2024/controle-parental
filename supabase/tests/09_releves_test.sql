-- =============================================================================
-- Tests LOT 17 — fréquence des relevés (bornes, RPC, RLS), plancher de la
-- position périodique, signal léger « règles modifiées » (device_sync_hint) et
-- commande « Actualiser maintenant » (refresh_report).
-- Exécuté par run.sh APRÈS 08 (outils t.* de 01 et t.noact de 08 déjà créés).
-- Crée ses propres acteurs : ne dépend d'aucune donnée des tests précédents.
--
-- Identifiants (convention du banc, cf. en-tête de run.sh) : UUID
-- 17000000-0000-0000-0000-00000000009N (9 = ce fichier), familles
-- « DURAND 17-09 » (enfants Léa et Hugo) et « LEROY 17-09 », e-mails
-- *-1709@exemple.fr (fictifs). Tout ce que ce fichier crée est supprimé à la fin,
-- et vérifié.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PD  '17000000-0000-0000-0000-000000000091'
\set PX  '17000000-0000-0000-0000-000000000092'
\set DL  '17000000-0000-0000-0000-000000000093'
\set DH  '17000000-0000-0000-0000-000000000094'
\set DX  '17000000-0000-0000-0000-000000000095'

select t.noact();
insert into auth.users (id, email, is_anonymous) values
  (:'PD', 'parent-1709@exemple.fr', false),
  (:'PX', 'autre-parent-1709@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'DL', true), (:'DH', true), (:'DX', true);

-- Famille DURAND : Léa et Hugo, un téléphone chacun. Autre famille : un téléphone X.
select t.act(:'PD', false); set role authenticated;
select (public.create_family('DURAND 17-09'))->>'id' as fd \gset
insert into public.children (family_id, display_name) values (:'fd', 'Léa') returning id as lea \gset
insert into public.children (family_id, display_name) values (:'fd', 'Hugo') returning id as hugo \gset
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code_l \gset
select (public.pairing_start(:'fd', :'hugo', 'standard'))->>'code' as code_h \gset
reset role;
select t.act(:'DL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as dev_l \gset
reset role;
select t.act(:'DH', true); set role authenticated;
select public.pairing_complete(:'code_h', '{"platform":"android","model":"Téléphone de Hugo"}'::jsonb) ->> 'device_id' as dev_h \gset
reset role;
select t.act(:'PX', false); set role authenticated;
select (public.create_family('LEROY 17-09'))->>'id' as fx \gset
insert into public.children (family_id, display_name) values (:'fx', 'Enfant voisin') returning id as cx \gset
select (public.pairing_start(:'fx', :'cx', 'standard'))->>'code' as code_x \gset
reset role;
select t.act(:'DX', true); set role authenticated;
select public.pairing_complete(:'code_x', '{"platform":"android","model":"Téléphone X"}'::jsonb) ->> 'device_id' as dev_x \gset
reset role;
select t.ok(:'dev_l' is not null and :'dev_h' is not null and :'dev_x' is not null, 'L17 mise en place : trois appareils appairés');

-- =============================================================================
-- R1 — Fréquence des relevés : bornes 1..240 min (RPC + CHECK), parent seulement
-- =============================================================================
select t.act(:'DL', true); set role authenticated;
select t.ok((public.device_sync_hint(:'dev_l') ->> 'report_interval_min')::int = 15,
            'L17 R1 sans réglage, le téléphone reçoit la fréquence par défaut : 15 min');
reset role;

select t.act(:'PD', false); set role authenticated;
select t.ok((public.set_report_interval(:'lea', 1) ->> 'interval_min')::int = 1, 'L17 R1 le parent règle 1 min (borne basse)');
select t.ok((public.set_report_interval(:'lea', 240) ->> 'interval_min')::int = 240, 'L17 R1 le parent règle 240 min (borne haute)');
select t.ok((public.set_report_interval(:'lea', 5) ->> 'interval_min')::int = 5, 'L17 R1 le parent règle 5 min (mise à jour, pas de doublon)');
select t.ok((select count(*) = 1 and min(interval_min) = 5 and min(updated_by::text) = :'PD'
               from public.report_settings where child_id = :'lea'),
            'L17 R1 une seule ligne par enfant, auteur enregistré');
select t.errstate(format('select public.set_report_interval(%L, 0)', :'lea'), '22023', 'L17 R1 RPC : 0 min refusé');
select t.errstate(format('select public.set_report_interval(%L, 241)', :'lea'), '22023', 'L17 R1 RPC : 241 min refusé');
select t.errstate(format('select public.set_report_interval(%L, null)', :'lea'), '22023', 'L17 R1 RPC : fréquence vide refusée');
select t.errstate(format('update public.report_settings set interval_min = 0 where child_id = %L', :'lea'), '23514',
                  'L17 R1 CHECK : écriture directe de 0 min refusée');
select t.errstate(format('update public.report_settings set interval_min = 241 where child_id = %L', :'lea'), '23514',
                  'L17 R1 CHECK : écriture directe de 241 min refusée');
select t.errstate(format('insert into public.report_settings (child_id, family_id, interval_min) values (%L, %L, 0)', :'hugo', :'fd'), '23514',
                  'L17 R1 CHECK : insertion directe de 0 min refusée');
-- Famille ↔ enfant vérifiés : un enfant rattaché à la mauvaise famille est refusé.
select t.errstate(format('insert into public.report_settings (child_id, family_id, interval_min) values (%L, %L, 30)', :'cx', :'fd'), '42501',
                  'L17 R1 RLS : impossible de régler un enfant d''une autre famille (insertion directe)');
reset role;

-- Autre famille : ni RPC, ni lecture, ni écriture.
select t.act(:'PX', false); set role authenticated;
select t.errstate(format('select public.set_report_interval(%L, 30)', :'lea'), '42501', 'L17 R1 RPC : un autre parent ne règle pas Léa');
select t.ok((select count(*) = 0 from public.report_settings where child_id = :'lea'), 'L17 R1 RLS : un autre parent ne lit pas le réglage de Léa');
update public.report_settings set interval_min = 60 where child_id = :'lea';
reset role;
select t.ok((select interval_min = 5 from public.report_settings where child_id = :'lea'), 'L17 R1 RLS : un autre parent ne modifie pas le réglage de Léa');

-- =============================================================================
-- R2 — Transparence et cloisonnement : l'enfant LIT son réglage, rien d'autre
-- =============================================================================
select t.act(:'DL', true); set role authenticated;
select t.ok((select count(*) = 1 and min(interval_min) = 5 from public.report_settings where child_id = :'lea'),
            'L17 R2 le téléphone de Léa lit son propre réglage (transparence)');
select t.errstate(format('select public.set_report_interval(%L, 240)', :'lea'), '42501', 'L17 R2 le téléphone ne peut pas changer sa fréquence (RPC)');
update public.report_settings set interval_min = 240 where child_id = :'lea';
select t.errstate(format('insert into public.report_settings (child_id, family_id, interval_min) values (%L, %L, 240)', :'hugo', :'fd'), '42501',
                  'L17 R2 le téléphone ne peut pas créer de réglage');
reset role;
select t.ok((select interval_min = 5 from public.report_settings where child_id = :'lea'), 'L17 R2 le téléphone ne modifie pas sa fréquence (écriture directe sans effet)');

select t.act(:'PD', false); set role authenticated;
select public.set_report_interval(:'hugo', 45) \g /dev/null
reset role;
select t.act(:'DL', true); set role authenticated;
select t.ok((select count(*) = 0 from public.report_settings where child_id = :'hugo'),
            'L17 R2 cloisonnement : le téléphone de Léa ne lit pas le réglage de Hugo');
reset role;
select t.act(:'DH', true); set role authenticated;
select t.ok((public.device_sync_hint(:'dev_h') ->> 'report_interval_min')::int = 45, 'L17 R2 Hugo reçoit SA fréquence (45 min)');
reset role;

-- =============================================================================
-- R3 — Position périodique : bornes 60..21600 s (plancher abaissé à 1 min)
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
-- (Avec le LOT 15, chaque enfant reçoit déjà un réglage : écriture idempotente.)
insert into public.location_settings (family_id, child_id, mode, periodic_interval_sec)
  values (:'fd', :'lea', 'periodic', 60)
  on conflict (child_id) do update set mode = excluded.mode, periodic_interval_sec = excluded.periodic_interval_sec;
select t.ok((select periodic_interval_sec = 60 from public.location_settings where child_id = :'lea'), 'L17 R3 position toutes les 60 s acceptée (nouveau plancher)');
update public.location_settings set periodic_interval_sec = 21600 where child_id = :'lea';
select t.ok((select periodic_interval_sec = 21600 from public.location_settings where child_id = :'lea'), 'L17 R3 position toutes les 6 h acceptée (plafond inchangé)');
select t.errstate(format('update public.location_settings set periodic_interval_sec = 59 where child_id = %L', :'lea'), '23514', 'L17 R3 position sous 60 s refusée');
select t.errstate(format('update public.location_settings set periodic_interval_sec = 21601 where child_id = %L', :'lea'), '23514', 'L17 R3 position au-delà de 6 h refusée');
reset role;
select t.ok((select count(*) = 1 from pg_constraint where conrelid = 'public.location_settings'::regclass
               and contype = 'c' and pg_get_constraintdef(oid) ~ 'periodic_interval_sec'),
            'L17 R3 une seule contrainte de bornes sur periodic_interval_sec (l''ancienne est retirée)');

-- =============================================================================
-- R4 — Signal léger : toute modification par le parent incrémente la version
-- =============================================================================
create or replace function t.hint_version(p_uid uuid, p_device uuid)
returns bigint language plpgsql as $$
declare v bigint;
begin
  perform t.act(p_uid, true);
  set local role authenticated;
  v := (public.device_sync_hint(p_device) ->> 'rules_version')::bigint;
  reset role;
  return v;
end $$;

select t.hint_version(:'DL', :'dev_l') as v0 \gset
select t.hint_version(:'DH', :'dev_h') as h0 \gset

select t.act(:'PD', false); set role authenticated;
insert into public.app_rules (family_id, child_id, target_type, target_value, action)
  values (:'fd', :'lea', 'package', 'com.exemple.jeu', 'block') returning id as rule \gset
reset role;
select t.hint_version(:'DL', :'dev_l') as v1 \gset
select t.ok(:v1 > :v0, 'L17 R4 règle d''appli ajoutée : la version de Léa augmente');
select t.ok(t.hint_version(:'DH', :'dev_h') = :h0, 'L17 R4 … et pas celle de Hugo (signal par enfant)');

select t.act(:'PD', false); set role authenticated;
update public.app_rules set action = 'allow' where id = :'rule';
reset role;
select t.hint_version(:'DL', :'dev_l') as v2 \gset
select t.ok(:v2 > :v1, 'L17 R4 règle modifiée : la version augmente');

select t.act(:'PD', false); set role authenticated;
delete from public.app_rules where id = :'rule';
insert into public.screen_time_limits (family_id, child_id, day_of_week, limit_minutes) values (:'fd', :'lea', null, 90);
reset role;
select t.hint_version(:'DL', :'dev_l') as v3 \gset
select t.ok(:v3 >= :v2 + 2, 'L17 R4 règle supprimée puis limite de temps ajoutée : deux incréments');

-- Planning (table de FAMILLE) : tous les enfants sont prévenus.
select t.act(:'PD', false); set role authenticated;
insert into public.schedules (family_id, name, kind) values (:'fd', 'Coucher', 'downtime') returning id as sch \gset
reset role;
select t.hint_version(:'DL', :'dev_l') as v4 \gset
select t.hint_version(:'DH', :'dev_h') as h1 \gset
select t.ok(:v4 > :v3 and :h1 > :h0, 'L17 R4 planning de famille créé : Léa ET Hugo sont prévenus');
select t.act(:'PD', false); set role authenticated;
insert into public.schedule_windows (schedule_id, dow_mask, start_minute, end_minute) values (:'sch', 127, 1200, 1440);
reset role;
select t.ok(t.hint_version(:'DL', :'dev_l') > :v4 and t.hint_version(:'DH', :'dev_h') > :h1,
            'L17 R4 créneau ajouté au planning : Léa et Hugo sont prévenus');

-- Fréquence des relevés et position : signalées aussi (appliquées en < 15 s).
select t.hint_version(:'DL', :'dev_l') as v5 \gset
select t.act(:'PD', false); set role authenticated;
select public.set_report_interval(:'lea', 30) \g /dev/null
reset role;
select t.hint_version(:'DL', :'dev_l') as v6 \gset
select t.ok(:v6 > :v5, 'L17 R4 fréquence des relevés modifiée : la version augmente');
select t.act(:'DL', true); set role authenticated;
select t.ok((public.device_sync_hint(:'dev_l') ->> 'report_interval_min')::int = 30, 'L17 R4 … et la nouvelle fréquence (30 min) est transmise');
reset role;
select t.act(:'PD', false); set role authenticated;
update public.location_settings set periodic_interval_sec = 300 where child_id = :'lea';
reset role;
select t.ok(t.hint_version(:'DL', :'dev_l') > :v6, 'L17 R4 réglage de position modifié : la version augmente');

-- Garde : seul l'appareil de l'enfant lit son signal.
select t.act(:'DH', true); set role authenticated;
select t.errstate(format('select public.device_sync_hint(%L)', :'dev_l'), '42501', 'L17 R4 le téléphone de Hugo ne lit pas le signal de Léa');
reset role;
select t.act(:'DX', true); set role authenticated;
select t.errstate(format('select public.device_sync_hint(%L)', :'dev_l'), '42501', 'L17 R4 un appareil d''une autre famille ne lit pas le signal de Léa');
select t.errstate('select public.device_sync_hint(null)', '42501', 'L17 R4 appareil vide refusé');
reset role;
select t.ok(not has_function_privilege('anon', 'public.device_sync_hint(uuid)', 'execute')
            and not has_function_privilege('anon', 'public.set_report_interval(uuid,integer)', 'execute'),
            'L17 R4 RPC fermées aux visiteurs anonymes');
select t.ok(not has_table_privilege('authenticated', 'app.child_sync_state', 'select')
            and not has_table_privilege('anon', 'public.report_settings', 'select'),
            'L17 R4 compteur interne illisible des clients ; réglage illisible des anonymes');

-- =============================================================================
-- R5 — Commande « Actualiser maintenant »
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
insert into public.commands (family_id, child_id, device_id, type)
  values (:'fd', :'lea', :'dev_l', 'refresh_report') returning id as c_refresh \gset
reset role;
select t.ok((select status::text = 'pending' and payload = '{}'::jsonb
                    and expires_at between now() + interval '9 minutes' and now() + interval '11 minutes'
               from public.commands where id = :'c_refresh'),
            'L17 R5 « Actualiser maintenant » : commande envoyée, date limite 10 min');
select t.act(:'PD', false); set role authenticated;
select t.errstate(format($q$insert into public.commands (family_id, child_id, device_id, type, payload)
                            values (%L, %L, %L, 'refresh_report', '{"duration_minutes": 5}')$q$, :'fd', :'lea', :'dev_l'),
                  '22023', 'L17 R5 aucune durée acceptée sur une actualisation');
reset role;
select t.act(:'DL', true); set role authenticated;
select public.commands_pull(:'dev_l') as pull \gset
select t.ok(exists (select 1 from jsonb_array_elements(:'pull'::jsonb) e
                     where e ->> 'id' = :'c_refresh' and e ->> 'type' = 'refresh_report'),
            'L17 R5 le téléphone relève la commande d''actualisation');
update public.commands set status = 'acked', result_code = 'report_sent', acked_at = now() where id = :'c_refresh';
reset role;
select t.ok((select status::text = 'acked' and result_code = 'report_sent' from public.commands where id = :'c_refresh'),
            'L17 R5 compte rendu « relevé envoyé » enregistré');
select t.act(:'DH', true); set role authenticated;
select t.ok(not exists (select 1 from jsonb_array_elements(public.commands_pull(:'dev_h')) e where e ->> 'id' = :'c_refresh'),
            'L17 R5 la commande de Léa n''arrive pas sur le téléphone de Hugo');
reset role;

-- =============================================================================
-- R6 — État par appareil (0060) : autorisations accordées au moins une fois,
--      fréquence appliquée (accusé de l'appareil), journal des changements
-- =============================================================================
select t.act(:'DL', true); set role authenticated;
insert into public.device_status (family_id, child_id, device_id, perm_usage_access, perm_overlay, perm_notifications, perm_location, captured_at)
  values (:'fd', :'lea', :'dev_l', false, false, true, false, now() - interval '3 minutes');
insert into public.device_status (family_id, child_id, device_id, perm_usage_access, perm_overlay, perm_notifications, perm_location, captured_at)
  values (:'fd', :'lea', :'dev_l', true, false, true, false, now() - interval '2 minutes');
insert into public.device_status (family_id, child_id, device_id, perm_usage_access, perm_overlay, perm_notifications, perm_location, captured_at)
  values (:'fd', :'lea', :'dev_l', false, false, true, false, now() - interval '1 minute');
select t.ok((select granted_usage_access and granted_notifications and not granted_overlay and not granted_location
               from public.device_report_state where device_id = :'dev_l'),
            'L17 R6 accordée puis retirée : « déjà accordée » reste vrai ; jamais accordée : faux');
select t.ok((public.device_report_ack(:'dev_l', 5, true) ->> 'applied_interval_min')::int = 5,
            'L17 R6 l''appareil accuse la fréquence appliquée (5 min) et un relevé réussi');
select t.ok((select applied_interval_min = 5 and applied_at is not null and last_report_at is not null
               from public.device_report_state where device_id = :'dev_l'),
            'L17 R6 fréquence appliquée et dernier relevé enregistrés');
select t.errstate(format('select public.device_report_ack(%L, 0)', :'dev_l'), '22023', 'L17 R6 accusé hors bornes (0) refusé');
select t.errstate(format('select public.device_report_ack(%L, 241)', :'dev_l'), '22023', 'L17 R6 accusé hors bornes (241) refusé');
select t.errstate(format('select public.device_report_ack(%L, 5)', :'dev_h'), '42501', 'L17 R6 le téléphone de Léa n''accuse pas pour celui de Hugo');
select public.device_location_ack(:'dev_l', 60) \g /dev/null
select t.ok((select applied_location_interval_sec = 60 and applied_location_at is not null from public.device_report_state where device_id = :'dev_l'),
            'L17 R6 l''appareil accuse la cadence de position appliquée (60 s)');
select t.errstate(format('select public.device_location_ack(%L, 59)', :'dev_l'), '22023', 'L17 R6 accusé de position hors bornes refusé');
select t.errstate(format($q$update public.device_report_state set granted_overlay = true where device_id = %L$q$, :'dev_l'), '42501',
                  'L17 R6 l''appareil ne réécrit pas son état (écriture directe refusée)');
reset role;
select t.act(:'PD', false); set role authenticated;
select t.ok((select count(*) = 1 from public.device_report_state where device_id = :'dev_l'), 'L17 R6 le parent lit l''état de l''appareil');
select t.errstate(format($q$delete from public.device_report_state where device_id = %L$q$, :'dev_l'), '42501',
                  'L17 R6 le parent ne réécrit pas l''état (tenu par le serveur)');
select t.ok((select count(*) >= 5 from public.audit_log where family_id = :'fd' and action in ('report_settings.insert', 'report_settings.update')
               and target_table = 'report_settings')
            and exists (select 1 from public.audit_log where family_id = :'fd' and action = 'report_settings.update'
                          and (detail -> 'values' ->> 'interval_min')::int = 30),
            'L17 R6 chaque changement de fréquence est journalisé, avec sa valeur');
select public.export_child_data(:'lea') as export \gset
select t.ok(jsonb_array_length(:'export'::jsonb -> 'report_settings') = 1
            and jsonb_array_length(:'export'::jsonb -> 'device_report_state') = 1
            and (:'export'::jsonb -> 'report_settings' -> 0 ->> 'interval_min')::int = 30,
            'L17 R6 export RGPD : fréquence des relevés et état de l''appareil inclus (registre)');
-- Registre : toutes les clés de 0051 + une clé par partie enregistrée.
reset role;
select t.ok((select count(*) from jsonb_object_keys(:'export'::jsonb)) = 38 + (select count(*) from app.rgpd_export_parts)
            and (select bool_and(:'export'::jsonb ? r.key) from app.rgpd_export_parts r)
            and :'export'::jsonb ? 'parent_alerts' and :'export'::jsonb ? 'usage_daily',
            'L17 R7 export : les 38 rubriques de 0051 + une par partie du registre');
-- Inscription contrôlée (revue N2) : une partie fautive est refusée À L'INSCRIPTION,
-- jamais découverte à l'exécution (qui couperait l'export de toutes les familles).
select t.errstate($q$insert into app.rgpd_export_parts (key, fn) values ('usage_daily', 'app.export_report_settings')$q$, '23514',
                  'L17 R7 registre : une rubrique de base de l''export est refusée à l''inscription');
select t.errstate($q$insert into app.rgpd_export_parts (key, fn) values ('essai_absente', 'app.export_inexistante')$q$, '42883',
                  'L17 R7 registre : fonction introuvable refusée à l''inscription');
create function app.export_essai_definer(p uuid) returns jsonb language sql stable security definer set search_path = '' as $f$ select '[]'::jsonb $f$;
create function app.export_essai_volatile(p uuid) returns jsonb language sql volatile set search_path = '' as $f$ select '[]'::jsonb $f$;
create function app.export_essai_texte(p uuid) returns text language sql stable set search_path = '' as $f$ select '' $f$;
select t.errstate($q$insert into app.rgpd_export_parts (key, fn) values ('essai_a', 'app.export_essai_definer')$q$, '23514',
                  'L17 R7 registre : partie SECURITY DEFINER refusée');
select t.errstate($q$insert into app.rgpd_export_parts (key, fn) values ('essai_b', 'app.export_essai_volatile')$q$, '23514',
                  'L17 R7 registre : partie non STABLE refusée');
select t.errstate($q$insert into app.rgpd_export_parts (key, fn) values ('essai_c', 'app.export_essai_texte')$q$, '23514',
                  'L17 R7 registre : partie qui ne renvoie pas du jsonb refusée');
drop function app.export_essai_definer(uuid); drop function app.export_essai_volatile(uuid); drop function app.export_essai_texte(uuid);
-- Contrat de CHAQUE partie inscrite (pas SECURITY DEFINER, (uuid) → jsonb, STABLE), nom en texte.
select t.ok((select bool_and(not p.prosecdef and p.provolatile = 's' and p.prorettype = 'jsonb'::regtype and p.pronargs = 1)
               from app.rgpd_export_parts r join pg_proc p on p.oid = to_regprocedure(r.fn || '(uuid)'))
            and (select count(*) from app.rgpd_export_parts r where to_regprocedure(r.fn || '(uuid)') is null) = 0
            and (select format_type(a.atttypid, null) from pg_attribute a
                  where a.attrelid = 'app.rgpd_export_parts'::regclass and a.attname = 'fn') = 'text',
            'L17 R7 registre : chaque partie respecte le contrat ; nom en texte (aucun type reg*, compatible pg_upgrade)');
-- Fonction supprimée après inscription : erreur explicite, jamais un OID orphelin.
create function app.export_essai_temp(p uuid) returns jsonb language sql stable set search_path = '' as $f$ select '[]'::jsonb $f$;
insert into app.rgpd_export_parts (key, fn) values ('essai_temp', 'app.export_essai_temp');
drop function app.export_essai_temp(uuid);
select t.act(:'PD', false); set role authenticated;
select t.err(format('select public.export_child_data(%L)', :'lea'), 'fonction app.export_essai_temp\(uuid\) introuvable pour la clé essai_temp',
             'L17 R7 export : partie dont la fonction a disparu → erreur explicite');
reset role;
delete from app.rgpd_export_parts where key = 'essai_temp';
select t.ok((select count(*) from pg_indexes where indexname in ('idx_report_settings_updated_by', 'idx_device_report_state_family')) = 2,
            'L17 R7 index des clés étrangères (updated_by, family_id)');
select t.ok(not has_table_privilege('authenticated', 'app.rgpd_export_parts', 'select'), 'L17 R7 registre illisible des clients');
select t.act(:'PD', false); set role authenticated;
reset role;
select t.act(:'PX', false); set role authenticated;
select t.ok((select count(*) = 0 from public.device_report_state where device_id = :'dev_l'), 'L17 R6 un autre parent ne lit pas l''état');
reset role;
select t.act(:'DH', true); set role authenticated;
select t.ok((select count(*) = 0 from public.device_report_state where device_id = :'dev_l'), 'L17 R6 le téléphone de Hugo ne lit pas l''état de celui de Léa');
reset role;
select t.ok(not has_function_privilege('anon', 'public.device_report_ack(uuid,integer,boolean)', 'execute'), 'L17 R6 accusé fermé aux anonymes');

-- =============================================================================
-- Nettoyage (convention de run.sh) : familles → cascade (enfants, appareils,
-- réglages, règles, plannings, commandes, compteur app.child_sync_state…), puis
-- comptes auth.
-- =============================================================================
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

\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.commands,public.report_settings,public.location_settings,public.app_rules,public.screen_time_limits,public.schedules,public.schedule_windows,app.child_sync_state,public.device_status,public.device_report_state,public.report_settings}'
select t.noact();
delete from public.families where id in (:'fd', :'fx');
delete from auth.users where id in (:'PD', :'PX', :'DL', :'DH', :'DX');
select t.ok(not exists (select 1 from t.leftovers(:'TABLES_ECRITES'::text[],
              array[:'PD', :'PX', :'DL', :'DH', :'DX', :'fd', :'fx', :'lea', :'hugo', :'cx', :'dev_l', :'dev_h', :'dev_x']::uuid[])),
            'L17 nettoyage : plus aucune ligne ne référence les acteurs de ce fichier');
