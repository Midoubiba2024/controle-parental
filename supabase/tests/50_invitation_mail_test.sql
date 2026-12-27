-- =============================================================================
-- Essais de 0110 — e-mail d'invitation automatique (observation n° 19 du parent).
--
-- pg_net est bouchonné (stubs.sql) : les requêtes sont seulement ENREGISTRÉES, rien ne
-- sort du banc ; ce fichier écrit lui-même les réponses de la fonction invite-mail dans
-- net._http_response. Vérifié ici :
--   M0  migration : tables privées, fonctions fermées, livré dormant ;
--   M1  dormant : la réponse garde ses champs, rien n'est posté, rien n'est écrit ;
--   M2  mise en service : adresse https exigée, sonde signée, rotation du secret,
--       fonction sans les secrets de la boîte d'envoi (le code ne quitte pas la base) ;
--   M3  envoi : destinataire et texte fixés par le serveur, signature, aucune trace du
--       code ni de l'adresse dans le suivi, « envoyé » relu par l'application parent ;
--   M4  échecs : état propre « non envoyé », jamais de texte libre gardé ;
--   M5  invitant sans nom affiché : son adresse ;
--   M6  plafonds : 3 par adresse (toutes familles), 10 par famille, plafond du service ;
--   M7  droits : propriétaire seulement, jamais un appareil, jamais sans compte ;
--   M8  une panne de l'e-mail n'empêche jamais l'invitation ;
--   M9  coupé ; M10 purge après 24 h.
-- Lancé par run.sh après les autres fichiers (aides t.ok / t.err / t.act3 / t.leftovers
-- déjà créées). Famille « DURAND 50 », adresses *-50@exemple.fr (fictives), UUID
-- 50000000-0000-0000-0000-0000000000NN. Tout ce que ce fichier crée est supprimé à la
-- fin, sauf les requêtes enregistrées : run.sh rejoue la dernière invitation de « Maman »
-- dans la fonction (contrat de signature base ↔ fonction).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PO '50000000-0000-0000-0000-000000000001'
\set PP '50000000-0000-0000-0000-000000000002'
\set PX '50000000-0000-0000-0000-000000000003'
\set AL '50000000-0000-0000-0000-000000000004'
\set FN  'https://fonctions.exemple.invalid/functions/v1/invite-mail'
\set APP 'https://exemple.github.io/application-parent/'
\set CODE '^[0-9A-HJKMNP-TV-Z]{10}$'

-- Requêtes postées vers la fonction invite-mail (corps JSON), dans l'ordre.
create or replace function t.mail_posts()
returns table (id bigint, corps jsonb) language sql as $$
  select q.id, convert_from(q.body, 'UTF8')::jsonb
    from net.http_request_queue q
   where q.url = 'https://fonctions.exemple.invalid/functions/v1/invite-mail'
   order by q.id;
$$;
create or replace function t.mail_count(p_kind text)
returns bigint language sql as $$
  select count(*) from t.mail_posts() p where p.corps ->> 'kind' = p_kind;
$$;
-- Dernière requête d'un type, avec son numéro pg_net (« request_id »).
create or replace function t.mail_last(p_kind text)
returns jsonb language sql as $$
  select p.corps || jsonb_build_object('request_id', p.id)
    from t.mail_posts() p where p.corps ->> 'kind' = p_kind order by p.id desc limit 1;
$$;
-- Signature attendue (même chaîne que la fonction invite-mail).
create or replace function t.mail_sig_ok(j jsonb)
returns boolean language sql as $$
  select (j ->> 'sig') = encode(extensions.hmac(
           concat_ws(E'\n', 'invite-mail-v1', j ->> 'ts', j ->> 'id', j ->> 'kind', j ->> 'to', j ->> 'payload'),
           (select hmac_secret from app.invite_mail_config), 'sha256'), 'hex');
$$;
-- Réponse simulée de la fonction à la dernière requête d'un type.
create or replace function t.mail_respond(p_kind text, p_status integer, p_content text, p_timed_out boolean default false)
returns void language sql as $$
  insert into net._http_response (id, status_code, content_type, content, timed_out)
  values ((t.mail_last(p_kind) ->> 'request_id')::bigint, p_status, 'application/json', p_content, p_timed_out);
$$;
-- Invitations en cours annulées (5 au plus par famille) : la place est rendue.
create or replace function t.mail_place()
returns void language sql as $$
  update public.family_invitations set revoked_at = now()
   where created_by in ('50000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000003')
     and revoked_at is null and consumed_at is null;
$$;
grant execute on all functions in schema t to public;

insert into auth.users (id, email, is_anonymous) values
  (:'PO', 'parent-50@exemple.fr', false), (:'PP', 'coparent-50@exemple.fr', false), (:'PX', 'voisin-50@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true);

select t.act3(:'PO', false, 'aal1') \g /dev/null
set role authenticated;
select (public.create_family('DURAND 50'))->>'id' as f \gset
select public.family_member_set_name(:'f', 'Maman') \g /dev/null
reset role;
insert into public.memberships (family_id, user_id, role) values (:'f', :'PP', 'parent');
select t.act3(:'PX', false, 'aal1') \g /dev/null
set role authenticated;
select (public.create_family('DURAND 50 bis'))->>'id' as f2 \gset
reset role;

-- =============================================================================
-- M0 — Migration : tables privées, fonctions fermées, livré dormant
-- =============================================================================
select t.ok((select c.relrowsecurity from pg_class c where c.oid = 'app.invite_mail_config'::regclass)
        and (select c.relrowsecurity from pg_class c where c.oid = 'app.invitation_mails'::regclass)
        and not has_table_privilege('authenticated', 'app.invite_mail_config', 'select')
        and not has_table_privilege('anon', 'app.invite_mail_config', 'select')
        and not has_table_privilege('authenticated', 'app.invitation_mails', 'select')
        and not has_table_privilege('anon', 'app.invitation_mails', 'select'),
  '50 M0 configuration et suivi : RLS activée, aucun droit pour un client');
select t.ok((select count(*) = 9 and bool_and(p.prosecdef and p.proconfig @> array['search_path=""'])
               from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where (n.nspname = 'app' and p.proname in ('invite_mail_ready', 'invite_mail_post', 'invite_mail_probe',
                       'invite_mail_send', 'invite_mail_collect', 'invite_mail_configure', 'invite_mail_rotate_secret'))
                 or (n.nspname = 'public' and p.proname in ('family_invite_create', 'family_invite_mail_status'))),
  '50 M0 neuf fonctions SECURITY DEFINER, search_path vide');
select t.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                         where n.nspname = 'app' and p.proname like 'invite\_mail\_%'
                           and (has_function_privilege('public', p.oid, 'execute')
                             or has_function_privilege('anon', p.oid, 'execute')
                             or has_function_privilege('authenticated', p.oid, 'execute')))
        and (select count(*) = 8 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'app' and p.proname like 'invite\_mail\_%'),
  '50 M0 les huit fonctions privées ne sont exécutables par aucun client');
select t.ok(not has_function_privilege('public', 'public.family_invite_mail_status(uuid)', 'execute')
        and not has_function_privilege('anon', 'public.family_invite_mail_status(uuid)', 'execute')
        and has_function_privilege('authenticated', 'public.family_invite_mail_status(uuid)', 'execute')
        and not has_function_privilege('public', 'public.family_invite_create(uuid, text, text)', 'execute')
        and not has_function_privilege('anon', 'public.family_invite_create(uuid, text, text)', 'execute')
        and has_function_privilege('authenticated', 'public.family_invite_create(uuid, text, text)', 'execute'),
  '50 M0 création et état de l''e-mail : comptes connectés seulement, jamais anon ni public');
select t.ok((select char_length(hmac_secret) >= 32 and function_url is null and app_url is null
                    and not smtp_ready and enabled
                    and (address_daily_cap, family_daily_cap, project_daily_cap) = (3, 10, 50)
               from app.invite_mail_config)
        and not app.invite_mail_ready(),
  '50 M0 livré dormant : secret de signature créé, aucune adresse de fonction, plafonds 3 / 10 / 50');
select t.ok((select relation = 'app.invitation_mails' and ts_expr = 'created_at' and keep = interval '1 day' and condition is null
               from app.retention_rules where name = 'invitation_mails'),
  '50 M0 règle de purge inscrite : suivi gardé 24 heures');

-- =============================================================================
-- M1 — Dormant : comme avant, plus un champ « mail »
-- =============================================================================
select t.act3(:'PO', false, 'aal1') \g /dev/null
set role authenticated;
select public.family_invite_create(:'f', ' Invite1-50@Exemple.fr ') as i1 \gset
select public.family_invite_mail_status((:'i1'::jsonb ->> 'invitation_id')::uuid) as s1 \gset
reset role;
select t.ok(:'i1'::jsonb ?& array['invitation_id', 'code', 'code_display', 'expires_at', 'role', 'email', 'mail']
        and (select count(*) = 7 from jsonb_object_keys(:'i1'::jsonb))
        and :'i1'::jsonb ->> 'email' = 'invite1-50@exemple.fr' and :'i1'::jsonb ->> 'role' = 'parent'
        and (:'i1'::jsonb ->> 'code') ~ :'CODE'
        and :'i1'::jsonb ->> 'code_display' = left(:'i1'::jsonb ->> 'code', 5) || '-' || right(:'i1'::jsonb ->> 'code', 5),
  '50 M1 la réponse garde ses six champs (anciens appelants intacts), plus « mail »');
select t.ok(:'i1'::jsonb -> 'mail' = '{"status": "not_configured"}'::jsonb and :'s1'::jsonb = '{"status": "none"}'::jsonb
        and (select count(*) = 0 from t.mail_posts())
        and (select count(*) = 0 from app.invitation_mails),
  '50 M1 dormant : rien n''est posté, rien n''est écrit, l''état dit « aucun e-mail »');

-- =============================================================================
-- M2 — Mise en service
-- =============================================================================
select t.err($$select app.invite_mail_configure('http://fonctions.exemple.invalid/functions/v1/invite-mail', 'https://exemple.github.io/application-parent/')$$,
             'adresse de la fonction invalide', '50 M2 adresse de la fonction : https exigé');
select t.err($$select app.invite_mail_configure('https://fonctions.exemple.invalid/functions/v1/invite-mail', 'https://exemple.github.io/application-parent/#ailleurs')$$,
             'application parent invalide', '50 M2 adresse de l''application parent : ni « # » ni « ? »');
select t.err($$select app.invite_mail_configure('https://fonctions.exemple.invalid/functions/v1/invite-mail', null)$$,
             'application parent invalide', '50 M2 adresse de l''application parent : exigée');
select t.ok((select function_url is null from app.invite_mail_config) and (select count(*) = 0 from t.mail_posts()),
  '50 M2 une configuration refusée ne change rien');

select app.invite_mail_configure(:'FN', :'APP') \g /dev/null
select t.mail_last('status') as sonde \gset
select t.ok(t.mail_count('status') = 1 and t.mail_count('invite') = 0
        and :'sonde'::jsonb ->> 'to' = '' and :'sonde'::jsonb ->> 'payload' = '{}'
        and t.mail_sig_ok(:'sonde'::jsonb) and not app.invite_mail_ready(),
  '50 M2 configuration : une sonde signée part ; rien n''est prêt tant que la fonction n''a pas répondu');

select app.invite_mail_rotate_secret() as secret2 \gset
select t.ok(:'secret2' ~ '^[0-9a-f]{64}$' and not t.mail_sig_ok(:'sonde'::jsonb)
        and (select hmac_secret = :'secret2' from app.invite_mail_config),
  '50 M2 rotation : nouveau secret, une requête signée avec l''ancien ne vaut plus');

-- La fonction répond qu'elle n'a pas les secrets de la boîte d'envoi.
select t.mail_respond('status', 200, '{"outcome":"status","smtp":false}') \g /dev/null
set role authenticated;
select public.family_invite_create(:'f', 'invite1-50@exemple.fr') as i2 \gset
reset role;
select t.ok(:'i2'::jsonb -> 'mail' = '{"status": "not_configured"}'::jsonb
        and t.mail_count('invite') = 0 and t.mail_count('status') = 1
        and (select probed_at is not null and not smtp_ready and probe_error is null and probe_request_id is null
               from app.invite_mail_config)
        and (select count(*) = 0 from app.invitation_mails),
  '50 M2 fonction sans les secrets de la boîte d''envoi : rien ne part, le code ne quitte pas la base');

-- Une minute plus tard (le parent a posé ses secrets) : la prochaine invitation relance la sonde.
update app.invite_mail_config set probed_at = now() - interval '2 minutes';
set role authenticated;
select public.family_invite_create(:'f', 'invite1-50@exemple.fr') as i3 \gset
reset role;
select t.mail_last('status') as sonde2 \gset
select t.ok(:'i3'::jsonb -> 'mail' = '{"status": "not_configured"}'::jsonb
        and t.mail_count('status') = 2 and t.mail_count('invite') = 0 and t.mail_sig_ok(:'sonde2'::jsonb),
  '50 M2 pas encore prête : une nouvelle sonde part (une par minute au plus), signée avec le nouveau secret');
select t.mail_respond('status', 200, '{"outcome":"status","smtp":true}') \g /dev/null

-- =============================================================================
-- M3 — Envoi : destinataire et texte fixés par le serveur
-- =============================================================================
set role authenticated;
select public.family_invite_create(:'f', ' Invite1-50@Exemple.fr ', 'guardian') as i4 \gset
select public.family_invite_mail_status((:'i4'::jsonb ->> 'invitation_id')::uuid) as s4 \gset
reset role;
select t.mail_last('invite') as envoi \gset
select :'envoi'::jsonb ->> 'payload' as charge \gset
select t.ok(:'i4'::jsonb -> 'mail' = '{"status": "queued"}'::jsonb and :'s4'::jsonb = '{"status": "queued"}'::jsonb
        and t.mail_count('invite') = 1 and app.invite_mail_ready()
        and (:'i4'::jsonb ->> 'code') ~ :'CODE' and :'i4'::jsonb ->> 'role' = 'guardian',
  '50 M3 tout est prêt : l''e-mail est posté, l''invitation est créée comme avant');
select t.ok(:'envoi'::jsonb ->> 'to' = 'invite1-50@exemple.fr' and (:'envoi'::jsonb ->> 'v')::integer = 1
        and t.mail_sig_ok(:'envoi'::jsonb)
        and abs((:'envoi'::jsonb ->> 'ts')::bigint - extract(epoch from now())) < 120
        and (select array_agg(k order by k) = array['id', 'kind', 'payload', 'request_id', 'sig', 'to', 'ts', 'v']
               from jsonb_object_keys(:'envoi'::jsonb) k),
  '50 M3 requête signée, datée, destinataire = l''adresse invitée (minuscules, sans espaces)');
select t.ok(:'charge'::jsonb = jsonb_build_object('v', 1, 'lang', 'fr', 'inviter', 'Maman',
              'code', :'i4'::jsonb ->> 'code', 'app_url', :'APP',
              'expires', to_char((:'i4'::jsonb ->> 'expires_at')::timestamptz at time zone 'Europe/Paris', 'DD/MM/YYYY "à" HH24:MI')),
  '50 M3 variables du texte : nom affiché de l''invitant, code, adresse de l''application parent, échéance — rien d''autre');
select t.ok(:'charge' !~* 'durand' and :'charge' !~* 'parent-50' and :'charge'::jsonb ->> 'expires' ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4} à [0-9]{2}:[0-9]{2}$',
  '50 M3 ni le nom de la famille, ni l''adresse de l''invitant qui a un nom affiché ; échéance lisible');
select t.ok((select count(*) = 1 and bool_and(m.status = 'sending' and m.email_hash ~ '^[0-9a-f]{64}$'
                      and m.invitation_id = (:'i4'::jsonb ->> 'invitation_id')::uuid and m.family_id = :'f')
               from app.invitation_mails m)
        and not exists (select 1 from app.invitation_mails m
                         where m::text like '%' || (:'i4'::jsonb ->> 'code') || '%' or m::text ilike '%invite1-50%')
        and not exists (select 1 from public.family_invitations i where i::text like '%' || (:'i4'::jsonb ->> 'code') || '%')
        and not exists (select 1 from public.audit_log a where a.family_id = :'f' and a::text like '%' || (:'i4'::jsonb ->> 'code') || '%'),
  '50 M3 aucune trace du code en clair (suivi, invitation, journal) ; le suivi ne garde pas l''adresse');

select t.mail_respond('invite', 200, '{"outcome":"sent","provider_status":250}') \g /dev/null
set role authenticated;
select public.family_invite_mail_status((:'i4'::jsonb ->> 'invitation_id')::uuid) as etat \gset
select public.family_invite_mail_status((:'i3'::jsonb ->> 'invitation_id')::uuid) as etat3 \gset
reset role;
select t.ok(:'etat'::jsonb ->> 'status' = 'sent' and (:'etat'::jsonb ->> 'sent_at')::timestamptz > now() - interval '1 minute'
        and (select array_agg(k order by k) = array['sent_at', 'status'] from jsonb_object_keys(:'etat'::jsonb) k)
        and :'etat3'::jsonb = '{"status": "none"}'::jsonb
        and (select status = 'sent' and provider_status = 250 and last_error is null from app.invitation_mails
              where invitation_id = (:'i4'::jsonb ->> 'invitation_id')::uuid),
  '50 M3 « envoyé » : l''état et l''heure, rien d''autre ; l''invitation précédente n''a jamais eu d''e-mail');

-- =============================================================================
-- M4 — Échecs : état propre « non envoyé », jamais de texte libre
-- =============================================================================
select t.mail_place() \g /dev/null
set role authenticated;
select public.family_invite_create(:'f', 'invite2-50@exemple.fr') as e1 \gset
reset role;
select t.mail_respond('invite', 200, '{"outcome":"retry","provider_status":null,"error":"timeout"}') \g /dev/null
set role authenticated;
select public.family_invite_mail_status((:'e1'::jsonb ->> 'invitation_id')::uuid) as se1 \gset
select public.family_invite_create(:'f', 'invite3-50@exemple.fr') as e2 \gset
reset role;
select t.mail_respond('invite', 200, '{"outcome":"rejected","provider_status":535,"error":"auth_535"}') \g /dev/null
set role authenticated;
select public.family_invite_mail_status((:'e2'::jsonb ->> 'invitation_id')::uuid) as se2 \gset
select public.family_invite_create(:'f', 'invite4-50@exemple.fr') as e3 \gset
reset role;
select t.mail_respond('invite', 500, '{"error":"not_configured"}') \g /dev/null
set role authenticated;
select public.family_invite_mail_status((:'e3'::jsonb ->> 'invitation_id')::uuid) as se3 \gset
reset role;
select t.ok(:'se1'::jsonb = '{"status": "failed"}'::jsonb and :'se2'::jsonb = '{"status": "failed"}'::jsonb
        and :'se3'::jsonb = '{"status": "failed"}'::jsonb,
  '50 M4 boîte d''envoi muette, mot de passe refusé, fonction en panne : « non envoyé », sans raison technique pour le client');
select t.ok((select (status, last_error) = ('failed', 'timeout') and provider_status is null and sent_at is null
               from app.invitation_mails where invitation_id = (:'e1'::jsonb ->> 'invitation_id')::uuid)
        and (select (status, last_error, provider_status) = ('failed', 'auth_535', 535)
               from app.invitation_mails where invitation_id = (:'e2'::jsonb ->> 'invitation_id')::uuid)
        and (select (status, last_error) = ('failed', 'http_500')
               from app.invitation_mails where invitation_id = (:'e3'::jsonb ->> 'invitation_id')::uuid),
  '50 M4 la raison reste dans le suivi privé, en un mot court (pour la mise en service)');
select t.ok((:'e1'::jsonb ->> 'code') ~ :'CODE'
        and exists (select 1 from public.family_invitations i
                     where i.id = (:'e3'::jsonb ->> 'invitation_id')::uuid and i.revoked_at is null and i.expires_at > now()),
  '50 M4 l''invitation reste valable : le parent envoie le code lui-même (boutons de secours)');

-- Autres échecs, dans l'autre famille (M5 : son propriétaire n'a pas de nom affiché).
select t.act3(:'PX', false, 'aal1') \g /dev/null
set role authenticated;
select public.family_invite_create(:'f2', 'invite5-50@exemple.fr') as x1 \gset
reset role;
select t.mail_last('invite') ->> 'payload' as charge_x \gset
select t.mail_respond('invite', null, null, true) \g /dev/null
set role authenticated;
select public.family_invite_mail_status((:'x1'::jsonb ->> 'invitation_id')::uuid) as sx1 \gset
select public.family_invite_create(:'f2', 'invite6-50@exemple.fr') as x2 \gset
reset role;
select t.mail_respond('invite', 200, '{"outcome":"rejected","error":"550 5.1.1 <invite6-50@exemple.fr> adresse inconnue"}') \g /dev/null
set role authenticated;
select public.family_invite_mail_status((:'x2'::jsonb ->> 'invitation_id')::uuid) as sx2 \gset
select public.family_invite_create(:'f2', 'invite7-50@exemple.fr') as x3 \gset
reset role;
select t.mail_respond('invite', 200, 'réponse illisible') \g /dev/null
set role authenticated;
select public.family_invite_mail_status((:'x3'::jsonb ->> 'invitation_id')::uuid) as sx3 \gset
select public.family_invite_create(:'f2', 'invite8-50@exemple.fr') as x4 \gset
select public.family_invite_mail_status((:'x4'::jsonb ->> 'invitation_id')::uuid) as sx4_avant \gset
reset role;
update app.invitation_mails set requested_at = now() - interval '46 seconds'
 where invitation_id = (:'x4'::jsonb ->> 'invitation_id')::uuid;
set role authenticated;
select public.family_invite_mail_status((:'x4'::jsonb ->> 'invitation_id')::uuid) as sx4 \gset
reset role;
select t.ok(:'sx1'::jsonb = '{"status": "failed"}'::jsonb and :'sx2'::jsonb = '{"status": "failed"}'::jsonb
        and :'sx3'::jsonb = '{"status": "failed"}'::jsonb
        and :'sx4_avant'::jsonb = '{"status": "queued"}'::jsonb and :'sx4'::jsonb = '{"status": "failed"}'::jsonb,
  '50 M4 délai dépassé, refus, réponse illisible, aucune réponse après 45 s : toujours « non envoyé »');
select t.ok((select last_error = 'timeout' from app.invitation_mails where invitation_id = (:'x1'::jsonb ->> 'invitation_id')::uuid)
        and (select last_error = 'failed' from app.invitation_mails where invitation_id = (:'x2'::jsonb ->> 'invitation_id')::uuid)
        and (select last_error = 'http_200' from app.invitation_mails where invitation_id = (:'x3'::jsonb ->> 'invitation_id')::uuid)
        and (select last_error = 'no_response' from app.invitation_mails where invitation_id = (:'x4'::jsonb ->> 'invitation_id')::uuid)
        and not exists (select 1 from app.invitation_mails m where m::text ilike '%@%'),
  '50 M4 un texte libre de la boîte d''envoi (qui cite l''adresse) n''est jamais gardé');

-- =============================================================================
-- M5 — Invitant sans nom affiché : son adresse
-- =============================================================================
select t.ok(:'charge_x'::jsonb ->> 'inviter' = 'voisin-50@exemple.fr' and :'charge_x'::jsonb ->> 'code' = :'x1'::jsonb ->> 'code'
        and :'charge_x' !~* 'durand',
  '50 M5 sans nom affiché, l''invitant est désigné par son adresse ; jamais le nom de la famille');

-- =============================================================================
-- M6 — Plafonds sur 24 heures
-- =============================================================================
select t.mail_place() \g /dev/null
select t.mail_count('invite') as n0 \gset
select t.act3(:'PO', false, 'aal1') \g /dev/null
set role authenticated;
select public.family_invite_create(:'f', 'plafond-50@exemple.fr') -> 'mail' ->> 'status' as c1 \gset
select public.family_invite_create(:'f', 'plafond-50@exemple.fr') -> 'mail' ->> 'status' as c2 \gset
select public.family_invite_create(:'f', 'Plafond-50@exemple.fr') -> 'mail' ->> 'status' as c3 \gset
select public.family_invite_create(:'f', 'plafond-50@exemple.fr') as c4 \gset
reset role;
select t.ok(:'c1' = 'queued' and :'c2' = 'queued' and :'c3' = 'queued'
        and :'c4'::jsonb -> 'mail' = '{"status": "capped"}'::jsonb and (:'c4'::jsonb ->> 'code') ~ :'CODE'
        and t.mail_count('invite') = :n0 + 3,
  '50 M6 trois e-mails par adresse en 24 h ; le quatrième ne part pas, l''invitation est créée quand même');
select t.act3(:'PX', false, 'aal1') \g /dev/null
set role authenticated;
select public.family_invite_create(:'f2', 'plafond-50@exemple.fr') -> 'mail' ->> 'status' as c5 \gset
reset role;
select t.ok(:'c5' = 'capped' and t.mail_count('invite') = :n0 + 3,
  '50 M6 le plafond par adresse vaut pour toutes les familles (pas de harcèlement d''une adresse)');
-- La famille en est à 7 e-mails (1 envoyé, 3 échecs, 3 pour « plafond ») : encore 3, puis plus rien.
select t.mail_place() \g /dev/null
select t.act3(:'PO', false, 'aal1') \g /dev/null
set role authenticated;
select public.family_invite_create(:'f', 'huit-50@exemple.fr') -> 'mail' ->> 'status' as c8 \gset
select public.family_invite_create(:'f', 'neuf-50@exemple.fr') -> 'mail' ->> 'status' as c9 \gset
select public.family_invite_create(:'f', 'dix-50@exemple.fr') -> 'mail' ->> 'status' as c10 \gset
select public.family_invite_create(:'f', 'onze-50@exemple.fr') -> 'mail' ->> 'status' as c11 \gset
reset role;
select t.ok(:'c8' = 'queued' and :'c9' = 'queued' and :'c10' = 'queued' and :'c11' = 'capped'
        and (select count(*) = 10 from app.invitation_mails where family_id = :'f')
        and t.mail_count('invite') = :n0 + 6,
  '50 M6 dix e-mails par famille en 24 h (envoyés ou non) ; le onzième ne part pas');
-- Plafond du service entier : coupe-circuit.
select t.mail_place() \g /dev/null
update app.invite_mail_config set project_daily_cap = (select count(*) from app.invitation_mails);
select t.act3(:'PX', false, 'aal1') \g /dev/null
set role authenticated;
select public.family_invite_create(:'f2', 'service-50@exemple.fr') -> 'mail' ->> 'status' as c12 \gset
reset role;
update app.invite_mail_config set project_daily_cap = 50;
select t.ok(:'c12' = 'capped' and t.mail_count('invite') = :n0 + 6,
  '50 M6 plafond du service entier atteint : plus aucun e-mail ne part');
-- Vingt-quatre heures plus tard, tout repart.
update app.invitation_mails set created_at = created_at - interval '24 hours 1 minute';
select t.mail_place() \g /dev/null
select t.act3(:'PO', false, 'aal1') \g /dev/null
set role authenticated;
select public.family_invite_create(:'f', 'plafond-50@exemple.fr') as contrat \gset
reset role;
select t.ok(:'contrat'::jsonb -> 'mail' = '{"status": "queued"}'::jsonb and t.mail_count('invite') = :n0 + 7
        and t.mail_last('invite') ->> 'to' = 'plafond-50@exemple.fr' and t.mail_sig_ok(t.mail_last('invite'))
        and (t.mail_last('invite') ->> 'payload')::jsonb ->> 'inviter' = 'Maman',
  '50 M6 passé 24 heures, la même adresse reçoit de nouveau un e-mail');

-- =============================================================================
-- M7 — Droits
-- =============================================================================
select t.act3(:'PP', false, 'aal1') \g /dev/null
set role authenticated;
select t.err(format('select public.family_invite_create(%L, %L)', :'f', 'tiers-50@exemple.fr'),
             'owner_required', '50 M7 un parent qui n''est pas propriétaire n''invite pas (comme avant)');
select t.err(format('select public.family_invite_mail_status(%L)', :'contrat'::jsonb ->> 'invitation_id'),
             'owner_required', '50 M7 … et ne lit pas l''état d''un e-mail');
select t.err('select count(*) from app.invitation_mails', 'permission denied', '50 M7 suivi illisible par un client');
select t.err('select hmac_secret from app.invite_mail_config', 'permission denied', '50 M7 secret de signature illisible par un client');
select t.err(format('select app.invite_mail_send(%L, %L)', :'contrat'::jsonb ->> 'invitation_id', 'AB12CDE34F'),
             'permission denied', '50 M7 aucun client ne poste un e-mail lui-même');
select t.err($$select app.invite_mail_post(gen_random_uuid(), 'invite', 'tiers-50@exemple.fr', '{}')$$,
             'permission denied', '50 M7 … ni une requête signée (pas de relais ouvert)');
select t.err($$select app.invite_mail_configure('https://ailleurs.exemple.invalid/f', 'https://ailleurs.exemple.invalid/')$$,
             'permission denied', '50 M7 … ni ne change l''adresse de la fonction');
select t.err('select app.invite_mail_rotate_secret()', 'permission denied', '50 M7 … ni le secret');
reset role;
select t.act3(:'PX', false, 'aal1') \g /dev/null
set role authenticated;
select t.err(format('select public.family_invite_mail_status(%L)', :'contrat'::jsonb ->> 'invitation_id'),
             'owner_required', '50 M7 le propriétaire d''une autre famille ne lit rien');
select t.err(format('select public.family_invite_mail_status(%L)', gen_random_uuid()),
             'owner_required', '50 M7 invitation inconnue : même réponse (aucun oracle)');
reset role;
select t.act3(:'AL', true, 'aal1') \g /dev/null
set role authenticated;
select t.err(format('select public.family_invite_mail_status(%L)', :'contrat'::jsonb ->> 'invitation_id'),
             'adult_account_required', '50 M7 l''appareil de l''enfant est refusé');
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
set role anon;
select t.err(format('select public.family_invite_mail_status(%L)', :'contrat'::jsonb ->> 'invitation_id'),
             'permission denied', '50 M7 sans connexion : refusé');
select t.err(format('select public.family_invite_create(%L, %L)', :'f', 'tiers-50@exemple.fr'),
             'permission denied', '50 M7 … la création aussi');
reset role;

-- =============================================================================
-- M8 — Une panne de l'e-mail n'empêche jamais l'invitation
-- =============================================================================
create or replace function t.panne50() returns trigger language plpgsql as $f$
begin raise exception 'panne simulée %', new.invitation_id; end $f$;
create trigger trg_panne50 before update on app.invitation_mails
  for each row execute function t.panne50();
select t.mail_count('invite') as n1 \gset
select count(*) as m1 from app.invitation_mails \gset
select t.act3(:'PX', false, 'aal1') \g /dev/null
set role authenticated;
select public.family_invite_create(:'f2', 'panne-50@exemple.fr') as p1 \gset
reset role;
drop trigger trg_panne50 on app.invitation_mails;
drop function t.panne50();
select t.ok(:'p1'::jsonb -> 'mail' = '{"status": "unavailable"}'::jsonb and (:'p1'::jsonb ->> 'code') ~ :'CODE'
        and exists (select 1 from public.family_invitations i
                     where i.id = (:'p1'::jsonb ->> 'invitation_id')::uuid and i.revoked_at is null)
        and t.mail_count('invite') = :n1 and (select count(*) = :m1 from app.invitation_mails),
  '50 M8 panne pendant l''envoi : l''invitation est créée, rien n''est posté ni écrit à moitié');
select t.ok((select count(*) = 1 and bool_and(e.message !~ 'panne' and e.message !~ (:'p1'::jsonb ->> 'invitation_id'))
               from app.alert_errors e where e.source = 'invite_mail_send' and e.created_at > now() - interval '1 minute'),
  '50 M8 la panne est notée dans le journal technique, sans son message');

-- =============================================================================
-- M9 — Coupé (enabled = false) : plus rien ne part
-- =============================================================================
update app.invite_mail_config set enabled = false;
set role authenticated;
select public.family_invite_create(:'f2', 'coupe-50@exemple.fr') -> 'mail' ->> 'status' as k1 \gset
reset role;
select t.ok(:'k1' = 'not_configured' and t.mail_count('invite') = :n1 and not app.invite_mail_ready()
        and (select not smtp_ready from app.invite_mail_config),
  '50 M9 envoi coupé : rien ne part, les boutons de secours servent');

-- =============================================================================
-- M10 — Purge après 24 heures
-- =============================================================================
select count(*) as vieux from app.invitation_mails where created_at < now() - interval '1 day' \gset
select (app.run_data_retention() ->> 'invitation_mails')::integer as purges \gset
select t.ok(:vieux = 14 and :purges = :vieux
        and (select count(*) = 1 from app.invitation_mails)
        and (select invitation_id = (:'contrat'::jsonb ->> 'invitation_id')::uuid from app.invitation_mails),
  '50 M10 la purge quotidienne efface le suivi de plus de 24 heures, et lui seul');

-- =============================================================================
-- Nettoyage : tout ce que ce fichier a créé ; la configuration revient à l'état livré.
-- =============================================================================
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from app.invitation_mails;
delete from app.alert_errors where source like 'invite\_mail%';
delete from public.families where id in (:'f', :'f2');
delete from auth.users where id in (:'PO', :'PP', :'PX', :'AL');
update app.invite_mail_config
   set function_url = null, app_url = null, enabled = true, smtp_ready = false, probed_at = null,
       probe_request_id = null, probe_requested_at = null, probe_error = null;
drop function t.mail_place();
drop function t.mail_respond(text, integer, text, boolean);
drop function t.mail_sig_ok(jsonb);
drop function t.mail_last(text);
drop function t.mail_count(text);
drop function t.mail_posts();
\set TABLES_ECRITES '{auth.users,public.families,public.memberships,public.family_invitations,public.audit_log,app.invitation_mails}'
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'PO', :'PP', :'PX', :'AL', :'f', :'f2']::uuid[]) \gset
select t.ok(:'restes' = '', '50 nettoyage complet' || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
select t.ok(not app.invite_mail_ready()
        and (select function_url is null and app_url is null and (address_daily_cap, family_daily_cap, project_daily_cap) = (3, 10, 50)
               from app.invite_mail_config),
  '50 la configuration du banc revient à l''état livré (dormant)');
