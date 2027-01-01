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
