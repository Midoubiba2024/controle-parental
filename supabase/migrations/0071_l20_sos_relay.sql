-- =============================================================================
-- LOT 20 — SOS enrichi (2/3) : RELAIS du SOS vers le téléphone du parent —
-- SMS et WhatsApp (#35), numéros des parents (vérifiés), numéro de l'enfant
-- (bouton « Appeler <prénom> » de la console), contacts « Appeler papa / maman »
-- de l'appareil.
--
-- ARCHITECTURE (même modèle que push-send, LOT 14, 0042)
--   base ──(pg_net, requête signée HMAC)──▶ Edge Function `sos-relay` ──▶ prestataire
--        ◀──(réponse lue dans net._http_response)──                    (Twilio)
--   * La requête contient TOUT : canal, numéro, type de message et variables du
--     texte. La fonction n'a AUCUN accès à la base, aucune clé Supabase (jamais de
--     service_role) ; identifiants du prestataire en secrets d'Edge Function.
--   * Chaîne signée (HMAC-SHA256, secret app.relay_config.hmac_secret =
--     RELAY_HMAC_SECRET de la fonction), champs séparés par un saut de ligne :
--       v1 \n ts \n id \n channel \n to \n kind \n payload
--   * La fonction répond 200 + {"outcome": "sent" | "retry" | "rejected" |
--     "not_configured"} ; pour une sonde d'état (channel = "status") :
--     {"outcome": "status", "sms": bool, "whatsapp": bool}. Sans secrets, un canal
--     est « pas encore configuré » : rien ne part, la console le dit.
--   * File app.sos_relay_outbox : chaque envoi y est écrit AVANT d'être tenté,
--     repris avec délai croissant (app.relay_tick, tâche planifiée 0072).
--
-- CONTENU (texte dans le catalogue de la fonction) : prénom, heure, lien vers la
-- fiche du SOS dans la console (connexion requise), message de l'enfant. JAMAIS
-- la position en clair, jamais de photo (écran verrouillé).
--
-- PLAFONDS anti-dérapage de coût, par famille et par canal (app.relay_config) :
--   10 messages par épisode SOS, 30 par 24 h glissantes ; le PREMIER message d'un
--   SOS garde une réserve de 10 au-delà du plafond quotidien (un vrai SOS après une
--   rafale passe encore). Un envoi plafonné est visible (« capped »).
--
-- NUMÉROS : format international (E.164). Un numéro ne reçoit SMS / WhatsApp
-- qu'une fois VÉRIFIÉ par un code reçu dessus (une faute de frappe enverrait le
-- prénom et le message de l'enfant à un inconnu). L'affichage au bouton « Appeler »
-- de l'enfant n'exige pas de vérification (l'enfant voit le numéro et compose).
--
-- ADDITIF, IDEMPOTENT. Dépend de 0040–0043 et 0070.
-- =============================================================================

do $$
begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net non activée par la migration (%). À activer depuis le tableau de bord.', sqlerrm;
end $$;

-- =============================================================================
-- 1) Configuration (ligne unique, PRIVÉE).
-- =============================================================================
create table if not exists app.relay_config (
  id                   boolean primary key default true check (id),
  hmac_secret          text not null check (char_length(hmac_secret) >= 32),
  -- https en production (app.relay_configure) ; http accepté pour la pile locale
  -- d'essai (téléphone virtuel), posé directement par le superutilisateur.
  function_url         text check (function_url is null or function_url ~ '^https?://[^\s]+$'),
  enabled              boolean not null default true,
  -- Lien placé dans les messages : console parent (GitHub Pages en production).
  console_url          text check (console_url is null or console_url ~ '^https?://[^\s]+$'),
  time_zone            text not null default 'Europe/Paris',
  -- Ce que la fonction déclare savoir envoyer (sonde signée, app.relay_probe).
  sms_ready            boolean not null default false,
  whatsapp_ready       boolean not null default false,
  probed_at            timestamptz,
  probe_request_id     bigint,
  probe_requested_at   timestamptz,
  probe_error          text,
  -- Indicatifs autorisés pour un numéro de parent : France métropolitaine et régions
  -- d'outre-mer (+262 Réunion / Mayotte, +590, +594, +596), autres pays de l'UE ;
  -- jamais un pays tiers (+269 Comores, +687 Nouvelle-Calédonie, +689 Polynésie : hors
  -- UE). Réglable par le propriétaire — évite aussi les numéros internationaux surtaxés.
  allowed_prefixes     text[] not null default array[
    '+33', '+262', '+590', '+594', '+596',
    '+30', '+31', '+32', '+34', '+351', '+352', '+353', '+356', '+357', '+358', '+359',
    '+36', '+370', '+371', '+372', '+385', '+386', '+39', '+40', '+420', '+421',
    '+43', '+45', '+46', '+48', '+49'],
  -- Numéros français à tarification spéciale (08…) : jamais.
  denied_prefixes      text[] not null default array['+338'],
  -- Coupe-circuit de coût : codes de vérification envoyés par tout le projet en 24 h.
  codes_daily_cap      integer not null default 30 check (codes_daily_cap between 1 and 1000),
  episode_cap          integer not null default 10 check (episode_cap between 1 and 100),
  daily_cap            integer not null default 30 check (daily_cap between 1 and 500),
  sos_reserve          integer not null default 10 check (sos_reserve between 0 and 100),
  -- Coût INDICATIF affiché dans la console (centimes d'euro par message).
  sms_cost_cents       numeric(6,2) not null default 8 check (sms_cost_cents >= 0),
  whatsapp_cost_cents  numeric(6,2) not null default 6 check (whatsapp_cost_cents >= 0),
  updated_at           timestamptz not null default now()
);
alter table app.relay_config add column if not exists allowed_prefixes text[] not null default array[
    '+33', '+262', '+590', '+594', '+596',
    '+30', '+31', '+32', '+34', '+351', '+352', '+353', '+356', '+357', '+358', '+359',
    '+36', '+370', '+371', '+372', '+385', '+386', '+39', '+40', '+420', '+421',
    '+43', '+45', '+46', '+48', '+49'];
-- Version de travail antérieure (jamais en production) : indicatifs hors UE retirés.
update app.relay_config
   set allowed_prefixes = array(select x from unnest(allowed_prefixes) x where x not in ('+269', '+687', '+689'))
 where allowed_prefixes && array['+269', '+687', '+689'];
alter table app.relay_config add column if not exists denied_prefixes text[] not null default array['+338'];
alter table app.relay_config add column if not exists codes_daily_cap integer not null default 30;
alter table app.relay_config enable row level security;
revoke all on table app.relay_config from public, anon, authenticated;
insert into app.relay_config (id, hmac_secret)
values (true, encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (id) do nothing;

-- =============================================================================
-- 2) Numéros des parents. Lecture : le titulaire. Écriture : RPC uniquement
--    (la vérification ne peut pas être posée par un client).
-- =============================================================================
create table if not exists public.parent_phones (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade,
  phone             text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  -- Nom affiché sur le bouton de l'enfant (« Papa », « Maman »…).
  label             text not null check (char_length(label) between 1 and 30),
  verified_at       timestamptz,
  -- Rien d'activé par défaut : parent_phone_add active le SMS seulement si les textes en
  -- vigueur sont acceptés (app.relay_terms_ok).
  sms_enabled       boolean not null default false,
  whatsapp_enabled  boolean not null default false,
  show_to_child     boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (user_id, phone)
);
-- Version de travail antérieure : SMS activé par défaut ; plus maintenant.
alter table public.parent_phones alter column sms_enabled set default false;
create index if not exists idx_parent_phones_user on public.parent_phones (user_id);
create or replace trigger trg_parent_phones_touch before update on public.parent_phones
  for each row execute function app.touch_updated_at();
alter table public.parent_phones enable row level security;
do $$ begin
  create policy parent_phones_select on public.parent_phones
    for select to authenticated using (user_id = (select auth.uid()) and not app.jwt_is_anonymous());
exception when duplicate_object then null; end $$;
revoke all on public.parent_phones from anon, authenticated;
grant select on public.parent_phones to authenticated;

-- Codes de vérification (PRIVÉ) : EMPREINTE seulement. Le code en clair ne vit que
-- dans la charge utile de son envoi (app.sos_relay_outbox.secret_payload), effacée
-- dès que l'envoi est terminé (accepté, refusé ou périmé).
create table if not exists app.phone_verifications (
  phone_id      uuid primary key references public.parent_phones (id) on delete cascade,
  code_hash     text not null,
  expires_at    timestamptz not null,
  attempts      integer not null default 0,
  created_at    timestamptz not null default now()
);
alter table app.phone_verifications drop column if exists pending_code;
alter table app.phone_verifications enable row level security;
revoke all on table app.phone_verifications from public, anon, authenticated;

-- Essais d'envoi de codes et de messages d'essai (PRIVÉ). Volontairement SANS clé
-- étrangère : supprimer un numéro ou un compte n'efface pas les essais, sinon une
-- boucle ajout / suppression contournerait les plafonds (envoi de SMS à n'importe
-- quel numéro aux frais de la famille). Purge après 24 h (app.retention_rules, 0072).
create table if not exists app.relay_attempts (
  id            bigint generated always as identity primary key,
  kind          text not null check (kind in ('code', 'test')),
  user_id       uuid not null,
  family_ids    uuid[] not null default '{}',
  phone_hash    text not null,
  attempted_at  timestamptz not null default now()
);
create index if not exists idx_relay_attempts_user  on app.relay_attempts (user_id, attempted_at);
create index if not exists idx_relay_attempts_phone on app.relay_attempts (phone_hash, attempted_at);
create index if not exists idx_relay_attempts_time  on app.relay_attempts (kind, attempted_at);
alter table app.relay_attempts enable row level security;
revoke all on table app.relay_attempts from public, anon, authenticated;

-- Indicatif autorisé ?
create or replace function app.relay_phone_allowed(p_phone text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_phone ~ '^\+[1-9][0-9]{7,14}$'
     and exists (select 1 from app.relay_config c, unnest(c.allowed_prefixes) a where c.id and left(p_phone, char_length(a)) = a)
     and not exists (select 1 from app.relay_config c, unnest(c.denied_prefixes) d where c.id and left(p_phone, char_length(d)) = d);
$$;
revoke execute on function app.relay_phone_allowed(text) from public, anon, authenticated;

-- =============================================================================
-- 3) Numéro du téléphone de l'enfant (bouton « Appeler <prénom> » de la console).
--    Adultes de la famille uniquement ; l'enfant le lit aussi (transparence).
-- =============================================================================
create table if not exists public.child_phones (
  child_id    uuid primary key references public.children (id) on delete cascade,
  family_id   uuid not null references public.families (id) on delete cascade,
  phone       text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  updated_at  timestamptz not null default now()
);
create index if not exists idx_child_phones_family on public.child_phones (family_id);
create or replace trigger trg_child_phones_touch before update on public.child_phones
  for each row execute function app.touch_updated_at();
alter table public.child_phones enable row level security;
do $$ begin
  create policy child_phones_select on public.child_phones
    for select to authenticated
    using (app.is_parent_of(family_id) or coalesce(child_id = app.current_child_id(), false));
exception when duplicate_object then null; end $$;
do $$ begin
  create policy child_phones_write on public.child_phones
    for all to authenticated
    using (app.is_parent_of(family_id) and not app.jwt_is_anonymous())
    with check (app.is_parent_of(family_id) and not app.jwt_is_anonymous()
                and family_id = (select c.family_id from public.children c where c.id = child_id));
exception when duplicate_object then null; end $$;
revoke all on public.child_phones from anon, authenticated;
grant select, insert, update, delete on public.child_phones to authenticated;
-- Journal (LOT 15, K3) : numéro de l'enfant enregistré ou retiré par un adulte —
-- jamais le numéro lui-même.
create or replace function app.child_phones_audit()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare r public.child_phones%rowtype;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_op = 'UPDATE' and new.phone = old.phone then return null; end if;
  -- Effacement en cascade (enfant, famille) : pas de trace vers une ligne disparue.
  if tg_op = 'DELETE' and not exists (select 1 from public.children c where c.id = r.child_id) then return null; end if;
  perform app.audit(r.family_id, case when tg_op = 'DELETE' then 'child_phone.removed' else 'child_phone.set' end,
                    r.child_id, 'child_phones', r.child_id, '{}'::jsonb);
  return null;
exception when others then
  perform app.alert_log_error('child_phones_audit', sqlstate, sqlerrm);
  return null;
end;
$$;
revoke execute on function app.child_phones_audit() from public, anon, authenticated;
create or replace trigger trg_child_phones_audit
  after insert or update or delete on public.child_phones
  for each row execute function app.child_phones_audit();

-- =============================================================================
-- 4) File d'envoi (PRIVÉE).
--    kind : sos (SOS déclenché) | update (message ajouté) | ended (SOS terminé)
--           | test (« Envoyer un test ») | code (code de vérification)
--    status : pending → sending → sent | failed | expired ; capped (plafond) ;
--             skipped (destinataire ou canal devenu invalide)
-- =============================================================================
create table if not exists app.sos_relay_outbox (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null check (kind in ('sos', 'update', 'ended', 'test', 'code')),
  channel          text not null check (channel in ('sms', 'whatsapp')),
  family_id        uuid references public.families (id) on delete cascade,
  sos_id           uuid references public.sos_events (id) on delete cascade,
  user_id          uuid not null references auth.users (id) on delete cascade,
  phone_id         uuid not null references public.parent_phones (id) on delete cascade,
  status           text not null default 'pending'
                     check (status in ('pending', 'sending', 'sent', 'failed', 'expired', 'capped', 'skipped')),
  attempts         integer not null default 0,
  max_attempts     integer not null default 6 check (max_attempts between 1 and 30),
  next_attempt_at  timestamptz not null default now(),
  expires_at       timestamptz not null default now() + interval '2 hours',
  request_id       bigint,
  requested_at     timestamptz,
  provider_status  integer,
  provider_ref     text,
  last_error       text,
  created_at       timestamptz not null default now(),
  sent_at          timestamptz,
  constraint sos_relay_outbox_family_kinds check (kind in ('test', 'code') or (family_id is not null and sos_id is not null))
);
-- Charge utile d'un code de vérification : seule place où le code existe en clair,
-- effacée dès que l'envoi est terminé (déclencheur ci-dessous).
alter table app.sos_relay_outbox add column if not exists secret_payload jsonb;
create or replace function app.relay_outbox_forget_secret()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.status not in ('pending', 'sending') then new.secret_payload := null; end if;
  return new;
end;
$$;
revoke execute on function app.relay_outbox_forget_secret() from public, anon, authenticated;
create or replace trigger trg_relay_outbox_forget_secret
  before insert or update of status on app.sos_relay_outbox
  for each row execute function app.relay_outbox_forget_secret();
create index if not exists idx_relay_outbox_due     on app.sos_relay_outbox (next_attempt_at) where status = 'pending';
create index if not exists idx_relay_outbox_sending on app.sos_relay_outbox (requested_at) where status = 'sending';
create index if not exists idx_relay_outbox_sos     on app.sos_relay_outbox (sos_id);
create index if not exists idx_relay_outbox_family  on app.sos_relay_outbox (family_id, channel, created_at desc);
create index if not exists idx_relay_outbox_user    on app.sos_relay_outbox (user_id, created_at desc);
create index if not exists idx_relay_outbox_phone   on app.sos_relay_outbox (phone_id);
alter table app.sos_relay_outbox enable row level security;
revoke all on table app.sos_relay_outbox from public, anon, authenticated;

-- =============================================================================
-- 5) Outils
-- =============================================================================
create or replace function app.relay_channel_ready(p_channel text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select c.enabled and c.function_url is not null
                          and case p_channel when 'sms' then c.sms_ready when 'whatsapp' then c.whatsapp_ready else false end
                     from app.relay_config c where c.id), false)
     and to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null;
$$;
revoke execute on function app.relay_channel_ready(text) from public, anon, authenticated;

-- Adulte (owner / parent / guardian, compte non anonyme) de la famille ?
create or replace function app.is_family_adult(p_family uuid, p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.memberships m
                   join auth.users u on u.id = m.user_id and u.is_anonymous is not true
                  where m.family_id = p_family and m.user_id = p_user
                    and m.role in ('owner', 'parent', 'guardian'));
$$;
revoke execute on function app.is_family_adult(uuid, uuid) from public, anon, authenticated;

-- Messages de la famille partis ou en cours sur ce canal (plafonds).
create or replace function app.relay_counted(p_family uuid, p_channel text, p_sos uuid, p_since timestamptz)
returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::integer from app.sos_relay_outbox o
   where o.family_id = p_family and o.channel = p_channel
     and o.kind in ('sos', 'update', 'ended')
     and o.status in ('pending', 'sending', 'sent')
     and (p_sos is null or o.sos_id = p_sos)
     and (p_since is null or o.created_at > p_since);
$$;
revoke execute on function app.relay_counted(uuid, text, uuid, timestamptz) from public, anon, authenticated;

-- =============================================================================
-- 6) Mise en file d'un message de SOS vers chaque numéro vérifié des adultes de
--    la famille, sur chaque canal activé et configuré. Jamais d'exception vers
--    l'appelant (un SOS doit toujours s'enregistrer).
-- =============================================================================
-- Tous les enfants des familles où ce compte est adulte ont-ils l'attestation du
-- parent sur les textes en vigueur ? (activation des canaux SMS / WhatsApp)
create or replace function app.relay_terms_ok(p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not exists (
    select 1 from public.memberships m
      join public.children c on c.family_id = m.family_id
     where m.user_id = p_user and m.role in ('owner', 'parent', 'guardian')
       -- Enfants encore supervisés seulement (la console ne propose plus l'attestation
       -- après la fin de la supervision, à 18 ans) ; aucun enfant actif : rien ne bloque.
       and c.supervision_ended_at is null
       and not app.has_parental_attestation(c.id));
$$;
revoke execute on function app.relay_terms_ok(uuid) from public, anon, authenticated;

-- UNE seule vérité : un SMS / WhatsApp partirait-il pour un SOS de cet enfant sur ce
-- canal ? (textes en vigueur attestés pour l'enfant + canal configuré et prêt). Utilisé
-- par relay_enqueue (envoi), sos_call_contacts (ce que lit l'enfant) et
-- sos_delivery_state (« prévenus »).
create or replace function app.relay_child_channel_ok(p_child uuid, p_channel text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.relay_channel_ready(p_channel) and app.has_parental_attestation(p_child);
$$;
revoke execute on function app.relay_child_channel_ok(uuid, text) from public, anon, authenticated;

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
  -- enfant (ils décrivent ces envois, le prestataire et le transfert hors UE) — vérifié
  -- par canal avec app.relay_child_channel_ok ci-dessous. La notification et la console
  -- ne dépendent pas de cette condition.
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
    continue when not app.relay_child_channel_ok(s.child_id, r.channel);
    if p_kind = 'update' then
      -- Message ajouté : un envoi encore en attente vers ce numéro portera aussi ce
      -- texte (le contenu est composé au moment de l'envoi) — regroupement.
      continue when exists (select 1 from app.sos_relay_outbox o
                             where o.sos_id = p_sos and o.phone_id = r.phone_id and o.channel = r.channel
                               and o.kind in ('sos', 'update') and o.status = 'pending');
    elsif p_kind = 'ended' then
      -- « SOS terminé » seulement vers un numéro qui a reçu le SOS.
      continue when not exists (select 1 from app.sos_relay_outbox o
                                 where o.sos_id = p_sos and o.phone_id = r.phone_id and o.channel = r.channel
                                   and o.kind = 'sos' and o.status in ('sending', 'sent'));
      -- Le SOS encore en attente ne part plus : « terminé » le remplace. Un message
      -- de l'enfant en attente part quand même (il peut compter après la fin).
      update app.sos_relay_outbox set status = 'expired', last_error = 'sos_ended'
       where sos_id = p_sos and phone_id = r.phone_id and channel = r.channel
         and kind = 'sos' and status = 'pending';
    elsif p_kind = 'sos' then
      continue when exists (select 1 from app.sos_relay_outbox o
                             where o.sos_id = p_sos and o.phone_id = r.phone_id and o.channel = r.channel and o.kind = 'sos');
    end if;

    v_cap := false;
    if app.relay_counted(s.family_id, r.channel, p_sos, null) >= cfg.episode_cap then
      v_cap := true; v_reason := 'episode_cap';
    elsif app.relay_counted(s.family_id, r.channel, null, now() - interval '24 hours')
          >= cfg.daily_cap + (case when p_kind = 'sos' then cfg.sos_reserve else 0 end) then
      v_cap := true; v_reason := 'daily_cap';
    end if;
    if v_cap then
      -- Une seule trace « plafonné » par numéro, canal et SOS.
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
            case when p_kind = 'sos' then 10 else 6 end,
            -- Message ajouté : 15 s de regroupement (l'enfant tape souvent plusieurs messages).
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

-- --- Déclencheurs -----------------------------------------------------------------
create or replace function app.relay_on_sos()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform app.relay_enqueue(new.id, 'sos');
  elsif new.status::text = 'resolved' and old.status::text <> 'resolved' then
    perform app.relay_enqueue(new.id, 'ended');
  end if;
  return null;
exception when others then
  perform app.alert_log_error('relay_on_sos', sqlstate, sqlerrm);
  return null;
end;
$$;
revoke execute on function app.relay_on_sos() from public, anon, authenticated;
create or replace trigger trg_relay_on_sos_insert
  after insert on public.sos_events
  for each row execute function app.relay_on_sos();
create or replace trigger trg_relay_on_sos_resolved
  after update of status on public.sos_events
  for each row when (old.status is distinct from new.status and new.status::text = 'resolved')
  execute function app.relay_on_sos();

create or replace function app.relay_on_sos_note()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform app.relay_enqueue(new.sos_id, 'update');
  return null;
exception when others then
  perform app.alert_log_error('relay_on_sos_note', sqlstate, sqlerrm);
  return null;
end;
$$;
revoke execute on function app.relay_on_sos_note() from public, anon, authenticated;
create or replace trigger trg_relay_on_sos_note
  after insert on public.sos_notes
  for each row execute function app.relay_on_sos_note();

-- =============================================================================
-- 7) Variables du message (le TEXTE est dans le catalogue de la fonction).
--    Jamais de position, jamais de photo.
-- =============================================================================
create or replace function app.relay_payload(p_outbox uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  o      app.sos_relay_outbox%rowtype;
  cfg    app.relay_config%rowtype;
  s      public.sos_events%rowtype;
  v_name text;
  v_link text;
  v_code text;
  v_photos integer := 0;
begin
  select * into o from app.sos_relay_outbox where id = p_outbox;
  select * into cfg from app.relay_config where id;
  if o.kind = 'code' then
    v_code := o.secret_payload ->> 'code';
    return jsonb_build_object('v', 1, 'lang', 'fr', 'kind', 'code', 'code', v_code);
  end if;
  if o.kind = 'test' then
    return jsonb_build_object('v', 1, 'lang', 'fr', 'kind', 'test',
                              'time', to_char(now() at time zone cfg.time_zone, 'HH24:MI'),
                              'link', coalesce(cfg.console_url, ''));
  end if;
  select * into s from public.sos_events where id = o.sos_id;
  select c.display_name into v_name from public.children c where c.id = s.child_id;
  -- Nombre de photos jointes (0073) : le message dit seulement « à voir dans la console ».
  if to_regprocedure('app.relay_payload_photos(uuid)') is not null then
    execute 'select app.relay_payload_photos($1)' into v_photos using p_outbox;
  end if;
  v_link := case when cfg.console_url is null then '' else
              cfg.console_url || case when position('?' in cfg.console_url) > 0 then '&' else '?' end
              || 'alert=sos&family=' || s.family_id::text || '&child=' || s.child_id::text || '&sos=' || s.id::text end;
  return jsonb_build_object(
    'v', 1, 'lang', 'fr', 'kind', o.kind,
    'child', left(coalesce(v_name, ''), 40),
    'time', to_char(s.started_at at time zone cfg.time_zone, 'HH24:MI'),
    'ended_time', case when s.ended_at is not null then to_char(s.ended_at at time zone cfg.time_zone, 'HH24:MI') end,
    'link', v_link,
    'photos', coalesce(v_photos, 0),
    -- Les 3 derniers messages de l'enfant (rapides : code ; libres : texte).
    'notes', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('q', x.quick_code, 't', x.body)) order by x.created_at)
                         from (select n.quick_code, n.body, n.created_at from public.sos_notes n
                                where n.sos_id = s.id order by n.created_at desc limit 3) x), '[]'::jsonb));
end;
$$;
revoke execute on function app.relay_payload(uuid) from public, anon, authenticated;

-- =============================================================================
-- 8) Envoi, reprise, lecture des réponses.
-- =============================================================================
create or replace function app.relay_mark_retry(p_id uuid, p_status integer, p_error text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare o app.sos_relay_outbox%rowtype;
begin
  select * into o from app.sos_relay_outbox where id = p_id for update;
  if not found then return; end if;
  if o.expires_at <= now() or o.attempts >= o.max_attempts then
    update app.sos_relay_outbox
       set status = case when o.expires_at <= now() then 'expired' else 'failed' end,
           provider_status = p_status, last_error = left(p_error, 200)
     where id = p_id;
  else
    update app.sos_relay_outbox
       set status = 'pending',
           next_attempt_at = now() + make_interval(secs => least(10 * power(2, greatest(o.attempts - 1, 0)), 300)),
           provider_status = p_status, last_error = left(p_error, 200)
     where id = p_id;
  end if;
end;
$$;
revoke execute on function app.relay_mark_retry(uuid, integer, text) from public, anon, authenticated;

-- Requête signée (pg_net). Rend l'identifiant pg_net.
create or replace function app.relay_post(p_id uuid, p_channel text, p_to text, p_kind text, p_payload text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  cfg   app.relay_config%rowtype;
  v_ts  bigint := floor(extract(epoch from clock_timestamp()))::bigint;
  v_sig text;
begin
  select * into cfg from app.relay_config where id;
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
  r     record;
  v_req bigint;
  n     integer := 0;
begin
  for r in
    select o.*, p.phone, p.verified_at, p.sms_enabled, p.whatsapp_enabled, p.user_id as phone_user
      from app.sos_relay_outbox o
      join public.parent_phones p on p.id = o.phone_id
     where o.status = 'pending' and o.next_attempt_at <= now()
       and (p_outbox is null or o.id = p_outbox)
       and (p_sos is null or o.sos_id = p_sos)
     order by (o.kind = 'sos') desc, o.created_at
     limit greatest(1, least(coalesce(p_limit, 50), 200))
     for update of o skip locked
  loop
    if r.expires_at <= now() then
      update app.sos_relay_outbox set status = 'expired', last_error = 'expired' where id = r.id;
      continue;
    end if;
    if not app.relay_channel_ready(r.channel) then
      continue;                                   -- reste en attente (configuration)
    end if;
    -- Destinataire revalidé à l'ENVOI : numéro toujours à lui, vérifié (sauf code),
    -- canal toujours voulu, toujours adulte de la famille.
    if r.phone_user <> r.user_id
       or not app.relay_phone_allowed(r.phone)
       or (r.kind <> 'code' and r.verified_at is null)
       or (r.kind in ('sos', 'update', 'ended', 'test')
           and not ((r.channel = 'sms' and r.sms_enabled) or (r.channel = 'whatsapp' and r.whatsapp_enabled) or r.kind = 'test'))
       or (r.family_id is not null and not app.is_family_adult(r.family_id, r.user_id)) then
      update app.sos_relay_outbox set status = 'skipped', last_error = 'recipient_changed' where id = r.id;
      continue;
    end if;
    -- Textes en vigueur toujours attestés pour l'enfant de ce SOS (même prédicat que la mise en file).
    if r.kind in ('sos', 'update', 'ended') and not exists (
         select 1 from public.sos_events s where s.id = r.sos_id and app.has_parental_attestation(s.child_id)) then
      update app.sos_relay_outbox set status = 'skipped', last_error = 'terms_required' where id = r.id;
      continue;
    end if;
    -- Un message ajouté à un SOS clos depuis plus de 30 min n'a plus d'objet.
    if r.kind = 'update' and exists (select 1 from public.sos_events s where s.id = r.sos_id
                                       and s.status::text = 'resolved' and s.ended_at < now() - interval '30 minutes') then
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

-- Réponse pg_net d'une requête (null si pas encore là).
create or replace function app.relay_response(p_request bigint, p_requested timestamptz)
returns table (status_code integer, content text, timed_out boolean, error_msg text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_request is null or to_regclass('net._http_response') is null then return; end if;
  return query execute
    'select status_code, content, timed_out, error_msg from net._http_response
      where id = $1 and created >= $2 - interval ''1 minute'' limit 1'
    using p_request, p_requested;
end;
$$;
revoke execute on function app.relay_response(bigint, timestamptz) from public, anon, authenticated;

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
    v_outcome := null; v_status := null; v_ref := null;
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
    exception when others then v_outcome := null;
    end;
    if v_outcome = 'sent' then
      update app.sos_relay_outbox
         set status = 'sent', sent_at = now(), provider_status = v_status, provider_ref = v_ref, last_error = null
       where id = r.id;
      -- État VRAI affiché à l'enfant : un message accepté par le prestataire fait
      -- sonner un téléphone de parent — « tes parents ont été prévenus ».
      if r.kind = 'sos' then
        begin
          update public.sos_events s set notified_at = now()
           where s.id = r.sos_id and s.notified_at is null and s.status::text <> 'resolved';
        exception when others then
          perform app.alert_log_error('relay_collect_notified', sqlstate, sqlerrm);
        end;
      end if;
    elsif v_outcome = 'rejected' then
      update app.sos_relay_outbox
         set status = 'failed', provider_status = v_status,
             last_error = left(coalesce((x.content::jsonb) ->> 'error', 'rejected'), 200)
       where id = r.id;
    elsif v_outcome = 'not_configured' then
      -- Secrets retirés : le canal n'est plus prêt (la sonde suivante le confirmera).
      update app.sos_relay_outbox set status = 'failed', last_error = 'not_configured' where id = r.id;
      update app.relay_config
         set sms_ready = case when r.channel = 'sms' then false else sms_ready end,
             whatsapp_ready = case when r.channel = 'whatsapp' then false else whatsapp_ready end
       where id;
    else
      perform app.relay_mark_retry(r.id, v_status, coalesce(v_outcome, 'bad_response'));
    end if;
  end loop;
  return n;
end;
$$;
revoke execute on function app.relay_collect(uuid, uuid) from public, anon, authenticated;

-- =============================================================================
-- 9) Sonde : la fonction dit quels canaux ont leurs secrets (sans rien envoyer).
-- =============================================================================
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
  -- Réponse de la sonde précédente.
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
      return;                                       -- réponse attendue
    end if;
  end if;
  if not cfg.enabled or cfg.function_url is null
     or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    update app.relay_config set sms_ready = false, whatsapp_ready = false where id;
    return;
  end if;
  -- Une sonde toutes les 10 min au plus (aucun coût : la fonction ne contacte pas le prestataire).
  if cfg.probed_at is null or cfg.probed_at < now() - interval '10 minutes' or cfg.probe_error is not null then
    update app.relay_config
       set probe_request_id = app.relay_post(gen_random_uuid(), 'status', '', 'status', '{}'),
           probe_requested_at = clock_timestamp()
     where id;
  end if;
end;
$$;
revoke execute on function app.relay_probe() from public, anon, authenticated;

-- Un tour complet (tâche planifiée, 0072).
create or replace function app.relay_tick()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_collected integer;
  v_expired   integer;
  v_sent      integer;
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
  return jsonb_build_object('collected', v_collected, 'expired', v_expired, 'dispatched', v_sent,
                            'sms', app.relay_channel_ready('sms'), 'whatsapp', app.relay_channel_ready('whatsapp'));
end;
$$;
revoke execute on function app.relay_tick() from public, anon, authenticated;

-- =============================================================================
-- 10) Configuration (propriétaire, SQL Editor — voir SETUP.md §relais)
-- =============================================================================
create or replace function app.relay_configure(p_function_url text, p_console_url text default null, p_enabled boolean default true)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if p_function_url is null or p_function_url !~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/[A-Za-z0-9._~/-]*$' then
    raise exception 'relay_configure : adresse de la fonction invalide (https://… attendu)';
  end if;
  if p_console_url is not null and p_console_url !~ '^https://[^\s]+$' then
    raise exception 'relay_configure : adresse de la console invalide (https://… attendu)';
  end if;
  update app.relay_config
     set function_url = p_function_url, console_url = coalesce(p_console_url, console_url),
         enabled = coalesce(p_enabled, true), probed_at = null, probe_request_id = null, updated_at = now()
   where id;
  perform app.relay_probe();
  return jsonb_build_object('configured', true);
end;
$$;
revoke execute on function app.relay_configure(text, text, boolean) from public, anon, authenticated;

-- Rotation du secret partagé : renvoie le NOUVEAU secret, à poser aussitôt dans
-- RELAY_HMAC_SECRET (les envois sont repris tant que les deux valeurs diffèrent).
create or replace function app.relay_rotate_secret()
returns text
language plpgsql security definer set search_path = ''
as $$
declare v text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  update app.relay_config set hmac_secret = v, updated_at = now() where id;
  return v;
end;
$$;
revoke execute on function app.relay_rotate_secret() from public, anon, authenticated;

-- =============================================================================
-- 11) RPC CONSOLE (compte parent uniquement)
-- =============================================================================

-- Canal par lequel partent les codes de vérification (SMS de préférence).
create or replace function app.relay_code_channel()
returns text
language sql stable security definer set search_path = ''
as $$
  select case when app.relay_channel_ready('sms') then 'sms'
              when app.relay_channel_ready('whatsapp') then 'whatsapp' end;
$$;
revoke execute on function app.relay_code_channel() from public, anon, authenticated;

-- Nouveau code (6 chiffres, 10 min, 5 essais). Plafonds comptés sur app.relay_attempts
-- (jamais effacée par cascade) : 5 codes par compte, 10 par famille et 3 par numéro de
-- destination en 24 h ; coupe-circuit de 30 codes en 24 h pour tout le projet.
create or replace function app.phone_send_code(p_phone uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p        public.parent_phones%rowtype;
  cfg      app.relay_config%rowtype;
  v_ch     text := app.relay_code_channel();
  v_code   text;
  v_hash   text;
  v_fams   uuid[];
begin
  select * into p from public.parent_phones where id = p_phone;
  select * into cfg from app.relay_config where id;
  if v_ch is null then return jsonb_build_object('error', 'not_configured'); end if;
  if not app.relay_phone_allowed(p.phone) then return jsonb_build_object('error', 'country_not_allowed'); end if;
  -- Aucun appel au prestataire avant l'acceptation des textes en vigueur.
  if not app.relay_terms_ok(p.user_id) then return jsonb_build_object('error', 'terms_required'); end if;
  v_hash := encode(extensions.digest(p.phone, 'sha256'), 'hex');
  select coalesce(array_agg(m.family_id), '{}') into v_fams
    from public.memberships m where m.user_id = p.user_id and m.role in ('owner', 'parent', 'guardian');
  -- Sérialise les demandes (plafonds exacts, même en parallèle).
  perform pg_advisory_xact_lock(hashtextextended('cp.relay_attempts', 0));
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
  return jsonb_build_object('code_sent', true, 'channel', v_ch);
end;
$$;
revoke execute on function app.phone_send_code(uuid) from public, anon, authenticated;

create or replace function public.parent_phone_add(p_phone text, p_label text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[\s.()-]', '', 'g');
  v_label text := nullif(btrim(left(regexp_replace(coalesce(p_label, ''), '[[:cntrl:]]', '', 'g'), 30)), '');
  v_id    uuid;
begin
  perform app.assert_adult();             -- compte adulte (double authentification si activée)
  if not app.is_adult_account() then return jsonb_build_object('error', 'forbidden'); end if;
  if v_phone !~ '^\+[1-9][0-9]{7,14}$' then return jsonb_build_object('error', 'invalid_phone'); end if;
  if not app.relay_phone_allowed(v_phone) then return jsonb_build_object('error', 'country_not_allowed'); end if;
  if v_label is null then return jsonb_build_object('error', 'invalid_label'); end if;
  if (select count(*) from public.parent_phones x where x.user_id = v_uid) >= 3 then
    return jsonb_build_object('error', 'too_many');
  end if;
  insert into public.parent_phones (user_id, phone, label, sms_enabled)
  values (v_uid, v_phone, v_label, app.relay_terms_ok(v_uid))
  on conflict (user_id, phone) do nothing
  returning id into v_id;
  if v_id is null then return jsonb_build_object('error', 'duplicate'); end if;
  return jsonb_build_object('id', v_id) || app.phone_send_code(v_id);
end;
$$;
revoke execute on function public.parent_phone_add(text, text) from public, anon;
grant execute on function public.parent_phone_add(text, text) to authenticated;

create or replace function public.parent_phone_send_code(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  perform app.assert_adult();             -- compte adulte (double authentification si activée)
  if not app.is_adult_account()
     or not exists (select 1 from public.parent_phones p where p.id = p_id and p.user_id = (select auth.uid())) then
    return jsonb_build_object('error', 'not_found');
  end if;
  if exists (select 1 from public.parent_phones p where p.id = p_id and p.verified_at is not null) then
    return jsonb_build_object('error', 'already_verified');
  end if;
  return app.phone_send_code(p_id);
end;
$$;
revoke execute on function public.parent_phone_send_code(uuid) from public, anon;
grant execute on function public.parent_phone_send_code(uuid) to authenticated;

create or replace function public.parent_phone_verify(p_id uuid, p_code text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v app.phone_verifications%rowtype;
begin
  perform app.assert_adult();             -- compte adulte (double authentification si activée)
  if not app.is_adult_account()
     or not exists (select 1 from public.parent_phones p where p.id = p_id and p.user_id = (select auth.uid())) then
    return jsonb_build_object('error', 'not_found');
  end if;
  select * into v from app.phone_verifications where phone_id = p_id for update;
  if not found or v.expires_at <= now() then return jsonb_build_object('error', 'expired'); end if;
  if v.attempts >= 5 then return jsonb_build_object('error', 'too_many_attempts'); end if;
  if coalesce(p_code, '') !~ '^[0-9]{6}$'
     or encode(extensions.digest(p_id::text || ':' || p_code, 'sha256'), 'hex') <> v.code_hash then
    update app.phone_verifications set attempts = attempts + 1 where phone_id = p_id;
    return jsonb_build_object('error', 'wrong_code', 'attempts_left', greatest(0, 4 - v.attempts));
  end if;
  update public.parent_phones set verified_at = now() where id = p_id;
  delete from app.phone_verifications where phone_id = p_id;
  return jsonb_build_object('verified', true);
end;
$$;
revoke execute on function public.parent_phone_verify(uuid, text) from public, anon;
grant execute on function public.parent_phone_verify(uuid, text) to authenticated;

create or replace function public.parent_phone_update(
  p_id uuid, p_label text default null, p_sms boolean default null,
  p_whatsapp boolean default null, p_show_to_child boolean default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_label text := nullif(btrim(left(regexp_replace(coalesce(p_label, ''), '[[:cntrl:]]', '', 'g'), 30)), '');
begin
  perform app.assert_adult();             -- compte adulte (double authentification si activée)
  if not app.is_adult_account() then return jsonb_build_object('error', 'forbidden'); end if;
  -- Activer un canal payant exige les textes en vigueur acceptés (Famille → attestation).
  if (p_sms is true or p_whatsapp is true) and not app.relay_terms_ok((select auth.uid())) then
    return jsonb_build_object('error', 'terms_required');
  end if;
  update public.parent_phones
     set label = coalesce(v_label, label),
         sms_enabled = coalesce(p_sms, sms_enabled),
         whatsapp_enabled = coalesce(p_whatsapp, whatsapp_enabled),
         show_to_child = coalesce(p_show_to_child, show_to_child)
   where id = p_id and user_id = (select auth.uid());
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke execute on function public.parent_phone_update(uuid, text, boolean, boolean, boolean) from public, anon;
grant execute on function public.parent_phone_update(uuid, text, boolean, boolean, boolean) to authenticated;

create or replace function public.parent_phone_delete(p_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  perform app.assert_adult();             -- compte adulte (double authentification si activée)
  if (select auth.uid()) is null then return false; end if;
  delete from public.parent_phones where id = p_id and user_id = (select auth.uid());
  get diagnostics n = row_count;
  return n > 0;
end;
$$;
revoke execute on function public.parent_phone_delete(uuid) from public, anon;
grant execute on function public.parent_phone_delete(uuid) to authenticated;

-- « Envoyer un test » vers un numéro vérifié (5 par heure et par compte).
create or replace function public.sos_relay_test(p_phone uuid, p_channel text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_id  uuid;
begin
  perform app.assert_adult();             -- compte adulte (double authentification si activée)
  if not app.is_adult_account() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_channel not in ('sms', 'whatsapp') then return jsonb_build_object('error', 'invalid'); end if;
  if not exists (select 1 from public.parent_phones p where p.id = p_phone and p.user_id = v_uid and p.verified_at is not null) then
    return jsonb_build_object('error', 'not_verified');
  end if;
  if not app.relay_channel_ready(p_channel) then return jsonb_build_object('error', 'not_configured'); end if;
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
  return jsonb_build_object('id', v_id);
end;
$$;
revoke execute on function public.sos_relay_test(uuid, text) from public, anon;
grant execute on function public.sos_relay_test(uuid, text) to authenticated;

create or replace function public.sos_relay_test_status(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare o app.sos_relay_outbox%rowtype;
begin
  perform app.assert_adult();             -- compte adulte (double authentification si activée)
  if not exists (select 1 from app.sos_relay_outbox x
                  where x.id = p_id and x.user_id = (select auth.uid()) and x.kind = 'test') then
    return jsonb_build_object('error', 'not_found');
  end if;
  perform app.relay_collect(p_id, null);
  perform app.relay_dispatch(p_id, null, 1);
  select * into o from app.sos_relay_outbox where id = p_id;
  return jsonb_build_object('status', o.status, 'error', o.last_error, 'attempts', o.attempts);
end;
$$;
revoke execute on function public.sos_relay_test_status(uuid) from public, anon;
grant execute on function public.sos_relay_test_status(uuid) to authenticated;

-- Tout ce que la page « Être prévenu d'un SOS » affiche, en un appel : canaux
-- configurés, plafonds, coût indicatif, numéros du parent connecté et état de
-- chaque canal (dernière livraison, dernier échec).
create or replace function public.sos_relay_overview()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  cfg   app.relay_config%rowtype;
begin
  perform app.assert_adult();             -- compte adulte (double authentification si activée)
  if not app.is_adult_account() then return jsonb_build_object('error', 'forbidden'); end if;
  select * into cfg from app.relay_config where id;
  return jsonb_build_object(
    'sms_ready', app.relay_channel_ready('sms'),
    'whatsapp_ready', app.relay_channel_ready('whatsapp'),
    'function_configured', cfg.function_url is not null and cfg.enabled,
    -- Textes en vigueur acceptés pour tous ses enfants : sinon aucun SMS / WhatsApp.
    'terms_ok', app.relay_terms_ok(v_uid),
    'probed_at', cfg.probed_at,
    'episode_cap', cfg.episode_cap, 'daily_cap', cfg.daily_cap,
    'sms_cost_cents', cfg.sms_cost_cents, 'whatsapp_cost_cents', cfg.whatsapp_cost_cents,
    -- Messages partis ce mois-ci vers les numéros de ce parent (coût indicatif).
    'month_sms', (select count(*) from app.sos_relay_outbox o
                   where o.user_id = v_uid and o.channel = 'sms' and o.status = 'sent'
                     and o.sent_at >= date_trunc('month', now())),
    'month_whatsapp', (select count(*) from app.sos_relay_outbox o
                        where o.user_id = v_uid and o.channel = 'whatsapp' and o.status = 'sent'
                          and o.sent_at >= date_trunc('month', now())),
    'phones', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'phone', p.phone, 'label', p.label, 'verified', p.verified_at is not null,
        'sms_enabled', p.sms_enabled, 'whatsapp_enabled', p.whatsapp_enabled, 'show_to_child', p.show_to_child,
        'code_pending', exists (select 1 from app.phone_verifications v where v.phone_id = p.id and v.expires_at > now()),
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

-- Statut de livraison, par canal et par numéro, des relais d'UN SOS (fiche du
-- SOS). Fait avancer au passage l'envoi de ce SOS. Jamais le numéro d'un autre
-- parent : son nom d'affichage seulement.
create or replace function public.sos_relay_status(p_sos uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare s public.sos_events%rowtype;
begin
  perform app.assert_adult();             -- compte adulte (double authentification si activée)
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
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object(
             'kind', o.kind, 'channel', o.channel, 'label', p.label, 'mine', o.user_id = (select auth.uid()),
             'status', o.status, 'error', o.last_error, 'attempts', o.attempts,
             'created_at', o.created_at, 'sent_at', o.sent_at)
           order by o.created_at)
      from app.sos_relay_outbox o join public.parent_phones p on p.id = o.phone_id
     where o.sos_id = p_sos), '[]'::jsonb));
end;
$$;
revoke execute on function public.sos_relay_status(uuid) from public, anon;
grant execute on function public.sos_relay_status(uuid) to authenticated;

-- =============================================================================
-- 12) RPC APPAREIL : contacts « Appeler papa / maman » (numéros synchronisés).
--     Numéros que les adultes de la famille ont choisi de montrer à l'enfant.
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
    -- Numéros VÉRIFIÉS que les adultes ont choisi de montrer (jamais une faute de frappe).
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object('label', p.label, 'phone', p.phone) order by p.created_at)
        from public.memberships m
        join public.parent_phones p on p.user_id = m.user_id and p.show_to_child and p.verified_at is not null
       where m.family_id = v_family and m.role in ('owner', 'parent', 'guardian')), '[]'::jsonb),
    -- Transparence : par quels moyens un SOS de l'enfant prévient ses parents aujourd'hui.
    'channels', jsonb_build_object(
      'push', exists (select 1 from public.memberships m join app.push_subscriptions s on s.user_id = m.user_id
                       where m.family_id = v_family and m.role in ('owner', 'parent', 'guardian') and s.disabled_at is null),
      -- Même prédicat que l'envoi (relay_enqueue) : jamais un canal annoncé qui ne servira pas.
      'sms', app.relay_child_channel_ok(v_child, 'sms') and exists (
               select 1 from public.memberships m join public.parent_phones p on p.user_id = m.user_id
                where m.family_id = v_family and m.role in ('owner', 'parent', 'guardian')
                  and p.verified_at is not null and p.sms_enabled),
      'whatsapp', app.relay_child_channel_ok(v_child, 'whatsapp') and exists (
               select 1 from public.memberships m join public.parent_phones p on p.user_id = m.user_id
                where m.family_id = v_family and m.role in ('owner', 'parent', 'guardian')
                  and p.verified_at is not null and p.whatsapp_enabled)));
end;
$$;
revoke execute on function public.sos_call_contacts() from public, anon;
grant execute on function public.sos_call_contacts() to authenticated;

-- --- Compatibilité LOT 15 (fusionné avant ou après) : règle de double authentification
--     et garde de cohérence famille ↔ enfant ↔ appareil posées sur les nouvelles tables.
do $$
begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
