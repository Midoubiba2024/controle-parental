-- =============================================================================
-- Tests LOT 37 — raison d'un échec de mise à jour de l'app enfant. AUCUNE migration :
-- ce fichier fixe ce que l'app attend de public.app_update_report (0063) :
--   M1 chaque raison de l'app est acceptée et gardée telle quelle (celles de la v345 et
--      les cinq nouvelles) ;
--   M2 un code bien formé, mais inconnu, n'est JAMAIS refusé : le parent perdrait l'état
--      ET l'alerte ;
--   M3 un texte libre (le message d'Android) est refusé et ne remplace rien ;
--   M4 la raison précise arrive jusqu'à l'alerte « mises à jour automatiques ».
-- L'appel est celui de l'app (AppUpdater.report) : huit arguments nommés, les mêmes que
-- dans la v345. Exécuté par run.sh après les autres fichiers (outils t.* déjà créés).
--
-- Identifiants (convention de run.sh) : 37000000-0000-0000-0000-00000000001N, famille
-- « DURAND 37 », enfant Léa, parent-37@exemple.fr (fictifs). Tout est supprimé à la fin.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PD '37000000-0000-0000-0000-000000000011'
\set DA '37000000-0000-0000-0000-000000000012'

select t.noact();
insert into auth.users (id, email, is_anonymous) values (:'PD', 'parent-37@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'DA', true);
select t.act(:'PD', false); set role authenticated;
select (public.create_family('DURAND 37'))->>'id' as fd \gset
insert into public.children (family_id, display_name, birth_date) values (:'fd', 'Léa', '2020-03-01') returning id as lea \gset
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code \gset
reset role;
select t.act(:'DA', true); set role authenticated;
select public.pairing_complete(:'code', '{"platform":"android","model":"SM-E2E01"}'::jsonb) ->> 'device_id' as dev \gset
reset role;

-- Un échec remonté comme le fait l'app ; rend la raison gardée par le serveur.
create or replace function t.maj_echec(p_dev uuid, p_raison text)
returns text language plpgsql as $$
begin
  perform public.app_update_report(
    p_device => p_dev, p_version_code => 345, p_version_name => '0.1.0 (build 345)', p_state => 'failed',
    p_detail => p_raison, p_available_version_code => 346, p_available_version_name => '0.1.0 (build 346)',
    p_installed_at => null);
  return (select s.detail from public.app_update_status s where s.device_id = p_dev and s.state = 'failed');
end $$;
grant execute on function t.maj_echec(uuid, text) to authenticated;

select t.act(:'DA', true); set role authenticated;

-- M1
select coalesce(string_agg(r, ', ') filter (where t.maj_echec(:'dev', r) is distinct from r), '') as perdues, count(*) as nb
  from unnest(array[
    'update_notifications_off', 'signature_mismatch', 'manifest_unreachable', 'manifest_invalid', 'network', 'storage',
    'checksum_mismatch', 'package_mismatch', 'version_mismatch', 'archive_unreadable', 'user_action_required',
    'install_timeout', 'install_session', 'download_too_large', 'install_aborted', 'install_blocked', 'install_invalid',
    'install_conflict', 'install_incompatible', 'install_failed',
    -- LOT 37
    'install_verifier_rejected', 'install_verifier_timeout', 'install_user_declined', 'install_session_abandoned',
    'install_developer_verification']) r \gset
select t.ok(:'perdues' = '' and :nb = 25,
            'M1 chacune des ' || :nb || ' raisons de l''app est acceptée et gardée telle quelle' || coalesce(' — perdues : ' || nullif(:'perdues', ''), ''));

-- M2
select t.ok(t.maj_echec(:'dev', 'install_raison_a_venir') = 'install_raison_a_venir'
            and t.maj_echec(:'dev', 'i' || repeat('9', 63)) = 'i' || repeat('9', 63),
            'M2 un code bien formé mais inconnu (app plus récente que le serveur) n''est jamais refusé');

-- M3
select t.maj_echec(:'dev', 'install_verifier_timeout') \gset
select t.errstate(format($q$select t.maj_echec(%L, 'INSTALL_FAILED_VERIFICATION_FAILURE: Install not allowed for file:///data/app/x')$q$, :'dev'),
                  '22023', 'M3 le message d''Android (texte libre) est refusé');
select t.ok((select detail = 'install_verifier_timeout' from public.app_update_status where device_id = :'dev'),
            'M3 après ce refus, la dernière raison reçue est intacte');
reset role;

-- M4
update public.app_update_status set available_since = now() - interval '25 hours' where device_id = :'dev';
select t.act(:'DA', true); set role authenticated;
select t.maj_echec(:'dev', 'install_verifier_rejected') \gset
reset role;
select t.ok((select count(*) = 1 and bool_and(detail->>'reason' = 'install_verifier_rejected' and detail->>'state' = 'failed')
               from public.parent_alerts where family_id = :'fd' and type = 'protection_off'),
            'M4 en retard depuis plus de 24 h : l''alerte du parent porte la raison précise');

-- Nettoyage (convention de run.sh).
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.app_update_status,public.parent_alerts,app.push_outbox,app.device_endings}'
select t.noact();
drop function t.maj_echec(uuid, text);
delete from public.families where id = :'fd';
delete from app.device_endings where device_id = :'dev';
delete from auth.users where id in (:'PD', :'DA');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'PD', :'DA', :'fd', :'lea', :'dev']::uuid[]) \gset
select t.ok(:'restes' = '',
            'L37 nettoyage : plus aucune ligne ne référence la famille, l''enfant, l''appareil et les comptes de ce fichier'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
