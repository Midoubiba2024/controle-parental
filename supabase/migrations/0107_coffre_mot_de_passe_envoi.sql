-- =============================================================================
-- 0107 — Coffre : le mot de passe de la boîte qui envoie les e-mails de l'application
-- (demande du parent, 26/12/2026 : il l'oublie et veut pouvoir le relire).
--
--   * un seul secret par compte, visible de CE compte seulement : ni l'autre parent, ni l'enfant ;
--   * chiffré (Supabase Vault, sinon pgcrypto : app.secret_seal, 0087) ; table illisible par un client ;
--   * relu seulement après une authentification de moins de 2 minutes (app.recent_auth, 0046) :
--     une session restée ouverte ne suffit pas ;
--   * effacé avec le compte. Jamais utilisé par le serveur : l'envoi se règle dans Supabase.
-- =============================================================================
create table if not exists app.account_secrets (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  backend    text not null check (backend in ('vault', 'pgcrypto')),
  vault_id   uuid,
  ciphertext bytea,
  stored_at  timestamptz not null default now(),
  constraint account_secrets_secret check (
    (backend = 'vault' and vault_id is not null and ciphertext is null)
    or (backend = 'pgcrypto' and ciphertext is not null and vault_id is null))
);
alter table app.account_secrets enable row level security;
revoke all on table app.account_secrets from public, anon, authenticated;
comment on table app.account_secrets is
  'Coffre : mot de passe de la boîte d''envoi, chiffré, relu par son seul propriétaire (public.account_secret_reveal).';

-- Secret Vault effacé avec sa ligne, ou remplacé (0085).
create or replace trigger trg_account_secrets_forget
  after delete on app.account_secrets
  for each row execute function app.phone_credentials_forget();
create or replace trigger trg_account_secrets_forget_replace
  after update of vault_id on app.account_secrets
  for each row when (old.vault_id is distinct from new.vault_id)
  execute function app.phone_credentials_forget();

-- Enregistre, remplace, ou retire (texte vide). Le secret est gardé tel quel (espaces compris).
create or replace function public.account_secret_set(p_secret text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  s     record;
begin
  perform app.assert_adult();
  if not app.is_adult_account() or not app.mfa_ok() then return jsonb_build_object('error', 'forbidden'); end if;
  if coalesce(p_secret, '') = '' then
    delete from app.account_secrets where user_id = v_uid;
    return jsonb_build_object('stored_at', null);
  end if;
  if char_length(p_secret) > 200 then return jsonb_build_object('error', 'too_long'); end if;
  select * into s from app.secret_seal(p_secret, 'account_secret_' || v_uid::text, 'Mot de passe de la boîte d''envoi');
  insert into app.account_secrets as a (user_id, backend, vault_id, ciphertext, stored_at)
  values (v_uid, s.backend, s.vault_id, s.ciphertext, now())
  on conflict (user_id) do update
    set backend = excluded.backend, vault_id = excluded.vault_id, ciphertext = excluded.ciphertext, stored_at = now();
  return jsonb_build_object('stored_at', now());
end;
$$;
revoke execute on function public.account_secret_set(text) from public, anon;
grant  execute on function public.account_secret_set(text) to authenticated;

-- Y a-t-il un secret ? Depuis quand ? Jamais le secret.
create or replace function public.account_secret_status()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app.assert_adult();
  if not app.is_adult_account() or not app.mfa_ok() then return jsonb_build_object('error', 'forbidden'); end if;
  return jsonb_build_object('stored_at', (select a.stored_at from app.account_secrets a where a.user_id = (select auth.uid())));
end;
$$;
revoke execute on function public.account_secret_status() from public, anon;
grant  execute on function public.account_secret_status() to authenticated;

-- Le secret en clair, pour son propriétaire qui vient de prouver son identité.
create or replace function public.account_secret_reveal()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  a app.account_secrets%rowtype;
  v text;
begin
  perform app.assert_adult();
  if not app.is_adult_account() or not app.mfa_ok() then return jsonb_build_object('error', 'forbidden'); end if;
  if not app.recent_auth(120) then return jsonb_build_object('error', 'reauth_required'); end if;
  select * into a from app.account_secrets where user_id = (select auth.uid());
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  v := app.secret_open(a.backend, a.vault_id, a.ciphertext);
  if v is null then return jsonb_build_object('error', 'unreadable'); end if;
  return jsonb_build_object('secret', v);
end;
$$;
revoke execute on function public.account_secret_reveal() from public, anon;
grant  execute on function public.account_secret_reveal() to authenticated;
