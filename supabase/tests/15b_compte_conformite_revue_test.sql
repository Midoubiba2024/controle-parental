-- =============================================================================
-- LOT 15 — Tests issus de la revue de couverture (mutations).
-- Exécutés APRÈS 15_compte_conformite_test.sql (réutilisent t.act, t.act3, t.ok,
-- t.err). Autonomes : utilisateurs et familles propres (préfixe ffffffff-).
-- Méthode : une erreur plausible est injectée dans une copie des migrations
-- (« mutant »), puis le banc est relancé. Chaque bloc « Rn » fait échouer un
-- mutant qui passait le banc d'origine (31 sur 34) : un code de secours d'un
-- autre compte, la règle restrictive réduite à sa présence, une décision de
-- suppression appliquée à la mauvaise famille, une famille effacée quand il ne
-- reste qu'un tuteur, la fin de supervision levée par un parent, etc.
-- Données fictives uniquement.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
-- Aides de test du LOT 12 coupées pour cette session (comme 15_…).
select set_config('t.auto_helpers', 'off', false) \g /dev/null
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
update app.security_settings set mfa_mode = 'opt_in';

\set U4  'ffffffff-0000-0000-0000-000000000001'
\set U5  'ffffffff-0000-0000-0000-000000000002'
\set U6  'ffffffff-0000-0000-0000-000000000003'
\set G1  'ffffffff-0000-0000-0000-000000000004'
\set G2  'ffffffff-0000-0000-0000-000000000005'
\set G3  'ffffffff-0000-0000-0000-000000000006'
\set H1  'ffffffff-0000-0000-0000-000000000007'
\set H2  'ffffffff-0000-0000-0000-000000000008'
\set AN  'ffffffff-0000-0000-0000-000000000009'
\set DV1 'ffffffff-0000-0000-0000-000000000010'
\set DV2 'ffffffff-0000-0000-0000-000000000011'
\set DV3 'ffffffff-0000-0000-0000-000000000012'
\set P1  'ffffffff-0000-0000-0000-000000000013'
-- Version EN VIGUEUR des textes (depuis le LOT 20, seule une attestation sur la version
-- courante permet d'appairer) : lue sur le serveur, jamais recopiée.
select jsonb_build_object('parental_authority', true, 'child_informed', true, 'version', app.legal_version())::text as "ATT" \gset

insert into auth.users (id, email, is_anonymous) values
  (:'U4', 'attaquant@exemple.fr', false), (:'U5', 'victime@exemple.fr', false),
  (:'U6', 'invite-mfa@exemple.fr', false),
  (:'G1', 'g1@exemple.fr', false), (:'G2', 'g2@exemple.fr', false), (:'G3', 'g3@exemple.fr', false),
  (:'H1', 'h1@exemple.fr', false), (:'H2', 'h2@exemple.fr', false), (:'P1', 'p1@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AN', true), (:'DV1', true), (:'DV2', true), (:'DV3', true);

-- Familles de l'attaquant (U4) et de la victime (U5), AVANT leurs facteurs.
select t.act3(:'U4', false, 'aal1'); set role authenticated;
select (public.create_family('ATTAQUANT'))->>'id' as fa \gset
reset role;
select t.act3(:'U5', false, 'aal1'); set role authenticated;
select (public.create_family('VICTIME'))->>'id' as fv \gset
select (public.child_create(:'fv', 'Victor', (current_date - interval '10 years')::date, :'ATT'::jsonb))->>'id' as victor \gset
update public.children set birth_date = (current_date - interval '12 years')::date where id = :'victor';
select (public.family_invite_create(:'fv', 'quelquun@exemple.fr'))->>'invitation_id' as inv_v \gset
reset role;
select id as notice_v from public.child_notices where child_id = :'victor' and kind = 'profile_changed' \gset
insert into auth.mfa_factors (user_id, status) values (:'U4', 'verified'), (:'U5', 'verified');

-- R1 — Règle restrictive : son PRÉDICAT est vérifié, pas seulement sa présence.
select t.ok((select count(*) = 0 from pg_policy p join pg_class c on c.oid = p.polrelid
              join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and p.polname = 'mfa_required'
               and not (p.polcmd = '*' and not p.polpermissive
                        and pg_get_expr(p.polqual, p.polrelid) ilike '%app.mfa_ok()%'
                        and pg_get_expr(p.polwithcheck, p.polrelid) ilike '%app.mfa_ok()%')),
            'R1 mfa_required : FOR ALL, USING et WITH CHECK = app.mfa_ok() sur chaque table');
create policy t_review_open on public.children for select to authenticated using (true);
select t.act3(:'U5', false, 'aal1'); set role authenticated;
select t.ok((select count(*) = 0 from public.children),
            'R1 règle permissive OUVERTE ajoutée : la règle restrictive seule masque tout au niveau aal1');
reset role;
select t.act3(:'U4', false, 'aal2'); set role authenticated;
select t.ok((select count(*) > 0 from public.children), 'R1 témoin : au niveau aal2, la règle ouverte laisse bien voir');
reset role;
drop policy t_review_open on public.children;

-- R4 — Régénération : les anciens codes sont détruits.
select t.act3(:'U4', false, 'aal2'); set role authenticated;
select public.mfa_recovery_generate() as rec_a1 \gset
select public.mfa_recovery_generate() as rec_a2 \gset
select t.ok((public.mfa_recovery_status())->>'codes_remaining' = '8', 'R4 régénération : 8 codes restants, pas 16');
reset role;
select t.act3(:'U4', false, 'aal1'); set role authenticated;
select t.ok((public.mfa_recovery_consume(:'rec_a1'::jsonb -> 'codes' ->> 0))->>'error' = 'code_not_found',
            'R4 un code de la génération précédente ne vaut plus rien');
reset role;

-- R2 — Le code de secours d'un AUTRE compte ne retire pas la double authentification.
select t.act3(:'U5', false, 'aal1'); set role authenticated;
select t.ok((public.mfa_recovery_consume(:'rec_a2'::jsonb -> 'codes' ->> 0))->>'error' = 'code_not_found',
            'R2 mot de passe volé + code de secours de l''ATTAQUANT : refusé');
reset role;
select t.ok(app.has_verified_mfa(:'U5'), 'R2 la victime garde sa double authentification');

-- R6 — Niveau aal1 + facteur vérifié : TOUTES les RPC du lot refusent.
select t.act3(:'U5', false, 'aal2'); set role authenticated;
select public.mfa_recovery_generate() as rec_v \gset
reset role;
select t.act3(:'U5', false, 'aal1'); set role authenticated;
select t.err(format('select public.family_audit_log(%L)', :'fv'), 'forbidden|mfa_required', 'R6 journal de la famille refusé au niveau aal1');
select t.err(format('select public.child_notice_dismiss(%L)', :'notice_v'), 'forbidden|mfa_required', 'R6 note d''âge : refus au niveau aal1');
select t.err(format('select public.child_attest(%L, %L)', :'victor', :'ATT'), 'mfa_required', 'R6 attestation refusée au niveau aal1');
select t.err(format('select public.family_invite_revoke(%L)', :'inv_v'), 'mfa_required', 'R6 annulation d''invitation refusée au niveau aal1');
select t.err(format('select public.family_member_set_name(%L, %L)', :'fv', 'X'), 'mfa_required', 'R6 nom affiché refusé au niveau aal1');
select t.err(format('select public.family_member_set_role(%L, %L, %L)', :'fv', :'U5', 'parent'), 'mfa_required', 'R6 changement de rôle refusé au niveau aal1');
select t.err($$select public.account_deletion_preview()$$, 'mfa_required', 'R6 aperçu de suppression refusé au niveau aal1');
reset role;

-- R3 — Utiliser SON code ne touche pas les facteurs des autres comptes.
select t.act3(:'U5', false, 'aal1'); set role authenticated;
select t.ok((public.mfa_recovery_consume(:'rec_v'::jsonb -> 'codes' ->> 0))->>'recovered' = 'true', 'R3 la victime utilise SON code');
reset role;
select t.ok(app.has_verified_mfa(:'U4'), 'R3 les facteurs des AUTRES comptes ne sont pas supprimés');

-- R7-R10 — Écritures dans la famille d'autrui (adulte authentifié aal2, autre famille).
select t.act3(:'U4', false, 'aal2'); set role authenticated;
select t.err(format('select public.child_create(%L, %L, %L, %L)', :'fv', 'Intrus', (current_date - interval '8 years')::date, :'ATT'),
             '^forbidden$', 'R7 child_create dans la famille d''autrui refusé');
select t.err(format('select public.child_attest(%L, %L)', :'victor', :'ATT'), '^forbidden$', 'R8 child_attest pour l''enfant d''autrui refusé');
select t.err(format('select public.child_notice_dismiss(%L)', :'notice_v'), '^forbidden$', 'R9 note d''une autre famille : refus');
select t.err(format('select public.family_invite_revoke(%L)', :'inv_v'), 'owner_required', 'R10 invitation d''une autre famille : annulation refusée');
reset role;
select t.ok((select count(*) = 1 from public.children where family_id = :'fv')
            and (select dismissed_at is null from public.child_notices where id = :'notice_v')
            and (select revoked_at is null from public.family_invitations where id = :'inv_v')
            and not exists (select 1 from public.consents where child_id = :'victor' and granted_by = :'U4'),
            'R7-R10 rien n''a changé dans la famille d''autrui');

-- R11-R13 — Invitations : double authentification à l'acceptation, durée, plafond.
select t.act3(:'U4', false, 'aal2'); set role authenticated;
select public.family_invite_create(:'fa', 'invite-mfa@exemple.fr') as inv6 \gset
select t.ok((:'inv6'::jsonb ->> 'expires_at')::timestamptz between now() + interval '23 hours 59 minutes' and now() + interval '24 hours 1 minute',
            'R12 une invitation vaut 24 h, pas plus');
select public.family_invite_create(:'fa', 'a1@exemple.fr') \g /dev/null
select public.family_invite_create(:'fa', 'a2@exemple.fr') \g /dev/null
select public.family_invite_create(:'fa', 'a3@exemple.fr') \g /dev/null
select public.family_invite_create(:'fa', 'a4@exemple.fr') \g /dev/null
select t.err(format('select public.family_invite_create(%L, %L)', :'fa', 'a5@exemple.fr'), 'too_many_active_invitations',
             'R13 au plus 5 invitations actives par famille');
reset role;
insert into auth.mfa_factors (user_id, status) values (:'U6', 'verified');
select t.act3(:'U6', false, 'aal1'); set role authenticated;
select t.ok((public.family_invite_accept(:'inv6'::jsonb ->> 'code'))->>'error' = 'mfa_required',
            'R11 invité avec double authentification, jeton aal1 : mfa_required');
reset role;
select t.ok(not exists (select 1 from public.memberships where user_id = :'U6'), 'R11 … et il n''est pas entré dans la famille');

-- R14 — Filet « jamais sans propriétaire » : parent préféré au tuteur, tuteur seul conservé.
select t.act3(:'G1', false, 'aal1'); set role authenticated;
select (public.create_family('FILET TUTEUR'))->>'id' as fg \gset
select (public.child_create(:'fg', 'Gaby', (current_date - interval '9 years')::date, :'ATT'::jsonb))->>'id' as gaby \gset
select (public.family_invite_create(:'fg', 'g3@exemple.fr', 'guardian'))->>'code' as cg3 \gset
reset role;
select t.act3(:'G3', false, 'aal1'); set role authenticated;
select public.family_invite_accept(:'cg3') \g /dev/null
reset role;
select t.act3(:'G1', false, 'aal1'); set role authenticated;
select (public.family_invite_create(:'fg', 'g2@exemple.fr', 'parent'))->>'code' as cg2 \gset
reset role;
select t.act3(:'G2', false, 'aal1'); set role authenticated;
select public.family_invite_accept(:'cg2') \g /dev/null
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id = :'G1';
select t.ok((select role = 'owner' from public.memberships where family_id = :'fg' and user_id = :'G2')
            and (select role = 'guardian' from public.memberships where family_id = :'fg' and user_id = :'G3'),
            'R14 filet : le PARENT devient propriétaire, de préférence au tuteur plus ancien');
delete from auth.users where id = :'G2';
select t.ok((select role = 'owner' from public.memberships where family_id = :'fg' and user_id = :'G3')
            and exists (select 1 from public.children where id = :'gaby'),
            'R14 filet : il ne reste qu''un TUTEUR → il devient propriétaire ; famille et enfant conservés');

-- R15 — Suppression du compte : chaque décision s'applique à SA famille.
select t.act3(:'H1', false, 'aal1'); set role authenticated;
select (public.create_family('H PARTAGEE'))->>'id' as fh1 \gset
select (public.child_create(:'fh1', 'Hana', (current_date - interval '9 years')::date, :'ATT'::jsonb))->>'id' as hana \gset
select (public.family_invite_create(:'fh1', 'h2@exemple.fr'))->>'code' as ch2 \gset
select (public.create_family('H SEULE'))->>'id' as fh2 \gset
reset role;
select t.act3(:'H2', false, 'aal1'); set role authenticated;
select public.family_invite_accept(:'ch2') \g /dev/null
reset role;
select t.act3(:'H1', false, 'aal1'); set role authenticated;
select public.delete_my_account(jsonb_build_array(
         jsonb_build_object('family_id', :'fh2', 'action', 'delete'),
         jsonb_build_object('family_id', :'fh1', 'action', 'transfer', 'new_owner', :'H2'))) as delh \gset
reset role;
select t.ok((:'delh'::jsonb ->> 'families_deleted')::int = 1
            and exists (select 1 from public.families where id = :'fh1') and exists (select 1 from public.children where id = :'hana')
            and (select role = 'owner' from public.memberships where family_id = :'fh1' and user_id = :'H2')
            and not exists (select 1 from public.families where id = :'fh2'),
            'R15 deux familles, deux décisions : transfert ici, suppression là (jamais l''une pour l''autre)');

-- R16-R23 — Âge : 15 ans pile, 18 ans avant la passe, fin de supervision définitive, notes.
select t.act3(:'P1', false, 'aal1'); set role authenticated;
select (public.create_family('MAJORITE'))->>'id' as pf \gset
select (public.child_create(:'pf', 'Kim', (current_date - interval '17 years')::date, :'ATT'::jsonb))->>'id' as kim \gset
select (public.child_create(:'pf', 'Lou', (current_date - interval '17 years')::date, :'ATT'::jsonb))->>'id' as lou \gset
select (public.child_create(:'pf', 'Max', (current_date - interval '15 years')::date, :'ATT'::jsonb))->>'id' as mx \gset
select (public.child_create(:'pf', 'Noa', (current_date - interval '8 years')::date, :'ATT'::jsonb))->>'id' as noa \gset
select (public.pairing_start(:'pf', :'kim'))->>'code' as code_kim \gset
select (public.pairing_start(:'pf', :'mx'))->>'code' as code_mx \gset
select (public.pairing_start(:'pf', :'noa'))->>'code' as code_noa \gset
reset role;
select t.act(:'DV1', true); set role authenticated;
select (public.pairing_complete(:'code_kim', '{"platform":"android"}'))->>'device_id' as dev_kim \gset
reset role;
select t.act(:'DV2', true); set role authenticated;
select (public.pairing_complete(:'code_mx', '{"platform":"android"}'))->>'device_id' as dev_mx \gset
select t.ok((public.child_record_assent(true))->>'basis' = 'child_consent', 'R16 15 ans PILE : consentement propre (majorité numérique)');
reset role;
select t.act(:'DV3', true); set role authenticated;
select (public.pairing_complete(:'code_noa', '{"platform":"android"}'))->>'device_id' as dev_noa \gset
reset role;
select t.ok(:'dev_kim' <> '' and :'dev_mx' <> '' and :'dev_noa' <> '', 'R16 témoin : trois appareils appairés');
select t.act3(:'P1', false, 'aal1'); set role authenticated;
select (public.pairing_start(:'pf', :'kim'))->>'code' as code_kim2 \gset
reset role;

-- 18 ans aujourd'hui, passe quotidienne PAS encore exécutée : l'appairage est déjà refusé.
alter table public.children disable trigger user;
update public.children set birth_date = (app.today() - interval '18 years')::date where id in (:'lou', :'kim');
alter table public.children enable trigger user;
select t.act3(:'P1', false, 'aal1'); set role authenticated;
select t.err(format('select public.pairing_start(%L, %L)', :'pf', :'lou'), 'supervision_ended', 'R17 18 ans avant la passe quotidienne : nouvel appairage déjà refusé');
reset role;

select set_config('request.jwt.claims', '', false) \g /dev/null
select app.run_age_maintenance() \g /dev/null
select t.ok((select supervision_ended_at is not null from public.children where id = :'kim')
            and not exists (select 1 from public.pairing_codes where child_id = :'kim' and consumed_at is null and expires_at > now()),
            'R18 fin de supervision : un code d''appairage en attente est expiré');
-- W12 — Fin d'appareil « majority » (LOT 13d : app.device_endings) écrite avant la
-- révocation ; l'appareil la lit par device_supervision_state.
select t.ok((select reason = 'majority' from app.device_endings where device_id = :'dev_kim'),
            'W12 18 ans : fin d''appareil tracée avec la raison « majority » (pas « parent_removed »)');
select t.act(:'DV1', true); set role authenticated;
select public.device_supervision_state(:'dev_kim') as w12_state \gset
reset role;
-- Raison du CONTRAT 13d (DeviceCheck.REMOVAL_REASONS de l'application installée) :
-- sinon repli « révoqué », statut de propriétaire GARDÉ sur le téléphone d'un majeur.
select t.ok((:'w12_state'::jsonb) ->> 'state' = 'removed'
            and (:'w12_state'::jsonb) ->> 'reason' in ('parent_removed', 'erased'),
            'W12 l''appareil lit un retrait CONFIRMÉ avec une raison connue de l''application installée (statut rendu)');
select t.ok(:'w12_state'::jsonb = '{"state": "removed", "reason": "parent_removed", "cause": "majority"}'::jsonb,
            'W12 la vraie cause est transmise à part : {"state":"removed","reason":"parent_removed","cause":"majority"}');
select t.act3(:'P1', false, 'aal1'); set role authenticated;
select t.err(format('update public.children set supervision_ended_at = null where id = %L', :'kim'), 'serveur',
             'R19 un parent ne LÈVE pas la fin de supervision');
reset role;
select t.ok((select supervision_ended_at is not null from public.children where id = :'kim'), 'R19 la fin de supervision reste posée');

-- Notes d'âge : cloisonnement entre enfants (appareils).
select t.act(:'DV2', true); set role authenticated;
select t.ok((select count(*) >= 1 and bool_and(child_id = :'mx'::uuid) from public.child_notices), 'R20 l''appareil de Max lit SES notes (15 ans)');
reset role;
select t.act(:'DV3', true); set role authenticated;
select t.ok((select count(*) = 0 from public.child_notices), 'R20 l''appareil de Noa ne lit AUCUNE note de son frère / sa sœur');
reset role;

-- Bien-être : jamais pour un jeune enfant, y compris par UPDATE d'une ligne existante.
select t.act3(:'P1', false, 'aal1'); set role authenticated;
insert into public.safety_settings (family_id, child_id, analysis_enabled) values (:'pf', :'noa', false);
select t.err(format('update public.safety_settings set analysis_enabled = true where child_id = %L', :'noa'),
             'wellbeing_not_allowed_for_profile', 'R21 bien-être : activation par UPDATE refusée pour un « jeune enfant »');
reset role;

-- Valeurs par défaut de la TABLE location_settings (écriture partielle d'un autre écran).
delete from public.location_settings where child_id = :'noa';
insert into public.location_settings (family_id, child_id) values (:'pf', :'noa');
select t.ok((select not enabled and mode = 'off' and not geofence_alerts_enabled from public.location_settings where child_id = :'noa'),
            'R22 valeurs par défaut de la table : position et alertes de zones désactivées');

-- R23 — Conservation : bornes « pas avant » + codes de secours des comptes ACTIFS conservés.
alter table public.children disable trigger user;
update public.children set supervision_ended_at = now() - interval '89 days' where id = :'kim';
alter table public.children enable trigger user;
update public.family_invitations set expires_at = now() - interval '29 days'
 where family_id = :'fa' and email = 'a1@exemple.fr' and revoked_at is null;
select app.run_data_retention() as ret \gset
select t.ok(exists (select 1 from public.children where id = :'kim'), 'R23 majeur : profil conservé à J+89 (effacement à 90 jours, pas avant)');
select t.ok(exists (select 1 from public.family_invitations where family_id = :'fa' and email = 'a1@exemple.fr'),
            'R23 invitation expirée depuis 29 jours : conservée (purge à 30 jours)');
select t.ok((select count(*) = 8 from app.mfa_recovery_codes where user_id = :'U4'),
            'R23 la purge ne détruit pas les codes de secours d''un compte dont la double authentification est active');

-- R32 — Purge des bonus échus et des demandes traitées (revue d'intégration) : le
-- journal n'écrit pas « bonus retiré » / « bonus modifié » pour une donnée échue.
insert into public.requests (family_id, child_id, kind, status, decided_at, created_at)
  values (:'pf', :'noa', 'extra_time', 'approved', now() - interval '200 days', now() - interval '200 days')
  returning id as rq_old \gset
insert into public.time_grants (family_id, child_id, grant_date, bonus_minutes)
  values (:'pf', :'noa', (now() - interval '200 days')::date, 15) returning id as tg_old \gset
insert into public.time_grants (family_id, child_id, grant_date, bonus_minutes, request_id)
  values (:'pf', :'noa', current_date, 10, :'rq_old') returning id as tg_keep \gset
select app.run_data_retention() \g /dev/null
select t.ok(not exists (select 1 from public.time_grants where id = :'tg_old')
            and not exists (select 1 from public.requests where id = :'rq_old'),
            'R32 bonus et demande traitée de plus de 180 jours purgés');
select t.ok(not exists (select 1 from public.audit_log where target_id = :'tg_old' and action = 'time_grants.delete'),
            'R32 la purge n''écrit pas « bonus retiré » au journal');
select t.ok((select request_id is null from public.time_grants where id = :'tg_keep'),
            'R32 demande purgée : le bonus encore valable perd seulement son lien');
select t.ok(not exists (select 1 from public.audit_log where target_id = :'tg_keep' and action = 'time_grants.update'),
            'R32 … sans entrée « bonus modifié » (action référentielle)');
select t.ok(coalesce(current_setting('app.retention_purge', true), '') = '',
            'R32 le marqueur de purge est levé après la purge');
select t.act3(:'P1', false, 'aal1'); set role authenticated;
delete from public.time_grants where id = :'tg_keep';
reset role;
select t.ok(exists (select 1 from public.audit_log where target_id = :'tg_keep' and action = 'time_grants.delete'),
            'R32 un bonus retiré par un parent reste au journal');

-- R24 — assert_adult : session anonyme SANS claim is_anonymous (auth.users fait foi).
select set_config('request.jwt.claims', jsonb_build_object('sub', :'AN', 'role', 'authenticated', 'aal', 'aal1')::text, false) \g /dev/null
set role authenticated;
select t.err($$select public.account_deletion_preview()$$, 'adult_account_required', 'R24 session anonyme sans claim : refusée par assert_adult');
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null

-- R25 — Passe d'âge : un enfant en erreur n'empêche pas l'arrêt à 18 ans des autres.
create or replace function t.boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$;
select t.act3(:'P1', false, 'aal1'); set role authenticated;
select (public.child_create(:'pf', 'Err', (current_date - interval '17 years')::date, :'ATT'::jsonb))->>'id' as cerr \gset
select (public.child_create(:'pf', 'Ado', (current_date - interval '17 years')::date, :'ATT'::jsonb))->>'id' as cado \gset
reset role;
alter table public.children disable trigger user;
update public.children set birth_date = (app.today() - interval '18 years' + interval '10 days')::date where id = :'cerr';
update public.children set birth_date = (app.today() - interval '18 years')::date where id = :'cado';
alter table public.children enable trigger user;
create trigger t_boom before insert on public.child_notices
  for each row when (new.child_id = :'cerr'::uuid) execute function t.boom();
select set_config('request.jwt.claims', '', false) \g /dev/null
select app.run_age_maintenance() as m25 \gset
drop trigger t_boom on public.child_notices;
select t.ok((:'m25'::jsonb ->> 'errors')::int >= 1
            and (select supervision_ended_at is not null from public.children where id = :'cado'),
            'R25 un enfant en erreur est compté, la supervision d''un autre s''arrête quand même à 18 ans');

-- R26 — Invitation : empreinte SALÉE (un code intercepté en base ne se retrouve pas par simple SHA-256).
select code_hash as h6 from public.family_invitations where id = (:'inv6'::jsonb ->> 'invitation_id')::uuid \gset
select t.ok(:'h6' <> encode(extensions.digest('invite:' || (:'inv6'::jsonb ->> 'code'), 'sha256'), 'hex')
            and :'h6' <> encode(extensions.digest(:'inv6'::jsonb ->> 'code', 'sha256'), 'hex')
            and :'h6' ~ '^[0-9a-f]{64}$',
            'R26 empreinte du code d''invitation salée (sel de la base), pas un SHA-256 nu');

-- R27 — Rectification du profil : le journal liste les champs, JAMAIS leurs valeurs.
select t.ok(exists (select 1 from public.audit_log where action = 'child.profile_updated' and subject_child_id = :'victor')
            and not exists (select 1 from public.audit_log where action = 'child.profile_updated' and subject_child_id = :'victor'
                            and (detail ? 'values' or detail::text like '%Victor%' or detail::text ~ '[0-9]{4}-[0-9]{2}-[0-9]{2}')),
            'R27 rectification journalisée sans prénom ni date de naissance');

-- R28 — Tranches d'âge côté SERVEUR, aux bornes exactes.
select t.ok(app.age_profile_for((app.today() - interval '11 years' + interval '1 day')::date) = 'young_child'
            and app.age_profile_for((app.today() - interval '11 years')::date) = 'preteen'
            and app.age_profile_for((app.today() - interval '15 years' + interval '1 day')::date) = 'preteen'
            and app.age_profile_for((app.today() - interval '15 years')::date) = 'teen',
            'R28 bornes serveur : 10 ans 364 j / 11 ans / 14 ans 364 j / 15 ans');

-- R29 — Pagination du journal par curseur (created_at, id) : plusieurs entrées au
-- MÊME instant, aucune sautée ni répétée (adultes et appareil de l'enfant).
select set_config('request.jwt.claims', '', false) \g /dev/null
insert into public.audit_log (family_id, action, subject_child_id, created_at)
select :'pf', 'test.page', :'mx', timestamptz '2026-11-30 12:00:00+00' from generate_series(1, 5);
select t.act3(:'P1', false, 'aal1'); set role authenticated;
select public.family_audit_log(:'pf', 2, null, :'mx') as pg1 \gset
select (:'pg1'::jsonb -> 1 ->> 'created_at') as c1, (:'pg1'::jsonb -> 1 ->> 'id') as i1 \gset
select public.family_audit_log(:'pf', 200, :'c1'::timestamptz, :'mx', :'i1'::uuid) as pg2 \gset
select t.ok((select count(*) = count(distinct e ->> 'id')
                    and count(*) = (select count(*) from public.audit_log where subject_child_id = :'mx'::uuid)
             from (select jsonb_array_elements(:'pg1'::jsonb) e union all select jsonb_array_elements(:'pg2'::jsonb)) x),
            'R29 journal des adultes : deux pages = toutes les entrées, sans doublon, même à instant égal');
reset role;
select t.act(:'DV2', true); set role authenticated;
select public.child_audit_log(3) as cp1 \gset
select (:'cp1'::jsonb -> 2 ->> 'created_at') as cc1, (:'cp1'::jsonb -> 2 ->> 'id') as ci1 \gset
select public.child_audit_log(200, :'cc1'::timestamptz, :'ci1'::uuid) as cp2 \gset
select t.ok((select count(*) = count(distinct e ->> 'id') and count(*) >= 5
             from (select jsonb_array_elements(:'cp1'::jsonb) e union all select jsonb_array_elements(:'cp2'::jsonb)) x),
            'R29 journal de l''enfant : pagination par curseur sans doublon');
reset role;

-- R30 — Garde de cohérence (F1) DANS une même famille : l'appareil d'un frère ou
-- d'une sœur ne peut pas être rattaché à la demande d'un autre enfant.
select t.act3(:'P1', false, 'aal1'); set role authenticated;
select t.err(format('insert into public.requests (family_id, child_id, device_id, kind) values (%L, %L, %L, %L)',
                    :'pf', :'mx', :'dev_noa', 'extra_time'),
             'family_mismatch', 'R30 demande de Max rattachée à l''appareil de Noa : refusée');
reset role;

-- R31 — Plannings : modification et suppression journalisées (pas seulement la création).
select t.act3(:'P1', false, 'aal1'); set role authenticated;
insert into public.schedules (family_id, name, kind) values (:'pf', 'Devoirs', 'downtime') returning id as sch31 \gset
update public.schedules set name = 'Devoirs du soir' where id = :'sch31';
delete from public.schedules where id = :'sch31';
reset role;
select t.ok((select count(distinct action) = 3 from public.audit_log
             where family_id = :'pf' and target_id = :'sch31'::uuid
               and action in ('schedules.insert', 'schedules.update', 'schedules.delete')),
            'R31 planning créé, modifié puis supprimé : trois entrées au journal');

-- =============================================================================
-- Revue de l'orchestration, tour 1 (W5, W8, W14). Données fictives.
-- =============================================================================
\set W1 'ffffffff-0000-0000-0000-000000000021'
\set W2 'ffffffff-0000-0000-0000-000000000022'
\set W3 'ffffffff-0000-0000-0000-000000000023'
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
insert into auth.users (id, email, is_anonymous) values
  (:'W1', 'w1@exemple.fr', false), (:'W2', 'w2@exemple.fr', false), (:'W3', 'w3@exemple.fr', false);

-- W14 — Créer une famille exige le second facteur (comme l'appairage).
insert into auth.mfa_factors (user_id, status) values (:'W1', 'verified');
select t.act3(:'W1', false, 'aal1'); set role authenticated;
select t.err($$select public.create_family('MOT DE PASSE VOLÉ')$$, 'mfa_required',
             'W14 jeton aal1 d''un compte à double authentification : création de famille refusée');
reset role;
select t.ok(not exists (select 1 from public.families f join public.memberships m on m.family_id = f.id where m.user_id = :'W1'),
            'W14 … aucune famille créée');
select t.act3(:'W1', false, 'aal2'); set role authenticated;
select t.ok((public.create_family('FAMILLE W1'))->>'id' is not null, 'W14 au niveau aal2 : création permise');
reset role;

-- W8 (relecture) — Activée AVANT d'avoir une famille, puis désactivée : tracée.
\set W4b 'ffffffff-0000-0000-0000-000000000024'
insert into auth.users (id, email, is_anonymous) values (:'W4b', 'w4b@exemple.fr', false);
insert into auth.mfa_factors (user_id, status) values (:'W4b', 'verified');
select t.act3(:'W4b', false, 'aal2'); set role authenticated;
select t.ok((public.account_mfa_changed())->>'logged' = 'false', 'W8 activation sans famille : état retenu, rien d''écrit (pas de famille)');
select (public.create_family('FAMILLE W4b'))->>'id' as fw4b \gset
reset role;
delete from auth.mfa_factors where user_id = :'W4b';
select t.act3(:'W4b', false, 'aal1'); set role authenticated;
select t.ok((public.account_mfa_changed())->>'logged' = 'true', 'W8 désactivation ensuite : tracée (l''état d''avant la famille est connu)');
reset role;
select t.ok(exists (select 1 from public.audit_log where family_id = :'fw4b' and action = 'account.mfa_disabled' and actor_id = :'W4b'),
            'W8 … dans le journal de la famille créée entre-temps');

-- W8 — Activation / désactivation de la double authentification tracées (état réel lu).
select t.act3(:'W2', false, 'aal1'); set role authenticated;
select (public.create_family('FAMILLE W2'))->>'id' as fw2 \gset
select t.ok((public.account_mfa_changed())->>'logged' = 'false', 'W8 jamais activée : rien à tracer');
reset role;
insert into auth.mfa_factors (user_id, status) values (:'W2', 'verified');
select t.act3(:'W2', false, 'aal2'); set role authenticated;
select t.ok((public.account_mfa_changed())->>'logged' = 'true', 'W8 activation tracée');
select t.ok((public.account_mfa_changed())->>'logged' = 'false', 'W8 rappel sans changement : pas de doublon');
reset role;
delete from auth.mfa_factors where user_id = :'W2';
select t.act3(:'W2', false, 'aal1'); set role authenticated;
select t.ok((public.account_mfa_changed())->>'logged' = 'true', 'W8 désactivation tracée');
reset role;
select t.ok((select array_agg(action order by created_at, id) = array['account.mfa_enabled', 'account.mfa_disabled']
             from public.audit_log where family_id = :'fw2' and action like 'account.mfa_%abled'),
            'W8 journal : activée puis désactivée, par l''adulte lui-même');

-- W5 — Réglages sensibles d'avant le LOT 15 : mis en cohérence UNE fois.
select t.act3(:'W3', false, 'aal1'); set role authenticated;
select (public.create_family('FAMILLE W3'))->>'id' as fw3 \gset
select (public.child_create(:'fw3', 'Yan', (current_date - interval '8 years')::date, :'ATT'::jsonb))->>'id' as jy \gset
select (public.child_create(:'fw3', 'Tess', (current_date - interval '16 years')::date, :'ATT'::jsonb))->>'id' as jt \gset
reset role;
-- État hérité (écrit avant les gardes du LOT 15) : déclencheurs coupés le temps de le poser.
alter table public.filter_policy disable trigger user;
alter table public.safety_settings disable trigger user;
update public.filter_policy set log_allowed = true where child_id in (:'jy', :'jt');
insert into public.safety_settings (family_id, child_id, analysis_enabled) values (:'fw3', :'jy', true), (:'fw3', :'jt', true)
  on conflict (child_id) do update set analysis_enabled = true;
alter table public.filter_policy enable trigger user;
alter table public.safety_settings enable trigger user;
-- Jeune enfant en suivi régulier de la position (permis à tout âge), sans accord.
alter table public.location_settings disable trigger user;
update public.location_settings set enabled = true, mode = 'periodic' where child_id = :'jy';
alter table public.location_settings enable trigger user;
delete from public.consents where child_id = :'jy' and purpose = 'location_tracking';
-- Enfant de 13 ans dont la tranche STOCKÉE est restée « jeune enfant » (recalcul
-- à la première passe quotidienne seulement), journal complet actif.
select t.act3(:'W3', false, 'aal1'); set role authenticated;
select (public.child_create(:'fw3', 'Ugo', (current_date - interval '13 years')::date, :'ATT'::jsonb))->>'id' as ju \gset
reset role;
alter table public.children disable trigger user;
update public.children set age_profile = 'young_child' where id = :'ju';
alter table public.children enable trigger user;
alter table public.filter_policy disable trigger user;
update public.filter_policy set log_allowed = true where child_id = :'ju';
alter table public.filter_policy enable trigger user;
select t.ok(not exists (select 1 from public.consents where child_id = :'jt' and purpose in ('full_web_history', 'wellbeing_analysis')),
            'W5 (avant) ado avec fonctions sensibles actives sans accord inscrit');
delete from app.lot15_markers where name = 'sensitive_reconcile';
select app.lot15_reconcile_once() as rc1 \gset
select t.ok((:'rc1'::jsonb ->> 'children_reconciled')::int >= 1
            and (select not log_allowed from public.filter_policy where child_id = :'jy')
            and (select not analysis_enabled from public.safety_settings where child_id = :'jy'),
            'W5 jeune enfant : journal complet et analyse de bien-être coupés');
select t.ok(exists (select 1 from public.audit_log where action = 'child.sensitive_reconciled' and subject_child_id = :'jy')
            and exists (select 1 from public.child_notices where child_id = :'jy' and kind = 'settings_reconciled')
            and exists (select 1 from public.consents where child_id = :'jy' and purpose = 'full_web_history' and not granted),
            'W5 … tracé au journal, retrait d''accord inscrit, note au parent');
select t.ok((select count(*) = 2 from public.consents where child_id = :'jt' and source = 'legacy' and granted
               and version = 'legacy' and purpose in ('full_web_history', 'wellbeing_analysis'))
            and (select log_allowed from public.filter_policy where child_id = :'jt'),
            'W5 ado : réglages inchangés, accords « legacy » (version « legacy ») inscrits pour que le registre dise vrai');
select t.ok(exists (select 1 from public.consents where child_id = :'jy' and purpose = 'location_tracking' and source = 'legacy' and granted)
            and (select mode = 'periodic' from public.location_settings where child_id = :'jy'),
            'W5 jeune enfant en suivi régulier : accord « legacy » inscrit, réglage inchangé');
select t.ok((select array_agg(granted order by created_at, id) = array[true, false] from public.consents
             where child_id = :'jy' and purpose = 'full_web_history'),
            'W5 coupure : un accord « legacy » PUIS le retrait (jamais un retrait sans accord)');
select t.ok((select log_allowed from public.filter_policy where child_id = :'ju')
            and not exists (select 1 from public.child_notices where child_id = :'ju' and kind = 'settings_reconciled'),
            'W5 13 ans avec tranche stockée périmée : rien n''est coupé (tranche effective d''après la date de naissance)');
select app.reconcile_sensitive_settings() \g /dev/null
select t.ok((select count(*) = 1 from public.child_notices where child_id = :'jy' and kind = 'settings_reconciled')
            and (select count(*) = 2 from public.consents where child_id = :'jt' and source = 'legacy')
            and (select count(*) = 3 from public.consents where child_id = :'jy' and source = 'legacy'),
            'W5 la mise en cohérence est sans doublon si on la relance');
alter table public.filter_policy disable trigger user;
update public.filter_policy set log_allowed = true where child_id = :'jy';
alter table public.filter_policy enable trigger user;
select t.ok((app.lot15_reconcile_once())->>'skipped' = 'true'
            and (select log_allowed from public.filter_policy where child_id = :'jy'),
            'W5 rejouer la migration ne refait rien (marqueur)');
alter table public.filter_policy disable trigger user;
update public.filter_policy set log_allowed = false where child_id = :'jy';
alter table public.filter_policy enable trigger user;

-- W11 — Cloisonnement entre enfants : l'appareil de Max ne lit ni le profil
-- (date de naissance) ni les appareils de Noa ; sans appartenance, plus rien.
select t.act(:'DV2', true); set role authenticated;
select t.ok((select count(*) = 1 and bool_and(id = :'mx'::uuid) from public.children),
            'W11 l''appareil de Max lit SON profil, pas celui de son frère ou sa sœur');
select t.ok((select count(*) >= 1 and bool_and(child_id = :'mx'::uuid) from public.devices),
            'W11 … et seulement les appareils de Max');
reset role;
select t.act3(:'P1', false, 'aal1'); set role authenticated;
select t.ok((select count(*) >= 4 from public.children where family_id = :'pf')
            and (select count(*) >= 3 from public.devices where family_id = :'pf'),
            'W11 le parent voit toujours tous les enfants et appareils de la famille');
reset role;
delete from public.memberships where user_id = :'DV3';
select t.act(:'DV3', true); set role authenticated;
select t.ok((select count(*) = 0 from public.children) and (select count(*) = 0 from public.devices),
            'W11 appareil dont l''appartenance a été retirée (sans révocation) : ne voit plus rien');
reset role;

-- W3 — Aide t.child_ready (tests des autres lots) : un enfant créé par INSERT
-- direct, sans date ni attestation, devient appairable.
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
insert into public.children (family_id, display_name, age_profile) values (:'fw3', 'Direct', 'preteen') returning id as cdirect \gset
select t.child_ready(:'cdirect', 12);
select t.child_ready(:'cdirect');
select t.ok((select birth_date is not null and age_profile = 'preteen' from public.children where id = :'cdirect')
            and app.has_parental_attestation(:'cdirect')
            and (select count(*) = 2 from public.consents where child_id = :'cdirect'),
            'W3 t.child_ready : date de naissance (tranche calculée par le serveur) et attestation, sans doublon');
select t.act3(:'W3', false, 'aal1'); set role authenticated;
select t.ok((public.pairing_start(:'fw3', :'cdirect'))->>'code' is not null, 'W3 … et l''enfant est appairable');
reset role;

-- Les aides de test restent actives pour les fichiers suivants (autre session).
select t.ok((select count(*) = 2 from pg_trigger where tgname in ('trg_t_auto_attest', 'a_t_auto_birth') and tgenabled = 'O'),
            'W3 déclencheurs de test du LOT 12 toujours présents et actifs pour les tests des autres lots');

-- Rejeu de 0047 sur une base qui avait l'ANCIENNE liste de types de notes : la
-- contrainte est mise à jour (sinon 0052 échouerait en écrivant settings_reconciled).
alter table public.child_notices drop constraint child_notices_kind_check;
alter table public.child_notices add constraint child_notices_kind_check
  check (kind in ('profile_changed', 'age_15', 'majority_soon', 'majority_reached', 'location_review')) not valid;
\ir ../migrations/0047_l15_profil_age.sql
select t.ok(pg_get_constraintdef((select oid from pg_constraint where conname = 'child_notices_kind_check')) like '%settings_reconciled%',
            'Rejeu de 0047 : la liste des types de notes est mise à jour');
