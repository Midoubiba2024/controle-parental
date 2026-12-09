-- =============================================================================
-- LOT 17 (4/4, revue de la PR #46) — État des relevés PAR APPAREIL, tenu par le
-- serveur :
--   * applied_interval_min / applied_at : fréquence RÉELLEMENT appliquée par le
--     téléphone (accusé de l'appareil, RPC device_report_ack). Une appli d'avant le
--     LOT 17 n'accuse rien : la console affiche « en attente d'application sur le
--     téléphone » et juge le retard sur la fréquence appliquée (horaire sinon) ;
--   * last_report_at : dernier relevé complet RÉUSSI, même quand il n'a pas ajouté
--     de ligne d'état (contenu inchangé : pas de nouvelle ligne device_status) ;
--   * granted_* : autorisation vue ACCORDÉE au moins une fois depuis l'appairage
--     (maintenu à chaque ligne d'état, insensible à la purge de conservation et à
--     la fenêtre de lecture de la console) : la console distingue « retirée » de
--     « pas encore accordée » (#37) sans dépendre des lignes qu'elle lit.
-- Aucun contenu. Lecture : parents de la famille + l'appareil de l'enfant concerné.
-- Écriture : uniquement par déclencheur et RPC (SECURITY DEFINER).
--
-- Journal : chaque changement de fréquence des relevés est tracé
-- (report_settings.insert / update / delete), avec la nouvelle valeur.
--
-- ADDITIF, IDEMPOTENT.
-- =============================================================================

create table if not exists public.device_report_state (
  device_id             uuid primary key references public.devices (id) on delete cascade,
  family_id             uuid not null references public.families (id) on delete cascade,
  child_id              uuid not null references public.children (id) on delete cascade,
  applied_interval_min  integer,
  applied_at            timestamptz,
  last_report_at        timestamptz,
  granted_usage_access  boolean not null default false,
  granted_overlay       boolean not null default false,
  granted_notifications boolean not null default false,
  granted_location      boolean not null default false,
  updated_at            timestamptz not null default now()
);
create index if not exists idx_device_report_state_child on public.device_report_state (child_id);
do $$ begin
  alter table public.device_report_state
    add constraint device_report_state_interval_bounds
    check (applied_interval_min is null or applied_interval_min between 1 and 240);
exception when duplicate_object then null; end $$;
comment on table public.device_report_state is
  'LOT17 : par appareil — fréquence des relevés appliquée (accusé), dernier relevé réussi, autorisations accordées au moins une fois depuis l''appairage. Aucun contenu.';

alter table public.device_report_state enable row level security;
do $$ begin
  create policy device_report_state_select on public.device_report_state
    for select to authenticated
    using (app.is_parent_of(family_id) or child_id = app.current_child_id());
exception when duplicate_object then null; end $$;
revoke all on public.device_report_state from anon;
revoke insert, update, delete on public.device_report_state from authenticated;
grant select on public.device_report_state to authenticated;

-- --- Autorisations vues accordées (à chaque nouvelle ligne d'état) -----------------
create or replace function app.track_granted_permissions()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(new.perm_usage_access, false) or coalesce(new.perm_overlay, false)
     or coalesce(new.perm_notifications, false) or coalesce(new.perm_location, false) then
    insert into public.device_report_state as s
      (device_id, family_id, child_id, granted_usage_access, granted_overlay, granted_notifications, granted_location)
    values (new.device_id, new.family_id, new.child_id,
            coalesce(new.perm_usage_access, false), coalesce(new.perm_overlay, false),
            coalesce(new.perm_notifications, false), coalesce(new.perm_location, false))
    on conflict (device_id) do update set
      granted_usage_access  = s.granted_usage_access  or excluded.granted_usage_access,
      granted_overlay       = s.granted_overlay       or excluded.granted_overlay,
      granted_notifications = s.granted_notifications or excluded.granted_notifications,
      granted_location      = s.granted_location      or excluded.granted_location,
      updated_at = now()
    where (s.granted_usage_access, s.granted_overlay, s.granted_notifications, s.granted_location)
          is distinct from
          (s.granted_usage_access  or excluded.granted_usage_access,
           s.granted_overlay       or excluded.granted_overlay,
           s.granted_notifications or excluded.granted_notifications,
           s.granted_location      or excluded.granted_location);
  end if;
  return null;
end;
$$;
revoke execute on function app.track_granted_permissions() from public, anon, authenticated;

create or replace trigger trg_l17_track_granted
  after insert on public.device_status
  for each row execute function app.track_granted_permissions();

-- Reprise de l'historique déjà en base (appareils non retirés et retirés).
insert into public.device_report_state as s
  (device_id, family_id, child_id, granted_usage_access, granted_overlay, granted_notifications, granted_location)
select d.device_id, min(d.family_id::text)::uuid, min(d.child_id::text)::uuid,
       coalesce(bool_or(d.perm_usage_access), false), coalesce(bool_or(d.perm_overlay), false),
       coalesce(bool_or(d.perm_notifications), false), coalesce(bool_or(d.perm_location), false)
  from public.device_status d
  join public.devices v on v.id = d.device_id
 group by d.device_id
on conflict (device_id) do update set
  granted_usage_access  = s.granted_usage_access  or excluded.granted_usage_access,
  granted_overlay       = s.granted_overlay       or excluded.granted_overlay,
  granted_notifications = s.granted_notifications or excluded.granted_notifications,
  granted_location      = s.granted_location      or excluded.granted_location;

-- --- Accusé de l'appareil : fréquence appliquée, relevé réussi ----------------------
--   p_interval_min : fréquence que le téléphone applique (1..240) ;
--   p_report       : vrai = un relevé complet vient de réussir (last_report_at).
-- Appareil inconnu, retiré ou d'un autre enfant : 42501. Hors bornes : 22023.
create or replace function public.device_report_ack(p_device uuid, p_interval_min integer, p_report boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_dev public.devices;
  v_row public.device_report_state;
begin
  if p_device is null or not app.device_belongs_to_current_child(p_device) then
    raise exception 'relevés : appareil inconnu ou retiré' using errcode = '42501';
  end if;
  if p_interval_min is null or p_interval_min not between 1 and 240 then
    raise exception 'relevés : fréquence invalide (1 à 240 minutes)' using errcode = '22023';
  end if;
  select * into v_dev from public.devices d where d.id = p_device;
  insert into public.device_report_state as s (device_id, family_id, child_id, applied_interval_min, applied_at, last_report_at)
  values (p_device, v_dev.family_id, v_dev.child_id, p_interval_min, now(), case when p_report then now() end)
  on conflict (device_id) do update set
    applied_at = case when s.applied_interval_min is distinct from excluded.applied_interval_min
                      then now() else coalesce(s.applied_at, now()) end,
    applied_interval_min = excluded.applied_interval_min,
    last_report_at = case when p_report then now() else s.last_report_at end,
    updated_at = now()
  returning * into v_row;
  return jsonb_build_object('applied_interval_min', v_row.applied_interval_min,
                            'applied_at', v_row.applied_at, 'last_report_at', v_row.last_report_at);
end;
$$;
revoke execute on function public.device_report_ack(uuid, integer, boolean) from public, anon;
grant  execute on function public.device_report_ack(uuid, integer, boolean) to authenticated;

comment on function public.device_report_ack(uuid, integer, boolean) is
  'LOT17 : l''appareil accuse la fréquence des relevés qu''il applique, et chaque relevé complet réussi.';

-- --- Journal : changements de fréquence des relevés --------------------------------
-- report_settings n'a pas de colonne id (clé : child_id) : déclencheur dédié.
-- Enfant ou famille en cours de suppression (cascade, RGPD) : rien n'est écrit.
create or replace function app.log_report_settings_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_row    public.report_settings;
  v_uid    uuid := (select u.id from auth.users u where u.id = (select auth.uid()));
  v_role   text;
begin
  if tg_op = 'DELETE' then v_row := old; else v_row := new; end if;
  if tg_op = 'UPDATE' and new.interval_min is not distinct from old.interval_min then
    return null;
  end if;
  if not exists (select 1 from public.children c where c.id = v_row.child_id) then
    return null;
  end if;
  select m.role::text into v_role
    from public.memberships m
   where m.family_id = v_row.family_id and m.user_id = v_uid
   limit 1;
  insert into public.audit_log (family_id, actor_id, actor_role, action,
                                subject_child_id, target_table, target_id, detail)
  values (v_row.family_id, v_uid, v_role, 'report_settings.' || lower(tg_op),
          v_row.child_id, 'report_settings', v_row.child_id,
          case when tg_op = 'DELETE' then '{}'::jsonb
               else jsonb_build_object('fields', jsonb_build_array('interval_min'),
                                       'values', jsonb_build_object('interval_min', v_row.interval_min)) end);
  return null;
end;
$$;
revoke execute on function app.log_report_settings_change() from public, anon, authenticated;

create or replace trigger trg_l17_report_settings_audit
  after insert or update or delete on public.report_settings
  for each row execute function app.log_report_settings_change();

-- --- LOT 15 (s'il est déployé) : nouvelles tables soumises aux mêmes règles -------
do $$ begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
