-- =============================================================================
-- LOT 38 (1/2) — Appels : le numéro entier d'un correspondant n'est JAMAIS gardé.
--
-- Le téléphone de l'enfant n'envoie le détail de ses appels que si l'enfant l'a
-- accepté (0097). Avant ce lot, le téléphone calculait lui-même une empreinte du
-- numéro avec un secret compilé dans l'application : toute personne ayant l'APK
-- pouvait retrouver le numéro (il n'y a qu'un milliard de numéros à essayer).
--
-- CE FICHIER (docs/26-APPELS-ACCORD.md) :
--   1. app.call_hash_config : le secret du serveur, créé ici et jamais changé
--      ensuite (le changer casserait le regroupement des appels d'un même
--      correspondant, et un appel effacé pourrait revenir : la « pierre tombale »
--      de 0086 contient le code du correspondant). Aucun rôle client ne le lit.
--   2. app.call_number_normalize : une seule écriture par numéro (06…, +33 6…,
--      0033 6… donnent le même texte), règles de numérotation de la France.
--   3. app.call_number_protected : LISTE FERMÉE des numéros d'urgence et d'aide.
--      Jamais enregistrés, jamais comptés, jamais montrés au parent. Le téléphone
--      ne les envoie déjà pas ; le serveur les ignore aussi, sans erreur.
--      Même liste côté téléphone (data/ProtectedNumbers.kt) : un essai les compare.
--   4. app.call_counterparty_code : le code du correspondant (HMAC-SHA256 du
--      numéro et de la famille). Deux familles n'ont jamais le même code pour un
--      même numéro.
--   5. app.call_number_last4 : ce que l'on montre du numéro, ses 4 derniers chiffres
--      (demande du parent, 25/12/2026). Rien si ces chiffres trahissaient le numéro
--      entier ou un service : numéro court, numéro en 08, adresse Internet.
--   6. comm_events : plus AUCUNE écriture directe. La seule porte est la RPC
--      public.calls_report (0097), qui remplace le numéro par son code et ses
--      4 derniers chiffres AVANT l'enregistrement. Deux contraintes refusent le reste.
--
-- Pourquoi une fonction SQL et pas une Edge Function : le secret reste dans la
-- base, sans clé de service à confier à une fonction, et l'accord de l'enfant est
-- vérifié dans la même transaction que l'enregistrement.
--
-- IDEMPOTENT. Le retrait de l'écriture directe (section 6) ne casse aucune version
-- livrée : FEATURE_CALL_LOG a toujours été à faux, aucune application n'a jamais
-- envoyé d'appel.
-- =============================================================================

-- =============================================================================
-- 1) Le secret (ligne unique, PRIVÉE, définitive)
-- =============================================================================
create table if not exists app.call_hash_config (
  id           boolean primary key default true check (id),
  hmac_secret  text not null check (hmac_secret ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz not null default now()
);
alter table app.call_hash_config enable row level security;
revoke all on table app.call_hash_config from public, anon, authenticated, service_role;
comment on table app.call_hash_config is
  'LOT38 : secret du code des correspondants (appels). Une ligne, jamais modifiée, jamais lue par un client. Voir docs/26.';

insert into app.call_hash_config (id, hmac_secret)
values (true, encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (id) do nothing;

create or replace function app.call_hash_config_guard()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'call_hash_secret_immutable' using errcode = '55000';
end;
$$;
revoke execute on function app.call_hash_config_guard() from public, anon, authenticated;

drop trigger if exists trg_call_hash_config_guard on app.call_hash_config;
create trigger trg_call_hash_config_guard
  before update or delete or truncate on app.call_hash_config
  for each statement execute function app.call_hash_config_guard();

-- =============================================================================
-- 2) Une seule écriture par numéro
--    Rend : « +33639980001 », un numéro court (« 3114 »), un numéro étranger
--    (« +442079460001 »), une adresse d'appel par Internet en minuscules, ou NULL
--    si le numéro est masqué.
-- =============================================================================
create or replace function app.call_number_normalize(p_number text)
returns text
language plpgsql immutable security invoker set search_path = ''
as $$
declare
  v text := lower(btrim(coalesce(p_number, '')));
  n text;
begin
  -- Vide, ou marqueurs d'Android : inconnu (-1), masqué (-2), cabine (-3).
  if v in ('', '-1', '-2', '-3') then return null; end if;

  -- « tel:… », « sip:numéro@opérateur;… », chiffres composés après une pause.
  v := regexp_replace(v, '^(tel|sips?):(//)?', '');
  v := regexp_replace(v, '[,;].*$', '');
  -- Contact enregistré en chiffres arabes ou persans (٠…٩, ۰…۹) : le même numéro.
  v := translate(v, U&'\0660\0661\0662\0663\0664\0665\0666\0667\0668\0669\06F0\06F1\06F2\06F3\06F4\06F5\06F6\06F7\06F8\06F9',
                 '01234567890123456789');
  n := split_part(v, '@', 1);
  if n ~ '[[:alpha:]]' then return btrim(v); end if;  -- une adresse, pas un numéro
  if n !~ '[0-9]' then return null; end if;           -- ni l'un ni l'autre : inconnu

  n := regexp_replace(n, '[^0-9+*#]', '', 'g');       -- espaces, points, tirets, parenthèses
  n := regexp_replace(n, '^[*#]31#', '');             -- « masquer mon numéro » composé devant
  n := regexp_replace(n, '[*#]+$', '');
  n := regexp_replace(n, '^00([1-9])', '+\1');
  n := regexp_replace(n, '^\+330([0-9]{9})$', '+33\1');        -- +33 (0)6…
  -- Numéro français à 9 chiffres utiles, écrit avec 0, 33, +33 ou l'indicatif d'un
  -- département d'outre-mer (même plan de numérotation : 0692… = +262 692…).
  n := regexp_replace(n, '^(\+262|\+590|\+594|\+596|33|0)([1-9][0-9]{8})$', '+33\2');
  -- Numéro court écrit en international (+33 3114, +112).
  if n ~ '^\+33[0-9]{2,6}$' then
    n := substr(n, 4);
  elsif n ~ '^\+[0-9]{2,6}$' then
    n := substr(n, 2);
  end if;
  return nullif(n, '');
end;
$$;
revoke execute on function app.call_number_normalize(text) from public, anon, authenticated;
comment on function app.call_number_normalize(text) is
  'LOT38 : écriture unique d''un numéro (+33…, court, étranger, adresse) ; NULL = numéro masqué. Règles de la France, docs/26 §3.';

-- =============================================================================
-- 3) Numéros d'urgence et d'aide : LISTE FERMÉE (sources officielles : docs/26 §2)
--    Une autre écriture sans indicatif ni zéro (« 800235236 ») est reconnue aussi.
-- =============================================================================
create or replace function app.call_number_protected(p_normalized text)
returns boolean
language sql immutable security invoker set search_path = ''
as $$
  select coalesce(p_normalized = any (l.numeros) or ('+33' || p_normalized) = any (l.numeros), false)
    from (select array[
      '112',            -- urgence, toute l'Europe
      '15',             -- Samu
      '17',             -- police, gendarmerie
      '18',             -- pompiers
      '114',            -- urgence, personnes sourdes, malentendantes, sourdaveugles, aphasiques
      '115',            -- urgence sociale
      '116000',         -- enfants disparus
      '116006',         -- aide aux victimes
      '116111',         -- enfance en danger (numéro européen)
      '116117',         -- médecin de garde
      '119',            -- enfance en danger
      '191',            -- secours aéronautiques
      '196',            -- secours en mer
      '197',            -- alerte attentat, alerte enlèvement
      '3018',           -- harcèlement et cyberharcèlement
      '3020',           -- harcèlement à l'école (ancien numéro)
      '3114',           -- prévention du suicide
      '3919',           -- violences faites aux femmes
      '+33800235236',   -- Fil santé jeunes
      '+33800112112'    -- rappel par les services d'urgence
    ]::text[] as numeros) l;
$$;
revoke execute on function app.call_number_protected(text) from public, anon, authenticated;
comment on function app.call_number_protected(text) is
  'LOT38 : numéro d''urgence ou d''aide (liste fermée) : jamais enregistré, compté ni montré. Un parent ne pourra jamais lui donner un nom. docs/26 §2.';

-- =============================================================================
-- 4) Le code du correspondant (jamais dans un déclencheur : la RPC le calcule
--    AVANT l'insertion, app.erase_guard de 0086 s'en sert)
-- =============================================================================
create or replace function app.call_counterparty_code(p_family uuid, p_normalized text)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_secret text;
begin
  if nullif(p_normalized, '') is null then return null; end if;      -- numéro masqué
  select c.hmac_secret into v_secret from app.call_hash_config c where c.id;
  if v_secret is null or p_family is null then
    raise exception 'call_hash_unavailable' using errcode = '55000';
  end if;
  return encode(extensions.hmac(concat_ws(E'\n', 'cp-call-v1', p_family::text, p_normalized),
                                v_secret, 'sha256'), 'hex');
end;
$$;
revoke execute on function app.call_counterparty_code(uuid, text) from public, anon, authenticated;
comment on function app.call_counterparty_code(uuid, text) is
  'LOT38 : code stable d''un correspondant dans UNE famille (HMAC-SHA256, 64 caractères). Le numéro n''est ni stocké, ni journalisé, ni renvoyé.';

-- =============================================================================
-- 5) Les 4 derniers chiffres : tout ce que l'enfant et ses parents voient du numéro
--    Au moins 8 chiffres : il en reste toujours 4 de cachés. NULL pour un numéro
--    court, un code de service, une adresse d'appel par Internet ou un numéro masqué.
--    NULL aussi pour un numéro en 08 : c'est un service, souvent connu de tous, et des
--    lignes d'aide absentes de la liste fermée en font partie (docs/26 §3).
-- =============================================================================
create or replace function app.call_number_last4(p_normalized text)
returns text
language sql immutable security invoker set search_path = ''
as $$
  select case when p_normalized ~ '^\+?[0-9]{8,}$' and p_normalized !~ '^(\+33|0)?8'
              then right(p_normalized, 4) end;
$$;
revoke execute on function app.call_number_last4(text) from public, anon, authenticated;
comment on function app.call_number_last4(text) is
  'LOT38 : 4 derniers chiffres d''un numéro (écriture unique) ; NULL s''ils trahiraient le numéro entier ou un service. docs/26 §3.';

-- =============================================================================
-- 6) comm_events : une seule porte d'entrée (public.calls_report, 0097)
--    (même principe que 0086 section 4 pour l'effacement)
-- =============================================================================
drop policy if exists comm_events_insert on public.comm_events;
revoke insert, update on public.comm_events from anon, authenticated;

alter table public.comm_events add column if not exists counterparty_last4 text;

-- Deuxième barrière : un code ou rien (numéro masqué) ; 4 chiffres ou rien, jamais sans code.
do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.comm_events'::regclass and conname = 'comm_events_counterparty_last4') then
    alter table public.comm_events add constraint comm_events_counterparty_last4
      check (counterparty_last4 is null or (counterparty_last4 ~ '^[0-9]{4}$' and counterparty_hash is not null));
  end if;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.comm_events'::regclass and conname = 'comm_events_counterparty_code') then
    alter table public.comm_events add constraint comm_events_counterparty_code
      check (counterparty_hash is null or counterparty_hash ~ '^[0-9a-f]{64}$') not valid;
  end if;
end $$;
comment on column public.comm_events.counterparty_hash is
  'Code du correspondant, calculé par le SERVEUR (0096) ; NULL = numéro masqué. Jamais un numéro.';
comment on column public.comm_events.counterparty_last4 is
  'Les 4 derniers chiffres du numéro (app.call_number_last4, 0096). NULL avec un code = numéro court, en 08 ou adresse Internet.';
