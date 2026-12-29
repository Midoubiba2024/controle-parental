-- =============================================================================
-- Banc de test LOCAL : stubs minimaux de l'environnement Supabase, appliqués sur
-- un Postgres jetable AVANT les migrations 0001..00NN. Ne JAMAIS appliquer en
-- production (Supabase fournit déjà ces objets).
--
-- Reproduit : rôles anon / authenticated / service_role / supabase_auth_admin,
-- schéma auth (users minimal avec is_anonymous, uid(), jwt() lisant
-- request.jwt.claims comme PostgREST), schéma extensions (pgcrypto), publication
-- supabase_realtime, privilèges par défaut du schéma public.
-- =============================================================================

do $$ begin create role anon nologin noinherit;                exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin noinherit;       exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin noinherit bypassrls; exception when duplicate_object then null; end $$;
do $$ begin create role supabase_auth_admin nologin noinherit; exception when duplicate_object then null; end $$;

-- Extensions (Supabase : schéma `extensions`).
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
grant usage on schema extensions to anon, authenticated, service_role, supabase_auth_admin;

-- Schéma auth minimal.
create schema if not exists auth;
create table if not exists auth.users (
  id            uuid primary key default gen_random_uuid(),
  email         text,
  is_anonymous  boolean not null default false,
  created_at    timestamptz not null default now(),
  -- LOT 15 : e-mail confirmé (invitation d'un second parent).
  email_confirmed_at timestamptz default now(),
  -- LOT 22 : adresse en attente de confirmation (conversion d'un compte anonyme).
  email_change  text default ''
);

-- LOT 15 : facteurs de double authentification (Supabase Auth). Minimal : seules
-- les colonnes lues par app.has_verified_mfa / supprimées par mfa_recovery_consume.
create table if not exists auth.mfa_factors (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  factor_type text not null default 'totp',
  status      text not null default 'unverified',
  created_at  timestamptz not null default now()
);

create or replace function auth.jwt()
returns jsonb
language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  )::jsonb;
$$;

create or replace function auth.uid()
returns uuid
language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid;
$$;

create or replace function auth.role()
returns text
language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text;
$$;

grant usage on schema auth to anon, authenticated, service_role, supabase_auth_admin;
grant execute on all functions in schema auth to anon, authenticated, service_role, supabase_auth_admin;

-- Privilèges par défaut du schéma public (comme Supabase).
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables    to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

-- Publication Realtime (0012/0018/0019 y ajoutent des tables).
do $$ begin
  create publication supabase_realtime;
exception when duplicate_object then null; end $$;

-- LOT 14 — bouchon de pg_net (schéma `net`) : les requêtes sont seulement
-- ENREGISTRÉES (rien ne sort du banc) ; les tests écrivent eux-mêmes les réponses
-- dans net._http_response pour simuler l'Edge Function d'envoi.
create schema if not exists net;
create sequence if not exists net.http_request_queue_id_seq;
create table if not exists net.http_request_queue (
  id bigint primary key default nextval('net.http_request_queue_id_seq'),
  method text not null, url text not null, headers jsonb not null, body bytea,
  timeout_milliseconds integer not null
);
create table if not exists net._http_response (
  id bigint, status_code integer, content_type text, headers jsonb, content text,
  timed_out boolean, error_msg text, created timestamptz not null default now()
);
create or replace function net.http_post(
  url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
  headers jsonb default '{"Content-Type": "application/json"}'::jsonb,
  timeout_milliseconds integer default 2000
) returns bigint language plpgsql security definer as $$
declare v_id bigint;
begin
  insert into net.http_request_queue (method, url, headers, body, timeout_milliseconds)
  values ('POST', url, headers, convert_to(body::text, 'UTF8'), timeout_milliseconds)
  returning id into v_id;
  return v_id;
end $$;

-- Lot B3 — bouchon minimal de Supabase Storage (`storage.buckets` et `storage.objects`)
-- pour vérifier en CI les règles RLS réelles SELECT / INSERT / DELETE et le contrôle
-- serveur de présence de l'objet avant marquage « purgé ».
create schema if not exists storage;
create table if not exists storage.buckets (
  id                 text primary key,
  name               text not null,
  public             boolean not null default false,
  file_size_limit    bigint,
  allowed_mime_types text[]
);
create table if not exists storage.objects (
  id         uuid primary key default gen_random_uuid(),
  bucket_id  text references storage.buckets (id) on delete cascade,
  name       text not null,
  owner      uuid,
  metadata   jsonb default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (bucket_id, name)
);
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated, service_role;
grant select on table storage.buckets to authenticated, service_role;
grant select, insert, update, delete on table storage.objects to authenticated, service_role;

