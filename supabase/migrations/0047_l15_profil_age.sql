-- =============================================================================
-- LOT 15 (3/8) — Profil de l'enfant : tranche d'âge tenue par le SERVEUR,
-- propositions d'allègement, fin de supervision à 18 ans (fonctions K7 et K11).
--
-- CONTEXTE : la tranche d'âge (jeune enfant / préado / ado) était calculée une
-- seule fois par le navigateur, à la création. Un enfant créé à 10 ans restait
-- « jeune enfant » à vie ; rien n'arrêtait la supervision à la majorité.
--
-- CE FICHIER :
--   1. children.age_profile est CALCULÉ par le serveur à chaque écriture dès
--      qu'une date de naissance est connue (moins de 11 ans : jeune enfant ;
--      11 à 14 ans : préado ; 15 ans et plus : ado). La valeur envoyée par un
--      client est ignorée. Sans date de naissance : « jeune enfant » (profil le
--      plus encadré, sans analyse de bien-être) pour tout nouvel enfant.
--   2. Passe quotidienne app.run_age_maintenance() (appelée par la purge
--      quotidienne déjà planifiée, cf. 0050) : anniversaires, rappels, majorité.
--   3. Tout changement est journalisé, et une NOTE est déposée pour le parent
--      (public.child_notices) : proposition d'alléger les règles au changement de
--      tranche et à 15 ans. RIEN de plus intrusif n'est jamais activé
--      automatiquement : l'analyse de bien-être reste éteinte tant qu'un parent ne
--      l'active pas lui-même.
--   4. À 90, 30 et 7 jours des 18 ans : rappel. Le jour des 18 ans : ARRÊT
--      automatique (appareils retirés, partage de position et analyse coupés,
--      nouvel appairage refusé, parent informé). Les données suivent ensuite les
--      durées de conservation, et le profil est effacé 90 jours plus tard (0050).
--   5. Invariant « bien-être : jamais pour un jeune enfant » désormais vérifié par
--      le serveur (déclencheur sur safety_settings), plus seulement par l'écran.
--
-- Fuseau : les anniversaires sont calculés à la date de Paris (app.today()).
-- ADDITIF, IDEMPOTENT. Aucune dépendance à une migration d'un autre lot.
-- =============================================================================


-- =============================================================================
-- 1) Calcul de l'âge.
-- =============================================================================
create or replace function app.today()
returns date
language sql stable set search_path = ''
as $$
  select (now() at time zone 'Europe/Paris')::date;
$$;

create or replace function app.age_years(p_birth date, p_on date default null)
returns integer
language sql stable set search_path = ''
as $$
  select extract(year from age(coalesce(p_on, app.today()), p_birth))::integer;
$$;

create or replace function app.age_profile_for(p_birth date, p_on date default null)
returns app.age_profile
language sql stable set search_path = ''
as $$
  select case
    when app.age_years(p_birth, p_on) < 11 then 'young_child'::app.age_profile
    when app.age_years(p_birth, p_on) < 15 then 'preteen'::app.age_profile
    else 'teen'::app.age_profile
  end;
$$;
-- Date des 18 ans : premier jour où app.age_years atteint 18. Pour un enfant né
-- un 29 février, c'est le 1er mars d'une année non bissextile (cohérent avec
-- l'âge calculé, qui n'atteint 18 ans que ce jour-là).
create or replace function app.majority_date(p_birth date)
returns date
language sql stable set search_path = ''
as $$
  select (p_birth + interval '18 years')::date
         + case when app.age_years(p_birth, (p_birth + interval '18 years')::date) < 18 then 1 else 0 end;
$$;
revoke execute on function app.majority_date(date) from public, anon;
grant  execute on function app.majority_date(date) to authenticated;

revoke execute on function app.today()                         from public, anon;
revoke execute on function app.age_years(date, date)           from public, anon;
revoke execute on function app.age_profile_for(date, date)     from public, anon;
grant  execute on function app.today()                         to authenticated;
grant  execute on function app.age_years(date, date)           to authenticated;
grant  execute on function app.age_profile_for(date, date)     to authenticated;


-- =============================================================================
-- 2) Schéma : fin de supervision + notes au parent.
-- =============================================================================
alter table public.children
  add column if not exists supervision_ended_at timestamptz,
  add column if not exists supervision_end_reason text
    check (supervision_end_reason is null or supervision_end_reason in ('majority'));

comment on column public.children.supervision_ended_at is
  'LOT15/K11 : date d''arrêt définitif de la supervision (majorité). Posée par le serveur uniquement. Non NULL = plus aucun appareil, plus aucune collecte, appairage refusé.';

create table if not exists public.child_notices (
  id            uuid primary key default gen_random_uuid(),
  family_id     uuid not null references public.families (id) on delete cascade,
  child_id      uuid not null references public.children (id) on delete cascade,
  -- profile_changed : changement de tranche d'âge (dedupe_key = nouvelle tranche)
  -- age_15          : majorité numérique (15 ans)
  -- majority_soon   : 18 ans dans moins de 90 / 30 / 7 jours (dedupe_key = seuil)
  -- majority_reached: supervision arrêtée le jour des 18 ans
  -- location_review : enfant existant au moment du LOT 15, dont la position à la
  --                   demande et les alertes de zones étaient actives d'office (0052)
  kind          text not null check (kind in ('profile_changed', 'age_15', 'majority_soon', 'majority_reached',
                                             'location_review', 'settings_reconciled')),
  dedupe_key    text not null default '',
  payload       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  dismissed_at  timestamptz,
  dismissed_by  uuid references auth.users (id) on delete set null,
  unique (child_id, kind, dedupe_key)
);
create index if not exists idx_child_notices_family on public.child_notices (family_id, created_at desc);
-- Liste des types tenue à jour même si la table existait déjà (rejeu de la migration).
alter table public.child_notices drop constraint if exists child_notices_kind_check;
alter table public.child_notices add constraint child_notices_kind_check
  check (kind in ('profile_changed', 'age_15', 'majority_soon', 'majority_reached',
                  'location_review', 'settings_reconciled'));
create index if not exists idx_child_notices_dismissed_by on public.child_notices (dismissed_by);

comment on table public.child_notices is
  'LOT15 : notes du serveur au parent sur l''âge de l''enfant (changement de tranche, 15 ans, approche et jour des 18 ans). Lisibles aussi par l''enfant (transparence). Écriture : serveur uniquement.';

alter table public.child_notices enable row level security;
revoke insert, update, delete on table public.child_notices from anon, authenticated;
drop policy if exists child_notices_select on public.child_notices;
create policy child_notices_select on public.child_notices
  for select to authenticated
  using (app.is_parent_of(family_id) or child_id = app.current_child_id());
drop policy if exists mfa_required on public.child_notices;
create policy mfa_required on public.child_notices as restrictive for all to authenticated
  using ((select app.mfa_ok())) with check ((select app.mfa_ok()));

-- Le parent marque une note comme lue.
create or replace function public.child_notice_dismiss(p_notice_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_family uuid;
begin
  select n.family_id into v_family from public.child_notices n where n.id = p_notice_id;
  if v_family is null or not app.is_parent_of(v_family) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.child_notices
     set dismissed_at = now(), dismissed_by = (select auth.uid())
   where id = p_notice_id and dismissed_at is null;
  return jsonb_build_object('dismissed', true);
end;
$$;
revoke execute on function public.child_notice_dismiss(uuid) from public, anon;
grant  execute on function public.child_notice_dismiss(uuid) to authenticated;

-- Écriture interne d'une entrée de journal (acteur = appelant s'il y en a un,
-- sinon action du système : acteur et rôle NULL). Un appelant dont le compte
-- n'existe plus (déclencheur exécuté PENDANT la suppression de ce compte) est
-- inscrit comme NULL : sinon la clé étrangère actor_id ferait échouer la suppression.
create or replace function app.audit_system(
  p_family uuid, p_action text, p_child uuid, p_table text, p_target uuid, p_detail jsonb
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select u.id from auth.users u where u.id = (select auth.uid()));
begin
  insert into public.audit_log (family_id, actor_id, actor_role, action,
                                subject_child_id, target_table, target_id, detail)
  values (p_family, v_uid,
          (select m.role::text from public.memberships m where m.family_id = p_family and m.user_id = v_uid),
          p_action, p_child, p_table, p_target, coalesce(p_detail, '{}'::jsonb));
end;
$$;
revoke execute on function app.audit_system(uuid, text, uuid, text, uuid, jsonb) from public, anon, authenticated;


-- =============================================================================
-- 3) children : tranche d'âge imposée par le serveur, garde-fous, journal.
-- =============================================================================
create or replace function app.children_age_guard()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  -- La fin de supervision n'est jamais posée ni levée par un client.
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.supervision_ended_at := null;
      new.supervision_end_reason := null;
    elsif new.supervision_ended_at is distinct from old.supervision_ended_at
          or new.supervision_end_reason is distinct from old.supervision_end_reason then
      raise exception 'children : la fin de supervision est posée par le serveur'
        using errcode = '42501';
    end if;
  end if;

  if new.birth_date is not null then
    if tg_op = 'INSERT' or new.birth_date is distinct from old.birth_date then
      if new.birth_date > app.today() or new.birth_date < app.today() - interval '120 years' then
        raise exception 'invalid_birth_date' using errcode = '22023';
      end if;
      -- Une personne majeure n'est pas supervisée (autorité parentale cessée).
      if app.age_years(new.birth_date) >= 18 then
        raise exception 'child_is_adult' using errcode = '22023';
      end if;
    end if;
    new.age_profile := app.age_profile_for(new.birth_date);
  elsif tg_op = 'INSERT' then
    new.age_profile := 'young_child';
  elsif old.birth_date is null then
    -- Sans date de naissance, la tranche existante est conservée telle quelle.
    new.age_profile := old.age_profile;
  else
    -- Date de naissance retirée : interdit côté client (l'arrêt à 18 ans en
    -- dépend, revue de conformité LOT 15) ; hors client, profil le plus encadré.
    if current_user in ('authenticated', 'anon') then
      raise exception 'birth_date_required' using errcode = '22023';
    end if;
    new.age_profile := 'young_child';
  end if;
  return new;
end;
$$;
revoke execute on function app.children_age_guard() from public, anon;

drop trigger if exists trg_children_age_guard on public.children;
create trigger trg_children_age_guard
  before insert or update on public.children
  for each row execute function app.children_age_guard();

create or replace function app.children_audit()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_fields jsonb := '[]'::jsonb;
begin
  if tg_op = 'INSERT' then
    perform app.audit_system(new.family_id, 'child.created', new.id, 'children', new.id,
                             jsonb_build_object('age_profile', new.age_profile));
    return new;
  end if;

  if new.display_name is distinct from old.display_name then v_fields := v_fields || '"display_name"'::jsonb; end if;
  if new.birth_date   is distinct from old.birth_date   then v_fields := v_fields || '"birth_date"'::jsonb;   end if;
  if jsonb_array_length(v_fields) > 0 then
    perform app.audit_system(new.family_id, 'child.profile_updated', new.id, 'children', new.id,
                             jsonb_build_object('fields', v_fields));
  end if;

  if new.age_profile is distinct from old.age_profile then
    perform app.audit_system(new.family_id, 'child.age_profile_changed', new.id, 'children', new.id,
      jsonb_build_object('from', old.age_profile, 'to', new.age_profile,
                         'cause', case when new.birth_date is distinct from old.birth_date
                                       then 'birth_date' else 'birthday' end));
    -- Note au parent (une par tranche atteinte ; rouverte si la tranche revient).
    insert into public.child_notices (family_id, child_id, kind, dedupe_key, payload)
    values (new.family_id, new.id, 'profile_changed', new.age_profile::text,
            jsonb_build_object('from', old.age_profile, 'to', new.age_profile))
    on conflict (child_id, kind, dedupe_key)
      do update set payload = excluded.payload, created_at = now(), dismissed_at = null, dismissed_by = null;
    -- Retour à « jeune enfant » (date de naissance corrigée) : l'analyse de
    -- bien-être et le journal complet des sites s'éteignent. Jamais l'inverse :
    -- rien ne s'allume tout seul.
    if new.age_profile = 'young_child' then
      update public.safety_settings set analysis_enabled = false
       where child_id = new.id and analysis_enabled;
      update public.filter_policy set log_allowed = false
       where child_id = new.id and log_allowed;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function app.children_audit() from public, anon, authenticated;

drop trigger if exists trg_children_audit on public.children;
create trigger trg_children_audit
  after insert or update on public.children
  for each row execute function app.children_audit();

-- Bien-être : jamais pour un « jeune enfant », jamais après la fin de supervision.
create or replace function app.safety_settings_guard_age()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.analysis_enabled
     and (tg_op = 'INSERT' or not old.analysis_enabled)
     and exists (select 1 from public.children c
                 where c.id = new.child_id
                   and (c.age_profile = 'young_child' or c.supervision_ended_at is not null)) then
    raise exception 'wellbeing_not_allowed_for_profile' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function app.safety_settings_guard_age() from public, anon, authenticated;

drop trigger if exists trg_safety_settings_guard_age on public.safety_settings;
create trigger trg_safety_settings_guard_age
  before insert or update on public.safety_settings
  for each row execute function app.safety_settings_guard_age();

-- Journal COMPLET des sites (tous les sites visités, pas seulement les blocages) :
-- même règle que le bien-être — jamais pour un « jeune enfant », jamais après la
-- fin de supervision (docs/02 §5 : fonctions sensibles désactivées pour les 6-10
-- ans). N'agit qu'à l'ACTIVATION : un réglage déjà actif n'est pas modifié.
create or replace function app.filter_policy_guard_age()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.log_allowed
     and (tg_op = 'INSERT' or not old.log_allowed)
     and exists (select 1 from public.children c
                 where c.id = new.child_id
                   and (c.age_profile = 'young_child' or c.supervision_ended_at is not null)) then
    raise exception 'full_history_not_allowed_for_profile' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function app.filter_policy_guard_age() from public, anon, authenticated;

-- Après la fin de supervision : la position ne se réactive plus (aucune collecte
-- n'est possible, mais le registre des accords serait faussé).
create or replace function app.location_settings_guard_ended()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.enabled or new.mode <> 'off')
     and exists (select 1 from public.children c where c.id = new.child_id and c.supervision_ended_at is not null) then
    raise exception 'supervision_ended' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function app.location_settings_guard_ended() from public, anon, authenticated;

drop trigger if exists trg_location_settings_guard_ended on public.location_settings;
create trigger trg_location_settings_guard_ended
  before insert or update on public.location_settings
  for each row execute function app.location_settings_guard_ended();

drop trigger if exists trg_filter_policy_guard_age on public.filter_policy;
create trigger trg_filter_policy_guard_age
  before insert or update on public.filter_policy
  for each row execute function app.filter_policy_guard_age();


-- =============================================================================
-- 4) Fin de supervision (majorité).
-- =============================================================================
create or replace function app.end_supervision(p_child uuid, p_reason text default 'majority')
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_child public.children;
begin
  select c.* into v_child from public.children c where c.id = p_child for update;
  if v_child.id is null or v_child.supervision_ended_at is not null then
    return false;
  end if;

  update public.children
     set supervision_ended_at = now(), supervision_end_reason = p_reason
   where id = p_child;

  -- Appareils retirés : accès coupé à l'instant (0031 : appartenance supprimée,
  -- device.revoked journalisé). L'appli enfant constate le retrait et s'arrête.
  -- LOT 13d : trace de fin d'appareil « majority » écrite AVANT la révocation ; le
  -- déclencheur du LOT 13d (« parent_removed », on conflict do nothing) la garde.
  -- L'appareil lit alors {"state":"removed","reason":"majority"}
  -- (public.device_supervision_state). Sans la table (LOT 13d absent) : rien.
  if to_regclass('app.device_endings') is not null then
    execute $q$
      insert into app.device_endings (device_id, auth_user_id, reason)
      select d.id, d.auth_user_id, 'majority'
      from public.devices d
      where d.child_id = $1 and d.revoked_at is null and d.auth_user_id is not null
      on conflict (device_id) do nothing$q$ using p_child;
  end if;
  update public.devices set revoked_at = now()
   where child_id = p_child and revoked_at is null;

  -- Compte enfant HISTORIQUE (children.user_id + appartenance 'child', sans
  -- appareil lié) : sans cela il garderait l'accès (revue LOT 15).
  if v_child.user_id is not null then
    delete from public.memberships m
     where m.family_id = v_child.family_id and m.user_id = v_child.user_id and m.role = 'child';
    update public.children set user_id = null where id = p_child;
  end if;

  -- Codes d'appairage en cours : expirés.
  update public.pairing_codes set expires_at = now()
   where child_id = p_child and consumed_at is null and expires_at > now();

  -- Réglages de collecte : éteints (visibles ainsi dans la console et l'export).
  update public.location_settings
     set enabled = false, mode = 'off', geofence_alerts_enabled = false
   where child_id = p_child;
  update public.safety_settings set analysis_enabled = false where child_id = p_child and analysis_enabled;
  update public.filter_policy   set log_allowed = false      where child_id = p_child and log_allowed;

  perform app.audit_system(v_child.family_id, 'supervision.ended', p_child, 'children', p_child,
                           jsonb_build_object('reason', p_reason));
  insert into public.child_notices (family_id, child_id, kind, dedupe_key, payload)
  values (v_child.family_id, p_child, 'majority_reached', '', jsonb_build_object('reason', p_reason))
  on conflict (child_id, kind, dedupe_key) do nothing;
  return true;
end;
$$;
revoke execute on function app.end_supervision(uuid, text) from public, anon, authenticated;

-- Après la fin de supervision (ou pour une personne majeure) : ni nouveau code
-- d'appairage, ni nouvel appareil.
create or replace function app.guard_supervision_ended()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.children c
             where c.id = new.child_id
               and (c.supervision_ended_at is not null
                    or (c.birth_date is not null and app.age_years(c.birth_date) >= 18))) then
    raise exception 'supervision_ended' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function app.guard_supervision_ended() from public, anon, authenticated;

drop trigger if exists trg_pairing_codes_guard_supervision on public.pairing_codes;
create trigger trg_pairing_codes_guard_supervision
  before insert on public.pairing_codes
  for each row execute function app.guard_supervision_ended();
drop trigger if exists trg_devices_guard_supervision on public.devices;
create trigger trg_devices_guard_supervision
  before insert on public.devices
  for each row execute function app.guard_supervision_ended();


-- =============================================================================
-- 5) Passe quotidienne. Renvoie des compteurs (observabilité, comme la purge).
--    Idempotente : la rejouer le même jour ne crée rien de plus.
-- =============================================================================
create or replace function app.run_age_maintenance()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r          record;
  v_age      integer;
  v_profile  app.age_profile;
  v_left     integer;
  v_key      text;
  n_profile  integer := 0;
  n_ended    integer := 0;
  n_notice   integer := 0;
  n_error    integer := 0;
  n          integer;
begin
  for r in
    select c.id, c.family_id, c.birth_date, c.age_profile
    from public.children c
    where c.birth_date is not null and c.supervision_ended_at is null
  loop
    -- Un enfant en erreur n'empêche pas de traiter les autres (en particulier
    -- l'arrêt à 18 ans) ; l'erreur est signalée (journal du serveur et compte rendu).
    begin
    v_age := app.age_years(r.birth_date);

    if v_age >= 18 then
      if app.end_supervision(r.id, 'majority') then n_ended := n_ended + 1; end if;
      continue;
    end if;

    v_profile := app.age_profile_for(r.birth_date);
    if v_profile <> r.age_profile then
      -- Le déclencheur recalcule, journalise et dépose la note « profile_changed ».
      update public.children set age_profile = v_profile where id = r.id;
      n_profile := n_profile + 1;
    end if;

    -- 15 ans : une seule note, dans le mois de l'anniversaire (sinon, une fois la
    -- note lue purgée après 90 jours, elle reviendrait chaque trimestre).
    if v_age = 15 and app.today() - (r.birth_date + interval '15 years')::date between 0 and 30 then
      insert into public.child_notices (family_id, child_id, kind, dedupe_key, payload)
      values (r.family_id, r.id, 'age_15', '', jsonb_build_object('age', v_age))
      on conflict (child_id, kind, dedupe_key) do nothing;
      get diagnostics n = row_count; n_notice := n_notice + n;
    end if;

    v_left := app.majority_date(r.birth_date) - app.today();
    v_key := case when v_left <= 7 then '7' when v_left <= 30 then '30' when v_left <= 90 then '90' end;
    if v_key is not null then
      insert into public.child_notices (family_id, child_id, kind, dedupe_key, payload)
      values (r.family_id, r.id, 'majority_soon', v_key,
              jsonb_build_object('days_left', greatest(v_left, 0),
                                 'date', app.majority_date(r.birth_date)))
      on conflict (child_id, kind, dedupe_key) do nothing;
      get diagnostics n = row_count; n_notice := n_notice + n;
    end if;
    exception when others then
      n_error := n_error + 1;
      raise warning 'run_age_maintenance : enfant % : %', r.id, sqlerrm;
    end;
  end loop;

  return jsonb_build_object('profiles_updated', n_profile, 'supervisions_ended', n_ended, 'errors', n_error,
                            'notices_created', n_notice);
end;
$$;
revoke execute on function app.run_age_maintenance() from public, anon, authenticated;
