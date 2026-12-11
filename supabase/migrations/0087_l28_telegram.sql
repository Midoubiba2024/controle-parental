-- =============================================================================
-- LOT 28 — Alertes SOS au parent par TELEGRAM (Bot API officielle, gratuite).
--
-- POURQUOI : un 2ᵉ canal gratuit, en plus des SMS Free (LOT 26). Telegram est
-- officiel, gratuit, sans risque de blocage. Le parent crée LUI-MÊME un bot avec
-- @BotFather : un bot PAR FAMILLE, dont le jeton est gardé chiffré, en écriture
-- seule, dans le MÊME coffre que les clés Free / CallMeBot (Supabase Vault, sinon
-- pgcrypto avec app.secret_keyring).
--
-- CE QUI CHANGE
--   1) app.telegram_bots (jeton chiffré, nom du bot lu par getMe, curseur getUpdates),
--      app.telegram_links (compte Telegram d'un adulte de la famille : chat_id
--      CHIFFRÉ, jamais rendu à un client), app.telegram_link_codes (code de liaison à
--      usage unique, 10 min, seule son EMPREINTE est gardée), app.telegram_jobs
--      (getMe, liaison) — aucune table lisible par un client.
--   2) LIAISON SANS WEBHOOK PUBLIC : la console affiche https://t.me/<bot>?start=<code> ;
--      le parent appuie sur « Démarrer », puis sur « Vérifier » ; la base met en file
--      un job « link » ; sos-relay appelle getUpdates, retrouve « /start <code> » par
--      l'EMPREINTE du code (le code en clair ne quitte jamais la console), renvoie le
--      chat_id et envoie un message de confirmation. Aucun nouvel Edge Function, aucun
--      verify_jwt=false supplémentaire : tout passe par sos-relay (requête signée v2).
--   3) Canal « telegram » dans la file commune app.sos_relay_outbox (même mise en file,
--      mêmes reprises, mêmes plafonds — comptés sur le canal « telegram »), route
--      « telegram ». CONTENU MINIMAL retiré dès la base (prénom, heure, lien) : jamais
--      le texte de l'enfant, sa position, ses photos ni leur nombre.
--   4) TEXTES LÉGAUX 2026-12-12 (Telegram, tiers hors UE). Trois niveaux :
--        base 2026-12-09  : tout l'existant (SOS, push, SMS Free / payant, WhatsApp officiel) ;
--        2026-12-11       : CallMeBot (LOT 26, INCHANGÉ : une attestation 2026-12-11 suffit) ;
--        2026-12-12       : Telegram seulement (activation et envois).
--      La nouvelle attestation ne bloque QUE Telegram — jamais le SOS, le push, Free,
--      CallMeBot ni le 112.
--
-- REDÉFINITIONS (copie fidèle de 0071 / 0084 / 0085 — relance « repress » du LOT 24 comprise —,
-- seule la cible « numéro » devient
-- « numéro OU compte Telegram ») : legal_version, has_current_attestation, relay_post,
-- relay_enqueue, relay_dispatch, relay_collect, relay_probe, relay_tick,
-- sos_relay_status, sos_call_contacts, sos_delivery_state.
--
-- ADDITIF, IDEMPOTENT. Dépend de 0071–0074, 0084, 0085.
-- =============================================================================

-- =============================================================================
-- 1) Tables
-- =============================================================================
alter table app.relay_config add column if not exists telegram_ready boolean not null default false;

-- Bot Telegram de la famille (un par famille). Jeton chiffré (même coffre que 0085).
create table if not exists app.telegram_bots (
  family_id      uuid primary key references public.families (id) on delete cascade,
  -- Identifiant public du bot (partie avant « : » du jeton) : sert à savoir si un
  -- nouveau jeton est celui du MÊME bot (liaisons gardées) ou d'un autre (retirées).
  bot_id         bigint not null check (bot_id > 0),
  bot_username   text check (bot_username ~ '^[A-Za-z0-9_]{5,32}$'),
  backend        text not null check (backend in ('vault', 'pgcrypto')),
  vault_id       uuid,
  ciphertext     bytea,
  stored_by      uuid references auth.users (id) on delete set null,
  stored_at      timestamptz not null default now(),
  checked_at     timestamptz,           -- getMe a répondu (nom du bot connu)
  last_ok_at     timestamptz,           -- dernier appel accepté par Telegram
  auth_failed_at timestamptz,           -- jeton refusé par Telegram (401 / 404)
  updates_offset bigint not null default 0 check (updates_offset >= 0),
  constraint telegram_bots_secret check (
    (backend = 'vault' and vault_id is not null and ciphertext is null)
    or (backend = 'pgcrypto' and ciphertext is not null and vault_id is null))
);
alter table app.telegram_bots enable row level security;
revoke all on table app.telegram_bots from public, anon, authenticated;

-- Compte Telegram d'un adulte de la famille. chat_id CHIFFRÉ ; jamais rendu.
create table if not exists app.telegram_links (
  id          uuid primary key default gen_random_uuid(),
  family_id   uuid not null references public.families (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  bot_id      bigint not null check (bot_id > 0),
  backend     text not null check (backend in ('vault', 'pgcrypto')),
  vault_id    uuid,
  ciphertext  bytea,
  linked_at   timestamptz not null default now(),
  last_ok_at  timestamptz,
  blocked_at  timestamptz,               -- bot bloqué par le parent, ou conversation introuvable
  unique (family_id, user_id),
  constraint telegram_links_secret check (
    (backend = 'vault' and vault_id is not null and ciphertext is null)
    or (backend = 'pgcrypto' and ciphertext is not null and vault_id is null))
);
create index if not exists idx_telegram_links_user on app.telegram_links (user_id);
alter table app.telegram_links enable row level security;
revoke all on table app.telegram_links from public, anon, authenticated;

-- Code de liaison : UN par adulte et par famille, 10 minutes, usage unique. Seule
-- l'empreinte SHA-256 est gardée : le code en clair n'existe que dans la console.
create table if not exists app.telegram_link_codes (
  family_id   uuid not null references public.families (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  bot_id      bigint not null,
  code_hash   text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  primary key (family_id, user_id)
);
alter table app.telegram_link_codes enable row level security;
revoke all on table app.telegram_link_codes from public, anon, authenticated;

-- Appels ponctuels à Telegram par sos-relay : getMe (nom du bot), liaison (getUpdates).
create table if not exists app.telegram_jobs (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('getme', 'link')),
  family_id     uuid not null references public.families (id) on delete cascade,
  user_id       uuid references auth.users (id) on delete cascade,
  bot_id        bigint not null,
  status        text not null default 'pending' check (status in ('pending', 'sending', 'done', 'failed', 'expired')),
  result        text,
  request_id    bigint,
  requested_at  timestamptz,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '2 minutes',
  constraint telegram_jobs_link_user check (kind <> 'link' or user_id is not null)
);
create index if not exists idx_telegram_jobs_family on app.telegram_jobs (family_id, created_at desc);
create index if not exists idx_telegram_jobs_sending on app.telegram_jobs (requested_at) where status = 'sending';
alter table app.telegram_jobs enable row level security;
revoke all on table app.telegram_jobs from public, anon, authenticated;

-- Secret Vault effacé avec la ligne (suppression, remplacement) : même déclencheur que 0085.
create or replace trigger trg_telegram_bots_forget
  after delete on app.telegram_bots
  for each row execute function app.phone_credentials_forget();
create or replace trigger trg_telegram_bots_forget_replace
  after update of vault_id on app.telegram_bots
  for each row when (old.vault_id is distinct from new.vault_id)
  execute function app.phone_credentials_forget();
create or replace trigger trg_telegram_links_forget
  after delete on app.telegram_links
  for each row execute function app.phone_credentials_forget();
create or replace trigger trg_telegram_links_forget_replace
  after update of vault_id on app.telegram_links
  for each row when (old.vault_id is distinct from new.vault_id)
  execute function app.phone_credentials_forget();

-- File commune : canal « telegram », cible = compte lié (pas de numéro). Une liaison
-- retirée garde la trace de l'envoi (cible effacée) ; un envoi en attente vers elle est
-- écarté (« recipient_changed »).
alter table app.sos_relay_outbox alter column phone_id drop not null;
alter table app.sos_relay_outbox add column if not exists telegram_link_id uuid
  references app.telegram_links (id) on delete set null;
create index if not exists idx_relay_outbox_telegram on app.sos_relay_outbox (telegram_link_id);
alter table app.sos_relay_outbox drop constraint if exists sos_relay_outbox_channel_check;
alter table app.sos_relay_outbox add constraint sos_relay_outbox_channel_check
  check (channel in ('sms', 'whatsapp', 'telegram'));
alter table app.sos_relay_outbox drop constraint if exists sos_relay_outbox_route_check;
alter table app.sos_relay_outbox add constraint sos_relay_outbox_route_check
  check (route in ('twilio', 'free', 'callmebot', 'telegram'));
alter table app.sos_relay_outbox drop constraint if exists sos_relay_outbox_target;
alter table app.sos_relay_outbox add constraint sos_relay_outbox_target check (
  (channel = 'telegram' and phone_id is null and family_id is not null and kind in ('sos', 'update', 'ended', 'repress', 'test'))
  or (channel <> 'telegram' and phone_id is not null and telegram_link_id is null));

-- =============================================================================
-- 2) Coffre : sceller / ouvrir un secret (Vault sinon pgcrypto), comme 0085.
-- =============================================================================
create or replace function app.secret_seal(p_plain text, p_name text, p_desc text,
                                           out backend text, out vault_id uuid, out ciphertext bytea)
language plpgsql security definer set search_path = ''
as $$
declare v_key bytea;
begin
  vault_id := null; ciphertext := null;
  if app.secret_vault_available() then
    begin
      execute 'select vault.create_secret($1, $2, $3)'
         into vault_id
        using p_plain, p_name || '_' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint::text
                       || '_' || encode(extensions.gen_random_bytes(4), 'hex'), p_desc;
    exception when others then
      perform app.alert_log_error('secret_seal_vault', sqlstate, sqlerrm);
      vault_id := null;
    end;
  end if;
  if vault_id is null then
    select k.key into v_key from app.secret_keyring k where k.id;
    ciphertext := extensions.pgp_sym_encrypt(p_plain, encode(v_key, 'hex'), 'cipher-algo=aes256, compress-algo=0');
    backend := 'pgcrypto';
  else
    backend := 'vault';
  end if;
end;
$$;
revoke execute on function app.secret_seal(text, text, text) from public, anon, authenticated;

-- Secret EN CLAIR — UNIQUEMENT pour les requêtes signées vers sos-relay.
create or replace function app.secret_open(p_backend text, p_vault uuid, p_ciphertext bytea)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v     text;
  v_key bytea;
begin
  if p_backend = 'vault' then
    if not app.secret_vault_available() or p_vault is null then return null; end if;
    execute 'select decrypted_secret from vault.decrypted_secrets where id = $1' into v using p_vault;
  elsif p_backend = 'pgcrypto' and p_ciphertext is not null then
    select k.key into v_key from app.secret_keyring k where k.id;
    v := extensions.pgp_sym_decrypt(p_ciphertext, encode(v_key, 'hex'));
  end if;
  return v;
exception when others then
  perform app.alert_log_error('secret_open', sqlstate, sqlerrm);
  return null;
end;
$$;
revoke execute on function app.secret_open(text, uuid, bytea) from public, anon, authenticated;

-- Réponse pg_net effacée dès qu'elle est lue (une réponse de liaison contient le
-- chat_id en clair).
create or replace function app.relay_forget_response(p_request bigint)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_request is not null and to_regclass('net._http_response') is not null then
    execute 'delete from net._http_response where id = $1' using p_request;
  end if;
exception when others then
  perform app.alert_log_error('relay_forget_response', sqlstate, sqlerrm);
end;
$$;
revoke execute on function app.relay_forget_response(bigint) from public, anon, authenticated;

-- Journal (LOT 15) au nom d'un adulte précis (la liaison aboutit parfois pendant le
-- tour planifié, sans session) ; jamais le jeton, jamais le chat_id.
create or replace function app.telegram_audit(p_family uuid, p_user uuid, p_action text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.audit_log (family_id, actor_id, actor_role, action, subject_child_id, target_table, target_id, detail)
  select p_family, p_user, (select m.role::text from public.memberships m
                             where m.family_id = p_family and m.user_id = p_user limit 1),
         p_action, null, 'telegram', null, '{}'::jsonb;
exception when others then
  perform app.alert_log_error('telegram_audit', sqlstate, sqlerrm);
end;
$$;
revoke execute on function app.telegram_audit(uuid, uuid, text) from public, anon, authenticated;

-- =============================================================================
-- 3) Textes légaux : version 2026-12-12, trois niveaux (voir l'en-tête).
-- =============================================================================
create or replace function app.legal_version()
returns text
language sql immutable set search_path = ''
as $$ select '2026-12-12'::text; $$;
revoke execute on function app.legal_version() from public, anon;
grant  execute on function app.legal_version() to authenticated;

-- Version minimale pour CallMeBot (LOT 26) : celle qui l'a introduit.
create or replace function app.legal_callmebot_version()
returns text
language sql immutable set search_path = ''
as $$ select '2026-12-11'::text; $$;
revoke execute on function app.legal_callmebot_version() from public, anon;
grant  execute on function app.legal_callmebot_version() to authenticated;

-- Version minimale pour Telegram (LOT 28).
create or replace function app.legal_telegram_version()
returns text
language sql immutable set search_path = ''
as $$ select '2026-12-12'::text; $$;
revoke execute on function app.legal_telegram_version() from public, anon;
grant  execute on function app.legal_telegram_version() to authenticated;

-- Attestation (les deux accords) sur une version valable AU MOINS égale à p_min.
create or replace function app.has_attestation_since(p_child uuid, p_min text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.consents c
                 where c.child_id = p_child and c.purpose = 'parental_authority'
                   and c.basis = 'parental_authority' and c.granted
                   and app.legal_version_ok(c.version) and c.version >= p_min)
     and exists (select 1 from public.consents c
                 where c.child_id = p_child and c.purpose = 'child_informed'
                   and c.basis = 'parental_authority' and c.granted
                   and app.legal_version_ok(c.version) and c.version >= p_min);
$$;
revoke execute on function app.has_attestation_since(uuid, text) from public, anon;
grant  execute on function app.has_attestation_since(uuid, text) to authenticated;

-- 0085 : « attestation en vigueur » pour CallMeBot. La version en vigueur monte (Telegram) :
-- CallMeBot garde SA version minimale (2026-12-11) — la monter le couperait sans raison.
create or replace function app.has_current_attestation(p_child uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$ select app.has_attestation_since(p_child, app.legal_callmebot_version()); $$;
revoke execute on function app.has_current_attestation(uuid) from public, anon;
grant  execute on function app.has_current_attestation(uuid) to authenticated;

-- Telegram : textes 2026-12-12 attestés pour cet enfant.
create or replace function app.has_telegram_attestation(p_child uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$ select app.has_attestation_since(p_child, app.legal_telegram_version()); $$;
revoke execute on function app.has_telegram_attestation(uuid) from public, anon;
grant  execute on function app.has_telegram_attestation(uuid) to authenticated;

-- Tous les enfants encore supervisés de LA famille sont-ils attestés pour Telegram ?
create or replace function app.relay_telegram_terms_ok(p_family uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not exists (select 1 from public.children c
                      where c.family_id = p_family and c.supervision_ended_at is null
                        and not app.has_telegram_attestation(c.id));
$$;
revoke execute on function app.relay_telegram_terms_ok(uuid) from public, anon, authenticated;

-- =============================================================================
-- 4) Routage Telegram
-- =============================================================================
create or replace function app.relay_telegram_available()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select c.enabled and c.function_url is not null and c.telegram_ready
                     from app.relay_config c where c.id), false)
     and to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null;
$$;
revoke execute on function app.relay_telegram_available() from public, anon, authenticated;

-- Adulte qui peut régler le bot de la famille (propriétaire, parent).
create or replace function app.telegram_can_manage(p_family uuid, p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.memberships m
                   join auth.users u on u.id = m.user_id and u.is_anonymous is not true
                  where m.family_id = p_family and m.user_id = p_user and m.role in ('owner', 'parent'));
$$;
revoke execute on function app.telegram_can_manage(uuid, uuid) from public, anon, authenticated;

-- Un message partirait-il vers CE compte Telegram ? (même bot que la liaison, jeton non
-- refusé, bot non bloqué — sauf l'essai, qui prouve un déblocage —, toujours adulte de la
-- famille, textes 2026-12-12 attestés pour l'enfant du SOS ; sans enfant : pour tous
-- les enfants de la famille, route déclarée par la fonction).
create or replace function app.relay_telegram_ok(p_link uuid, p_kind text default 'sos', p_child uuid default null)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
           select 1 from app.telegram_links l
             join app.telegram_bots b on b.family_id = l.family_id and b.bot_id = l.bot_id
            where l.id = p_link and b.auth_failed_at is null
              and (l.blocked_at is null or p_kind = 'test')
              and app.is_family_adult(l.family_id, l.user_id)
              and case when p_child is not null then app.has_telegram_attestation(p_child)
                       else app.relay_telegram_terms_ok(l.family_id) end)
     and app.relay_telegram_available();
$$;
revoke execute on function app.relay_telegram_ok(uuid, text, uuid) from public, anon, authenticated;

-- UNE vérité par cible (numéro ou compte Telegram) : un message de SOS de cet enfant
-- partirait-il ? (envoi, ce que lit l'enfant, « prévenus »).
create or replace function app.relay_child_target_ok(p_child uuid, p_phone uuid, p_link uuid, p_channel text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select case when p_channel = 'telegram'
              then p_link is not null and app.relay_telegram_ok(p_link, 'sos', p_child) and app.has_parental_attestation(p_child)
              else p_phone is not null and app.relay_child_phone_ok(p_child, p_phone, p_channel) end;
$$;
revoke execute on function app.relay_child_target_ok(uuid, uuid, uuid, text) from public, anon, authenticated;

-- =============================================================================
-- 5) Requête signée v2 (commune aux passerelles) et envoi (0085 + Telegram).
-- =============================================================================
create or replace function app.relay_post_v2(p_id uuid, p_channel text, p_to text, p_kind text,
                                             p_route text, p_cred text, p_payload text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  cfg   app.relay_config%rowtype;
  v_ts  bigint := floor(extract(epoch from clock_timestamp()))::bigint;
  v_sig text;
begin
  select * into cfg from app.relay_config where id;
  -- La route et les identifiants sont SIGNÉS (jamais modifiables en chemin).
  v_sig := encode(extensions.hmac(
             concat_ws(E'\n', 'v2', v_ts::text, p_id::text, p_channel, p_to, p_kind, p_route, p_cred, p_payload),
             cfg.hmac_secret, 'sha256'), 'hex');
  return net.http_post(
    url := cfg.function_url,
    body := jsonb_build_object('v', 2, 'ts', v_ts, 'id', p_id, 'channel', p_channel, 'to', p_to,
                               'kind', p_kind, 'route', p_route, 'cred', p_cred, 'payload', p_payload, 'sig', v_sig),
    params := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 8000);
end;
$$;
revoke execute on function app.relay_post_v2(uuid, text, text, text, text, text, text) from public, anon, authenticated;

create or replace function app.relay_post(p_id uuid, p_channel text, p_to text, p_kind text, p_payload text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  cfg       app.relay_config%rowtype;
  o         app.sos_relay_outbox%rowtype;
  l         app.telegram_links%rowtype;
  b         app.telegram_bots%rowtype;
  v_ts      bigint := floor(extract(epoch from clock_timestamp()))::bigint;
  v_child   uuid;
  v_route   text;
  v_cred    text;
  v_token   text;
  v_chat    text;
  v_payload text := p_payload;
  v_sig     text;
begin
  select * into cfg from app.relay_config where id;
  -- LOT 28 — Telegram : jeton du bot de la famille + chat_id du parent (déchiffrés ici
  -- seulement), CONTENU MINIMAL dès la base.
  if p_channel = 'telegram' then
    select * into o from app.sos_relay_outbox where id = p_id;
    select * into l from app.telegram_links where id = o.telegram_link_id;
    select * into b from app.telegram_bots where family_id = l.family_id and bot_id = l.bot_id;
    v_token := app.secret_open(b.backend, b.vault_id, b.ciphertext);
    v_chat := app.secret_open(l.backend, l.vault_id, l.ciphertext);
    update app.sos_relay_outbox set route = 'telegram' where id = p_id;
    if v_token is null or v_chat is null then
      return null;                    -- coffre illisible : repris (« no_response »), jamais en clair ailleurs
    end if;
    v_cred := jsonb_build_object('token', v_token, 'chat_id', v_chat)::text;
    v_payload := ((p_payload::jsonb) - 'notes' - 'photos')::text;
    return app.relay_post_v2(p_id, 'telegram', '', p_kind, 'telegram', v_cred, v_payload);
  end if;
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
    -- CallMeBot (tiers non officiel) : CONTENU MINIMAL dès la base.
    if v_route = 'callmebot' then
      v_payload := ((p_payload::jsonb) - 'notes' - 'photos')::text;
    end if;
    return app.relay_post_v2(p_id, p_channel, p_to, p_kind, v_route, v_cred, v_payload);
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

-- =============================================================================
-- 6) Mise en file (0085) : numéros ET comptes Telegram liés de la famille.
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
  perform pg_advisory_xact_lock(hashtextextended('cp.relay:' || s.family_id::text, 0));

  for r in
    select x.* from (
      select p.id as phone_id, null::uuid as link_id, p.user_id, ch.channel, p.created_at as ord
        from public.memberships m
        join auth.users u on u.id = m.user_id and u.is_anonymous is not true
        join public.parent_phones p on p.user_id = m.user_id and p.verified_at is not null
        cross join lateral (values ('sms'), ('whatsapp')) as ch(channel)
       where m.family_id = s.family_id and m.role in ('owner', 'parent', 'guardian')
         and ((ch.channel = 'sms' and p.sms_enabled) or (ch.channel = 'whatsapp' and p.whatsapp_enabled))
      union all
      -- LOT 28 : comptes Telegram liés au bot de la famille.
      select null::uuid, l.id, l.user_id, 'telegram', l.linked_at
        from app.telegram_links l
       where l.family_id = s.family_id
    ) x
    order by x.ord
  loop
    continue when not app.relay_child_target_ok(s.child_id, r.phone_id, r.link_id, r.channel);
    if p_kind = 'update' then
      continue when exists (select 1 from app.sos_relay_outbox o
                             where o.sos_id = p_sos and o.channel = r.channel
                               and o.phone_id is not distinct from r.phone_id
                               and o.telegram_link_id is not distinct from r.link_id
                               and o.kind in ('sos', 'update') and o.status = 'pending');
    elsif p_kind = 'ended' then
      continue when not exists (select 1 from app.sos_relay_outbox o
                                 where o.sos_id = p_sos and o.channel = r.channel
                                   and o.phone_id is not distinct from r.phone_id
                                   and o.telegram_link_id is not distinct from r.link_id
                                   and o.kind = 'sos' and o.status in ('sending', 'sent'));
      update app.sos_relay_outbox set status = 'expired', last_error = 'sos_ended'
       where sos_id = p_sos and channel = r.channel
         and phone_id is not distinct from r.phone_id and telegram_link_id is not distinct from r.link_id
         and kind in ('sos', 'repress') and status = 'pending';
    elsif p_kind = 'repress' then
      -- LOT 24 — relance : la fenêtre de 2 min est tenue par public.sos_repress ; une relance
      -- encore en attente vers cette cible portera le compteur à jour (composé à l'envoi).
      continue when exists (select 1 from app.sos_relay_outbox o
                             where o.sos_id = p_sos and o.channel = r.channel
                               and o.phone_id is not distinct from r.phone_id
                               and o.telegram_link_id is not distinct from r.link_id
                               and o.kind = 'repress' and o.status = 'pending');
    elsif p_kind = 'sos' then
      continue when exists (select 1 from app.sos_relay_outbox o
                             where o.sos_id = p_sos and o.channel = r.channel
                               and o.phone_id is not distinct from r.phone_id
                               and o.telegram_link_id is not distinct from r.link_id
                               and o.kind = 'sos');
    end if;

    -- Plafonds par canal (« telegram » compté à part, comme sms et whatsapp).
    v_cap := false;
    if app.relay_counted(s.family_id, r.channel, p_sos, null) >= cfg.episode_cap then
      v_cap := true; v_reason := 'episode_cap';
    elsif app.relay_counted(s.family_id, r.channel, null, now() - interval '24 hours')
          >= cfg.daily_cap + (case when p_kind in ('sos', 'repress') then cfg.sos_reserve else 0 end) then
      v_cap := true; v_reason := 'daily_cap';
    end if;
    if v_cap then
      if not exists (select 1 from app.sos_relay_outbox o
                      where o.sos_id = p_sos and o.channel = r.channel
                        and o.phone_id is not distinct from r.phone_id
                        and o.telegram_link_id is not distinct from r.link_id and o.status = 'capped') then
        insert into app.sos_relay_outbox (kind, channel, family_id, sos_id, user_id, phone_id, telegram_link_id, status, last_error)
        values (p_kind, r.channel, s.family_id, p_sos, r.user_id, r.phone_id, r.link_id, 'capped', v_reason);
      end if;
      continue;
    end if;

    insert into app.sos_relay_outbox (kind, channel, family_id, sos_id, user_id, phone_id, telegram_link_id,
                                      max_attempts, next_attempt_at, expires_at)
    values (p_kind, r.channel, s.family_id, p_sos, r.user_id, r.phone_id, r.link_id,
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
           l.user_id as link_user, l.family_id as link_family,
           (select s.child_id from public.sos_events s where s.id = o.sos_id) as child_id
      from app.sos_relay_outbox o
      left join public.parent_phones p on p.id = o.phone_id
      left join app.telegram_links l on l.id = o.telegram_link_id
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

    if r.channel = 'telegram' then
      -- LOT 28 : liaison retirée, ou adulte qui n'est plus de la famille : écarté.
      if r.telegram_link_id is null or r.link_user is distinct from r.user_id
         or r.link_family is distinct from r.family_id
         or not app.is_family_adult(r.family_id, r.user_id) then
        update app.sos_relay_outbox set status = 'skipped', last_error = 'recipient_changed' where id = r.id;
        continue;
      end if;
      v_route := case when app.relay_telegram_ok(r.telegram_link_id, r.kind, r.child_id) then 'telegram' end;
      if v_route is null then
        continue;                                 -- reste en attente (jeton refusé, textes, fonction)
      end if;
    else
      if r.phone_id is null then
        update app.sos_relay_outbox set status = 'skipped', last_error = 'recipient_changed' where id = r.id;
        continue;
      end if;
      v_route := app.relay_phone_route(r.phone_id, r.channel, r.kind, r.child_id);
      if v_route is null then
        continue;
      end if;
      if v_route = 'callmebot' and exists (
           select 1 from app.sos_relay_outbox x
            where x.phone_id = r.phone_id and x.id <> r.id and x.route = 'callmebot'
              and x.requested_at > clock_timestamp() - interval '20 seconds') then
        continue;
      end if;
      if r.phone_user <> r.user_id
         or not app.relay_phone_allowed(r.phone)
         or (r.kind <> 'code' and r.verified_at is null and not (r.kind = 'test' and v_route in ('free', 'callmebot')))
         or (r.kind in ('sos', 'update', 'ended', 'repress', 'test')
             and not ((r.channel = 'sms' and r.sms_enabled) or (r.channel = 'whatsapp' and r.whatsapp_enabled) or r.kind = 'test'))
         or (r.family_id is not null and not app.is_family_adult(r.family_id, r.user_id)) then
        update app.sos_relay_outbox set status = 'skipped', last_error = 'recipient_changed' where id = r.id;
        continue;
      end if;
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

    v_req := app.relay_post(r.id, r.channel, coalesce(r.phone, ''), r.kind, app.relay_payload(r.id)::text);
    update app.sos_relay_outbox
       set status = 'sending', attempts = attempts + 1, request_id = v_req, requested_at = clock_timestamp()
     where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function app.relay_dispatch(uuid, uuid, integer) from public, anon, authenticated;

-- Lecture des réponses (0085) + Telegram : envoi accepté → liaison et jeton confirmés ;
-- jeton refusé → signalé ; bot bloqué / conversation introuvable → liaison signalée ;
-- 429 → reprise après le délai demandé par Telegram (retry_after).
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
  v_after   integer;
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
    v_outcome := null; v_status := null; v_ref := null; v_error := null; v_after := null;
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
      v_after   := case when (x.content::jsonb) ->> 'retry_after' ~ '^[0-9]{1,6}$'
                        then ((x.content::jsonb) ->> 'retry_after')::integer end;
    exception when others then v_outcome := null;
    end;
    if v_outcome = 'sent' then
      update app.sos_relay_outbox
         set status = 'sent', sent_at = now(), provider_status = v_status, provider_ref = v_ref, last_error = null
       where id = r.id;
      if r.route in ('free', 'callmebot') then
        update app.parent_phone_credentials set last_ok_at = now(), auth_failed_at = null
         where phone_id = r.phone_id and provider = r.route;
      elsif r.route = 'telegram' then
        update app.telegram_links set last_ok_at = now(), blocked_at = null where id = r.telegram_link_id;
        update app.telegram_bots b set last_ok_at = now(), auth_failed_at = null
          from app.telegram_links l
         where l.id = r.telegram_link_id and b.family_id = l.family_id and b.bot_id = l.bot_id;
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
        if r.kind not in ('code', 'test') and app.relay_channel_ready(r.channel) then
          perform app.relay_mark_retry(r.id, v_status, v_error);
          continue;
        end if;
      elsif r.route = 'telegram' then
        if v_error in ('telegram_auth', 'invalid_credentials') then
          update app.telegram_bots b set auth_failed_at = now()
            from app.telegram_links l
           where l.id = r.telegram_link_id and b.family_id = l.family_id and b.bot_id = l.bot_id;
        elsif v_error in ('telegram_blocked', 'telegram_chat') then
          update app.telegram_links set blocked_at = now() where id = r.telegram_link_id;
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
      elsif r.route = 'telegram' then
        update app.relay_config set telegram_ready = false where id;
      else
        update app.relay_config
           set sms_ready = case when r.channel = 'sms' then false else sms_ready end,
               whatsapp_ready = case when r.channel = 'whatsapp' then false else whatsapp_ready end
         where id;
      end if;
    else
      perform app.relay_mark_retry(r.id, v_status,
                                   coalesce(case when r.route = 'telegram' then v_error end, v_outcome, 'bad_response'));
      -- Telegram (429) : jamais avant le délai demandé (borné à une heure).
      if v_after is not null then
        update app.sos_relay_outbox
           set next_attempt_at = greatest(next_attempt_at, now() + make_interval(secs => least(v_after, 3600)))
         where id = r.id and status = 'pending';
      end if;
    end if;
  end loop;
  return n;
end;
$$;
revoke execute on function app.relay_collect(uuid, uuid) from public, anon, authenticated;

-- Sonde (0085) : la fonction dit aussi savoir emprunter la route Telegram.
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
               free_ready = coalesce((v ->> 'free')::boolean, false),
               callmebot_ready = coalesce((v ->> 'callmebot')::boolean, false),
               -- Fonction antérieure au LOT 28 : champ absent → route Telegram non empruntée.
               telegram_ready = coalesce((v ->> 'telegram')::boolean, false),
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
    update app.relay_config
       set sms_ready = false, whatsapp_ready = false, free_ready = false, callmebot_ready = false, telegram_ready = false
     where id;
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
-- 7) Appels ponctuels à Telegram : getMe (nom du bot), liaison (getUpdates).
-- =============================================================================
create or replace function app.telegram_job_post(p_job uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  j       app.telegram_jobs%rowtype;
  b       app.telegram_bots%rowtype;
  c       app.telegram_link_codes%rowtype;
  v_token text;
  v_load  jsonb;
begin
  select * into j from app.telegram_jobs where id = p_job for update;
  if not found or j.status <> 'pending' then return; end if;
  select * into b from app.telegram_bots where family_id = j.family_id and bot_id = j.bot_id;
  if not found then
    update app.telegram_jobs set status = 'failed', result = 'no_bot' where id = p_job; return;
  end if;
  if not app.relay_telegram_available() then
    update app.telegram_jobs set status = 'failed', result = 'not_configured' where id = p_job; return;
  end if;
  if j.kind = 'getme' then
    v_load := jsonb_build_object('v', 1, 'kind', 'getme');
  else
    select * into c from app.telegram_link_codes
     where family_id = j.family_id and user_id = j.user_id and bot_id = j.bot_id and expires_at > now();
    if not found then
      update app.telegram_jobs set status = 'failed', result = 'code_expired' where id = p_job; return;
    end if;
    -- L'EMPREINTE du code seulement : la fonction compare celle de chaque « /start <code> ».
    v_load := jsonb_build_object('v', 1, 'kind', 'link', 'code_hash', c.code_hash, 'offset', b.updates_offset);
  end if;
  v_token := app.secret_open(b.backend, b.vault_id, b.ciphertext);
  if v_token is null then
    update app.telegram_jobs set status = 'failed', result = 'vault' where id = p_job; return;
  end if;
  update app.telegram_jobs
     set status = 'sending', requested_at = clock_timestamp(),
         request_id = app.relay_post_v2(j.id, 'telegram', '', j.kind, 'telegram',
                                        jsonb_build_object('token', v_token)::text, v_load::text)
   where id = p_job;
end;
$$;
revoke execute on function app.telegram_job_post(uuid) from public, anon, authenticated;

create or replace function app.telegram_job_enqueue(p_kind text, p_family uuid, p_user uuid, p_bot bigint)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  insert into app.telegram_jobs (kind, family_id, user_id, bot_id) values (p_kind, p_family, p_user, p_bot)
  returning id into v_id;
  perform app.telegram_job_post(v_id);
  return v_id;
end;
$$;
revoke execute on function app.telegram_job_enqueue(text, uuid, uuid, bigint) from public, anon, authenticated;

-- Réponses des jobs. Ne fait jamais confiance à la réponse au-delà de son format :
-- nom de bot, identifiant du bot = celui du jeton, chat_id numérique.
create or replace function app.telegram_jobs_collect(p_job uuid default null, p_family uuid default null, p_user uuid default null)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r       record;
  x       record;
  v       jsonb;
  v_out   text;
  v_err   text;
  v_chat  text;
  v_next  bigint;
  s       record;
  n       integer := 0;
begin
  update app.telegram_jobs set status = 'expired', result = coalesce(result, 'expired')
   where status = 'pending' and expires_at <= now()
     and (p_job is null or id = p_job) and (p_family is null or family_id = p_family);
  for r in
    select j.* from app.telegram_jobs j
     where j.status = 'sending'
       and (p_job is null or j.id = p_job)
       and (p_family is null or j.family_id = p_family)
       and (p_user is null or j.kind = 'getme' or j.user_id = p_user)
     order by j.requested_at
     limit 100
     for update of j skip locked
  loop
    select * into x from app.relay_response(r.request_id, r.requested_at);
    if not found then
      if r.requested_at is null or r.requested_at < now() - interval '45 seconds' then
        update app.telegram_jobs set status = 'failed', result = 'no_response' where id = r.id;
        n := n + 1;
      end if;
      continue;
    end if;
    n := n + 1;
    perform app.relay_forget_response(r.request_id);
    if coalesce(x.timed_out, false) or x.error_msg is not null or x.status_code is distinct from 200 then
      update app.telegram_jobs set status = 'failed', result = 'function_error' where id = r.id;
      continue;
    end if;
    begin v := x.content::jsonb; exception when others then v := null; end;
    v_out := v ->> 'outcome';
    v_err := left(v ->> 'error', 60);
    v_next := case when v ->> 'next_offset' ~ '^[0-9]{1,18}$' then (v ->> 'next_offset')::bigint end;
    if v_next is not null then
      update app.telegram_bots set updates_offset = greatest(updates_offset, v_next)
       where family_id = r.family_id and bot_id = r.bot_id;
    end if;

    if r.kind = 'getme' and v_out = 'bot'
       and v ->> 'username' ~ '^[A-Za-z0-9_]{5,32}$' and v ->> 'bot_id' = r.bot_id::text then
      update app.telegram_bots
         set bot_username = v ->> 'username', checked_at = now(), last_ok_at = now(), auth_failed_at = null
       where family_id = r.family_id and bot_id = r.bot_id;
      update app.telegram_jobs set status = 'done', result = 'ok' where id = r.id;
    elsif r.kind = 'link' and v_out = 'linked' and v ->> 'chat_id' ~ '^-?[0-9]{1,20}$' then
      v_chat := v ->> 'chat_id';
      -- Code à USAGE UNIQUE : consommé (et toujours valable au moment de la réponse).
      delete from app.telegram_link_codes
       where family_id = r.family_id and user_id = r.user_id and bot_id = r.bot_id and expires_at > r.created_at;
      if not found or not app.is_family_adult(r.family_id, r.user_id)
         or not exists (select 1 from app.telegram_bots b where b.family_id = r.family_id and b.bot_id = r.bot_id) then
        update app.telegram_jobs set status = 'failed', result = 'code_expired' where id = r.id;
        continue;
      end if;
      select * into s from app.secret_seal(v_chat, 'cp_telegram_chat_' || r.family_id::text,
                                           'LOT28 : conversation Telegram d''un parent (jamais rendue)');
      insert into app.telegram_links as tl (family_id, user_id, bot_id, backend, vault_id, ciphertext, linked_at,
                                            last_ok_at, blocked_at)
      values (r.family_id, r.user_id, r.bot_id, s.backend, s.vault_id, s.ciphertext, now(),
              case when v ->> 'confirm' = 'sent' then now() end, null)
      on conflict (family_id, user_id) do update
         set bot_id = excluded.bot_id, backend = excluded.backend, vault_id = excluded.vault_id,
             ciphertext = excluded.ciphertext, linked_at = excluded.linked_at,
             last_ok_at = excluded.last_ok_at, blocked_at = null;
      update app.telegram_bots set last_ok_at = now(), auth_failed_at = null
       where family_id = r.family_id and bot_id = r.bot_id;
      perform app.telegram_audit(r.family_id, r.user_id, 'telegram.linked');
      update app.telegram_jobs set status = 'done', result = 'linked' where id = r.id;
    elsif r.kind = 'link' and v_out = 'not_found' then
      update app.telegram_jobs set status = 'done', result = 'not_found' where id = r.id;
    elsif v_out = 'rejected' and v_err in ('telegram_auth', 'invalid_credentials') then
      update app.telegram_bots set auth_failed_at = now() where family_id = r.family_id and bot_id = r.bot_id;
      update app.telegram_jobs set status = 'failed', result = 'telegram_auth' where id = r.id;
    elsif v_out = 'not_configured' then
      update app.relay_config set telegram_ready = false where id;
      update app.telegram_jobs set status = 'failed', result = 'not_configured' where id = r.id;
    else
      update app.telegram_jobs
         set status = 'failed', result = coalesce(case when v_err ~ '^[a-z0-9_]{1,60}$' then v_err end, 'bad_response')
       where id = r.id;
    end if;
  end loop;
  return n;
end;
$$;
revoke execute on function app.telegram_jobs_collect(uuid, uuid, uuid) from public, anon, authenticated;

-- Un tour complet (0071) + jobs Telegram + ménage des codes et jobs anciens.
create or replace function app.relay_tick()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_collected integer;
  v_expired   integer;
  v_sent      integer;
  v_jobs      integer := 0;
begin
  begin
    perform app.relay_probe();
  exception when others then
    perform app.alert_log_error('relay_probe', sqlstate, sqlerrm);
  end;
  v_collected := app.relay_collect(null, null);
  update app.sos_relay_outbox set status = 'expired', last_error = 'expired'
   where status = 'pending' and expires_at <= now();
  get diagnostics v_expired = row_count;
  v_sent := app.relay_dispatch(null, null, 100);
  begin
    v_jobs := app.telegram_jobs_collect(null, null, null);
    delete from app.telegram_link_codes where expires_at < now() - interval '1 day';
    delete from app.telegram_jobs where created_at < now() - interval '1 day';
  exception when others then
    perform app.alert_log_error('telegram_jobs_collect', sqlstate, sqlerrm);
  end;
  return jsonb_build_object('collected', v_collected, 'expired', v_expired, 'dispatched', v_sent,
                            'telegram_jobs', v_jobs,
                            'sms', app.relay_channel_ready('sms'), 'whatsapp', app.relay_channel_ready('whatsapp'),
                            'telegram', app.relay_telegram_available());
end;
$$;
revoke execute on function app.relay_tick() from public, anon, authenticated;

-- Durées de conservation (registre du LOT 15).
do $$
begin
  if to_regclass('app.retention_rules') is not null then
    insert into app.retention_rules (name, relation, ts_expr, keep, condition, note) values
      ('telegram_jobs', 'app.telegram_jobs', 'created_at', interval '1 day', null,
         'LOT 28 : appels ponctuels à Telegram (nom du bot, liaison) : 1 jour.'),
      ('telegram_link_codes', 'app.telegram_link_codes', 'expires_at', interval '1 day', null,
         'LOT 28 : codes de liaison Telegram (empreinte seulement) : 1 jour après péremption.')
    on conflict (name) do update
       set relation = excluded.relation, ts_expr = excluded.ts_expr, keep = excluded.keep,
           condition = excluded.condition, note = excluded.note;
  end if;
end $$;

-- Un adulte qui quitte la famille perd sa liaison Telegram et son code.
create or replace function app.telegram_on_membership_delete()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from app.telegram_links where family_id = old.family_id and user_id = old.user_id;
  delete from app.telegram_link_codes where family_id = old.family_id and user_id = old.user_id;
  return null;
exception when others then
  perform app.alert_log_error('telegram_on_membership_delete', sqlstate, sqlerrm);
  return null;
end;
$$;
revoke execute on function app.telegram_on_membership_delete() from public, anon, authenticated;
create or replace trigger trg_telegram_on_membership_delete
  after delete on public.memberships
  for each row execute function app.telegram_on_membership_delete();

-- =============================================================================
-- 8) RPC CONSOLE (adulte de la famille ; jeton : propriétaire ou parent)
-- =============================================================================
-- Tout ce que la carte « Telegram » affiche : JAMAIS le jeton ni un chat_id.
create or replace function public.telegram_overview(p_family uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  cfg   app.relay_config%rowtype;
  b     app.telegram_bots%rowtype;
begin
  perform app.assert_adult();
  if not app.is_adult_account() or not app.is_family_adult(p_family, v_uid) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  select * into cfg from app.relay_config where id;
  begin
    perform app.telegram_jobs_collect(null, p_family, v_uid);
  exception when others then
    perform app.alert_log_error('telegram_overview_collect', sqlstate, sqlerrm);
  end;
  select * into b from app.telegram_bots where family_id = p_family;
  -- Nom du bot pas encore connu (fonction injoignable lors de l'enregistrement) :
  -- nouvel essai getMe, une fois par minute au plus.
  if found and b.bot_username is null and b.auth_failed_at is null and app.relay_telegram_available()
     and not exists (select 1 from app.telegram_jobs j
                      where j.family_id = p_family and j.kind = 'getme'
                        and (j.status in ('pending', 'sending') or j.created_at > now() - interval '1 minute')) then
    perform app.telegram_job_enqueue('getme', p_family, null, b.bot_id);
  end if;
  return jsonb_build_object(
    'available', app.relay_telegram_available(),
    'function_configured', cfg.function_url is not null and cfg.enabled,
    'terms_ok', app.relay_terms_ok(v_uid) and app.relay_telegram_terms_ok(p_family),
    'can_manage', app.telegram_can_manage(p_family, v_uid),
    'bot', (select jsonb_build_object(
               'username', x.bot_username, 'stored_at', x.stored_at, 'checked_at', x.checked_at,
               'last_ok_at', x.last_ok_at, 'auth_failed_at', x.auth_failed_at,
               'checking', exists (select 1 from app.telegram_jobs j where j.family_id = p_family
                                     and j.kind = 'getme' and j.status in ('pending', 'sending')))
              from app.telegram_bots x where x.family_id = p_family),
    'link', (select jsonb_build_object('linked_at', l.linked_at, 'last_ok_at', l.last_ok_at, 'blocked_at', l.blocked_at)
               from app.telegram_links l where l.family_id = p_family and l.user_id = v_uid),
    'linked_adults', (select count(*) from app.telegram_links l where l.family_id = p_family),
    'code_expires_at', (select c.expires_at from app.telegram_link_codes c
                         where c.family_id = p_family and c.user_id = v_uid and c.expires_at > now()),
    'month_sent', (select count(*) from app.sos_relay_outbox o
                    where o.user_id = v_uid and o.channel = 'telegram' and o.status = 'sent'
                      and o.family_id = p_family and o.sent_at >= date_trunc('month', now())));
end;
$$;
revoke execute on function public.telegram_overview(uuid) from public, anon;
grant execute on function public.telegram_overview(uuid) to authenticated;

-- Jeton du bot, en ÉCRITURE SEULE : rien n'est jamais rendu. Exige les textes
-- 2026-12-12 attestés pour tous les enfants de la famille. Un jeton d'un AUTRE bot
-- retire les liaisons (le nouveau bot ne connaît pas les conversations de l'ancien).
create or replace function public.telegram_bot_set_token(p_family uuid, p_token text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_token   text := btrim(coalesce(p_token, ''));
  v_bot     bigint;
  v_old     bigint;
  v_cleared boolean := false;
  s         record;
  v_job     uuid;
begin
  perform app.assert_adult();
  if not app.is_adult_account() or not app.telegram_can_manage(p_family, v_uid) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if v_token !~ '^[0-9]{5,16}:[A-Za-z0-9_-]{30,64}$' then return jsonb_build_object('error', 'invalid_token'); end if;
  if not app.relay_terms_ok(v_uid) or not app.relay_telegram_terms_ok(p_family) then
    return jsonb_build_object('error', 'terms_required');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('cp.telegram:' || p_family::text, 0));
  if (select count(*) from app.telegram_jobs j
       where j.family_id = p_family and j.kind = 'getme' and j.created_at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('error', 'rate_limited');
  end if;
  v_bot := split_part(v_token, ':', 1)::bigint;
  select b.bot_id into v_old from app.telegram_bots b where b.family_id = p_family for update;
  select * into s from app.secret_seal(v_token, 'cp_telegram_bot_' || p_family::text,
                                       'LOT28 : jeton du bot Telegram d''une famille (écriture seule)');
  insert into app.telegram_bots as tb (family_id, bot_id, bot_username, backend, vault_id, ciphertext, stored_by, stored_at,
                                       checked_at, last_ok_at, auth_failed_at, updates_offset)
  values (p_family, v_bot, null, s.backend, s.vault_id, s.ciphertext, v_uid, now(), null, null, null, 0)
  on conflict (family_id) do update
     set bot_id = excluded.bot_id,
         bot_username = case when tb.bot_id = excluded.bot_id then tb.bot_username end,
         backend = excluded.backend, vault_id = excluded.vault_id, ciphertext = excluded.ciphertext,
         stored_by = excluded.stored_by, stored_at = excluded.stored_at,
         checked_at = null, last_ok_at = null, auth_failed_at = null,
         updates_offset = case when tb.bot_id = excluded.bot_id then tb.updates_offset else 0 end;
  if v_old is not null and v_old <> v_bot then
    update app.sos_relay_outbox o set status = 'skipped', last_error = 'recipient_changed'
      from app.telegram_links l
     where l.family_id = p_family and o.telegram_link_id = l.id and o.status = 'pending';
    delete from app.telegram_links where family_id = p_family;
    delete from app.telegram_link_codes where family_id = p_family;
    v_cleared := true;
  end if;
  update app.telegram_jobs set status = 'expired', result = 'superseded'
   where family_id = p_family and status = 'pending';
  perform app.telegram_audit(p_family, v_uid, 'telegram.bot_token_set');
  v_job := app.telegram_job_enqueue('getme', p_family, null, v_bot);
  return jsonb_build_object('ok', true, 'job_id', v_job, 'links_cleared', v_cleared,
                            'stored_at', (select b.stored_at from app.telegram_bots b where b.family_id = p_family));
end;
$$;
revoke execute on function public.telegram_bot_set_token(uuid, text) from public, anon;
grant execute on function public.telegram_bot_set_token(uuid, text) to authenticated;

-- Retirer le bot : jeton effacé (coffre compris), liaisons et codes retirés.
create or replace function public.telegram_bot_clear(p_family uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_n   integer;
begin
  perform app.assert_adult();
  if not app.is_adult_account() or not app.telegram_can_manage(p_family, v_uid) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  update app.sos_relay_outbox o set status = 'skipped', last_error = 'recipient_changed'
    from app.telegram_links l
   where l.family_id = p_family and o.telegram_link_id = l.id and o.status = 'pending';
  delete from app.telegram_links where family_id = p_family;
  delete from app.telegram_link_codes where family_id = p_family;
  delete from app.telegram_jobs where family_id = p_family and status in ('pending', 'sending');
  delete from app.telegram_bots where family_id = p_family;
  get diagnostics v_n = row_count;
  if v_n > 0 then perform app.telegram_audit(p_family, v_uid, 'telegram.bot_token_cleared'); end if;
  return jsonb_build_object('ok', true, 'removed', v_n > 0);
end;
$$;
revoke execute on function public.telegram_bot_clear(uuid) from public, anon;
grant execute on function public.telegram_bot_clear(uuid) to authenticated;

-- Lien de liaison : https://t.me/<bot>?start=<code>. Code aléatoire (128 bits),
-- 10 minutes, usage unique ; un nouveau lien remplace le précédent. Seule son
-- empreinte est gardée : le code n'est rendu qu'ICI, une fois.
create or replace function public.telegram_link_start(p_family uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  b      app.telegram_bots%rowtype;
  v_code text := encode(extensions.gen_random_bytes(16), 'hex');
  v_exp  timestamptz := now() + interval '10 minutes';
begin
  perform app.assert_adult();
  if not app.is_adult_account() or not app.is_family_adult(p_family, v_uid) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  select * into b from app.telegram_bots where family_id = p_family;
  if not found or b.bot_username is null or b.auth_failed_at is not null then
    return jsonb_build_object('error', 'bot_not_ready');
  end if;
  if not app.relay_telegram_available() then return jsonb_build_object('error', 'not_configured'); end if;
  if not app.relay_terms_ok(v_uid) or not app.relay_telegram_terms_ok(p_family) then
    return jsonb_build_object('error', 'terms_required');
  end if;
  insert into app.telegram_link_codes (family_id, user_id, bot_id, code_hash, created_at, expires_at)
  values (p_family, v_uid, b.bot_id, encode(extensions.digest(v_code, 'sha256'), 'hex'), now(), v_exp)
  on conflict (family_id, user_id) do update
     set bot_id = excluded.bot_id, code_hash = excluded.code_hash, created_at = excluded.created_at,
         expires_at = excluded.expires_at;
  return jsonb_build_object('url', 'https://t.me/' || b.bot_username || '?start=' || v_code,
                            'bot_username', b.bot_username, 'expires_at', v_exp);
end;
$$;
revoke execute on function public.telegram_link_start(uuid) from public, anon;
grant execute on function public.telegram_link_start(uuid) to authenticated;

-- « Vérifier » : met en file la recherche du « /start <code> » (job « link »).
create or replace function public.telegram_link_check(p_family uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  c     app.telegram_link_codes%rowtype;
  v_job uuid;
begin
  perform app.assert_adult();
  if not app.is_adult_account() or not app.is_family_adult(p_family, v_uid) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  select * into c from app.telegram_link_codes where family_id = p_family and user_id = v_uid and expires_at > now();
  if not found then return jsonb_build_object('error', 'code_expired'); end if;
  if not exists (select 1 from app.telegram_bots b where b.family_id = p_family and b.bot_id = c.bot_id
                   and b.auth_failed_at is null) then
    return jsonb_build_object('error', 'bot_not_ready');
  end if;
  if not app.relay_telegram_available() then return jsonb_build_object('error', 'not_configured'); end if;
  if not app.relay_terms_ok(v_uid) or not app.relay_telegram_terms_ok(p_family) then
    return jsonb_build_object('error', 'terms_required');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('cp.telegram:' || p_family::text, 0));
  select j.id into v_job from app.telegram_jobs j
   where j.family_id = p_family and j.user_id = v_uid and j.kind = 'link' and j.status in ('pending', 'sending')
   order by j.created_at desc limit 1;
  if v_job is not null then return jsonb_build_object('job_id', v_job); end if;
  if (select count(*) from app.telegram_jobs j
       where j.user_id = v_uid and j.kind = 'link' and j.created_at > now() - interval '1 hour') >= 30 then
    return jsonb_build_object('error', 'rate_limited');
  end if;
  v_job := app.telegram_job_enqueue('link', p_family, v_uid, c.bot_id);
  return jsonb_build_object('job_id', v_job);
end;
$$;
revoke execute on function public.telegram_link_check(uuid) from public, anon;
grant execute on function public.telegram_link_check(uuid) to authenticated;

-- État d'un job (le sien ; getMe : tout adulte de la famille). Fait avancer le job.
create or replace function public.telegram_job_status(p_job uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  j     app.telegram_jobs%rowtype;
begin
  perform app.assert_adult();
  select * into j from app.telegram_jobs where id = p_job;
  if not found or not app.is_adult_account() or not app.is_family_adult(j.family_id, v_uid)
     or (j.kind = 'link' and j.user_id is distinct from v_uid) then
    return jsonb_build_object('error', 'not_found');
  end if;
  perform app.telegram_jobs_collect(p_job, null, null);
  select * into j from app.telegram_jobs where id = p_job;
  return jsonb_build_object('kind', j.kind, 'status', j.status, 'result', j.result,
    'linked', exists (select 1 from app.telegram_links l where l.family_id = j.family_id and l.user_id = v_uid),
    'bot_username', (select b.bot_username from app.telegram_bots b where b.family_id = j.family_id));
end;
$$;
revoke execute on function public.telegram_job_status(uuid) from public, anon;
grant execute on function public.telegram_job_status(uuid) to authenticated;

-- « Retirer » : SA liaison seulement (les autres adultes gardent la leur).
create or replace function public.telegram_unlink(p_family uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_n   integer;
begin
  perform app.assert_adult();
  if not app.is_adult_account() or not exists (select 1 from public.memberships m
                                                where m.family_id = p_family and m.user_id = v_uid) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  update app.sos_relay_outbox o set status = 'skipped', last_error = 'recipient_changed'
    from app.telegram_links l
   where l.family_id = p_family and l.user_id = v_uid and o.telegram_link_id = l.id and o.status = 'pending';
  delete from app.telegram_links where family_id = p_family and user_id = v_uid;
  get diagnostics v_n = row_count;
  delete from app.telegram_link_codes where family_id = p_family and user_id = v_uid;
  if v_n > 0 then perform app.telegram_audit(p_family, v_uid, 'telegram.unlinked'); end if;
  return jsonb_build_object('ok', true, 'removed', v_n > 0);
end;
$$;
revoke execute on function public.telegram_unlink(uuid) from public, anon;
grant execute on function public.telegram_unlink(uuid) to authenticated;

-- « Envoyer un message d'essai » : même file, même plafond d'essais que 0071
-- (5 par heure) ; état relu par public.sos_relay_test_status.
create or replace function public.telegram_test(p_family uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_link uuid;
  v_id  uuid;
begin
  perform app.assert_adult();
  if not app.is_adult_account() or not app.is_family_adult(p_family, v_uid) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  select l.id into v_link from app.telegram_links l where l.family_id = p_family and l.user_id = v_uid;
  if v_link is null then return jsonb_build_object('error', 'not_linked'); end if;
  if not app.relay_terms_ok(v_uid) or not app.relay_telegram_terms_ok(p_family) then
    return jsonb_build_object('error', 'terms_required');
  end if;
  if not app.relay_telegram_ok(v_link, 'test', null) then return jsonb_build_object('error', 'not_configured'); end if;
  perform pg_advisory_xact_lock(hashtextextended('cp.relay_attempts', 0));
  if (select count(*) from app.relay_attempts a
       where a.kind = 'test' and a.user_id = v_uid and a.attempted_at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('error', 'rate_limited');
  end if;
  insert into app.relay_attempts (kind, user_id, family_ids, phone_hash)
  values ('test', v_uid, array[p_family], encode(extensions.digest('telegram:' || v_link::text, 'sha256'), 'hex'));
  insert into app.sos_relay_outbox (kind, channel, family_id, user_id, telegram_link_id, max_attempts, expires_at)
  values ('test', 'telegram', p_family, v_uid, v_link, 3, now() + interval '10 minutes')
  returning id into v_id;
  perform app.relay_dispatch(v_id, null, 1);
  return jsonb_build_object('id', v_id, 'route', 'telegram');
end;
$$;
revoke execute on function public.telegram_test(uuid) from public, anon;
grant execute on function public.telegram_test(uuid) to authenticated;

-- =============================================================================
-- 9) Fiche du SOS, ce que lit l'enfant, état « prévenus » : cible Telegram comprise.
-- =============================================================================
create or replace function public.sos_relay_status(p_sos uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare s public.sos_events%rowtype;
begin
  perform app.assert_adult();
  select * into s from public.sos_events where id = p_sos;
  if not found or not app.is_parent_of(s.family_id) or app.jwt_is_anonymous() then
    return jsonb_build_object('error', 'not_found');
  end if;
  begin
    perform app.relay_collect(null, p_sos);
    perform app.relay_dispatch(null, p_sos, 20);
  exception when others then
    perform app.alert_log_error('sos_relay_status', sqlstate, sqlerrm);
  end;
  -- Jamais le numéro ni le compte Telegram d'un autre parent : un nom d'affichage
  -- (numéro) ou rien (Telegram : la console affiche « Telegram »).
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object(
             'kind', o.kind, 'channel', o.channel, 'label', p.label, 'mine', o.user_id = (select auth.uid()),
             'status', o.status, 'error', o.last_error, 'attempts', o.attempts,
             'created_at', o.created_at, 'sent_at', o.sent_at)
           order by o.created_at)
      from app.sos_relay_outbox o left join public.parent_phones p on p.id = o.phone_id
     where o.sos_id = p_sos and (o.phone_id is not null or o.channel = 'telegram')), '[]'::jsonb));
end;
$$;
revoke execute on function public.sos_relay_status(uuid) from public, anon;
grant execute on function public.sos_relay_status(uuid) to authenticated;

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
      'sms', exists (
               select 1 from public.memberships m join public.parent_phones p on p.user_id = m.user_id
                where m.family_id = v_family and m.role in ('owner', 'parent', 'guardian')
                  and p.verified_at is not null and p.sms_enabled
                  and app.relay_child_phone_ok(v_child, p.id, 'sms')),
      'whatsapp', exists (
               select 1 from public.memberships m join public.parent_phones p on p.user_id = m.user_id
                where m.family_id = v_family and m.role in ('owner', 'parent', 'guardian')
                  and p.verified_at is not null and p.whatsapp_enabled
                  and app.relay_child_phone_ok(v_child, p.id, 'whatsapp')),
      -- LOT 28 : même prédicat que l'envoi.
      'telegram', exists (
               select 1 from app.telegram_links l
                where l.family_id = v_family
                  and app.relay_child_target_ok(v_child, null, l.id, 'telegram'))));
end;
$$;
revoke execute on function public.sos_call_contacts() from public, anon;
grant execute on function public.sos_call_contacts() to authenticated;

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
  -- SMS / WhatsApp / Telegram du SOS accepté, ou en cours vers une cible qui a ENCORE
  -- une route (même prédicat que l'envoi : app.relay_child_target_ok, LOT 28).
  v_relay := exists (select 1 from app.sos_relay_outbox r
                      where r.sos_id = p_sos and r.kind = 'sos'
                        and (r.status = 'sent'
                             or (r.status in ('pending', 'sending')
                                 and app.relay_child_target_ok(s.child_id, r.phone_id, r.telegram_link_id, r.channel))));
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
