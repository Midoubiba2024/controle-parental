-- =============================================================================
-- LOT 20 — SOS enrichi (4/4) : PHOTOS jointes par l'enfant à SON SOS.
--
-- Exception encadrée de la règle n° 1 (CLAUDE.md ; docs/02-CONFORMITE.md §2 bis) :
-- 1 à 3 photos choisies (sélecteur du système) ou prises par l'enfant (appareil
-- photo du système) ; l'application ne demande jamais CAMERA, ne prend jamais de
-- photo elle-même. Le SOS part d'abord ; les photos suivent.
--
--   * public.sos_photos : une ligne par photo (métadonnées techniques seulement).
--     Écriture par RPC uniquement (sos_photo_register, puis sos_photo_uploaded
--     une fois le fichier déposé). Lecture : adultes de la famille.
--   * Bucket Storage PRIVÉ `sos-photos`, chemin {famille}/{sos}/{photo}.jpg,
--     JPEG ≤ 2 Mo. Dépôt : le seul appareil appairé de l'enfant, pour une photo
--     ENREGISTRÉE et pas encore déposée. Lecture (liens signés courts) : adultes
--     de la famille. Aucune modification. Suppression : adultes de la famille.
--   * Effacement automatique à 30 JOURS (et avec le SOS, l'enfant, la famille) :
--     la ligne disparaît, le fichier est retiré par la base (repli) et par la
--     console via l'API Storage (app.sos_photo_tombstones) — aucun service_role.
--
-- ADDITIF, IDEMPOTENT. Dépend de 0070–0072. Sans le schéma `storage` (banc sans
-- Storage), les règles d'accès du bucket ne sont pas posées (message).
-- =============================================================================

create table if not exists public.sos_photos (
  id           uuid primary key,
  sos_id       uuid not null references public.sos_events (id) on delete cascade,
  family_id    uuid not null references public.families (id) on delete cascade,
  child_id     uuid not null references public.children (id) on delete cascade,
  device_id    uuid references public.devices (id) on delete set null,
  path         text not null unique,
  state        text not null default 'pending' check (state in ('pending', 'ready')),
  bytes        integer not null check (bytes between 1 and 2097152),
  width        integer check (width is null or width between 1 and 4096),
  height       integer check (height is null or height between 1 and 4096),
  created_at   timestamptz not null default now(),
  uploaded_at  timestamptz
);
create index if not exists idx_sos_photos_sos    on public.sos_photos (sos_id, created_at);
create index if not exists idx_sos_photos_child  on public.sos_photos (child_id);
create index if not exists idx_sos_photos_family on public.sos_photos (family_id, created_at);
create index if not exists idx_sos_photos_device on public.sos_photos (device_id) where device_id is not null;
comment on table public.sos_photos is
  'LOT20 : photos jointes par l''enfant à SON SOS (règle n° 1, exception §2 bis). Effacées à 30 jours.';
alter table public.sos_photos enable row level security;
do $$ begin
  create policy sos_photos_select on public.sos_photos
    for select to authenticated using (app.is_parent_of(family_id) and not app.jwt_is_anonymous());
exception when duplicate_object then null; end $$;
revoke all on public.sos_photos from anon, authenticated;
grant select on public.sos_photos to authenticated;

-- Fichiers à retirer du stockage (ligne effacée : 30 jours, SOS, enfant, famille).
-- La console d'un adulte de la famille (ou de celui qui a demandé l'effacement)
-- les retire par l'API Storage, puis la base oublie la trace. PRIVÉ.
create table if not exists app.sos_photo_tombstones (
  path          text primary key,
  family_id     uuid,
  requested_by  uuid,
  created_at    timestamptz not null default now()
);
alter table app.sos_photo_tombstones enable row level security;
revoke all on table app.sos_photo_tombstones from public, anon, authenticated;

-- Bucket privé.
do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'schéma storage absent : bucket sos-photos non créé';
    return;
  end if;
  -- Limites du bucket (taille, type) si le schéma storage les connaît déjà (pile
  -- locale : storage-api peut migrer son schéma APRÈS les migrations du projet).
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets'
              and column_name = 'allowed_mime_types')
     and exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets'
                  and column_name = 'file_size_limit') then
    execute $q$insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values ('sos-photos', 'sos-photos', false, 2097152, array['image/jpeg'])
      on conflict (id) do update
         set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg']$q$;
  else
    raise notice 'storage.buckets sans limites de taille / type : bucket créé privé, limites portées par la RPC (2 Mo)';
    execute $q$insert into storage.buckets (id, name, public) values ('sos-photos', 'sos-photos', false)
      on conflict (id) do update set public = false$q$;
  end if;
end $$;

-- --- Règles d'accès du bucket (fonctions SECURITY DEFINER, chemin seul en entrée) ---
create or replace function app.sos_photo_can_upload(p_name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.sos_photos p
     where p.path = p_name and p.state = 'pending'
       and p.child_id = app.current_child_id()
       and app.device_belongs_to_current_child(p.device_id)
       and app.sos_accepts_extras(p.sos_id));
$$;
revoke execute on function app.sos_photo_can_upload(text) from public, anon;
grant execute on function app.sos_photo_can_upload(text) to authenticated;

create or replace function app.sos_photo_can_read(p_name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not app.jwt_is_anonymous() and exists (
    select 1 from public.sos_photos p
     where p.path = p_name and p.state = 'ready' and app.is_parent_of(p.family_id)
       and p.created_at > now() - interval '30 days');
$$;
revoke execute on function app.sos_photo_can_read(text) from public, anon;
grant execute on function app.sos_photo_can_read(text) to authenticated;

create or replace function app.sos_photo_can_delete(p_name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not app.jwt_is_anonymous() and (
    exists (select 1 from public.sos_photos p where p.path = p_name and app.is_parent_of(p.family_id))
    or exists (select 1 from app.sos_photo_tombstones t
                where t.path = p_name
                  and (t.requested_by = (select auth.uid()) or (t.family_id is not null and app.is_parent_of(t.family_id)))));
$$;
revoke execute on function app.sos_photo_can_delete(text) from public, anon;
grant execute on function app.sos_photo_can_delete(text) to authenticated;

do $$
begin
  if to_regclass('storage.objects') is null then
    raise notice 'schéma storage absent : règles d''accès du bucket sos-photos non posées';
    return;
  end if;
  begin
    create policy sos_photos_upload on storage.objects for insert to authenticated
      with check (bucket_id = 'sos-photos' and app.sos_photo_can_upload(name));
  exception when duplicate_object then null; end;
  begin
    create policy sos_photos_read on storage.objects for select to authenticated
      using (bucket_id = 'sos-photos' and app.sos_photo_can_read(name));
  exception when duplicate_object then null; end;
  begin
    create policy sos_photos_delete on storage.objects for delete to authenticated
      using (bucket_id = 'sos-photos' and app.sos_photo_can_delete(name));
  exception when duplicate_object then null; end;
end $$;

-- --- Le fichier est-il déposé ? ----------------------------------------------------
create or replace function app.sos_photo_object_exists(p_path text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare v boolean;
begin
  if to_regclass('storage.objects') is null then return false; end if;
  execute 'select exists (select 1 from storage.objects where bucket_id = ''sos-photos'' and name = $1)' into v using p_path;
  return coalesce(v, false);
end;
$$;
revoke execute on function app.sos_photo_object_exists(text) from public, anon, authenticated;

-- --- RPC de l'appareil -------------------------------------------------------------
-- 1) Enregistrer une photo (avant le dépôt du fichier) : rend {"path"} (aussi pour
--    un rejeu du même identifiant), ou {"error": "not_allowed" | "invalid" | "too_many"}.
create or replace function public.sos_photo_register(p_id uuid, p_sos uuid, p_bytes integer,
                                                     p_width integer default null, p_height integer default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s public.sos_events%rowtype;
  p public.sos_photos%rowtype;
begin
  if (select auth.uid()) is null or p_id is null or p_sos is null then return jsonb_build_object('error', 'not_allowed'); end if;
  select * into p from public.sos_photos where id = p_id;
  if found then
    if p.sos_id = p_sos and p.child_id = app.current_child_id() then
      return jsonb_build_object('path', p.path, 'state', p.state);
    end if;
    return jsonb_build_object('error', 'not_allowed');
  end if;
  if not app.sos_accepts_extras(p_sos) then return jsonb_build_object('error', 'not_allowed'); end if;
  if p_bytes is null or p_bytes not between 1 and 2097152
     or (p_width is not null and p_width not between 1 and 4096)
     or (p_height is not null and p_height not between 1 and 4096) then
    return jsonb_build_object('error', 'invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('cp.sos_extras:' || p_sos::text, 0));
  if (select count(*) from public.sos_photos x where x.sos_id = p_sos) >= 3 then
    return jsonb_build_object('error', 'too_many');
  end if;
  select * into s from public.sos_events where id = p_sos;
  insert into public.sos_photos (id, sos_id, family_id, child_id, device_id, path, bytes, width, height)
  values (p_id, p_sos, s.family_id, s.child_id, s.device_id,
          s.family_id::text || '/' || s.id::text || '/' || p_id::text || '.jpg', p_bytes, p_width, p_height)
  returning * into p;
  return jsonb_build_object('path', p.path, 'state', p.state);
end;
$$;
revoke execute on function public.sos_photo_register(uuid, uuid, integer, integer, integer) from public, anon;
grant execute on function public.sos_photo_register(uuid, uuid, integer, integer, integer) to authenticated;

-- 2) Fichier déposé : la photo devient visible des parents ; l'alerte « sos » compte
--    les photos ; un message de relais signale « N photo(s), à voir dans la console »
--    (jamais la photo elle-même dans un SMS / WhatsApp).
create or replace function public.sos_photo_uploaded(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare p public.sos_photos%rowtype;
begin
  select * into p from public.sos_photos where id = p_id;
  if not found or p.child_id is distinct from app.current_child_id() then return jsonb_build_object('error', 'not_allowed'); end if;
  if p.state = 'ready' then return jsonb_build_object('state', 'ready'); end if;
  if not app.sos_photo_object_exists(p.path) then return jsonb_build_object('error', 'not_uploaded'); end if;
  update public.sos_photos set state = 'ready', uploaded_at = now() where id = p_id;
  begin
    update public.parent_alerts a
       set detail = a.detail || jsonb_build_object(
             'photos', (select count(*) from public.sos_photos x where x.sos_id = p.sos_id and x.state = 'ready'))
     where a.source_table = 'sos_events' and a.source_id = p.sos_id and a.type = 'sos';
  exception when others then
    perform app.alert_log_error('sos_photo_uploaded', sqlstate, sqlerrm);
  end;
  perform app.relay_enqueue(p.sos_id, 'update');
  return jsonb_build_object('state', 'ready');
end;
$$;
revoke execute on function public.sos_photo_uploaded(uuid) from public, anon;
grant execute on function public.sos_photo_uploaded(uuid) to authenticated;

-- --- Effacement : trace du fichier à retirer, et retrait immédiat de sa fiche ------
create or replace function app.sos_photos_after_delete()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into app.sos_photo_tombstones (path, family_id, requested_by)
  select o.path,
         case when exists (select 1 from public.families f where f.id = o.family_id) then o.family_id end,
         (select auth.uid())
    from old_rows o
  on conflict (path) do nothing;
  -- Repli : la fiche du fichier disparaît tout de suite de storage.objects (il n'est
  -- plus lisible par personne) ; le contenu est retiré par l'API Storage (console).
  if to_regclass('storage.objects') is not null then
    begin
      perform set_config('storage.allow_delete_query', 'true', true);
      execute 'delete from storage.objects where bucket_id = ''sos-photos'' and name = any($1)'
        using (select array_agg(o.path) from old_rows o);
    exception when others then
      perform app.alert_log_error('sos_photos_after_delete', sqlstate, sqlerrm);
    end;
  end if;
  return null;
end;
$$;
revoke execute on function app.sos_photos_after_delete() from public, anon, authenticated;
create or replace trigger trg_sos_photos_after_delete
  after delete on public.sos_photos
  referencing old table as old_rows
  for each statement execute function app.sos_photos_after_delete();

-- Effacement automatique à 30 jours (tâche planifiée chaque nuit).
create or replace function app.run_sos_photo_retention()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare n bigint; m bigint;
begin
  delete from public.sos_photos where created_at < now() - interval '30 days'
     or (state = 'pending' and created_at < now() - interval '1 day');
  get diagnostics n = row_count;
  delete from app.sos_photo_tombstones where created_at < now() - interval '60 days';
  get diagnostics m = row_count;
  return jsonb_build_object('sos_photos', n, 'tombstones', m);
end;
$$;
revoke execute on function app.run_sos_photo_retention() from public, anon, authenticated;

-- --- RPC console : fichiers à retirer par l'API Storage ----------------------------
create or replace function public.sos_photos_purge_due()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('paths', coalesce(jsonb_agg(t.path), '[]'::jsonb))
    from (select t.path from app.sos_photo_tombstones t
           where not app.jwt_is_anonymous()
             and (t.requested_by = (select auth.uid()) or (t.family_id is not null and app.is_parent_of(t.family_id)))
           order by t.created_at limit 100) t;
$$;
revoke execute on function public.sos_photos_purge_due() from public, anon;
grant execute on function public.sos_photos_purge_due() to authenticated;

create or replace function public.sos_photos_purged(p_paths text[])
returns integer
language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  if app.jwt_is_anonymous() then return 0; end if;
  delete from app.sos_photo_tombstones t
   where t.path = any(p_paths)
     and (t.requested_by = (select auth.uid()) or (t.family_id is not null and app.is_parent_of(t.family_id)))
     and not app.sos_photo_object_exists(t.path);
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.sos_photos_purged(text[]) from public, anon;
grant execute on function public.sos_photos_purged(text[]) to authenticated;

-- --- Relais : nombre de photos dans le message « update » (jamais la photo) --------
create or replace function app.relay_payload_photos(p_outbox uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::integer from public.sos_photos p
    join app.sos_relay_outbox o on o.sos_id = p.sos_id
   where o.id = p_outbox and p.state = 'ready';
$$;
revoke execute on function app.relay_payload_photos(uuid) from public, anon, authenticated;

-- --- Export RGPD (métadonnées ; à brancher dans export_child_data, cf. 0044) -------
create or replace function app.sos_photos_export_child(p_child uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'sos_id', p.sos_id, 'path', p.path, 'bytes', p.bytes, 'width', p.width, 'height', p.height,
           'created_at', p.created_at, 'uploaded_at', p.uploaded_at) order by p.created_at), '[]'::jsonb)
    from public.sos_photos p where p.child_id = p_child;
$$;
revoke execute on function app.sos_photos_export_child(uuid) from public, anon, authenticated;

-- --- Conservation : 30 jours, dans le registre du LOT 15 s'il existe (la purge
--     quotidienne commune efface les lignes ; le déclencheur ci-dessus retire la fiche
--     du fichier et trace le chemin pour la console). Sinon : tâche propre ci-dessous.
do $$
begin
  if to_regclass('app.retention_rules') is not null then
    insert into app.retention_rules (name, relation, ts_expr, keep, condition, note) values
      ('sos_photos', 'public.sos_photos', 'created_at', interval '30 days', null,
         'LOT 20 : photos jointes par l''enfant à son SOS : 30 jours (docs/02-CONFORMITE.md §2 bis).'),
      ('sos_photos_pending', 'public.sos_photos', 'created_at', interval '1 day', 'state = ''pending''',
         'LOT 20 : photo enregistrée mais jamais déposée : 1 jour.'),
      ('sos_photo_tombstones', 'app.sos_photo_tombstones', 'created_at', interval '60 days', null,
         'LOT 20 : chemins de fichiers photo à retirer par la console : 60 jours.')
    on conflict (name) do update
      set relation = excluded.relation, ts_expr = excluded.ts_expr, keep = excluded.keep,
          condition = excluded.condition, note = excluded.note;
  end if;
end $$;

-- --- Planification -----------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if to_regclass('app.retention_rules') is null then
      perform cron.schedule('sos-photos-retention', '55 3 * * *', 'select app.run_sos_photo_retention();');
    elsif exists (select 1 from cron.job where jobname = 'sos-photos-retention') then
      perform cron.unschedule('sos-photos-retention');
    end if;
  else
    raise notice 'pg_cron absente : planifier app.run_sos_photo_retention() chaque nuit (SETUP.md).';
  end if;
exception when others then
  raise notice 'Planification pg_cron non faite (%).', sqlerrm;
end $$;

-- --- Compatibilité LOT 15 (fusionné avant ou après) : règle de double authentification
--     et garde de cohérence famille ↔ enfant ↔ appareil posées sur les nouvelles tables.
do $$
begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
