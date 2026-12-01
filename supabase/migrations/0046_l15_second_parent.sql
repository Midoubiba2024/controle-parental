-- =============================================================================
-- LOT 15 (2/8) — Second parent (fonction J3) et suppression du compte parent.
--
-- CONTEXTE : les rôles owner / parent / guardian existent depuis 0001, mais rien
-- ne permettait d'inviter un second adulte. Pire, les règles d'accès de 0001
-- laissaient TOUT adulte de la famille écrire directement dans `memberships` :
-- un tuteur pouvait se nommer propriétaire, ou ajouter n'importe quel compte.
--
-- CE FICHIER :
--   1. `memberships` n'est plus modifiable côté client (les règles INSERT / UPDATE
--      / DELETE de 0001 sont retirées) : tout passe par les RPC ci-dessous.
--   2. Invitation par CODE À USAGE UNIQUE, même mécanique que l'appairage (0031) :
--      10 caractères base32 Crockford, saisie tolérante, haché avec le sel de la
--      base, limite de 5 essais par 15 min, aucun oracle. En plus : le code est
--      LIÉ À L'ADRESSE E-MAIL de la personne invitée (un code intercepté ne sert à
--      rien sans le compte correspondant, e-mail confirmé) et vaut 24 h.
--   3. Liste des adultes, changement de rôle, retrait (propriétaire seulement,
--      jamais le dernier propriétaire), départ volontaire. Tout est journalisé.
--   4. Un compte d'APPAREIL (session anonyme) ne peut JAMAIS accepter une
--      invitation (app.assert_adult + déclencheur 4a de 0031).
--   5. Suppression du compte parent, avec décision explicite pour chaque famille
--      dont il est le dernier propriétaire : la supprimer ou la transférer.
--   6. Filet de sécurité : une famille ne reste jamais sans propriétaire (compte
--      supprimé depuis le tableau de bord Supabase, par exemple).
--
-- ADDITIF, IDEMPOTENT. Dépend de 0045 (app.assert_adult, app.mfa_ok).
-- =============================================================================


-- =============================================================================
-- 1) memberships : nom affiché de l'adulte + écriture réservée aux RPC.
-- =============================================================================
alter table public.memberships
  add column if not exists display_name text
    check (display_name is null or char_length(display_name) between 1 and 60);

comment on column public.memberships.display_name is
  'LOT15 : nom affiché de l''adulte dans cette famille (ex. « Maman »), choisi par lui-même. Montré dans le journal, y compris à l''enfant.';

-- Plus aucune écriture directe (0001 : memberships_insert/update pour tout adulte).
drop policy if exists memberships_insert on public.memberships;
drop policy if exists memberships_update on public.memberships;
drop policy if exists memberships_delete on public.memberships;
revoke insert, update, delete on table public.memberships from anon, authenticated;


-- =============================================================================
-- 2) Invitations.
-- =============================================================================
create table if not exists public.family_invitations (
  id           uuid primary key default gen_random_uuid(),
  family_id    uuid not null references public.families (id) on delete cascade,
  -- Adresse de la personne invitée (minuscules). Donnée personnelle d'un tiers :
  -- purgée avec l'invitation (30 jours après son expiration, cf. 0050).
  email        text not null check (char_length(email) between 3 and 254),
  role         app.family_role not null default 'parent' check (role in ('parent', 'guardian')),
  code_hash    text not null,
  expires_at   timestamptz not null,
  consumed_at  timestamptz,
  consumed_by  uuid references auth.users (id) on delete set null,
  revoked_at   timestamptz,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists idx_family_invitations_family on public.family_invitations (family_id, created_at desc);
create index if not exists idx_family_invitations_hash   on public.family_invitations (code_hash);
create index if not exists idx_family_invitations_consumed_by on public.family_invitations (consumed_by);
create index if not exists idx_family_invitations_created_by  on public.family_invitations (created_by);

comment on table public.family_invitations is
  'LOT15 : invitations d''un second adulte (code à usage unique, haché, lié à un e-mail, 24 h). Lecture : propriétaire. Écriture : RPC uniquement.';

alter table public.family_invitations enable row level security;
-- Lecture par le PROPRIÉTAIRE uniquement, et jamais l'empreinte du code.
revoke all on table public.family_invitations from public, anon, authenticated;
grant select (id, family_id, email, role, expires_at, consumed_at, revoked_at, created_by, created_at)
  on table public.family_invitations to authenticated;
drop policy if exists family_invitations_select on public.family_invitations;
create policy family_invitations_select on public.family_invitations
  for select to authenticated using (app.is_owner_of(family_id));
drop policy if exists mfa_required on public.family_invitations;
create policy mfa_required on public.family_invitations as restrictive for all to authenticated
  using ((select app.mfa_ok())) with check ((select app.mfa_ok()));

-- Journal anti force brute (même modèle que app.pairing_attempts).
create table if not exists app.invitation_attempts (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references auth.users (id) on delete cascade,
  succeeded     boolean not null,
  attempted_at  timestamptz not null default now()
);
create index if not exists idx_invitation_attempts_user on app.invitation_attempts (user_id, attempted_at desc);
alter table app.invitation_attempts enable row level security;
revoke all on table app.invitation_attempts from public, anon, authenticated;
comment on table app.invitation_attempts is
  'LOT15 : essais de code d''invitation (anti force brute). Utilisateur + horodatage + résultat ; purge à 24 h.';

-- Empreinte d'un code d'invitation : même sel que l'appairage (app.pairing_pepper).
-- p_previous : ancien sel, accepté sans limite de durée après UNE rotation (une
-- invitation vit 24 h, plus longtemps que les 10 min d'un code d'appairage).
create or replace function app.invite_code_hash(p_code text, p_previous boolean default false)
returns text
language sql stable security definer set search_path = ''
as $$
  select case
    when not coalesce(p_previous, false) then
      encode(extensions.digest('invite:' ||
        coalesce((select pp.current_pepper from app.pairing_pepper pp where pp.id = 1), '')
        || ':' || p_code, 'sha256'), 'hex')
    else
      (select encode(extensions.digest('invite:' || pp.previous_pepper || ':' || p_code, 'sha256'), 'hex')
         from app.pairing_pepper pp
        where pp.id = 1 and pp.previous_pepper is not null)
  end;
$$;
revoke execute on function app.invite_code_hash(text, boolean) from public, anon, authenticated;

-- Rôle de l'appelant dans une famille (NULL s'il n'en est pas membre).
create or replace function app.my_role_in(p_family uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select m.role::text from public.memberships m
  where m.family_id = p_family and m.user_id = (select auth.uid());
$$;
revoke execute on function app.my_role_in(uuid) from public, anon, authenticated;


-- -----------------------------------------------------------------------------
-- family_invite_create — le PROPRIÉTAIRE invite un adulte par son e-mail.
-- Renvoie le code EN CLAIR une seule fois : { invitation_id, code, code_display,
-- expires_at, role, email }. Erreurs LEVÉES (codes stables) : unauthenticated,
-- adult_account_required, mfa_required, owner_required, invalid_email,
-- invalid_role, already_member, too_many_active_invitations.
-- Une invitation active par adresse ; 5 invitations actives au plus par famille.
-- -----------------------------------------------------------------------------
create or replace function public.family_invite_create(
  p_family_id uuid, p_email text, p_role text default 'parent'
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid      uuid := app.assert_adult();
  v_email    text := lower(btrim(coalesce(p_email, '')));
  v_role     text := coalesce(p_role, 'parent');
  v_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_rand     bytea;
  v_code     text := '';
  v_expires  timestamptz := now() + interval '24 hours';
  v_id       uuid;
begin
  if p_family_id is null or app.my_role_in(p_family_id) is distinct from 'owner' then
    raise exception 'owner_required' using errcode = '42501';
  end if;
  if char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid_email' using errcode = '22023';
  end if;
  if v_role not in ('parent', 'guardian') then
    raise exception 'invalid_role' using errcode = '22023';
  end if;
  if exists (select 1 from public.memberships m
             join auth.users u on u.id = m.user_id
             where m.family_id = p_family_id and lower(u.email) = v_email) then
    raise exception 'already_member' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext('public.family_invite_create'), hashtext(p_family_id::text));

  -- Une seule invitation active par adresse : la précédente est annulée.
  update public.family_invitations i
     set revoked_at = now()
   where i.family_id = p_family_id and i.email = v_email
     and i.consumed_at is null and i.revoked_at is null and i.expires_at > now();

  if (select count(*) from public.family_invitations i
       where i.family_id = p_family_id
         and i.consumed_at is null and i.revoked_at is null and i.expires_at > now()) >= 5 then
    raise exception 'too_many_active_invitations' using errcode = 'P0001';
  end if;

  v_rand := extensions.gen_random_bytes(10);
  for i in 0 .. 9 loop
    v_code := v_code || substr(v_alphabet, (get_byte(v_rand, i) & 31) + 1, 1);
  end loop;

  insert into public.family_invitations (family_id, email, role, code_hash, expires_at, created_by)
  values (p_family_id, v_email, v_role::app.family_role, app.invite_code_hash(v_code, false), v_expires, v_uid)
  returning id into v_id;

  -- Journal : le rôle proposé, jamais l'adresse (minimisation, journal gardé 2 ans).
  perform app.audit(p_family_id, 'member.invited', null::uuid, 'family_invitations', v_id,
                    jsonb_build_object('role', v_role, 'ttl_hours', 24));

  return jsonb_build_object('invitation_id', v_id, 'code', v_code,
                            'code_display', left(v_code, 5) || '-' || right(v_code, 5),
                            'expires_at', v_expires, 'role', v_role, 'email', v_email);
end;
$$;
revoke execute on function public.family_invite_create(uuid, text, text) from public, anon;
grant  execute on function public.family_invite_create(uuid, text, text) to authenticated;

-- family_invite_revoke — le propriétaire annule une invitation en attente.
create or replace function public.family_invite_revoke(p_invitation_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := app.assert_adult();
  v_inv public.family_invitations;
begin
  select i.* into v_inv from public.family_invitations i where i.id = p_invitation_id for update;
  if v_inv.id is null or app.my_role_in(v_inv.family_id) is distinct from 'owner' then
    raise exception 'owner_required' using errcode = '42501';
  end if;
  if v_inv.consumed_at is null and v_inv.revoked_at is null then
    update public.family_invitations set revoked_at = now() where id = v_inv.id;
    perform app.audit(v_inv.family_id, 'member.invitation_revoked', null::uuid,
                      'family_invitations', v_inv.id, jsonb_build_object('role', v_inv.role));
  end if;
  return jsonb_build_object('revoked', true);
end;
$$;
revoke execute on function public.family_invite_revoke(uuid) from public, anon;
grant  execute on function public.family_invite_revoke(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- family_invite_accept — un ADULTE connecté saisit le code reçu.
-- Erreurs RENVOYÉES { "error": … } (jamais levées : l'essai raté est compté) :
--   not_authenticated, adult_account_required (session anonyme, compte d'appareil
--   ou compte enfant — non compté), mfa_required, email_not_confirmed,
--   too_many_attempts (+ retry_after_seconds), invalid_code_format,
--   code_not_found (code inconnu OU destiné à une autre adresse : pas d'oracle),
--   code_already_used, code_expired (expiré ou annulé), already_member.
-- Succès : { family_id, family_name, role }.
-- -----------------------------------------------------------------------------
create or replace function public.family_invite_accept(p_code text)
returns jsonb
language plpgsql security definer set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_user    record;
  v_code    text;
  v_hash    text;
  v_inv     public.family_invitations;
  v_window  constant interval := interval '15 minutes';
  v_max     constant integer := 5;
  v_fail    integer;
  v_oldest  timestamptz;
begin
  if v_uid is null then
    return jsonb_build_object('error', 'not_authenticated');
  end if;
  select u.email, u.is_anonymous, u.email_confirmed_at into v_user from auth.users u where u.id = v_uid;
  -- Jamais un appareil : claim du jeton, état du compte, lien à un appareil,
  -- appartenance 'child'. (Le déclencheur 4a de 0031 le refuserait aussi.)
  if app.jwt_is_anonymous() or coalesce(v_user.is_anonymous, true)
     or exists (select 1 from public.devices d where d.auth_user_id = v_uid)
     or exists (select 1 from public.memberships m where m.user_id = v_uid and m.role = 'child') then
    return jsonb_build_object('error', 'adult_account_required');
  end if;
  if not app.mfa_ok() then
    return jsonb_build_object('error', 'mfa_required');
  end if;
  if v_user.email is null or v_user.email_confirmed_at is null then
    return jsonb_build_object('error', 'email_not_confirmed');
  end if;

  v_code := case when octet_length(coalesce(p_code, '')) <= 64
                 then coalesce(app.pairing_code_normalize(p_code), '') else '' end;

  perform pg_advisory_xact_lock(hashtext('public.family_invite_accept'), hashtext(v_uid::text));

  delete from app.invitation_attempts a
   where a.user_id = v_uid and a.attempted_at < now() - interval '24 hours';
  select count(*), min(a.attempted_at) into v_fail, v_oldest
  from app.invitation_attempts a
  where a.user_id = v_uid and not a.succeeded and a.attempted_at > now() - v_window;
  if v_fail >= v_max then
    return jsonb_build_object('error', 'too_many_attempts',
      'retry_after_seconds', greatest(1, ceil(extract(epoch from (v_oldest + v_window - now()))))::integer);
  end if;

  if v_code !~ '^[0-9A-HJKMNP-TV-Z]{10}$' then
    insert into app.invitation_attempts (user_id, succeeded) values (v_uid, false);
    return jsonb_build_object('error', 'invalid_code_format');
  end if;

  v_hash := app.invite_code_hash(v_code, false);
  select i.* into v_inv from public.family_invitations i
  where i.code_hash = v_hash
  order by (i.consumed_at is null and i.revoked_at is null and i.expires_at > now()) desc, i.created_at desc
  limit 1 for update;
  if v_inv.id is null then
    v_hash := app.invite_code_hash(v_code, true);
    if v_hash is not null then
      select i.* into v_inv from public.family_invitations i
      where i.code_hash = v_hash
      order by (i.consumed_at is null and i.revoked_at is null and i.expires_at > now()) desc, i.created_at desc
      limit 1 for update;
    end if;
  end if;

  -- Code inconnu, ou destiné à une AUTRE adresse : même réponse (pas d'oracle).
  if v_inv.id is null or v_inv.email <> lower(v_user.email) then
    insert into app.invitation_attempts (user_id, succeeded) values (v_uid, false);
    return jsonb_build_object('error', 'code_not_found');
  end if;
  if v_inv.consumed_at is not null then
    insert into app.invitation_attempts (user_id, succeeded) values (v_uid, false);
    return jsonb_build_object('error', 'code_already_used');
  end if;
  -- Émetteur retiré, rétrogradé ou supprimé : l'invitation ne vaut plus rien
  -- (les déclencheurs de la section 4 ter la révoquent déjà ; double sécurité).
  if v_inv.revoked_at is not null or v_inv.expires_at <= now()
     or not exists (select 1 from public.memberships m
                    where m.family_id = v_inv.family_id and m.user_id = v_inv.created_by
                      and m.role = 'owner') then
    insert into app.invitation_attempts (user_id, succeeded) values (v_uid, false);
    return jsonb_build_object('error', 'code_expired');
  end if;
  if exists (select 1 from public.memberships m where m.family_id = v_inv.family_id and m.user_id = v_uid) then
    return jsonb_build_object('error', 'already_member');
  end if;

  insert into public.memberships (family_id, user_id, role) values (v_inv.family_id, v_uid, v_inv.role);
  update public.family_invitations set consumed_at = now(), consumed_by = v_uid where id = v_inv.id;
  insert into app.invitation_attempts (user_id, succeeded) values (v_uid, true);

  perform app.audit(v_inv.family_id, 'member.joined', null::uuid, 'memberships', v_uid,
                    jsonb_build_object('role', v_inv.role, 'via', 'invitation'));

  return jsonb_build_object('family_id', v_inv.family_id,
                            'family_name', (select f.name from public.families f where f.id = v_inv.family_id),
                            'role', v_inv.role);
end;
$$;
revoke execute on function public.family_invite_accept(text) from public, anon;
grant  execute on function public.family_invite_accept(text) to authenticated;


-- =============================================================================
-- 3) Adultes de la famille : liste, nom affiché, rôle, retrait.
-- =============================================================================

-- Liste des ADULTES (jamais les comptes d'appareils), pour les adultes de la
-- famille. L'adresse e-mail vient de auth.users (d'où SECURITY DEFINER).
create or replace function public.family_members(p_family_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_parent_of(p_family_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', m.user_id, 'role', m.role, 'display_name', m.display_name,
             'email', u.email, 'joined_at', m.created_at,
             'is_self', m.user_id = (select auth.uid()),
             'mfa_enabled', app.has_verified_mfa(m.user_id))
           order by (m.role = 'owner') desc, m.created_at)
    from public.memberships m
    join auth.users u on u.id = m.user_id
    where m.family_id = p_family_id and m.role in ('owner', 'parent', 'guardian')
  ), '[]'::jsonb);
end;
$$;
revoke execute on function public.family_members(uuid) from public, anon;
grant  execute on function public.family_members(uuid) to authenticated;

-- Chaque adulte choisit SON nom affiché dans la famille (vide = retiré).
create or replace function public.family_member_set_name(p_family_id uuid, p_name text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid  uuid := app.assert_adult();
  v_old  text;
  v_name text := nullif(btrim(left(regexp_replace(left(coalesce(p_name, ''), 200),
                   '[[:cntrl:]­؜᠎​-‏ -‮⁠-⁯﻿]', '', 'g'), 60)), '');
begin
  if app.my_role_in(p_family_id) is null or app.my_role_in(p_family_id) = 'child' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select m.display_name into v_old from public.memberships m
  where m.family_id = p_family_id and m.user_id = v_uid;
  if v_old is not distinct from v_name then
    return jsonb_build_object('display_name', v_name);
  end if;
  -- Deux adultes d'une même famille ne portent jamais le même nom (casse
  -- ignorée) : l'enfant ne voit que le nom et le rôle dans son journal.
  if v_name is not null and exists (
       select 1 from public.memberships m
       where m.family_id = p_family_id and m.user_id <> v_uid
         and lower(m.display_name) = lower(v_name)) then
    return jsonb_build_object('error', 'name_taken');
  end if;
  update public.memberships set display_name = v_name
   where family_id = p_family_id and user_id = v_uid;
  -- Le changement de nom est journalisé (ancien → nouveau) : les entrées déjà
  -- écrites gardent le nom porté à ce moment-là (colonne audit_log.actor_label).
  perform app.audit(p_family_id, 'member.renamed', null::uuid, 'memberships', v_uid,
                    jsonb_build_object('from', v_old, 'to', v_name));
  return jsonb_build_object('display_name', v_name);
end;
$$;
revoke execute on function public.family_member_set_name(uuid, text) from public, anon;
grant  execute on function public.family_member_set_name(uuid, text) to authenticated;

-- Changement de rôle d'un adulte — PROPRIÉTAIRE seulement, jamais le dernier
-- propriétaire rétrogradé. Erreurs : owner_required, invalid_role, not_found,
-- last_owner.
create or replace function public.family_member_set_role(p_family_id uuid, p_user_id uuid, p_role text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := app.assert_adult();
  v_old text;
begin
  if p_family_id is null or app.my_role_in(p_family_id) is distinct from 'owner' then
    raise exception 'owner_required' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('owner', 'parent', 'guardian') then
    raise exception 'invalid_role' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('public.family_members_write'), hashtext(p_family_id::text));

  select m.role::text into v_old from public.memberships m
  where m.family_id = p_family_id and m.user_id = p_user_id and m.role in ('owner', 'parent', 'guardian');
  if v_old is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_old = p_role then
    return jsonb_build_object('role', p_role, 'changed', false);
  end if;
  if v_old = 'owner' and (select count(*) from public.memberships m
                          where m.family_id = p_family_id and m.role = 'owner') <= 1 then
    raise exception 'last_owner' using errcode = 'P0001';
  end if;

  update public.memberships set role = p_role::app.family_role
   where family_id = p_family_id and user_id = p_user_id;
  perform app.audit(p_family_id, 'member.role_changed', null::uuid, 'memberships', p_user_id,
                    jsonb_build_object('from', v_old, 'to', p_role));
  return jsonb_build_object('role', p_role, 'changed', true);
end;
$$;
revoke execute on function public.family_member_set_role(uuid, uuid, text) from public, anon;
grant  execute on function public.family_member_set_role(uuid, uuid, text) to authenticated;

-- Retrait d'un adulte par le PROPRIÉTAIRE, ou départ volontaire d'un adulte
-- (p_user_id = soi-même). Jamais le dernier propriétaire. L'accès est coupé
-- immédiatement (la RLS relit `memberships` à chaque requête).
create or replace function public.family_member_remove(p_family_id uuid, p_user_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid  uuid := app.assert_adult();
  v_mine text := app.my_role_in(p_family_id);
  v_role text;
  v_self boolean := (p_user_id = v_uid);
begin
  if v_mine is null or v_mine = 'child' or (not v_self and v_mine <> 'owner') then
    raise exception 'owner_required' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('public.family_members_write'), hashtext(p_family_id::text));

  select m.role::text into v_role from public.memberships m
  where m.family_id = p_family_id and m.user_id = p_user_id and m.role in ('owner', 'parent', 'guardian');
  if v_role is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_role = 'owner' and (select count(*) from public.memberships m
                           where m.family_id = p_family_id and m.role = 'owner') <= 1 then
    raise exception 'last_owner' using errcode = 'P0001';
  end if;

  -- Journal AVANT le retrait (en cas de départ, l'appelant est encore membre).
  perform app.audit(p_family_id, case when v_self then 'member.left' else 'member.removed' end,
                    null::uuid, 'memberships', p_user_id, jsonb_build_object('role', v_role));
  delete from public.memberships where family_id = p_family_id and user_id = p_user_id;
  return jsonb_build_object('removed', true);
end;
$$;
revoke execute on function public.family_member_remove(uuid, uuid) from public, anon;
grant  execute on function public.family_member_remove(uuid, uuid) to authenticated;


-- =============================================================================
-- 4) Filet de sécurité : jamais de famille sans propriétaire.
--    Les RPC ci-dessus l'empêchent déjà. Restent les suppressions HORS RPC :
--    compte effacé depuis le tableau de bord Supabase (cascade sur memberships),
--    intervention SQL. Alors :
--      * il reste un adulte → le plus ancien parent (à défaut tuteur) devient
--        propriétaire, et c'est journalisé ;
--      * il ne reste AUCUN adulte → la famille est supprimée avec toutes ses
--        données (on ne garde pas les données d'enfants dont plus personne ne
--        répond). Ses appareils perdent leur accès (cascade + déclencheur 5b).
--    Sans effet quand la famille elle-même est en cours de suppression.
-- =============================================================================
create or replace function app.memberships_keep_owner()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_next uuid;
begin
  if tg_op = 'UPDATE' then
    if old.role = 'owner' and new.role <> 'owner'
       and not exists (select 1 from public.memberships m
                       where m.family_id = old.family_id and m.role = 'owner' and m.id <> old.id) then
      raise exception 'last_owner' using errcode = 'P0001';
    end if;
    return new;
  end if;

  -- DELETE
  if old.role not in ('owner', 'parent', 'guardian')
     or not exists (select 1 from public.families f where f.id = old.family_id)
     or exists (select 1 from public.memberships m
                where m.family_id = old.family_id and m.role = 'owner') then
    return old;
  end if;

  select m.user_id into v_next from public.memberships m
  where m.family_id = old.family_id and m.role in ('parent', 'guardian')
  order by (m.role = 'parent') desc, m.created_at
  limit 1;

  if v_next is null then
    delete from public.families where id = old.family_id;
  else
    update public.memberships set role = 'owner' where family_id = old.family_id and user_id = v_next;
    insert into public.audit_log (family_id, actor_id, actor_role, action, target_table, target_id, detail)
    values (old.family_id, null, null, 'member.owner_transferred', 'memberships', v_next,
            jsonb_build_object('via', 'last_owner_removed'));
  end if;
  return old;
end;
$$;
revoke execute on function app.memberships_keep_owner() from public, anon, authenticated;

drop trigger if exists trg_memberships_keep_owner_upd on public.memberships;
create trigger trg_memberships_keep_owner_upd
  before update of role on public.memberships
  for each row execute function app.memberships_keep_owner();
drop trigger if exists trg_memberships_keep_owner_del on public.memberships;
create trigger trg_memberships_keep_owner_del
  after delete on public.memberships
  for each row execute function app.memberships_keep_owner();

-- Nom affiché unique par famille (casse ignorée). Index partiel : plusieurs
-- adultes peuvent ne pas avoir de nom.
create unique index if not exists uq_memberships_display_name
  on public.memberships (family_id, lower(display_name)) where display_name is not null;


-- =============================================================================
-- 4 bis) Cohérence famille ↔ enfant ↔ appareil, quelle que soit la règle d'accès.
--    Les règles UPDATE héritées (commands, time_grants, requests, devices…) ne
--    vérifient que is_parent_of(family_id) : un adulte d'une AUTRE famille (par
--    exemple retiré de celle-ci puis créateur de la sienne) pourrait rattacher
--    une ligne de sa famille à l'enfant ou à l'appareil d'autrui. Ce déclencheur
--    générique refuse toute ligne dont l'enfant ou l'appareil n'appartient pas à
--    la famille indiquée (family_mismatch). Il est posé sur TOUTES les tables
--    publiques ayant family_id et child_id ou device_id (app.apply_family_guards,
--    rappelée en fin de LOT 15 et à relancer après les migrations d'autres lots).
--    UPDATE : vérifié seulement si le rattachement change ; NULL toujours admis
--    (actions ON DELETE SET NULL). Nommé « zz_… » : il passe APRÈS les autres
--    déclencheurs BEFORE et contrôle donc la ligne finale.
-- =============================================================================
create or replace function app.family_consistency_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  j        jsonb := to_jsonb(new);
  o        jsonb;
  v_family uuid := (j ->> 'family_id')::uuid;
  v_child  uuid := (j ->> 'child_id')::uuid;
  v_device uuid := case when tg_table_name = 'devices' then null else (j ->> 'device_id')::uuid end;
  v_fam2   uuid;
  v_child2 uuid;
begin
  if v_family is null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    o := to_jsonb(old);
    if (o ->> 'family_id') is not distinct from (j ->> 'family_id')
       and (o ->> 'child_id') is not distinct from (j ->> 'child_id')
       and (o ->> 'device_id') is not distinct from (j ->> 'device_id') then
      return new;
    end if;
  end if;
  if v_child is not null then
    select c.family_id into v_fam2 from public.children c where c.id = v_child;
    if found and v_fam2 <> v_family then
      raise exception 'family_mismatch' using errcode = '42501';
    end if;
  end if;
  if v_device is not null then
    select d.family_id, d.child_id into v_fam2, v_child2 from public.devices d where d.id = v_device;
    if found and (v_fam2 <> v_family
                  or (v_child is not null and v_child2 is not null and v_child2 <> v_child)) then
      raise exception 'family_mismatch' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function app.family_consistency_guard() from public, anon, authenticated;

create or replace function app.apply_family_guards()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r     record;
  v_n   integer := 0;
begin
  for r in
    select c.table_name,
           string_agg(quote_ident(c.column_name), ', ' order by c.column_name) as cols
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
      and c.column_name in ('family_id', 'child_id', 'device_id')
    group by c.table_name
    having bool_or(c.column_name = 'family_id')
       and (bool_or(c.column_name = 'child_id') or bool_or(c.column_name = 'device_id'))
  loop
    execute format('drop trigger if exists zz_family_consistency on public.%I', r.table_name);
    execute format('create trigger zz_family_consistency before insert or update of %s on public.%I '
                   'for each row execute function app.family_consistency_guard()', r.cols, r.table_name);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function app.apply_family_guards() from public, anon, authenticated;


-- =============================================================================
-- 4 ter) Ce qu'un adulte a émis s'éteint avec ses droits.
--    Retrait d'un adulte (RPC, suppression de compte, intervention SQL) : ses
--    codes d'appairage en cours expirent et ses invitations sont révoquées.
--    Perte du rôle propriétaire : ses invitations sont révoquées (seul un
--    propriétaire invite). Compte supprimé (created_by → NULL par la clé
--    étrangère) : même effet, quel que soit l'ordre des cascades.
-- =============================================================================
create or replace function app.memberships_revoke_issued()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.families f where f.id = coalesce(old.family_id, new.family_id)) then
    return coalesce(new, old);                 -- famille en cours de suppression
  end if;
  if tg_op = 'DELETE' then
    update public.pairing_codes set expires_at = now()
     where family_id = old.family_id and created_by = old.user_id
       and consumed_at is null and expires_at > now();
    update public.family_invitations set revoked_at = now()
     where family_id = old.family_id and created_by = old.user_id
       and consumed_at is null and revoked_at is null;
    return old;
  end if;
  if old.role = 'owner' and new.role <> 'owner' then
    update public.family_invitations set revoked_at = now()
     where family_id = old.family_id and created_by = old.user_id
       and consumed_at is null and revoked_at is null;
  end if;
  if old.role in ('owner', 'parent', 'guardian') and new.role not in ('owner', 'parent', 'guardian') then
    update public.pairing_codes set expires_at = now()
     where family_id = old.family_id and created_by = old.user_id
       and consumed_at is null and expires_at > now();
  end if;
  return new;
end;
$$;
revoke execute on function app.memberships_revoke_issued() from public, anon, authenticated;

drop trigger if exists trg_memberships_revoke_issued on public.memberships;
create trigger trg_memberships_revoke_issued
  after delete or update of role on public.memberships
  for each row execute function app.memberships_revoke_issued();

create or replace function app.issued_creator_gone()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.created_by is not null and new.created_by is null and new.consumed_at is null then
    if tg_table_name = 'pairing_codes' then
      new.expires_at := least(new.expires_at, now());
    else
      new.revoked_at := coalesce(new.revoked_at, now());
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function app.issued_creator_gone() from public, anon, authenticated;

drop trigger if exists zz_pairing_codes_creator_gone on public.pairing_codes;
create trigger zz_pairing_codes_creator_gone
  before update of created_by on public.pairing_codes
  for each row execute function app.issued_creator_gone();
drop trigger if exists zz_family_invitations_creator_gone on public.family_invitations;
create trigger zz_family_invitations_creator_gone
  before update of created_by on public.family_invitations
  for each row execute function app.issued_creator_gone();



-- =============================================================================
-- 5) Suppression du compte parent.
-- =============================================================================

-- Ce que la suppression implique, famille par famille (pour l'écran de la console).
--   sole_adult : l'appelant est le seul adulte → la famille sera supprimée ;
--   sole_owner : il est le seul propriétaire mais d'autres adultes existent →
--                il doit choisir : transférer la propriété ou supprimer la famille.
create or replace function public.account_deletion_preview()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := app.assert_adult();
begin
  return jsonb_build_object('families', coalesce((
    select jsonb_agg(jsonb_build_object(
      'family_id', f.id, 'name', f.name, 'role', m.role,
      'children', (select count(*) from public.children c where c.family_id = f.id),
      'sole_owner', m.role = 'owner' and not exists (
          select 1 from public.memberships o
          where o.family_id = f.id and o.role = 'owner' and o.user_id <> v_uid),
      'sole_adult', not exists (
          select 1 from public.memberships o
          where o.family_id = f.id and o.role in ('owner', 'parent', 'guardian') and o.user_id <> v_uid),
      'other_adults', coalesce((
          select jsonb_agg(jsonb_build_object('user_id', o.user_id, 'role', o.role,
                                              'display_name', o.display_name, 'email', u.email)
                           order by o.created_at)
          from public.memberships o join auth.users u on u.id = o.user_id
          where o.family_id = f.id and o.role in ('owner', 'parent', 'guardian') and o.user_id <> v_uid
        ), '[]'::jsonb)
    ) order by f.created_at)
    from public.memberships m
    join public.families f on f.id = m.family_id
    where m.user_id = v_uid and m.role in ('owner', 'parent', 'guardian')
  ), '[]'::jsonb));
end;
$$;
revoke execute on function public.account_deletion_preview() from public, anon;
grant  execute on function public.account_deletion_preview() to authenticated;

-- Authentification RÉCENTE : vrai si le jeton porte une méthode d'authentification
-- (claim amr : mot de passe, code à 6 chiffres, lien reçu par e-mail…) datant de
-- moins de p_seconds. Le rafraîchissement d'un jeton ne la renouvelle pas : une
-- session volée ou restée ouverte ne suffit pas pour une action irréversible.
create or replace function app.recent_auth(p_seconds integer default 600)
returns boolean
language sql stable set search_path = ''
as $$
  select exists (
    select 1
    from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array'
                                   then auth.jwt() -> 'amr' else '[]'::jsonb end) e
    where jsonb_typeof(e) = 'object'
      and (e ->> 'timestamp') ~ '^[0-9]+(\.[0-9]+)?$'
      and (e ->> 'timestamp')::numeric >= extract(epoch from now()) - p_seconds
  );
$$;
revoke execute on function app.recent_auth(integer) from public, anon, authenticated;

-- Supprime le compte de l'appelant. p_decisions : une décision par famille dont il
-- est le DERNIER propriétaire :
--   [ { "family_id": "…", "action": "delete" },
--     { "family_id": "…", "action": "transfer", "new_owner": "<user_id>" } ]
-- Sans décision pour une telle famille : erreur family_decision_required (rien
-- n'est supprimé). Seul adulte de la famille : seule l'action "delete" est admise.
-- Dans les familles qui subsistent, le départ est journalisé (member.left).
-- Exige une authentification de moins de 10 minutes (app.recent_auth) : la console
-- redemande le mot de passe, ou le code à 6 chiffres si la double authentification
-- est active, juste avant. Sinon : reauthentication_needed (rien n'est supprimé).
create or replace function public.delete_my_account(p_decisions jsonb default '[]'::jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid       uuid := app.assert_adult();
  v_dec       jsonb := coalesce(p_decisions, '[]'::jsonb);
  r           record;
  v_action    text;
  v_new_owner uuid;
  v_deleted   integer := 0;
begin
  if jsonb_typeof(v_dec) <> 'array' or octet_length(v_dec::text) > 16384 then
    raise exception 'invalid_decisions' using errcode = '22023';
  end if;
  if not app.recent_auth(600) then
    raise exception 'reauthentication_needed' using errcode = '42501';
  end if;

  for r in
    select m.family_id, m.role::text as role,
           not exists (select 1 from public.memberships o
                       where o.family_id = m.family_id and o.role = 'owner' and o.user_id <> v_uid) as sole_owner,
           not exists (select 1 from public.memberships o
                       where o.family_id = m.family_id and o.role in ('owner', 'parent', 'guardian')
                         and o.user_id <> v_uid) as sole_adult
    from public.memberships m
    where m.user_id = v_uid and m.role in ('owner', 'parent', 'guardian')
    order by m.created_at
  loop
    perform pg_advisory_xact_lock(hashtext('public.family_members_write'), hashtext(r.family_id::text));

    if r.role = 'owner' and r.sole_owner then
      select d ->> 'action', nullif(d ->> 'new_owner', '')::uuid into v_action, v_new_owner
      from jsonb_array_elements(v_dec) d
      where d ->> 'family_id' = r.family_id::text
      limit 1;

      if v_action = 'delete' then
        delete from public.families where id = r.family_id;
        v_deleted := v_deleted + 1;
        continue;
      elsif v_action = 'transfer' and not r.sole_adult
            and exists (select 1 from public.memberships o
                        where o.family_id = r.family_id and o.user_id = v_new_owner
                          and o.user_id <> v_uid and o.role in ('parent', 'guardian')) then
        update public.memberships set role = 'owner'
         where family_id = r.family_id and user_id = v_new_owner;
        perform app.audit(r.family_id, 'member.role_changed', null::uuid, 'memberships', v_new_owner,
                          jsonb_build_object('to', 'owner', 'via', 'account_deletion'));
      else
        raise exception 'family_decision_required' using errcode = 'P0001';
      end if;
    end if;

    perform app.audit(r.family_id, 'member.left', null::uuid, 'memberships', v_uid,
                      jsonb_build_object('role', r.role, 'via', 'account_deletion'));
    delete from public.memberships where family_id = r.family_id and user_id = v_uid;
  end loop;

  -- Le compte lui-même : sessions, facteurs et codes de secours partent en cascade.
  delete from auth.users where id = v_uid;
  return jsonb_build_object('deleted', true, 'families_deleted', v_deleted);
end;
$$;
revoke execute on function public.delete_my_account(jsonb) from public, anon;
grant  execute on function public.delete_my_account(jsonb) to authenticated;
