-- =============================================================================
-- Lot B (3/4) — B3 : Pièces jointes dans la conversation interne (images,
-- courte vidéo ≤ 30 s et 20 Mo, message vocal ≤ 60 s, document ≤ 10 Mo).
--
-- Garde-fous :
--   - Compartiment privé Supabase Storage « message-attachments » (20 Mo max).
--   - Liste fermée de types MIME sûrs (aucun APK, EXE, script, ni SVG).
--   - Quotas stricts vérifiés côté serveur :
--       * 3 images / message (≤ 5 Mo chacune), 1 vidéo (≤ 30 s, ≤ 20 Mo),
--         1 vocal (≤ 60 s, ≤ 10 Mo), 1 document (≤ 10 Mo) ;
--       * 20 pièces par jour et par personne ;
--       * plafond familial 700 Mo (app.family_attachments_limit_bytes).
--   - Conservation 30 jours (le texte du message reste 90 jours).
--   - Effacement des fichiers expirés piloté par l'application parent ou enfant
--     sous RLS stricte (DELETE autorisé uniquement sur les pièces expirées ou
--     orphelines de la famille — aucun service_role).
--
-- ADDITIF, IDEMPOTENT. Compatible avec le banc Postgres local sans schéma storage.
-- =============================================================================

create table if not exists public.message_attachments (
  id             uuid primary key default gen_random_uuid(),
  family_id      uuid not null references public.families (id) on delete cascade,
  child_id       uuid not null references public.children (id) on delete cascade,
  message_id     uuid references public.messages (id) on delete cascade,
  sender_role    text not null check (sender_role in ('parent', 'child')),
  sender_user_id uuid not null,
  kind           text not null check (kind in ('image', 'video', 'audio', 'document')),
  mime_type      text not null check (char_length(mime_type) between 3 and 120),
  file_name      text not null check (char_length(btrim(file_name)) between 1 and 180),
  size_bytes     bigint not null check (size_bytes > 0 and size_bytes <= 20971520),
  duration_sec   integer check (duration_sec is null or duration_sec between 0 and 60),
  storage_path   text not null unique,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null default (now() + interval '30 days'),
  purged_at      timestamptz
);

create index if not exists idx_message_attachments_message
  on public.message_attachments (message_id) where message_id is not null;
create index if not exists idx_message_attachments_family_active
  on public.message_attachments (family_id, created_at desc) where purged_at is null;
create index if not exists idx_message_attachments_expired
  on public.message_attachments (family_id, expires_at) where purged_at is null;
create index if not exists idx_message_attachments_sender_day
  on public.message_attachments (sender_user_id, created_at desc);

alter table public.message_attachments enable row level security;
do $$ begin
  create policy message_attachments_select on public.message_attachments
    for select to authenticated
    using (app.is_parent_of(family_id) or coalesce(child_id = app.current_child_id(), false));
exception when duplicate_object then null; end $$;
revoke all on table public.message_attachments from anon, authenticated;
grant select on table public.message_attachments to authenticated;

comment on table public.message_attachments is
  'Lot B3 : métadonnées des pièces jointes de la conversation interne (images, courtes vidéos, vocaux, documents). Conservées 30 jours, plafond familial 700 Mo, 20 pièces/jour/personne.';

-- Point B : file privée des chemins Storage à effacer lorsqu'une ligne
-- public.message_attachments est supprimée (ex. effacement d'un message en cascade
-- ou purge de rétention), afin qu'aucun fichier ne reste orphelin dans Storage.
create table if not exists app.attachment_purge_queue (
  id           uuid primary key default gen_random_uuid(),
  family_id    uuid not null references public.families (id) on delete cascade,
  child_id     uuid references public.children (id) on delete set null,
  storage_path text not null unique,
  queued_at    timestamptz not null default now()
);
create index if not exists idx_attachment_purge_queue_family
  on app.attachment_purge_queue (family_id, queued_at asc);
alter table app.attachment_purge_queue enable row level security;
revoke all on table app.attachment_purge_queue from public, anon, authenticated;

create or replace function app.trg_message_attachments_queue_purge()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.purged_at is null and old.storage_path is not null then
    -- N'enfile que si la famille existe encore (en cas de suppression entière de la
    -- famille, les fichiers doivent déjà avoir été effacés avant rgpd_delete_family).
    -- Si l'enfant est en cours de suppression (rgpd_delete_child / majorité), sa ligne
    -- public.children n'existe déjà plus : on met child_id à NULL pour ne jamais violer
    -- la clé étrangère attachment_purge_queue_child_id_fkey.
    if exists (select 1 from public.families f where f.id = old.family_id) then
      insert into app.attachment_purge_queue (family_id, child_id, storage_path)
      values (
        old.family_id,
        (select c.id from public.children c where c.id = old.child_id),
        old.storage_path
      )
      on conflict (storage_path) do nothing;
    end if;
  end if;
  return old;
end;
$$;
revoke execute on function app.trg_message_attachments_queue_purge() from public, anon, authenticated;

drop trigger if exists trg_message_attachments_queue_purge on public.message_attachments;
create trigger trg_message_attachments_queue_purge
  before delete on public.message_attachments
  for each row execute function app.trg_message_attachments_queue_purge();

-- Vérifie côté RLS Storage si un chemin de la file d'effacement appartient à la famille / l'enfant.
create or replace function app.can_purge_queued_attachment(p_path text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from app.attachment_purge_queue q
     where q.storage_path = p_path
       and (app.is_parent_of(q.family_id) or coalesce(q.child_id = app.current_child_id(), false))
  );
$$;
revoke execute on function app.can_purge_queued_attachment(text) from public, anon;
grant  execute on function app.can_purge_queued_attachment(text) to authenticated;

-- Liste fermée de types MIME autorisés (jamais d'application, d'exécutable ni de SVG).
create or replace function app.attachment_mime_allowed(p_kind text, p_mime text)
returns boolean
language sql immutable set search_path = ''
as $$
  select case p_kind
    when 'image' then lower(coalesce(p_mime, '')) in (
      'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic', 'image/heif'
    )
    when 'video' then lower(coalesce(p_mime, '')) in (
      'video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp'
    )
    when 'audio' then lower(coalesce(p_mime, '')) in (
      'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/webm',
      'audio/3gpp', 'audio/amr', 'audio/wav', 'audio/x-m4a'
    )
    when 'document' then lower(coalesce(p_mime, '')) in (
      'application/pdf',
      'text/plain',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    )
    else false
  end;
$$;
revoke execute on function app.attachment_mime_allowed(text, text) from public, anon, authenticated;

-- Extension de fichier sûre dérivée uniquement du type MIME validé.
create or replace function app.attachment_safe_ext(p_mime text)
returns text
language sql immutable set search_path = ''
as $$
  select case lower(coalesce(p_mime, ''))
    when 'image/jpeg' then '.jpg'
    when 'image/jpg'  then '.jpg'
    when 'image/png'  then '.png'
    when 'image/webp' then '.webp'
    when 'image/heic' then '.heic'
    when 'image/heif' then '.heif'
    when 'video/mp4'  then '.mp4'
    when 'video/quicktime' then '.mov'
    when 'video/webm' then '.webm'
    when 'video/3gpp' then '.3gp'
    when 'audio/mpeg' then '.mp3'
    when 'audio/mp4'  then '.m4a'
    when 'audio/x-m4a' then '.m4a'
    when 'audio/aac'  then '.aac'
    when 'audio/ogg'  then '.ogg'
    when 'audio/webm' then '.webm'
    when 'audio/3gpp' then '.3gp'
    when 'audio/amr'  then '.amr'
    when 'audio/wav'  then '.wav'
    when 'application/pdf' then '.pdf'
    when 'text/plain' then '.txt'
    when 'application/msword' then '.doc'
    when 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' then '.docx'
    when 'application/vnd.ms-excel' then '.xls'
    when 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' then '.xlsx'
    when 'application/vnd.ms-powerpoint' then '.ppt'
    when 'application/vnd.openxmlformats-officedocument.presentationml.presentation' then '.pptx'
    else '.bin'
  end;
$$;
revoke execute on function app.attachment_safe_ext(text) from public, anon, authenticated;

-- Préparation d'un téléversement : valide l'identité, le MIME, la taille, la durée,
-- les 20 pièces/jour/personne et le plafond familial de 700 Mo.
create or replace function public.attachment_prepare_upload(
  p_child_id     uuid,
  p_kind         text,
  p_mime_type    text,
  p_file_name    text,
  p_size_bytes   bigint,
  p_duration_sec integer default null,
  p_message_id   uuid    default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid        uuid := (select auth.uid());
  v_family     uuid;
  v_role       text;
  v_clean_name text;
  v_max_bytes  bigint;
  v_today_cnt  integer;
  v_fam_bytes  bigint;
  v_id         uuid := gen_random_uuid();
  v_path       text;
  v_expires    timestamptz := now() + interval '30 days';
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;

  select c.family_id into v_family from public.children c
   where c.id = p_child_id and c.supervision_ended_at is null;
  if v_family is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if app.is_parent_of(v_family) then
    v_role := 'parent';
  elsif coalesce(p_child_id = app.current_child_id(), false) then
    v_role := 'child';
  else
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if not app.attachment_mime_allowed(p_kind, p_mime_type) then
    raise exception 'attachment_type_forbidden' using errcode = '22023';
  end if;

  -- Interdiction supplémentaire sur les extensions dangereuses dans le nom affiché.
  v_clean_name := left(regexp_replace(btrim(coalesce(p_file_name, '')), '[\r\n\t\\/]+', '_', 'g'), 180);
  if v_clean_name = '' or lower(v_clean_name) ~ '\.(apk|aab|exe|msi|bat|cmd|sh|js|vbs|scr|jar|com|pif)$' then
    raise exception 'attachment_type_forbidden' using errcode = '22023';
  end if;

  v_max_bytes := case p_kind
    when 'image'    then 5242880     -- 5 Mo (après réduction)
    when 'video'    then 20971520    -- 20 Mo
    when 'audio'    then 10485760    -- 10 Mo
    when 'document' then 10485760    -- 10 Mo
  end;
  if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > v_max_bytes then
    raise exception 'attachment_too_large' using errcode = '22023';
  end if;

  if p_kind = 'video' and (p_duration_sec is null or p_duration_sec <= 0 or p_duration_sec > 30) then
    raise exception 'attachment_too_long' using errcode = '22023';
  end if;
  if p_kind = 'audio' and (p_duration_sec is null or p_duration_sec <= 0 or p_duration_sec > 60) then
    raise exception 'attachment_too_long' using errcode = '22023';
  end if;

  -- Verrou famille pour éviter de dépasser 700 Mo ou 20/jour par envois simultanés.
  perform pg_advisory_xact_lock(hashtext('cp.attach'), hashtext(v_family::text));

  select count(*)::integer into v_today_cnt
    from public.message_attachments a
   where a.sender_user_id = v_uid
     and a.created_at > now() - interval '24 hours';
  if v_today_cnt >= 20 then
    raise exception 'daily_limit_reached' using errcode = 'P0001';
  end if;

  select coalesce(sum(a.size_bytes), 0)::bigint into v_fam_bytes
    from public.message_attachments a
   where a.family_id = v_family and a.purged_at is null;
  if v_fam_bytes + p_size_bytes > app.family_attachments_limit_bytes() then
    raise exception 'family_storage_full' using errcode = 'P0001';
  end if;

  -- Réservation toujours avec message_id NULL : le rattachement passe uniquement par
  -- attachment_attach_message (qui vérifie l'auteur, la présence Storage, la taille/MIME
  -- réels et les quotas cumulés par message).
  if p_message_id is not null then
    raise exception 'invalid_message' using errcode = '22023';
  end if;

  v_path := v_family::text || '/' || p_child_id::text || '/' || v_id::text || app.attachment_safe_ext(p_mime_type);

  insert into public.message_attachments (
    id, family_id, child_id, message_id, sender_role, sender_user_id,
    kind, mime_type, file_name, size_bytes, duration_sec, storage_path, expires_at
  ) values (
    v_id, v_family, p_child_id, null, v_role, v_uid,
    p_kind, lower(p_mime_type), v_clean_name, p_size_bytes, p_duration_sec, v_path, v_expires
  );

  return jsonb_build_object(
    'id', v_id,
    'bucket', 'message-attachments',
    'storage_path', v_path,
    'expires_at', v_expires
  );
end;
$$;
revoke execute on function public.attachment_prepare_upload(uuid, text, text, text, bigint, integer, uuid) from public, anon;
grant  execute on function public.attachment_prepare_upload(uuid, text, text, text, bigint, integer, uuid) to authenticated;

-- Vérifie côté serveur si un objet existe encore dans storage.objects (compatible
-- aussi avec un Postgres nu sans schéma storage).
create or replace function app.storage_object_exists(p_bucket text, p_name text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_exists boolean := false;
begin
  if to_regclass('storage.objects') is null then
    return false;
  end if;
  execute 'select exists (select 1 from storage.objects where bucket_id = $1 and name = $2)'
    into v_exists using p_bucket, p_name;
  return coalesce(v_exists, false);
end;
$$;
revoke execute on function app.storage_object_exists(text, text) from public, anon, authenticated;

-- Lit les métadonnées réelles (taille, mimetype) d'un objet Storage côté serveur.
create or replace function app.storage_object_meta(p_bucket text, p_name text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_meta jsonb;
begin
  if to_regclass('storage.objects') is null then
    return null;
  end if;
  execute 'select metadata from storage.objects where bucket_id = $1 and name = $2'
    into v_meta using p_bucket, p_name;
  return v_meta;
end;
$$;
revoke execute on function app.storage_object_meta(text, text) from public, anon, authenticated;

-- Rattache jusqu'à 3 images (ou 1 vidéo / vocal / document) au message créé.
-- Point D : vérifie la présence effective dans storage.objects, la taille réelle et le MIME réel.
create or replace function public.attachment_attach_message(
  p_attachment_ids uuid[],
  p_message_id     uuid
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid          uuid := (select auth.uid());
  v_msg          public.messages;
  v_imgs         integer := 0;
  v_others       integer := 0;
  v_exist_imgs   integer := 0;
  v_exist_others integer := 0;
  v_linked       integer := 0;
  v_att          record;
  v_meta         jsonb;
  v_real_size    bigint;
  v_real_mime    text;
  v_max_bytes    bigint;
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if p_attachment_ids is null or cardinality(p_attachment_ids) not between 1 and 3 then
    raise exception 'invalid_attachments' using errcode = '22023';
  end if;

  select * into v_msg from public.messages where id = p_message_id for update;
  if v_msg.id is null then
    raise exception 'invalid_message' using errcode = '22023';
  end if;
  -- Vérifier l'auteur du message : un parent ne peut rattacher qu'à un message parent,
  -- et l'enfant uniquement à un message enfant (empêche de joindre des fichiers au message de l'autre).
  if v_msg.sender = 'parent' then
    if not app.is_parent_of(v_msg.family_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  elsif v_msg.sender = 'child' then
    if not coalesce(v_msg.child_id = app.current_child_id(), false) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  else
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select count(*) filter (where a.kind = 'image')::integer,
         count(*) filter (where a.kind <> 'image')::integer
    into v_exist_imgs, v_exist_others
    from public.message_attachments a
   where a.message_id = v_msg.id;

  select count(*) filter (where a.kind = 'image')::integer,
         count(*) filter (where a.kind <> 'image')::integer
    into v_imgs, v_others
    from public.message_attachments a
   where a.id = any(p_attachment_ids)
     and a.sender_user_id = v_uid
     and a.child_id = v_msg.child_id
     and a.message_id is null;

  if (v_imgs + v_others) <> cardinality(p_attachment_ids) then
    raise exception 'invalid_attachments' using errcode = '22023';
  end if;
  if (v_exist_imgs + v_imgs) > 3
     or (v_exist_others + v_others) > 1
     or ((v_exist_imgs + v_imgs) > 0 and (v_exist_others + v_others) > 0) then
    raise exception 'too_many_attachments_per_message' using errcode = '22023';
  end if;

  if to_regclass('storage.objects') is not null then
    for v_att in
      select a.id, a.kind, a.size_bytes, a.storage_path
        from public.message_attachments a
       where a.id = any(p_attachment_ids)
         and a.sender_user_id = v_uid
         and a.child_id = v_msg.child_id
         and a.message_id is null
    loop
      if not app.storage_object_exists('message-attachments', v_att.storage_path) then
        raise exception 'attachment_missing' using errcode = '22023';
      end if;
      v_meta := app.storage_object_meta('message-attachments', v_att.storage_path);
      v_max_bytes := case v_att.kind
        when 'image'    then 5242880
        when 'video'    then 20971520
        when 'audio'    then 10485760
        when 'document' then 10485760
      end;
      if v_meta is not null and (v_meta ->> 'size') ~ '^[0-9]+$' then
        v_real_size := (v_meta ->> 'size')::bigint;
        if v_real_size <= 0 or v_real_size > v_max_bytes or v_real_size > v_att.size_bytes then
          raise exception 'attachment_size_mismatch' using errcode = '22023';
        end if;
        if v_real_size < v_att.size_bytes then
          update public.message_attachments set size_bytes = v_real_size where id = v_att.id;
        end if;
      end if;
      v_real_mime := nullif(btrim(coalesce(v_meta ->> 'mimetype', '')), '');
      if v_real_mime is not null and not app.attachment_mime_allowed(v_att.kind, v_real_mime) then
        raise exception 'attachment_type_forbidden' using errcode = '22023';
      end if;
    end loop;
  end if;

  update public.message_attachments
     set message_id = v_msg.id
   where id = any(p_attachment_ids)
     and sender_user_id = v_uid
     and child_id = v_msg.child_id
     and message_id is null;
  get diagnostics v_linked = row_count;

  return jsonb_build_object('linked', v_linked);
end;
$$;
revoke execute on function public.attachment_attach_message(uuid[], uuid) from public, anon;
grant  execute on function public.attachment_attach_message(uuid[], uuid) to authenticated;

-- Liste des pièces expirées, orphelines (> 2 h sans message) ou mises en file
-- suite à l'effacement d'un message, que le client peut purger du Storage.
create or replace function public.attachments_expired_paths(
  p_family_id uuid default null,
  p_child_id  uuid default null
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_family uuid;
begin
  if p_child_id is not null then
    select c.family_id into v_family from public.children c where c.id = p_child_id;
    if v_family is null or not (app.is_parent_of(v_family) or coalesce(p_child_id = app.current_child_id(), false)) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  elsif p_family_id is not null and app.is_parent_of(p_family_id) then
    v_family := p_family_id;
  else
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'storage_path', x.storage_path))
      from (
        select id, storage_path, sort_at
          from (
            select a.id, a.storage_path, a.expires_at as sort_at
              from public.message_attachments a
             where a.family_id = v_family
               and (p_child_id is null or a.child_id = p_child_id)
               and a.purged_at is null
               and (
                 a.expires_at <= now()
                 or (a.message_id is null and a.created_at < now() - interval '2 hours')
               )
            union all
            select q.id, q.storage_path, q.queued_at as sort_at
              from app.attachment_purge_queue q
             where q.family_id = v_family
               and (
                 p_child_id is null
                 or q.child_id = p_child_id
                 or (q.child_id is null and app.is_parent_of(v_family))
               )
          ) u
         order by sort_at asc
         limit 50
      ) x
  ), '[]'::jsonb);
end;
$$;
revoke execute on function public.attachments_expired_paths(uuid, uuid) from public, anon;
grant  execute on function public.attachments_expired_paths(uuid, uuid) to authenticated;

-- Point B : avant rgpd_delete_child ou rgpd_delete_family, marque toutes les pièces
-- visées comme expirées et renvoie tous les chemins (actifs + file) afin que le
-- client supprime d'abord les fichiers dans Storage tant qu'il en a le droit.
create or replace function public.attachments_prepare_erasure(
  p_family_id uuid,
  p_child_id  uuid default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if p_child_id is not null then
    if not app.is_parent_of(p_family_id)
       or not exists (select 1 from public.children c where c.id = p_child_id and c.family_id = p_family_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  else
    -- Mêmes garde-fous que rgpd_delete_family : propriétaire + second facteur (app.is_owner_of).
    if not app.is_owner_of(p_family_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  end if;
  if not app.recent_auth(600) then
    raise exception 'reauthentication_needed' using errcode = '42501';
  end if;

  update public.message_attachments a
     set expires_at = least(a.expires_at, now())
   where a.family_id = p_family_id
     and (p_child_id is null or a.child_id = p_child_id)
     and a.purged_at is null;

  return coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'storage_path', x.storage_path))
      from (
        select a.id, a.storage_path
          from public.message_attachments a
         where a.family_id = p_family_id
           and (p_child_id is null or a.child_id = p_child_id)
           and a.purged_at is null
        union all
        select q.id, q.storage_path
          from app.attachment_purge_queue q
         where q.family_id = p_family_id
           and (p_child_id is null or q.child_id = p_child_id or q.child_id is null)
      ) x
  ), '[]'::jsonb);
end;
$$;
revoke execute on function public.attachments_prepare_erasure(uuid, uuid) from public, anon;
grant  execute on function public.attachments_prepare_erasure(uuid, uuid) to authenticated;

create or replace function public.attachments_mark_purged(p_ids uuid[])
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_n1 integer := 0;
  v_n2 integer := 0;
begin
  if p_ids is null or cardinality(p_ids) = 0 then return 0; end if;
  -- Point A : refuse de marquer « purgé » tant que le fichier existe encore dans storage.objects.
  update public.message_attachments a
     set purged_at = now()
   where a.id = any(p_ids)
     and a.purged_at is null
     and (a.expires_at <= now() or (a.message_id is null and a.created_at < now() - interval '2 hours'))
     and (app.is_parent_of(a.family_id) or coalesce(a.child_id = app.current_child_id(), false))
     and not app.storage_object_exists('message-attachments', a.storage_path);
  get diagnostics v_n1 = row_count;

  -- Point B : retire aussi de la file d'effacement les chemins dont le fichier est bien parti de Storage.
  delete from app.attachment_purge_queue q
   where q.id = any(p_ids)
     and (app.is_parent_of(q.family_id) or coalesce(q.child_id = app.current_child_id(), false))
     and not app.storage_object_exists('message-attachments', q.storage_path);
  get diagnostics v_n2 = row_count;

  return v_n1 + v_n2;
end;
$$;
revoke execute on function public.attachments_mark_purged(uuid[]) from public, anon;
grant  execute on function public.attachments_mark_purged(uuid[]) to authenticated;

create or replace function app.family_has_storage_attachments(p_family_id uuid)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_exists boolean := false;
begin
  if to_regclass('storage.objects') is null then
    return false;
  end if;
  execute 'select exists (select 1 from storage.objects where bucket_id = $1 and name like $2)'
    into v_exists using 'message-attachments', p_family_id::text || '/%';
  return coalesce(v_exists, false);
end;
$$;
revoke execute on function app.family_has_storage_attachments(uuid) from public, anon, authenticated;

-- Garde serveur : empêche la suppression d'une famille (rgpd_delete_family ou delete_my_account)
-- tant qu'il reste au moins un fichier de cette famille dans storage.objects (évite tout fichier orphelin).
create or replace function app.trg_families_block_delete_with_storage_attachments()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if app.family_has_storage_attachments(old.id) then
    raise exception 'family_attachments_not_purged' using errcode = 'P0001';
  end if;
  return old;
end;
$$;
revoke execute on function app.trg_families_block_delete_with_storage_attachments() from public, anon, authenticated;

drop trigger if exists trg_families_block_delete_with_storage_attachments on public.families;
create trigger trg_families_block_delete_with_storage_attachments
  before delete on public.families
  for each row execute function app.trg_families_block_delete_with_storage_attachments();

-- Compartiment privé Supabase Storage + politiques RLS strictes (uniquement en prod Supabase).
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values (
      'message-attachments',
      'message-attachments',
      false,
      20971520,
      array[
        'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
        'video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp',
        'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/webm',
        'audio/3gpp', 'audio/amr', 'audio/wav', 'audio/x-m4a',
        'application/pdf', 'text/plain', 'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-powerpoint',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      ]
    )
    on conflict (id) do update
      set public = false,
          file_size_limit = 20971520,
          allowed_mime_types = excluded.allowed_mime_types;
  end if;

  if to_regclass('storage.objects') is not null then
    drop policy if exists message_attachments_obj_select on storage.objects;
    create policy message_attachments_obj_select on storage.objects
      for select to authenticated
      using (
        bucket_id = 'message-attachments'
        and exists (
          select 1 from public.message_attachments a
           where a.storage_path = name
             and a.purged_at is null
             and a.expires_at > now()
             and (app.is_parent_of(a.family_id) or coalesce(a.child_id = app.current_child_id(), false))
        )
      );

    -- Point A + B : Supabase Storage remove() exige SELECT et DELETE sur storage.objects.
    -- Cette règle laisse voir à la famille ses fichiers expirés, orphelins ou en file d'effacement.
    drop policy if exists message_attachments_obj_select_purge on storage.objects;
    create policy message_attachments_obj_select_purge on storage.objects
      for select to authenticated
      using (
        bucket_id = 'message-attachments'
        and (
          exists (
            select 1 from public.message_attachments a
             where a.storage_path = name
               and a.purged_at is null
               and (a.expires_at <= now() or (a.message_id is null and a.created_at < now() - interval '2 hours'))
               and (app.is_parent_of(a.family_id) or coalesce(a.child_id = app.current_child_id(), false))
          )
          or app.can_purge_queued_attachment(name)
        )
      );

    drop policy if exists message_attachments_obj_insert on storage.objects;
    create policy message_attachments_obj_insert on storage.objects
      for insert to authenticated
      with check (
        bucket_id = 'message-attachments'
        and exists (
          select 1 from public.message_attachments a
           where a.storage_path = name
             and a.sender_user_id = (select auth.uid())
             and a.purged_at is null
             and a.expires_at > now()
        )
      );

    drop policy if exists message_attachments_obj_delete on storage.objects;
    create policy message_attachments_obj_delete on storage.objects
      for delete to authenticated
      using (
        bucket_id = 'message-attachments'
        and (
          -- Pièce expirée ou orpheline de la famille : effacement autorisé sans service_role.
          exists (
            select 1 from public.message_attachments a
             where a.storage_path = name
               and (a.expires_at <= now() or (a.message_id is null and a.created_at < now() - interval '2 hours'))
               and (app.is_parent_of(a.family_id) or coalesce(a.child_id = app.current_child_id(), false))
          )
          -- Pièce mise en file suite à l'effacement d'un message :
          or app.can_purge_queued_attachment(name)
          -- Ou ligne déjà supprimée dans le dossier de la famille :
          or (
            not exists (select 1 from public.message_attachments a where a.storage_path = name)
            and app.is_parent_of(nullif(split_part(name, '/', 1), '')::uuid)
          )
        )
      );
  end if;
end $$;

-- Export RGPD : liste des pièces jointes (métadonnées)
create or replace function app.export_message_attachments(p_child uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'message_id', a.message_id, 'sender_role', a.sender_role,
    'kind', a.kind, 'mime_type', a.mime_type, 'file_name', a.file_name,
    'size_bytes', a.size_bytes, 'duration_sec', a.duration_sec,
    'created_at', a.created_at, 'expires_at', a.expires_at, 'purged_at', a.purged_at
  ) order by a.created_at), '[]'::jsonb)
    from public.message_attachments a where a.child_id = p_child;
$$;
revoke execute on function app.export_message_attachments(uuid) from public, anon;
grant  execute on function app.export_message_attachments(uuid) to authenticated;

insert into app.rgpd_export_parts (key, fn, note) values
  ('message_attachments', 'app.export_message_attachments', 'Lot B3 : pièces jointes de la conversation (métadonnées)')
on conflict (key) do update set fn = excluded.fn, note = excluded.note;

do $$
begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
