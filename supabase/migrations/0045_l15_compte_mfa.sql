-- =============================================================================
-- LOT 15 (1/8) — Compte parent : double authentification EXIGÉE côté serveur
-- pour tout adulte qui l'a activée, et codes de secours.
--
-- CONTEXTE : la console ne demandait qu'un e-mail et un mot de passe, alors que ce
-- compte ouvre l'accès à la position de l'enfant. La double authentification par
-- application de codes (TOTP) est une fonction native de Supabase Auth ; ce fichier
-- apporte la partie BASE DE DONNÉES :
--
--   1. app.mfa_ok() : « le jeton présenté suffit-il pour ce compte ? »
--        - compte SANS facteur vérifié  → oui (niveau aal1 accepté) ;
--        - compte AVEC facteur vérifié  → seulement si le jeton est de niveau aal2
--          (code à 6 chiffres saisi pendant cette session) ;
--        - session ANONYME (appareil enfant) → toujours oui : un appareil n'a pas
--          de double authentification, l'appairage et la collecte ne changent pas.
--      Un mot de passe volé ne suffit donc plus à lire les données d'un enfant.
--   2. Les helpers RLS app.is_parent_of / app.is_owner_of / app.is_member_of
--      intègrent app.mfa_ok() : TOUTES les règles d'accès (existantes et futures,
--      de tous les lots) en héritent sans modification.
--   3. Défense en profondeur : une règle RESTRICTIVE « mfa_required » sur chaque
--      table publique protégée par RLS (app.apply_mfa_policies(), ré-exécutable).
--   4. Les RPC SECURITY DEFINER contournent la RLS : garde-fou dédié sur la
--      création d'un code d'appairage (déclencheur) ; les RPC du LOT 15 appellent
--      app.assert_adult().
--   5. CODES DE SECOURS (Supabase n'en fournit pas) : 8 codes à usage unique,
--      affichés une seule fois, stockés hachés (bcrypt). Un code valide RETIRE la
--      double authentification du compte (le parent n'est pas enfermé dehors) ;
--      l'opération est limitée en essais et inscrite au journal de chaque famille.
--
-- DÉCISION : la double authentification est FORTEMENT PROPOSÉE (écran dédié à la
-- première connexion, rappel permanent tant qu'elle n'est pas active), pas imposée
-- à la création du compte : un parent non technicien qui perd son téléphone ne doit
-- pas perdre l'accès à la supervision de son enfant. Dès qu'elle est activée, elle
-- est en revanche EXIGÉE par le serveur (pas seulement par la console).
-- INTERRUPTEUR (app.security_settings.mfa_mode) : 'opt_in' (défaut, ci-dessus) ou
-- 'required' — tout adulte sans facteur vérifié n'a alors plus aucun accès tant
-- qu'il n'en a pas activé un (la console l'y conduit). À basculer par le
-- propriétaire de la base une fois les parents équipés (SETUP.md) : c'est la
-- seule parade au vol d'un mot de passe suivi de l'inscription, par le voleur, de
-- son propre facteur sur un compte qui n'en avait pas.
--
-- ADDITIF, IDEMPOTENT, ré-exécutable. Aucune migration existante modifiée.
-- =============================================================================


-- =============================================================================
-- 1) Niveau d'assurance du jeton et état de la double authentification.
-- =============================================================================

-- Niveau d'assurance (claim `aal` posé par Supabase Auth) : 'aal1' ou 'aal2'.
create or replace function app.jwt_aal()
returns text
language sql stable set search_path = ''
as $$
  select coalesce(nullif(auth.jwt() ->> 'aal', ''), 'aal1');
$$;
revoke execute on function app.jwt_aal() from public, anon;
grant  execute on function app.jwt_aal() to authenticated;

-- Le compte p_user a-t-il au moins un facteur VÉRIFIÉ ? (SECURITY DEFINER : lit
-- auth.mfa_factors, inaccessible aux clients.) Réservé au serveur.
create or replace function app.has_verified_mfa(p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from auth.mfa_factors f
    where f.user_id = p_user and f.status::text = 'verified'
  );
$$;
revoke execute on function app.has_verified_mfa(uuid) from public, anon, authenticated;

-- Interrupteur global (une ligne). Aucun accès client ; lu par app.mfa_mode().
create table if not exists app.security_settings (
  id          smallint primary key default 1 check (id = 1),
  mfa_mode    text not null default 'opt_in' check (mfa_mode in ('opt_in', 'required')),
  updated_at  timestamptz not null default now()
);
alter table app.security_settings enable row level security;
revoke all on table app.security_settings from public, anon, authenticated;
insert into app.security_settings (id) values (1) on conflict (id) do nothing;
comment on table app.security_settings is
  'LOT15 : mfa_mode = opt_in (double authentification proposée, exigée une fois activée) ou required (exigée de tout adulte). Bascule : update app.security_settings set mfa_mode = ''required'', updated_at = now();';

create or replace function app.mfa_mode()
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce((select s.mfa_mode from app.security_settings s where s.id = 1), 'opt_in');
$$;
revoke execute on function app.mfa_mode() from public, anon;
grant  execute on function app.mfa_mode() to authenticated;

-- Le jeton présenté suffit-il ? Voir l'en-tête. auth.uid() nul (tâche planifiée,
-- action du propriétaire de la base) : sans objet → vrai. Comptes d'APPAREILS
-- (session anonyme, compte lié à un appareil, compte enfant historique avec une
-- appartenance 'child') : jamais concernés, quel que soit le mode.
create or replace function app.mfa_ok()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select case
    when (select auth.uid()) is null then true
    when app.jwt_is_anonymous()      then true
    when app.jwt_aal() in ('aal2', 'aal3') then true
    when exists (select 1 from public.devices d where d.auth_user_id = (select auth.uid()))
      or exists (select 1 from public.memberships m
                 where m.user_id = (select auth.uid()) and m.role = 'child') then true
    else not app.has_verified_mfa((select auth.uid())) and app.mfa_mode() = 'opt_in'
  end;
$$;
revoke execute on function app.mfa_ok() from public, anon;
grant  execute on function app.mfa_ok() to authenticated;


-- =============================================================================
-- 2) Helpers RLS (corps de 0031 + app.mfa_ok()). Signatures et droits inchangés.
--    Un compte d'appareil (rôle 'child') n'est jamais concerné par mfa_ok().
-- =============================================================================
create or replace function app.is_member_of(p_family uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    where m.family_id = p_family
      and m.user_id = (select auth.uid())
      and (
        (m.role = 'child'
         and not exists (select 1 from public.devices d
                         where d.auth_user_id = m.user_id
                           and d.revoked_at is not null))
        or (m.role <> 'child' and app.mfa_ok())
      )
  );
$$;

create or replace function app.is_parent_of(p_family uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not app.jwt_is_anonymous()
     and app.mfa_ok()
     and exists (
       select 1 from public.memberships m
       where m.family_id = p_family
         and m.user_id = (select auth.uid())
         and m.role in ('owner', 'parent', 'guardian')
     );
$$;

create or replace function app.is_owner_of(p_family uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not app.jwt_is_anonymous()
     and app.mfa_ok()
     and exists (
       select 1 from public.memberships m
       where m.family_id = p_family
         and m.user_id = (select auth.uid())
         and m.role = 'owner'
     );
$$;

revoke execute on function app.is_member_of(uuid) from public, anon;
revoke execute on function app.is_parent_of(uuid) from public, anon;
revoke execute on function app.is_owner_of(uuid)  from public, anon;
grant  execute on function app.is_member_of(uuid) to authenticated;
grant  execute on function app.is_parent_of(uuid) to authenticated;
grant  execute on function app.is_owner_of(uuid)  to authenticated;


-- =============================================================================
-- 3) Règle RESTRICTIVE sur chaque table publique protégée par RLS.
--    Une règle restrictive s'ajoute (ET logique) aux règles permissives : même si
--    une future règle oubliait les helpers, un adulte ayant activé la double
--    authentification ne lit ni n'écrit rien avec un jeton aal1.
--    (select app.mfa_ok()) : évalué UNE fois par requête, pas par ligne.
--    Ré-exécutable : à rappeler après l'ajout de tables par d'autres migrations
--    (0052 le refait ; action propriétaire : select app.apply_mfa_policies();).
-- =============================================================================
create or replace function app.apply_mfa_policies()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select c.relname
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
    order by c.relname
  loop
    execute format('drop policy if exists mfa_required on public.%I', r.relname);
    execute format(
      'create policy mfa_required on public.%I as restrictive for all to authenticated '
      || 'using ((select app.mfa_ok())) with check ((select app.mfa_ok()))', r.relname);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function app.apply_mfa_policies() from public, anon, authenticated;

select app.apply_mfa_policies();


-- =============================================================================
-- 4) Garde-fous pour les RPC SECURITY DEFINER (elles contournent la RLS).
-- =============================================================================

-- Appelant = ADULTE authentifié, jeton suffisant. Renvoie son identifiant.
-- Erreurs (messages stables, traduits par la console) :
--   unauthenticated (28000) ; adult_account_required (42501) : session anonyme,
--   compte d'appareil ou compte enfant ; mfa_required (42501).
create or replace function app.assert_adult()
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if app.jwt_is_anonymous()
     or exists (select 1 from auth.users u where u.id = v_uid and u.is_anonymous)
     or exists (select 1 from public.devices d where d.auth_user_id = v_uid)
     or exists (select 1 from public.memberships m where m.user_id = v_uid and m.role = 'child') then
    raise exception 'adult_account_required' using errcode = '42501';
  end if;
  if not app.mfa_ok() then
    raise exception 'mfa_required' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;
revoke execute on function app.assert_adult() from public, anon, authenticated;

-- public.pairing_start (0031) vérifie l'appartenance elle-même, sans passer par
-- la RLS : sans ce déclencheur, un mot de passe volé suffirait à appairer un
-- appareil (et donc à lire les données de l'enfant) malgré la double
-- authentification. Le déclencheur évite de recopier la RPC.
create or replace function app.pairing_codes_guard_mfa()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if not app.mfa_ok() then
    raise exception 'mfa_required' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function app.pairing_codes_guard_mfa() from public, anon;

drop trigger if exists trg_pairing_codes_guard_mfa on public.pairing_codes;
create trigger trg_pairing_codes_guard_mfa
  before insert on public.pairing_codes
  for each row execute function app.pairing_codes_guard_mfa();

-- public.create_family (0031) est SECURITY DEFINER et ne lit aucune table
-- protégée : sans ce déclencheur, un jeton aal1 (mot de passe volé) d'un compte
-- à double authentification créait des familles. Même règle que l'appairage.
create or replace function app.families_guard_mfa()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not app.mfa_ok() then
    raise exception 'mfa_required' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function app.families_guard_mfa() from public, anon, authenticated;

drop trigger if exists trg_families_guard_mfa on public.families;
create trigger trg_families_guard_mfa
  before insert on public.families
  for each row execute function app.families_guard_mfa();

-- Trace d'un événement de COMPTE dans le journal de chaque famille où l'appelant
-- est adulte (le journal est tenu par famille).
create or replace function app.audit_account(p_action text, p_detail jsonb default '{}'::jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  r record;
begin
  if v_uid is null then return; end if;
  for r in select m.family_id, m.role::text as role
             from public.memberships m
            where m.user_id = v_uid and m.role in ('owner', 'parent', 'guardian')
  loop
    insert into public.audit_log (family_id, actor_id, actor_role, action, target_table, detail)
    values (r.family_id, v_uid, r.role, p_action, 'account', coalesce(p_detail, '{}'::jsonb));
  end loop;
end;
$$;
revoke execute on function app.audit_account(text, jsonb) from public, anon, authenticated;

-- Activation / désactivation de la double authentification : Supabase Auth ne
-- permet pas de déclencheur sur auth.mfa_factors (schéma géré). La console
-- appelle cette RPC après chaque changement ; elle LIT l'état réel (pas de
-- déclaration du client) et n'écrit que s'il a changé depuis la dernière trace
-- (account.mfa_enabled / account.mfa_disabled ; un code de secours utilisé
-- compte comme une désactivation). Renvoie { logged, mfa_enabled }.
-- Dernier état CONNU, par compte (indépendant des familles : la double
-- authentification peut être activée avant d'en avoir une).
create table if not exists app.account_mfa_state (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  enabled     boolean not null,
  changed_at  timestamptz not null default now()
);
alter table app.account_mfa_state enable row level security;
revoke all on table app.account_mfa_state from public, anon, authenticated;

create or replace function public.account_mfa_changed()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid    uuid := app.assert_adult();
  v_on     boolean := app.has_verified_mfa(v_uid);
  v_known  boolean;
  v_fams   integer;
begin
  select s.enabled into v_known from app.account_mfa_state s where s.user_id = v_uid for update;
  -- Inchangé, ou jamais activée et toujours inactive : rien à tracer.
  if v_known is not distinct from v_on or (v_known is null and not v_on) then
    if v_known is null then
      insert into app.account_mfa_state (user_id, enabled) values (v_uid, v_on) on conflict (user_id) do nothing;
    end if;
    return jsonb_build_object('logged', false, 'mfa_enabled', v_on);
  end if;
  insert into app.account_mfa_state (user_id, enabled, changed_at) values (v_uid, v_on, now())
  on conflict (user_id) do update set enabled = excluded.enabled, changed_at = excluded.changed_at;
  perform app.audit_account(case when v_on then 'account.mfa_enabled' else 'account.mfa_disabled' end);
  select count(*) into v_fams from public.memberships m
  where m.user_id = v_uid and m.role in ('owner', 'parent', 'guardian');
  -- `logged` : une trace a été écrite (il faut au moins une famille pour cela).
  return jsonb_build_object('logged', v_fams > 0, 'mfa_enabled', v_on);
end;
$$;
revoke execute on function public.account_mfa_changed() from public, anon;
grant  execute on function public.account_mfa_changed() to authenticated;


-- =============================================================================
-- 5) CODES DE SECOURS de la double authentification.
--    Schéma `app` (non exposé par PostgREST), RLS activée SANS règle et aucun
--    privilège client : seules les RPC ci-dessous y accèdent.
--    Minimisation : ni adresse IP, ni appareil ; le code n'est jamais stocké en
--    clair (bcrypt, coût 8) ; journal d'essais purgé à 24 h.
-- =============================================================================
create table if not exists app.mfa_recovery_codes (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  code_hash   text not null,
  created_at  timestamptz not null default now()
);
create index if not exists idx_mfa_recovery_codes_user on app.mfa_recovery_codes (user_id);
alter table app.mfa_recovery_codes enable row level security;
revoke all on table app.mfa_recovery_codes from public, anon, authenticated;

create table if not exists app.mfa_recovery_attempts (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references auth.users (id) on delete cascade,
  succeeded     boolean not null,
  attempted_at  timestamptz not null default now()
);
create index if not exists idx_mfa_recovery_attempts_user
  on app.mfa_recovery_attempts (user_id, attempted_at desc);
alter table app.mfa_recovery_attempts enable row level security;
revoke all on table app.mfa_recovery_attempts from public, anon, authenticated;

comment on table app.mfa_recovery_codes is
  'LOT15 : codes de secours de la double authentification (hachés bcrypt, usage unique). Aucun accès client.';
comment on table app.mfa_recovery_attempts is
  'LOT15 : essais de code de secours (anti force brute). Utilisateur + horodatage + résultat ; purge à 24 h.';

-- État, pour la console : mode (opt_in | required), double authentification
-- active ? codes restants ? Accessible même au niveau aal1 (sans données).
create or replace function public.mfa_recovery_status()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  return jsonb_build_object(
    'mfa_mode',        app.mfa_mode(),
    'mfa_enabled',     app.has_verified_mfa(v_uid),
    'codes_remaining', (select count(*) from app.mfa_recovery_codes c where c.user_id = v_uid),
    'generated_at',    (select min(c.created_at) from app.mfa_recovery_codes c where c.user_id = v_uid));
end;
$$;
revoke execute on function public.mfa_recovery_status() from public, anon;
grant  execute on function public.mfa_recovery_status() to authenticated;

-- (Re)génère 8 codes de secours. Exige une double authentification ACTIVE et un
-- jeton aal2 : seul le titulaire, qui vient de saisir son code à 6 chiffres, peut
-- les obtenir. Les anciens codes sont remplacés. Les codes ne sont renvoyés
-- qu'ICI, une seule fois (10 caractères base32 Crockford, « 7KQ2M-X9D4F »).
create or replace function public.mfa_recovery_generate()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid      uuid := app.assert_adult();
  v_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_rand     bytea;
  v_code     text;
  v_codes    jsonb := '[]'::jsonb;
begin
  if not app.has_verified_mfa(v_uid) then
    raise exception 'mfa_not_enabled' using errcode = 'P0001';
  end if;
  if app.jwt_aal() <> 'aal2' then
    raise exception 'mfa_required' using errcode = '42501';
  end if;

  delete from app.mfa_recovery_codes c where c.user_id = v_uid;
  for n in 1 .. 8 loop
    v_rand := extensions.gen_random_bytes(10);
    v_code := '';
    for i in 0 .. 9 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_rand, i) & 31) + 1, 1);
    end loop;
    insert into app.mfa_recovery_codes (user_id, code_hash)
    values (v_uid, extensions.crypt(v_code, extensions.gen_salt('bf', 8)));
    v_codes := v_codes || to_jsonb(left(v_code, 5) || '-' || right(v_code, 5));
  end loop;

  perform app.audit_account('account.mfa_recovery_codes_generated');
  return jsonb_build_object('codes', v_codes, 'generated_at', now());
end;
$$;
revoke execute on function public.mfa_recovery_generate() from public, anon;
grant  execute on function public.mfa_recovery_generate() to authenticated;

-- Utilise un code de secours : RETIRE la double authentification du compte
-- (tous ses facteurs) et détruit les codes restants. Appelée par un adulte
-- connecté avec son mot de passe (jeton aal1) qui n'a plus son téléphone.
-- Erreurs RENVOYÉES (jamais levées, pour que l'essai raté soit enregistré) :
--   not_authenticated, adult_account_required, mfa_not_enabled,
--   too_many_attempts (+ retry_after_seconds), invalid_code_format, code_not_found.
-- Succès : { "recovered": true }. Limite : 5 échecs par compte et par 15 min.
create or replace function public.mfa_recovery_consume(p_code text)
returns jsonb
language plpgsql security definer set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_code    text;
  v_window  constant interval := interval '15 minutes';
  v_max     constant integer := 5;
  v_fail    integer;
  v_oldest  timestamptz;
  v_match   bigint;
begin
  if v_uid is null then
    return jsonb_build_object('error', 'not_authenticated');
  end if;
  if app.jwt_is_anonymous()
     or exists (select 1 from auth.users u where u.id = v_uid and u.is_anonymous)
     or exists (select 1 from public.devices d where d.auth_user_id = v_uid) then
    return jsonb_build_object('error', 'adult_account_required');
  end if;
  if not app.has_verified_mfa(v_uid) then
    return jsonb_build_object('error', 'mfa_not_enabled');
  end if;

  v_code := case when octet_length(coalesce(p_code, '')) <= 64
                 then coalesce(app.pairing_code_normalize(p_code), '') else '' end;

  perform pg_advisory_xact_lock(hashtext('public.mfa_recovery_consume'), hashtext(v_uid::text));

  delete from app.mfa_recovery_attempts a
   where a.user_id = v_uid and a.attempted_at < now() - interval '24 hours';
  select count(*), min(a.attempted_at) into v_fail, v_oldest
  from app.mfa_recovery_attempts a
  where a.user_id = v_uid and not a.succeeded and a.attempted_at > now() - v_window;
  if v_fail >= v_max then
    return jsonb_build_object('error', 'too_many_attempts',
      'retry_after_seconds', greatest(1, ceil(extract(epoch from (v_oldest + v_window - now()))))::integer);
  end if;

  if v_code !~ '^[0-9A-HJKMNP-TV-Z]{10}$' then
    insert into app.mfa_recovery_attempts (user_id, succeeded) values (v_uid, false);
    return jsonb_build_object('error', 'invalid_code_format');
  end if;

  select c.id into v_match
  from app.mfa_recovery_codes c
  where c.user_id = v_uid and c.code_hash = extensions.crypt(v_code, c.code_hash)
  limit 1;
  if v_match is null then
    insert into app.mfa_recovery_attempts (user_id, succeeded) values (v_uid, false);
    return jsonb_build_object('error', 'code_not_found');
  end if;

  -- Journal AVANT le retrait (l'appelant est encore membre ; l'entrée reste).
  perform app.audit_account('account.mfa_recovery_used');
  delete from auth.mfa_factors f where f.user_id = v_uid;
  -- La trace « code de secours utilisé » vaut désactivation (pas de doublon ensuite).
  update app.account_mfa_state set enabled = false, changed_at = now() where user_id = v_uid;
  delete from app.mfa_recovery_codes c where c.user_id = v_uid;
  insert into app.mfa_recovery_attempts (user_id, succeeded) values (v_uid, true);
  return jsonb_build_object('recovered', true);
end;
$$;
revoke execute on function public.mfa_recovery_consume(text) from public, anon;
grant  execute on function public.mfa_recovery_consume(text) to authenticated;
