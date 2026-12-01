-- =============================================================================
-- LOT 15 (5/8) — Journal (fonction K3) : qui, quoi, pour quel enfant, quand.
--
-- CONTEXTE : seules quelques actions étaient tracées. Les commandes (pause,
-- verrouillage, sonnerie, demande de position), les réglages de position et les
-- consultations sensibles n'apparaissaient pas ; les changements de règles
-- étaient tracés sans dire CE QUI avait changé.
--
-- CE FICHIER :
--   1. app.log_rule_change (0007, 0031) précise désormais ce qui a changé, et
--      n'écrit plus rien quand une écriture ne change aucune valeur.
--   2. Nouveaux déclencheurs : réglages de position, zones, commandes.
--      (Bien-être et filtrage étaient déjà branchés sur app.log_rule_change.)
--      Une commande ne change plus de type, de contenu ni de destinataire après
--      son écriture (command_immutable) : le journal dit ce que l'appareil exécute.
--      Correctif (revue LOT 15) : supprimer le compte d'un parent AUTEUR d'une règle
--      de filtrage ou d'une zone échouait. L'action ON DELETE SET NULL sur
--      created_by déclenchait ce journal avec, pour acteur, le compte en cours de
--      suppression → clé étrangère audit_log.actor_id violée → tout était annulé.
--      Ces mises à NULL référentielles ne sont plus journalisées, et un acteur
--      disparu est inscrit comme NULL.
--   3. public.audit_view : la console signale l'ouverture d'une page sensible
--      (carte, historique des sites, alertes de bien-être, journal des appels).
--      Une entrée au plus par adulte, par enfant et par page toutes les 30 min.
--      LIMITE ASSUMÉE : c'est la console qui signale ; une lecture faite par un
--      autre moyen avec le compte du parent n'est pas tracée (la base ne sait pas
--      déclencher sur une lecture). Les textes de l'interface le disent ainsi.
--   4. public.family_audit_log : le journal pour les adultes, avec le nom de
--      l'adulte (FIGÉ au moment de l'action : audit_log.actor_label) et le
--      prénom de l'enfant. Pagination par curseur (created_at, id).
--   5. public.child_audit_log : le journal de l'ENFANT, réservé à son appareil
--      (ses entrées + les arrivées et départs d'adultes dans la famille).
--      La règle d'accès existante (0001, audit_select) limite déjà l'enfant à ses
--      propres entrées ; cette RPC y ajoute le nom de l'adulte. Contrat : docs/18.
--
-- Le journal ne contient jamais de contenu : ni texte d'un message, ni position,
-- ni adresse e-mail.
-- ADDITIF, IDEMPOTENT. Dépend de 0047 (app.audit_system).
-- =============================================================================


-- =============================================================================
-- 1) Changements de règles : détail de ce qui a changé.
--    Tables branchées : access_policies, screen_time_limits, app_rules,
--    child_schedules, filter_policy, filter_rules, safety_settings (existant),
--    + location_settings, geofences (ce lot). Toutes ont id, family_id, child_id.
--    detail = { "fields": [colonnes modifiées], "values": { colonne: nouvelle
--    valeur } (booléens, nombres, textes courts ; jamais de coordonnées),
--    "label": nom de la zone / du domaine / de l'application, si la ligne en a un }.
-- =============================================================================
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
             where n.key not in ('center_lat', 'center_lng')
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

drop trigger if exists trg_location_settings_audit on public.location_settings;
create trigger trg_location_settings_audit
  after insert or update or delete on public.location_settings
  for each row execute function app.log_rule_change();
drop trigger if exists trg_geofences_audit on public.geofences;
create trigger trg_geofences_audit
  after insert or update or delete on public.geofences
  for each row execute function app.log_rule_change();


-- =============================================================================
-- 2) Commandes envoyées à l'appareil : pause, reprise, verrouillage, sonnerie,
--    message, demande de position. Action « command.<type> ». Le contenu d'un
--    message n'est PAS recopié dans le journal.
-- =============================================================================
create or replace function app.log_command()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform app.audit_system(new.family_id, 'command.' || new.type::text, new.child_id,
                             'commands', new.id, jsonb_build_object('device_id', new.device_id));
  elsif new.status = 'cancelled' and old.status is distinct from new.status then
    perform app.audit_system(new.family_id, 'command.cancelled', new.child_id,
                             'commands', new.id, jsonb_build_object('type', new.type));
  end if;
  return new;
end;
$$;
revoke execute on function app.log_command() from public, anon, authenticated;

drop trigger if exists trg_commands_audit on public.commands;
create trigger trg_commands_audit
  after insert or update of status on public.commands
  for each row execute function app.log_command();

-- Suppression directe d'un appareil (règle devices_del de 0001, ouverte aux
-- adultes) : tracée. Rien n'est écrit quand l'appareil part avec son enfant ou
-- sa famille (cascade : l'enfant n'existe déjà plus).
create or replace function app.log_device_deleted()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.child_id is not null
     and exists (select 1 from public.children c where c.id = old.child_id) then
    perform app.audit(old.family_id, 'device.deleted', old.child_id, 'devices', old.id, '{}'::jsonb);
  end if;
  return old;
end;
$$;
revoke execute on function app.log_device_deleted() from public, anon, authenticated;

drop trigger if exists trg_devices_deleted_audit on public.devices;
create trigger trg_devices_deleted_audit
  after delete on public.devices
  for each row execute function app.log_device_deleted();

-- Une commande est un fait : une fois écrite, son type, son contenu et ses
-- destinataires ne changent plus, pour PERSONNE (adulte compris). Sinon le
-- journal (écrit à l'insertion : « command.resume ») ne dirait plus ce que
-- l'appareil exécute (« locate »). Seuls changent le statut, les dates et les
-- mises à NULL référentielles (suppression d'un appareil ou d'un compte).
create or replace function app.commands_immutable()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.type is distinct from old.type
     or new.payload is distinct from old.payload
     or new.family_id is distinct from old.family_id
     or (new.child_id is distinct from old.child_id and new.child_id is not null)
     or (new.device_id is distinct from old.device_id and new.device_id is not null) then
    raise exception 'command_immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function app.commands_immutable() from public, anon, authenticated;

drop trigger if exists trg_commands_immutable on public.commands;
create trigger trg_commands_immutable
  before update of type, payload, family_id, child_id, device_id on public.commands
  for each row execute function app.commands_immutable();


-- =============================================================================
-- 2 bis) Revue de conformité LOT 15 : la page de connexion promet que les règles
--     sont journalisées. Manquaient : bonus de temps, réponses aux demandes de
--     l'enfant, plannings horaires (réutilisables, au niveau de la famille).
-- =============================================================================

-- Bonus de temps (time_grants a id, family_id, child_id : même journal que les règles).
drop trigger if exists trg_time_grants_audit on public.time_grants;
create trigger trg_time_grants_audit
  after insert or update or delete on public.time_grants
  for each row execute function app.log_rule_change();

-- Réponse d'un parent à une demande de l'enfant (temps, application, site).
create or replace function app.log_request_decision()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.status = 'pending' and new.status in ('approved', 'denied') then
    perform app.audit_system(new.family_id, 'request.decided', new.child_id, 'requests', new.id,
                             jsonb_build_object('kind', new.kind, 'status', new.status));
  end if;
  return new;
end;
$$;
revoke execute on function app.log_request_decision() from public, anon, authenticated;

drop trigger if exists trg_requests_decision_audit on public.requests;
create trigger trg_requests_decision_audit
  after update of status on public.requests
  for each row execute function app.log_request_decision();

-- Plannings horaires : au niveau de la FAMILLE (un planning sert à plusieurs
-- enfants ; son attribution à un enfant est déjà tracée par child_schedules).
-- Action « schedules.<op> » ou « schedule_windows.<op> », sans enfant concerné.
-- Rien n'est écrit pendant l'effacement en cascade d'une famille ou d'un planning.
create or replace function app.log_schedule_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_row      jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  v_schedule uuid;
  v_family   uuid;
  v_name     text;
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'updated_at' - 'created_by') = (to_jsonb(old) - 'updated_at' - 'created_by') then
    return new;   -- aucun changement réel (ou seulement l'auteur effacé)
  end if;
  v_schedule := case when tg_table_name = 'schedules' then (v_row ->> 'id')::uuid
                     else (v_row ->> 'schedule_id')::uuid end;
  select s.family_id, s.name into v_family, v_name from public.schedules s where s.id = v_schedule;
  if v_family is null and tg_table_name = 'schedules' then
    v_family := (v_row ->> 'family_id')::uuid; v_name := v_row ->> 'name';
  end if;
  if v_family is null or not exists (select 1 from public.families f where f.id = v_family)
     or (tg_table_name = 'schedule_windows' and not exists (select 1 from public.schedules s where s.id = v_schedule)) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  perform app.audit_system(v_family, tg_table_name || '.' || lower(tg_op), null, tg_table_name,
                           (v_row ->> 'id')::uuid, jsonb_build_object('label', left(v_name, 80)));
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke execute on function app.log_schedule_change() from public, anon, authenticated;

drop trigger if exists trg_schedules_audit on public.schedules;
create trigger trg_schedules_audit
  after insert or update or delete on public.schedules
  for each row execute function app.log_schedule_change();
drop trigger if exists trg_schedule_windows_audit on public.schedule_windows;
create trigger trg_schedule_windows_audit
  after insert or update or delete on public.schedule_windows
  for each row execute function app.log_schedule_change();


-- =============================================================================
-- 3) Consultations sensibles, signalées par la console.
--    p_what : location_map | web_history | wellbeing_alerts | call_log.
--    Renvoie { logged: true } ou { logged: false } (déjà tracée il y a moins de
--    30 minutes par le même adulte pour le même enfant et la même page).
-- =============================================================================
create or replace function public.audit_view(p_child_id uuid, p_what text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid    uuid := app.assert_adult();
  v_family uuid;
  v_action text;
begin
  if p_what is null or p_what not in ('location_map', 'web_history', 'wellbeing_alerts', 'call_log') then
    raise exception 'invalid_view' using errcode = '22023';
  end if;
  select c.family_id into v_family from public.children c where c.id = p_child_id;
  if v_family is null or not app.is_parent_of(v_family) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_action := 'view.' || p_what;

  -- Sérialise les appels du même adulte (deux onglets) : limite exacte.
  perform pg_advisory_xact_lock(hashtext('public.audit_view'), hashtext(v_uid::text || p_child_id::text));
  if exists (select 1 from public.audit_log a
             where a.subject_child_id = p_child_id and a.actor_id = v_uid and a.action = v_action
               and a.created_at > now() - interval '30 minutes') then
    return jsonb_build_object('logged', false);
  end if;
  perform app.audit(v_family, v_action, p_child_id, 'children', p_child_id, '{}'::jsonb);
  return jsonb_build_object('logged', true);
end;
$$;
revoke execute on function public.audit_view(uuid, text) from public, anon;
grant  execute on function public.audit_view(uuid, text) to authenticated;


-- =============================================================================
-- 4) Lecture du journal par les ADULTES, avec les noms.
--    Nom de l'auteur FIGÉ à l'écriture (audit_log.actor_label) : un adulte qui
--    change de nom ne réécrit pas l'historique ('' = pas de nom à ce moment-là).
--    Les entrées antérieures au LOT 15 (actor_label NULL) gardent le nom actuel.
-- =============================================================================
alter table public.audit_log add column if not exists actor_label text;

create or replace function app.audit_snapshot_actor()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.actor_id is not null and new.actor_label is null then
    new.actor_label := coalesce((select m.display_name from public.memberships m
                                 where m.family_id = new.family_id and m.user_id = new.actor_id
                                   and m.role in ('owner', 'parent', 'guardian')), '');
  end if;
  return new;
end;
$$;
revoke execute on function app.audit_snapshot_actor() from public, anon, authenticated;

drop trigger if exists trg_audit_snapshot_actor on public.audit_log;
create trigger trg_audit_snapshot_actor
  before insert on public.audit_log
  for each row execute function app.audit_snapshot_actor();

-- =============================================================================
-- 4 bis) Lecture du journal par les ADULTES, avec les noms.
--    actor_name : nom affiché choisi par l'adulte, à défaut son e-mail ; NULL si
--    le compte n'existe plus ou si l'action vient du système.
--    target_name : pour les actions sur un adulte (member.*), son nom.
--    p_child_id : filtre facultatif ; pagination par curseur (p_before,
--    p_before_id) = (created_at, id) de la dernière entrée reçue : aucune entrée
--    sautée même quand plusieurs partagent le même instant.
-- =============================================================================
drop function if exists public.family_audit_log(uuid, integer, timestamptz, uuid);
create or replace function public.family_audit_log(
  p_family_id uuid, p_limit integer default 50, p_before timestamptz default null,
  p_child_id uuid default null, p_before_id uuid default null
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_family_id is null or not app.is_parent_of(p_family_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc)
    from (
      select a.id, a.action, a.actor_id, a.actor_role, a.subject_child_id, a.target_table,
             a.target_id, a.detail, a.created_at,
             coalesce(case when a.actor_label is null then am.display_name
                           else nullif(a.actor_label, '') end, au.email) as actor_name,
             c.display_name as child_name,
             case when a.target_table = 'memberships'
                  then coalesce(tm.display_name, tu.email) end as target_name
      from public.audit_log a
      left join public.memberships am on am.family_id = a.family_id and am.user_id = a.actor_id
                                     and am.role in ('owner', 'parent', 'guardian')
      left join auth.users au on au.id = am.user_id
      left join public.children c on c.id = a.subject_child_id
      left join public.memberships tm on a.target_table = 'memberships'
                                     and tm.family_id = a.family_id and tm.user_id = a.target_id
      left join auth.users tu on tu.id = tm.user_id
      where a.family_id = p_family_id
        and (p_child_id is null or a.subject_child_id = p_child_id)
        and (p_before is null
             or (p_before_id is null and a.created_at < p_before)
             or (p_before_id is not null and (a.created_at, a.id) < (p_before, p_before_id)))
      order by a.created_at desc, a.id desc
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) x
  ), '[]'::jsonb);
end;
$$;
revoke execute on function public.family_audit_log(uuid, integer, timestamptz, uuid, uuid) from public, anon;
grant  execute on function public.family_audit_log(uuid, integer, timestamptz, uuid, uuid) to authenticated;


-- =============================================================================
-- 5) Lecture du journal par l'ENFANT (son appareil appairé, non révoqué).
--    Entrées renvoyées : celles qui le concernent (subject_child_id = lui), plus
--    les arrivées, départs et changements de rôle des adultes de SA famille (il
--    doit savoir qui peut voir ses données). Jamais les entrées d'un frère ou
--    d'une sœur, jamais une autre famille, jamais d'adresse e-mail.
--    Chaque entrée : { id, action, actor_role, actor_name, created_at, detail }.
--    actor_name : nom de l'adulte au moment de l'action (NULL s'il n'en avait pas).
--    Pagination : (p_before, p_before_id) comme family_audit_log.
-- =============================================================================
drop function if exists public.child_audit_log(integer, timestamptz);
create or replace function public.child_audit_log(
  p_limit integer default 50, p_before timestamptz default null, p_before_id uuid default null
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_child  uuid := app.current_child_id();
  v_family uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  select c.family_id into v_family from public.children c where c.id = v_child;
  if v_child is null or v_family is null then
    raise exception 'device_required' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc)
    from (
      select a.id, a.action, a.actor_role,
             case when a.actor_label is null then am.display_name
                  else nullif(a.actor_label, '') end as actor_name,
             a.created_at, a.detail
      from public.audit_log a
      left join public.memberships am on am.family_id = a.family_id and am.user_id = a.actor_id
                                     and am.role in ('owner', 'parent', 'guardian')
      where a.family_id = v_family
        and (a.subject_child_id = v_child
             or (a.subject_child_id is null
                 and a.action in ('member.joined', 'member.removed', 'member.left',
                                  'member.role_changed', 'member.owner_transferred',
                                  'member.renamed')))
        and (p_before is null
             or (p_before_id is null and a.created_at < p_before)
             or (p_before_id is not null and (a.created_at, a.id) < (p_before, p_before_id)))
      order by a.created_at desc, a.id desc
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) x
  ), '[]'::jsonb);
end;
$$;
revoke execute on function public.child_audit_log(integer, timestamptz, uuid) from public, anon;
grant  execute on function public.child_audit_log(integer, timestamptz, uuid) to authenticated;
