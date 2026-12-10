-- =============================================================================
-- LOT 19 (2/2) — Message des parents en plein écran (#38), arrêt de la sonnerie
-- (#39) : niveau du message, durée de vie de « ring_stop », accusés de l'appareil.
--
--   1) app.commands_before_insert (remplace le corps de 0035, logique inchangée) :
--        * payload.level ∈ {normal, important}, réservé à la commande « message »
--          (absent = normal : consoles et essais d'avant ce lot) ;
--        * ring_stop : 2 minutes (une sonnerie dure 60 s au plus).
--   2) public.command_receipts : accusés de l'appareil, une ligne par commande :
--        * read_at                   — l'enfant a touché « J'ai lu » (message) ;
--        * ring_ended_at / ring_end_reason — comment la sonnerie s'est arrêtée :
--          child_button (bouton à l'écran ou de la notification), child_key
--          (volume, marche/arrêt), parent (commande ring_stop), timeout (seule
--          après 1 minute), other (autre arrêt, dont un appel ou le composeur
--          au premier plan : volontairement NON distingué — aucune donnée
--          dérivée d'un appel n'est collectée ; « call » est refusé).
--      AUCUNE écriture directe par un compte client (ni parent, ni appareil) :
--      tout passe par la RPC ci-dessous. Lecture : parents de la famille et
--      l'appareil concerné (RLS).
--   3) public.command_receipt(p_command, p_event, p_age_ms, p_reason) :
--      SECURITY DEFINER ; SEUL l'appareil destinataire (non retiré, lié au compte
--      appelant : app.device_belongs_to_current_child) peut :
--        * 'read'     : marquer lu SON message IMPORTANT exécuté (acked) — un message
--                       Normal n'est qu'une notification, sans « J'ai lu » ;
--        * 'ring_end' : dire comment SA sonnerie (acked, « ringing ») s'est arrêtée.
--      Le premier accusé est conservé (rejouable sans effet). L'heure est celle
--      du geste : now() − p_age_ms (temps écoulé mesuré sur le téléphone, insensible
--      à son horloge murale), bornée par le serveur : jamais avant la réception
--      de la commande, jamais dans le futur, âge plafonné à 24 h.
--      Errcodes : 42501 (pas son appareil / commande inconnue), 22023 (événement,
--      raison ou commande inadaptés), 55000 (commande pas encore exécutée).
--
-- Rétention / RGPD : les accusés partent avec leur commande (ON DELETE CASCADE :
-- purge des commandes à 30 jours, effacement de l'enfant ou de la famille).
--
-- ADDITIF et IDEMPOTENT. Dépend de 0065 (valeur ring_stop) et 0035.
-- Aucune Edge Function, aucune clé service_role.
-- =============================================================================


-- =============================================================================
-- 1) Insertion d'une commande : durée de vie par type + charge utile valide.
-- =============================================================================
create or replace function app.commands_before_insert()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_minutes integer;
begin
  if new.payload is null or jsonb_typeof(new.payload) <> 'object' then
    raise exception 'commande : charge utile invalide' using errcode = '22023';
  end if;

  if new.payload ? 'duration_minutes' then
    if new.type::text <> 'pause'
       or jsonb_typeof(new.payload -> 'duration_minutes') <> 'number'
       or (new.payload ->> 'duration_minutes') !~ '^[0-9]{1,4}$'
       or (new.payload ->> 'duration_minutes')::integer not between 1 and 1440 then
      raise exception 'commande : durée de pause invalide (1 à 1440 minutes, type pause)'
        using errcode = '22023';
    end if;
    v_minutes := (new.payload ->> 'duration_minutes')::integer;
  end if;

  if new.payload ? 'message'
     and (jsonb_typeof(new.payload -> 'message') <> 'string'
          or char_length(new.payload ->> 'message') > 500) then
    raise exception 'commande : message invalide (500 caractères au plus)' using errcode = '22023';
  end if;

  -- LOT 19 : niveau d'un message (Normal = notification ; Important = plein écran + son).
  if new.payload ? 'level'
     and (new.type::text <> 'message'
          or jsonb_typeof(new.payload -> 'level') <> 'string'
          or (new.payload ->> 'level') not in ('normal', 'important')) then
    raise exception 'commande : niveau invalide (normal ou important, commande message)'
      using errcode = '22023';
  end if;

  new.expires_at := now() + case
    when new.type::text = 'resume' then interval '7 days'
    when new.type::text = 'pause' and v_minutes is not null then make_interval(mins => v_minutes)
    when new.type::text in ('pause', 'message') then interval '2 hours'
    when new.type::text = 'lock_now' then interval '15 minutes'
    -- LOT 19 : arrêter une sonnerie (60 s au plus) n'a plus de sens au-delà.
    when new.type::text = 'ring_stop' then interval '2 minutes'
    else interval '10 minutes'
  end;
  -- Une commande naît toujours « envoyée », sans résultat.
  new.status := 'pending';
  new.result_code := null;
  new.delivered_at := null;
  new.acked_at := null;
  return new;
end;
$$;
revoke execute on function app.commands_before_insert() from public, anon;

create or replace trigger trg_commands_before_insert
  before insert on public.commands
  for each row execute function app.commands_before_insert();


-- =============================================================================
-- 2) Accusés de l'appareil.
-- =============================================================================
create table if not exists public.command_receipts (
  command_id       uuid primary key references public.commands (id) on delete cascade,
  family_id        uuid not null references public.families (id) on delete cascade,
  child_id         uuid not null references public.children (id) on delete cascade,
  device_id        uuid not null references public.devices (id)  on delete cascade,
  read_at          timestamptz,
  ring_ended_at    timestamptz,
  ring_end_reason  text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

do $$ begin
  alter table public.command_receipts
    add constraint command_receipts_ring_end_reason_known
    check (ring_end_reason is null
           or ring_end_reason in ('child_button', 'child_key', 'parent', 'timeout', 'other'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.command_receipts
    add constraint command_receipts_ring_end_complete
    check ((ring_ended_at is null) = (ring_end_reason is null));
exception when duplicate_object then null; end $$;

create index if not exists idx_command_receipts_family on public.command_receipts (family_id);
create index if not exists idx_command_receipts_child  on public.command_receipts (child_id);
create index if not exists idx_command_receipts_device on public.command_receipts (device_id);

alter table public.command_receipts enable row level security;

-- Lecture seule pour les clients ; écriture uniquement par la RPC (SECURITY DEFINER).
revoke all on public.command_receipts from anon, authenticated;
grant select on public.command_receipts to authenticated;

do $$ begin
  create policy command_receipts_select on public.command_receipts
    for select to authenticated
    using (app.is_parent_of(family_id) or app.device_belongs_to_current_child(device_id));
exception when duplicate_object then null; end $$;

comment on table public.command_receipts is
  'LOT19 : accusés de l''appareil enfant — message lu (« J''ai lu »), fin de la sonnerie et sa raison. Écrits uniquement par public.command_receipt ; aucun contenu.';


-- =============================================================================
-- 3) RPC de l'appareil.
-- =============================================================================
create or replace function public.command_receipt(
  p_command uuid,
  p_event   text,
  p_age_ms  bigint default 0,
  p_reason  text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c       public.commands%rowtype;
  v_age   bigint := least(greatest(coalesce(p_age_ms, 0), 0), 86400000);
  v_floor timestamptz;
  v_at    timestamptz;
  r       public.command_receipts%rowtype;
begin
  select * into c from public.commands where id = p_command;
  -- Commande inconnue ou appareil d'un autre : même réponse (rien n'est révélé).
  if not found or not app.device_belongs_to_current_child(c.device_id) then
    raise exception 'accusé : commande inconnue pour cet appareil' using errcode = '42501';
  end if;

  if p_event = 'read' then
    if c.type::text <> 'message' or p_reason is not null
       or coalesce(c.payload ->> 'level', 'normal') <> 'important' then
      raise exception 'accusé : « lu » ne concerne qu''un message Important' using errcode = '22023';
    end if;
    if c.status::text <> 'acked' then
      raise exception 'accusé : message pas encore affiché (%)', c.status using errcode = '55000';
    end if;
    v_floor := coalesce(c.delivered_at, c.created_at);
  elsif p_event = 'ring_end' then
    if c.type::text <> 'ring'
       or p_reason is null
       or p_reason not in ('child_button', 'child_key', 'parent', 'timeout', 'other') then
      raise exception 'accusé : fin de sonnerie invalide' using errcode = '22023';
    end if;
    if c.status::text <> 'acked' or c.result_code is distinct from 'ringing' then
      raise exception 'accusé : cette commande n''a pas fait sonner le téléphone' using errcode = '55000';
    end if;
    v_floor := coalesce(c.acked_at, c.delivered_at, c.created_at);
  else
    raise exception 'accusé : événement inconnu' using errcode = '22023';
  end if;

  -- Heure du geste, bornée : jamais avant la réception, jamais dans le futur.
  v_at := least(now(), greatest(v_floor, now() - make_interval(secs => v_age / 1000.0)));

  insert into public.command_receipts as cr (command_id, family_id, child_id, device_id, read_at, ring_ended_at, ring_end_reason)
  values (c.id, c.family_id, c.child_id, c.device_id,
          case when p_event = 'read' then v_at end,
          case when p_event = 'ring_end' then v_at end,
          case when p_event = 'ring_end' then p_reason end)
  on conflict (command_id) do update
     set read_at         = coalesce(cr.read_at, excluded.read_at),
         ring_ended_at   = coalesce(cr.ring_ended_at, excluded.ring_ended_at),
         ring_end_reason = coalesce(cr.ring_end_reason, excluded.ring_end_reason),
         updated_at      = case when (cr.read_at is null and excluded.read_at is not null)
                                  or (cr.ring_ended_at is null and excluded.ring_ended_at is not null)
                                then now() else cr.updated_at end
  returning * into r;

  return jsonb_build_object(
    'command_id', r.command_id,
    'read_at', r.read_at,
    'ring_ended_at', r.ring_ended_at,
    'ring_end_reason', r.ring_end_reason
  );
end;
$$;
revoke execute on function public.command_receipt(uuid, text, bigint, text) from public, anon;
grant  execute on function public.command_receipt(uuid, text, bigint, text) to authenticated;

comment on function public.command_receipt(uuid, text, bigint, text) is
  'LOT19 : accusé de l''appareil destinataire — message lu (read) ou fin de sonnerie (ring_end + raison). Premier accusé conservé ; heure bornée par le serveur.';

-- Diffusion Realtime (la RLS SELECT s'applique) : la console peut voir « Lu à … »
-- et la fin de la sonnerie sans attendre sa relecture périodique.
do $$ begin
  alter publication supabase_realtime add table public.command_receipts;
exception when duplicate_object then null; when undefined_object then null; end $$;

-- Conservation (LOT 15, registre app.retention_rules, sans nouvelle tâche planifiée) :
-- 30 jours, comme les commandes (les accusés partent aussi en cascade avec elles).
do $$ begin
  if to_regclass('app.retention_rules') is not null then
    insert into app.retention_rules (name, relation, ts_expr, keep, condition, note)
    values ('command_receipts', 'public.command_receipts', 'created_at', interval '30 days', null,
            'Accusés du téléphone (message lu, fin de sonnerie) : 30 jours, comme les commandes.')
    on conflict (name) do nothing;
  end if;
end $$;

-- Compatibilité LOT 15 (migrations 0045–0054, appliquées AVANT celle-ci en production) :
-- ses garde-fous génériques (MFA des parents, cohérence de famille) s'appliquent aussi à
-- la nouvelle table. Sans le LOT 15 (banc d'un autre lot), rien n'est fait.
do $$ begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then
    perform app.apply_mfa_policies();
  end if;
  if to_regprocedure('app.apply_family_guards()') is not null then
    perform app.apply_family_guards();
  end if;
end $$;
