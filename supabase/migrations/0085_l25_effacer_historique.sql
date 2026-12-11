-- =============================================================================
-- LOT 25 — Effacer tout ou partie des historiques (demande du parent, 10/12/2026).
--
-- « Je veux qu'on puisse supprimer ce qu'on veut des historiques, soit la
--   totalité, soit une partie. »
--
-- CE FICHIER :
--   1. public.history_erase(...) : SEULE porte d'effacement des historiques.
--      SECURITY DEFINER ; adulte de la famille uniquement (app.assert_adult :
--      jamais un appareil, jamais une session anonyme, double authentification si
--      activée ; app.is_parent_of : famille de l'enfant) ; aucune clé de service.
--      Historiques : alerts, sos, battery, locations, zones, web, requests,
--      messages, calls, wellbeing, commands.
--      Portée : une SÉLECTION (identifiants), des PÉRIODES ([from, to[, ex. des
--      jours de positions), « plus ancien que N jours », ou « tout ».
--      p_dry_run = true : rien n'est effacé, la réponse annonce ce qui partirait
--      (confirmation de la console : nombre d'éléments et ce qui part avec).
--   2. Cascade COMPLÈTE, sans ligne orpheline :
--        * un SOS emporte ses messages (sos_notes), ses photos (sos_photos et
--          l'image app.sos_photo_blobs — les photos sont gardées EN BASE, pas dans
--          Supabase Storage, 0073), ses relais SMS / WhatsApp (app.sos_relay_outbox),
--          ses positions SOS (location_fixes source 'sos' de l'épisode) et ses
--          alertes (« SOS », « Fin du SOS ») ;
--        * toute ligne effacée emporte les alertes qui la désignent
--          (parent_alerts.source_table / source_id), elles-mêmes avec leurs marques
--          de lecture et leur file d'envoi (on delete cascade) ;
--        * une commande emporte son accusé (command_receipts, on delete cascade).
--   3. Ce qui N'EST PAS effaçable :
--        * un SOS EN COURS (actif ou « Aide en route »), ses positions et ses
--          alertes : il faut d'abord le clôturer. Désigné dans une sélection :
--          refus de toute l'opération ({"error":"sos_open"}) ; avec « tout » ou
--          « plus ancien que » : conservé et compté (kept) ;
--        * une demande EN ATTENTE, et la validation d'une NOUVELLE appli encore en
--          vigueur (l'appareil la relit dans requests : l'effacer rebloquerait
--          l'appli en silence — invariant (a)) ;
--        * une commande pas encore exécutée (pending, delivered) ;
--        * les preuves d'accord (consents) et le journal (audit_log) : ce ne sont
--          pas des historiques effaçables, aucune branche ne les touche.
--   4. Transparence (invariant du projet : jamais d'effacement silencieux) :
--      chaque effacement AJOUTE au journal une ligne « history.erased » par enfant
--      concerné, SANS contenu : { kind, count, linked, scope, days }. L'enfant la
--      voit dans « Mon journal » (public.child_audit_log : subject_child_id).
--   5. Rien ne revient par l'appareil (docs/25 §4) :
--        * app.erased_keys : « pierre tombale » de chaque ligne effacée dont la clé
--          est choisie par l'appareil (positions : appareil + instant ; appels :
--          clé naturelle ; SOS et demandes : identifiant). Un renvoi identique
--          (réponse perdue, position de repli répétée pendant un SOS, filigrane du
--          journal d'appels non avancé) est ignoré ;
--        * app.erase_floors : « plancher » par enfant et par historique, posé par
--          « tout » (maintenant) ou « plus ancien que N jours » : une ligne datée
--          d'avant, arrivée APRÈS l'effacement (file hors ligne), est ignorée ;
--        * déclencheur BEFORE INSERT « aa_erase_guard » : la ligne est ignorée
--          (RETURN NULL : ni erreur pour l'appareil, ni alerte, ni relais).
--        JAMAIS sur un SOS déclenché par l'enfant (seul un identifiant effacé est
--        ignoré ; jamais de plancher sur sos_events) ni sur une position SOS
--        (plancher non appliqué aux positions source 'sos').
--      Les pierres tombales sont gardées 400 jours (registre de conservation).
--   6. Les durées de conservation automatiques (0050, 0044) restent en place.
--
-- ADDITIF, IDEMPOTENT. Dépend de 0045 (app.assert_adult), 0049 (journal),
-- 0050 (app.retention_rules), 0070–0073 (SOS enrichi).
-- =============================================================================

-- --- 1) Pierres tombales et planchers --------------------------------------------
create table if not exists app.erased_keys (
  relation   text not null,
  row_key    text not null,
  child_id   uuid not null references public.children (id) on delete cascade,
  erased_at  timestamptz not null default now(),
  primary key (relation, row_key)
);
create index if not exists idx_erased_keys_child on app.erased_keys (child_id);
create index if not exists idx_erased_keys_time  on app.erased_keys (erased_at);
alter table app.erased_keys enable row level security;
revoke all on table app.erased_keys from public, anon, authenticated;
comment on table app.erased_keys is
  'LOT25 : clé (choisie par l''appareil) de chaque ligne d''historique effacée par un parent ; un renvoi identique est ignoré (aa_erase_guard). Aucune donnée : une clé technique. 400 jours.';

create table if not exists app.erase_floors (
  child_id   uuid not null references public.children (id) on delete cascade,
  relation   text not null,
  floor_at   timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (child_id, relation)
);
alter table app.erase_floors enable row level security;
revoke all on table app.erase_floors from public, anon, authenticated;
comment on table app.erase_floors is
  'LOT25 : plancher posé par « tout effacer » / « plus ancien que N jours » ; une ligne de l''appareil datée d''avant est ignorée (aa_erase_guard). Jamais pour un SOS ni une position SOS.';

insert into app.retention_rules (name, relation, ts_expr, keep, condition, note) values
  ('erased_keys', 'app.erased_keys', 'erased_at', interval '400 days', null,
   'Pierres tombales de l''effacement manuel (LOT 25) : 400 jours (plus que toute conservation d''historique).')
on conflict (name) do update
  set relation = excluded.relation, ts_expr = excluded.ts_expr, keep = excluded.keep,
      condition = excluded.condition, note = excluded.note;

-- Clé d'une ligne, identique à l'écriture (déclencheur) et à l'effacement (RPC).
-- Instants en secondes depuis l'époque : indépendant du fuseau de la session.
create or replace function app.erase_key(p_relation text, p_row jsonb)
returns text
language sql immutable set search_path = ''
as $$
  select case p_relation
    when 'location_fixes' then (p_row ->> 'device_id') || '|'
                               || extract(epoch from (p_row ->> 'captured_at')::timestamptz)::text
    when 'comm_events'    then (p_row ->> 'device_id') || '|'
                               || extract(epoch from (p_row ->> 'occurred_at')::timestamptz)::text || '|'
                               || coalesce(p_row ->> 'counterparty_hash', '') || '|'
                               || coalesce(p_row ->> 'direction', '')
    else p_row ->> 'id'
  end;
$$;
revoke execute on function app.erase_key(text, jsonb) from public, anon, authenticated;

-- Historiques dont une pierre tombale a un sens (clé choisie par l'appareil).
create or replace function app.erase_keyed(p_relation text)
returns boolean language sql immutable set search_path = ''
as $$ select p_relation in ('location_fixes', 'comm_events', 'sos_events', 'requests'); $$;
revoke execute on function app.erase_keyed(text) from public, anon, authenticated;

-- Colonne de date comparée au plancher (NULL : pas de plancher pour ce tableau).
create or replace function app.erase_floor_column(p_relation text)
returns text language sql immutable set search_path = ''
as $$
  select case p_relation
    when 'location_fixes'  then 'captured_at'
    when 'comm_events'     then 'occurred_at'
    when 'domain_events'   then 'occurred_at'
    when 'geofence_events' then 'occurred_at'
    when 'safety_signals'  then 'occurred_at'
  end;
$$;
revoke execute on function app.erase_floor_column(text) from public, anon, authenticated;

create or replace function app.erase_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_row   jsonb := to_jsonb(new);
  v_col   text  := app.erase_floor_column(tg_table_name);
  v_floor timestamptz;
begin
  if app.erase_keyed(tg_table_name)
     and exists (select 1 from app.erased_keys k
                  where k.relation = tg_table_name and k.row_key = app.erase_key(tg_table_name, v_row)) then
    return null;
  end if;
  -- Plancher : jamais pour une position SOS (le SOS passe toujours).
  if v_col is not null and not (tg_table_name = 'location_fixes' and v_row ->> 'source' = 'sos') then
    select f.floor_at into v_floor from app.erase_floors f
     where f.child_id = (v_row ->> 'child_id')::uuid and f.relation = tg_table_name;
    if v_floor is not null and (v_row ->> v_col)::timestamptz < v_floor then
      return null;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function app.erase_guard() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['location_fixes', 'comm_events', 'sos_events', 'requests',
                           'domain_events', 'geofence_events', 'safety_signals'] loop
    execute format('drop trigger if exists aa_erase_guard on public.%I', t);
    execute format('create trigger aa_erase_guard before insert on public.%I
                      for each row execute function app.erase_guard()', t);
  end loop;
end $$;

-- --- 2) Description des historiques ---------------------------------------------
-- relation, colonne de date, condition « protégé » (SQL sur l'alias t).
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
    ('requests',  'requests',        'created_at',
       $p$(t.status::text = 'pending' or (t.kind::text = 'unblock_app' and t.status::text = 'approved'
            and t.payload ->> 'reason' = 'new_app'))$p$),
    ('messages',  'messages',        'created_at', 'false'),
    ('calls',     'comm_events',     'occurred_at', 'false'),
    ('wellbeing', 'safety_signals',  'occurred_at', 'false'),
    ('commands',  'commands',        'created_at', $p$(t.status::text in ('pending', 'delivered'))$p$)
  ) s(kind, relation, ts_col, protect)
  where s.kind = p_kind;
$$;
revoke execute on function app.history_spec(text) from public, anon, authenticated;

-- Pierres tombales des lignes désignées (avant leur effacement).
create or replace function app.erase_tombstone(p_relation text, p_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not app.erase_keyed(p_relation) or coalesce(cardinality(p_ids), 0) = 0 then return; end if;
  execute format(
    'insert into app.erased_keys (relation, row_key, child_id)
     select %L, app.erase_key(%L, to_jsonb(t)), t.child_id from public.%I t where t.id = any($1)
     on conflict (relation, row_key) do update set erased_at = now()',
    p_relation, p_relation, p_relation) using p_ids;
end;
$$;
revoke execute on function app.erase_tombstone(text, uuid[]) from public, anon, authenticated;

-- --- 3) La RPC ---------------------------------------------------------------------
-- Réponse :
--   { kind, scope, count, kept, linked: { positions, photos, notes, relays, alerts,
--     receipts }, dry_run, deleted? }
--   ou { error: "sos_open" | "protected" } (sélection désignant un élément protégé :
--   rien n'est effacé).
-- Erreurs levées : unauthenticated, adult_account_required, mfa_required (42501),
-- invalid_kind, invalid_scope (22023), forbidden (42501 : enfant ou famille d'autrui).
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
  v_uid     uuid := app.assert_adult();
  v_family  uuid;
  v_spec    record;
  v_scope   text;
  v_mode    text;
  v_cutoff  timestamptz;
  v_ids     uuid[];
  v_kept    bigint;
  v_count   bigint;
  v_linked  jsonb := '{}'::jsonb;
  v_fix_ids uuid[] := '{}';
  v_alerts  uuid[];
  v_n       bigint;
  v_child   record;
  v_detail  jsonb;
begin
  select * into v_spec from app.history_spec(p_kind);
  if v_spec.relation is null then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  -- Famille et enfant : l'appelant doit être un adulte de CETTE famille.
  if p_child_id is not null then
    select c.family_id into v_family from public.children c where c.id = p_child_id;
    if p_family_id is not null and p_family_id is distinct from v_family then v_family := null; end if;
  elsif p_kind in ('alerts', 'requests') then
    v_family := p_family_id;   -- alertes, demandes : pages de toute la famille (« tous les enfants »)
  else
    raise exception 'invalid_scope' using errcode = '22023';
  end if;
  if v_family is null or not app.is_parent_of(v_family) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Une seule portée.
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

  -- Une seule opération à la fois par famille (deux onglets, deux parents).
  perform pg_advisory_xact_lock(hashtext('public.history_erase'), hashtext(v_family::text));

  v_scope := format('t.family_id = %L and (%L::uuid is null or t.child_id = %L::uuid) and (%s)',
                    v_family, p_child_id, p_child_id, v_scope);

  execute format('select coalesce(array_agg(t.id), ''{}''), count(*) filter (where %s)
                    from public.%I t where %s',
                 v_spec.protect, v_spec.relation, v_scope)
     into v_ids, v_kept using p_ids, p_periods, v_cutoff;
  execute format('select coalesce(array_agg(t.id), ''{}'') from public.%I t where t.id = any($1) and not %s',
                 v_spec.relation, v_spec.protect)
     into v_ids using v_ids;

  -- Une sélection qui désigne un élément protégé : rien n'est effacé.
  if v_mode = 'selection' and v_kept > 0 then
    return jsonb_build_object('error', case when p_kind in ('sos', 'alerts', 'locations') then 'sos_open' else 'protected' end,
                              'kind', p_kind, 'kept', v_kept);
  end if;
  v_count := cardinality(v_ids);

  -- Ce qui part avec.
  if p_kind = 'sos' then
    select coalesce(array_agg(distinct lf.id), '{}') into v_fix_ids
      from public.location_fixes lf
      join public.sos_events s on s.id = any(v_ids)
     where lf.child_id = s.child_id and lf.device_id = s.device_id and lf.source::text = 'sos'
       and lf.captured_at >= s.started_at - interval '2 minutes'
       and lf.captured_at <= coalesce(s.ended_at, now()) + interval '5 minutes'
       -- jamais une position d'un AUTRE SOS encore en cours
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
                              'linked', v_linked, 'dry_run', coalesce(p_dry_run, false), 'deleted', 0);
  end if;

  -- Journal d'abord (une ligne par enfant concerné, sans contenu), tant que les
  -- lignes existent encore pour être comptées par enfant.
  for v_child in execute format('select t.child_id, count(*) as n from public.%I t where t.id = any($1) group by t.child_id',
                                v_spec.relation) using v_ids loop
    v_detail := jsonb_build_object('kind', p_kind, 'count', v_child.n, 'scope', v_mode);
    if v_mode = 'older_than' then v_detail := v_detail || jsonb_build_object('days', p_older_than_days); end if;
    if p_child_id is not null then v_detail := v_detail || jsonb_build_object('linked', v_linked); end if;
    perform app.audit(v_family, 'history.erased', v_child.child_id, null, null, v_detail);
  end loop;

  -- Pierres tombales, puis effacement (cascade : notes, photos et images, relais,
  -- marques de lecture, file d'envoi des alertes, accusés des commandes).
  perform app.erase_tombstone(v_spec.relation, v_ids);
  perform app.erase_tombstone('location_fixes', v_fix_ids);
  if p_kind <> 'alerts' then
    delete from public.parent_alerts a where a.id = any(v_alerts);
  end if;
  if cardinality(v_fix_ids) > 0 then
    delete from public.location_fixes lf where lf.id = any(v_fix_ids);
  end if;
  -- La condition « protégé » est REVÉRIFIÉE dans l'ordre d'effacement (un SOS
  -- relancé entre-temps reste en place).
  execute format('delete from public.%I t where t.id = any($1) and not %s', v_spec.relation, v_spec.protect)
    using v_ids;
  get diagnostics v_n = row_count;

  -- Plancher (« tout » / « plus ancien que ») pour un enfant précis.
  if v_cutoff is not null and p_child_id is not null and app.erase_floor_column(v_spec.relation) is not null then
    insert into app.erase_floors as f (child_id, relation, floor_at)
    values (p_child_id, v_spec.relation, v_cutoff)
    on conflict (child_id, relation) do update
      set floor_at = greatest(f.floor_at, excluded.floor_at), updated_at = now();
  end if;

  return jsonb_build_object('kind', p_kind, 'scope', v_mode, 'count', v_count, 'kept', v_kept,
                            'linked', v_linked, 'dry_run', false, 'deleted', v_n);
end;
$$;
revoke execute on function public.history_erase(text, uuid, uuid, uuid[], jsonb, integer, boolean, boolean) from public, anon;
grant  execute on function public.history_erase(text, uuid, uuid, uuid[], jsonb, integer, boolean, boolean) to authenticated;
comment on function public.history_erase(text, uuid, uuid, uuid[], jsonb, integer, boolean, boolean) is
  'LOT25 : effacement définitif d''un historique (sélection, périodes, plus ancien que N jours, tout) par un adulte de la famille ; cascade complète ; ligne « history.erased » au journal de l''enfant ; SOS en cours, demandes en attente, validations d''applis en vigueur et commandes non exécutées protégés ; consents et journal jamais touchés.';

-- --- 4) Une seule porte : plus d'effacement direct, donc silencieux -----------------
-- 0008, 0015, 0019 laissaient un parent effacer directement des commandes, le journal
-- des sites et les signaux de bien-être (DELETE sous RLS) : aucune ligne au journal
-- de l'enfant. La console ne s'en sert pas ; history_erase les remplace.
drop policy if exists commands_delete       on public.commands;
drop policy if exists domain_events_delete  on public.domain_events;
drop policy if exists safety_signals_delete on public.safety_signals;
revoke delete on public.parent_alerts, public.sos_events, public.safety_alerts, public.location_fixes,
                 public.geofence_events, public.domain_events, public.requests, public.messages,
                 public.comm_events, public.safety_signals, public.commands,
                 public.sos_notes, public.sos_photos
  from anon, authenticated;
