-- =============================================================================
-- Messagerie de l'enfant (docs/31-MESSAGERIE-ENFANT.md) : répondre à un message
-- précis, réagir, et « effacer » côté enfant (= masquer ; les parents gardent
-- leur copie).
--
--   1. public.messages.reply_to       : message cité, du même enfant (vérifié).
--   2. public.messages.child_hidden_at : jamais écrit directement ; l'enfant ne
--      lit plus le message, ni ses pièces jointes (table et stockage).
--   3. public.message_reactions + public.message_react(...).
--   4. public.messages_hide_for_child(...) : réservée au téléphone de l'enfant.
--
-- ADDITIF, IDEMPOTENT. Les applications actuelles ignorent ces champs.
-- =============================================================================

-- Sans clé étrangère, exprès : si le message cité est effacé, la réponse garde son identifiant, et les deux
-- applications peuvent écrire « Message effacé » au lieu de faire disparaître la citation.
alter table public.messages
  add column if not exists reply_to uuid;
alter table public.messages
  add column if not exists child_hidden_at timestamptz;

comment on column public.messages.reply_to is
  'Message cité par cette réponse (même enfant, vérifié à l''insertion). Il peut avoir été effacé depuis.';
comment on column public.messages.child_hidden_at is
  'Message masqué par l''enfant sur ses téléphones (public.messages_hide_for_child) ; les parents le gardent. Irréversible.';

-- -----------------------------------------------------------------------------
-- 1. Insertion : citation du même enfant ; jamais de message « né masqué ».
-- -----------------------------------------------------------------------------
create or replace function app.messages_guard_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.child_hidden_at is not null then
    raise exception 'messages : child_hidden_at n''est pas modifiable' using errcode = '42501';
  end if;
  -- Même message d'erreur que la citation soit absente, masquée par l'enfant ou d'un autre enfant.
  if new.reply_to is not null and not exists (
       select 1 from public.messages m
        where m.id = new.reply_to
          and m.child_id = new.child_id
          and m.family_id = new.family_id
          and (new.sender <> 'child' or m.child_hidden_at is null)) then
    raise exception 'invalid_reply_to' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function app.messages_guard_insert() from public, anon, authenticated;
create or replace trigger trg_messages_guard_insert
  before insert on public.messages
  for each row execute function app.messages_guard_insert();

-- -----------------------------------------------------------------------------
-- 2. Mise à jour : la garde de 0031, qui protège en plus les deux colonnes.
--    (Le privilège UPDATE d'authenticated reste limité à read_at, 0018.)
-- -----------------------------------------------------------------------------
create or replace function app.messages_guard_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Suppression du compte auteur (ON DELETE SET NULL) : seule created_by → NULL.
  if old.created_by is not null and new.created_by is null
     and (to_jsonb(new) - 'created_by') = (to_jsonb(old) - 'created_by') then
    return new;
  end if;
  if new.body       is distinct from old.body
     or new.sender     is distinct from old.sender
     or new.family_id  is distinct from old.family_id
     or new.child_id   is distinct from old.child_id
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'messages : seul read_at est modifiable (contenu immuable)';
  end if;
  if new.reply_to is distinct from old.reply_to then
    raise exception 'messages : reply_to n''est pas modifiable';
  end if;
  if old.child_hidden_at is not null and new.child_hidden_at is distinct from old.child_hidden_at then
    raise exception 'messages : un masquage est définitif';
  end if;
  return new;
end;
$$;
revoke execute on function app.messages_guard_update() from public, anon;

-- -----------------------------------------------------------------------------
-- 3. Lecture : l'enfant ne voit plus un message masqué, et ne peut plus le
--    marquer lu (même par un UPDATE sans filtre).
-- -----------------------------------------------------------------------------
alter policy messages_select on public.messages
  using (app.is_parent_of(family_id)
         or (child_id = app.current_child_id() and child_hidden_at is null));

alter policy messages_update_child on public.messages
  using (child_id = app.current_child_id() and sender = 'parent' and child_hidden_at is null)
  with check (child_id = app.current_child_id() and sender = 'parent' and child_hidden_at is null);

-- -----------------------------------------------------------------------------
-- 4. Pièces jointes d'un message masqué : la marque est recopiée sur la pièce
--    (la file d'effacement doit la connaître après la disparition du message).
--    Les règles Storage de 0115 lisent message_attachments sous RLS : elles
--    suivent donc la règle ci-dessous.
-- -----------------------------------------------------------------------------
alter table public.message_attachments
  add column if not exists child_hidden_at timestamptz;
alter table app.attachment_purge_queue
  add column if not exists child_hidden boolean not null default false;

create or replace function app.message_attachments_follow_hidden()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.message_id is not null then
    -- « for share » : attend un masquage en cours avant de lire.
    select m.child_hidden_at into new.child_hidden_at
      from public.messages m where m.id = new.message_id for share;
  end if;
  return new;
end;
$$;
revoke execute on function app.message_attachments_follow_hidden() from public, anon, authenticated;
create or replace trigger trg_message_attachments_follow_hidden
  before insert or update of message_id on public.message_attachments
  for each row execute function app.message_attachments_follow_hidden();

alter policy message_attachments_select on public.message_attachments
  using (app.is_parent_of(family_id)
         or coalesce(child_id = app.current_child_id() and child_hidden_at is null, false));

create or replace function app.trg_message_attachments_queue_purge()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.purged_at is null and old.storage_path is not null then
    -- Voir 0115 : famille ou enfant en cours de suppression.
    if exists (select 1 from public.families f where f.id = old.family_id) then
      insert into app.attachment_purge_queue (family_id, child_id, storage_path, child_hidden)
      values (
        old.family_id,
        (select c.id from public.children c where c.id = old.child_id),
        old.storage_path,
        old.child_hidden_at is not null
      )
      on conflict (storage_path) do nothing;
    end if;
  end if;
  return old;
end;
$$;
revoke execute on function app.trg_message_attachments_queue_purge() from public, anon, authenticated;

create or replace function app.can_purge_queued_attachment(p_path text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from app.attachment_purge_queue q
     where q.storage_path = p_path
       and (app.is_parent_of(q.family_id)
            or coalesce(q.child_id = app.current_child_id() and not q.child_hidden, false))
  );
$$;
revoke execute on function app.can_purge_queued_attachment(text) from public, anon;
grant  execute on function app.can_purge_queued_attachment(text) to authenticated;

-- 0115, sans les pièces masquées quand c'est l'enfant qui demande : il ne peut
-- plus les lire, les parents les purgeront.
create or replace function public.attachments_expired_paths(
  p_family_id uuid default null,
  p_child_id  uuid default null
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_family uuid;
  v_parent boolean;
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
  v_parent := app.is_parent_of(v_family);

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
               and (v_parent or a.child_hidden_at is null)
               and (
                 a.expires_at <= now()
                 or (a.message_id is null and a.created_at < now() - interval '2 hours')
               )
            union all
            select q.id, q.storage_path, q.queued_at as sort_at
              from app.attachment_purge_queue q
             where q.family_id = v_family
               and (v_parent or not q.child_hidden)
               and (
                 p_child_id is null
                 or q.child_id = p_child_id
                 or (q.child_id is null and v_parent)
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

-- -----------------------------------------------------------------------------
-- 5. Réactions. Lecture : les mêmes personnes que le message ; écriture : RPC.
-- -----------------------------------------------------------------------------
create table if not exists public.message_reactions (
  message_id  uuid not null references public.messages (id) on delete cascade,
  family_id   uuid not null references public.families (id) on delete cascade,
  child_id    uuid not null references public.children (id) on delete cascade,
  author_kind text not null check (author_kind in ('parent', 'child')),
  user_id     uuid not null references auth.users (id) on delete cascade,
  -- ❤️ 👍 😂 🤲 😮
  emoji       text not null check (emoji in (
                U&'\2764\FE0F', U&'\+01F44D', U&'\+01F602', U&'\+01F932', U&'\+01F62E')),
  created_at  timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index if not exists idx_message_reactions_child  on public.message_reactions (child_id, created_at desc);
create index if not exists idx_message_reactions_family on public.message_reactions (family_id);
create index if not exists idx_message_reactions_user   on public.message_reactions (user_id);

alter table public.message_reactions enable row level security;
do $$ begin
  create policy message_reactions_select on public.message_reactions
    for select to authenticated
    -- La sous-requête passe par les règles de public.messages.
    using (exists (select 1 from public.messages m where m.id = message_reactions.message_id));
exception when duplicate_object then null; end $$;
revoke all on table public.message_reactions from public, anon, authenticated;
grant select on table public.message_reactions to authenticated;

comment on table public.message_reactions is
  'Réactions aux messages de la conversation interne (une par personne et par message). Ni notification ni alerte ; effacées avec leur message.';

create or replace function public.message_react(p_message uuid, p_emoji text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_msg   public.messages;
  v_kind  text;
  v_emoji text := case when p_emoji = U&'\2764' then U&'\2764\FE0F' else p_emoji end;
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  -- Verrou du message : deux téléphones du même enfant passent l'un après l'autre.
  select * into v_msg from public.messages m where m.id = p_message for no key update;
  if v_msg.id is not null and app.is_parent_of(v_msg.family_id) then
    v_kind := 'parent';
  elsif v_msg.id is not null
        and coalesce(v_msg.child_id = app.current_child_id(), false)
        and v_msg.child_hidden_at is null then
    v_kind := 'child';
  else
    -- Message absent, masqué ou d'une autre conversation : même réponse.
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_emoji is not null and v_emoji not in (
       U&'\2764\FE0F', U&'\+01F44D', U&'\+01F602', U&'\+01F932', U&'\+01F62E') then
    raise exception 'invalid_emoji' using errcode = '22023';
  end if;

  -- L'enfant est UNE personne, même avec deux téléphones (deux comptes).
  delete from public.message_reactions r
   where r.message_id = v_msg.id
     and (r.user_id = v_uid or (v_kind = 'child' and r.author_kind = 'child'));
  if v_emoji is not null then
    insert into public.message_reactions (message_id, family_id, child_id, author_kind, user_id, emoji)
    values (v_msg.id, v_msg.family_id, v_msg.child_id, v_kind, v_uid, v_emoji);
  end if;
end;
$$;
revoke execute on function public.message_react(uuid, text) from public, anon;
grant  execute on function public.message_react(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Effacer côté enfant = masquer. Par sélection (p_ids) ou « tout » jusqu'au
--    dernier message affiché (p_until). Les identifiants d'autrui sont ignorés.
-- -----------------------------------------------------------------------------
create or replace function public.messages_hide_for_child(
  p_ids   uuid[]      default null,
  p_until timestamptz default null
)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_child  uuid := app.current_child_id();
  v_hidden uuid[];
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  -- Un téléphone appairé de cet enfant, et rien d'autre.
  if v_child is null or not exists (
       select 1 from public.devices d
        where d.auth_user_id = v_uid and d.child_id = v_child and d.revoked_at is null) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if (p_ids is null) = (p_until is null) or cardinality(p_ids) > 5000 then
    raise exception 'invalid_scope' using errcode = '22023';
  end if;

  with h as (
    update public.messages m
       set child_hidden_at = now()
     where m.child_id = v_child
       and m.child_hidden_at is null
       and (m.id = any(p_ids) or m.created_at <= p_until)
    returning m.id
  )
  select coalesce(array_agg(h.id), '{}') into v_hidden from h;

  update public.message_attachments a
     set child_hidden_at = now()
   where a.message_id = any(v_hidden) and a.child_hidden_at is null;

  return cardinality(v_hidden);
end;
$$;
revoke execute on function public.messages_hide_for_child(uuid[], timestamptz) from public, anon;
grant  execute on function public.messages_hide_for_child(uuid[], timestamptz) to authenticated;

-- 0115 : l'enfant ne marque pas « purgée » une pièce masquée.
create or replace function public.attachments_mark_purged(p_ids uuid[])
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_n1 integer := 0;
  v_n2 integer := 0;
begin
  if p_ids is null or cardinality(p_ids) = 0 then return 0; end if;
  update public.message_attachments a
     set purged_at = now()
   where a.id = any(p_ids)
     and a.purged_at is null
     and (a.expires_at <= now() or (a.message_id is null and a.created_at < now() - interval '2 hours'))
     and (app.is_parent_of(a.family_id)
          or coalesce(a.child_id = app.current_child_id() and a.child_hidden_at is null, false))
     and not app.storage_object_exists('message-attachments', a.storage_path);
  get diagnostics v_n1 = row_count;

  delete from app.attachment_purge_queue q
   where q.id = any(p_ids)
     and (app.is_parent_of(q.family_id)
          or coalesce(q.child_id = app.current_child_id() and not q.child_hidden, false))
     and not app.storage_object_exists('message-attachments', q.storage_path);
  get diagnostics v_n2 = row_count;

  return v_n1 + v_n2;
end;
$$;
revoke execute on function public.attachments_mark_purged(uuid[]) from public, anon;
grant  execute on function public.attachments_mark_purged(uuid[]) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Export RGPD, Realtime, règles communes (conservation et effacement : les
--    réactions suivent leur message par « on delete cascade »).
-- -----------------------------------------------------------------------------
create or replace function app.export_message_reactions(p_child uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'message_id', r.message_id, 'author_kind', r.author_kind, 'emoji', r.emoji,
    'created_at', r.created_at
  ) order by r.created_at), '[]'::jsonb)
    from public.message_reactions r where r.child_id = p_child;
$$;
revoke execute on function app.export_message_reactions(uuid) from public, anon;
grant  execute on function app.export_message_reactions(uuid) to authenticated;

insert into app.rgpd_export_parts (key, fn, note) values
  ('message_reactions', 'app.export_message_reactions', 'Réactions aux messages de la conversation')
on conflict (key) do update set fn = excluded.fn, note = excluded.note;

do $$ begin
  alter publication supabase_realtime add table public.message_reactions;
exception when duplicate_object then null; end $$;

do $$
begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
