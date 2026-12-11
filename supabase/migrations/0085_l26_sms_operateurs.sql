-- =============================================================================
-- LOT 26 — SOS relayé par l'OPÉRATEUR du parent : SMS gratuits Free Mobile et,
-- sur choix explicite du parent, WhatsApp gratuit par CallMeBot (service NON officiel).
--
-- CONSTAT (famille réelle, décembre 2026) : un prestataire payant (Twilio) vers la
-- France est hors de portée d'un particulier (compte d'essai limité aux modèles,
-- numéro de portable FR interdit en A2P, identifiant alphanumérique soumis à un
-- enregistrement AF2M d'entreprise). Deux passerelles PERSONNELLES et gratuites :
--   * Free Mobile, option « Notifications par SMS » : SMS UNIQUEMENT vers la ligne
--     Free titulaire de l'identifiant et de la clé ;
--   * CallMeBot (tiers non officiel, possiblement hors UE) : WhatsApp UNIQUEMENT vers
--     le numéro lié à la clé ; CONTENU MINIMAL (prénom, heure, lien ; jamais le
--     message de l'enfant, sa position ni ses photos).
--
-- CE QUI CHANGE
--   1) public.parent_phones.carrier (énuméré public.phone_carrier).
--   2) Identifiants des passerelles (app.parent_phone_credentials, un jeu par numéro et
--      par passerelle) CHIFFRÉS AU REPOS — Supabase Vault s'il existe, sinon pgcrypto
--      avec une clé gardée hors de la table (app.secret_keyring) — saisis en ÉCRITURE
--      SEULE par le titulaire du numéro, jamais rendus. Journal sans la clé.
--   3) ROUTAGE PAR NUMÉRO (app.relay_phone_route) : sms → free | twilio ; whatsapp →
--      callmebot | twilio ; sinon rien (« pas encore configuré »). Identifiants dans la
--      requête SIGNÉE (HMAC, v2) vers sos-relay, jamais journalisés ni renvoyés.
--   4) TEXTES LÉGAUX : nouvelle version (2026-12-11) qui nomme CallMeBot. Version à
--      DEUX NIVEAUX : l'attestation sur la version de base (2026-12-09) garde TOUT ce
--      qui existait (appairage, SOS, notification, SMS Free / Twilio, WhatsApp Twilio) ;
--      seule la route CallMeBot exige l'attestation sur la version en vigueur.
--   5) Vérification d'un numéro par un code envoyé par la passerelle choisie ;
--      plafonds INCHANGÉS et communs à toutes les routes d'un canal.
--
-- REQUÊTE v2 (route ≠ prestataire par défaut). Chaîne signée, champs séparés par un
-- saut de ligne :   v2 \n ts \n id \n channel \n to \n kind \n route \n cred \n payload
-- (cred = JSON des identifiants). La route par défaut reste en v1 : une fonction plus
-- ancienne continue de servir Twilio et ne déclare pas les nouvelles routes (sonde) —
-- la base ne les emprunte alors pas.
--
-- REDÉFINITIONS (copie fidèle de 0071 / 0072 / 0074 / 0084 — type « repress » du LOT 24 compris, seul le prédicat « canal prêt »
-- devient « route prête POUR CE NUMÉRO ») : legal_version, has_parental_attestation,
-- relay_enqueue, relay_dispatch, relay_post, relay_collect, relay_probe,
-- phone_send_code, sos_relay_test, sos_relay_overview, sos_call_contacts,
-- sos_delivery_state.
--
-- ADDITIF, IDEMPOTENT. Dépend de 0071–0074.
-- =============================================================================

-- =============================================================================
-- 1) Opérateur du numéro, routes
-- =============================================================================
do $$ begin
  create type public.phone_carrier as enum ('free', 'orange', 'sfr', 'bouygues', 'other');
exception when duplicate_object then null; end $$;
alter table public.parent_phones add column if not exists carrier public.phone_carrier not null default 'other';
comment on column public.parent_phones.carrier is
  'LOT26 : opérateur déclaré par le titulaire (free, orange, sfr, bouygues, other = autre / je ne sais pas).';

-- Route empruntée par un envoi (null : envoi antérieur au LOT 26, prestataire par défaut).
alter table app.sos_relay_outbox add column if not exists route text;
alter table app.sos_relay_outbox drop constraint if exists sos_relay_outbox_route_check;
alter table app.sos_relay_outbox add constraint sos_relay_outbox_route_check
  check (route in ('twilio', 'free', 'callmebot'));

-- La fonction déclare (sonde signée) savoir emprunter ces routes. Aucun secret serveur
-- n'est nécessaire : les identifiants sont ceux du parent.
alter table app.relay_config add column if not exists free_ready boolean not null default false;
alter table app.relay_config add column if not exists callmebot_ready boolean not null default false;

-- =============================================================================
-- 2) Coffre des secrets : Supabase Vault s'il existe, sinon pgcrypto.
-- =============================================================================
-- Clé du chiffrement pgcrypto (repli sans Vault) : HORS de la table des identifiants,
-- illisible par tout client. Créée une fois, jamais rendue.
create table if not exists app.secret_keyring (
  id         boolean primary key default true check (id),
  key        bytea not null check (octet_length(key) = 32),
  created_at timestamptz not null default now()
);
alter table app.secret_keyring enable row level security;
revoke all on table app.secret_keyring from public, anon, authenticated;
insert into app.secret_keyring (id, key) values (true, extensions.gen_random_bytes(32)) on conflict (id) do nothing;

-- Identifiants d'une passerelle pour un numéro (un jeu par passerelle). AUCUN accès client.
--   free      : {"user", "pass"} (identifiant et clé de l'option « Notifications par SMS »)
--   callmebot : {"apikey"}       (clé reçue du bot pour CE numéro WhatsApp)
create table if not exists app.parent_phone_credentials (
  phone_id        uuid not null references public.parent_phones (id) on delete cascade,
  provider        text not null check (provider in ('free', 'callmebot')),
  user_id         uuid not null references auth.users (id) on delete cascade,
  backend         text not null check (backend in ('vault', 'pgcrypto')),
  vault_id        uuid,
  ciphertext      bytea,
  stored_at       timestamptz not null default now(),
  -- Dernier envoi accepté par la passerelle ; dernier refus de la clé par elle.
  last_ok_at      timestamptz,
  auth_failed_at  timestamptz,
  primary key (phone_id, provider),
  constraint parent_phone_credentials_secret check (
    (backend = 'vault' and vault_id is not null and ciphertext is null)
    or (backend = 'pgcrypto' and ciphertext is not null and vault_id is null))
);
create index if not exists idx_phone_credentials_user on app.parent_phone_credentials (user_id);
alter table app.parent_phone_credentials enable row level security;
revoke all on table app.parent_phone_credentials from public, anon, authenticated;

create or replace function app.secret_vault_available()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select to_regclass('vault.secrets') is not null
     and to_regclass('vault.decrypted_secrets') is not null
     and to_regprocedure('vault.create_secret(text,text,text,uuid)') is not null;
$$;
revoke execute on function app.secret_vault_available() from public, anon, authenticated;

-- Efface le secret Vault d'une ligne supprimée ou remplacée (numéro retiré, compte
-- effacé, purge des numéros jamais vérifiés : la cascade passe par ce déclencheur).
create or replace function app.phone_credentials_forget()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.backend = 'vault' and old.vault_id is not null and app.secret_vault_available() then
    begin
      execute 'delete from vault.secrets where id = $1' using old.vault_id;
    exception when others then
      perform app.alert_log_error('phone_credentials_forget', sqlstate, sqlerrm);
    end;
  end if;
  return null;
end;
$$;
revoke execute on function app.phone_credentials_forget() from public, anon, authenticated;
create or replace trigger trg_phone_credentials_forget
  after delete on app.parent_phone_credentials
  for each row execute function app.phone_credentials_forget();
create or replace trigger trg_phone_credentials_forget_replace
  after update of vault_id on app.parent_phone_credentials
  for each row when (old.vault_id is distinct from new.vault_id)
  execute function app.phone_credentials_forget();

-- Enregistre (ou remplace) les identifiants chiffrés d'une passerelle pour un numéro.
create or replace function app.phone_credentials_put(p_phone uuid, p_user uuid, p_provider text, p_plain text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_vault uuid;
  v_ct    bytea;
  v_key   bytea;
begin
  if app.secret_vault_available() then
    begin
      execute 'select vault.create_secret($1, $2, $3)'
         into v_vault
        using p_plain,
              'cp_' || p_provider || '_' || p_phone::text || '_' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint::text,
              'LOT26 : identifiants d''une passerelle d''alerte d''un numéro de parent (écriture seule)';
    exception when others then
      perform app.alert_log_error('phone_credentials_put_vault', sqlstate, sqlerrm);
      v_vault := null;
    end;
  end if;
  if v_vault is null then
    select k.key into v_key from app.secret_keyring k where k.id;
    v_ct := extensions.pgp_sym_encrypt(p_plain, encode(v_key, 'hex'), 'cipher-algo=aes256, compress-algo=0');
  end if;
  insert into app.parent_phone_credentials as c (phone_id, provider, user_id, backend, vault_id, ciphertext, stored_at,
                                               last_ok_at, auth_failed_at)
  values (p_phone, p_provider, p_user, case when v_vault is null then 'pgcrypto' else 'vault' end, v_vault, v_ct, now(), null, null)
  on conflict (phone_id, provider) do update
     set user_id = excluded.user_id, backend = excluded.backend, vault_id = excluded.vault_id,
         ciphertext = excluded.ciphertext, stored_at = excluded.stored_at, last_ok_at = null, auth_failed_at = null;
  return case when v_vault is null then 'pgcrypto' else 'vault' end;
end;
$$;
revoke execute on function app.phone_credentials_put(uuid, uuid, text, text) from public, anon, authenticated;

-- Identifiants EN CLAIR (JSON) — UNIQUEMENT pour app.relay_post.
create or replace function app.phone_credentials_plain(p_phone uuid, p_provider text)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  c     app.parent_phone_credentials%rowtype;
  v     text;
  v_key bytea;
begin
  select * into c from app.parent_phone_credentials where phone_id = p_phone and provider = p_provider;
  if not found then return null; end if;
  if c.backend = 'vault' then
    if not app.secret_vault_available() then return null; end if;
    execute 'select decrypted_secret from vault.decrypted_secrets where id = $1' into v using c.vault_id;
  else
    select k.key into v_key from app.secret_keyring k where k.id;
    v := extensions.pgp_sym_decrypt(c.ciphertext, encode(v_key, 'hex'));
  end if;
  return v;
exception when others then
  perform app.alert_log_error('phone_credentials_plain', sqlstate, sqlerrm);
  return null;
end;
$$;
revoke execute on function app.phone_credentials_plain(uuid, text) from public, anon, authenticated;

-- Journal (LOT 15) : identifiants enregistrés / retirés — jamais la clé, jamais
-- l'identifiant. Dans chaque famille où le titulaire est adulte (sans enfant visé :
-- le journal de l'enfant ne le montre pas).
create or replace function app.phone_credentials_audit(p_phone uuid, p_action text, p_provider text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare r record;
begin
  for r in select m.family_id from public.memberships m
            where m.user_id = (select auth.uid()) and m.role in ('owner', 'parent', 'guardian')
  loop
    perform app.audit(r.family_id, p_action, null, 'parent_phones', p_phone, jsonb_build_object('provider', p_provider));
  end loop;
exception when others then
  perform app.alert_log_error('phone_credentials_audit', sqlstate, sqlerrm);
end;
$$;
revoke execute on function app.phone_credentials_audit(uuid, text, text) from public, anon, authenticated;

-- =============================================================================
-- 3) Textes légaux : version à DEUX NIVEAUX.
--    * app.legal_version() : version EN VIGUEUR (celle que la console fait attester) ;
--    * app.legal_base_version() : version minimale qui garde tout ce qui existait
--      avant le LOT 26 (appairage, SOS, notification, SMS Free / Twilio, WhatsApp
--      Twilio). La version en vigueur n'ajoute qu'une route FACULTATIVE (CallMeBot) :
--      seule son activation et ses envois exigent l'attestation en vigueur.
-- =============================================================================
create or replace function app.legal_version()
returns text
language sql immutable set search_path = ''
as $$ select '2026-12-11'::text; $$;
revoke execute on function app.legal_version() from public, anon;
grant  execute on function app.legal_version() to authenticated;

create or replace function app.legal_base_version()
returns text
language sql immutable set search_path = ''
as $$ select '2026-12-09'::text; $$;
revoke execute on function app.legal_base_version() from public, anon;
grant  execute on function app.legal_base_version() to authenticated;

-- Version attestée encore valable pour les fonctions de base : une date ISO entre la
-- version de base et la version en vigueur (« legacy », une version antérieure : non).
create or replace function app.legal_version_ok(p_version text)
returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(p_version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  and p_version >= app.legal_base_version() and p_version <= app.legal_version(), false);
$$;
revoke execute on function app.legal_version_ok(text) from public, anon;
grant  execute on function app.legal_version_ok(text) to authenticated;

-- Attestation du parent (0074) : version de base ou plus récente.
create or replace function app.has_parental_attestation(p_child uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.consents c
                 where c.child_id = p_child and c.purpose = 'parental_authority'
                   and c.basis = 'parental_authority' and c.granted
                   and app.legal_version_ok(c.version))
     and exists (select 1 from public.consents c
                 where c.child_id = p_child and c.purpose = 'child_informed'
                   and c.basis = 'parental_authority' and c.granted
                   and app.legal_version_ok(c.version));
$$;
revoke execute on function app.has_parental_attestation(uuid) from public, anon;
grant  execute on function app.has_parental_attestation(uuid) to authenticated;

-- Attestation sur la version EN VIGUEUR (route CallMeBot seulement).
create or replace function app.has_current_attestation(p_child uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.consents c
                 where c.child_id = p_child and c.purpose = 'parental_authority'
                   and c.basis = 'parental_authority' and c.granted and c.version = app.legal_version())
     and exists (select 1 from public.consents c
                 where c.child_id = p_child and c.purpose = 'child_informed'
                   and c.basis = 'parental_authority' and c.granted and c.version = app.legal_version());
$$;
revoke execute on function app.has_current_attestation(uuid) from public, anon;
grant  execute on function app.has_current_attestation(uuid) to authenticated;

-- Tous les enfants encore supervisés des familles où ce compte est adulte sont-ils
-- attestés sur la version EN VIGUEUR ? (activation de CallMeBot)
create or replace function app.relay_callmebot_terms_ok(p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not exists (
    select 1 from public.memberships m
      join public.children c on c.family_id = m.family_id
     where m.user_id = p_user and m.role in ('owner', 'parent', 'guardian')
       and c.supervision_ended_at is null
       and not app.has_current_attestation(c.id));
$$;
revoke execute on function app.relay_callmebot_terms_ok(uuid) from public, anon, authenticated;

-- =============================================================================
-- 4) Routage par numéro
-- =============================================================================
create or replace function app.relay_free_available()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select c.enabled and c.function_url is not null and c.free_ready
                     from app.relay_config c where c.id), false)
     and to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null;
$$;
revoke execute on function app.relay_free_available() from public, anon, authenticated;

create or replace function app.relay_callmebot_available()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select c.enabled and c.function_url is not null and c.callmebot_ready
                     from app.relay_config c where c.id), false)
     and to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null;
$$;
revoke execute on function app.relay_callmebot_available() from public, anon, authenticated;

-- Route d'un envoi vers CE numéro sur CE canal : 'free', 'callmebot', 'twilio' ou null
-- (rien ne partirait).
--   sms      : Free si numéro Free + identifiants + route déclarée par la fonction ;
--   whatsapp : CallMeBot si clé + route déclarée + textes EN VIGUEUR attestés (pour
--              l'enfant du SOS ; sans enfant — code, essai, affichage — pour tous les
--              enfants du titulaire) ;
--   sinon le prestataire payant du canal s'il est prêt.
-- Après un refus de la clé (403 Free, clé invalide CallMeBot), les messages de SOS
-- passent par le prestataire payant s'il est prêt ; le code et l'essai restent sur la
-- passerelle (c'est eux qui prouvent une clé remplacée).
create or replace function app.relay_phone_route(p_phone uuid, p_channel text, p_kind text default 'sos', p_child uuid default null)
returns text
language sql stable security definer set search_path = ''
as $$
  select case
    when p_channel = 'sms'
         and exists (select 1 from public.parent_phones p
                       join app.parent_phone_credentials c
                         on c.phone_id = p.id and c.provider = 'free' and c.user_id = p.user_id
                      where p.id = p_phone and p.carrier = 'free'
                        and (c.auth_failed_at is null or p_kind in ('code', 'test') or not app.relay_channel_ready('sms')))
         and app.relay_free_available()
      then 'free'
    when p_channel = 'whatsapp'
         and exists (select 1 from public.parent_phones p
                       join app.parent_phone_credentials c
                         on c.phone_id = p.id and c.provider = 'callmebot' and c.user_id = p.user_id
                      where p.id = p_phone
                        and (c.auth_failed_at is null or p_kind in ('code', 'test') or not app.relay_channel_ready('whatsapp'))
                        and case when p_child is not null then app.has_current_attestation(p_child)
                                 else app.relay_callmebot_terms_ok(p.user_id) end)
         and app.relay_callmebot_available()
      then 'callmebot'
    when app.relay_channel_ready(p_channel) then 'twilio'
  end;
$$;
revoke execute on function app.relay_phone_route(uuid, text, text, uuid) from public, anon, authenticated;

-- Même vérité que app.relay_child_channel_ok, numéro par numéro : un SMS / WhatsApp
-- partirait-il vers CE numéro pour un SOS de cet enfant ?
create or replace function app.relay_child_phone_ok(p_child uuid, p_phone uuid, p_channel text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.relay_phone_route(p_phone, p_channel, 'sos', p_child) is not null and app.has_parental_attestation(p_child);
$$;
revoke execute on function app.relay_child_phone_ok(uuid, uuid, text) from public, anon, authenticated;

-- Canal d'un code de vérification pour CE numéro : celui demandé s'il a une route,
-- sinon SMS (Free d'abord), sinon WhatsApp.
create or replace function app.relay_code_channel(p_phone uuid, p_prefer text)
returns text
language sql stable security definer set search_path = ''
as $$
  select case when p_prefer in ('sms', 'whatsapp') and app.relay_phone_route(p_phone, p_prefer, 'code') is not null then p_prefer
              when app.relay_phone_route(p_phone, 'sms', 'code') is not null then 'sms'
              when app.relay_phone_route(p_phone, 'whatsapp', 'code') is not null then 'whatsapp' end;
$$;
revoke execute on function app.relay_code_channel(uuid, text) from public, anon, authenticated;

-- =============================================================================
-- 5) Mise en file (0071), route prête POUR CE NUMÉRO.
-- =============================================================================
create or replace function app.relay_enqueue(p_sos uuid, p_kind text)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  s        public.sos_events%rowtype;
  cfg      app.relay_config%rowtype;
  r        record;
  v_cap    boolean;
  v_reason text;
  n        integer := 0;
begin
  select * into s from public.sos_events where id = p_sos;
  if not found then return 0; end if;
  select * into cfg from app.relay_config where id;
  if not found then return 0; end if;
  -- SMS / WhatsApp seulement si le parent a accepté les textes EN VIGUEUR pour cet
  -- enfant et si une route existe POUR CE NUMÉRO (app.relay_child_phone_ok, LOT 26).
  -- Sérialise les mises en file d'un même SOS (plafonds exacts).
  perform pg_advisory_xact_lock(hashtextextended('cp.relay:' || s.family_id::text, 0));

  for r in
    select p.id as phone_id, p.user_id, ch.channel
      from public.memberships m
      join auth.users u on u.id = m.user_id and u.is_anonymous is not true
      join public.parent_phones p on p.user_id = m.user_id and p.verified_at is not null
      cross join lateral (values ('sms'), ('whatsapp')) as ch(channel)
     where m.family_id = s.family_id and m.role in ('owner', 'parent', 'guardian')
       and ((ch.channel = 'sms' and p.sms_enabled) or (ch.channel = 'whatsapp' and p.whatsapp_enabled))
     order by p.created_at
  loop
    continue when not app.relay_child_phone_ok(s.child_id, r.phone_id, r.channel);
    if p_kind = 'update' then
      continue when exists (select 1 from app.sos_relay_outbox o
                             where o.sos_id = p_sos and o.phone_id = r.phone_id and o.channel = r.channel
                               and o.kind in ('sos', 'update') and o.status = 'pending');
    elsif p_kind = 'ended' then
      continue when not exists (select 1 from app.sos_relay_outbox o
                                 where o.sos_id = p_sos and o.phone_id = r.phone_id and o.channel = r.channel
                                   and o.kind = 'sos' and o.status in ('sending', 'sent'));
      update app.sos_relay_outbox set status = 'expired', last_error = 'sos_ended'
       where sos_id = p_sos and phone_id = r.phone_id and channel = r.channel
         and kind in ('sos', 'repress') and status = 'pending';
    elsif p_kind = 'repress' then
      -- LOT 24 — relance : la fenêtre de 2 min est tenue par public.sos_repress ; une relance
      -- encore en attente vers ce numéro portera le compteur à jour (composé à l'envoi).
      continue when exists (select 1 from app.sos_relay_outbox o
                             where o.sos_id = p_sos and o.phone_id = r.phone_id and o.channel = r.channel
                               and o.kind = 'repress' and o.status = 'pending');
    elsif p_kind = 'sos' then
      continue when exists (select 1 from app.sos_relay_outbox o
                             where o.sos_id = p_sos and o.phone_id = r.phone_id and o.channel = r.channel and o.kind = 'sos');
    end if;

    -- Plafonds communs à toutes les routes du canal (Free compris).
    v_cap := false;
    if app.relay_counted(s.family_id, r.channel, p_sos, null) >= cfg.episode_cap then
      v_cap := true; v_reason := 'episode_cap';
    elsif app.relay_counted(s.family_id, r.channel, null, now() - interval '24 hours')
          >= cfg.daily_cap + (case when p_kind in ('sos', 'repress') then cfg.sos_reserve else 0 end) then
      v_cap := true; v_reason := 'daily_cap';
    end if;
    if v_cap then
      if not exists (select 1 from app.sos_relay_outbox o
                      where o.sos_id = p_sos and o.phone_id = r.phone_id and o.channel = r.channel and o.status = 'capped') then
        insert into app.sos_relay_outbox (kind, channel, family_id, sos_id, user_id, phone_id, status, last_error)
        values (p_kind, r.channel, s.family_id, p_sos, r.user_id, r.phone_id, 'capped', v_reason);
      end if;
      continue;
    end if;

    insert into app.sos_relay_outbox (kind, channel, family_id, sos_id, user_id, phone_id,
                                      max_attempts, next_attempt_at, expires_at)
    values (p_kind, r.channel, s.family_id, p_sos, r.user_id, r.phone_id,
            case when p_kind in ('sos', 'repress') then 10 else 6 end,
            now() + case when p_kind = 'update' then interval '15 seconds' else interval '0' end,
            now() + case when p_kind = 'ended' then interval '30 minutes' else interval '2 hours' end);
    n := n + 1;
  end loop;

  if n > 0 and p_kind <> 'update' then
    begin
      perform app.relay_dispatch(null, p_sos, 20);
    exception when others then
      perform app.alert_log_error('relay_dispatch_immediate', sqlstate, sqlerrm);
    end;
  end if;
  return n;
exception when others then
  perform app.alert_log_error('relay_enqueue', sqlstate, sqlerrm);
  return 0;
end;
$$;
revoke execute on function app.relay_enqueue(uuid, text) from public, anon, authenticated;

-- =============================================================================
-- 6) Envoi : requête signée v1 (route par défaut) ou v2 (passerelle + identifiants).
-- =============================================================================
create or replace function app.relay_post(p_id uuid, p_channel text, p_to text, p_kind text, p_payload text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  cfg       app.relay_config%rowtype;
  o         app.sos_relay_outbox%rowtype;
  v_ts      bigint := floor(extract(epoch from clock_timestamp()))::bigint;
  v_child   uuid;
  v_route   text;
  v_cred    text;
  v_payload text := p_payload;
  v_sig     text;
begin
  select * into cfg from app.relay_config where id;
  if p_channel in ('sms', 'whatsapp') then
    select * into o from app.sos_relay_outbox where id = p_id;
    if found then
      select s.child_id into v_child from public.sos_events s where s.id = o.sos_id;
      v_route := app.relay_phone_route(o.phone_id, p_channel, p_kind, v_child);
      if v_route in ('free', 'callmebot') then
        v_cred := app.phone_credentials_plain(o.phone_id, v_route);
        -- Coffre illisible : prestataire par défaut s'il est prêt, sinon l'envoi échoue proprement.
        if v_cred is null then v_route := case when app.relay_channel_ready(p_channel) then 'twilio' end; end if;
      end if;
      update app.sos_relay_outbox set route = coalesce(v_route, 'twilio') where id = p_id;
    end if;
  end if;
  if v_route in ('free', 'callmebot') then
    -- CallMeBot (tiers non officiel) : CONTENU MINIMAL dès la base — ni les messages
    -- de l'enfant, ni le nombre de photos ne quittent le serveur sur cette route.
    if v_route = 'callmebot' then
      v_payload := ((p_payload::jsonb) - 'notes' - 'photos')::text;
    end if;
    -- v2 : la route et les identifiants sont SIGNÉS (jamais modifiables en chemin).
    v_sig := encode(extensions.hmac(
               concat_ws(E'\n', 'v2', v_ts::text, p_id::text, p_channel, p_to, p_kind, v_route, v_cred, v_payload),
               cfg.hmac_secret, 'sha256'), 'hex');
    return net.http_post(
      url := cfg.function_url,
      body := jsonb_build_object('v', 2, 'ts', v_ts, 'id', p_id, 'channel', p_channel, 'to', p_to,
                                 'kind', p_kind, 'route', v_route, 'cred', v_cred, 'payload', v_payload, 'sig', v_sig),
      params := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json'),
      timeout_milliseconds := 8000);
  end if;
  v_sig := encode(extensions.hmac(
             concat_ws(E'\n', 'v1', v_ts::text, p_id::text, p_channel, p_to, p_kind, p_payload),
             cfg.hmac_secret, 'sha256'), 'hex');
  return net.http_post(
    url := cfg.function_url,
    body := jsonb_build_object('v', 1, 'ts', v_ts, 'id', p_id, 'channel', p_channel, 'to', p_to,
                               'kind', p_kind, 'payload', p_payload, 'sig', v_sig),
    params := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 8000);
end;
$$;
revoke execute on function app.relay_post(uuid, text, text, text, text) from public, anon, authenticated;

create or replace function app.relay_dispatch(p_outbox uuid default null, p_sos uuid default null, p_limit integer default 50)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r       record;
  v_req   bigint;
  v_route text;
  n       integer := 0;
begin
  for r in
    select o.*, p.phone, p.verified_at, p.sms_enabled, p.whatsapp_enabled, p.user_id as phone_user,
           (select s.child_id from public.sos_events s where s.id = o.sos_id) as child_id
      from app.sos_relay_outbox o
      join public.parent_phones p on p.id = o.phone_id
     where o.status = 'pending' and o.next_attempt_at <= now()
       and (p_outbox is null or o.id = p_outbox)
       and (p_sos is null or o.sos_id = p_sos)
     order by (o.kind in ('sos', 'repress')) desc, o.created_at
     limit greatest(1, least(coalesce(p_limit, 50), 200))
     for update of o skip locked
  loop
    if r.expires_at <= now() then
      update app.sos_relay_outbox set status = 'expired', last_error = 'expired' where id = r.id;
      continue;
    end if;
    -- LOT 26 : route prête POUR CE NUMÉRO (passerelle ou prestataire par défaut).
    v_route := app.relay_phone_route(r.phone_id, r.channel, r.kind, r.child_id);
    if v_route is null then
      continue;                                   -- reste en attente (configuration)
    end if;
    -- CallMeBot limite le débit : deux envois vers un même numéro espacés de 20 s au
    -- moins (le suivant attend le tour d'après ; jamais de boucle serrée).
    if v_route = 'callmebot' and exists (
         select 1 from app.sos_relay_outbox x
          where x.phone_id = r.phone_id and x.id <> r.id and x.route = 'callmebot'
            and x.requested_at > clock_timestamp() - interval '20 seconds') then
      continue;
    end if;
    -- Destinataire revalidé à l'ENVOI : numéro toujours à lui, vérifié (sauf code, et
    -- sauf l'essai par une passerelle personnelle, qui n'atteint QUE la ligne liée à
    -- la clé), canal toujours voulu, toujours adulte de la famille.
    if r.phone_user <> r.user_id
       or not app.relay_phone_allowed(r.phone)
       or (r.kind <> 'code' and r.verified_at is null and not (r.kind = 'test' and v_route in ('free', 'callmebot')))
       or (r.kind in ('sos', 'update', 'ended', 'repress', 'test')
           and not ((r.channel = 'sms' and r.sms_enabled) or (r.channel = 'whatsapp' and r.whatsapp_enabled) or r.kind = 'test'))
       or (r.family_id is not null and not app.is_family_adult(r.family_id, r.user_id)) then
      update app.sos_relay_outbox set status = 'skipped', last_error = 'recipient_changed' where id = r.id;
      continue;
    end if;
    if r.kind in ('sos', 'update', 'ended', 'repress') and not exists (
         select 1 from public.sos_events s where s.id = r.sos_id and app.has_parental_attestation(s.child_id)) then
      update app.sos_relay_outbox set status = 'skipped', last_error = 'terms_required' where id = r.id;
      continue;
    end if;
    if r.kind = 'update' and exists (select 1 from public.sos_events s where s.id = r.sos_id
                                       and s.status::text = 'resolved' and s.ended_at < now() - interval '30 minutes') then
      update app.sos_relay_outbox set status = 'expired', last_error = 'sos_ended' where id = r.id;
      continue;
    end if;
    -- LOT 24 — une relance n'a plus d'objet une fois le SOS clos.
    if r.kind = 'repress' and exists (select 1 from public.sos_events s where s.id = r.sos_id and s.status::text = 'resolved') then
      update app.sos_relay_outbox set status = 'expired', last_error = 'sos_ended' where id = r.id;
      continue;
    end if;
    if r.kind = 'code' and (r.secret_payload is null or not exists (select 1 from app.phone_verifications v
                                         where v.phone_id = r.phone_id and v.expires_at > now())) then
      update app.sos_relay_outbox set status = 'expired', last_error = 'code_expired' where id = r.id;
      continue;
    end if;

    v_req := app.relay_post(r.id, r.channel, r.phone, r.kind, app.relay_payload(r.id)::text);
    update app.sos_relay_outbox
       set status = 'sending', attempts = attempts + 1, request_id = v_req, requested_at = clock_timestamp()
     where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function app.relay_dispatch(uuid, uuid, integer) from public, anon, authenticated;

-- Lecture des réponses (0071) + suivi des passerelles : envoi accepté → clé confirmée ;
-- clé refusée → signalée au parent, et un message de SOS repart par le prestataire
-- payant du canal s'il est configuré.
create or replace function app.relay_collect(p_outbox uuid default null, p_sos uuid default null)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r         record;
  x         record;
  v_outcome text;
  v_status  integer;
  v_ref     text;
  v_error   text;
  n         integer := 0;
begin
  for r in
    select o.* from app.sos_relay_outbox o
     where o.status = 'sending'
       and (p_outbox is null or o.id = p_outbox)
       and (p_sos is null or o.sos_id = p_sos)
     order by o.requested_at
     limit 500
     for update of o skip locked
  loop
    select * into x from app.relay_response(r.request_id, r.requested_at);
    if not found then
      if r.requested_at is null or r.requested_at < now() - interval '45 seconds' then
        perform app.relay_mark_retry(r.id, null, 'no_response');
        n := n + 1;
      end if;
      continue;
    end if;
    n := n + 1;
    v_outcome := null; v_status := null; v_ref := null; v_error := null;
    if coalesce(x.timed_out, false) or x.error_msg is not null or x.status_code is null then
      perform app.relay_mark_retry(r.id, x.status_code, coalesce(x.error_msg, 'timeout'));
      continue;
    end if;
    if x.status_code <> 200 then
      perform app.relay_mark_retry(r.id, x.status_code, 'function_http_' || x.status_code::text);
      continue;
    end if;
    begin
      v_outcome := (x.content::jsonb) ->> 'outcome';
      v_status  := nullif((x.content::jsonb) ->> 'provider_status', '')::integer;
      v_ref     := left((x.content::jsonb) ->> 'provider_ref', 64);
      v_error   := left((x.content::jsonb) ->> 'error', 200);
    exception when others then v_outcome := null;
    end;
    if v_outcome = 'sent' then
      update app.sos_relay_outbox
         set status = 'sent', sent_at = now(), provider_status = v_status, provider_ref = v_ref, last_error = null
       where id = r.id;
      if r.route in ('free', 'callmebot') then
        update app.parent_phone_credentials set last_ok_at = now(), auth_failed_at = null
         where phone_id = r.phone_id and provider = r.route;
      end if;
      if r.kind = 'sos' then
        begin
          update public.sos_events s set notified_at = now()
           where s.id = r.sos_id and s.notified_at is null and s.status::text <> 'resolved';
        exception when others then
          perform app.alert_log_error('relay_collect_notified', sqlstate, sqlerrm);
        end;
      end if;
    elsif v_outcome = 'rejected' then
      if r.route in ('free', 'callmebot') and v_error in ('free_auth', 'callmebot_auth', 'invalid_credentials') then
        update app.parent_phone_credentials set auth_failed_at = now()
         where phone_id = r.phone_id and provider = r.route;
        -- Un message de SOS ne s'arrête pas sur une clé refusée : il repart par le
        -- prestataire payant du canal s'il est configuré (route recalculée à l'envoi).
        if r.kind not in ('code', 'test') and app.relay_channel_ready(r.channel) then
          perform app.relay_mark_retry(r.id, v_status, v_error);
          continue;
        end if;
      end if;
      update app.sos_relay_outbox
         set status = 'failed', provider_status = v_status, last_error = coalesce(v_error, 'rejected')
       where id = r.id;
    elsif v_outcome = 'not_configured' then
      update app.sos_relay_outbox set status = 'failed', last_error = 'not_configured' where id = r.id;
      if r.route = 'free' then
        update app.relay_config set free_ready = false where id;
      elsif r.route = 'callmebot' then
        update app.relay_config set callmebot_ready = false where id;
      else
        update app.relay_config
           set sms_ready = case when r.channel = 'sms' then false else sms_ready end,
               whatsapp_ready = case when r.channel = 'whatsapp' then false else whatsapp_ready end
         where id;
      end if;
    else
      perform app.relay_mark_retry(r.id, v_status, coalesce(v_outcome, 'bad_response'));
    end if;
  end loop;
  return n;
end;
$$;
revoke execute on function app.relay_collect(uuid, uuid) from public, anon, authenticated;

-- Sonde (0071) : la fonction dit aussi quelles passerelles elle sait emprunter.
create or replace function app.relay_probe()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  cfg app.relay_config%rowtype;
  x   record;
  v   jsonb;
begin
  select * into cfg from app.relay_config where id for update;
  if cfg.probe_request_id is not null then
    select * into x from app.relay_response(cfg.probe_request_id, cfg.probe_requested_at);
    if found then
      begin
        v := case when x.status_code = 200 then x.content::jsonb end;
      exception when others then v := null;
      end;
      if v ->> 'outcome' = 'status' then
        update app.relay_config
           set sms_ready = coalesce((v ->> 'sms')::boolean, false),
               whatsapp_ready = coalesce((v ->> 'whatsapp')::boolean, false),
               -- Fonction antérieure au LOT 26 : champs absents → passerelles non empruntées.
               free_ready = coalesce((v ->> 'free')::boolean, false),
               callmebot_ready = coalesce((v ->> 'callmebot')::boolean, false),
               probed_at = now(), probe_request_id = null, probe_error = null
         where id;
      else
        update app.relay_config
           set probe_request_id = null, probed_at = now(),
               probe_error = left(coalesce(x.error_msg, 'http_' || coalesce(x.status_code::text, '?')), 120)
         where id;
      end if;
      select * into cfg from app.relay_config where id;
    elsif cfg.probe_requested_at > now() - interval '45 seconds' then
      return;
    end if;
  end if;
  if not cfg.enabled or cfg.function_url is null
     or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    update app.relay_config set sms_ready = false, whatsapp_ready = false, free_ready = false, callmebot_ready = false where id;
    return;
  end if;
  if cfg.probed_at is null or cfg.probed_at < now() - interval '10 minutes' or cfg.probe_error is not null then
    update app.relay_config
       set probe_request_id = app.relay_post(gen_random_uuid(), 'status', '', 'status', '{}'),
           probe_requested_at = clock_timestamp()
     where id;
  end if;
end;
$$;
revoke execute on function app.relay_probe() from public, anon, authenticated;

-- =============================================================================
-- 7) Codes de vérification : canal (et passerelle) choisis POUR CE NUMÉRO.
-- =============================================================================
create or replace function app.phone_send_code_via(p_phone uuid, p_prefer text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p        public.parent_phones%rowtype;
  cfg      app.relay_config%rowtype;
  v_ch     text := app.relay_code_channel(p_phone, p_prefer);
  v_route  text;
  v_code   text;
  v_hash   text;
  v_fams   uuid[];
begin
  select * into p from public.parent_phones where id = p_phone;
  select * into cfg from app.relay_config where id;
  if v_ch is null then return jsonb_build_object('error', 'not_configured'); end if;
  v_route := app.relay_phone_route(p_phone, v_ch, 'code');
  if not app.relay_phone_allowed(p.phone) then return jsonb_build_object('error', 'country_not_allowed'); end if;
  if not app.relay_terms_ok(p.user_id) then return jsonb_build_object('error', 'terms_required'); end if;
  v_hash := encode(extensions.digest(p.phone, 'sha256'), 'hex');
  select coalesce(array_agg(m.family_id), '{}') into v_fams
    from public.memberships m where m.user_id = p.user_id and m.role in ('owner', 'parent', 'guardian');
  perform pg_advisory_xact_lock(hashtextextended('cp.relay_attempts', 0));
  -- Plafonds INCHANGÉS, quelle que soit la route.
  if (select count(*) from app.relay_attempts a
       where a.kind = 'code' and a.user_id = p.user_id and a.attempted_at > now() - interval '24 hours') >= 5
     or (select count(*) from app.relay_attempts a
          where a.kind = 'code' and a.family_ids && v_fams and a.attempted_at > now() - interval '24 hours') >= 10
     or (select count(*) from app.relay_attempts a
          where a.kind = 'code' and a.phone_hash = v_hash and a.attempted_at > now() - interval '24 hours') >= 3
     or (select count(*) from app.relay_attempts a
          where a.kind = 'code' and a.attempted_at > now() - interval '24 hours') >= cfg.codes_daily_cap then
    return jsonb_build_object('error', 'rate_limited');
  end if;
  insert into app.relay_attempts (kind, user_id, family_ids, phone_hash) values ('code', p.user_id, v_fams, v_hash);
  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  insert into app.phone_verifications (phone_id, code_hash, expires_at, attempts, created_at)
  values (p_phone, encode(extensions.digest(p_phone::text || ':' || v_code, 'sha256'), 'hex'),
          now() + interval '10 minutes', 0, now())
  on conflict (phone_id) do update
     set code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, created_at = now();
  update app.sos_relay_outbox set status = 'expired', last_error = 'superseded'
   where phone_id = p_phone and kind = 'code' and status = 'pending';
  insert into app.sos_relay_outbox (kind, channel, user_id, phone_id, max_attempts, expires_at, secret_payload)
  values ('code', v_ch, p.user_id, p_phone, 4, now() + interval '10 minutes', jsonb_build_object('code', v_code));
  perform app.relay_dispatch(null, null, 5);
  return jsonb_build_object('code_sent', true, 'channel', v_ch, 'route', v_route);
end;
$$;
revoke execute on function app.phone_send_code_via(uuid, text) from public, anon, authenticated;

-- 0071 : même signature, canal choisi pour ce numéro (SMS d'abord).
create or replace function app.phone_send_code(p_phone uuid)
returns jsonb
language sql security definer set search_path = ''
as $$ select app.phone_send_code_via(p_phone, null); $$;
revoke execute on function app.phone_send_code(uuid) from public, anon, authenticated;

-- Code demandé sur un canal précis (WhatsApp après l'enregistrement d'une clé
-- CallMeBot : le code part par cette passerelle). Surcharge SANS valeur par défaut :
-- la version à 1 paramètre de 0071 reste, sans ambiguïté d'appel.
create or replace function public.parent_phone_send_code(p_id uuid, p_channel text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  perform app.assert_adult();
  if not app.is_adult_account()
     or not exists (select 1 from public.parent_phones p where p.id = p_id and p.user_id = (select auth.uid())) then
    return jsonb_build_object('error', 'not_found');
  end if;
  if exists (select 1 from public.parent_phones p where p.id = p_id and p.verified_at is not null) then
    return jsonb_build_object('error', 'already_verified');
  end if;
  return app.phone_send_code_via(p_id, case when p_channel in ('sms', 'whatsapp') then p_channel end);
end;
$$;
revoke execute on function public.parent_phone_send_code(uuid, text) from public, anon;
grant execute on function public.parent_phone_send_code(uuid, text) to authenticated;

-- =============================================================================
-- 8) RPC CONSOLE
-- =============================================================================
-- Ajout d'un numéro AVEC son opérateur. Un numéro Free n'envoie pas de code tout de
-- suite : la console enregistre d'abord ses identifiants, puis demande le code, qui
-- part alors gratuitement par Free (parent_phone_send_code).
-- Surcharge SANS valeur par défaut : la version à 2 paramètres de 0071 reste (opérateur
-- « autre »), sans ambiguïté d'appel, même si 0071 est rejouée après celle-ci.
create or replace function public.parent_phone_add(p_phone text, p_label text, p_carrier text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_phone   text := regexp_replace(coalesce(p_phone, ''), '[\s.()-]', '', 'g');
  v_label   text := nullif(btrim(left(regexp_replace(coalesce(p_label, ''), '[[:cntrl:]]', '', 'g'), 30)), '');
  v_carrier public.phone_carrier;
  v_id      uuid;
begin
  perform app.assert_adult();
  if not app.is_adult_account() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_carrier is not null and p_carrier not in ('free', 'orange', 'sfr', 'bouygues', 'other') then
    return jsonb_build_object('error', 'invalid_carrier');
  end if;
  v_carrier := coalesce(p_carrier, 'other')::public.phone_carrier;
  if v_phone !~ '^\+[1-9][0-9]{7,14}$' then return jsonb_build_object('error', 'invalid_phone'); end if;
  if not app.relay_phone_allowed(v_phone) then return jsonb_build_object('error', 'country_not_allowed'); end if;
  if v_label is null then return jsonb_build_object('error', 'invalid_label'); end if;
  if (select count(*) from public.parent_phones x where x.user_id = v_uid) >= 3 then
    return jsonb_build_object('error', 'too_many');
  end if;
  insert into public.parent_phones (user_id, phone, label, sms_enabled, carrier)
  values (v_uid, v_phone, v_label, app.relay_terms_ok(v_uid), v_carrier)
  on conflict (user_id, phone) do nothing
  returning id into v_id;
  if v_id is null then return jsonb_build_object('error', 'duplicate'); end if;
  if v_carrier = 'free' then
    return jsonb_build_object('id', v_id, 'code_deferred', true);
  end if;
  return jsonb_build_object('id', v_id) || app.phone_send_code(v_id);
end;
$$;
revoke execute on function public.parent_phone_add(text, text, text) from public, anon;
grant execute on function public.parent_phone_add(text, text, text) to authenticated;

-- Opérateur d'un numéro. Quitter « Free » retire ses identifiants Free (ils ne servent
-- qu'à une ligne Free). La clé CallMeBot (WhatsApp) ne dépend pas de l'opérateur.
create or replace function public.parent_phone_set_carrier(p_id uuid, p_carrier text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_had integer;
begin
  perform app.assert_adult();
  if not app.is_adult_account() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_carrier is null or p_carrier not in ('free', 'orange', 'sfr', 'bouygues', 'other') then
    return jsonb_build_object('error', 'invalid_carrier');
  end if;
  update public.parent_phones set carrier = p_carrier::public.phone_carrier
   where id = p_id and user_id = (select auth.uid());
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  if p_carrier <> 'free' then
    delete from app.parent_phone_credentials where phone_id = p_id and provider = 'free';
    get diagnostics v_had = row_count;
    if v_had > 0 then perform app.phone_credentials_audit(p_id, 'parent_phone.free_credentials_cleared', 'free'); end if;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke execute on function public.parent_phone_set_carrier(uuid, text) from public, anon;
grant execute on function public.parent_phone_set_carrier(uuid, text) to authenticated;

-- Identifiants Free d'un numéro, en ÉCRITURE SEULE : réservé au titulaire du numéro ;
-- rien n'est jamais rendu (ni la clé, ni l'identifiant). Le numéro passe en « Free ».
create or replace function public.parent_phone_set_free_credentials(p_id uuid, p_user text, p_key text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_user text := regexp_replace(coalesce(p_user, ''), '\s', '', 'g');
  v_key  text := btrim(coalesce(p_key, ''));
begin
  perform app.assert_adult();
  if not app.is_adult_account() then return jsonb_build_object('error', 'forbidden'); end if;
  if not exists (select 1 from public.parent_phones p where p.id = p_id and p.user_id = v_uid) then
    return jsonb_build_object('error', 'not_found');
  end if;
  if v_user !~ '^[0-9]{6,12}$' then return jsonb_build_object('error', 'invalid_free_user'); end if;
  if v_key !~ '^[!-~]{6,128}$' then return jsonb_build_object('error', 'invalid_free_key'); end if;
  perform app.phone_credentials_put(p_id, v_uid, 'free', jsonb_build_object('user', v_user, 'pass', v_key)::text);
  update public.parent_phones set carrier = 'free' where id = p_id and carrier <> 'free';
  perform app.phone_credentials_audit(p_id, 'parent_phone.free_credentials_set', 'free');
  return jsonb_build_object('ok', true,
    'stored_at', (select c.stored_at from app.parent_phone_credentials c where c.phone_id = p_id and c.provider = 'free'));
end;
$$;
revoke execute on function public.parent_phone_set_free_credentials(uuid, text, text) from public, anon;
grant execute on function public.parent_phone_set_free_credentials(uuid, text, text) to authenticated;

create or replace function public.parent_phone_clear_free_credentials(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  perform app.assert_adult();
  if not app.is_adult_account()
     or not exists (select 1 from public.parent_phones p where p.id = p_id and p.user_id = (select auth.uid())) then
    return jsonb_build_object('error', 'not_found');
  end if;
  delete from app.parent_phone_credentials where phone_id = p_id and provider = 'free';
  get diagnostics v_n = row_count;
  if v_n > 0 then perform app.phone_credentials_audit(p_id, 'parent_phone.free_credentials_cleared', 'free'); end if;
  return jsonb_build_object('ok', true, 'removed', v_n > 0);
end;
$$;
revoke execute on function public.parent_phone_clear_free_credentials(uuid) from public, anon;
grant execute on function public.parent_phone_clear_free_credentials(uuid) to authenticated;

-- Clé CallMeBot (WhatsApp gratuit, service NON officiel) d'un numéro, en ÉCRITURE
-- SEULE, sur choix explicite du titulaire. Exige les textes EN VIGUEUR attestés pour
-- tous ses enfants (ils nomment ce tiers) ; active WhatsApp pour ce numéro.
create or replace function public.parent_phone_set_callmebot_key(p_id uuid, p_key text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_key text := btrim(coalesce(p_key, ''));
begin
  perform app.assert_adult();
  if not app.is_adult_account() then return jsonb_build_object('error', 'forbidden'); end if;
  if not exists (select 1 from public.parent_phones p where p.id = p_id and p.user_id = v_uid) then
    return jsonb_build_object('error', 'not_found');
  end if;
  if v_key !~ '^[!-~]{4,64}$' then return jsonb_build_object('error', 'invalid_callmebot_key'); end if;
  if not app.relay_terms_ok(v_uid) or not app.relay_callmebot_terms_ok(v_uid) then
    return jsonb_build_object('error', 'terms_required');
  end if;
  perform app.phone_credentials_put(p_id, v_uid, 'callmebot', jsonb_build_object('apikey', v_key)::text);
  update public.parent_phones set whatsapp_enabled = true where id = p_id and not whatsapp_enabled;
  perform app.phone_credentials_audit(p_id, 'parent_phone.callmebot_key_set', 'callmebot');
  return jsonb_build_object('ok', true,
    'stored_at', (select c.stored_at from app.parent_phone_credentials c where c.phone_id = p_id and c.provider = 'callmebot'));
end;
$$;
revoke execute on function public.parent_phone_set_callmebot_key(uuid, text) from public, anon;
grant execute on function public.parent_phone_set_callmebot_key(uuid, text) to authenticated;

create or replace function public.parent_phone_clear_callmebot_key(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  perform app.assert_adult();
  if not app.is_adult_account()
     or not exists (select 1 from public.parent_phones p where p.id = p_id and p.user_id = (select auth.uid())) then
    return jsonb_build_object('error', 'not_found');
  end if;
  delete from app.parent_phone_credentials where phone_id = p_id and provider = 'callmebot';
  get diagnostics v_n = row_count;
  if v_n > 0 then perform app.phone_credentials_audit(p_id, 'parent_phone.callmebot_key_cleared', 'callmebot'); end if;
  return jsonb_build_object('ok', true, 'removed', v_n > 0);
end;
$$;
revoke execute on function public.parent_phone_clear_callmebot_key(uuid) from public, anon;
grant execute on function public.parent_phone_clear_callmebot_key(uuid) to authenticated;

-- « Envoyer un test » (0071) : route POUR CE NUMÉRO. Par une passerelle personnelle
-- (Free, CallMeBot), l'essai est possible avant la vérification : il n'atteint QUE la
-- ligne liée à la clé, aucun inconnu ne peut le recevoir.
create or replace function public.sos_relay_test(p_phone uuid, p_channel text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_route text;
  v_id    uuid;
begin
  perform app.assert_adult();
  if not app.is_adult_account() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_channel not in ('sms', 'whatsapp') then return jsonb_build_object('error', 'invalid'); end if;
  if not exists (select 1 from public.parent_phones p where p.id = p_phone and p.user_id = v_uid) then
    return jsonb_build_object('error', 'not_verified');
  end if;
  v_route := app.relay_phone_route(p_phone, p_channel, 'test');
  if not exists (select 1 from public.parent_phones p where p.id = p_phone and p.verified_at is not null)
     and v_route is distinct from 'free' and v_route is distinct from 'callmebot' then
    return jsonb_build_object('error', 'not_verified');
  end if;
  if v_route is null then return jsonb_build_object('error', 'not_configured'); end if;
  if not app.relay_terms_ok(v_uid) then return jsonb_build_object('error', 'terms_required'); end if;
  perform pg_advisory_xact_lock(hashtextextended('cp.relay_attempts', 0));
  if (select count(*) from app.relay_attempts a
       where a.kind = 'test' and a.user_id = v_uid and a.attempted_at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('error', 'rate_limited');
  end if;
  insert into app.relay_attempts (kind, user_id, phone_hash)
  select 'test', v_uid, encode(extensions.digest(p.phone, 'sha256'), 'hex') from public.parent_phones p where p.id = p_phone;
  insert into app.sos_relay_outbox (kind, channel, user_id, phone_id, max_attempts, expires_at)
  values ('test', p_channel, v_uid, p_phone, 3, now() + interval '10 minutes')
  returning id into v_id;
  perform app.relay_dispatch(v_id, null, 1);
  return jsonb_build_object('id', v_id, 'route', v_route);
end;
$$;
revoke execute on function public.sos_relay_test(uuid, text) from public, anon;
grant execute on function public.sos_relay_test(uuid, text) to authenticated;

-- Tout ce que la page « Être prévenu d'un SOS » affiche (0071), plus, par numéro :
-- opérateur, état des clés des passerelles (JAMAIS leur contenu), route et état de
-- chaque canal.
create or replace function public.sos_relay_overview()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  cfg   app.relay_config%rowtype;
begin
  perform app.assert_adult();
  if not app.is_adult_account() then return jsonb_build_object('error', 'forbidden'); end if;
  select * into cfg from app.relay_config where id;
  return jsonb_build_object(
    -- Prestataire payant (route par défaut).
    'sms_ready', app.relay_channel_ready('sms'),
    'whatsapp_ready', app.relay_channel_ready('whatsapp'),
    -- Passerelles personnelles empruntables (fonction à jour) : aucun secret serveur.
    'free_available', app.relay_free_available(),
    'callmebot_available', app.relay_callmebot_available(),
    -- Textes EN VIGUEUR attestés pour tous ses enfants (CallMeBot seulement).
    'callmebot_terms_ok', app.relay_callmebot_terms_ok(v_uid),
    'function_configured', cfg.function_url is not null and cfg.enabled,
    'terms_ok', app.relay_terms_ok(v_uid),
    'probed_at', cfg.probed_at,
    'episode_cap', cfg.episode_cap, 'daily_cap', cfg.daily_cap,
    'sms_cost_cents', cfg.sms_cost_cents, 'whatsapp_cost_cents', cfg.whatsapp_cost_cents,
    -- Coût indicatif : messages PAYANTS seulement (les passerelles personnelles sont gratuites).
    'month_sms', (select count(*) from app.sos_relay_outbox o
                   where o.user_id = v_uid and o.channel = 'sms' and o.status = 'sent'
                     and o.route is distinct from 'free' and o.sent_at >= date_trunc('month', now())),
    'month_sms_free', (select count(*) from app.sos_relay_outbox o
                        where o.user_id = v_uid and o.channel = 'sms' and o.status = 'sent'
                          and o.route = 'free' and o.sent_at >= date_trunc('month', now())),
    'month_whatsapp', (select count(*) from app.sos_relay_outbox o
                        where o.user_id = v_uid and o.channel = 'whatsapp' and o.status = 'sent'
                          and o.route is distinct from 'callmebot' and o.sent_at >= date_trunc('month', now())),
    'month_whatsapp_free', (select count(*) from app.sos_relay_outbox o
                             where o.user_id = v_uid and o.channel = 'whatsapp' and o.status = 'sent'
                               and o.route = 'callmebot' and o.sent_at >= date_trunc('month', now())),
    'phones', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'phone', p.phone, 'label', p.label, 'verified', p.verified_at is not null,
        'carrier', p.carrier::text,
        'sms_enabled', p.sms_enabled, 'whatsapp_enabled', p.whatsapp_enabled, 'show_to_child', p.show_to_child,
        'code_pending', exists (select 1 from app.phone_verifications v where v.phone_id = p.id and v.expires_at > now()),
        -- Clés des passerelles : seulement QUAND elles ont été enregistrées et leur état.
        'free', (select jsonb_build_object('stored_at', c.stored_at, 'last_ok_at', c.last_ok_at,
                                           'auth_failed_at', c.auth_failed_at)
                   from app.parent_phone_credentials c where c.phone_id = p.id and c.provider = 'free'),
        'callmebot', (select jsonb_build_object('stored_at', c.stored_at, 'last_ok_at', c.last_ok_at,
                                                'auth_failed_at', c.auth_failed_at)
                        from app.parent_phone_credentials c where c.phone_id = p.id and c.provider = 'callmebot'),
        'free_ready', app.relay_phone_route(p.id, 'sms', 'sos') = 'free',
        'sms_route', app.relay_phone_route(p.id, 'sms', 'sos'),
        'sms_ready', app.relay_phone_route(p.id, 'sms', 'sos') is not null,
        'whatsapp_route', app.relay_phone_route(p.id, 'whatsapp', 'sos'),
        'whatsapp_ready', app.relay_phone_route(p.id, 'whatsapp', 'sos') is not null,
        'channels', (select jsonb_object_agg(ch.c, jsonb_build_object(
              'last_sent_at', (select max(o.sent_at) from app.sos_relay_outbox o
                                where o.phone_id = p.id and o.channel = ch.c and o.status = 'sent'),
              'last_failed_at', (select max(o.created_at) from app.sos_relay_outbox o
                                  where o.phone_id = p.id and o.channel = ch.c and o.status = 'failed'),
              'last_error', (select o.last_error from app.sos_relay_outbox o
                              where o.phone_id = p.id and o.channel = ch.c and o.status = 'failed'
                              order by o.created_at desc limit 1)))
            from (values ('sms'), ('whatsapp')) ch(c)))
        order by p.created_at)
      from public.parent_phones p where p.user_id = v_uid), '[]'::jsonb));
end;
$$;
revoke execute on function public.sos_relay_overview() from public, anon;
grant execute on function public.sos_relay_overview() to authenticated;

-- =============================================================================
-- 9) Ce que lit l'enfant : même prédicat que l'envoi, numéro par numéro.
-- =============================================================================
create or replace function public.sos_call_contacts()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_child  uuid := app.current_child_id();
  v_family uuid;
begin
  if v_child is null then return jsonb_build_object('error', 'forbidden'); end if;
  select c.family_id into v_family from public.children c where c.id = v_child;
  return jsonb_build_object(
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object('label', p.label, 'phone', p.phone) order by p.created_at)
        from public.memberships m
        join public.parent_phones p on p.user_id = m.user_id and p.show_to_child and p.verified_at is not null
       where m.family_id = v_family and m.role in ('owner', 'parent', 'guardian')), '[]'::jsonb),
    'channels', jsonb_build_object(
      'push', exists (select 1 from public.memberships m join app.push_subscriptions s on s.user_id = m.user_id
                       where m.family_id = v_family and m.role in ('owner', 'parent', 'guardian') and s.disabled_at is null),
      -- Jamais un canal annoncé qui ne servira pas : une route doit exister pour un numéro coché.
      'sms', exists (
               select 1 from public.memberships m join public.parent_phones p on p.user_id = m.user_id
                where m.family_id = v_family and m.role in ('owner', 'parent', 'guardian')
                  and p.verified_at is not null and p.sms_enabled
                  and app.relay_child_phone_ok(v_child, p.id, 'sms')),
      'whatsapp', exists (
               select 1 from public.memberships m join public.parent_phones p on p.user_id = m.user_id
                where m.family_id = v_family and m.role in ('owner', 'parent', 'guardian')
                  and p.verified_at is not null and p.whatsapp_enabled
                  and app.relay_child_phone_ok(v_child, p.id, 'whatsapp'))));
end;
$$;
revoke execute on function public.sos_call_contacts() from public, anon;
grant execute on function public.sos_call_contacts() to authenticated;

-- État de prise en charge d'un SOS (0072), relais compris — prédicat par numéro.
create or replace function public.sos_delivery_state(p_sos uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s        public.sos_events%rowtype;
  v_alert  uuid;
  v_targets integer;
  v_reason text;
  v_subs   boolean;
  v_can    boolean;
  v_relay  boolean;
begin
  if (select auth.uid()) is null then return jsonb_build_object('error', 'forbidden'); end if;
  select * into s from public.sos_events where id = p_sos;
  if not found
     or not (coalesce(s.child_id = app.current_child_id(), false) or coalesce(app.is_parent_of(s.family_id), false)) then
    return jsonb_build_object('error', 'not_found');
  end if;

  select a.id, a.push_targets into v_alert, v_targets
    from public.parent_alerts a
   where a.source_table = 'sos_events' and a.source_id = p_sos and a.type = 'sos'
   order by a.created_at limit 1;
  if v_alert is not null and s.notified_at is null and s.status::text <> 'resolved' then
    begin
      perform app.sos_release_deferred(v_alert);
      perform app.push_collect(v_alert, null);
      perform app.push_dispatch(v_alert, null, 20);
    exception when others then
      perform app.alert_log_error('sos_delivery_state', sqlstate, sqlerrm);
    end;
  end if;
  if s.notified_at is null and s.status::text <> 'resolved' then
    begin
      perform app.relay_collect(null, p_sos);
      perform app.relay_dispatch(null, p_sos, 20);
    exception when others then
      perform app.alert_log_error('sos_delivery_state_relay', sqlstate, sqlerrm);
    end;
  end if;
  select * into s from public.sos_events where id = p_sos;

  v_targets := (select count(*) from app.push_outbox o
                 where o.alert_id = v_alert and o.channel = 'push'
                   and o.status in ('pending', 'sending', 'sent'));
  v_can := coalesce(v_targets, 0) > 0;
  select a.push_skip_reason into v_reason from public.parent_alerts a where a.id = v_alert;
  if not v_can and v_reason in ('deferred', 'throttled') then
    v_subs := exists (select 1 from app.push_subscriptions ps
                        join public.memberships m on m.user_id = ps.user_id
                       where m.family_id = s.family_id and m.role in ('owner', 'parent', 'guardian')
                         and ps.disabled_at is null);
    v_can := case when not v_subs then false when v_reason = 'deferred' then true else null end;
  end if;
  -- SMS / WhatsApp du SOS accepté, ou en cours vers un numéro qui a ENCORE une route
  -- (même prédicat que l'envoi : app.relay_child_phone_ok, LOT 26).
  v_relay := exists (select 1 from app.sos_relay_outbox r
                      where r.sos_id = p_sos and r.kind = 'sos'
                        and (r.status = 'sent'
                             or (r.status in ('pending', 'sending')
                                 and app.relay_child_phone_ok(s.child_id, r.phone_id, r.channel))));
  if v_relay then v_can := true; end if;

  return jsonb_build_object(
    'id', s.id, 'status', s.status::text,
    'started_at', s.started_at, 'notified_at', s.notified_at, 'seen_at', s.seen_at,
    'acked_at', s.acked_at, 'ack_shown_at', s.ack_shown_at, 'ended_at', s.ended_at,
    'can_notify', v_can,
    'server_time', now());
end;
$$;
revoke execute on function public.sos_delivery_state(uuid) from public, anon;
grant execute on function public.sos_delivery_state(uuid) to authenticated;

-- --- Compatibilité LOT 15 : règle de double authentification et gardes famille.
do $$
begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
