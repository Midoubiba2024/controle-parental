-- =============================================================================
-- Lot A7 — Demandes : pouvoir vraiment vider l'historique (ACCORD du parent).
--
-- Constat : les validations de nouvelles applications (kind = 'unblock_app',
-- status = 'approved', payload->>'reason' = 'new_app') sont relues par
-- l'application enfant dans public.requests (PolicyClient.kt). La migration 0086
-- empêchait donc de les effacer, rendant l'historique impossible à vider.
-- De plus, la règle de conservation requests_decided (0050) risquait de les
-- purger automatiquement au bout de 180 jours.
--
-- CE FICHIER (ADDITIF, IDEMPOTENT) :
--   1. Ajoute history_hidden_at sur public.requests.
--   2. Adapte app.history_spec('requests') et public.history_erase :
--      - une demande 'pending' reste protégée (« Répondez-y d'abord ») ;
--      - une validation d'application effacée est retirée de l'historique
--        (history_hidden_at = now()), ses textes libres (child_note, parent_note,
--        answer) sont supprimés et payload est réduit au strict nécessaire
--        (package_name + reason = 'new_app'), mais la ligne reste lisible par le
--        téléphone afin que l'application reste autorisée ;
--      - la réponse JSON annonce hidden_approvals (pour un message clair au parent).
--   3. Exclut les validations de nouvelles applications de la purge automatique
--      requests_decided à 180 jours (app.retention_rules).
-- =============================================================================

alter table public.requests
  add column if not exists history_hidden_at timestamptz;

comment on column public.requests.history_hidden_at is
  'Lot A7 : date de retrait de l''historique des demandes pour une validation d''application encore en vigueur (textes supprimés, autorisation conservée).';

create index if not exists idx_requests_visible_history
  on public.requests (family_id, created_at desc)
  where history_hidden_at is null;

-- 1) Seules les demandes EN ATTENTE restent protégées dans 'requests'.
create or replace function app.history_spec(p_kind text)
returns table (relation text, ts_col text, protect text)
language sql immutable set search_path = ''
as $$
  select s.relation, s.ts_col, s.protect from (values
    ('alerts',    'parent_alerts',   'created_at',
       $p$(t.source_table = 'sos_events' and exists (select 1 from public.sos_events s
            where s.id = t.source_id and s.status::text <> 'resolved'))$p$),
    ('sos',       'sos_events',      'started_at', $p$(t.status::text <> 'resolved')$p$),
    ('battery',   'safety_alerts',   'created_at', 'false'),
    ('locations', 'location_fixes',  'captured_at',
       $p$(t.source::text = 'sos' and exists (select 1 from public.sos_events s
            where s.child_id = t.child_id and s.device_id = t.device_id and s.status::text <> 'resolved'
              and t.captured_at >= s.started_at - interval '2 minutes'))$p$),
    ('zones',     'geofence_events', 'occurred_at', 'false'),
    ('web',       'domain_events',   'occurred_at', 'false'),
    ('requests',  'requests',        'created_at', $p$(t.status::text = 'pending')$p$),
    ('messages',  'messages',        'created_at', 'false'),
    ('calls',     'comm_events',     'occurred_at', 'false'),
    ('wellbeing', 'safety_signals',  'occurred_at', 'false'),
    ('commands',  'commands',        'created_at', $p$(t.status::text in ('pending', 'delivered'))$p$)
  ) s(kind, relation, ts_col, protect)
  where s.kind = p_kind;
$$;
revoke execute on function app.history_spec(text) from public, anon, authenticated;

-- 2) Adapter history_erase pour masquer proprement les validations d'applications
--    (retrait de l'historique + suppression des textes libres, autorisation conservée).
create or replace function public.history_erase(
  p_kind            text,
  p_child_id        uuid    default null,
  p_family_id       uuid    default null,
  p_ids             uuid[]  default null,
  p_periods         jsonb   default null,
  p_older_than_days integer default null,
  p_all             boolean default false,
  p_dry_run         boolean default false
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid           uuid := app.assert_adult();
  v_family        uuid;
  v_spec          record;
  v_scope         text;
  v_mode          text;
  v_cutoff        timestamptz;
  v_ids           uuid[];
  v_approval_ids  uuid[] := '{}';
  v_delete_ids    uuid[] := '{}';
  v_kept          bigint;
  v_count         bigint;
  v_hidden        bigint := 0;
  v_linked        jsonb := '{}'::jsonb;
  v_fix_ids       uuid[] := '{}';
  v_alerts        uuid[];
  v_n             bigint := 0;
  v_n_hidden      bigint := 0;
  v_child         record;
  v_detail        jsonb;
begin
  select * into v_spec from app.history_spec(p_kind);
  if v_spec.relation is null then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  if p_child_id is not null then
    select c.family_id into v_family from public.children c where c.id = p_child_id;
    if p_family_id is not null and p_family_id is distinct from v_family then v_family := null; end if;
  elsif p_kind in ('alerts', 'requests') then
    v_family := p_family_id;
  else
    raise exception 'invalid_scope' using errcode = '22023';
  end if;
  if v_family is null or not app.is_parent_of(v_family) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if (p_ids is not null)::int + (p_periods is not null)::int + (p_older_than_days is not null)::int
     + coalesce(p_all, false)::int <> 1 then
    raise exception 'invalid_scope' using errcode = '22023';
  end if;
  if p_ids is not null then
    if cardinality(p_ids) not between 1 and 5000 then raise exception 'invalid_scope' using errcode = '22023'; end if;
    v_mode := 'selection';
    v_scope := 't.id = any($1)';
  elsif p_periods is not null then
    if jsonb_typeof(p_periods) <> 'array' or jsonb_array_length(p_periods) not between 1 and 400
       or exists (select 1 from jsonb_array_elements(p_periods) e
                   where jsonb_typeof(e) <> 'object' or e ->> 'from' is null or e ->> 'to' is null) then
      raise exception 'invalid_scope' using errcode = '22023';
    end if;
    begin
      perform (e ->> 'from')::timestamptz, (e ->> 'to')::timestamptz from jsonb_array_elements(p_periods) e;
    exception when others then
      raise exception 'invalid_scope' using errcode = '22023';
    end;
    v_mode := 'periods';
    v_scope := format('exists (select 1 from jsonb_array_elements($2) e where t.%1$I >= (e ->> ''from'')::timestamptz
                                  and t.%1$I < (e ->> ''to'')::timestamptz)', v_spec.ts_col);
  elsif p_older_than_days is not null then
    if p_older_than_days not between 1 and 3650 then raise exception 'invalid_scope' using errcode = '22023'; end if;
    v_mode := 'older_than';
    v_cutoff := now() - make_interval(days => p_older_than_days);
    v_scope := format('t.%I < $3', v_spec.ts_col);
  else
    v_mode := 'all';
    v_cutoff := now();
    v_scope := 'true';
  end if;

  perform pg_advisory_xact_lock(hashtext('public.history_erase'), hashtext(v_family::text));

  -- Pour 'requests', ignorer les validations déjà retirées de l'historique.
  v_scope := format('t.family_id = %L and (%L::uuid is null or t.child_id = %L::uuid) and (%s)%s',
                    v_family, p_child_id, p_child_id, v_scope,
                    case when p_kind = 'requests' then ' and t.history_hidden_at is null' else '' end);

  execute format('select coalesce(array_agg(t.id), ''{}''), count(*) filter (where %s)
                    from public.%I t where %s',
                 v_spec.protect, v_spec.relation, v_scope)
     into v_ids, v_kept using p_ids, p_periods, v_cutoff;
  execute format('select coalesce(array_agg(t.id), ''{}'') from public.%I t where t.id = any($1) and not %s',
                 v_spec.relation, v_spec.protect)
     into v_ids using v_ids;

  if v_mode = 'selection' and v_kept > 0 then
    return jsonb_build_object('error', case when p_kind in ('sos', 'alerts', 'locations') then 'sos_open' else 'protected' end,
                              'kind', p_kind, 'kept', v_kept);
  end if;
  v_count := cardinality(v_ids);

  -- Lot A7 : séparer les validations de nouvelles applis (retirées de l'historique
  -- avec effacement des textes, mais autorisation conservée) des demandes supprimées.
  if p_kind = 'requests' and v_count > 0 then
    select coalesce(array_agg(r.id), '{}') into v_approval_ids
      from public.requests r
     where r.id = any(v_ids)
       and r.kind::text = 'unblock_app' and r.status::text = 'approved'
       and r.payload ->> 'reason' = 'new_app';
    select coalesce(array_agg(x), '{}') into v_delete_ids
      from unnest(v_ids) as x
     where not (x = any(v_approval_ids));
    v_hidden := cardinality(v_approval_ids);
  else
    v_delete_ids := v_ids;
  end if;

  if p_kind = 'sos' then
    select coalesce(array_agg(distinct lf.id), '{}') into v_fix_ids
      from public.location_fixes lf
      join public.sos_events s on s.id = any(v_ids)
     where lf.child_id = s.child_id and lf.device_id = s.device_id and lf.source::text = 'sos'
       and lf.captured_at >= s.started_at - interval '2 minutes'
       and lf.captured_at <= coalesce(s.ended_at, now()) + interval '5 minutes'
       and not exists (select 1 from public.sos_events o
                        where o.child_id = lf.child_id and o.device_id = lf.device_id
                          and o.status::text <> 'resolved' and lf.captured_at >= o.started_at - interval '2 minutes');
    v_linked := jsonb_build_object(
      'positions', cardinality(v_fix_ids),
      'photos',    (select count(*) from public.sos_photos x where x.sos_id = any(v_ids)),
      'notes',     (select count(*) from public.sos_notes x where x.sos_id = any(v_ids)),
      'relays',    (select count(*) from app.sos_relay_outbox x where x.sos_id = any(v_ids)));
  elsif p_kind = 'commands' then
    v_linked := jsonb_build_object('receipts', (select count(*) from public.command_receipts r where r.command_id = any(v_ids)));
  end if;
  if p_kind <> 'alerts' then
    select coalesce(array_agg(a.id), '{}') into v_alerts from public.parent_alerts a
     where a.family_id = v_family
       and ((a.source_table = v_spec.relation and a.source_id = any(v_ids))
            or (a.source_table = 'location_fixes' and a.source_id = any(v_fix_ids)));
    v_linked := v_linked || jsonb_build_object('alerts', cardinality(v_alerts));
  end if;

  if coalesce(p_dry_run, false) or v_count = 0 then
    return jsonb_build_object('kind', p_kind, 'scope', v_mode, 'count', v_count, 'kept', v_kept,
                              'hidden_approvals', v_hidden,
                              'linked', v_linked, 'dry_run', coalesce(p_dry_run, false), 'deleted', 0);
  end if;

  for v_child in execute format('select t.child_id, count(*) as n from public.%I t where t.id = any($1) group by t.child_id',
                                v_spec.relation) using v_ids loop
    v_detail := jsonb_build_object('kind', p_kind, 'count', v_child.n, 'scope', v_mode);
    if v_mode = 'older_than' then v_detail := v_detail || jsonb_build_object('days', p_older_than_days); end if;
    if p_child_id is not null then v_detail := v_detail || jsonb_build_object('linked', v_linked); end if;
    perform app.audit(v_family, 'history.erased', v_child.child_id, null, null, v_detail);
  end loop;

  perform app.erase_tombstone(v_spec.relation, v_delete_ids);
  perform app.erase_tombstone('location_fixes', v_fix_ids);
  if p_kind <> 'alerts' then
    delete from public.parent_alerts a where a.id = any(v_alerts);
  end if;
  if cardinality(v_fix_ids) > 0 then
    delete from public.location_fixes lf where lf.id = any(v_fix_ids);
  end if;

  if cardinality(v_delete_ids) > 0 then
    execute format('delete from public.%I t where t.id = any($1) and not %s', v_spec.relation, v_spec.protect)
      using v_delete_ids;
    get diagnostics v_n = row_count;
  end if;

  if p_kind = 'requests' and cardinality(v_approval_ids) > 0 then
    update public.requests r
       set history_hidden_at = now(),
           child_note = null,
           parent_note = null,
           answer = null,
           payload = jsonb_build_object('package_name', r.payload ->> 'package_name', 'reason', 'new_app')
     where r.id = any(v_approval_ids)
       and r.history_hidden_at is null
       and r.status::text = 'approved';
    get diagnostics v_n_hidden = row_count;
  end if;

  if v_cutoff is not null and p_child_id is not null and app.erase_floor_column(v_spec.relation) is not null then
    insert into app.erase_floors as f (child_id, relation, floor_at)
    values (p_child_id, v_spec.relation, v_cutoff)
    on conflict (child_id, relation) do update
      set floor_at = greatest(f.floor_at, excluded.floor_at), updated_at = now();
  end if;

  return jsonb_build_object('kind', p_kind, 'scope', v_mode, 'count', v_count, 'kept', v_kept,
                            'hidden_approvals', v_n_hidden,
                            'linked', v_linked, 'dry_run', false, 'deleted', v_n + v_n_hidden);
end;
$$;
revoke execute on function public.history_erase(text, uuid, uuid, uuid[], jsonb, integer, boolean, boolean) from public, anon;
grant  execute on function public.history_erase(text, uuid, uuid, uuid[], jsonb, integer, boolean, boolean) to authenticated;

-- 3) Exclure les validations de nouvelles applications du nettoyage automatique à 180 jours.
update app.retention_rules
   set condition = 'status <> ''pending'' and not (kind = ''unblock_app'' and status = ''approved'' and payload ->> ''reason'' = ''new_app'')',
       note = 'Demandes traitées ou annulées : 180 jours (les validations d''applications encore en vigueur sont conservées).'
 where name = 'requests_decided';
