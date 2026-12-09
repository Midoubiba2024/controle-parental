-- =============================================================================
-- LOT 17 (1/3) — Fréquence des relevés réglable par enfant, plancher de la
-- position périodique abaissé à 1 minute (tickets #40, #37).
--
-- « Relevé » = temps d'écran agrégé, inventaire des applis, journal d'appels
-- (MÉTADONNÉES, si activé) et état de l'appareil (device_status). Il était envoyé
-- toutes les heures (WorkManager) ; le parent choisit désormais 1, 5, 15, 30, 45,
-- 60 min ou une valeur personnalisée de 1 à 240 min (défaut 15 min).
--
-- Ce réglage NE TOUCHE PAS : le SOS (instantané, position en direct ~12 s), ni le
-- canal des commandes (« Faire sonner », messages, pause, verrouillage, réponses
-- aux demandes : ~15 s). Les remontées restent idempotentes (upsert).
--
-- Bornes contrôlées CÔTÉ SERVEUR (CHECK + RPC + RLS), jamais seulement dans la
-- console. Transparence : l'enfant lit son propre réglage (affiché dans « Mes
-- données »). Volume : le temps d'écran et l'inventaire sont mis à jour sur place
-- (upsert) ; une ligne d'état de l'appareil n'est ajoutée que si son contenu a
-- changé (sinon seul l'horodatage du dernier relevé avance, 0060) ou au plus tard
-- toutes les heures.
--
-- ADDITIF, IDEMPOTENT (rejouable).
-- =============================================================================

-- --- 1) report_settings : un réglage par enfant ----------------------------------
create table if not exists public.report_settings (
  child_id      uuid primary key references public.children (id) on delete cascade,
  family_id     uuid not null references public.families (id) on delete cascade,
  interval_min  integer not null default 15,
  updated_by    uuid references auth.users (id) on delete set null,
  updated_at    timestamptz not null default now(),
  created_at    timestamptz not null default now()
);
create index if not exists idx_report_settings_family on public.report_settings (family_id);

do $$ begin
  alter table public.report_settings
    add constraint report_settings_interval_bounds check (interval_min between 1 and 240);
exception when duplicate_object then null; end $$;

-- Identifiant de ligne : le journal des règles (app.log_rule_change, 0007/0049) en a
-- besoin (cible de l'entrée).
alter table public.report_settings add column if not exists id uuid not null default gen_random_uuid();
do $$ begin
  alter table public.report_settings add constraint report_settings_id_key unique (id);
exception when duplicate_object or duplicate_table then null; end $$;

-- Journal : chaque changement de fréquence (report_settings.insert / update / delete,
-- champs et valeurs modifiés), comme les autres règles.
create or replace trigger trg_report_settings_audit
  after insert or update or delete on public.report_settings
  for each row execute function app.log_rule_change();

comment on table public.report_settings is
  'LOT17 : fréquence des relevés (usage, inventaire, appels — métadonnées —, état de l''appareil) par enfant, 1 à 240 min. Sans ligne : 15 min. Ni le SOS ni les commandes n''y sont soumis. Un relevé sans changement ne crée pas de nouvelle ligne d''état (0060 : device_report_state.last_report_at).';

create or replace trigger trg_report_settings_touch before update on public.report_settings
  for each row execute function app.touch_updated_at();

alter table public.report_settings enable row level security;

-- Lecture : parent de la famille + l'enfant concerné (transparence). Écriture :
-- parent uniquement, famille ↔ enfant vérifiés. Jamais un autre enfant du foyer.
do $$ begin
  create policy report_settings_select on public.report_settings
    for select to authenticated
    using (app.is_parent_of(family_id) or child_id = app.current_child_id());
exception when duplicate_object then null; end $$;
do $$ begin
  create policy report_settings_insert on public.report_settings
    for insert to authenticated
    with check (app.is_parent_of(family_id)
                and family_id = (select c.family_id from public.children c where c.id = child_id));
exception when duplicate_object then null; end $$;
do $$ begin
  create policy report_settings_update on public.report_settings
    for update to authenticated
    using (app.is_parent_of(family_id))
    with check (app.is_parent_of(family_id)
                and family_id = (select c.family_id from public.children c where c.id = child_id));
exception when duplicate_object then null; end $$;
do $$ begin
  create policy report_settings_delete on public.report_settings
    for delete to authenticated using (app.is_parent_of(family_id));
exception when duplicate_object then null; end $$;

revoke all on public.report_settings from anon;
grant select, insert, update, delete on public.report_settings to authenticated;

-- --- 2) RPC du parent : messages d'erreur clairs, bornes revérifiées -------------
--   22023 : fréquence hors bornes (1 à 240 min) ;
--   42501 : enfant inconnu ou d'une autre famille (aucun oracle : même erreur).
create or replace function public.set_report_interval(p_child uuid, p_minutes integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_family uuid;
  v_row    public.report_settings;
begin
  -- LOT 15 (s'il est déployé) : appelant = adulte authentifié, double
  -- authentification respectée. Appel dynamique : la migration reste valable
  -- avant comme après le LOT 15.
  if to_regprocedure('app.assert_adult()') is not null then
    execute 'select app.assert_adult()';
  end if;
  if p_minutes is null or p_minutes not between 1 and 240 then
    raise exception 'relevés : fréquence invalide (1 à 240 minutes)' using errcode = '22023';
  end if;
  select c.family_id into v_family from public.children c where c.id = p_child;
  if v_family is null or not app.is_parent_of(v_family) then
    raise exception 'relevés : enfant inconnu' using errcode = '42501';
  end if;

  insert into public.report_settings as r (child_id, family_id, interval_min, updated_by)
  values (p_child, v_family, p_minutes, (select auth.uid()))
  on conflict (child_id) do update
    set interval_min = excluded.interval_min,
        updated_by   = excluded.updated_by
  returning * into v_row;

  return jsonb_build_object('child_id', v_row.child_id, 'interval_min', v_row.interval_min,
                            'updated_at', v_row.updated_at);
end;
$$;
revoke execute on function public.set_report_interval(uuid, integer) from public, anon;
grant  execute on function public.set_report_interval(uuid, integer) to authenticated;

comment on function public.set_report_interval(uuid, integer) is
  'LOT17 : le parent règle la fréquence des relevés d''un enfant (1 à 240 min).';

-- --- 3) Position périodique : plancher abaissé de 5 min à 1 min ------------------
-- La console avertit (batterie) sous 5 min. Contrainte d'origine sans nom (0012) :
-- nom par défaut de PostgreSQL, retirée puis remplacée par une contrainte nommée.
alter table public.location_settings
  drop constraint if exists location_settings_periodic_interval_sec_check;
do $$ begin
  alter table public.location_settings
    add constraint location_settings_periodic_interval_bounds
    check (periodic_interval_sec between 60 and 21600);
exception when duplicate_object then null; end $$;

-- --- 4) LOT 15 (s'il est déployé) : nouvelles tables soumises aux mêmes règles -----
-- (double authentification, gardes de famille). Sans le LOT 15 : sans effet.
do $$ begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
