-- =============================================================================
-- Tests LOT 15 — compte parent (double authentification, codes de secours,
-- suppression), second parent (invitations, rôles), âge (tranches, 18 ans),
-- consentements, journal, conservation, droits de l'enfant, valeurs par défaut.
-- Exécuté par run.sh APRÈS 01/02/03. Données fictives (famille DURAND, Léa).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

-- Le déclencheur de test du LOT 12 (attestation automatique) est retiré : ici,
-- on vérifie le vrai parcours.
-- Coupés pour CETTE session seulement (ni supprimés ni désactivés) : les tests des
-- lots qui passent ensuite créent leurs enfants par INSERT direct et en ont
-- besoin (voir aussi t.child_ready dans 01_pairing_complete_test.sql).
select set_config('t.auto_helpers', 'off', false) \g /dev/null

-- JWT simulé avec niveau d'assurance (aal1 = mot de passe, aal2 = + code TOTP) et
-- méthode d'authentification (amr) datée de p_auth_age avant maintenant.
create or replace function t.act3(p_uid uuid, p_anon boolean, p_aal text, p_auth_age interval default interval '0')
returns void language sql as $$
  select set_config('request.jwt.claims',
    jsonb_build_object('sub', p_uid, 'role', 'authenticated', 'is_anonymous', p_anon, 'aal', p_aal,
      'amr', jsonb_build_array(jsonb_build_object('method', 'password',
               'timestamp', floor(extract(epoch from now() - p_auth_age))::bigint)))::text, false);
$$;
-- Erreur attendue, sinon valeur : exécute p_sql et renvoie le message d'erreur (ou 'OK').
create or replace function t.try(p_sql text)
returns text language plpgsql as $$
begin
  execute p_sql;
  return 'OK';
exception when others then
  return sqlerrm;
end $$;
grant execute on all functions in schema t to public;

\set Q1 'bbbbbbbb-0000-0000-0000-000000000001'
\set Q2 'bbbbbbbb-0000-0000-0000-000000000002'
\set Q3 'bbbbbbbb-0000-0000-0000-000000000003'
\set Q4 'bbbbbbbb-0000-0000-0000-000000000004'
\set Q5 'bbbbbbbb-0000-0000-0000-000000000005'
\set Q6 'bbbbbbbb-0000-0000-0000-000000000006'
\set Q7 'bbbbbbbb-0000-0000-0000-000000000007'
\set Q8 'bbbbbbbb-0000-0000-0000-000000000008'
\set Q9 'bbbbbbbb-0000-0000-0000-000000000009'
\set X1 'cccccccc-0000-0000-0000-000000000001'
\set X2 'cccccccc-0000-0000-0000-000000000002'
\set X3 'cccccccc-0000-0000-0000-000000000003'
\set X4 'cccccccc-0000-0000-0000-000000000004'
\set X5 'cccccccc-0000-0000-0000-000000000005'
\set X6 'cccccccc-0000-0000-0000-000000000006'

insert into auth.users (id, email, is_anonymous) values
  (:'Q1', 'parent@exemple.fr',  false),
  (:'Q2', 'parent2@exemple.fr', false),
  (:'Q3', 'tiers@exemple.fr',   false),
  (:'Q5', 'q5@exemple.fr',      false),
  (:'Q6', 'q6@exemple.fr',      false),
  (:'Q7', 'q7@exemple.fr',      false),
  (:'Q8', 'q8@exemple.fr',      false),
  (:'Q9', 'q9@exemple.fr',      false);
insert into auth.users (id, email, is_anonymous, email_confirmed_at) values
  (:'Q4', 'nonconfirme@exemple.fr', false, null);
insert into auth.users (id, is_anonymous)
select ('cccccccc-0000-0000-0000-00000000000' || i)::uuid, true from generate_series(1, 6) i;

-- Version EN VIGUEUR des textes (depuis le LOT 20, seule une attestation sur la version
-- courante permet d'appairer) : lue sur le serveur, jamais recopiée.
select jsonb_build_object('parental_authority', true, 'child_informed', true, 'version', app.legal_version())::text as "ATT" \gset

-- =============================================================================
-- A — Création d'un enfant, attestation, valeurs par défaut protectrices
-- =============================================================================
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select (public.create_family('DURAND'))->>'id' as f \gset
select t.err(format('select public.child_create(%L, %L, %L, %L)', :'f', 'Léa', (current_date - interval '6 years')::date, '{}'),
             'attestation_required', 'A1 child_create sans attestation refusé');
select t.err(format('select public.child_create(%L, %L, %L, %L)', :'f', 'Léa', (current_date - interval '6 years')::date,
                    '{"parental_authority": true}'),
             'attestation_required', 'A1 child_create avec attestation incomplète refusé');
select t.ok((select count(*) = 0 from public.children where family_id = :'f'), 'A1 rien n''est créé quand l''attestation manque');
select t.err(format('select public.child_create(%L, %L, null, %L)', :'f', 'Léa', :'ATT'),
             'invalid_birth_date', 'A1 child_create sans date de naissance refusé');
select t.err(format('select public.child_create(%L, %L, %L, %L)', :'f', 'Léa', (current_date + 2)::date, :'ATT'),
             'invalid_birth_date', 'A1 date de naissance future refusée');
select t.err(format('select public.child_create(%L, %L, %L, %L)', :'f', 'Adulte', (current_date - interval '19 years')::date, :'ATT'),
             'child_is_adult', 'A1 une personne majeure ne peut pas être ajoutée');
select t.err(format('select public.child_create(%L, %L, %L, %L, %L)', :'f', 'Léa', (current_date - interval '6 years')::date, :'ATT',
                    '{"location": "periodic"}'),
             'invalid_setup', 'A1 l''assistant ne peut pas activer le suivi régulier de la position');

select (public.child_create(:'f', 'Léa', (current_date - interval '6 years')::date, :'ATT'::jsonb))->>'id' as lea \gset
select t.ok((select age_profile = 'young_child' from public.children where id = :'lea'), 'A2 6 ans → jeune enfant (calcul serveur)');
select t.ok((select count(*) = 2 from public.consents where child_id = :'lea' and granted
             and purpose in ('parental_authority', 'child_informed') and version = app.legal_version() and granted_by = :'Q1'),
            'A2 attestation du parent enregistrée, datée, versionnée');
select t.ok(exists (select 1 from public.audit_log where action = 'child.created' and subject_child_id = :'lea' and actor_id = :'Q1'),
            'A2 création de l''enfant journalisée (qui, pour quel enfant)');
select t.ok(exists (select 1 from public.audit_log where action = 'consent.parent_attested' and subject_child_id = :'lea'),
            'A2 attestation journalisée');
select t.ok((select not enabled and mode = 'off' and not geofence_alerts_enabled from public.location_settings where child_id = :'lea'),
            'A3 défaut protecteur : position désactivée, alertes de zones désactivées');
select t.ok((select enabled from public.filter_policy where child_id = :'lea'),
            'A3 sans choix explicite : filtrage protecteur activé (comme l''assistant)');
select t.ok(not exists (select 1 from public.safety_settings where child_id = :'lea' and analysis_enabled),
            'A3 analyse de bien-être jamais activée à la création');

select (public.child_create(:'f', 'Hugo', (current_date - interval '12 years')::date, :'ATT'::jsonb,
          '{"screen_time_minutes": 90, "filtering": true, "location": "on_demand", "geofence_alerts": true}'::jsonb))->>'id' as hugo \gset
select t.ok((select age_profile = 'preteen' from public.children where id = :'hugo'), 'A4 12 ans → préado');
select t.ok((select enabled and mode = 'on_demand' and geofence_alerts_enabled from public.location_settings where child_id = :'hugo'),
            'A4 assistant : position à la demande et zones choisies → activées');
-- W1 : l'assistant ACTIVE le filtrage avec les réglages de base ; il n'applique PAS
-- le préréglage de l'âge (age_preset n'est qu'une indication : la page Filtrage
-- n'affiche un préréglage enfoncé que si les réglages réels lui correspondent).
select t.ok((select enabled and age_preset = 'preteen' and not whitelist_only and blocked_categories @> array['adult']::app.filter_category[]
             from public.filter_policy where child_id = :'hugo'),
            'A4 assistant : filtrage activé, réglages de base cohérents (pas de liste blanche stricte), age_preset = tranche à titre indicatif');
select t.ok((select daily_limit_minutes = 90 from public.access_policies where child_id = :'hugo'), 'A4 assistant : limite de temps d''écran enregistrée');

-- Écriture directe du registre : interdite.
select t.err(format('insert into public.consents (family_id, child_id, purpose, basis) values (%L, %L, %L, %L)', :'f', :'lea', 'supervision', 'child_assent'),
             'permission denied', 'A5 un parent ne peut pas écrire un accord à la place de l''enfant');
select t.err(format('update public.consents set granted = false where child_id = %L', :'lea'), 'permission denied', 'A5 registre non modifiable');
select t.err(format('delete from public.consents where child_id = %L', :'lea'), 'permission denied', 'A5 registre non effaçable');

-- Enfant créé « à l'ancienne » (INSERT direct) : pas d'appairage sans attestation.
insert into public.children (family_id, display_name) values (:'f', 'Ancien') returning id as old \gset
select t.ok((select not enabled and mode = 'off' from public.location_settings where child_id = :'old'),
            'A6 INSERT direct : ligne de position explicite et désactivée quand même');
select t.err(format('select public.pairing_start(%L, %L)', :'f', :'old'), 'birth_date_required',
             'A6 pas de code d''appairage sans date de naissance (F5 : l''arrêt à 18 ans en dépend)');
select t.err(format('select public.child_attest(%L, %L)', :'old', :'ATT'), 'birth_date_required',
             'A6 pas d''attestation sans date de naissance (l''arrêt à 18 ans en dépend)');
update public.children set birth_date = (current_date - interval '7 years')::date where id = :'old';
select t.err(format('select public.pairing_start(%L, %L)', :'f', :'old'), 'attestation_required', 'A6 pas de code d''appairage sans attestation');
select t.err(format('update public.children set birth_date = null where id = %L', :'old'), 'birth_date_required',
             'A6 une date de naissance renseignée ne peut plus être effacée');
select t.ok((public.child_attest(:'old', :'ATT'::jsonb))->>'attested' = 'true', 'A6 child_attest enregistre l''attestation');
select t.ok((public.child_attest(:'old', :'ATT'::jsonb))->>'already' = 'true', 'A6 child_attest est sans effet la seconde fois');
select t.ok((public.pairing_start(:'f', :'old'))->>'code' is not null, 'A6 après attestation, le code d''appairage est délivré');
-- Cohérence enabled / mode (la page Sécurité n'écrit que `mode`).
update public.location_settings set mode = 'on_demand' where child_id = :'old';
select t.ok((select enabled from public.location_settings where child_id = :'old'), 'A7 choisir un mode actif active le partage');
update public.location_settings set mode = 'off' where child_id = :'old';
select t.ok((select not enabled from public.location_settings where child_id = :'old'), 'A7 mode « off » coupe le partage');
reset role;

-- Familles existantes : un enfant SANS ligne garde ce que son appareil appliquait.
alter table public.location_settings disable trigger user;
delete from public.location_settings where child_id = :'old';
alter table public.location_settings enable trigger user;
delete from app.lot15_markers where name = 'location_backfill';   -- simule le premier passage
\ir ../migrations/0052_l15_defauts_protecteurs.sql
select t.ok((select enabled and mode = 'on_demand' and geofence_alerts_enabled from public.location_settings where child_id = :'old'),
            'A8 migration : enfant existant sans réglage → comportement antérieur conservé (rien n''est cassé)');
select t.ok((select count(*) = 1 from public.child_notices where child_id = :'old' and kind = 'location_review' and dismissed_at is null),
            'A8 migration : une note demande au parent de vérifier ce réglage qu''il n''avait pas choisi');
select t.ok(not exists (select 1 from public.child_notices where child_id = :'lea' and kind = 'location_review'),
            'A8 migration : aucune note pour un enfant dont le réglage existait');
-- Rejeu : le rattrapage ne se refait pas (une ligne supprimée depuis n'est pas recréée active).
alter table public.location_settings disable trigger user;
delete from public.location_settings where child_id = :'old';
alter table public.location_settings enable trigger user;
\ir ../migrations/0052_l15_defauts_protecteurs.sql
select t.ok(not exists (select 1 from public.location_settings where child_id = :'old'),
            'A8 rejeu de la migration : le rattrapage ne se refait pas');
insert into public.location_settings (family_id, child_id, enabled, mode, geofence_alerts_enabled) values (:'f', :'old', true, 'on_demand', true);
select t.ok((select not enabled and mode = 'off' from public.location_settings where child_id = :'lea'),
            'A8 migration rejouée : un réglage existant n''est pas modifié');

-- =============================================================================
-- B — Double authentification exigée côté serveur
-- =============================================================================
-- Appareil appairé (session anonyme) pour Hugo.
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select (public.pairing_start(:'f', :'hugo'))->>'code' as code_h \gset
reset role;
select t.act(:'X1', true); set role authenticated;
select (public.pairing_complete(:'code_h', '{"platform":"android","model":"Téléphone de Hugo"}'))->>'device_id' as dev_h \gset
reset role;
select t.ok(:'dev_h' is not null, 'B0 appairage par session anonyme toujours possible');

select t.ok((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
                and not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'mfa_required'
                                and not p.polpermissive)) = 0,
            'B1 règle restrictive mfa_required présente sur TOUTES les tables publiques sous RLS');
select t.ok((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity) = 0,
            'B1 aucune table publique sans RLS');

-- Facteur non vérifié : sans effet.
insert into auth.mfa_factors (user_id, status) values (:'Q1', 'unverified');
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select t.ok(app.is_parent_of(:'f') and (select count(*) from public.children where family_id = :'f') = 3,
            'B2 facteur non vérifié : le compte reste utilisable au niveau aal1');
reset role;

-- Facteur vérifié : aal1 ne suffit plus, NULLE PART.
update auth.mfa_factors set status = 'verified' where user_id = :'Q1';
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select t.ok(not app.is_parent_of(:'f') and not app.is_owner_of(:'f') and not app.is_member_of(:'f'),
            'B3 facteur vérifié + jeton aal1 : plus aucun droit dans la famille');
select t.ok((select coalesce(sum(n), 0) = 0 from t.visible_rows()), 'B3 aucune ligne visible dans AUCUNE table publique');
select t.err(format('select public.pairing_start(%L, %L)', :'f', :'hugo'), 'mfa_required', 'B3 pas de code d''appairage au niveau aal1');
select t.err(format('select public.child_create(%L, %L, %L, %L)', :'f', 'Intrus', (current_date - interval '7 years')::date, :'ATT'),
             'mfa_required', 'B3 child_create refusé au niveau aal1');
select t.err(format('select public.export_child_data(%L)', :'hugo'), 'introuvable|refusé', 'B3 export refusé au niveau aal1');
select t.err(format('select public.family_members(%L)', :'f'), '^forbidden$', 'B3 liste des adultes refusée au niveau aal1');
select t.err(format('select public.family_invite_create(%L, %L)', :'f', 'parent2@exemple.fr'), 'mfa_required', 'B3 invitation refusée au niveau aal1');
select t.err(format('select public.audit_view(%L, %L)', :'hugo', 'location_map'), 'mfa_required', 'B3 audit_view refusé au niveau aal1');
select t.err($$select public.delete_my_account()$$, 'mfa_required', 'B3 suppression du compte refusée au niveau aal1');
update public.children set display_name = 'Piraté' where id = :'hugo';
reset role;
select t.ok((select display_name = 'Hugo' from public.children where id = :'hugo'), 'B3 écriture sans effet au niveau aal1');

select t.act3(:'Q1', false, 'aal2'); set role authenticated;
select t.ok(app.is_parent_of(:'f') and (select count(*) from public.children where family_id = :'f') = 3,
            'B4 jeton aal2 : accès rétabli');
select t.ok((public.pairing_start(:'f', :'lea'))->>'code' is not null, 'B4 code d''appairage délivré au niveau aal2');
reset role;

-- L'appareil n'est pas concerné (pas de double authentification pour un appareil).
select t.act(:'X1', true); set role authenticated;
select t.ok(app.current_child_id() = :'hugo'::uuid and (select count(*) from public.children) = 1
            and (select bool_and(id = :'hugo'::uuid) from public.children)
            and (select count(*) from public.location_settings) = 1,
            'B5 l''appareil de l''enfant garde son accès (son profil et ses réglages, pas ceux de ses frères et sœurs)');
reset role;

-- Codes de secours.
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select t.err($$select public.mfa_recovery_generate()$$, 'mfa_required', 'B6 codes de secours : génération refusée au niveau aal1');
reset role;
select t.act3(:'Q2', false, 'aal2'); set role authenticated;
select t.err($$select public.mfa_recovery_generate()$$, 'mfa_not_enabled', 'B6 codes de secours : refusés sans double authentification active');
reset role;
select t.act3(:'Q1', false, 'aal2'); set role authenticated;
select public.mfa_recovery_generate() as rec \gset
select t.ok(jsonb_array_length(:'rec'::jsonb -> 'codes') = 8
            and (select bool_and(c ~ '^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$') from jsonb_array_elements_text(:'rec'::jsonb -> 'codes') c),
            'B6 8 codes de secours au format 7KQ2M-X9D4F');
select t.ok((public.mfa_recovery_status())->>'codes_remaining' = '8' and (public.mfa_recovery_status())->>'mfa_enabled' = 'true',
            'B6 état : double authentification active, 8 codes restants');
select t.err($$select count(*) from app.mfa_recovery_codes$$, 'permission denied', 'B6 table des codes illisible par un client');
reset role;
select t.ok((select count(*) = 8 and bool_and(code_hash like '$2a$%' and code_hash not like '%' || replace(:'rec'::jsonb -> 'codes' ->> 0, '-', '') || '%')
             from app.mfa_recovery_codes where user_id = :'Q1'), 'B6 codes stockés hachés (bcrypt), jamais en clair');
select :'rec'::jsonb -> 'codes' ->> 3 as rcode \gset

select t.act(:'X1', true); set role authenticated;
select t.ok((public.mfa_recovery_consume(:'rcode'))->>'error' = 'adult_account_required', 'B7 un appareil ne peut pas utiliser un code de secours');
reset role;
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select t.ok((public.mfa_recovery_consume('pas un code'))->>'error' = 'invalid_code_format', 'B7 format invalide');
select t.ok((public.mfa_recovery_consume('0000000000'))->>'error' = 'code_not_found', 'B7 code faux');
select public.mfa_recovery_consume('0000000001') \g /dev/null
select public.mfa_recovery_consume('0000000002') \g /dev/null
select public.mfa_recovery_consume('0000000003') \g /dev/null
select public.mfa_recovery_consume(:'rcode') as locked \gset
select t.ok(:'locked'::jsonb ->> 'error' = 'too_many_attempts' and (:'locked'::jsonb ->> 'retry_after_seconds')::int between 1 and 900,
            'B7 force brute : 5 échecs → blocage, même avec le bon code ensuite');
reset role;
select t.ok(app.has_verified_mfa(:'Q1'), 'B7 la double authentification est toujours active après le blocage');
delete from app.mfa_recovery_attempts where user_id = :'Q1';
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select t.ok((public.mfa_recovery_consume(lower(:'rcode')))->>'recovered' = 'true', 'B8 code de secours valide (saisie tolérante) accepté au niveau aal1');
select t.ok(app.is_parent_of(:'f'), 'B8 accès rétabli : la double authentification est retirée du compte');
select t.ok((public.mfa_recovery_consume(:'rcode'))->>'error' = 'mfa_not_enabled', 'B8 rejeu du code : plus rien à récupérer');
reset role;
select t.ok(not exists (select 1 from auth.mfa_factors where user_id = :'Q1')
            and not exists (select 1 from app.mfa_recovery_codes where user_id = :'Q1'),
            'B8 facteurs et codes restants détruits');
select t.ok(exists (select 1 from public.audit_log where family_id = :'f' and action = 'account.mfa_recovery_used' and actor_id = :'Q1'),
            'B8 utilisation du code de secours journalisée');

-- Interrupteur « obligatoire » : tout adulte sans facteur vérifié perd l'accès.
select t.ok(app.mfa_mode() = 'opt_in', 'B9 mode par défaut : proposée (opt_in)');
update app.security_settings set mfa_mode = 'required';
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select t.ok(not app.is_parent_of(:'f') and (select coalesce(sum(n), 0) = 0 from t.visible_rows()),
            'B9 mode obligatoire : un adulte SANS facteur ne voit plus rien');
select t.err(format('select public.pairing_start(%L, %L)', :'f', :'lea'), 'mfa_required', 'B9 mode obligatoire : pas de code d''appairage sans facteur');
select t.ok((public.mfa_recovery_status())->>'mfa_mode' = 'required' and (public.mfa_recovery_status())->>'mfa_enabled' = 'false',
            'B9 la console peut lire le mode (pour imposer l''inscription)');
reset role;
select t.act(:'X1', true); set role authenticated;
select t.ok(app.current_child_id() = :'hugo'::uuid and (select count(*) from public.location_settings) = 1,
            'B9 mode obligatoire : l''appareil de l''enfant n''est pas concerné');
reset role;
-- Compte enfant HISTORIQUE (non anonyme, appartenance 'child', posée hors client).
\set LGX 'eeeeeeee-0000-0000-0000-000000000001'
insert into auth.users (id, email, is_anonymous) values (:'LGX', 'historique@exemple.fr', false);
alter table public.children disable trigger trg_children_guard_user_id;
insert into public.children (family_id, display_name, birth_date, user_id)
values (:'f', 'Historique', (current_date - interval '8 years')::date, :'LGX') returning id as lgx_child \gset
alter table public.children enable trigger trg_children_guard_user_id;
insert into public.memberships (family_id, user_id, role) values (:'f', :'LGX', 'child');
select t.act3(:'LGX', false, 'aal1'); set role authenticated;
select t.ok(app.mfa_ok() and app.current_child_id() = :'lgx_child'::uuid and (select count(*) > 0 from public.children),
            'B9 mode obligatoire : un compte enfant historique (appartenance child) n''est pas concerné');
reset role;
delete from public.memberships where user_id = :'LGX';
delete from public.children where id = :'lgx_child';
insert into auth.mfa_factors (user_id, status) values (:'Q1', 'verified');
select t.act3(:'Q1', false, 'aal2'); set role authenticated;
select t.ok(app.is_parent_of(:'f'), 'B9 mode obligatoire : avec un facteur et le code, accès rétabli');
reset role;
delete from auth.mfa_factors where user_id = :'Q1';
update app.security_settings set mfa_mode = 'opt_in';

-- =============================================================================
-- C — Second parent : invitation, rôles, retrait
-- =============================================================================
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select t.err(format('select public.family_invite_create(%L, %L)', :'f', 'pas-un-email'), 'invalid_email', 'C1 e-mail invalide refusé');
select t.err(format('select public.family_invite_create(%L, %L, %L)', :'f', 'parent2@exemple.fr', 'owner'), 'invalid_role', 'C1 on n''invite pas directement un propriétaire');
select t.err(format('select public.family_invite_create(%L, %L)', :'f', 'PARENT@exemple.fr'), 'already_member', 'C1 on n''invite pas un adulte déjà membre');
select public.family_invite_create(:'f', ' Parent2@Exemple.fr ') as inv \gset
select :'inv'::jsonb ->> 'code' as icode \gset
select t.ok(:'icode' ~ '^[0-9A-HJKMNP-TV-Z]{10}$' and :'inv'::jsonb ->> 'email' = 'parent2@exemple.fr' and :'inv'::jsonb ->> 'role' = 'parent',
            'C1 invitation créée : code de 10 caractères Crockford, e-mail normalisé');
select t.ok((select count(*) = 1 from public.family_invitations where family_id = :'f'), 'C1 le propriétaire voit l''invitation');
select t.err($$select code_hash from public.family_invitations$$, 'permission denied', 'C1 l''empreinte du code n''est pas lisible');
select t.err(format('insert into public.family_invitations (family_id, email, code_hash, expires_at) values (%L, %L, %L, now() + interval ''1 day'')', :'f', 'x@exemple.fr', 'x'),
             'permission denied', 'C1 pas d''invitation par écriture directe');
reset role;
select t.ok(not exists (select 1 from public.family_invitations where code_hash = :'icode'), 'C1 le code n''est jamais stocké en clair');
select t.ok(not exists (select 1 from public.audit_log where action = 'member.invited' and detail::text like '%@%'),
            'C1 invitation journalisée sans l''adresse e-mail');

-- Compte anonyme / appareil : JAMAIS.
select t.act(:'X2', true); set role authenticated;
select t.ok((public.family_invite_accept(:'icode'))->>'error' = 'adult_account_required', 'C2 une session anonyme ne peut pas accepter une invitation');
reset role;
select t.act(:'X1', true); set role authenticated;
select t.ok((public.family_invite_accept(:'icode'))->>'error' = 'adult_account_required', 'C2 un appareil appairé ne peut pas accepter une invitation');
reset role;
-- … même si son jeton ne porte pas le claim is_anonymous.
select set_config('request.jwt.claims', jsonb_build_object('sub', :'X2', 'role', 'authenticated')::text, false);
set role authenticated;
select t.ok((public.family_invite_accept(:'icode'))->>'error' = 'adult_account_required', 'C2 compte anonyme sans claim : refusé (auth.users fait foi)');
reset role;
select t.ok(not exists (select 1 from app.invitation_attempts where user_id in (:'X1', :'X2')), 'C2 ces refus ne sont pas des essais de code');
select t.ok(not exists (select 1 from public.memberships where user_id in (:'X1', :'X2') and role <> 'child'), 'C2 aucun appareil n''est devenu adulte');

-- Mauvais destinataire, e-mail non confirmé, code faux, force brute.
select t.act3(:'Q4', false, 'aal1'); set role authenticated;
select t.ok((public.family_invite_accept(:'icode'))->>'error' = 'email_not_confirmed', 'C3 e-mail non confirmé : refusé');
reset role;
select t.act3(:'Q3', false, 'aal1'); set role authenticated;
select t.ok((public.family_invite_accept(:'icode'))->>'error' = 'code_not_found', 'C3 bon code, autre adresse e-mail : « introuvable » (pas d''oracle)');
select t.ok((public.family_invite_accept('7KQ2M'))->>'error' = 'invalid_code_format', 'C3 format invalide');
select t.ok((public.family_invite_accept('0000000000'))->>'error' = 'code_not_found', 'C3 code faux');
select public.family_invite_accept('0000000001') \g /dev/null
select public.family_invite_accept('0000000002') \g /dev/null
select public.family_invite_accept('0000000003') as brute \gset
select t.ok(:'brute'::jsonb ->> 'error' = 'too_many_attempts' and (:'brute'::jsonb ->> 'retry_after_seconds')::int between 1 and 900,
            'C3 force brute : 5 échecs en 15 min → too_many_attempts + retry_after_seconds');
reset role;
select t.ok(not exists (select 1 from public.memberships where user_id = :'Q3'), 'C3 le tiers n''est pas entré dans la famille');

-- Bon destinataire.
select t.act3(:'Q2', false, 'aal1'); set role authenticated;
select public.family_invite_accept(lower(left(:'icode', 5)) || ' - ' || right(:'icode', 5)) as acc \gset
select t.ok(:'acc'::jsonb ->> 'family_id' = :'f' and :'acc'::jsonb ->> 'role' = 'parent' and :'acc'::jsonb ->> 'family_name' = 'DURAND',
            'C4 invitation acceptée par le bon destinataire (saisie tolérante)');
select t.ok(app.is_parent_of(:'f') and not app.is_owner_of(:'f') and (select count(*) from public.children) = 3,
            'C4 le second parent voit les enfants, sans être propriétaire');
select t.ok((public.family_invite_accept(:'icode'))->>'error' = 'code_already_used', 'C4 rejeu : code déjà utilisé');
select t.ok((select count(*) = 0 from public.family_invitations), 'C4 un parent non propriétaire ne voit pas les invitations');
select t.err(format('select public.family_invite_create(%L, %L)', :'f', 'tiers@exemple.fr'), 'owner_required', 'C4 seul le propriétaire invite');
select t.err(format('select public.family_member_set_role(%L, %L, %L)', :'f', :'Q2', 'owner'), 'owner_required', 'C4 un parent ne se nomme pas propriétaire');
select t.err(format('select public.family_member_remove(%L, %L)', :'f', :'Q1'), 'owner_required', 'C4 un parent ne retire pas le propriétaire');
select t.err(format('update public.memberships set role = %L where user_id = %L', 'owner', :'Q2'), 'permission denied', 'C4 pas d''élévation par écriture directe');
select t.ok((public.family_member_set_name(:'f', '  Papa  '))->>'display_name' = 'Papa', 'C4 chaque adulte choisit son nom affiché');
select t.ok(jsonb_array_length(public.family_members(:'f')) = 2
            and (select bool_or(m ->> 'display_name' = 'Papa' and m ->> 'email' = 'parent2@exemple.fr' and (m ->> 'is_self')::boolean)
                 from jsonb_array_elements(public.family_members(:'f')) m),
            'C4 liste des adultes : rôles, noms, e-mails');
reset role;
select t.ok(exists (select 1 from public.audit_log where family_id = :'f' and action = 'member.joined' and actor_id = :'Q2'),
            'C4 arrivée du second parent journalisée');
select t.act(:'X1', true); set role authenticated;
select t.err(format('select public.family_members(%L)', :'f'), '^forbidden$', 'C4 un appareil ne lit pas la liste des adultes (e-mails)');
reset role;

-- Invitation expirée, annulée, remplacée.
delete from app.invitation_attempts;
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select (public.family_invite_create(:'f', 'tiers@exemple.fr', 'guardian'))->>'code' as icode_old \gset
select public.family_invite_create(:'f', 'tiers@exemple.fr', 'guardian') as inv2 \gset
select :'inv2'::jsonb ->> 'code' as icode2 \gset
select :'inv2'::jsonb ->> 'invitation_id' as inv2_id \gset
reset role;
select t.act3(:'Q3', false, 'aal1'); set role authenticated;
select t.ok((public.family_invite_accept(:'icode_old'))->>'error' = 'code_expired', 'C5 une nouvelle invitation annule la précédente pour la même adresse');
reset role;
update public.family_invitations set expires_at = now() - interval '1 minute' where id = :'inv2_id';
select t.act3(:'Q3', false, 'aal1'); set role authenticated;
select t.ok((public.family_invite_accept(:'icode2'))->>'error' = 'code_expired', 'C5 invitation expirée (24 h) refusée');
reset role;
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select public.family_invite_create(:'f', 'tiers@exemple.fr', 'guardian') as inv3 \gset
select :'inv3'::jsonb ->> 'code' as icode3 \gset
select t.ok((public.family_invite_revoke((:'inv3'::jsonb ->> 'invitation_id')::uuid))->>'revoked' = 'true', 'C5 le propriétaire annule une invitation');
reset role;
select t.act3(:'Q3', false, 'aal1'); set role authenticated;
select t.ok((public.family_invite_accept(:'icode3'))->>'error' = 'code_expired', 'C5 invitation annulée refusée');
reset role;
delete from app.invitation_attempts;
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select (public.family_invite_create(:'f', 'tiers@exemple.fr', 'guardian'))->>'code' as icode4 \gset
reset role;
select t.act3(:'Q3', false, 'aal1'); set role authenticated;
select t.ok((public.family_invite_accept(:'icode4'))->>'role' = 'guardian', 'C5 troisième adulte (tuteur) accueilli');
reset role;

-- Rôles et dernier propriétaire.
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select t.err(format('select public.family_member_set_role(%L, %L, %L)', :'f', :'Q1', 'parent'), 'last_owner', 'C6 le dernier propriétaire ne peut pas se rétrograder');
select t.err(format('select public.family_member_remove(%L, %L)', :'f', :'Q1'), 'last_owner', 'C6 le dernier propriétaire ne peut pas quitter la famille');
select t.err(format('select public.family_member_set_role(%L, %L, %L)', :'f', :'X1', 'parent'), 'not_found', 'C6 un appareil ne reçoit jamais un rôle d''adulte');
select t.err(format('select public.family_member_set_role(%L, %L, %L)', :'f', :'Q2', 'child'), 'invalid_role', 'C6 rôle « child » refusé');
select t.ok((public.family_member_set_role(:'f', :'Q2', 'owner'))->>'changed' = 'true', 'C6 le propriétaire nomme un second propriétaire');
select t.ok((public.family_member_set_role(:'f', :'Q1', 'parent'))->>'changed' = 'true', 'C6 il peut alors se rétrograder');
select t.err(format('select public.family_member_set_role(%L, %L, %L)', :'f', :'Q1', 'owner'), 'owner_required', 'C6 … et ne peut plus se renommer propriétaire');
reset role;
select t.act3(:'Q2', false, 'aal1'); set role authenticated;
select t.ok((public.family_member_set_role(:'f', :'Q1', 'owner'))->>'changed' = 'true', 'C6 le nouveau propriétaire lui rend le rôle');
select t.ok((public.family_member_set_role(:'f', :'Q2', 'parent'))->>'changed' = 'true', 'C6 retour à un seul propriétaire');
reset role;
select t.err(format('update public.memberships set role = %L where user_id = %L and family_id = %L', 'parent', :'Q1', :'f'),
             'last_owner', 'C6 filet : même le propriétaire de la base ne rétrograde pas le dernier propriétaire');
select t.ok((select count(*) = 4 from public.audit_log where family_id = :'f' and action = 'member.role_changed'), 'C6 chaque changement de rôle est journalisé');

-- Départ volontaire et retrait.
select t.act3(:'Q3', false, 'aal1'); set role authenticated;
select t.ok((public.family_member_remove(:'f', :'Q3'))->>'removed' = 'true', 'C7 un adulte peut quitter la famille');
select t.ok(not app.is_member_of(:'f') and (select count(*) from public.children) = 0, 'C7 son accès est coupé aussitôt');
reset role;
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select t.ok((public.family_member_remove(:'f', :'Q2'))->>'removed' = 'true', 'C7 le propriétaire retire le second parent');
reset role;
select t.act3(:'Q2', false, 'aal1'); set role authenticated;
select t.ok(not app.is_parent_of(:'f') and (select coalesce(sum(n), 0) = 0 from t.visible_rows()), 'C7 le parent retiré ne voit plus rien');
reset role;
select t.ok(exists (select 1 from public.audit_log where family_id = :'f' and action = 'member.left' and target_id = :'Q3')
            and exists (select 1 from public.audit_log where family_id = :'f' and action = 'member.removed' and target_id = :'Q2' and actor_id = :'Q1'),
            'C7 départ et retrait journalisés');

-- Suppression du compte parent.
select t.act3(:'Q5', false, 'aal1'); set role authenticated;
select (public.create_family('Famille à transférer'))->>'id' as f5 \gset
select (public.child_create(:'f5', 'Zoé', (current_date - interval '8 years')::date, :'ATT'::jsonb))->>'id' as zoe \gset
select (public.family_invite_create(:'f5', 'q6@exemple.fr'))->>'code' as c56 \gset
reset role;
select t.act3(:'Q6', false, 'aal1'); set role authenticated;
select public.family_invite_accept(:'c56') \g /dev/null
reset role;
select t.act3(:'Q5', false, 'aal1'); set role authenticated;
select public.account_deletion_preview() as prev \gset
select t.ok((:'prev'::jsonb -> 'families' -> 0 ->> 'sole_owner')::boolean and not (:'prev'::jsonb -> 'families' -> 0 ->> 'sole_adult')::boolean
            and (:'prev'::jsonb -> 'families' -> 0 ->> 'children')::int = 1
            and :'prev'::jsonb -> 'families' -> 0 -> 'other_adults' -> 0 ->> 'email' = 'q6@exemple.fr',
            'C8 aperçu : dernier propriétaire, un autre adulte, un enfant');
select t.err($$select public.delete_my_account()$$, 'family_decision_required', 'C8 dernier propriétaire : décision exigée');
reset role;
select t.act3(:'Q5', false, 'aal1', interval '11 minutes'); set role authenticated;
select t.err(format('select public.delete_my_account(%L)', jsonb_build_array(jsonb_build_object('family_id', :'f5', 'action', 'transfer', 'new_owner', :'Q6'))::text),
             'reauthentication_needed', 'C8 authentification de plus de 10 minutes : suppression refusée');
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub', :'Q5', 'role', 'authenticated', 'aal', 'aal1')::text, false);
set role authenticated;
select t.err(format('select public.delete_my_account(%L)', jsonb_build_array(jsonb_build_object('family_id', :'f5', 'action', 'transfer', 'new_owner', :'Q6'))::text),
             'reauthentication_needed', 'C8 jeton sans méthode d''authentification datée : suppression refusée');
reset role;
select t.act3(:'Q5', false, 'aal1'); set role authenticated;
select t.err(format('select public.delete_my_account(%L)', jsonb_build_array(jsonb_build_object('family_id', :'f5', 'action', 'transfer', 'new_owner', :'Q7'))::text),
             'family_decision_required', 'C8 transfert à un non-membre refusé');
reset role;
select t.ok(exists (select 1 from auth.users where id = :'Q5') and exists (select 1 from public.families where id = :'f5'),
            'C8 rien n''est supprimé tant que la décision manque');
select t.act3(:'Q5', false, 'aal1'); set role authenticated;
select t.ok((public.delete_my_account(jsonb_build_array(jsonb_build_object('family_id', :'f5', 'action', 'transfer', 'new_owner', :'Q6'))))->>'deleted' = 'true',
            'C8 suppression du compte avec transfert de la famille');
reset role;
select t.ok(not exists (select 1 from auth.users where id = :'Q5')
            and (select role = 'owner' from public.memberships where family_id = :'f5' and user_id = :'Q6')
            and exists (select 1 from public.children where id = :'zoe'),
            'C8 compte supprimé, famille conservée, nouvel adulte propriétaire');
select t.ok(exists (select 1 from public.audit_log where family_id = :'f5' and action = 'member.left' and detail ->> 'via' = 'account_deletion'),
            'C8 départ journalisé dans la famille qui subsiste');

select t.act3(:'Q7', false, 'aal1'); set role authenticated;
select (public.create_family('Famille seule'))->>'id' as f7 \gset
select (public.child_create(:'f7', 'Tom', (current_date - interval '9 years')::date, :'ATT'::jsonb))->>'id' as tom \gset
select t.ok((public.account_deletion_preview() -> 'families' -> 0 ->> 'sole_adult')::boolean, 'C9 aperçu : seul adulte de la famille');
select t.err(format('select public.delete_my_account(%L)', jsonb_build_array(jsonb_build_object('family_id', :'f7', 'action', 'transfer', 'new_owner', :'Q7'))::text),
             'family_decision_required', 'C9 seul adulte : transfert impossible');
select t.ok((public.delete_my_account(jsonb_build_array(jsonb_build_object('family_id', :'f7', 'action', 'delete'))))->>'families_deleted' = '1',
            'C9 seul adulte : suppression du compte ET de la famille');
reset role;
select t.ok(not exists (select 1 from auth.users where id = :'Q7') and not exists (select 1 from public.families where id = :'f7')
            and not exists (select 1 from public.children where id = :'tom'),
            'C9 compte, famille et données de l''enfant effacés');

-- Suppression d'un parent AUTEUR de règles (filter_rules.created_by, geofences.created_by :
-- ON DELETE SET NULL → déclencheurs de journal) dans une famille qui subsiste.
\set R1 'dddddddd-0000-0000-0000-000000000001'
\set R2 'dddddddd-0000-0000-0000-000000000002'
insert into auth.users (id, email, is_anonymous) values (:'R1', 'r1@exemple.fr', false), (:'R2', 'r2@exemple.fr', false);
select t.act3(:'R1', false, 'aal1'); set role authenticated;
select (public.create_family('Famille auteur'))->>'id' as fr \gset
select (public.child_create(:'fr', 'Nina', (current_date - interval '9 years')::date, :'ATT'::jsonb))->>'id' as nina \gset
select (public.family_invite_create(:'fr', 'r2@exemple.fr'))->>'code' as cr2 \gset
reset role;
select t.act3(:'R2', false, 'aal1'); set role authenticated;
select public.family_invite_accept(:'cr2') \g /dev/null
reset role;
select t.act3(:'R1', false, 'aal1'); set role authenticated;
insert into public.filter_rules (family_id, child_id, domain, action, created_by) values (:'fr', :'nina', 'exemple.com', 'block', :'R1');
insert into public.geofences (family_id, child_id, name, type, center_lat, center_lng, created_by) values (:'fr', :'nina', 'École', 'school', 48.85, 2.35, :'R1');
select count(*) as audit_before from public.audit_log where family_id = :'fr' \gset
select t.ok((public.delete_my_account(jsonb_build_array(jsonb_build_object('family_id', :'fr', 'action', 'transfer', 'new_owner', :'R2'))))->>'deleted' = 'true',
            'C11 un parent auteur de règles et de zones peut supprimer son compte');
reset role;
select t.ok(not exists (select 1 from auth.users where id = :'R1')
            and (select created_by is null from public.filter_rules where family_id = :'fr')
            and (select created_by is null from public.geofences where family_id = :'fr'),
            'C11 compte supprimé ; règles et zones conservées, auteur effacé');
select t.ok(not exists (select 1 from public.audit_log where family_id = :'fr'
                        and action in ('filter_rules.update', 'geofences.update') and created_at >= now() - interval '1 minute'
                        and detail -> 'fields' ?| array['created_by']),
            'C11 l''effacement de l''auteur n''est pas journalisé comme une modification de règle');

select t.act(:'X1', true); set role authenticated;
select t.err($$select public.delete_my_account()$$, 'adult_account_required', 'C9 un appareil ne peut pas appeler delete_my_account');
reset role;

-- Filet de sécurité : compte supprimé HORS RPC (tableau de bord Supabase).
select t.act3(:'Q8', false, 'aal1'); set role authenticated;
select (public.create_family('Famille filet'))->>'id' as f8 \gset
select (public.family_invite_create(:'f8', 'q9@exemple.fr'))->>'code' as c89 \gset
reset role;
select t.act3(:'Q9', false, 'aal1'); set role authenticated;
select public.family_invite_accept(:'c89') \g /dev/null
reset role;
select set_config('request.jwt.claims', '', false);
delete from auth.users where id = :'Q8';
select t.ok((select role = 'owner' from public.memberships where family_id = :'f8' and user_id = :'Q9'),
            'C10 filet : propriétaire supprimé hors RPC → l''adulte restant devient propriétaire');
select t.ok(exists (select 1 from public.audit_log where family_id = :'f8' and action = 'member.owner_transferred' and actor_id is null),
            'C10 filet : transfert automatique journalisé (action du système)');
delete from auth.users where id = :'Q9';
select t.ok(not exists (select 1 from public.families where id = :'f8'), 'C10 filet : plus aucun adulte → la famille est supprimée');

-- =============================================================================
-- D — Âge : tranches, propositions, 18 ans
-- =============================================================================
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
update public.children set age_profile = 'teen' where id = :'lea';
select t.ok((select age_profile = 'young_child' from public.children where id = :'lea'), 'D1 la tranche envoyée par un client est ignorée');
update public.children set display_name = 'Léa-Marie', birth_date = (current_date - interval '11 years')::date where id = :'lea';
select t.ok((select age_profile = 'preteen' and display_name = 'Léa-Marie' from public.children where id = :'lea'),
            'D1 rectification du prénom et de la date de naissance → tranche recalculée');
select t.ok(exists (select 1 from public.audit_log where action = 'child.profile_updated' and subject_child_id = :'lea'
                    and detail -> 'fields' = '["display_name", "birth_date"]'::jsonb and actor_id = :'Q1'),
            'D1 rectification journalisée (champs modifiés, sans les valeurs)');
select t.ok(exists (select 1 from public.audit_log where action = 'child.age_profile_changed' and subject_child_id = :'lea'
                    and detail ->> 'from' = 'young_child' and detail ->> 'to' = 'preteen' and detail ->> 'cause' = 'birth_date'),
            'D1 changement de tranche journalisé');
select t.ok((select count(*) = 1 from public.child_notices where child_id = :'lea' and kind = 'profile_changed' and dedupe_key = 'preteen' and dismissed_at is null),
            'D1 note au parent : proposition d''allègement');
select t.ok(not exists (select 1 from public.safety_settings where child_id = :'lea' and analysis_enabled),
            'D1 passage en préado : l''analyse de bien-être n''est PAS activée automatiquement');
select t.err(format('update public.children set birth_date = %L where id = %L', (current_date - interval '18 years')::date, :'lea'),
             'child_is_adult', 'D1 date de naissance d''un majeur refusée');
select t.err(format('update public.children set supervision_ended_at = now() where id = %L', :'lea'), 'serveur', 'D1 un client ne pose pas la fin de supervision');
select t.err(format('insert into public.child_notices (family_id, child_id, kind) values (%L, %L, %L)', :'f', :'lea', 'age_15'),
             'permission denied', 'D1 notes : écriture réservée au serveur');
select id as notice_lea from public.child_notices where child_id = :'lea' and kind = 'profile_changed' \gset
select t.ok((public.child_notice_dismiss(:'notice_lea'))->>'dismissed' = 'true', 'D1 le parent marque la note comme lue');

-- Bien-être : jamais pour un jeune enfant (vérifié par le serveur).
select t.err(format('insert into public.safety_settings (family_id, child_id, analysis_enabled) values (%L, %L, true)', :'f', :'old'),
             'wellbeing_not_allowed_for_profile', 'D2 analyse de bien-être refusée pour un « jeune enfant »');
insert into public.safety_settings (family_id, child_id, analysis_enabled) values (:'f', :'lea', true);
select t.ok((select count(*) = 1 from public.consents where child_id = :'lea' and purpose = 'wellbeing_analysis' and granted and granted_by = :'Q1' and source = 'activation'),
            'D2 activer l''analyse de bien-être (préado) enregistre l''accord du parent');
update public.children set birth_date = (current_date - interval '7 years')::date where id = :'lea';
select t.ok((select age_profile = 'young_child' from public.children where id = :'lea')
            and (select not analysis_enabled from public.safety_settings where child_id = :'lea'),
            'D2 date corrigée → jeune enfant : l''analyse de bien-être s''éteint');
select t.ok((select count(*) = 1 from public.consents where child_id = :'lea' and purpose = 'wellbeing_analysis' and not granted and source = 'deactivation'),
            'D2 … et le retrait de l''accord est enregistré');
-- Journal complet des sites : même règle (jamais pour un jeune enfant).
select t.err(format('update public.filter_policy set log_allowed = true where child_id = %L', :'lea'),
             'full_history_not_allowed_for_profile', 'D2 journal complet des sites refusé pour un « jeune enfant »');
update public.children set birth_date = (current_date - interval '12 years')::date where id = :'lea';
update public.filter_policy set log_allowed = true where child_id = :'lea';
select t.ok((select log_allowed from public.filter_policy where child_id = :'lea'), 'D2 journal complet possible pour un préado');
update public.children set birth_date = (current_date - interval '7 years')::date where id = :'lea';
select t.ok((select not log_allowed from public.filter_policy where child_id = :'lea'),
            'D2 retour en « jeune enfant » : le journal complet des sites s''éteint');
reset role;

-- Passage du temps simulé : on recule la date de naissance SANS déclencheurs,
-- comme si l'anniversaire venait d'arriver, puis on lance la passe quotidienne.
alter table public.children disable trigger user;
update public.children set birth_date = (app.today() - interval '11 years')::date where id = :'lea';
alter table public.children enable trigger user;
select set_config('request.jwt.claims', '', false);
select app.run_age_maintenance() as m1 \gset
select t.ok((:'m1'::jsonb ->> 'profiles_updated')::int = 1 and (select age_profile = 'preteen' from public.children where id = :'lea'),
            'D3 anniversaire des 11 ans : la passe quotidienne passe l''enfant en préado');
select t.ok(exists (select 1 from public.audit_log where action = 'child.age_profile_changed' and subject_child_id = :'lea'
                    and detail ->> 'cause' = 'birthday' and actor_id is null),
            'D3 changement par anniversaire journalisé (action du système)');
select t.ok((select dismissed_at is null from public.child_notices where child_id = :'lea' and kind = 'profile_changed' and dedupe_key = 'preteen'),
            'D3 la note de proposition est (ré)ouverte');
select t.ok((app.run_age_maintenance() ->> 'profiles_updated')::int = 0, 'D3 passe rejouée le même jour : rien de plus');

alter table public.children disable trigger user;
update public.children set birth_date = (app.today() - interval '15 years')::date where id = :'hugo';
alter table public.children enable trigger user;
select app.run_age_maintenance() \g /dev/null
select t.ok((select age_profile = 'teen' from public.children where id = :'hugo')
            and (select count(*) = 1 from public.child_notices where child_id = :'hugo' and kind = 'age_15')
            and (select count(*) = 1 from public.child_notices where child_id = :'hugo' and kind = 'profile_changed' and dedupe_key = 'teen'),
            'D4 15 ans : passage en ado + note « majorité numérique »');
select app.run_age_maintenance() \g /dev/null
select t.ok((select count(*) = 1 from public.child_notices where child_id = :'hugo' and kind = 'age_15'), 'D4 la note des 15 ans n''est créée qu''une fois');
-- Note lue puis purgée (90 jours) : elle ne revient pas, le mois de l'anniversaire étant passé.
delete from public.child_notices where child_id = :'hugo' and kind = 'age_15';
alter table public.children disable trigger user;
update public.children set birth_date = (app.today() - interval '15 years' - interval '100 days')::date where id = :'hugo';
alter table public.children enable trigger user;
select app.run_age_maintenance() \g /dev/null
select t.ok(not exists (select 1 from public.child_notices where child_id = :'hugo' and kind = 'age_15'),
            'D4 la note des 15 ans ne revient pas après sa purge');

-- Approche des 18 ans.
alter table public.children disable trigger user;
update public.children set birth_date = (app.today() - interval '18 years' + interval '60 days')::date where id = :'hugo';
alter table public.children enable trigger user;
select app.run_age_maintenance() \g /dev/null
select t.ok((select count(*) = 1 from public.child_notices where child_id = :'hugo' and kind = 'majority_soon' and dedupe_key = '90'), 'D5 18 ans dans 60 jours : rappel « 90 jours »');
alter table public.children disable trigger user;
update public.children set birth_date = (app.today() - interval '18 years' + interval '20 days')::date where id = :'hugo';
alter table public.children enable trigger user;
select app.run_age_maintenance() \g /dev/null
alter table public.children disable trigger user;
update public.children set birth_date = (app.today() - interval '18 years' + interval '5 days')::date where id = :'hugo';
alter table public.children enable trigger user;
select app.run_age_maintenance() \g /dev/null
select t.ok((select array_agg(dedupe_key order by dedupe_key) = array['30', '7', '90'] from public.child_notices where child_id = :'hugo' and kind = 'majority_soon'),
            'D5 rappels à 90, 30 et 7 jours');
select t.ok((select supervision_ended_at is null from public.children where id = :'hugo')
            and (select revoked_at is null from public.devices where id = :'dev_h'), 'D5 avant 18 ans : la supervision continue');

-- Le jour des 18 ans. Hugo a un appareil, un suivi régulier de la position et l'analyse de bien-être.
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
update public.location_settings set mode = 'periodic' where child_id = :'hugo';
insert into public.safety_settings (family_id, child_id, analysis_enabled) values (:'f', :'hugo', true);
update public.filter_policy set log_allowed = true where child_id = :'hugo';
select t.ok((select count(*) = 3 from public.consents where child_id = :'hugo' and granted and source = 'activation'
             and purpose in ('location_tracking', 'wellbeing_analysis', 'full_web_history') and granted_by = :'Q1'),
            'D6 suivi régulier, bien-être, journal complet des sites : chaque activation enregistre l''accord du parent');
reset role;
alter table public.children disable trigger user;
update public.children set birth_date = (app.today() - interval '18 years')::date where id = :'hugo';
alter table public.children enable trigger user;
select set_config('request.jwt.claims', '', false);
select app.run_age_maintenance() as m18 \gset
select t.ok((:'m18'::jsonb ->> 'supervisions_ended')::int = 1
            and (select supervision_ended_at is not null and supervision_end_reason = 'majority' from public.children where id = :'hugo'),
            'D7 18 ans : la supervision s''arrête automatiquement');
select t.ok((select revoked_at is not null from public.devices where id = :'dev_h')
            and not exists (select 1 from public.memberships where user_id = :'X1'),
            'D7 18 ans : appareil retiré, appartenance supprimée');
select t.ok((select not enabled and mode = 'off' and not geofence_alerts_enabled from public.location_settings where child_id = :'hugo')
            and (select not analysis_enabled from public.safety_settings where child_id = :'hugo')
            and (select not log_allowed from public.filter_policy where child_id = :'hugo'),
            'D7 18 ans : position, zones, bien-être et journal complet coupés');
select t.ok((select count(*) = 3 from public.consents where child_id = :'hugo' and not granted and source = 'deactivation'),
            'D7 18 ans : les retraits d''accord sont enregistrés');
select t.ok(exists (select 1 from public.audit_log where action = 'supervision.ended' and subject_child_id = :'hugo' and detail ->> 'reason' = 'majority')
            and exists (select 1 from public.audit_log where action = 'device.revoked' and target_id = :'dev_h')
            and exists (select 1 from public.child_notices where child_id = :'hugo' and kind = 'majority_reached'),
            'D7 18 ans : journal + note au parent');
select t.ok((app.run_age_maintenance() ->> 'supervisions_ended')::int = 0, 'D7 passe rejouée : rien de plus');
select t.act(:'X1', true); set role authenticated;
select t.ok(app.current_child_id() is null and (select coalesce(sum(n), 0) = 0 from t.visible_rows()), 'D7 18 ans : l''appareil ne lit plus rien');
select t.err(format('insert into public.location_fixes (family_id, child_id, device_id, latitude, longitude) values (%L, %L, %L, 48.85, 2.35)', :'f', :'hugo', :'dev_h'),
             'row-level security', 'D7 18 ans : plus aucune collecte possible');
reset role;
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select t.err(format('select public.pairing_start(%L, %L)', :'f', :'hugo'), 'supervision_ended', 'D8 après 18 ans : nouvel appairage refusé');
select t.err(format('insert into public.devices (family_id, child_id) values (%L, %L)', :'f', :'hugo'), 'supervision_ended', 'D8 après 18 ans : aucun nouvel appareil');
select t.err(format('insert into public.safety_settings (family_id, child_id, analysis_enabled) values (%L, %L, true) on conflict (child_id) do update set analysis_enabled = true', :'f', :'hugo'),
             'wellbeing_not_allowed_for_profile', 'D8 après 18 ans : bien-être non réactivable');
select t.err(format('update public.location_settings set mode = %L where child_id = %L', 'on_demand', :'hugo'),
             'supervision_ended', 'D8 après 18 ans : position non réactivable');
select t.err(format('update public.filter_policy set log_allowed = true where child_id = %L', :'hugo'),
             'full_history_not_allowed_for_profile', 'D8 après 18 ans : journal complet non réactivable');
select t.ok((select count(*) = 1 from public.children where id = :'hugo'), 'D8 le parent voit encore le profil (données soumises aux durées de conservation)');
reset role;

-- Compte enfant HISTORIQUE (non anonyme, children.user_id) : coupé aussi à 18 ans.
\set LG2 'eeeeeeee-0000-0000-0000-000000000002'
insert into auth.users (id, email, is_anonymous) values (:'LG2', 'historique2@exemple.fr', false);
alter table public.children disable trigger user;
insert into public.children (family_id, display_name, birth_date, user_id, age_profile)
values (:'f', 'Aîné', (app.today() - interval '18 years')::date, :'LG2', 'teen') returning id as aine \gset
alter table public.children enable trigger user;
insert into public.memberships (family_id, user_id, role) values (:'f', :'LG2', 'child');
select set_config('request.jwt.claims', '', false);
select app.run_age_maintenance() \g /dev/null
select t.ok((select supervision_ended_at is not null and user_id is null from public.children where id = :'aine')
            and not exists (select 1 from public.memberships where user_id = :'LG2'),
            'D9 18 ans : un compte enfant historique perd aussi son accès (appartenance et lien retirés)');
select t.act3(:'LG2', false, 'aal1'); set role authenticated;
select t.ok(app.current_child_id() is null and (select coalesce(sum(n), 0) = 0 from t.visible_rows()),
            'D9 … il ne lit plus rien');
reset role;
select t.ok(app.majority_date('2008-02-29') = '2026-03-01' and app.majority_date('2010-06-15') = '2028-06-15'
            and app.age_years('2008-02-29', '2026-02-28') = 17 and app.age_years('2008-02-29', '2026-03-01') = 18,
            'D10 né un 29 février : 18 ans le 1er mars (date des rappels cohérente avec l''âge)');

-- =============================================================================
-- E — Accord de l'enfant (appareil)
-- =============================================================================
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select (public.pairing_start(:'f', :'lea'))->>'code' as code_l \gset
select (public.child_create(:'f', 'Inès', (current_date - interval '16 years')::date, :'ATT'::jsonb))->>'id' as ines \gset
select (public.pairing_start(:'f', :'ines'))->>'code' as code_i \gset
reset role;
select t.act(:'X3', true); set role authenticated;
select (public.pairing_complete(:'code_l', '{"platform":"android","model":"Tablette de Léa"}'))->>'device_id' as dev_l \gset
select public.child_record_assent(true, app.legal_version()) as as1 \gset
select t.ok(:'as1'::jsonb ->> 'recorded' = 'true' and :'as1'::jsonb ->> 'basis' = 'child_assent', 'E1 accord de l''enfant de moins de 15 ans : « assentiment »');
select t.ok((select count(*) >= 5 and bool_and(child_id = app.current_child_id()) from public.consents),
            'E1 l''appareil ne lit que les consentements de SON enfant');
reset role;
select t.ok((select count(*) = 1 from public.consents where child_id = :'lea' and purpose = 'supervision' and basis = 'child_assent'
             and granted and granted_by = :'X3' and device_id = :'dev_l' and version = app.legal_version()),
            'E1 accord enregistré : auteur, appareil, version du texte');
select t.ok(exists (select 1 from public.audit_log where action = 'consent.child_recorded' and subject_child_id = :'lea'), 'E1 accord journalisé');
select t.act(:'X4', true); set role authenticated;
select (public.pairing_complete(:'code_i', '{"platform":"android","model":"Téléphone d''Inès"}'))->>'device_id' as dev_i \gset
select t.ok((public.child_record_assent(false))->>'basis' = 'child_consent', 'E2 à partir de 15 ans : « consentement » propre (ici un refus, enregistré tel quel)');
select t.ok((select count(*) = 3 from public.consents), 'E2 cloisonnement entre enfants de la même famille');
reset role;
select t.ok((select count(*) = 1 from public.consents where child_id = :'ines' and purpose = 'supervision' and not granted and version = app.legal_version()),
            'E2 refus enregistré, version du serveur par défaut');
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select t.err($$select public.child_record_assent(true)$$, 'device_required', 'E3 un parent ne peut pas enregistrer l''accord de l''enfant');
select t.ok((select count(*) from public.consents where purpose = 'supervision') = 2, 'E3 le parent voit les accords enregistrés');
reset role;
select t.act(:'X1', true); set role authenticated;
select t.err($$select public.child_record_assent(true)$$, 'device_required', 'E3 un appareil retiré ne peut plus rien enregistrer');
reset role;
select t.act(:'X3', true); set role authenticated;
select count(*) from (select public.child_record_assent(true) from generate_series(1, 9)) s \g /dev/null
select t.err($$select public.child_record_assent(true)$$, 'too_many_requests', 'E4 au plus 10 enregistrements par appareil et par jour');
reset role;

-- =============================================================================
-- F — Journal
-- =============================================================================
-- Seconde famille (cloisonnement).
select t.act3(:'Q6', false, 'aal1'); set role authenticated;
select (public.pairing_start(:'f5', :'zoe'))->>'code' as code_z \gset
reset role;
select t.act(:'X5', true); set role authenticated;
select (public.pairing_complete(:'code_z', '{"platform":"android"}'))->>'device_id' as dev_z \gset
reset role;

select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select public.family_member_set_name(:'f', 'Maman') \g /dev/null
insert into public.commands (family_id, child_id, device_id, type, payload)
values (:'f', :'lea', :'dev_l', 'lock_now', '{}'), (:'f', :'lea', :'dev_l', 'locate', '{}'),
       (:'f', :'lea', :'dev_l', 'ring', '{}'), (:'f', :'lea', :'dev_l', 'pause', '{}'),
       (:'f', :'lea', :'dev_l', 'message', '{"message": "TEXTE-SECRET-DU-MESSAGE"}');
select t.ok((select count(*) = 5 from public.audit_log where subject_child_id = :'lea' and actor_id = :'Q1' and actor_role = 'owner'
             and action in ('command.lock_now', 'command.locate', 'command.ring', 'command.pause', 'command.message')),
            'F1 verrouillage, demande de position, sonnerie, pause, message : tous journalisés (qui, pour quel enfant)');
select t.ok(not exists (select 1 from public.audit_log where detail::text like '%TEXTE-SECRET%'), 'F1 le texte d''un message n''est jamais recopié dans le journal');
update public.commands set status = 'cancelled' where child_id = :'lea' and type = 'pause';
select t.ok(exists (select 1 from public.audit_log where action = 'command.cancelled' and subject_child_id = :'lea'), 'F1 annulation d''une commande journalisée');

select count(*) as before_noop from public.audit_log where subject_child_id = :'lea' \gset
update public.location_settings set retention_days = 30 where child_id = :'lea';
select t.ok((select count(*) = :before_noop from public.audit_log where subject_child_id = :'lea'), 'F2 réenregistrer un réglage à l''identique n''ajoute rien au journal');
update public.location_settings set mode = 'on_demand', retention_days = 14 where child_id = :'lea';
select t.ok(exists (select 1 from public.audit_log where action = 'location_settings.update' and subject_child_id = :'lea'
                    and detail -> 'fields' @> '["mode", "retention_days", "enabled"]'::jsonb
                    and detail -> 'values' ->> 'mode' = 'on_demand' and detail -> 'values' ->> 'retention_days' = '14'),
            'F2 changement de réglage de position journalisé, avec ce qui a changé');
insert into public.geofences (family_id, child_id, name, type, center_lat, center_lng) values (:'f', :'lea', 'Maison', 'home', 48.8566, 2.3522) returning id as gf \gset
update public.geofences set center_lat = 48.9001, radius_m = 300 where id = :'gf';
select t.ok(exists (select 1 from public.audit_log where action = 'geofences.insert' and detail ->> 'label' = 'Maison')
            and exists (select 1 from public.audit_log where action = 'geofences.update' and detail -> 'values' ->> 'radius_m' = '300'
                        and detail -> 'fields' ? 'center_lat'),
            'F2 création et modification d''une zone journalisées');
select t.ok(not exists (select 1 from public.audit_log where detail::text like '%48.9001%' or detail::text like '%48.8566%'),
            'F2 les coordonnées d''une zone ne sont jamais recopiées dans le journal');
update public.filter_policy set safe_search = false where child_id = :'lea';
select t.ok(exists (select 1 from public.audit_log where action = 'filter_policy.update' and subject_child_id = :'lea' and detail -> 'values' ->> 'safe_search' = 'false'),
            'F2 changement de réglage de filtrage journalisé');
insert into public.time_grants (family_id, child_id, bonus_minutes) values (:'f', :'lea', 15);
select t.ok(exists (select 1 from public.audit_log where action = 'time_grants.insert' and subject_child_id = :'lea' and actor_id = :'Q1'),
            'F2 bonus de temps journalisé');
insert into public.schedules (family_id, name, kind) values (:'f', 'Soirée', 'downtime') returning id as sch \gset
insert into public.schedule_windows (schedule_id, dow_mask, start_minute, end_minute) values (:'sch', 127, 1260, 420);
insert into public.child_schedules (family_id, child_id, schedule_id) values (:'f', :'lea', :'sch');
select t.ok(exists (select 1 from public.audit_log where action = 'schedules.insert' and family_id = :'f' and detail ->> 'label' = 'Soirée')
            and exists (select 1 from public.audit_log where action = 'schedule_windows.insert' and family_id = :'f')
            and exists (select 1 from public.audit_log where action = 'child_schedules.insert' and subject_child_id = :'lea'),
            'F2 plannings horaires journalisés (création, plage, attribution)');
reset role;
select t.act(:'X3', true); set role authenticated;
insert into public.requests (family_id, child_id, kind, payload) values (:'f', :'lea', 'extra_time', '{"minutes": 15}') returning id as rq_time \gset
reset role;
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
update public.requests set status = 'approved', decided_by = :'Q1', decided_at = now() where id = :'rq_time';
select t.ok(exists (select 1 from public.audit_log where action = 'request.decided' and target_id = :'rq_time'
                    and detail ->> 'status' = 'approved' and actor_id = :'Q1' and subject_child_id = :'lea'),
            'F2 réponse à une demande de l''enfant journalisée');
select t.ok(jsonb_array_length(public.export_child_data(:'lea') -> 'schedules') = 1
            and jsonb_array_length(public.export_child_data(:'lea') -> 'schedule_windows') = 1,
            'F2 l''export contient les plannings attribués à l''enfant');

select t.ok((public.audit_view(:'lea', 'location_map'))->>'logged' = 'true', 'F3 ouverture de la carte journalisée');
select t.ok((public.audit_view(:'lea', 'location_map'))->>'logged' = 'false', 'F3 limitée en fréquence (une entrée par 30 min)');
select t.ok((public.audit_view(:'lea', 'web_history'))->>'logged' = 'true' and (public.audit_view(:'lea', 'wellbeing_alerts'))->>'logged' = 'true'
            and (public.audit_view(:'ines', 'location_map'))->>'logged' = 'true',
            'F3 une entrée par page et par enfant');
select t.ok((select count(*) = 1 from public.audit_log where action = 'view.location_map' and subject_child_id = :'lea'), 'F3 une seule entrée « carte » pour Léa');
select t.err(format('select public.audit_view(%L, %L)', :'lea', 'n_importe_quoi'), 'invalid_view', 'F3 page inconnue refusée');
select t.err(format('select public.audit_view(%L, %L)', :'zoe', 'location_map'), '^forbidden$', 'F3 enfant d''une autre famille refusé');

select public.family_audit_log(:'f', 200) as jl \gset
select t.ok((select bool_or(e ->> 'action' = 'command.lock_now' and e ->> 'actor_name' = 'Maman' and e ->> 'child_name' = 'Léa-Marie')
             from jsonb_array_elements(:'jl'::jsonb) e), 'F4 journal des adultes : nom de l''adulte et prénom de l''enfant');
select t.ok((select bool_or(e ->> 'action' = 'member.removed' and e ->> 'target_name' is null
                            and e ->> 'actor_name' = 'parent@exemple.fr')
             from jsonb_array_elements(:'jl'::jsonb) e),
            'F4 adulte retiré : son nom n''est plus exposé ; le nom de l''auteur est celui porté au moment de l''action (aucun nom alors → e-mail)');
select t.ok(jsonb_array_length(public.family_audit_log(:'f', 3)) = 3
            and (select bool_and(e ->> 'child_name' = 'Inès') from jsonb_array_elements(public.family_audit_log(:'f', 200, null, :'ines')) e),
            'F4 pagination et filtre par enfant');
select t.err(format('select public.family_audit_log(%L)', :'f5'), '^forbidden$', 'F4 journal d''une autre famille refusé');
select t.ok((select count(*) = 0 from public.audit_log where family_id = :'f5'), 'F4 cloisonnement entre familles (lecture directe)');
select t.err(format('insert into public.audit_log (family_id, action) values (%L, %L)', :'f', 'forge'), 'row-level security', 'F4 pas d''écriture directe dans le journal');
select t.err($$select public.child_audit_log()$$, 'device_required', 'F5 child_audit_log est réservé à l''appareil de l''enfant');
reset role;

-- Lecture par l'enfant.
select t.act(:'X3', true); set role authenticated;
select public.child_audit_log(200) as cj \gset
select t.ok((select bool_or(e ->> 'action' = 'command.lock_now' and e ->> 'actor_name' = 'Maman' and e ->> 'actor_role' = 'owner')
                and bool_or(e ->> 'action' = 'view.location_map')
                and bool_or(e ->> 'action' = 'location_settings.update')
             from jsonb_array_elements(:'cj'::jsonb) e), 'F5 l''enfant lit SON journal : qui a fait quoi, quand');
select t.ok((select bool_or(e ->> 'action' = 'member.joined') and bool_or(e ->> 'action' = 'member.removed')
             from jsonb_array_elements(:'cj'::jsonb) e), 'F5 l''enfant voit les arrivées et départs d''adultes');
select t.ok(:'cj' not like '%@%' and :'cj' not like '%Inès%' and :'cj' not like '%member.invited%', 'F5 ni adresse e-mail, ni invitation, ni autre enfant');
select t.ok(not exists (select 1 from jsonb_array_elements(:'cj'::jsonb) e
                        join public.audit_log a on a.id = (e ->> 'id')::uuid
                        where a.subject_child_id is distinct from :'lea'::uuid and a.subject_child_id is not null),
            'F5 cloisonnement entre enfants : aucune entrée d''un frère ou d''une sœur');
select t.ok((select count(*) > 0 and bool_and(subject_child_id = :'lea'::uuid) from public.audit_log),
            'F5 lecture directe (règle d''accès) : uniquement ses propres entrées');
select t.ok(jsonb_array_length(public.child_audit_log(2)) = 2, 'F5 pagination');
reset role;
select t.act(:'X5', true); set role authenticated;
select t.ok((select bool_and(e ->> 'action' not like 'command.%') from jsonb_array_elements(public.child_audit_log(200)) e)
            and public.child_audit_log(200)::text not like '%Maman%',
            'F5 cloisonnement entre familles : l''appareil de Zoé ne voit rien de la famille DURAND');
reset role;
select t.act(:'X1', true); set role authenticated;
select t.err($$select public.child_audit_log()$$, 'device_required', 'F5 appareil retiré : plus de lecture du journal');
reset role;
select t.act(:'X6', true); set role authenticated;
select t.err($$select public.child_audit_log()$$, 'device_required', 'F5 session anonyme non appairée : refusée');
select t.err(format('select public.audit_view(%L, %L)', :'lea', 'location_map'), 'adult_account_required', 'F5 un appareil ne peut pas écrire de consultation');
reset role;

-- =============================================================================
-- G — Droits de l'enfant (copie, effacement)
-- =============================================================================
select t.act(:'X3', true); set role authenticated;
select public.child_request_data('access', '  Je voudrais voir mes données  ') as rq \gset
select :'rq'::jsonb ->> 'id' as rq_id \gset
select t.ok(:'rq'::jsonb ->> 'status' = 'pending' and :'rq'::jsonb ->> 'child_note' = 'Je voudrais voir mes données', 'G1 l''enfant demande une copie de ses données');
select t.err($$select public.child_request_data('access')$$, 'already_pending', 'G1 une seule demande en attente par type');
select t.err($$select public.child_request_data('tout')$$, 'invalid_kind', 'G1 type inconnu refusé');
select (public.child_request_data('erasure'))->>'id' as rq2_id \gset
select t.ok((select count(*) = 2 from public.data_requests), 'G1 l''enfant voit ses demandes');
select t.err(format('update public.data_requests set status = %L where id = %L', 'done', :'rq_id'), 'permission denied', 'G1 l''enfant ne traite pas sa propre demande');
select t.err(format('select public.data_request_handle(%L, %L)', :'rq_id', 'done'), 'adult_account_required', 'G1 … ni par la RPC du parent');
reset role;
select t.act(:'X4', true); set role authenticated;
select t.ok((select count(*) = 0 from public.data_requests), 'G2 cloisonnement : l''appareil d''Inès ne voit pas les demandes de Léa');
select t.err(format('select public.child_cancel_data_request(%L)', :'rq_id'), 'device_required', 'G2 … et ne peut pas les annuler');
reset role;
select t.act3(:'Q6', false, 'aal1'); set role authenticated;
select t.err(format('select public.data_request_handle(%L, %L)', :'rq_id', 'done'), '^forbidden$', 'G2 un parent d''une autre famille ne traite pas la demande');
reset role;
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select t.err($$select public.child_request_data('access')$$, 'device_required', 'G3 un parent ne dépose pas de demande à la place de l''enfant');
select t.ok((select count(*) = 2 from public.data_requests where status = 'pending'), 'G3 le parent voit les demandes en attente');
select t.err(format('select public.data_request_handle(%L, %L)', :'rq2_id', 'declined'), 'note_required', 'G3 un refus sans motif n''est pas admis');
select t.err(format('select public.data_request_handle(%L, %L)', :'rq_id', 'pending'), 'invalid_status', 'G3 statut invalide');
select t.ok((public.data_request_handle(:'rq_id', 'done'))->>'status' = 'done', 'G3 demande de copie marquée comme traitée');
select t.ok((public.data_request_handle(:'rq2_id', 'declined', 'Nous en reparlons ce soir.'))->>'response_note' = 'Nous en reparlons ce soir.', 'G3 refus motivé');
select t.err(format('select public.data_request_handle(%L, %L)', :'rq_id', 'done'), 'already_handled', 'G3 une demande ne se traite qu''une fois');
select t.ok(public.export_child_data(:'lea') ? 'data_requests' and public.export_child_data(:'lea') ? 'child_notices'
            and jsonb_array_length(public.export_child_data(:'lea') -> 'data_requests') = 2
            and jsonb_array_length(public.export_child_data(:'lea') -> 'consents') >= 3,
            'G3 l''export contient les demandes, les notes et les consentements');
reset role;
select t.ok((select count(*) = 2 from public.audit_log where action = 'rights.requested' and subject_child_id = :'lea' and actor_role = 'child')
            and (select count(*) = 2 from public.audit_log where action = 'rights.handled' and subject_child_id = :'lea' and actor_id = :'Q1'),
            'G3 demandes et réponses journalisées');
select t.act(:'X3', true); set role authenticated;
select t.ok((select response_note = 'Nous en reparlons ce soir.' from public.data_requests where id = :'rq2_id'), 'G4 l''enfant lit la réponse de son parent');
select (public.child_request_data('erasure'))->>'id' as rq3_id \gset
select t.ok((public.child_cancel_data_request(:'rq3_id'))->>'cancelled' = 'true', 'G4 l''enfant retire sa demande');
select public.child_request_data('access') \g /dev/null
select public.child_request_data('erasure') \g /dev/null
reset role;
update public.data_requests set status = 'done', handled_at = now() where child_id = :'lea' and status = 'pending';
select t.act(:'X3', true); set role authenticated;
select t.err($$select public.child_request_data('access')$$, 'too_many_requests', 'G4 au plus 5 demandes par enfant sur 30 jours');
reset role;

-- =============================================================================
-- S — Revue de sécurité : failles F1 à F7 (corrigées). Famille MARTIN dédiée.
-- =============================================================================
\set S1 '5e5e5e5e-0000-0000-0000-000000000001'
\set S2 '5e5e5e5e-0000-0000-0000-000000000002'
\set S3 '5e5e5e5e-0000-0000-0000-000000000003'
\set S4 '5e5e5e5e-0000-0000-0000-000000000004'
\set S5 '5e5e5e5e-0000-0000-0000-000000000005'
reset role;
select set_config('request.jwt.claims', '', false);
insert into auth.users (id, email, is_anonymous) values
  (:'S1', 's1@exemple.fr', false), (:'S2', 's2@exemple.fr', false),
  (:'S4', 's4@exemple.fr', false), (:'S5', 's5@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'S3', true);

select t.act3(:'S1', false, 'aal1'); set role authenticated;
select (public.create_family('MARTIN'))->>'id' as fs \gset
select (public.child_create(:'fs', 'Tom', (current_date - interval '10 years')::date, :'ATT'::jsonb))->>'id' as tom \gset
select (public.pairing_start(:'fs', :'tom'))->>'code' as code_t \gset
select (public.family_invite_create(:'fs', 's2@exemple.fr', 'guardian'))->>'code' as inv_s2 \gset
reset role;
select t.act(:'S3', true); set role authenticated;
select (public.pairing_complete(:'code_t', '{"platform":"android","model":"Téléphone de Tom"}'))->>'device_id' as dev_t \gset
reset role;
select t.act3(:'S2', false, 'aal1'); set role authenticated;
select t.ok((public.family_invite_accept(:'inv_s2'))->>'role' = 'guardian', 'S0 un tuteur rejoint la famille MARTIN');
reset role;

-- F4 : nom unique dans la famille, renommage journalisé, nom figé à l'écriture.
select t.act3(:'S1', false, 'aal1'); set role authenticated;
select public.family_member_set_name(:'fs', 'Maman') \g /dev/null
reset role;
select t.act3(:'S2', false, 'aal1'); set role authenticated;
select t.ok((public.family_member_set_name(:'fs', ' MAMAN '))->>'error' = 'name_taken',
            'S-F4 deux adultes ne portent pas le même nom (casse ignorée)');
select t.ok((public.family_member_set_name(:'fs', 'Tata'))->>'display_name' = 'Tata', 'S-F4 un autre nom est accepté');
reset role;
select t.ok(exists (select 1 from public.audit_log where family_id = :'fs' and action = 'member.renamed'
                    and actor_id = :'S2' and detail = '{"from": null, "to": "Tata"}'::jsonb),
            'S-F4 changement de nom journalisé (ancien → nouveau)');
select t.act3(:'S1', false, 'aal1'); set role authenticated;
select public.audit_view(:'tom', 'location_map') \g /dev/null
select public.family_member_set_name(:'fs', 'Mère') \g /dev/null
select t.ok((select bool_or(e ->> 'action' = 'view.location_map' and e ->> 'actor_name' = 'Maman')
             from jsonb_array_elements(public.family_audit_log(:'fs', 200)) e),
            'S-F4 une entrée garde le nom porté au moment de l''action (pas de réécriture de l''historique)');
reset role;
select t.act(:'S3', true); set role authenticated;
select t.ok((select bool_or(e ->> 'action' = 'view.location_map' and e ->> 'actor_name' = 'Maman')
                and bool_or(e ->> 'action' = 'member.renamed' and e -> 'detail' ->> 'to' = 'Mère')
             from jsonb_array_elements(public.child_audit_log(200)) e),
            'S-F4 l''enfant voit le nom d''alors et les changements de nom');
reset role;

-- F2 : une commande ne change plus de nature après son écriture.
select t.act3(:'S1', false, 'aal1'); set role authenticated;
insert into public.commands (family_id, child_id, device_id, type, payload)
values (:'fs', :'tom', :'dev_t', 'resume', '{}') returning id as cmd_r \gset
select t.err(format('update public.commands set type = %L where id = %L', 'locate', :'cmd_r'), 'command_immutable',
             'S-F2 type d''une commande non modifiable (même par un adulte)');
select t.err(format('update public.commands set payload = %L where id = %L', '{"message":"x"}', :'cmd_r'), 'command_immutable',
             'S-F2 contenu d''une commande non modifiable');
update public.commands set status = 'cancelled' where id = :'cmd_r';
reset role;
select t.ok((select status = 'cancelled' and type = 'resume' from public.commands where id = :'cmd_r')
            and exists (select 1 from public.audit_log where action = 'command.cancelled' and target_id = :'cmd_r'),
            'S-F2 l''annulation reste possible et journalisée');

-- F3 : ce qu'un adulte a émis s'éteint avec ses droits.
select t.act3(:'S1', false, 'aal1'); set role authenticated;
select public.family_member_set_role(:'fs', :'S2', 'owner') \g /dev/null
reset role;
select t.act3(:'S2', false, 'aal1'); set role authenticated;
select (public.family_invite_create(:'fs', 's4@exemple.fr', 'parent'))->>'code' as inv_s4 \gset
select (public.pairing_start(:'fs', :'tom'))->>'code' as code_s2 \gset
reset role;
select t.act3(:'S1', false, 'aal1'); set role authenticated;
select public.family_member_set_role(:'fs', :'S2', 'guardian') \g /dev/null
reset role;
select t.ok((select revoked_at is not null from public.family_invitations where family_id = :'fs' and email = 's4@exemple.fr'),
            'S-F3 rétrogradé : ses invitations en cours sont révoquées');
select t.ok((select bool_and(expires_at > now()) from public.pairing_codes where family_id = :'fs' and created_by = :'S2' and consumed_at is null),
            'S-F3 rétrogradé mais toujours adulte : son code d''appairage reste valable');
select t.act3(:'S1', false, 'aal1'); set role authenticated;
select t.ok((public.family_member_remove(:'fs', :'S2'))->>'removed' = 'true', 'S-F3 le propriétaire retire le tuteur');
reset role;
select t.ok((select bool_and(expires_at <= now()) from public.pairing_codes where family_id = :'fs' and created_by = :'S2'),
            'S-F3 retiré : ses codes d''appairage expirent');
select t.act(:'S5', true); set role authenticated;
select t.ok((public.pairing_complete(:'code_s2', '{"platform":"android","model":"Appareil du tuteur"}'))->>'error' is not null,
            'S-F3 le code d''un adulte retiré n''appaire plus rien');
reset role;
select t.act3(:'S4', false, 'aal1'); set role authenticated;
select t.ok((public.family_invite_accept(:'inv_s4'))->>'error' = 'code_expired', 'S-F3 son invitation ne fait plus entrer personne');
reset role;
-- Compte de l'émetteur supprimé (created_by → NULL) : le code expire aussi.
alter table public.pairing_codes disable trigger trg_pairing_codes_guard_mfa;
insert into public.pairing_codes (family_id, child_id, code_hash, expires_at, created_by)
values (:'fs', :'tom', 'emis-par-s5', now() + interval '10 minutes', :'S5');
alter table public.pairing_codes enable trigger trg_pairing_codes_guard_mfa;
delete from auth.users where id = :'S5';
select t.ok((select created_by is null and expires_at <= now() from public.pairing_codes where code_hash = 'emis-par-s5'),
            'S-F3 compte de l''émetteur supprimé : son code expire');

-- F1 : l'adulte retiré ne pilote plus l'appareil de l'enfant depuis sa propre famille.
select t.act3(:'S2', false, 'aal1'); set role authenticated;
select t.ok(not app.is_member_of(:'fs'), 'S-F1 l''adulte retiré n''a plus accès à la famille MARTIN');
select (public.create_family('LEURRE'))->>'id' as fl \gset
select (public.child_create(:'fl', 'Leurre', (current_date - interval '9 years')::date, :'ATT'::jsonb))->>'id' as leurre \gset
insert into public.devices (family_id, child_id) values (:'fl', :'leurre') returning id as dev_leurre \gset
insert into public.commands (family_id, child_id, device_id, type, payload)
values (:'fl', :'leurre', :'dev_leurre', 'resume', '{}') returning id as cmd_l \gset
select t.err(format('update public.commands set child_id = %L, device_id = %L where id = %L', :'tom', :'dev_t', :'cmd_l'),
             'family_mismatch|command_immutable', 'S-F1 commande rattachée à l''enfant d''une autre famille : refusée');
insert into public.time_grants (family_id, child_id, bonus_minutes) values (:'fl', :'leurre', 600) returning id as tg_l \gset
select t.err(format('update public.time_grants set child_id = %L where id = %L', :'tom', :'tg_l'), 'family_mismatch',
             'S-F1 bonus de temps rattaché à l''enfant d''une autre famille : refusé');
select t.err(format('update public.devices set child_id = %L where id = %L', :'tom', :'dev_leurre'), 'family_mismatch',
             'S-F1 appareil leurre rattaché à l''enfant d''une autre famille : refusé');
select t.err(format('insert into public.requests (family_id, child_id, kind) values (%L, %L, %L)', :'fl', :'tom', 'extra_time'),
             'family_mismatch|row-level security', 'S-F1 demande écrite pour l''enfant d''une autre famille : refusée');
reset role;
select t.act(:'S3', true); set role authenticated;
select t.ok(not exists (select 1 from public.commands where family_id <> :'fs')
            and not exists (select 1 from public.time_grants where family_id <> :'fs'),
            'S-F1 l''appareil de Tom ne reçoit rien d''une autre famille');
reset role;
select t.ok((select count(*) from pg_trigger where tgname = 'zz_family_consistency') >= 20,
            'S-F1 la garde de cohérence couvre toutes les tables rattachées à une famille et à un enfant ou un appareil');

-- F6 : effacer une famille ou un enfant exige une authentification récente,
-- et ne passe plus par une suppression directe.
select t.act3(:'S1', false, 'aal1', interval '2 hours'); set role authenticated;
select t.err(format('select public.rgpd_delete_family(%L)', :'fs'), 'reauthentication_needed',
             'S-F6 suppression de la famille : authentification de plus de 10 minutes refusée');
select t.err(format('select public.rgpd_delete_child(%L)', :'tom'), 'reauthentication_needed',
             'S-F6 effacement d''un enfant : idem');
delete from public.families where id = :'fs';
delete from public.children where id = :'tom';
reset role;
select t.ok(exists (select 1 from public.families where id = :'fs') and exists (select 1 from public.children where id = :'tom'),
            'S-F6 plus de suppression directe d''une famille ni d''un enfant (seulement par les RPC)');

-- F7 : suppression d'un appareil tracée ; effacement d'un enfant : journal détaché, pas supprimé.
select t.act3(:'S1', false, 'aal1'); set role authenticated;
delete from public.devices where id = :'dev_t';
reset role;
select t.ok(exists (select 1 from public.audit_log where action = 'device.deleted' and actor_id = :'S1'
                    and subject_child_id = :'tom' and target_id = :'dev_t'),
            'S-F7 suppression directe d''un appareil journalisée (qui, quel enfant)');
select count(*) as tom_audit from public.audit_log where subject_child_id = :'tom' \gset
select t.act3(:'S1', false, 'aal1'); set role authenticated;
select t.ok((public.rgpd_delete_child(:'tom'))->>'deleted' = 'child', 'S-F7 effacement de Tom avec une authentification récente');
reset role;
select t.ok((select count(*) = :tom_audit from public.audit_log
             where family_id = :'fs' and subject_child_id is null and target_id is null and detail = '{"erased": true}'::jsonb),
            'S-F7 ses entrées restent (qui, quoi, quand) mais sans lien, sans cible et sans détail');
select t.ok(exists (select 1 from public.audit_log where family_id = :'fs' and action = 'view.location_map'
                    and actor_id = :'S1' and actor_label = 'Maman' and detail = '{"erased": true}'::jsonb),
            'S-F7 un adulte n''efface pas la trace de ses consultations en effaçant l''enfant');
select t.ok(not exists (select 1 from public.audit_log where family_id = :'fs' and detail::text like '%Tom%'),
            'S-F7 plus aucune mention du prénom de l''enfant');
select t.err($$update public.audit_log set detail = '{"erased": true}'::jsonb where action = 'test.inexistant' or true$$,
             'append-only', 'S-F7 hors effacement, le journal reste non modifiable');

-- =============================================================================
-- H — Conservation
-- =============================================================================
select set_config('request.jwt.claims', '', false);
insert into public.audit_log (family_id, action, created_at) values
  (:'f', 'test.vieux', now() - interval '731 days'), (:'f', 'test.recent', now() - interval '729 days');
insert into public.app_inventory (family_id, child_id, device_id, package_name, removed_at) values
  (:'f', :'lea', :'dev_l', 'fr.exemple.ancienne', now() - interval '91 days'),
  (:'f', :'lea', :'dev_l', 'fr.exemple.recente',  now() - interval '10 days'),
  (:'f', :'lea', :'dev_l', 'fr.exemple.installee', null);
insert into public.requests (family_id, child_id, kind, status, created_at, decided_at) values
  (:'f', :'lea', 'extra_time', 'approved', now() - interval '200 days', now() - interval '181 days'),
  (:'f', :'lea', 'extra_time', 'denied',   now() - interval '200 days', now() - interval '100 days'),
  (:'f', :'lea', 'extra_time', 'pending',  now() - interval '200 days', null);
alter table public.pairing_codes disable trigger user;
insert into public.pairing_codes (family_id, child_id, code_hash, expires_at, consumed_at) values
  (:'f', :'lea', 'vieux-expire',  now() - interval '31 days', null),
  (:'f', :'lea', 'vieux-utilise', now() - interval '40 days', now() - interval '31 days'),
  (:'f', :'lea', 'recent',        now() - interval '2 days',  null);
alter table public.pairing_codes enable trigger user;
update public.family_invitations set expires_at = now() - interval '31 days', revoked_at = null, consumed_at = null where id = :'inv2_id';
insert into app.invitation_attempts (user_id, succeeded, attempted_at) values (:'Q3', false, now() - interval '25 hours');
insert into app.mfa_recovery_attempts (user_id, succeeded, attempted_at) values (:'Q1', false, now() - interval '25 hours');
insert into app.mfa_recovery_codes (user_id, code_hash) values (:'Q1', 'orphelin');
insert into public.child_notices (family_id, child_id, kind, dedupe_key, created_at, dismissed_at) values
  (:'f', :'ines', 'majority_soon', '90', now() - interval '100 days', now() - interval '91 days');
update public.data_requests set handled_at = now() - interval '366 days' where id = :'rq_id';
insert into app.retention_rules (name, relation, ts_expr, keep) values
  ('test_absente', 'public.table_qui_n_existe_pas', 'created_at', interval '1 day'),
  ('test_cassee',  'public.audit_log', 'colonne_inexistante', interval '1 day');

select app.run_data_retention() as ret \gset
select t.ok((select last_retention_at > now() - interval '1 minute' and last_result ? 'audit_log' from app.maintenance_state),
            'H0 le dernier passage de la purge est enregistré');
select t.ok((:'ret'::jsonb ->> 'audit_log')::int = 1
            and not exists (select 1 from public.audit_log where action = 'test.vieux')
            and exists (select 1 from public.audit_log where action = 'test.recent'),
            'H1 journal : purgé au-delà de 730 jours, pas avant');
select t.ok((:'ret'::jsonb ->> 'app_inventory_removed')::int = 1
            and (select count(*) = 2 from public.app_inventory where child_id = :'lea'),
            'H1 applications désinstallées depuis plus de 90 jours purgées (les autres restent)');
select t.ok((:'ret'::jsonb ->> 'requests_decided')::int = 1
            and (select count(*) = 2 from public.requests where child_id = :'lea' and id <> :'rq_time'),
            'H1 demandes traitées depuis plus de 180 jours purgées ; une demande en attente n''est jamais purgée');
select t.ok((:'ret'::jsonb ->> 'pairing_codes')::int >= 2
            and not exists (select 1 from public.pairing_codes where code_hash like 'vieux-%')
            and exists (select 1 from public.pairing_codes where code_hash = 'recent'),
            'H1 anciens codes d''appairage purgés après 30 jours');
select t.ok((:'ret'::jsonb ->> 'family_invitations')::int = 1 and not exists (select 1 from public.family_invitations where id = :'inv2_id'),
            'H1 invitations expirées (adresse de l''invité) purgées après 30 jours');
select t.ok((:'ret'::jsonb ->> 'invitation_attempts')::int = 1 and (:'ret'::jsonb ->> 'mfa_recovery_attempts')::int = 1
            and (:'ret'::jsonb ->> 'mfa_recovery_codes')::int = 1,
            'H1 journaux d''essais (24 h) et codes de secours orphelins purgés');
select t.ok((:'ret'::jsonb ->> 'child_notices_read')::int = 1 and (:'ret'::jsonb ->> 'data_requests_closed')::int = 1,
            'H1 notes lues (90 jours) et demandes de droits closes (1 an) purgées');
select t.ok(:'ret'::jsonb ? 'location_fixes' and :'ret'::jsonb ? 'pairing_attempts' and :'ret'::jsonb ? 'age_maintenance',
            'H1 les purges existantes (0031) et la passe d''âge sont toujours exécutées');
select t.ok(:'ret'::jsonb -> 'test_absente' = 'null'::jsonb and :'ret'::jsonb ? 'test_cassee_error',
            'H2 une règle invalide n''interrompt pas la purge (table absente : ignorée ; erreur : signalée)');
delete from app.retention_rules where name like 'test_%';

-- Majeur : profil effacé 90 jours après l'arrêt.
select t.ok((:'ret'::jsonb ->> 'children_after_majority')::int = 0 and exists (select 1 from public.children where id = :'hugo'),
            'H3 enfant devenu majeur : profil conservé pendant 90 jours');
alter table public.children disable trigger user;
update public.children set supervision_ended_at = now() - interval '91 days' where id = :'hugo';
alter table public.children enable trigger user;
select app.run_data_retention() as ret2 \gset
select t.ok((:'ret2'::jsonb ->> 'children_after_majority')::int = 1
            and not exists (select 1 from public.children where id = :'hugo')
            and not exists (select 1 from public.location_settings where child_id = :'hugo')
            and not exists (select 1 from public.consents where child_id = :'hugo'),
            'H3 90 jours après la majorité : profil et données effacés');
select t.ok(exists (select 1 from public.audit_log where family_id = :'f' and action = 'child.purged_after_majority'), 'H3 effacement journalisé');

select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select t.err($$select app.run_data_retention()$$, 'permission denied', 'H4 la purge n''est pas exécutable par un client');
select t.err($$select app.run_age_maintenance()$$, 'permission denied', 'H4 la passe d''âge non plus');
select t.err($$select count(*) from app.retention_rules$$, 'permission denied', 'H4 le registre des durées n''est pas accessible aux clients');
select t.err($$select app.end_supervision(gen_random_uuid())$$, 'permission denied', 'H4 un client ne peut pas arrêter une supervision');
select t.err($$select app.apply_mfa_policies()$$, 'permission denied', 'H4 un client ne peut pas reposer les règles d''accès');
select t.ok((public.maintenance_status())->>'last_retention_at' is not null, 'H5 un adulte voit la date du dernier passage de la purge');
reset role;
select t.act(:'X3', true); set role authenticated;
select t.err($$select public.maintenance_status()$$, 'adult_account_required', 'H5 … pas un appareil');
reset role;

-- Effacement RGPD toujours fonctionnel avec les nouvelles tables.
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select count(*) as lea_audit from public.audit_log where subject_child_id = :'lea' \gset
select t.ok(:lea_audit > 10, 'I0 (avant) le journal contient de nombreuses entrées sur Léa');
select t.ok((public.rgpd_delete_child(:'lea'))->>'deleted' = 'child', 'I1 effacement d''un enfant (avec consentements, notes, demandes, zones)');
reset role;
select t.ok(not exists (select 1 from public.audit_log where detail::text like '%Léa%')
            and not exists (select 1 from public.audit_log where subject_child_id = :'lea')
            and (select count(*) >= :lea_audit from public.audit_log where family_id = :'f' and detail = '{"erased": true}'::jsonb),
            'I1 le journal garde les actions des adultes, détachées de l''enfant effacé et sans son prénom');
select t.ok(exists (select 1 from public.audit_log where family_id = :'f' and action = 'rgpd.delete_child'
                    and subject_child_id is null and actor_id = :'Q1' and not detail ? 'display_name'),
            'I1 l''effacement reste tracé (qui, quand), sans lien ni prénom');
select t.ok(not exists (select 1 from public.consents where child_id = :'lea')
            and not exists (select 1 from public.data_requests where child_id = :'lea')
            and not exists (select 1 from public.child_notices where child_id = :'lea')
            and not exists (select 1 from public.memberships where user_id = :'X3'),
            'I1 toutes ses données du LOT 15 sont parties, son appareil n''a plus d''accès');
select t.act3(:'Q1', false, 'aal1'); set role authenticated;
select t.ok((public.rgpd_delete_family(:'f'))->>'deleted' = 'family', 'I2 effacement de la famille par son propriétaire');
reset role;
select t.ok(not exists (select 1 from public.families where id = :'f') and not exists (select 1 from public.family_invitations where family_id = :'f')
            and exists (select 1 from auth.users where id = :'Q1'),
            'I2 famille et invitations effacées ; le compte du parent demeure');
