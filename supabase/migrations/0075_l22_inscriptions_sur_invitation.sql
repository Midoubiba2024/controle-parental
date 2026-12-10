-- =============================================================================
-- LOT 22 — Inscriptions sur invitation (hook Supabase « Before User Created »).
--
-- CONTEXTE : la console est publique (GitHub Pages) et `enable_signup = true` :
-- n'importe qui pouvait créer un compte parent sur le projet. Couper « Allow new
-- users to sign up » N'EST PAS une solution : l'appareil de l'enfant s'appaire en
-- ouvrant une session ANONYME (POST /auth/v1/signup, docs/14 §2), et GoTrue
-- refuse aussi les inscriptions anonymes quand les inscriptions sont coupées
-- (supabase/auth, internal/api/anonymous.go, SignupAnonymously :
-- `if config.DisableSignup { return ... ErrorCodeSignupDisabled ... }`).
--
-- CE FICHIER : une fonction Postgres appelée par GoTrue AVANT toute création de
-- compte (Authentication → Hooks → « Before User Created », type Postgres ;
-- supabase/config.toml [auth.hook.before_user_created] pour la pile locale).
--   * Compte ANONYME (appareil de l'enfant : user.is_anonymous = true, sans
--     e-mail) : TOUJOURS accepté. L'appairage ne doit jamais casser ; les limites
--     existantes s'appliquent (10 inscriptions anonymes par heure et par IP).
--   * Compte avec E-MAIL : accepté seulement si
--       (a) une invitation VIVANTE existe pour cette adresse dans
--           public.family_invitations (0046 : non consommée, non révoquée, non
--           expirée), comparaison insensible à la casse et aux espaces ; ou
--       (b) la fenêtre d'ouverture temporaire est active :
--           app.security_settings.signup_open_until > now() (porte de secours du
--           propriétaire, ouverte À LA MAIN depuis le SQL Editor — SETUP.md).
--   * Sinon, et pour tout événement mal formé : refus HTTP 403, message STABLE
--     `signup_closed` (lu par la console), IDENTIQUE dans tous les cas : la
--     réponse ne dit jamais si une invitation existe pour une autre adresse.
--
-- AUTRE PORTE, MÊME RÈGLE : une session anonyme peut se donner une adresse e-mail
-- (PUT /auth/v1/user) et devenir un compte adulte SANS passer par ce hook
-- (constaté sur GoTrue v2.197.0). Un déclencheur de contrainte DIFFÉRÉ sur
-- auth.users (vérifié à la fin de la transaction de GoTrue) applique donc la
-- même règle à cette conversion : invitation vivante pour la nouvelle adresse ou
-- fenêtre ouverte, sinon la transaction échoue (« signup_closed »). Les appareils
-- ne se convertissent jamais ; les comptes adultes existants ne sont pas vus.
--
-- Ouvrir la fenêtre 30 minutes, puis la refermer :
--   update app.security_settings set signup_open_until = now() + interval '30 minutes', updated_at = now();
--   update app.security_settings set signup_open_until = null, updated_at = now();
--
-- Droits : SECURITY DEFINER (propriétaire des migrations, propriétaire aussi des
-- tables lues : RLS sans effet pour lui), search_path vide. Exécutable par
-- supabase_auth_admin SEULEMENT (jamais par public, anon ni authenticated : la
-- fonction ne doit pas devenir un oracle « cette adresse est-elle invitée ? »).
--
-- ADDITIF, IDEMPOTENT. Sans effet tant que le hook n'est pas activé dans le
-- tableau de bord (hébergé) ; actif dès le démarrage de la pile locale.
-- =============================================================================

-- 1) Fenêtre d'ouverture temporaire (null = fermée, valeur par défaut).
alter table app.security_settings
  add column if not exists signup_open_until timestamptz;

comment on column app.security_settings.signup_open_until is
  'LOT22 : inscriptions par e-mail ouvertes à TOUS jusqu''à cette date (porte de secours du propriétaire ; null = fermée). Ouvrir : update app.security_settings set signup_open_until = now() + interval ''30 minutes'', updated_at = now(); fermer : … set signup_open_until = null …';

-- 2) Règle commune : une adresse e-mail peut-elle créer un compte maintenant ?
--    (a) invitation VIVANTE pour cette adresse, ou (b) fenêtre d'ouverture active.
create or replace function app.signup_email_allowed(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(lower(btrim(p_email)), '') is not null
     and (
       exists (
         select 1
           from public.family_invitations i
          where lower(btrim(i.email)) = lower(btrim(p_email))
            and i.consumed_at is null
            and i.revoked_at is null
            and i.expires_at > now()
       )
       or exists (
         select 1
           from app.security_settings s
          where s.id = 1
            and s.signup_open_until is not null
            and s.signup_open_until > now()
       )
     );
$$;
revoke execute on function app.signup_email_allowed(text) from public, anon, authenticated;

-- 3) Hook « Before User Created ».
create or replace function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_refus constant jsonb := jsonb_build_object(
    'error', jsonb_build_object('http_code', 403, 'message', 'signup_closed'));
  v_user  jsonb;
  v_email text;
begin
  if event is null or jsonb_typeof(event) <> 'object' then
    return v_refus;
  end if;
  v_user := event -> 'user';
  if v_user is null or jsonb_typeof(v_user) <> 'object' then
    return v_refus;
  end if;

  -- Adresse : chaîne JSON uniquement (toute autre forme compte comme absente).
  v_email := case when jsonb_typeof(v_user -> 'email') = 'string'
                  then lower(btrim(v_user ->> 'email')) end;
  if v_email = '' then
    v_email := null;
  end if;

  -- Appareil de l'enfant : booléen JSON `true` explicite, et aucune adresse.
  if v_user -> 'is_anonymous' = 'true'::jsonb and v_email is null then
    return '{}'::jsonb;
  end if;

  if v_email is null then
    return v_refus;
  end if;

  if app.signup_email_allowed(v_email) then
    return '{}'::jsonb;
  end if;

  return v_refus;
end;
$$;

comment on function public.hook_before_user_created(jsonb) is
  'LOT22 : hook Supabase « Before User Created ». Anonyme (appareil) : accepté. E-mail : accepté si invitation vivante pour cette adresse ou fenêtre app.security_settings.signup_open_until active ; sinon 403 signup_closed (message identique dans tous les cas de refus).';

revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;

-- 4) Conversion d'une session anonyme en compte e-mail : même règle.
--    GoTrue passe is_anonymous à false PUIS écrit email, dans la même
--    transaction (verify.go, emailChangeVerify ; en confirmation automatique,
--    l'adresse visée n'est même pas encore en base lors de la bascule). Le
--    contrôle est donc DIFFÉRÉ à la fin de la transaction et relit la ligne
--    FINALE : adresse (email, sinon email_change) avec invitation vivante ou
--    fenêtre ouverte, sinon la transaction échoue (« signup_closed »). Une
--    conversion sans aucune adresse (liaison d'une autre identité…) est refusée.
create or replace function app.guard_anonymous_conversion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_anonyme boolean;
  v_adresse text;
begin
  select u.is_anonymous,
         coalesce(nullif(btrim(u.email), ''), nullif(btrim(u.email_change), ''))
    into v_anonyme, v_adresse
    from auth.users u
   where u.id = new.id;
  if not found then
    return null;                      -- compte supprimé dans la même transaction
  end if;
  if v_anonyme is true and v_adresse is null then
    return null;                      -- toujours un simple appareil anonyme
  end if;
  if not app.signup_email_allowed(v_adresse) then
    raise exception 'signup_closed' using errcode = '42501',
      hint = 'LOT22 : un compte anonyme (appareil) ne devient pas un compte adulte sans invitation pour cette adresse.';
  end if;
  return null;
end;
$$;
revoke execute on function app.guard_anonymous_conversion() from public, anon, authenticated;

drop trigger if exists zz_l22_anonymous_conversion on auth.users;
create constraint trigger zz_l22_anonymous_conversion
  after update of is_anonymous, email, email_change on auth.users
  deferrable initially deferred
  for each row
  when (old.is_anonymous is true)
  execute function app.guard_anonymous_conversion();

comment on function app.guard_anonymous_conversion() is
  'LOT22 : à la fin de la transaction, refuse (signup_closed) qu''un compte anonyme soit devenu un compte e-mail sans invitation vivante pour cette adresse ni fenêtre d''ouverture (même règle que public.hook_before_user_created).';
