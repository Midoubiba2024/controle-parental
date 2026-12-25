-- =============================================================================
-- Tests LOT 36 — Pause de l'analyse de bien-être, vue du serveur : ce sur quoi compte le bouton
-- « Mettre en pause » / « Reprendre l'analyse » de l'appli enfant (SafetyPauseController.kt).
-- Aucune migration : ces règles existent déjà (0019, 0020, 0031, 0041) ; l'appli s'appuie dessus.
-- Lancé tout seul par run.sh (réutilise t.act / t.ok / t.err / t.errstate / t.leftovers).
-- Données fictives : famille « DURAND 36 » (Hugo 12 ans, Léa 13 ans).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PA  '36000000-0000-0000-0000-000000000011'
\set AH1 '36000000-0000-0000-0000-000000000012'
\set AH2 '36000000-0000-0000-0000-000000000013'
\set AL  '36000000-0000-0000-0000-000000000014'

insert into auth.users (id, email, is_anonymous) values (:'PA', 'parent-36@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AH1', true), (:'AH2', true), (:'AL', true);

select t.act(:'PA', false); set role authenticated;
select (public.create_family('DURAND 36'))->>'id' as fd \gset
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Hugo', 'preteen') returning id as hugo \gset
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Léa', 'teen') returning id as lea \gset
select public.child_attest(:'hugo', jsonb_build_object('parental_authority', true, 'child_informed', true, 'version', app.legal_version())) \g /dev/null
select public.child_attest(:'lea', jsonb_build_object('parental_authority', true, 'child_informed', true, 'version', app.legal_version())) \g /dev/null
insert into public.safety_settings (family_id, child_id, analysis_enabled) values (:'fd', :'hugo', true)
  on conflict (child_id) do update set analysis_enabled = true;
select (public.pairing_start(:'fd', :'hugo'))->>'code' as code_h1 \gset
select (public.pairing_start(:'fd', :'lea'))->>'code' as code_l \gset
reset role;
select t.act(:'AH1', true); set role authenticated;
select public.pairing_complete(:'code_h1', '{"platform":"android","model":"SM-E2E01"}'::jsonb) ->> 'device_id' as dh1 \gset
insert into public.safety_status (family_id, child_id, device_id, analysis_active, last_active_at) values (:'fd', :'hugo', :'dh1', true, now());
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"SM-E2E01"}'::jsonb) ->> 'device_id' as dl \gset
insert into public.privacy_pauses (family_id, child_id, device_id) values (:'fd', :'lea', :'dl');
reset role;

-- --- Mettre en pause ------------------------------------------------------------------
select t.act(:'AH1', true); set role authenticated;
insert into public.privacy_pauses (family_id, child_id, device_id) values (:'fd', :'hugo', :'dh1');
select t.errstate(format('insert into public.privacy_pauses (family_id, child_id, device_id) values (%L, %L, %L)', :'fd', :'hugo', :'dh1'),
                  '23505', 'P1 déjà en pause : refus 23505 (« http_409 » pour l''appli, qui le lit comme une réussite)');
-- L'état « inactif » qui suit la pause n'est pas une protection coupée.
update public.safety_status set analysis_active = false, last_revoked_at = now() where device_id = :'dh1';
reset role;
select t.ok(not exists (select 1 from public.parent_alerts where device_id = :'dh1' and type = 'protection_off'),
            'P1 analyse arrêtée par la pause : aucune alerte « protection coupée »');

-- --- Horloge du téléphone en retard -----------------------------------------------------
select t.act(:'AH1', true); set role authenticated;
select t.errstate(format('update public.privacy_pauses set ended_at = started_at - interval ''40 seconds'' where child_id = %L and ended_at is null', :'hugo'),
                  '23514', 'P2 fin avant le début (horloge en retard de 40 s) : refusée, la pause reste ouverte');
reset role;

-- --- Nouvel appareil : il clôt la pause posée sur l'ancien ---------------------------------
select t.act(:'PA', false); set role authenticated;
update public.devices set revoked_at = now() where id = :'dh1';
select (public.pairing_start(:'fd', :'hugo'))->>'code' as code_h2 \gset
reset role;
select t.act(:'AH2', true); set role authenticated;
select public.pairing_complete(:'code_h2', '{"platform":"android","model":"SM-E2E01"}'::jsonb) ->> 'device_id' as dh2 \gset
select t.ok((select count(*) = 1 from public.privacy_pauses where child_id = :'hugo' and ended_at is null),
            'P3 après le réappairage, la pause de l''ancien appareil est toujours ouverte, et le nouveau la voit');
with u as (update public.privacy_pauses set ended_at = now() where device_id = :'dh2' and ended_at is null returning 1)
select count(*) as par_appareil from u \gset
select t.ok(:par_appareil = 0, 'P3 clore par appareil ne touche rien : l''analyse resterait suspendue');
with u as (update public.privacy_pauses set ended_at = greatest(started_at, now() - interval '40 seconds')
            where child_id = :'hugo' and ended_at is null returning ended_at >= started_at as ok)
select count(*) as par_enfant, bool_and(ok) as heure_ok from u \gset
select t.ok(:par_enfant = 1 and :'heure_ok'::boolean, 'P3 clore par enfant : acceptée, à l''heure la plus tardive du téléphone et du début de la pause');

-- --- Jamais la pause d'un autre enfant ------------------------------------------------------
with u as (update public.privacy_pauses set ended_at = now() where child_id = :'lea' and ended_at is null returning 1)
select count(*) as autre from u \gset
reset role;
select t.ok(:autre = 0 and (select count(*) = 1 from public.privacy_pauses where child_id = :'lea' and ended_at is null),
            'P4 le téléphone de Hugo ne clôt pas la pause de Léa');

-- --- Pourquoi une seule file dans l'appli ------------------------------------------------
select t.act(:'AH2', true); set role authenticated;
insert into public.safety_status (family_id, child_id, device_id, analysis_active, last_active_at) values (:'fd', :'hugo', :'dh2', true, now());
update public.safety_status set analysis_active = false, last_revoked_at = now() where device_id = :'dh2';
reset role;
select t.ok((select count(*) = 1 from public.parent_alerts where device_id = :'dh2' and type = 'protection_off'),
            'P5 un état « inactif » arrivé APRÈS la reprise alerte les parents : l''appli ne doit jamais l''envoyer dans cet ordre');

-- --- Nettoyage ------------------------------------------------------------------------
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.consents,public.safety_settings,public.safety_status,public.privacy_pauses,public.parent_alerts,public.parent_alert_reads,app.push_outbox}'
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id = :'fd';
delete from auth.users where id in (:'PA', :'AH1', :'AH2', :'AL');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'PA', :'AH1', :'AH2', :'AL', :'fd', :'hugo', :'lea', :'dh1', :'dh2', :'dl']::uuid[]) \gset
select t.ok(:'restes' = '',
            'L36 nettoyage : plus aucune ligne des tables écrites par le fichier ne référence sa famille, ses enfants, appareils et comptes'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
