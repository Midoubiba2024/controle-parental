-- =============================================================================
-- LOT 20 — SOS enrichi (4/5) : PHOTOS jointes par l'enfant à SON SOS.
--
-- Exception encadrée de la règle n° 1 (CLAUDE.md ; docs/02-CONFORMITE.md §2 bis) :
-- 1 à 3 photos choisies (sélecteur du système) ou prises par l'enfant (appareil
-- photo du système) ; l'application ne demande jamais CAMERA, ne prend jamais de
-- photo elle-même. Le SOS part d'abord ; les photos suivent.
--
-- Décision d'architecture (revue de l'orchestrateur) : les photos sont gardées EN
-- BASE, pas dans Supabase Storage. Ainsi leur effacement est RÉEL et garanti par la
-- base seule — cascade (SOS, enfant, famille, compte) et registre de conservation
-- (30 jours) —, sans clé de service ni dépendance à la console.
--
--   * public.sos_photos      : métadonnées (lisibles par les adultes de la famille) ;
--   * app.sos_photo_blobs    : le JPEG (PRIVÉ, 1–1, on delete cascade) ;
--   * public.sos_photo_upload(id, sos, jpeg base64, largeur, hauteur) : appareil de
--     l'enfant, SOS ouvert ou clos depuis moins de 30 min ; ré-encodé sur l'appareil
--     (≤ 1600 px, JPEG ~80 %, sans EXIF) ; refusé au-delà de 600 Ko décodés, sans
--     octets magiques JPEG (FF D8 FF), au-delà de 3 par SOS ou de 10 par heure et
--     par appareil. Idempotente (identifiant choisi par l'appareil : file hors ligne).
--   * public.sos_photo_get(id) : adulte de la famille (double authentification si
--     activée) ; chaque consultation est journalisée (« view.sos_photo »), une entrée
--     au plus par adulte, par enfant et par 30 minutes (comme public.audit_view).
--
-- ADDITIF, IDEMPOTENT. Dépend de 0070–0072 (et du LOT 15 pour app.assert_adult).
-- =============================================================================

-- --- Ancienne conception (bucket Storage) : retirée -------------------------------
drop function if exists public.sos_photo_register(uuid, uuid, integer, integer, integer);
drop function if exists public.sos_photo_uploaded(uuid);
drop function if exists public.sos_photos_purge_due();
drop function if exists public.sos_photos_purged(text[]);
drop function if exists app.sos_photo_can_upload(text);
drop function if exists app.sos_photo_can_read(text);
drop function if exists app.sos_photo_can_delete(text);
drop function if exists app.sos_photo_object_exists(text);
drop function if exists app.sos_photos_export_child(uuid);
do $$
begin
  -- Base neuve : la table n'existe pas encore (DROP TRIGGER exige la table).
  if to_regclass('public.sos_photos') is not null then
    execute 'drop trigger if exists trg_sos_photos_after_delete on public.sos_photos';
  end if;
end $$;
drop function if exists app.sos_photos_after_delete();
drop table if exists app.sos_photo_tombstones;
do $$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists sos_photos_upload on storage.objects';
    execute 'drop policy if exists sos_photos_read on storage.objects';
    execute 'drop policy if exists sos_photos_delete on storage.objects';
  end if;
exception when others then
  raise notice 'règles de l''ancien bucket non retirées (%)', sqlerrm;
end $$;

-- --- Métadonnées ---------------------------------------------------------------------
create table if not exists public.sos_photos (
  id           uuid primary key,
  sos_id       uuid not null references public.sos_events (id) on delete cascade,
  family_id    uuid not null references public.families (id) on delete cascade,
  child_id     uuid not null references public.children (id) on delete cascade,
  device_id    uuid references public.devices (id) on delete set null,
  bytes        integer not null check (bytes between 4 and 614400),
  width        integer check (width is null or width between 1 and 1600),
  height       integer check (height is null or height between 1 and 1600),
  created_at   timestamptz not null default now()
);
-- Colonnes de l'ancienne conception (bucket) : retirées.
alter table public.sos_photos drop column if exists path;
alter table public.sos_photos drop column if exists state;
alter table public.sos_photos drop column if exists uploaded_at;
create index if not exists idx_sos_photos_sos    on public.sos_photos (sos_id, created_at);
create index if not exists idx_sos_photos_child  on public.sos_photos (child_id);
create index if not exists idx_sos_photos_family on public.sos_photos (family_id, created_at);
create index if not exists idx_sos_photos_device on public.sos_photos (device_id, created_at) where device_id is not null;
comment on table public.sos_photos is
  'LOT20 : photos jointes par l''enfant à SON SOS (règle n° 1, exception §2 bis) — métadonnées ; image dans app.sos_photo_blobs. Effacées à 30 jours.';
alter table public.sos_photos enable row level security;
do $$ begin
  create policy sos_photos_select on public.sos_photos
    for select to authenticated using (app.is_parent_of(family_id) and not app.jwt_is_anonymous());
exception when duplicate_object then null; end $$;
revoke all on public.sos_photos from anon, authenticated;
grant select on public.sos_photos to authenticated;

-- --- Image (PRIVÉE) ------------------------------------------------------------------
create table if not exists app.sos_photo_blobs (
  photo_id  uuid primary key references public.sos_photos (id) on delete cascade,
  jpeg      bytea not null check (octet_length(jpeg) between 4 and 614400)
);
alter table app.sos_photo_blobs enable row level security;
revoke all on table app.sos_photo_blobs from public, anon, authenticated;

-- --- RPC de l'appareil : joindre une photo ---------------------------------------------
-- Rend {"id"} (aussi pour un rejeu du même identifiant), ou
-- {"error": "not_allowed" | "invalid" | "too_large" | "too_many" | "rate_limited"}.
create or replace function public.sos_photo_upload(p_id uuid, p_sos uuid, p_jpeg_base64 text,
                                                   p_width integer default null, p_height integer default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s     public.sos_events%rowtype;
  p     public.sos_photos%rowtype;
  v_img bytea;
begin
  if (select auth.uid()) is null or p_id is null or p_sos is null then return jsonb_build_object('error', 'not_allowed'); end if;
  select * into p from public.sos_photos where id = p_id;
  if found then
    if p.sos_id = p_sos and p.child_id = app.current_child_id() then return jsonb_build_object('id', p.id); end if;
    return jsonb_build_object('error', 'not_allowed');
  end if;
  if not app.sos_accepts_extras(p_sos) then return jsonb_build_object('error', 'not_allowed'); end if;
  -- 600 Ko décodés au plus (≈ 820 000 caractères base64).
  if p_jpeg_base64 is null or char_length(p_jpeg_base64) > 820000 then return jsonb_build_object('error', 'too_large'); end if;
  begin
    v_img := decode(p_jpeg_base64, 'base64');
  exception when others then
    return jsonb_build_object('error', 'invalid');
  end;
  if octet_length(v_img) > 614400 then return jsonb_build_object('error', 'too_large'); end if;
  -- Octets magiques JPEG (FF D8 FF) ; dimensions bornées (photo ré-encodée sur l'appareil).
  if octet_length(v_img) < 4 or substring(v_img from 1 for 3) <> '\xffd8ff'::bytea
     or (p_width is not null and p_width not between 1 and 1600)
     or (p_height is not null and p_height not between 1 and 1600) then
    return jsonb_build_object('error', 'invalid');
  end if;
  select * into s from public.sos_events where id = p_sos;
  perform pg_advisory_xact_lock(hashtextextended('cp.sos_extras:' || p_sos::text, 0));
  if (select count(*) from public.sos_photos x where x.sos_id = p_sos) >= 3 then
    return jsonb_build_object('error', 'too_many');
  end if;
  -- Débit : 10 photos par heure et par appareil (toutes ses photos de SOS).
  if (select count(*) from public.sos_photos x
       where x.device_id = s.device_id and x.created_at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('error', 'rate_limited');
  end if;
  insert into public.sos_photos (id, sos_id, family_id, child_id, device_id, bytes, width, height)
  values (p_id, p_sos, s.family_id, s.child_id, s.device_id, octet_length(v_img), p_width, p_height);
  insert into app.sos_photo_blobs (photo_id, jpeg) values (p_id, v_img);
  begin
    update public.parent_alerts a
       set detail = a.detail || jsonb_build_object(
             'photos', (select count(*) from public.sos_photos x where x.sos_id = p_sos))
     where a.source_table = 'sos_events' and a.source_id = p_sos and a.type = 'sos';
  exception when others then
    perform app.alert_log_error('sos_photo_upload', sqlstate, sqlerrm);
  end;
  -- SMS / WhatsApp : « N photo(s) jointe(s), à voir dans la console » (jamais la photo).
  perform app.relay_enqueue(p_sos, 'update');
  return jsonb_build_object('id', p_id);
end;
$$;
revoke execute on function public.sos_photo_upload(uuid, uuid, text, integer, integer) from public, anon;
grant execute on function public.sos_photo_upload(uuid, uuid, text, integer, integer) to authenticated;

-- --- RPC console : voir une photo (adulte de la famille ; consultation journalisée) ----
create or replace function public.sos_photo_get(p_photo uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := app.assert_adult();
  p     public.sos_photos%rowtype;
  v_img bytea;
begin
  select * into p from public.sos_photos where id = p_photo;
  if not found or not app.is_parent_of(p.family_id) then return jsonb_build_object('error', 'not_found'); end if;
  select b.jpeg into v_img from app.sos_photo_blobs b where b.photo_id = p_photo;
  if v_img is null then return jsonb_build_object('error', 'not_found'); end if;
  -- Journal : une entrée au plus par adulte, par enfant et par 30 minutes.
  perform pg_advisory_xact_lock(hashtext('public.sos_photo_get'), hashtext(v_uid::text || p.child_id::text));
  if not exists (select 1 from public.audit_log a
                  where a.subject_child_id = p.child_id and a.actor_id = v_uid and a.action = 'view.sos_photo'
                    and a.created_at > now() - interval '30 minutes') then
    perform app.audit(p.family_id, 'view.sos_photo', p.child_id, 'sos_events', p.sos_id, '{}'::jsonb);
  end if;
  return jsonb_build_object('id', p.id, 'sos_id', p.sos_id, 'created_at', p.created_at,
                            'width', p.width, 'height', p.height, 'jpeg_base64', encode(v_img, 'base64'));
end;
$$;
revoke execute on function public.sos_photo_get(uuid) from public, anon;
grant execute on function public.sos_photo_get(uuid) to authenticated;

-- --- Relais : nombre de photos dans le message « update » (jamais la photo) --------
create or replace function app.relay_payload_photos(p_outbox uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::integer from public.sos_photos p
    join app.sos_relay_outbox o on o.sos_id = p.sos_id
   where o.id = p_outbox;
$$;
revoke execute on function app.relay_payload_photos(uuid) from public, anon, authenticated;

-- --- Conservation : 30 jours (registre du LOT 15 ; la cascade efface l'image) ------
create or replace function app.run_sos_photo_retention()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare n bigint;
begin
  delete from public.sos_photos where created_at < now() - interval '30 days';
  get diagnostics n = row_count;
  return jsonb_build_object('sos_photos', n);
end;
$$;
revoke execute on function app.run_sos_photo_retention() from public, anon, authenticated;

do $$
begin
  if to_regclass('app.retention_rules') is not null then
    delete from app.retention_rules where name in ('sos_photos_pending', 'sos_photo_tombstones');
    insert into app.retention_rules (name, relation, ts_expr, keep, condition, note) values
      ('sos_photos', 'public.sos_photos', 'created_at', interval '30 days', null,
         'LOT 20 : photos jointes par l''enfant à son SOS (image comprise, en cascade) : 30 jours (docs/02-CONFORMITE.md §2 bis).')
    on conflict (name) do update
      set relation = excluded.relation, ts_expr = excluded.ts_expr, keep = excluded.keep,
          condition = excluded.condition, note = excluded.note;
  end if;
end $$;

-- Sans le registre (base sans LOT 15) : tâche planifiée propre ; avec : aucune.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if to_regclass('app.retention_rules') is null then
      perform cron.schedule('sos-photos-retention', '55 3 * * *', 'select app.run_sos_photo_retention();');
    elsif exists (select 1 from cron.job where jobname = 'sos-photos-retention') then
      perform cron.unschedule('sos-photos-retention');
    end if;
  end if;
exception when others then
  raise notice 'Planification pg_cron non faite (%).', sqlerrm;
end $$;

-- --- Compatibilité LOT 15 : règles posées sur les nouvelles tables publiques -------
do $$
begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
