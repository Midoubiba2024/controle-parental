-- =============================================================================
-- LOT 15 (4/8) — Consentements (fonction K4) et création d'un enfant.
--
-- CONTEXTE : la table `consents` existait depuis 0001 mais rien ne l'alimentait,
-- et tout adulte pouvait y écrire n'importe quoi (y compris un « accord de
-- l'enfant » à sa place).
--
-- CE FICHIER :
--   1. `consents` devient un registre en AJOUT SEUL, écrit uniquement par le
--      serveur : chaque ligne dit qui a accepté (ou retiré) quoi, quand, et selon
--      quelle VERSION des textes (politique de confidentialité / notice enfant).
--      Un retrait est une nouvelle ligne (granted = false), jamais une réécriture.
--   2. public.child_create : crée l'enfant ET enregistre l'attestation du parent
--      (« j'exerce l'autorité parentale », « j'ai informé l'enfant ») ET les
--      réglages de départ choisis dans l'assistant — en une seule transaction.
--   3. public.child_attest : même attestation pour un enfant créé avant ce lot.
--   4. Aucun code d'appairage sans attestation : la supervision ne peut pas
--      démarrer sans elle. Les appareils déjà appairés continuent de fonctionner
--      (les familles existantes ne sont pas cassées) ; le parent atteste dans la
--      console avant d'appairer un nouvel appareil.
--   5. public.child_record_assent : l'APPAREIL de l'enfant enregistre son accord
--      (ou son refus) au moment de l'appairage. Contrat : docs/18.
--   6. Activer une fonction sensible — analyse de bien-être, journal complet des
--      sites, suivi régulier de la position — enregistre l'accord du parent qui
--      l'active ; la désactiver enregistre le retrait (déclencheurs).
--
-- Finalités (`purpose`) : parental_authority, child_informed, supervision,
--   wellbeing_analysis, full_web_history, location_tracking.
--
-- ADDITIF, IDEMPOTENT. Dépend de 0045 (app.assert_adult) et 0047 (app.age_years).
-- =============================================================================


-- =============================================================================
-- 1) Registre des consentements : colonnes, accès, version des textes.
-- =============================================================================
alter table public.consents
  add column if not exists device_id uuid references public.devices (id) on delete set null,
  add column if not exists text_hash text check (text_hash is null or text_hash ~ '^[0-9a-f]{64}$'),
  add column if not exists source    text not null default 'rpc'
    check (source in ('rpc', 'activation', 'deactivation', 'legacy'));
create index if not exists idx_consents_device on public.consents (device_id);

comment on table public.consents is
  'Registre des consentements, en ajout seul, écrit par le serveur (LOT15). Une ligne par décision : finalité, base (autorité parentale / assentiment / consentement de l''enfant), accord ou retrait, auteur, version des textes.';
comment on column public.consents.text_hash is
  'LOT15 : empreinte SHA-256 du texte affiché au moment de l''accord (facultatif), en plus de sa version.';

-- Version en vigueur des textes (politique de confidentialité + notices enfant).
-- Doit rester égale à LEGAL_VERSION dans apps/parent-web/src/lib/legal.ts.
create or replace function app.legal_version()
returns text
language sql immutable set search_path = ''
as $$ select '2026-12-01'::text; $$;
revoke execute on function app.legal_version() from public, anon;
grant  execute on function app.legal_version() to authenticated;

-- Écriture réservée au serveur ; lecture : adultes de la famille, et l'enfant
-- pour SES consentements seulement (avant : toute la famille, y compris l'appareil
-- d'un frère ou d'une sœur).
drop policy if exists consents_ins on public.consents;
drop policy if exists consents_upd on public.consents;
revoke insert, update, delete on table public.consents from anon, authenticated;
drop policy if exists consents_select on public.consents;
create policy consents_select on public.consents
  for select to authenticated
  using (app.is_parent_of(family_id) or child_id = app.current_child_id());

-- Version fournie par un client : forme contrôlée, repli sur la version du serveur.
create or replace function app.consent_version(p_version text)
returns text
language sql immutable set search_path = ''
as $$
  select case when p_version ~ '^[A-Za-z0-9._-]{1,32}$' then p_version else app.legal_version() end;
$$;
revoke execute on function app.consent_version(text) from public, anon, authenticated;

-- L'attestation du parent est-elle enregistrée pour cet enfant ?
create or replace function app.has_parental_attestation(p_child uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.consents c
                 where c.child_id = p_child and c.purpose = 'parental_authority'
                   and c.basis = 'parental_authority' and c.granted)
     and exists (select 1 from public.consents c
                 where c.child_id = p_child and c.purpose = 'child_informed'
                   and c.basis = 'parental_authority' and c.granted);
$$;
revoke execute on function app.has_parental_attestation(uuid) from public, anon;
grant  execute on function app.has_parental_attestation(uuid) to authenticated;

-- Enregistre l'attestation (interne). p_attestation :
--   { "parental_authority": true, "child_informed": true,
--     "version": "2026-12-01", "text_hash": "<sha256 hex, facultatif>" }
create or replace function app.record_parental_attestation(
  p_family uuid, p_child uuid, p_uid uuid, p_attestation jsonb
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_att     jsonb := coalesce(p_attestation, '{}'::jsonb);
  v_version text;
  v_hash    text;
begin
  if jsonb_typeof(v_att) <> 'object'
     or (v_att ->> 'parental_authority') is distinct from 'true'
     or (v_att ->> 'child_informed') is distinct from 'true' then
    raise exception 'attestation_required' using errcode = 'P0001';
  end if;
  v_version := app.consent_version(v_att ->> 'version');
  v_hash := case when (v_att ->> 'text_hash') ~ '^[0-9a-f]{64}$' then v_att ->> 'text_hash' end;

  insert into public.consents (family_id, child_id, purpose, basis, granted, granted_by, version, text_hash, source)
  values (p_family, p_child, 'parental_authority', 'parental_authority', true, p_uid, v_version, v_hash, 'rpc'),
         (p_family, p_child, 'child_informed',     'parental_authority', true, p_uid, v_version, v_hash, 'rpc');
  perform app.audit(p_family, 'consent.parent_attested', p_child, 'consents', null::uuid,
                    jsonb_build_object('version', v_version));
end;
$$;
revoke execute on function app.record_parental_attestation(uuid, uuid, uuid, jsonb) from public, anon, authenticated;


-- =============================================================================
-- 2) Création d'un enfant, attestation comprise.
--    p_setup (assistant de la console ; tout est facultatif, rien d'intrusif
--    n'est activé par défaut) :
--      { "screen_time_minutes": 90,      -- limite quotidienne, ou null / absent
--        "filtering": true,              -- filtrage web protecteur
--        "location": "off"|"on_demand",  -- défaut : off
--        "geofence_alerts": false }      -- alertes de zones, défaut : false
--    Le suivi RÉGULIER de la position et l'analyse de bien-être ne s'activent
--    jamais ici : ils demandent un accord explicite sur leur page.
--    Erreurs : unauthenticated, adult_account_required, mfa_required, forbidden,
--    invalid_name, invalid_birth_date, child_is_adult, attestation_required,
--    invalid_setup. Renvoie la ligne `children`.
-- =============================================================================
create or replace function public.child_create(
  p_family_id    uuid,
  p_display_name text,
  p_birth_date   date,
  p_attestation  jsonb,
  p_setup        jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := app.assert_adult();
  v_name    text := btrim(coalesce(p_display_name, ''));
  v_setup   jsonb := coalesce(p_setup, '{}'::jsonb);
  v_child   public.children;
  v_minutes integer;
  v_loc     text;
begin
  if p_family_id is null or not app.is_parent_of(p_family_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 80 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;
  if p_birth_date is null then
    raise exception 'invalid_birth_date' using errcode = '22023';
  end if;
  if jsonb_typeof(v_setup) <> 'object' or octet_length(v_setup::text) > 2048 then
    raise exception 'invalid_setup' using errcode = '22023';
  end if;
  v_loc := coalesce(v_setup ->> 'location', 'off');
  if v_loc not in ('off', 'on_demand') then
    raise exception 'invalid_setup' using errcode = '22023';
  end if;
  if jsonb_typeof(v_setup -> 'screen_time_minutes') = 'number' then
    v_minutes := (v_setup ->> 'screen_time_minutes')::numeric::integer;
    if v_minutes < 0 or v_minutes > 1440 then
      raise exception 'invalid_setup' using errcode = '22023';
    end if;
  end if;

  -- Les déclencheurs de 0047 valident la date, calculent la tranche d'âge et
  -- journalisent « child.created ».
  insert into public.children (family_id, display_name, birth_date)
  values (p_family_id, v_name, p_birth_date)
  returning * into v_child;

  perform app.record_parental_attestation(p_family_id, v_child.id, v_uid, p_attestation);

  -- Réglages de départ : toujours une ligne EXPLICITE (l'appli enfant n'applique
  -- alors jamais ses propres valeurs par défaut).
  insert into public.location_settings (family_id, child_id, enabled, mode, geofence_alerts_enabled)
  values (p_family_id, v_child.id, v_loc <> 'off', v_loc::app.location_mode,
          coalesce((v_setup ->> 'geofence_alerts')::boolean, false))
  on conflict (child_id) do update
    set enabled = excluded.enabled, mode = excluded.mode,
        geofence_alerts_enabled = excluded.geofence_alerts_enabled;

  insert into public.filter_policy (family_id, child_id, enabled, age_preset)
  -- Sans choix explicite : filtrage ACTIVÉ (protecteur, comme l'assistant et l'appli).
  values (p_family_id, v_child.id, coalesce((v_setup ->> 'filtering')::boolean, true), v_child.age_profile)
  on conflict (child_id) do update set enabled = excluded.enabled, age_preset = excluded.age_preset;

  if v_minutes is not null then
    insert into public.access_policies (family_id, child_id, daily_limit_minutes)
    values (p_family_id, v_child.id, v_minutes)
    on conflict (child_id) do update set daily_limit_minutes = excluded.daily_limit_minutes;
  end if;

  return to_jsonb(v_child);
exception
  when invalid_text_representation then
    raise exception 'invalid_setup' using errcode = '22023';
end;
$$;
revoke execute on function public.child_create(uuid, text, date, jsonb, jsonb) from public, anon;
grant  execute on function public.child_create(uuid, text, date, jsonb, jsonb) to authenticated;

-- Attestation pour un enfant existant (créé avant ce lot, ou nouvelle version
-- des textes). Sans effet si elle est déjà enregistrée pour cette version.
create or replace function public.child_attest(p_child_id uuid, p_attestation jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := app.assert_adult();
  v_family  uuid;
  v_version text := app.consent_version(coalesce(p_attestation, '{}'::jsonb) ->> 'version');
begin
  select c.family_id into v_family from public.children c where c.id = p_child_id;
  if v_family is null or not app.is_parent_of(v_family) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- La date de naissance est exigée avant la supervision : l'arrêt automatique à
  -- 18 ans en dépend (enfants créés avant le LOT 15 sans date).
  if exists (select 1 from public.children c where c.id = p_child_id and c.birth_date is null) then
    raise exception 'birth_date_required' using errcode = '22023';
  end if;
  if exists (select 1 from public.consents c
             where c.child_id = p_child_id and c.purpose = 'parental_authority'
               and c.granted and c.version = v_version and c.granted_by = v_uid)
     and app.has_parental_attestation(p_child_id) then
    return jsonb_build_object('attested', true, 'already', true);
  end if;
  perform app.record_parental_attestation(v_family, p_child_id, v_uid, p_attestation);
  return jsonb_build_object('attested', true);
end;
$$;
revoke execute on function public.child_attest(uuid, jsonb) from public, anon;
grant  execute on function public.child_attest(uuid, jsonb) to authenticated;

-- Pas de code d'appairage sans attestation du parent.
create or replace function app.pairing_codes_guard_attestation()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Sans date de naissance, l'arrêt automatique à 18 ans ne peut pas avoir lieu :
  -- pas de nouvel appareil tant qu'elle n'est pas renseignée (enfants créés avant
  -- le LOT 15 ; les appareils déjà appairés continuent de fonctionner).
  if (select c.birth_date from public.children c where c.id = new.child_id) is null then
    raise exception 'birth_date_required' using errcode = 'P0001';
  end if;
  if not app.has_parental_attestation(new.child_id) then
    raise exception 'attestation_required' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function app.pairing_codes_guard_attestation() from public, anon, authenticated;

drop trigger if exists trg_pairing_codes_guard_attestation on public.pairing_codes;
create trigger trg_pairing_codes_guard_attestation
  before insert on public.pairing_codes
  for each row execute function app.pairing_codes_guard_attestation();


-- =============================================================================
-- 3) Accord de l'ENFANT, enregistré par SON appareil (écran Android à venir).
--    Appelant : appareil appairé non révoqué (app.current_child_id()).
--    Base : `child_consent` à partir de 15 ans (majorité numérique), sinon
--    `child_assent`. Un refus (p_granted = false) est enregistré tel quel : il
--    est montré au parent, il ne coupe rien automatiquement.
--    Au plus 10 enregistrements par appareil et par jour.
--    Erreurs : unauthenticated, device_required, too_many_requests.
--    Renvoie { recorded, granted, basis, version }.
-- =============================================================================
create or replace function public.child_record_assent(
  p_granted boolean, p_version text default null, p_text_hash text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_child   public.children;
  v_device  uuid;
  v_basis   text;
  v_version text := app.consent_version(p_version);
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  select c.* into v_child from public.children c where c.id = app.current_child_id();
  select d.id into v_device from public.devices d where d.auth_user_id = v_uid and d.revoked_at is null;
  if v_child.id is null or v_device is null then
    raise exception 'device_required' using errcode = '42501';
  end if;
  if p_granted is null then
    raise exception 'missing_params' using errcode = '22023';
  end if;
  if (select count(*) from public.consents c
       where c.device_id = v_device and c.created_at > now() - interval '24 hours') >= 10 then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;

  v_basis := case when v_child.birth_date is not null and app.age_years(v_child.birth_date) >= 15
                  then 'child_consent' else 'child_assent' end;

  insert into public.consents (family_id, child_id, purpose, basis, granted, granted_by,
                               version, text_hash, device_id, source)
  values (v_child.family_id, v_child.id, 'supervision', v_basis, p_granted, v_uid, v_version,
          case when p_text_hash ~ '^[0-9a-f]{64}$' then p_text_hash end, v_device, 'rpc');

  perform app.audit(v_child.family_id, 'consent.child_recorded', v_child.id, 'consents', null::uuid,
                    jsonb_build_object('granted', p_granted, 'basis', v_basis, 'version', v_version));

  return jsonb_build_object('recorded', true, 'granted', p_granted, 'basis', v_basis, 'version', v_version);
end;
$$;
revoke execute on function public.child_record_assent(boolean, text, text) from public, anon;
grant  execute on function public.child_record_assent(boolean, text, text) to authenticated;


-- =============================================================================
-- 4) Fonctions sensibles : l'activation enregistre l'accord du parent, la
--    désactivation son retrait. Fonctionne quel que soit l'écran qui écrit le
--    réglage (pages Sécurité ado, Filtrage, Localisation des autres lots).
--      safety_settings.analysis_enabled      → wellbeing_analysis
--      filter_policy.log_allowed             → full_web_history
--      location_settings (enabled, periodic) → location_tracking
-- =============================================================================
create or replace function app.consents_on_sensitive_toggle()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_new     jsonb := to_jsonb(new);
  v_old     jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  v_purpose text;
  v_was     boolean;
  v_now     boolean;
begin
  if tg_table_name = 'safety_settings' then
    v_purpose := 'wellbeing_analysis';
    v_now := coalesce((v_new ->> 'analysis_enabled')::boolean, false);
    v_was := coalesce((v_old ->> 'analysis_enabled')::boolean, false);
  elsif tg_table_name = 'filter_policy' then
    v_purpose := 'full_web_history';
    v_now := coalesce((v_new ->> 'log_allowed')::boolean, false);
    v_was := coalesce((v_old ->> 'log_allowed')::boolean, false);
  elsif tg_table_name = 'location_settings' then
    v_purpose := 'location_tracking';
    v_now := coalesce((v_new ->> 'enabled')::boolean, false) and (v_new ->> 'mode') = 'periodic';
    v_was := coalesce((v_old ->> 'enabled')::boolean, false) and (v_old ->> 'mode') = 'periodic';
  else
    return new;
  end if;

  if v_now is distinct from v_was then
    insert into public.consents (family_id, child_id, purpose, basis, granted, granted_by, version, source)
    values (new.family_id, new.child_id, v_purpose, 'parental_authority', v_now, (select auth.uid()),
            app.legal_version(), case when v_now then 'activation' else 'deactivation' end);
  end if;
  return new;
end;
$$;
revoke execute on function app.consents_on_sensitive_toggle() from public, anon, authenticated;

drop trigger if exists trg_safety_settings_consent on public.safety_settings;
create trigger trg_safety_settings_consent
  after insert or update on public.safety_settings
  for each row execute function app.consents_on_sensitive_toggle();
drop trigger if exists trg_filter_policy_consent on public.filter_policy;
create trigger trg_filter_policy_consent
  after insert or update on public.filter_policy
  for each row execute function app.consents_on_sensitive_toggle();
drop trigger if exists trg_location_settings_consent on public.location_settings;
create trigger trg_location_settings_consent
  after insert or update on public.location_settings
  for each row execute function app.consents_on_sensitive_toggle();
