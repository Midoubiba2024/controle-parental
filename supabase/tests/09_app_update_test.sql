-- =============================================================================
-- Tests LOT 18 — mises à jour automatiques de l'app enfant (0062–0064) :
-- compte rendu de l'appareil (public.app_update_report), cloisonnement, dates
-- calculées par le serveur (rien d'avant l'appairage), aucune raison de report
-- gardée, alerte « mises à jour automatiques » après 24 h de retard (une fois par
-- franchissement, au plus une par 24 h, jamais perdue), commande update_app,
-- export RGPD par registre et contrôles du registre (0064).
-- Exécuté par run.sh après les autres fichiers (outils t.* de 01 déjà créés).
--
-- Identifiants (convention du banc, cf. en-tête de run.sh) : UUID
-- 18000000-0000-0000-0000-00000000009N (9 = ce fichier), familles
-- « DURAND 18-09 » (enfant Léa) et « LEROY 18-09 », e-mails *-1809@exemple.fr
-- (fictifs). Tout ce que ce fichier crée est supprimé à la fin, et vérifié.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

create or replace function t.noact()
returns void language sql as $$
  select set_config('request.jwt.claims', '', false);
$$;
grant execute on function t.noact() to public;

\set PD  '18000000-0000-0000-0000-000000000091'
\set PX  '18000000-0000-0000-0000-000000000092'
\set DA  '18000000-0000-0000-0000-000000000093'
\set DX  '18000000-0000-0000-0000-000000000094'

select t.noact();
insert into auth.users (id, email, is_anonymous) values
  (:'PD', 'parent-1809@exemple.fr', false),
  (:'PX', 'autre-parent-1809@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'DA', true), (:'DX', true);

select t.act(:'PD', false); set role authenticated;
select (public.create_family('DURAND 18-09'))->>'id' as fd \gset
insert into public.children (family_id, display_name, birth_date) values (:'fd', 'Léa', '2020-03-01') returning id as lea \gset
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code_a \gset
reset role;
select t.act(:'DA', true); set role authenticated;
select public.pairing_complete(:'code_a', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as dev_a \gset
reset role;

select t.act(:'PX', false); set role authenticated;
select (public.create_family('LEROY 18-09'))->>'id' as fx \gset
insert into public.children (family_id, display_name, birth_date) values (:'fx', 'Enfant voisin', '2015-06-01') returning id as cx \gset
select (public.pairing_start(:'fx', :'cx', 'standard'))->>'code' as code_x \gset
reset role;
select t.act(:'DX', true); set role authenticated;
select public.pairing_complete(:'code_x', '{"platform":"android","model":"Téléphone voisin"}'::jsonb) ->> 'device_id' as dev_x \gset
reset role;
select t.ok(:'dev_a' is not null and :'dev_x' is not null, 'MAJ mise en place : deux appareils appairés dans deux familles');

-- =============================================================================
-- U1 — Premier compte rendu : version installée, date d'installation d'Android
-- =============================================================================
-- Appairage daté d'il y a 3 jours : une installation d'il y a 2 jours est APRÈS lui.
update public.devices set enrolled_at = now() - interval '3 days' where id = :'dev_a';
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'unknown', null, null, null,
                                now() - interval '2 days') ->> 'ok' as ok1 \gset
reset role;
select t.ok(:'ok1' = 'true' and (select version_code = 100 and state = 'unknown' and available_version_code is null
                                        and available_since is null and previous_version_code is null
                                        and installed_at between now() - interval '2 days 1 minute' and now() - interval '47 hours'
                                   from public.app_update_status where device_id = :'dev_a'),
            'U1 premier compte rendu : version 100 enregistrée, date d''installation donnée par Android');

-- Invariant (c) : une date d'installation d'AVANT l'appairage n'est jamais gardée.
delete from public.app_update_status where device_id = :'dev_a';
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'unknown', null, null, null, now() - interval '4 days') \gset
reset role;
select t.ok((select installed_at is null from public.app_update_status where device_id = :'dev_a'),
            'U1 date d''installation antérieure à l''appairage : inconnue (rien d''avant l''appairage)');

delete from public.app_update_status where device_id = :'dev_a';
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'unknown', null, null, null, now() + interval '3 days') \gset
reset role;
select t.ok((select installed_at between now() - interval '5 seconds' and now() from public.app_update_status where device_id = :'dev_a'),
            'U1 une date d''installation dans le futur n''est jamais retenue telle quelle');

-- =============================================================================
-- U2 — Version plus récente vue : début du retard daté par le SERVEUR et conservé
-- =============================================================================
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'update_available', 'deferred_call', 101, '0.1.0 (build 101)') \gset
reset role;
select available_since as since1 from public.app_update_status where device_id = :'dev_a' \gset
select t.ok((select state = 'update_available' and detail is null and available_version_code = 101
                    and available_since between now() - interval '5 seconds' and now()
             from public.app_update_status where device_id = :'dev_a'),
            'U2 nouvelle version vue : état, aucune raison de report gardée (invariant b) et début du retard (heure serveur)');
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'update_available', 'deferred_sos', 101, null) \gset
reset role;
select t.ok((select detail is null and available_since = :'since1'::timestamptz from public.app_update_status where device_id = :'dev_a'),
            'U2 invariant (b) : aucune raison « deferred… » n''est enregistrée (rien ne dérive d''un appel ou d''un SOS)');
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'downloading', null, 101, '0.1.0 (build 101)') \gset
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'failed', 'network', null, null) \gset
reset role;
select t.ok((select available_since = :'since1'::timestamptz and available_version_code = 101 and state = 'failed' and detail = 'network'
             from public.app_update_status where device_id = :'dev_a'),
            'U2 le début du retard est conservé ; un compte rendu sans manifeste garde la dernière version connue');
select t.ok((select count(*) = 0 from public.parent_alerts where family_id = :'fd' and type = 'protection_off'),
            'U2 quelques minutes de retard : aucune alerte');
-- 23 h de retard : toujours aucune alerte (seuil de 24 h, qu'aucun appel ne franchit).
update public.app_update_status set available_since = now() - interval '23 hours' where device_id = :'dev_a';
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'failed', 'network', 101, null) ->> 'alert' as alert23 \gset
reset role;
select t.ok(:'alert23' = 'false' and (select count(*) = 0 from public.parent_alerts where family_id = :'fd' and type = 'protection_off'),
            'U2 23 h de retard : pas encore d''alerte');

-- =============================================================================
-- U3 — Retard de plus de 24 h : alerte « mises à jour automatiques » (une seule)
-- =============================================================================
update public.app_update_status set available_since = now() - interval '24 hours 1 minute' where device_id = :'dev_a';
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'pending_user_action', null, 101, '0.1.0 (build 101)') ->> 'alert' as alert1 \gset
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'pending_user_action', null, 101, '0.1.0 (build 101)') ->> 'alert' as alert2 \gset
reset role;
select t.ok(:'alert1' = 'true'
            and (select count(*) = 1 from public.parent_alerts
                  where family_id = :'fd' and type = 'protection_off' and device_id = :'dev_a'
                    and detail -> 'protections' = '["app_update"]'::jsonb
                    and (detail ->> 'available_version_code')::int = 101 and severity = 'warning'),
            'U3 en retard depuis plus de 24 h : alerte « protection désactivée : mises à jour automatiques »');
select t.ok(:'alert2' = 'false'
            and (select repeat_count = 1 from public.parent_alerts where family_id = :'fd' and type = 'protection_off' and device_id = :'dev_a'),
            'U3 comptes rendus suivants (toutes les 15 min) : l''alerte n''est PAS relancée');
-- Même retard, 25 h plus tard : toujours pas (une alerte par franchissement du seuil).
update public.app_update_status set alerted_at = now() - interval '25 hours' where device_id = :'dev_a';
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'pending_user_action', null, 101, null) ->> 'alert' as alert3 \gset
reset role;
select t.ok(:'alert3' = 'false', 'U3 même retard, un jour plus tard : pas de nouvelle alerte');
-- Nouveau retard (autre début) moins de 24 h après la précédente alerte : pas d'alerte.
update public.app_update_status set available_since = now() - interval '25 hours', alerted_at = now() - interval '23 hours' where device_id = :'dev_a';
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'pending_user_action', null, 101, null) ->> 'alert' as alert4 \gset
reset role;
select t.ok(:'alert4' = 'false', 'U3 au plus une alerte par 24 h et par appareil');
-- Alerte impossible à lever (centre d'alertes en panne) : rien n'est mémorisé, elle
-- sera levée au compte rendu suivant (pas perdue pour ce retard).
update public.app_update_status set alerted_at = now() - interval '25 hours' where device_id = :'dev_a';
alter function app.alert_raise(uuid, uuid, uuid, text, text, text, uuid, jsonb, text, interval, timestamptz) rename to alert_raise_hors_service;
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'pending_user_action', null, 101, null) ->> 'alert' as alert_ko \gset
reset role;
alter function app.alert_raise_hors_service(uuid, uuid, uuid, text, text, text, uuid, jsonb, text, interval, timestamptz) rename to alert_raise;
select t.ok(:'alert_ko' = 'false'
            and (select alerted_at < now() - interval '24 hours' and alerted_since is distinct from available_since
                   from public.app_update_status where device_id = :'dev_a'),
            'U3 échec de l''alerte : le franchissement n''est pas noté comme signalé (alerte relancée ensuite)');
-- Alerte refusée sans erreur (rafale : alert_raise rend null) : rien n'est mémorisé non plus.
alter function app.alert_raise(uuid, uuid, uuid, text, text, text, uuid, jsonb, text, interval, timestamptz) rename to alert_raise_vraie;
create function app.alert_raise(uuid, uuid, uuid, text, text, text, uuid, jsonb default '{}'::jsonb, text default null,
                                interval default null, timestamptz default null)
returns uuid language sql as $$ select null::uuid $$;
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'pending_user_action', null, 101, null) ->> 'alert' as alert_null \gset
reset role;
drop function app.alert_raise(uuid, uuid, uuid, text, text, text, uuid, jsonb, text, interval, timestamptz);
alter function app.alert_raise_vraie(uuid, uuid, uuid, text, text, text, uuid, jsonb, text, interval, timestamptz) rename to alert_raise;
select t.ok(:'alert_null' = 'false'
            and (select alerted_at < now() - interval '24 hours' from public.app_update_status where device_id = :'dev_a'),
            'U3 alerte non créée (rafale) : le franchissement n''est pas noté comme signalé');
-- Nouveau retard, plus de 24 h après : nouvelle alerte.
update public.app_update_status set alerted_at = now() - interval '25 hours' where device_id = :'dev_a';
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 100, '0.1.0 (build 100)', 'pending_user_action', null, 101, null) ->> 'alert' as alert5 \gset
reset role;
select t.ok(:'alert5' = 'true' and (select alerted_at > now() - interval '1 minute' from public.app_update_status where device_id = :'dev_a'),
            'U3 nouveau franchissement du seuil, plus de 24 h après : nouvelle alerte');
select t.ok((select count(*) = 0 from public.parent_alerts where family_id = :'fx'),
            'U3 aucune alerte dans une autre famille');

-- =============================================================================
-- U4 — Installation observée : date serveur, version précédente, retard effacé
-- =============================================================================
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 101, '0.1.0 (build 101)', 'up_to_date', null, 101, '0.1.0 (build 101)', now() - interval '9 days') \gset
reset role;
select t.ok((select version_code = 101 and previous_version_code = 100 and state = 'up_to_date' and available_since is null
                    and installed_at between now() - interval '5 seconds' and now()
             from public.app_update_status where device_id = :'dev_a'),
            'U4 mise à jour installée : date de l''installation par le serveur, version précédente gardée, plus de retard');
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 101, '0.1.0 (build 101)', 'up_to_date', null, 101, null) \gset
reset role;
select t.ok((select previous_version_code = 100 and installed_at > now() - interval '1 minute' from public.app_update_status where device_id = :'dev_a'),
            'U4 un compte rendu suivant ne change ni la date d''installation ni la version précédente');

-- Version DEBUG (signée par une autre clé) : retard même sans version plus récente.
update public.app_update_status set available_since = null where device_id = :'dev_a';
select t.act(:'DA', true); set role authenticated;
select public.app_update_report(:'dev_a', 101, '0.1.0 (build 101)', 'incompatible', 'signature_mismatch', 99, null) \gset
reset role;
select t.ok((select available_since is not null and state = 'incompatible' from public.app_update_status where device_id = :'dev_a'),
            'U4 version signée par une autre clé : comptée en retard (le parent doit réinstaller la version release)');

-- =============================================================================
-- U5 — Cloisonnement, validation, droits
-- =============================================================================
select t.act(:'DX', true); set role authenticated;
select t.errstate(format($q$select public.app_update_report(%L, 1, null, 'unknown')$q$, :'dev_a'), '42501',
                  'U5 un autre appareil ne peut pas rendre compte pour le téléphone de Léa');
select t.ok((select count(*) = 0 from public.app_update_status where device_id = :'dev_a'),
            'U5 un enfant d''une autre famille ne lit pas l''état de mise à jour de Léa');
reset role;
select t.act(:'PD', false); set role authenticated;
select t.errstate(format($q$select public.app_update_report(%L, 1, null, 'unknown')$q$, :'dev_a'), '42501',
                  'U5 un parent ne peut pas écrire un compte rendu à la place du téléphone');
select t.ok((select count(*) = 1 from public.app_update_status where device_id = :'dev_a'),
            'U5 le parent lit l''état de mise à jour du téléphone de sa famille');
select t.errstate(format($q$update public.app_update_status set version_code = 999 where device_id = %L$q$, :'dev_a'), '42501',
                  'U5 aucune écriture directe dans la table (parent)');
reset role;
select t.act(:'PX', false); set role authenticated;
select t.ok((select count(*) = 0 from public.app_update_status where device_id = :'dev_a'),
            'U5 le parent d''une autre famille ne voit rien');
reset role;
select t.act(:'DA', true); set role authenticated;
select t.ok((select count(*) = 1 from public.app_update_status where device_id = :'dev_a'),
            'U5 l''enfant lit l''état de son propre téléphone (transparence)');
select t.errstate(format($q$insert into public.app_update_status (device_id, family_id, child_id, version_code, state) values (%L, %L, %L, 5, 'up_to_date')$q$,
                         :'dev_a', :'fd', :'lea'), '42501', 'U5 aucune écriture directe dans la table (appareil)');
select t.errstate(format($q$select public.app_update_report(%L, 0, null, 'unknown')$q$, :'dev_a'), '22023', 'U5 numéro de version 0 refusé');
select t.errstate(format($q$select public.app_update_report(%L, 5, null, 'tout_va_bien')$q$, :'dev_a'), '22023', 'U5 état inconnu refusé');
select t.errstate(format($q$select public.app_update_report(%L, 5, null, 'failed', 'Texte libre !')$q$, :'dev_a'), '22023',
                  'U5 raison en texte libre refusée (codes courts uniquement)');
reset role;
select t.ok(not has_function_privilege('anon', 'public.app_update_report(uuid, integer, text, text, text, integer, text, timestamptz)', 'execute'),
            'U5 la RPC n''est pas accessible sans session');

-- Appareil retiré : plus aucun compte rendu.
select t.noact();
update public.devices set revoked_at = now() where id = :'dev_x';
select t.act(:'DX', true); set role authenticated;
select t.errstate(format($q$select public.app_update_report(%L, 5, null, 'unknown')$q$, :'dev_x'), '42501',
                  'U5 appareil retiré : compte rendu refusé');
reset role;

-- LOT 15 : règles communes posées sur la nouvelle table publique.
select t.ok((select count(*) = 1 from pg_policy p where p.polrelid = 'public.app_update_status'::regclass and p.polname = 'mfa_required' and not p.polpermissive)
            and (select count(*) = 1 from pg_trigger g where g.tgrelid = 'public.app_update_status'::regclass and g.tgname = 'zz_family_consistency'),
            'U5 LOT 15 : règle restrictive mfa_required et garde zz_family_consistency présentes sur app_update_status');

-- Export RGPD de l'enfant : la partie du lot rend l'état de ses appareils ; et, dès que
-- le registre du LOT 17 existe, la clé app_update_status figure dans l'export complet.
select t.act(:'PD', false); set role authenticated;
select t.ok(jsonb_array_length(app.export_app_update_status(:'lea')) = 1
            and (app.export_app_update_status(:'lea') -> 0 ->> 'device_id') = :'dev_a',
            'U5 partie d''export RGPD : état des mises à jour du téléphone de l''enfant');
select t.ok((public.export_child_data(:'lea') -> 'app_update_status' -> 0 ->> 'device_id') = :'dev_a',
            'U5 export RGPD complet : clé app_update_status présente (registre du LOT 17)');
reset role;
select t.ok(not has_function_privilege('anon', 'app.export_app_update_status(uuid)', 'execute'),
            'U5 partie d''export non accessible sans session');
select t.ok((select count(*) = 1 from app.rgpd_export_parts where key = 'app_update_status' and fn = 'app.export_app_update_status'),
            'U5 partie inscrite au registre de l''export');

-- 0064 — registre durci : « setof jsonb » et partie non exécutable par authenticated refusés.
create function app.export_essai_ensemble(p uuid) returns setof jsonb language sql stable set search_path = '' as $f$ select '[]'::jsonb $f$;
create function app.export_essai_sans_droit(p uuid) returns jsonb language sql stable set search_path = '' as $f$ select '[]'::jsonb $f$;
revoke execute on function app.export_essai_sans_droit(uuid) from public, anon, authenticated;
grant execute on function app.export_essai_ensemble(uuid) to authenticated;
select t.errstate($q$insert into app.rgpd_export_parts (key, fn) values ('essai_ensemble', 'app.export_essai_ensemble')$q$, '23514',
                  'U7 registre : partie « setof jsonb » refusée (l''export n''en garderait que la 1re ligne)');
select t.errstate($q$insert into app.rgpd_export_parts (key, fn) values ('essai_sans_droit', 'app.export_essai_sans_droit')$q$, '23514',
                  'U7 registre : partie non exécutable par authenticated refusée (export cassé pour toutes les familles)');
drop function app.export_essai_ensemble(uuid); drop function app.export_essai_sans_droit(uuid);
-- Contrat de CHAQUE partie inscrite, après toutes les migrations (0061 + 0064).
select t.ok((select bool_and(not p.prosecdef and p.provolatile = 's' and p.prorettype = 'jsonb'::regtype and p.pronargs = 1
                             and not p.proretset and has_function_privilege('authenticated', p.oid, 'execute'))
               from app.rgpd_export_parts r join pg_proc p on p.oid = to_regprocedure(r.fn || '(uuid)'))
            and (select count(*) from app.rgpd_export_parts r where to_regprocedure(r.fn || '(uuid)') is null) = 0,
            'U7 registre : chaque partie inscrite renvoie UNE valeur jsonb et est exécutable par authenticated');

-- =============================================================================
-- U6 — Commande « Mettre à jour maintenant » (update_app)
-- =============================================================================
select t.act(:'PD', false); set role authenticated;
insert into public.commands (family_id, child_id, device_id, type) values (:'fd', :'lea', :'dev_a', 'update_app') returning id as c_upd \gset
reset role;
select t.ok((select status::text = 'pending' and expires_at between now() + interval '9 minutes' and now() + interval '11 minutes'
             from public.commands where id = :'c_upd'),
            'U6 « Mettre à jour maintenant » : commande update_app envoyée, valable 10 minutes');
select t.act(:'DA', true); set role authenticated;
select (public.commands_pull(:'dev_a') -> 0 ->> 'type') as pulled_type \gset
update public.commands set status = 'acked', result_code = 'update_check_started' where id = :'c_upd';
reset role;
select t.ok(:'pulled_type' = 'update_app'
            and (select status::text = 'acked' and result_code = 'update_check_started' from public.commands where id = :'c_upd'),
            'U6 le téléphone relève la commande et rend compte (nouvel essai lancé)');

-- =============================================================================
-- Nettoyage : tout ce que ce fichier a créé (convention de run.sh).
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

\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.commands,public.app_update_status,public.parent_alerts,app.push_outbox,app.device_endings}'
select t.noact();
delete from public.families where id in (:'fd', :'fx');
delete from app.device_endings where device_id in (:'dev_a', :'dev_x');
delete from auth.users where id in (:'PD', :'PX', :'DA', :'DX');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'PD', :'PX', :'DA', :'DX', :'fd', :'fx', :'lea', :'cx', :'dev_a', :'dev_x']::uuid[]) \gset
select t.ok(:'restes' = '',
            'L18 nettoyage : plus aucune ligne des tables écrites par le fichier ne référence ses familles, enfants, appareils et comptes'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
