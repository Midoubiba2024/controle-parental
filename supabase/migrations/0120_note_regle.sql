-- Zb 37. Une note suit la règle de l'application ou de la catégorie.
-- Mêmes RLS que la règle (0007) : parents de sa famille en écriture,
-- parents et seuls appareils de cet enfant en lecture. Les anciens clients
-- continuent à lire et écrire leurs colonnes habituelles sans note.
alter table public.app_rules add column if not exists parent_note text;
alter table public.app_rules enable row level security;
alter table public.app_rules drop constraint if exists app_rules_parent_note_check;
alter table public.app_rules add constraint app_rules_parent_note_check check (
  parent_note is null or (char_length(parent_note) between 1 and 160 and parent_note ~ '[^[:space:]]')
);
comment on column public.app_rules.parent_note is
  'Explication facultative du parent, visible avec cette règle. Sans effet sur la décision.';

-- « Bravo ! » quand l'enfant s'arrête avant la fin : choix du parent, par enfant,
-- allumé au départ. Réglage d'affichage, sans effet sur les limites. Mêmes RLS
-- que le reste de access_policies.
alter table public.access_policies add column if not exists finish_praise boolean not null default true;
comment on column public.access_policies.finish_praise is
  'Féliciter l''enfant qui s''arrête avant la fin de son temps. Sans effet sur la décision.';

-- 0099 : réaffirmer « Bloquer » retire toujours l'accord du jour, une simple
-- correction de texte ne doit jamais provoquer cette décision.
create or replace trigger trg_block_ends_today_allow
  after insert or update of action, target_type, target_value, child_id on public.app_rules
  for each row execute function app.trg_block_ends_today_allow();

-- 0049 à l'identique, sauf la liste des valeurs à exclure. Le journal garde
-- le nom du champ modifié, jamais le texte de la note, même très court.
create or replace function app.log_rule_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_family uuid;
  v_child  uuid;
  -- Acteur : seulement s'il existe encore (voir l'en-tête).
  v_uid    uuid := (select u.id from auth.users u where u.id = (select auth.uid()));
  v_role   text;
  v_id     uuid;
  v_row    jsonb;
  v_detail jsonb := '{}'::jsonb;
  v_fields jsonb;
  v_values jsonb;
  v_label  text;
begin
  if tg_op = 'DELETE' then
    v_family := old.family_id; v_child := old.child_id; v_id := old.id; v_row := to_jsonb(old);
    -- Purge de conservation (app.run_data_retention, marqueur local à sa
    -- transaction) : effacement d'une donnée échue, pas un retrait décidé par
    -- quelqu'un ; le bilan de la purge est dans app.maintenance_state.
    if coalesce(current_setting('app.retention_purge', true), '') = 'on' then
      return old;
    end if;
    -- Effacement en cascade (enfant ou famille supprimé) : rien à journaliser ici.
    if not exists (select 1 from public.children c where c.id = v_child)
       or not exists (select 1 from public.families f where f.id = v_family) then
      return old;
    end if;
  else
    v_family := new.family_id; v_child := new.child_id; v_id := new.id; v_row := to_jsonb(new);
  end if;

  if tg_op = 'UPDATE' then
    select jsonb_agg(n.key order by n.key),
           jsonb_object_agg(n.key, n.value) filter (
             where n.key not in ('center_lat', 'center_lng', 'parent_note')
               and (jsonb_typeof(n.value) in ('boolean', 'number', 'null')
                    or (jsonb_typeof(n.value) = 'string' and char_length(n.value #>> '{}') <= 64)
                    or (jsonb_typeof(n.value) = 'array' and octet_length(n.value::text) <= 512)))
      into v_fields, v_values
    from jsonb_each(v_row) n
    where n.key not in ('updated_at', 'created_at')
      and n.value is distinct from (to_jsonb(old) -> n.key);
    -- Écriture sans aucun changement (ré-enregistrement à l'identique) : pas d'entrée.
    if v_fields is null then
      return new;
    end if;
    -- Seules des références passées à NULL — auteur (*_by : suppression d'un
    -- compte) ou demande d'origine d'un bonus (request_id : demande purgée ou
    -- effacée) : action référentielle ON DELETE SET NULL, pas une modification.
    if not exists (select 1 from jsonb_array_elements_text(v_fields) f
                   where (f.value !~ '_by$' and f.value <> 'request_id') or v_row ->> f.value is not null) then
      return new;
    end if;
    v_detail := jsonb_build_object('fields', v_fields, 'values', coalesce(v_values, '{}'::jsonb));
  end if;

  v_label := left(coalesce(v_row ->> 'name', v_row ->> 'domain', v_row ->> 'app_label',
                           v_row ->> 'package_name'), 80);
  if v_label is not null then
    v_detail := v_detail || jsonb_build_object('label', v_label);
  end if;

  select m.role::text into v_role
  from public.memberships m
  where m.family_id = v_family and m.user_id = v_uid
  limit 1;

  insert into public.audit_log (family_id, actor_id, actor_role, action,
                                subject_child_id, target_table, target_id, detail)
  values (v_family, v_uid, v_role,
          tg_table_name || '.' || lower(tg_op),
          v_child, tg_table_name, v_id, v_detail);

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke execute on function app.log_rule_change() from public, anon;

-- Sauvegarde version 1 : mêmes fonctions et droits qu’en 0108, avec la note
-- facultative sur les règles et le choix de la félicitation. Le retour aux réglages précédents passe aussi par ici.
create or replace function public.settings_export(p_child uuid)
returns jsonb
language plpgsql stable set search_path = ''
as $$
declare
  v_family uuid;
begin
  select c.family_id into v_family from public.children c where c.id = p_child;
  if v_family is null or not app.is_parent_of(v_family) then
    raise exception 'réglages : réservés aux parents de la famille' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'version', 1,
    'rules', (select to_jsonb(r) from (
        select p.daily_limit_minutes, p.shared_limit, p.grace_enabled, p.grace_minutes, p.grace_uses_per_day,
               p.block_new_apps, p.max_content_rating, p.lock_system_settings,
               p.vacation_from, p.vacation_until, p.vacation_keep_bedtime, p.limit_set_aside, p.finish_praise
          from public.access_policies p where p.child_id = p_child) r),
    'day_limits', (select coalesce(jsonb_agg(jsonb_build_object('day_of_week', l.day_of_week, 'limit_minutes', l.limit_minutes)
                                             order by l.day_of_week nulls first), '[]'::jsonb)
                     from public.screen_time_limits l where l.child_id = p_child),
    'apps', (select coalesce(jsonb_agg(jsonb_build_object('target_type', a.target_type, 'target_value', a.target_value,
                                                          'action', a.action, 'daily_limit_minutes', a.daily_limit_minutes,
                                                          'parent_note', a.parent_note)
                                       order by a.target_type, a.target_value), '[]'::jsonb)
               from public.app_rules a where a.child_id = p_child),
    'schedules', (select coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'kind', s.kind, 'enabled', cs.enabled,
                                                               'windows', app.schedule_windows_json(s.id))
                                            order by s.name, s.id), '[]'::jsonb)
                    from public.child_schedules cs join public.schedules s on s.id = cs.schedule_id
                   where cs.child_id = p_child),
    'filter', (select to_jsonb(r) from (
        select f.enabled, f.age_preset, f.blocked_categories, f.safe_search, f.youtube_restriction,
               f.whitelist_only, f.ask_to_browse
          from public.filter_policy f where f.child_id = p_child) r),
    'sites', (select coalesce(jsonb_agg(jsonb_build_object('domain', d.domain, 'action', d.action, 'note', d.note)
                                        order by d.domain), '[]'::jsonb)
                from public.filter_rules d where d.child_id = p_child),
    'places', (select coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'type', g.type, 'center_lat', g.center_lat,
                                                            'center_lng', g.center_lng, 'radius_m', g.radius_m, 'enabled', g.enabled,
                                                            'notify_enter', g.notify_enter, 'notify_exit', g.notify_exit,
                                                            'expected_minute', g.expected_minute, 'expected_days', g.expected_days)
                                         order by g.name, g.id), '[]'::jsonb)
                 from public.geofences g where g.child_id = p_child),
    'report_interval_min', (select r.interval_min from public.report_settings r where r.child_id = p_child));
end;
$$;

create or replace function public.settings_restore(p_child uuid, p_settings jsonb)
returns jsonb
language plpgsql volatile set search_path = ''
as $$
declare
  v_family uuid;
  v_today  date := (now() at time zone 'Europe/Paris')::date;
  v_part   text;
  v_item   jsonb;
  v_wins   jsonb;
  v_id     uuid;
  v_kept   uuid[] := '{}';
begin
  select c.family_id into v_family from public.children c where c.id = p_child;
  if v_family is null or not app.is_parent_of(v_family) then
    raise exception 'réglages : réservés aux parents de la famille' using errcode = '42501';
  end if;
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' or octet_length(p_settings::text) > 1000000 then
    raise exception 'settings_file_invalid' using errcode = '22023';
  end if;
  if p_settings -> 'version' is distinct from '1'::jsonb then
    raise exception 'settings_file_version' using errcode = '22023';
  end if;
  -- Un fichier incomplet ou abîmé ne remet rien : une partie absente n'est jamais lue comme « vide ».
  foreach v_part in array array['day_limits', 'apps', 'schedules', 'sites', 'places'] loop
    if jsonb_typeof(p_settings -> v_part) is distinct from 'array' then
      raise exception 'settings_file_invalid' using errcode = '22023', detail = v_part;
    end if;
  end loop;
  foreach v_part in array array['rules', 'filter'] loop
    if coalesce(jsonb_typeof(p_settings -> v_part), '') not in ('object', 'null') then
      raise exception 'settings_file_invalid' using errcode = '22023', detail = v_part;
    end if;
  end loop;

  begin
    -- Règles générales. Des vacances déjà passées ne reviennent pas.
    if jsonb_typeof(p_settings -> 'rules') = 'null' then
      delete from public.access_policies where child_id = p_child;
    else
      insert into public.access_policies as p (family_id, child_id, daily_limit_minutes, shared_limit, grace_enabled, grace_minutes,
             grace_uses_per_day, block_new_apps, max_content_rating, lock_system_settings, vacation_from, vacation_until, vacation_keep_bedtime, limit_set_aside, finish_praise)
      select v_family, p_child, r.daily_limit_minutes, coalesce(r.shared_limit, true), coalesce(r.grace_enabled, true), coalesce(r.grace_minutes, 1),
             coalesce(r.grace_uses_per_day, 1), coalesce(r.block_new_apps, false), r.max_content_rating, coalesce(r.lock_system_settings, false),
             case when r.vacation_until < v_today then null else r.vacation_from end,
             case when r.vacation_until < v_today then null else r.vacation_until end, coalesce(r.vacation_keep_bedtime, true),
             -- La limite en réserve suit le fichier ; un fichier d'avant 0108 n'en a pas : aucune ne reste.
             case when jsonb_typeof(r.limit_set_aside) = 'object' and octet_length(r.limit_set_aside::text) <= 500 then r.limit_set_aside end,
             coalesce(r.finish_praise, true)
        from jsonb_to_record(p_settings -> 'rules') as r(daily_limit_minutes integer, shared_limit boolean, grace_enabled boolean,
             grace_minutes integer, grace_uses_per_day integer, block_new_apps boolean, max_content_rating text,
             lock_system_settings boolean, vacation_from date, vacation_until date, vacation_keep_bedtime boolean,
             limit_set_aside jsonb, finish_praise boolean)
      on conflict (child_id) do update set
             daily_limit_minutes = excluded.daily_limit_minutes, shared_limit = excluded.shared_limit, grace_enabled = excluded.grace_enabled,
             grace_minutes = excluded.grace_minutes, grace_uses_per_day = excluded.grace_uses_per_day, block_new_apps = excluded.block_new_apps,
             max_content_rating = excluded.max_content_rating, lock_system_settings = excluded.lock_system_settings,
             vacation_from = excluded.vacation_from, vacation_until = excluded.vacation_until, vacation_keep_bedtime = excluded.vacation_keep_bedtime,
             limit_set_aside = excluded.limit_set_aside,
             -- Un ancien fichier sans cette clé garde le choix actuel du parent.
             finish_praise = case when (p_settings -> 'rules') ? 'finish_praise' then excluded.finish_praise else p.finish_praise end;
    end if;

    -- Limites par jour. Une ligne déjà bonne n'est pas réécrite (journal, bonus du jour intacts).
    delete from public.screen_time_limits l
     where l.child_id = p_child
       and not exists (select 1 from jsonb_to_recordset(p_settings -> 'day_limits') as r(day_of_week smallint, limit_minutes integer)
                        where r.day_of_week is not distinct from l.day_of_week and r.limit_minutes = l.limit_minutes);
    insert into public.screen_time_limits (family_id, child_id, day_of_week, limit_minutes)
    select distinct on (r.day_of_week) v_family, p_child, r.day_of_week, r.limit_minutes
      from jsonb_to_recordset(p_settings -> 'day_limits') as r(day_of_week smallint, limit_minutes integer)
     where not exists (select 1 from public.screen_time_limits l where l.child_id = p_child and l.day_of_week is not distinct from r.day_of_week);

    -- Applications.
    delete from public.app_rules a
     where a.child_id = p_child
       and not exists (select 1 from jsonb_to_recordset(p_settings -> 'apps') as r(target_type text, target_value text)
                        where r.target_type = a.target_type::text and r.target_value = a.target_value);
    insert into public.app_rules as a (family_id, child_id, target_type, target_value, action, daily_limit_minutes)
    select v_family, p_child, r.target_type::app.rule_target, r.target_value, r.action::app.rule_action, r.daily_limit_minutes
      from jsonb_to_recordset(p_settings -> 'apps') as r(target_type text, target_value text, action text, daily_limit_minutes integer)
    on conflict (child_id, target_type, target_value) do update
       set action = excluded.action, daily_limit_minutes = excluded.daily_limit_minutes
     where (a.action, a.daily_limit_minutes) is distinct from (excluded.action, excluded.daily_limit_minutes);

    -- Un ancien fichier sans cette clé préserve la note d’une règle conservée.
    -- Une valeur null explicite la retire. Ne pas réécrire action pour une simple
    -- note : cela révoquerait les accords du jour (0099).
    if exists (select 1 from jsonb_array_elements(p_settings -> 'apps') e
                where e.value ? 'parent_note' and jsonb_typeof(e.value -> 'parent_note') not in ('string', 'null')) then
      raise exception 'settings_file_invalid' using errcode = '22023';
    end if;
    update public.app_rules a set parent_note = e.value ->> 'parent_note'
      from jsonb_array_elements(p_settings -> 'apps') e
     where a.child_id = p_child and e.value ? 'parent_note'
       and a.target_type::text = e.value ->> 'target_type' and a.target_value = e.value ->> 'target_value'
       and a.parent_note is distinct from (e.value ->> 'parent_note');

    -- Plannings : partagés par la famille. Celui d'un autre enfant n'est jamais modifié.
    for v_item in select e.value from jsonb_array_elements(p_settings -> 'schedules') e loop
      select coalesce(jsonb_agg(jsonb_build_object('dow_mask', w.dow_mask, 'start_minute', w.start_minute, 'end_minute', w.end_minute)
                                order by w.start_minute, w.end_minute, w.dow_mask), '[]'::jsonb) into v_wins
        from jsonb_to_recordset(v_item -> 'windows') as w(dow_mask smallint, start_minute smallint, end_minute smallint);
      -- Le même existe (mêmes plages) : on le reprend, d'abord celui que l'enfant a déjà.
      select s.id into v_id from public.schedules s
       where s.family_id = v_family and s.name = v_item ->> 'name' and s.kind::text = v_item ->> 'kind'
         and not (s.id = any (v_kept)) and app.schedule_windows_json(s.id) = v_wins
       order by exists (select 1 from public.child_schedules cs where cs.schedule_id = s.id and cs.child_id = p_child) desc, s.created_at, s.id limit 1;
      if v_id is null then
        -- Même nom, autres plages, à cet enfant seul : ses plages sont remplacées.
        select s.id into v_id from public.schedules s
         where s.family_id = v_family and s.name = v_item ->> 'name' and s.kind::text = v_item ->> 'kind' and not (s.id = any (v_kept))
           and exists (select 1 from public.child_schedules cs where cs.schedule_id = s.id and cs.child_id = p_child)
           and not exists (select 1 from public.child_schedules cs where cs.schedule_id = s.id and cs.child_id <> p_child)
         order by s.created_at, s.id limit 1;
        if v_id is null then
          insert into public.schedules (family_id, name, kind) values (v_family, v_item ->> 'name', (v_item ->> 'kind')::app.schedule_kind)
          returning id into v_id;
        else
          delete from public.schedule_windows w where w.schedule_id = v_id;
        end if;
        insert into public.schedule_windows (schedule_id, dow_mask, start_minute, end_minute)
        select v_id, w.dow_mask, w.start_minute, w.end_minute
          from jsonb_to_recordset(v_wins) as w(dow_mask smallint, start_minute smallint, end_minute smallint);
      end if;
      insert into public.child_schedules as cs (family_id, child_id, schedule_id, enabled)
      values (v_family, p_child, v_id, coalesce((v_item ->> 'enabled')::boolean, true))
      on conflict (child_id, schedule_id) do update set enabled = excluded.enabled where cs.enabled <> excluded.enabled;
      v_kept := v_kept || v_id;
    end loop;
    delete from public.child_schedules cs where cs.child_id = p_child and not (cs.schedule_id = any (v_kept));

    -- Filtrage. L'historique complet des sites (log_allowed) et sa durée ne bougent pas.
    if jsonb_typeof(p_settings -> 'filter') = 'null' then
      update public.filter_policy set enabled = false where child_id = p_child and enabled;
    else
      insert into public.filter_policy as f (family_id, child_id, enabled, age_preset, blocked_categories, safe_search, youtube_restriction, whitelist_only, ask_to_browse)
      select v_family, p_child, coalesce(r.enabled, true), r.age_preset::app.age_profile,
             -- Une catégorie que ce serveur ne connaît pas (fichier plus récent) est ignorée.
             array(select k.v from unnest(enum_range(null::app.filter_category)) k(v) where r.blocked_categories ? k.v::text),
             coalesce(r.safe_search, true), r.youtube_restriction::app.youtube_mode, coalesce(r.whitelist_only, false), coalesce(r.ask_to_browse, false)
        from jsonb_to_record(p_settings -> 'filter') as r(enabled boolean, age_preset text, blocked_categories jsonb, safe_search boolean,
             youtube_restriction text, whitelist_only boolean, ask_to_browse boolean)
      on conflict (child_id) do update set
             enabled = excluded.enabled, age_preset = excluded.age_preset, blocked_categories = excluded.blocked_categories, safe_search = excluded.safe_search,
             youtube_restriction = excluded.youtube_restriction, whitelist_only = excluded.whitelist_only, ask_to_browse = excluded.ask_to_browse;
    end if;
    delete from public.filter_rules d
     where d.child_id = p_child and not exists (select 1 from jsonb_to_recordset(p_settings -> 'sites') as r(domain text) where r.domain = d.domain);
    insert into public.filter_rules as d (family_id, child_id, domain, action, note)
    select v_family, p_child, r.domain, r.action::app.filter_rule_action, r.note
      from jsonb_to_recordset(p_settings -> 'sites') as r(domain text, action text, note text)
    on conflict (child_id, domain) do update set action = excluded.action, note = excluded.note
     where (d.action, d.note) is distinct from (excluded.action, excluded.note);

    -- Lieux : retrouvés par leur nom ; un lieu absent du fichier est désactivé, jamais effacé.
    v_kept := '{}';
    for v_item in select e.value from jsonb_array_elements(p_settings -> 'places') e loop
      select g.id into v_id from public.geofences g
       where g.child_id = p_child and g.name = v_item ->> 'name' and not (g.id = any (v_kept)) order by g.created_at, g.id limit 1;
      if v_id is null then
        insert into public.geofences (family_id, child_id, name, type, center_lat, center_lng, radius_m, enabled, notify_enter, notify_exit, expected_minute, expected_days)
        values (v_family, p_child, v_item ->> 'name', (v_item ->> 'type')::app.geofence_type, (v_item ->> 'center_lat')::float8, (v_item ->> 'center_lng')::float8,
                (v_item ->> 'radius_m')::integer, (v_item ->> 'enabled')::boolean, (v_item ->> 'notify_enter')::boolean, (v_item ->> 'notify_exit')::boolean,
                (v_item ->> 'expected_minute')::smallint, coalesce((v_item ->> 'expected_days')::smallint, 62))
        returning id into v_id;
      else
        update public.geofences g set type = (v_item ->> 'type')::app.geofence_type, center_lat = (v_item ->> 'center_lat')::float8,
               center_lng = (v_item ->> 'center_lng')::float8, radius_m = (v_item ->> 'radius_m')::integer, enabled = (v_item ->> 'enabled')::boolean,
               notify_enter = (v_item ->> 'notify_enter')::boolean, notify_exit = (v_item ->> 'notify_exit')::boolean,
               expected_minute = (v_item ->> 'expected_minute')::smallint, expected_days = coalesce((v_item ->> 'expected_days')::smallint, 62)
         where g.id = v_id;
      end if;
      v_kept := v_kept || v_id;
    end loop;
    update public.geofences g set enabled = false where g.child_id = p_child and g.enabled and not (g.id = any (v_kept));

    if jsonb_typeof(p_settings -> 'report_interval_min') = 'number' then
      insert into public.report_settings as r (family_id, child_id, interval_min)
      values (v_family, p_child, (p_settings ->> 'report_interval_min')::integer)
      on conflict (child_id) do update set interval_min = excluded.interval_min where r.interval_min <> excluded.interval_min;
    end if;
  exception
    -- Valeur inconnue, hors limites, doublon ou forme inattendue : rien n'a été changé.
    when data_exception or integrity_constraint_violation or cardinality_violation then
      raise exception 'settings_file_invalid' using errcode = '22023', detail = sqlerrm;
  end;
  return jsonb_build_object(
    'apps', jsonb_array_length(p_settings -> 'apps'), 'sites', jsonb_array_length(p_settings -> 'sites'),
    'schedules', jsonb_array_length(p_settings -> 'schedules'), 'places', jsonb_array_length(p_settings -> 'places'));
end;
$$;
revoke execute on function public.settings_export(uuid) from public, anon;
grant  execute on function public.settings_export(uuid) to authenticated;
revoke execute on function public.settings_restore(uuid, jsonb) from public, anon;
grant  execute on function public.settings_restore(uuid, jsonb) to authenticated;
