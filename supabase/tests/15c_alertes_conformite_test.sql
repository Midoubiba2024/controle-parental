-- =============================================================================
-- Tests LOT 15 × LOT 14 — alertes et notifications Web Push : double
-- authentification (0054), droit d'accès (export, 0051), effacement.
-- Lancé par run.sh APRÈS 04_alerts_test.sql, une fois 0051 et 0054 réappliquées
-- après le rejeu de 0040–0044 (ordre de production : LOT 14 puis LOT 15).
-- Réutilise t.act3 / t.ok / t.err / t.try (01, 15).
-- Données fictives : familles « BERNARD 15C » (Inès) et « MARTIN 15C ».
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
select set_config('t.auto_helpers', 'off', false) \g /dev/null

\set M1  '15c00000-0000-0000-0000-000000000001'
\set M2  '15c00000-0000-0000-0000-000000000002'
\set D1  '15c00000-0000-0000-0000-000000000003'
\set D2  '15c00000-0000-0000-0000-000000000004'
-- Version EN VIGUEUR des textes (depuis le LOT 20, seule une attestation sur la version
-- courante permet d'appairer) : lue sur le serveur, jamais recopiée.
select jsonb_build_object('parental_authority', true, 'child_informed', true, 'version', app.legal_version())::text as "ATT" \gset
\set EPM 'https://fcm.googleapis.com/fcm/send/bernard-15c-parent'
\set EPA 'https://fcm.googleapis.com/fcm/send/tiers-15c'
\set EPN 'https://updates.push.services.mozilla.com/wpush/v2/martin-15c'
\set K1  'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM'
\set K2  'tBHItJI5svbpez7KI4CCXg'

insert into auth.users (id, email, is_anonymous) values
  (:'M1', 'bernard-15c@exemple.fr', false), (:'M2', 'martin-15c@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'D1', true), (:'D2', true);

select t.act3(:'M1', false, 'aal1'); set role authenticated;
select (public.create_family('BERNARD 15C'))->>'id' as fb \gset
select (public.child_create(:'fb', 'Inès', (current_date - interval '12 years')::date, :'ATT'::jsonb))->>'id' as ines \gset
reset role;
select t.act3(:'M2', false, 'aal1'); set role authenticated;
select (public.create_family('MARTIN 15C'))->>'id' as fm \gset
reset role;

-- =============================================================================
-- M — Abonnements Web Push : la double authentification s'applique (0054)
-- =============================================================================
-- M1 active la double authentification, puis abonne son téléphone (jeton aal2).
insert into auth.mfa_factors (user_id, status) values (:'M1', 'verified');
select t.act3(:'M1', false, 'aal2'); set role authenticated;
select (public.push_subscribe(:'EPM', :'K1', :'K2', 'Téléphone'))->>'id' as sub_m1 \gset
reset role;
select t.ok(exists (select 1 from app.push_subscriptions where id = :'sub_m1' and user_id = :'M1'),
            'M1 jeton aal2 : le parent abonne son téléphone aux alertes');

-- Mot de passe volé : jeton aal1.
select t.act3(:'M1', false, 'aal1'); set role authenticated;
select t.ok((public.push_subscribe(:'EPA', :'K1', :'K2', 'Navigateur du tiers')) ->> 'error' = 'forbidden',
            'M2 mot de passe seul (aal1) : impossible d''abonner un autre navigateur aux alertes du parent');
select t.ok((public.push_subscribe(:'EPM', :'K1', :'K2', null, true)) ->> 'error' = 'forbidden',
            'M2 … ni de rafraîchir les clés d''un abonnement existant');
select t.ok((select count(*) = 0 from public.push_subscriptions_list()),
            'M2 … ni de lister ses abonnements');
select t.ok((public.push_send_test(:'sub_m1')) ->> 'error' = 'forbidden',
            'M2 … ni d''envoyer une notification d''essai');
select t.err(format('select public.push_unsubscribe(%L::uuid)', :'sub_m1'), 'mfa_required',
             'M3 aal1 : impossible de DÉSABONNER le téléphone du parent (il ne recevrait plus les SOS)');
reset role;
select t.ok(not exists (select 1 from app.push_subscriptions where endpoint = :'EPA')
            and exists (select 1 from app.push_subscriptions where id = :'sub_m1' and disabled_at is null),
            'M2/M3 aucune adresse ajoutée, l''abonnement du parent est intact');

-- Parent SANS double authentification (mode « proposée ») : rien ne change.
select t.act3(:'M2', false, 'aal1'); set role authenticated;
select (public.push_subscribe(:'EPN', :'K1', :'K2', 'Ordinateur'))->>'id' as sub_m2 \gset
select t.ok(:'sub_m2' <> '' and public.push_unsubscribe(:'sub_m2'::uuid),
            'M4 sans double authentification : s''abonner et se désabonner restent possibles');
reset role;

-- Écritures du serveur (envoi, pg_cron : aucun utilisateur) : non concernées.
select set_config('request.jwt.claims', '', false) \g /dev/null
select t.ok(t.try(format('update app.push_subscriptions set p256dh = p256dh, last_success_at = now() where id = %L', :'sub_m1')) = 'OK',
            'M5 écritures du serveur (aucun utilisateur) acceptées');

-- =============================================================================
-- E — Droit d'accès : l'export de l'enfant contient les alertes à son sujet (0051)
-- =============================================================================
-- Alerte telle que l'écrirait le serveur (déclencheurs du LOT 14).
insert into public.parent_alerts (family_id, child_id, type, severity, detail, source_table, dedup_key)
  values (:'fb', :'ines', 'zone_enter', 'info', '{"zone": "Collège"}', 'geofence_events', 'test-15c')
  returning id as al1 \gset
select t.act3(:'M1', false, 'aal2'); set role authenticated;
select public.export_child_data(:'ines') as exp \gset
reset role;
select t.ok(jsonb_array_length((:'exp'::jsonb) -> 'parent_alerts') = 1
            and (:'exp'::jsonb) -> 'parent_alerts' -> 0 ->> 'type' = 'zone_enter'
            and (:'exp'::jsonb) -> 'parent_alerts' -> 0 -> 'detail' ->> 'zone' = 'Collège',
            'E1 export : les alertes envoyées aux parents au sujet de l''enfant sont incluses');
select t.ok(not ((:'exp'::jsonb) -> 'parent_alerts' -> 0 ? 'dedup_key')
            and not ((:'exp'::jsonb) -> 'parent_alerts' -> 0 ? 'source_id')
            and not ((:'exp'::jsonb) -> 'parent_alerts' -> 0 ? 'push_targets'),
            'E1 … sans identifiants techniques ni compteurs d''envoi (colonnes choisies par le LOT 14)');
select t.act3(:'M1', false, 'aal1'); set role authenticated;
-- (La RLS cache déjà l'enfant à un jeton insuffisant : « enfant introuvable ».)
select t.err(format('select public.export_child_data(%L)', :'ines'), 'enfant introuvable|accès refusé',
             'E2 mot de passe seul (aal1) : export refusé');
select t.err(format('select app.export_child_alerts(%L)', :'ines'), 'accès refusé',
             'E2 … y compris la fonction des alertes appelée seule');
reset role;
select t.act3(:'M2', false, 'aal1'); set role authenticated;
select t.err(format('select app.export_child_alerts(%L)', :'ines'), 'accès refusé',
             'E3 un parent d''une autre famille ne lit pas les alertes de cet enfant');
reset role;

-- =============================================================================
-- Z — Réglages de position : la ligne ne se supprime pas côté client (0052)
-- =============================================================================
select t.act3(:'M1', false, 'aal2'); set role authenticated;
delete from public.location_settings where child_id = :'ines';
reset role;
select t.ok(exists (select 1 from public.location_settings where child_id = :'ines'),
            'Z1 un parent ne supprime pas la ligne de réglages de position (sans elle : valeurs permissives, zones actives)');

-- =============================================================================
-- A — Fin de supervision à 18 ans : pas de fausse alerte « appareil retiré » (0054)
-- =============================================================================
select t.act3(:'M1', false, 'aal2'); set role authenticated;
select (public.child_create(:'fb', 'Camille', (current_date - interval '17 years')::date, :'ATT'::jsonb))->>'id' as cam \gset
select (public.pairing_start(:'fb', :'cam'))->>'code' as code_c \gset
select (public.child_create(:'fb', 'Noé', (current_date - interval '13 years')::date, :'ATT'::jsonb))->>'id' as noe \gset
select (public.pairing_start(:'fb', :'noe'))->>'code' as code_n \gset
reset role;
select t.act3(:'D1', true, 'aal1'); set role authenticated;
select public.pairing_complete(:'code_c', '{"platform":"android","model":"Tablette"}'::jsonb) ->> 'device_id' as dev_c \gset
reset role;
select t.act3(:'D2', true, 'aal1'); set role authenticated;
select public.pairing_complete(:'code_n', '{"platform":"android","model":"Téléphone"}'::jsonb) ->> 'device_id' as dev_n \gset
reset role;
alter table public.children disable trigger user;
update public.children set birth_date = (app.today() - interval '18 years')::date where id = :'cam';
alter table public.children enable trigger user;
select set_config('request.jwt.claims', '', false) \g /dev/null
select app.run_age_maintenance() \g /dev/null
select t.ok((select revoked_at is not null from public.devices where id = :'dev_c')
            and exists (select 1 from public.child_notices where child_id = :'cam' and kind = 'majority_reached'),
            'A1 18 ans : appareil retiré par la tâche quotidienne, note « majority_reached » au parent');
select t.ok(not exists (select 1 from public.parent_alerts where device_id = :'dev_c' and type = 'device_removed'),
            'A1 … et PAS d''alerte « appareil retiré » (ce n''est pas un contournement)');
-- Témoin : un appareil d'un enfant supervisé retiré sans action d'un parent alerte toujours.
update public.devices set revoked_at = now() where id = :'dev_n';
select t.ok(exists (select 1 from public.parent_alerts where device_id = :'dev_n' and type = 'device_removed'),
            'A2 témoin : appareil d''un enfant supervisé retiré sans action d''un parent → alerte maintenue');

-- =============================================================================
-- R — Effacement : famille, puis compte
-- =============================================================================
-- Envoi en file pour cette alerte (comme le ferait la répartition du LOT 14).
insert into app.push_outbox (alert_id, user_id, subscription_id, payload)
  values (:'al1', :'M1', :'sub_m1', '{"title": "Alerte"}');
select count(*) > 0 as outbox_before from app.push_outbox where alert_id = :'al1' \gset
select t.act3(:'M1', false, 'aal2'); set role authenticated;
insert into public.alert_preferences (user_id, alert_type, push_enabled) values (:'M1', 'zone_enter', false);
select public.rgpd_delete_family(:'fb') \g /dev/null
reset role;
select t.ok(not exists (select 1 from public.parent_alerts where family_id = :'fb')
            and not exists (select 1 from app.push_outbox where alert_id = :'al1'),
            'R1 effacement de la famille : ses alertes et leurs envois en file disparaissent');
select t.ok(not exists (select 1 from app.push_outbox where payload ->> 'child_id' in (:'ines', :'cam', :'noe')),
            'R1 … plus aucun envoi ne porte un enfant de la famille');
select t.ok(:'outbox_before'::boolean, 'R1 … (un envoi était bien en file avant l''effacement)');
select t.act3(:'M1', false, 'aal2'); set role authenticated;
select public.delete_my_account() \g /dev/null
reset role;
select t.ok(not exists (select 1 from app.push_subscriptions where user_id = :'M1')
            and not exists (select 1 from public.alert_preferences where user_id = :'M1')
            and not exists (select 1 from app.push_outbox where user_id = :'M1'),
            'R2 suppression du compte : abonnements, préférences d''alertes et envois restants disparaissent');

-- =============================================================================
-- C — Conservation : la purge quotidienne surveillée (app.run_data_retention,
-- dernier passage affiché par la console) purge aussi les alertes du LOT 14.
-- =============================================================================
select set_config('request.jwt.claims', '', false) \g /dev/null
insert into public.parent_alerts (family_id, type, severity, created_at)
  values (:'fm', 'low_battery', 'info', now() - interval '100 days') returning id as al_old \gset
insert into public.parent_alerts (family_id, type, severity, created_at)
  values (:'fm', 'sos', 'critical', now() - interval '100 days') returning id as al_sos \gset
select app.run_data_retention() as ret \gset
select t.ok(not exists (select 1 from public.parent_alerts where id = :'al_old') and (:'ret'::jsonb) ? 'alerts',
            'C1 purge quotidienne : alertes de plus de 90 jours effacées (bilan « alerts » enregistré)');
select t.ok(exists (select 1 from public.parent_alerts where id = :'al_sos'),
            'C1 … une alerte SOS est gardée un an');
select t.ok((select last_retention_at > now() - interval '1 minute' from app.maintenance_state),
            'C1 … et le passage est celui que la console surveille');

-- --- Nettoyage -------------------------------------------------------------------
delete from public.families where id = :'fm';
delete from auth.users where id in (:'M1', :'M2', :'D1', :'D2');
select t.ok(not exists (select 1 from public.families where id in (:'fb', :'fm'))
            and not exists (select 1 from app.push_subscriptions where user_id in (:'M1', :'M2')),
            '15c nettoyage complet');
