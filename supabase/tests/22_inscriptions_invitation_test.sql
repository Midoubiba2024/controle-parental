-- =============================================================================
-- Tests LOT 22 — inscriptions sur invitation (0075) : le hook Supabase
-- « Before User Created » (public.hook_before_user_created) appelé DIRECTEMENT
-- avec des événements JSON, comme le fait GoTrue :
--   * compte anonyme (appareil de l'enfant) toujours accepté ;
--   * compte e-mail accepté seulement avec une invitation VIVANTE pour cette
--     adresse (casse et espaces indifférents) ou pendant la fenêtre d'ouverture ;
--   * tout le reste refusé, avec UNE SEULE réponse (aucun oracle) ;
--   * droits : seul supabase_auth_admin exécute la fonction.
-- Exécuté par run.sh après les autres fichiers (outils t.* de 01 déjà créés).
--
-- Identifiants (convention du banc, cf. en-tête de run.sh) : UUID
-- 22000000-0000-0000-0000-0000000000NN, famille « DURAND 22 », e-mails
-- *-2201@exemple.fr (fictifs). Tout ce que ce fichier crée est supprimé à la
-- fin, et vérifié ; la fenêtre d'ouverture est refermée.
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

-- Réponse du hook pour un utilisateur donné (enveloppe d'événement de GoTrue).
create or replace function t.hook(p_user jsonb)
returns jsonb language sql as $$
  select public.hook_before_user_created(jsonb_build_object(
    'metadata', jsonb_build_object('uuid', gen_random_uuid(), 'time', now(),
                                   'name', 'before-user-created', 'ip_address', '127.0.0.1'),
    'user', p_user));
$$;
create or replace function t.hook_email(p_email text)
returns jsonb language sql as $$
  select t.hook(jsonb_build_object('email', p_email, 'is_anonymous', false, 'aud', 'authenticated',
                                   'app_metadata', jsonb_build_object('provider', 'email')));
$$;

-- Toutes les réponses de refus, pour vérifier qu'elles sont identiques.
create temporary table refus (cas text primary key, reponse jsonb not null);

\set REFUS '{"error": {"message": "signup_closed", "http_code": 403}}'
\set PO '22000000-0000-0000-0000-000000000011'

select t.noact();
update app.security_settings set signup_open_until = null where id = 1;

-- =============================================================================
-- H0 — Migration : colonne, fonction, droits
-- =============================================================================
select t.ok((select signup_open_until is null from app.security_settings where id = 1),
            'L22 H0 la fenêtre d''ouverture est fermée par défaut (signup_open_until nul)');
select t.ok((select p.prosecdef and p.proconfig @> array['search_path=""']
               and p.prorettype = 'jsonb'::regtype
               from pg_proc p where p.oid = 'public.hook_before_user_created(jsonb)'::regprocedure),
            'L22 H0 hook SECURITY DEFINER, search_path vide, rend du jsonb');
select t.ok(has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'execute')
            and not has_function_privilege('anon', 'public.hook_before_user_created(jsonb)', 'execute')
            and not has_function_privilege('authenticated', 'public.hook_before_user_created(jsonb)', 'execute')
            and not exists (select 1 from information_schema.routine_privileges
                             where specific_schema = 'public' and routine_name = 'hook_before_user_created'
                               and grantee = 'PUBLIC'),
            'L22 H0 exécutable par supabase_auth_admin seulement (ni public, ni anon, ni authenticated)');
set role authenticated;
select t.err($$select public.hook_before_user_created('{"user":{"email":"x@exemple.fr"}}')$$,
             'permission denied', 'L22 H0 un parent connecté ne peut pas interroger le hook (aucun oracle)');
reset role;
set role anon;
select t.err($$select public.hook_before_user_created('{"user":{"is_anonymous":true}}')$$,
             'permission denied', 'L22 H0 un visiteur ne peut pas interroger le hook');
reset role;

-- =============================================================================
-- H1 — Appareil de l'enfant : inscription anonyme TOUJOURS acceptée
-- =============================================================================
select t.ok(t.hook('{"is_anonymous": true, "email": "", "aud": "authenticated", "app_metadata": {}}') = '{}'::jsonb,
            'L22 H1 inscription anonyme (appareil) acceptée, fenêtre fermée, sans invitation');
select t.ok(t.hook('{"is_anonymous": true}') = '{}'::jsonb,
            'L22 H1 inscription anonyme acceptée sans champ e-mail');
set role supabase_auth_admin;
select t.ok(t.hook('{"is_anonymous": true, "email": ""}') = '{}'::jsonb,
            'L22 H1 inscription anonyme acceptée sous le rôle de GoTrue (supabase_auth_admin)');
reset role;

-- =============================================================================
-- H2 — E-mail sans invitation, fenêtre fermée : refusé
-- =============================================================================
insert into refus values ('sans invitation', t.hook_email('inconnu-2201@exemple.fr'));
select t.ok((select reponse from refus where cas = 'sans invitation') = :'REFUS'::jsonb,
            'L22 H2 e-mail sans invitation refusé : HTTP 403, message stable « signup_closed »');

-- =============================================================================
-- H3 — Invitation VIVANTE (créée par la vraie RPC du propriétaire) : acceptée
-- =============================================================================
insert into auth.users (id, email, is_anonymous) values (:'PO', 'parent-2201@exemple.fr', false);
select t.act(:'PO', false); set role authenticated;
select (public.create_family('DURAND 22'))->>'id' as fam \gset
select (public.family_invite_create(:'fam', 'Second.Parent-2201@Exemple.fr', 'parent'))->>'invitation_id' as inv_vivante \gset
reset role;
select t.noact();
select t.ok((select email from public.family_invitations where id = :'inv_vivante') = 'second.parent-2201@exemple.fr',
            'L22 H3 mise en place : invitation enregistrée en minuscules par family_invite_create');
select t.ok(t.hook_email('second.parent-2201@exemple.fr') = '{}'::jsonb,
            'L22 H3 adresse invitée (invitation vivante) acceptée');
select t.ok(t.hook_email('  SECOND.Parent-2201@EXEMPLE.FR ') = '{}'::jsonb,
            'L22 H3 adresse invitée acceptée malgré une casse différente et des espaces');
set role supabase_auth_admin;
select t.ok(t.hook_email('second.parent-2201@exemple.fr') = '{}'::jsonb,
            'L22 H3 adresse invitée acceptée sous le rôle de GoTrue (lecture des invitations malgré la RLS)');
reset role;
-- Aucun oracle : une invitation pour une AUTRE adresse ne change rien.
insert into refus values ('autre adresse', t.hook_email('voisin-2201@exemple.fr'));
select t.ok((select reponse from refus where cas = 'autre adresse') = :'REFUS'::jsonb,
            'L22 H3 une autre adresse reste refusée alors qu''une invitation existe (même réponse)');
insert into refus values ('adresse proche', t.hook_email('second.parent-2201@exemple.fr.pirate.example'));
select t.ok((select reponse from refus where cas = 'adresse proche') = :'REFUS'::jsonb,
            'L22 H3 une adresse qui CONTIENT l''adresse invitée est refusée (égalité stricte)');

-- =============================================================================
-- H4 — Invitation expirée, révoquée ou consommée : refusée
-- =============================================================================
insert into public.family_invitations (family_id, email, role, code_hash, expires_at, created_by)
values (:'fam', 'expiree-2201@exemple.fr', 'parent', 'empreinte-fictive-1', now() - interval '1 minute', :'PO');
insert into public.family_invitations (family_id, email, role, code_hash, expires_at, created_by, revoked_at)
values (:'fam', 'revoquee-2201@exemple.fr', 'parent', 'empreinte-fictive-2', now() + interval '1 day', :'PO', now());
insert into public.family_invitations (family_id, email, role, code_hash, expires_at, created_by, consumed_at)
values (:'fam', 'consommee-2201@exemple.fr', 'parent', 'empreinte-fictive-3', now() + interval '1 day', :'PO', now());
insert into refus values ('invitation expirée', t.hook_email('expiree-2201@exemple.fr'));
insert into refus values ('invitation révoquée', t.hook_email('revoquee-2201@exemple.fr'));
insert into refus values ('invitation consommée', t.hook_email('consommee-2201@exemple.fr'));
select t.ok((select reponse from refus where cas = 'invitation expirée') = :'REFUS'::jsonb,
            'L22 H4 invitation expirée : inscription refusée');
select t.ok((select reponse from refus where cas = 'invitation révoquée') = :'REFUS'::jsonb,
            'L22 H4 invitation révoquée : inscription refusée');
select t.ok((select reponse from refus where cas = 'invitation consommée') = :'REFUS'::jsonb,
            'L22 H4 invitation consommée : inscription refusée');
-- L'invitation vivante, une fois révoquée par le propriétaire, ne sert plus.
select t.act(:'PO', false); set role authenticated;
select public.family_invite_revoke(:'inv_vivante');
reset role;
select t.noact();
insert into refus values ('invitation révoquée par la RPC', t.hook_email('second.parent-2201@exemple.fr'));
select t.ok((select reponse from refus where cas = 'invitation révoquée par la RPC') = :'REFUS'::jsonb,
            'L22 H4 invitation révoquée depuis la console (family_invite_revoke) : inscription refusée');

-- =============================================================================
-- H5 — Fenêtre d'ouverture du propriétaire
-- =============================================================================
update app.security_settings set signup_open_until = now() + interval '30 minutes', updated_at = now() where id = 1;
select t.ok(t.hook_email('proprietaire-2201@exemple.fr') = '{}'::jsonb,
            'L22 H5 fenêtre ouverte : une adresse sans invitation est acceptée');
select t.ok(t.hook('{"is_anonymous": true}') = '{}'::jsonb,
            'L22 H5 fenêtre ouverte : l''inscription anonyme reste acceptée');
insert into refus values ('fenêtre ouverte, sans e-mail', t.hook('{"is_anonymous": false, "phone": "+33600000000"}'));
select t.ok((select reponse from refus where cas = 'fenêtre ouverte, sans e-mail') = :'REFUS'::jsonb,
            'L22 H5 fenêtre ouverte : un compte non anonyme SANS e-mail reste refusé');
update app.security_settings set signup_open_until = now() - interval '1 second', updated_at = now() where id = 1;
insert into refus values ('fenêtre passée', t.hook_email('proprietaire-2201@exemple.fr'));
select t.ok((select reponse from refus where cas = 'fenêtre passée') = :'REFUS'::jsonb,
            'L22 H5 fenêtre passée : inscription refusée');
update app.security_settings set signup_open_until = null, updated_at = now() where id = 1;
insert into refus values ('fenêtre refermée', t.hook_email('proprietaire-2201@exemple.fr'));
select t.ok((select reponse from refus where cas = 'fenêtre refermée') = :'REFUS'::jsonb,
            'L22 H5 fenêtre refermée (nulle) : inscription refusée');

-- =============================================================================
-- H6 — Événements mal formés : refusés (sauf le cas anonyme explicite)
-- =============================================================================
insert into refus values ('événement nul',            public.hook_before_user_created(null));
insert into refus values ('événement tableau',        public.hook_before_user_created('[]'));
insert into refus values ('événement texte',          public.hook_before_user_created('"user"'));
insert into refus values ('événement vide',           public.hook_before_user_created('{}'));
insert into refus values ('utilisateur nul',          public.hook_before_user_created('{"user": null}'));
insert into refus values ('utilisateur texte',        public.hook_before_user_created('{"user": "parent@exemple.fr"}'));
insert into refus values ('utilisateur vide',         t.hook('{}'));
insert into refus values ('anonyme en texte',         t.hook('{"is_anonymous": "true"}'));
insert into refus values ('anonyme en nombre',        t.hook('{"is_anonymous": 1}'));
insert into refus values ('anonyme faux sans e-mail', t.hook('{"is_anonymous": false, "email": ""}'));
insert into refus values ('e-mail numérique',         t.hook('{"is_anonymous": false, "email": 123}'));
insert into refus values ('e-mail en tableau',        t.hook('{"email": ["second.parent-2201@exemple.fr"]}'));
insert into refus values ('e-mail blanc',             t.hook('{"email": "   "}'));
-- Un compte « anonyme » qui porterait une adresse n'est pas un appareil : règles des e-mails.
insert into refus values ('anonyme avec e-mail',      t.hook('{"is_anonymous": true, "email": "inconnu-2201@exemple.fr"}'));
select t.ok((select count(*) from refus where cas in ('événement nul', 'événement tableau', 'événement texte',
               'événement vide', 'utilisateur nul', 'utilisateur texte', 'utilisateur vide', 'anonyme en texte',
               'anonyme en nombre', 'anonyme faux sans e-mail', 'e-mail numérique', 'e-mail en tableau',
               'e-mail blanc', 'anonyme avec e-mail')
               and reponse = :'REFUS'::jsonb) = 14,
            'L22 H6 14 événements mal formés ou incohérents refusés (nul, tableau, utilisateur absent, '
            || 'is_anonymous non booléen, e-mail non textuel ou blanc, « anonyme » avec adresse)');

-- =============================================================================
-- H7 — Aucun oracle : une seule et même réponse pour TOUS les refus
-- =============================================================================
select t.ok((select count(distinct reponse) from refus) = 1
            and (select min(reponse::text) from refus)::jsonb = :'REFUS'::jsonb
            and (select count(*) from refus) >= 20,
            format('L22 H7 %s refus de natures différentes, réponse identique au caractère près : %s',
                   (select count(*) from refus), (select min(reponse::text) from refus)));

-- =============================================================================
-- H8 — Autre porte : une session ANONYME qui se donne une adresse e-mail
-- (PUT /auth/v1/user). GoTrue passe is_anonymous à false PUIS écrit email dans
-- la même transaction : contrôle DIFFÉRÉ à la fin de la transaction.
-- =============================================================================
\set A1 '22000000-0000-0000-0000-000000000021'
\set A2 '22000000-0000-0000-0000-000000000022'
\set A3 '22000000-0000-0000-0000-000000000023'
\set A4 '22000000-0000-0000-0000-000000000024'
\set A5 '22000000-0000-0000-0000-000000000025'
\set A6 '22000000-0000-0000-0000-000000000026'
\set PN '22000000-0000-0000-0000-000000000027'

-- Conversion jouée comme GoTrue ; rend 'ok' ou le message de l'erreur (rien n'est
-- gardé en cas d'erreur : sous-transaction annulée).
create or replace function t.convertir(p_id uuid, p_email text, p_mode text)
returns text language plpgsql as $f$
begin
  begin
    if p_mode = 'gotrue' then          -- ordre de GoTrue : bascule, puis adresse
      update auth.users set is_anonymous = false where id = p_id;
      update auth.users set email = p_email, email_change = '' where id = p_id;
    elsif p_mode = 'attente' then      -- adresse en attente de confirmation (confirmation exigée)
      update auth.users set email_change = p_email where id = p_id;
    elsif p_mode = 'sans_adresse' then -- bascule seule (liaison d'une autre identité…)
      update auth.users set is_anonymous = false where id = p_id;
    else                               -- tout en une fois
      update auth.users set is_anonymous = false, email = p_email where id = p_id;
    end if;
    set constraints all immediate;     -- vérification différée jouée ICI
    return 'ok';
  exception when others then
    return sqlerrm;
  end;
end $f$;

select t.noact();
insert into auth.users (id, is_anonymous, email) values
  (:'A1', true, null), (:'A2', true, null), (:'A3', true, null),
  (:'A4', true, null), (:'A5', true, null), (:'A6', true, null);
insert into auth.users (id, email, is_anonymous) values (:'PN', 'parent-norm-2201@exemple.fr', false);

select t.ok((select tgdeferrable and tginitdeferred from pg_trigger
              where tgrelid = 'auth.users'::regclass and tgname = 'zz_l22_anonymous_conversion'),
            'L22 H8 garde de conversion posée sur auth.users, différée à la fin de la transaction');
select t.ok(t.convertir(:'A1', 'pirate-2201@exemple.fr', 'gotrue') = 'signup_closed'
            and (select is_anonymous and email is null from auth.users where id = :'A1'),
            'L22 H8 anonyme → e-mail SANS invitation (ordre de GoTrue) : refusé, le compte reste anonyme sans adresse');
select t.ok(t.convertir(:'A2', 'pirate-2201@exemple.fr', 'direct') = 'signup_closed',
            'L22 H8 anonyme → e-mail sans invitation, en une seule écriture : refusé');
select t.ok(t.convertir(:'A3', null, 'sans_adresse') = 'signup_closed',
            'L22 H8 anonyme → compte permanent SANS adresse : refusé');
select t.ok(t.convertir(:'A4', 'pirate-2201@exemple.fr', 'attente') = 'signup_closed',
            'L22 H8 adresse sans invitation mise en attente de confirmation : refusé dès la demande');
-- Avec une invitation vivante pour l'adresse : la conversion passe (casse indifférente),
-- y compris sous le rôle de GoTrue (supabase_auth_admin, sans droit sur le schéma app).
insert into public.family_invitations (family_id, email, role, code_hash, expires_at, created_by)
values (:'fam', 'convertie-2201@exemple.fr', 'parent', 'empreinte-fictive-4', now() + interval '1 day', :'PO');
grant select, update on auth.users to supabase_auth_admin;   -- en production, GoTrue est propriétaire de auth.users
set role supabase_auth_admin;
select t.convertir(:'A5', 'Convertie-2201@Exemple.FR', 'gotrue') as conv_a5 \gset
reset role;
revoke select, update on auth.users from supabase_auth_admin;
select t.ok(:'conv_a5' = 'ok' and (select not is_anonymous and email = 'Convertie-2201@Exemple.FR' from auth.users where id = :'A5'),
            'L22 H8 anonyme → adresse INVITÉE (casse différente, rôle de GoTrue) : acceptée — ' || :'conv_a5');
update app.security_settings set signup_open_until = now() + interval '30 minutes' where id = 1;
select t.ok(t.convertir(:'A6', 'proprietaire-2201@exemple.fr', 'gotrue') = 'ok',
            'L22 H8 anonyme → e-mail pendant la fenêtre d''ouverture : accepté');
update app.security_settings set signup_open_until = null where id = 1;
-- Le reste n'est pas vu : mises à jour ordinaires d'un anonyme, changement d'adresse d'un adulte.
select t.ok((select t.convertir(null, null, 'rien')) = 'ok', 'L22 H8 (témoin) aucune ligne visée : rien à contrôler');
update auth.users set email_confirmed_at = now() where id = :'A1';
select t.ok(true, 'L22 H8 un compte anonyme peut toujours être mis à jour sans changer d''adresse (session, métadonnées)');
update auth.users set email = 'parent-norm-2201-bis@exemple.fr' where id = :'PN';
select t.ok((select email = 'parent-norm-2201-bis@exemple.fr' from auth.users where id = :'PN'),
            'L22 H8 un adulte existant change d''adresse sans invitation (non concerné)');
delete from auth.users where id in (:'A1', :'A2', :'A3', :'A4', :'A5', :'A6', :'PN');
drop function t.convertir(uuid, text, text);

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

\set TABLES_ECRITES '{auth.users,public.families,public.memberships,public.family_invitations,public.audit_log}'
select t.noact();
update app.security_settings set signup_open_until = null, updated_at = now() where id = 1;
delete from public.families where id = :'fam';
delete from auth.users where id = :'PO';
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'PO', :'fam', :'inv_vivante', :'A1', :'A2', :'A3', :'A4', :'A5', :'A6', :'PN']::uuid[]) \gset
select t.ok(:'restes' = '' and (select signup_open_until is null from app.security_settings where id = 1),
            'L22 nettoyage : plus aucune ligne ne référence la famille, le compte et les invitations du fichier ; fenêtre refermée'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
drop function t.hook_email(text);
drop function t.hook(jsonb);
