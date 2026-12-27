-- =============================================================================
-- 0110 — E-mail d'invitation automatique (observation n° 19 du parent, 27/12/2026 :
-- « à l'invitation d'un adulte, un e-mail part automatiquement avec le code et le nom
-- de celui qui invite, par la boîte de l'application »).
--
-- ARCHITECTURE (même modèle que push-send, 0042, et sos-relay, 0071)
--   base ──(pg_net, requête signée HMAC)──▶ Edge Function `invite-mail` ──▶ SMTP (port 465)
--        ◀──(réponse lue dans net._http_response)──
--   * La requête contient TOUT : destinataire et variables du texte. La fonction n'a
--     AUCUN accès à la base, aucune clé Supabase (jamais de service_role) ; l'adresse
--     et le mot de passe d'application de la boîte d'envoi sont des secrets de la
--     fonction (INVITE_SMTP_USER, INVITE_SMTP_PASS), jamais dans la base.
--   * Chaîne signée (HMAC-SHA256, secret app.invite_mail_config.hmac_secret =
--     INVITE_HMAC_SECRET de la fonction), champs séparés par un saut de ligne :
--       invite-mail-v1 \n ts \n id \n kind \n to \n payload
--   * La fonction répond 200 + {"outcome": "sent" | "retry" | "rejected" |
--     "not_configured"} ; pour une sonde (kind = "status") : {"outcome": "status",
--     "smtp": bool} — sans contacter la boîte d'envoi.
--
-- PAS DE RELAIS OUVERT : le destinataire est l'adresse de l'invitation que le
-- PROPRIÉTAIRE vient de créer ; le texte est fixé par la fonction (catalogue) à
-- partir de quatre variables posées ICI : nom affiché de l'invitant (à défaut son
-- adresse), code, adresse de l'application parent, échéance. Jamais le nom d'un
-- enfant ni celui de la famille. Aucun client ne choisit ni le texte ni le lien.
--
-- LIVRÉ DORMANT : sans adresse de fonction (app.invite_mail_configure) ou sans les
-- secrets de la boîte d'envoi (sonde), RIEN n'est posté et rien n'est écrit :
-- family_invite_create répond comme avant, avec en plus "mail": {"status":
-- "not_configured"} ; l'application parent garde ses boutons E-mail / WhatsApp / Copier.
--
-- PLAFONDS sur 24 h glissantes : 3 e-mails par adresse (toutes familles confondues),
-- 10 par famille, 50 pour tout le service. Au-delà : "capped", rien ne part.
--
-- AUCUNE TRACE DU CODE EN CLAIR : il ne vit que dans la requête postée. Le suivi
-- (app.invitation_mails) ne garde ni le code ni l'adresse (une empreinte, pour le
-- plafond) ; il est purgé après 24 h.
--
-- ADDITIF, IDEMPOTENT. Dépend de 0041 (app.alert_log_error), 0046 (invitations),
-- 0050 (app.retention_rules) et 0071 (pg_net, app.relay_response).
-- Aucune version de texte légal n'est modifiée.
-- =============================================================================

-- =============================================================================
-- 1) Configuration (ligne unique, PRIVÉE : aucun client ne lit le secret de signature).
-- =============================================================================
create table if not exists app.invite_mail_config (
  id                  boolean primary key default true check (id),
  hmac_secret         text not null check (char_length(hmac_secret) >= 32),
  -- https en production (app.invite_mail_configure) ; http accepté pour une pile locale
  -- d'essai, posé directement par le superutilisateur.
  function_url        text check (function_url is null or function_url ~ '^https?://[^\s]+$'),
  -- Adresse de l'application parent : la fonction y ajoute « #invitation=…&adresse=… ».
  app_url             text check (app_url is null or app_url ~ '^https?://[^\s#?]+$'),
  enabled             boolean not null default true,
  -- Ce que la fonction déclare (sonde signée, app.invite_mail_probe) : a-t-elle les
  -- secrets de la boîte d'envoi ?
  smtp_ready          boolean not null default false,
  probed_at           timestamptz,
  probe_request_id    bigint,
  probe_requested_at  timestamptz,
  probe_error         text,
  address_daily_cap   integer not null default 3  check (address_daily_cap between 1 and 20),
  family_daily_cap    integer not null default 10 check (family_daily_cap between 1 and 100),
  project_daily_cap   integer not null default 50 check (project_daily_cap between 1 and 500),
  updated_at          timestamptz not null default now()
);
alter table app.invite_mail_config enable row level security;
revoke all on table app.invite_mail_config from public, anon, authenticated;
comment on table app.invite_mail_config is
  '0110 : e-mail d''invitation automatique — adresse de la fonction invite-mail, secret de signature, plafonds. Ligne unique, illisible par un client.';
insert into app.invite_mail_config (id, hmac_secret)
values (true, encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (id) do nothing;

-- =============================================================================
-- 2) Suivi des envois (PRIVÉ). Ni code, ni adresse : une empreinte de l'adresse,
--    pour le plafond. Volontairement SANS clé étrangère (comme app.relay_attempts,
--    0071) : supprimer une invitation ou une famille n'efface pas les envois, sinon
--    une boucle création / suppression contournerait les plafonds. Purge après 24 h.
--    status : sending → sent | failed
-- =============================================================================
create table if not exists app.invitation_mails (
  id               uuid primary key default gen_random_uuid(),
  invitation_id    uuid not null,
  family_id        uuid not null,
  email_hash       text not null,
  status           text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  request_id       bigint,
  requested_at     timestamptz,
  provider_status  integer,
  -- Un mot court (« timeout », « auth_535 »…), jamais un texte libre.
  last_error       text check (last_error is null or last_error ~ '^[a-z0-9_]{1,40}$'),
  created_at       timestamptz not null default now(),
  sent_at          timestamptz
);
create index if not exists idx_invitation_mails_invitation on app.invitation_mails (invitation_id, created_at desc);
create index if not exists idx_invitation_mails_address    on app.invitation_mails (email_hash, created_at);
create index if not exists idx_invitation_mails_family     on app.invitation_mails (family_id, created_at);
create index if not exists idx_invitation_mails_created    on app.invitation_mails (created_at);
alter table app.invitation_mails enable row level security;
revoke all on table app.invitation_mails from public, anon, authenticated;
comment on table app.invitation_mails is
  '0110 : suivi des e-mails d''invitation (un par invitation postée) : état de l''envoi, empreinte de l''adresse pour le plafond. Ni code ni adresse en clair. Purge après 24 h.';

insert into app.retention_rules (name, relation, ts_expr, keep, condition, note) values
  ('invitation_mails', 'app.invitation_mails', 'created_at', interval '1 day', null,
   'Suivi des e-mails d''invitation (0110) : 24 heures (durée de l''invitation et du plafond).')
on conflict (name) do update
  set relation = excluded.relation, ts_expr = excluded.ts_expr, keep = excluded.keep,
      condition = excluded.condition, note = excluded.note;

-- =============================================================================
-- 3) Outils (privés)
-- =============================================================================
-- Empreinte d'une adresse (plafond par adresse, toutes familles confondues).
create or replace function app.invite_mail_address_hash(p_email text)
returns text
language sql immutable set search_path = ''
as $$
  select encode(extensions.digest('invite-mail:' || lower(btrim(coalesce(p_email, ''))), 'sha256'), 'hex');
$$;
revoke execute on function app.invite_mail_address_hash(text) from public, anon, authenticated;

-- Un e-mail partirait-il ? (fonction configurée, secrets de la boîte d'envoi présents, pg_net)
create or replace function app.invite_mail_ready()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select c.enabled and c.function_url is not null and c.app_url is not null and c.smtp_ready
                     from app.invite_mail_config c where c.id), false)
     and to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null;
$$;
revoke execute on function app.invite_mail_ready() from public, anon, authenticated;

-- Requête signée (pg_net). Rend l'identifiant pg_net.
create or replace function app.invite_mail_post(p_id uuid, p_kind text, p_to text, p_payload text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  cfg   app.invite_mail_config%rowtype;
  v_ts  bigint := floor(extract(epoch from clock_timestamp()))::bigint;
  v_sig text;
begin
  select * into cfg from app.invite_mail_config where id;
  v_sig := encode(extensions.hmac(
             concat_ws(E'\n', 'invite-mail-v1', v_ts::text, p_id::text, p_kind, p_to, p_payload),
             cfg.hmac_secret, 'sha256'), 'hex');
  return net.http_post(
    url := cfg.function_url,
    body := jsonb_build_object('v', 1, 'ts', v_ts, 'id', p_id, 'kind', p_kind, 'to', p_to,
                               'payload', p_payload, 'sig', v_sig),
    params := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json'),
    -- La fonction se donne 10 s pour parler à la boîte d'envoi.
    timeout_milliseconds := 15000);
end;
$$;
revoke execute on function app.invite_mail_post(uuid, text, text, text) from public, anon, authenticated;

-- Sonde : la fonction dit si elle a les secrets de la boîte d'envoi (sans la contacter).
-- Appelée à la configuration, puis à chaque invitation : au plus une sonde par minute
-- tant que la fonction n'est pas prête, une toutes les 10 minutes ensuite.
create or replace function app.invite_mail_probe()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  cfg app.invite_mail_config%rowtype;
  x   record;
  v   jsonb;
begin
  select * into cfg from app.invite_mail_config where id for update;
  if not found then return; end if;
  -- Réponse de la sonde précédente.
  if cfg.probe_request_id is not null then
    select * into x from app.relay_response(cfg.probe_request_id, cfg.probe_requested_at);
    if found then
      begin
        v := case when x.status_code = 200 then x.content::jsonb end;
      exception when others then v := null;
      end;
      if v ->> 'outcome' = 'status' then
        update app.invite_mail_config
           set smtp_ready = coalesce(v -> 'smtp' = 'true'::jsonb, false),
               probed_at = now(), probe_request_id = null, probe_error = null
         where id;
      else
        update app.invite_mail_config
           set probe_request_id = null, probed_at = now(),
               probe_error = left(coalesce(x.error_msg, 'http_' || coalesce(x.status_code::text, '?')), 120)
         where id;
      end if;
      select * into cfg from app.invite_mail_config where id;
    elsif cfg.probe_requested_at > now() - interval '45 seconds' then
      return;                                       -- réponse attendue
    end if;
  end if;
  if not cfg.enabled or cfg.function_url is null
     or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    update app.invite_mail_config set smtp_ready = false where id and smtp_ready;
    return;
  end if;
  if cfg.probed_at is null or cfg.probe_error is not null
     or cfg.probed_at < now() - interval '10 minutes'
     or (not cfg.smtp_ready and cfg.probed_at < now() - interval '1 minute') then
    update app.invite_mail_config
       set probe_request_id = app.invite_mail_post(gen_random_uuid(), 'status', '', '{}'),
           probe_requested_at = clock_timestamp()
     where id;
  end if;
end;
$$;
revoke execute on function app.invite_mail_probe() from public, anon, authenticated;

-- Poste l'e-mail d'une invitation qui vient d'être créée. Rend { "status": … } :
--   queued          posté, réponse attendue (public.family_invite_mail_status) ;
--   not_configured  rien n'est prêt : rien n'est posté, rien n'est écrit ;
--   capped          plafond atteint : rien n'est posté ;
--   unavailable     invitation ou code inattendus : rien n'est posté.
-- Le code en clair n'existe que dans la requête postée.
create or replace function app.invite_mail_send(p_invitation uuid, p_code text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  cfg       app.invite_mail_config%rowtype;
  inv       public.family_invitations%rowtype;
  v_inviter text;
  v_hash    text;
  v_id      uuid := gen_random_uuid();
  v_req     bigint;
begin
  begin
    perform app.invite_mail_probe();
  exception when others then
    perform app.alert_log_error('invite_mail_probe', sqlstate, 'sonde de la fonction invite-mail');
  end;
  if not app.invite_mail_ready() then
    return jsonb_build_object('status', 'not_configured');
  end if;
  select * into cfg from app.invite_mail_config where id;
  select * into inv from public.family_invitations i where i.id = p_invitation;
  if not found or inv.consumed_at is not null or inv.revoked_at is not null or inv.expires_at <= now()
     or coalesce(p_code, '') !~ '^[0-9A-HJKMNP-TV-Z]{10}$' then
    return jsonb_build_object('status', 'unavailable');
  end if;

  v_hash := app.invite_mail_address_hash(inv.email);
  -- Sérialise les envois (plafonds exacts, même en parallèle).
  perform pg_advisory_xact_lock(hashtextextended('cp.invite_mail', 0));
  if (select count(*) from app.invitation_mails m
       where m.email_hash = v_hash and m.created_at > now() - interval '24 hours') >= cfg.address_daily_cap
     or (select count(*) from app.invitation_mails m
          where m.family_id = inv.family_id and m.created_at > now() - interval '24 hours') >= cfg.family_daily_cap
     or (select count(*) from app.invitation_mails m
          where m.created_at > now() - interval '24 hours') >= cfg.project_daily_cap then
    return jsonb_build_object('status', 'capped');
  end if;

  -- Qui invite : son nom affiché dans CETTE famille, à défaut son adresse.
  select coalesce(nullif(btrim(m.display_name), ''), u.email) into v_inviter
    from auth.users u
    left join public.memberships m on m.user_id = u.id and m.family_id = inv.family_id
   where u.id = inv.created_by;

  insert into app.invitation_mails (id, invitation_id, family_id, email_hash)
  values (v_id, inv.id, inv.family_id, v_hash);
  -- L'échéance est écrite à l'heure de Paris : le texte de la fonction le dit.
  v_req := app.invite_mail_post(v_id, 'invite', inv.email, jsonb_build_object(
             'v', 1, 'lang', 'fr', 'inviter', coalesce(v_inviter, ''), 'code', p_code,
             'app_url', cfg.app_url,
             'expires', to_char(inv.expires_at at time zone 'Europe/Paris', 'DD/MM/YYYY "à" HH24:MI'))::text);
  update app.invitation_mails set request_id = v_req, requested_at = clock_timestamp() where id = v_id;
  return jsonb_build_object('status', 'queued');
end;
$$;
revoke execute on function app.invite_mail_send(uuid, text) from public, anon, authenticated;

-- Lit les réponses pg_net des envois en cours. Pas de reprise automatique : un envoi
-- raté est « failed », l'application parent montre ses boutons de secours et le parent
-- peut renvoyer (nouvelle invitation, nouveau code).
create or replace function app.invite_mail_collect(p_invitation uuid default null)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r     record;
  x     record;
  v     jsonb;
  v_err text;
  n     integer := 0;
begin
  for r in
    select m.id, m.request_id, m.requested_at
      from app.invitation_mails m
     where m.status = 'sending' and (p_invitation is null or m.invitation_id = p_invitation)
     for update skip locked
  loop
    select * into x from app.relay_response(r.request_id, r.requested_at);
    if found then
      begin
        v := case when x.status_code = 200 then x.content::jsonb end;
      exception when others then v := null;
      end;
      if v ->> 'outcome' = 'sent' then
        update app.invitation_mails
           set status = 'sent', sent_at = now(), last_error = null,
               provider_status = case when (v ->> 'provider_status') ~ '^[0-9]{3}$' then (v ->> 'provider_status')::integer end
         where id = r.id;
      else
        v_err := case when coalesce(x.timed_out, false) then 'timeout'
                      when v is null then 'http_' || coalesce(x.status_code::text, 'error')
                      else coalesce(nullif(v ->> 'error', ''), nullif(v ->> 'outcome', ''), 'failed') end;
        update app.invitation_mails
           set status = 'failed',
               last_error = case when v_err ~ '^[a-z0-9_]{1,40}$' then v_err else 'failed' end,
               provider_status = case when (v ->> 'provider_status') ~ '^[0-9]{3}$' then (v ->> 'provider_status')::integer end
         where id = r.id;
      end if;
      n := n + 1;
    elsif r.requested_at is null or r.requested_at < now() - interval '45 seconds' then
      update app.invitation_mails set status = 'failed', last_error = 'no_response' where id = r.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;
revoke execute on function app.invite_mail_collect(uuid) from public, anon, authenticated;

-- =============================================================================
-- 4) family_invite_create — MÊME signature, mêmes erreurs, mêmes droits (0046).
--    Corps de 0046 à l'identique, plus l'e-mail : la réponse porte un champ de plus,
--    "mail": { "status": "queued" | "not_configured" | "capped" | "unavailable" }.
--    L'e-mail ne peut JAMAIS empêcher l'invitation : une erreur de ce côté est
--    isolée, et le parent garde ses boutons de secours.
-- =============================================================================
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
  v_mail     jsonb;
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

  -- 0110 : l'e-mail part tout seul si tout est prêt. Jamais d'erreur vers l'appelant,
  -- et jamais le message d'erreur dans le journal technique (il ne doit rien citer).
  begin
    v_mail := app.invite_mail_send(v_id, v_code);
  exception when others then
    perform app.alert_log_error('invite_mail_send', sqlstate, 'e-mail d''invitation non posté');
    v_mail := jsonb_build_object('status', 'unavailable');
  end;

  return jsonb_build_object('invitation_id', v_id, 'code', v_code,
                            'code_display', left(v_code, 5) || '-' || right(v_code, 5),
                            'expires_at', v_expires, 'role', v_role, 'email', v_email,
                            'mail', v_mail);
end;
$$;
revoke execute on function public.family_invite_create(uuid, text, text) from public, anon;
grant  execute on function public.family_invite_create(uuid, text, text) to authenticated;

-- =============================================================================
-- 5) family_invite_mail_status — l'application parent demande si l'e-mail est parti.
--    Propriétaire seulement (comme la création et l'annulation). Rend :
--      { "status": "none" }                     aucun e-mail posté pour cette invitation ;
--      { "status": "queued" }                   posté, réponse attendue ;
--      { "status": "sent", "sent_at": … }       accepté par la boîte d'envoi ;
--      { "status": "failed" }                   non envoyé (boutons de secours).
--    Jamais la raison technique, ni l'adresse, ni le code.
-- =============================================================================
create or replace function public.family_invite_mail_status(p_invitation_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_family uuid;
  m        record;
begin
  perform app.assert_adult();
  select i.family_id into v_family from public.family_invitations i where i.id = p_invitation_id;
  if v_family is null or app.my_role_in(v_family) is distinct from 'owner' then
    raise exception 'owner_required' using errcode = '42501';
  end if;
  begin
    perform app.invite_mail_collect(p_invitation_id);
  exception when others then
    perform app.alert_log_error('invite_mail_collect', sqlstate, 'lecture de la réponse de invite-mail');
  end;
  select x.status, x.sent_at into m
    from app.invitation_mails x
   where x.invitation_id = p_invitation_id
   order by x.created_at desc limit 1;
  if not found then
    return jsonb_build_object('status', 'none');
  end if;
  if m.status = 'sent' then
    return jsonb_build_object('status', 'sent', 'sent_at', m.sent_at);
  end if;
  return jsonb_build_object('status', case m.status when 'sending' then 'queued' else 'failed' end);
end;
$$;
revoke execute on function public.family_invite_mail_status(uuid) from public, anon;
grant  execute on function public.family_invite_mail_status(uuid) to authenticated;

-- =============================================================================
-- 6) Mise en service (SQL Editor — SETUP.md, « E-mail d'invitation automatique »)
-- =============================================================================
create or replace function app.invite_mail_configure(p_function_url text, p_app_url text, p_enabled boolean default true)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if p_function_url is null or p_function_url !~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/[A-Za-z0-9._~/-]*$' then
    raise exception 'invite_mail_configure : adresse de la fonction invalide (https://… attendu)';
  end if;
  if p_app_url is null or p_app_url !~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/[A-Za-z0-9._~/-]*$' then
    raise exception 'invite_mail_configure : adresse de l''application parent invalide (https://… attendu, sans « # » ni « ? »)';
  end if;
  update app.invite_mail_config
     set function_url = p_function_url, app_url = p_app_url, enabled = coalesce(p_enabled, true),
         smtp_ready = false, probed_at = null, probe_request_id = null, probe_requested_at = null,
         probe_error = null, updated_at = now()
   where id;
  perform app.invite_mail_probe();
  return jsonb_build_object('configured', true);
end;
$$;
revoke execute on function app.invite_mail_configure(text, text, boolean) from public, anon, authenticated;

-- Rotation du secret partagé : renvoie le NOUVEAU secret, à poser aussitôt dans
-- INVITE_HMAC_SECRET (entre-temps les e-mails ne partent pas : boutons de secours).
create or replace function app.invite_mail_rotate_secret()
returns text
language plpgsql security definer set search_path = ''
as $$
declare v text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  update app.invite_mail_config set hmac_secret = v, updated_at = now() where id;
  return v;
end;
$$;
revoke execute on function app.invite_mail_rotate_secret() from public, anon, authenticated;
