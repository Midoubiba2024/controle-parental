-- =============================================================================
-- LOT 20 — SOS enrichi (1/3) : MESSAGES de l'enfant joints à SON SOS (#34).
--
--   * Le SOS part TOUJOURS d'abord, exactement comme avant (aucun changement de
--     public.sos_events ni de son envoi) : un message est un COMPLÉMENT écrit
--     ensuite, jamais un préalable.
--   * public.sos_notes : un message rapide (code, traduit à l'affichage) ou un
--     texte libre court (200 caractères au plus). Horodatage SERVEUR.
--   * Écriture UNIQUEMENT par la RPC public.sos_add_note (compte de l'enfant, sur
--     SON SOS, ouvert ou clos depuis moins de 30 min — un message mis en file hors
--     ligne pendant le SOS arrive encore). Idempotente sur l'identifiant choisi
--     par l'appareil : la file hors ligne peut rejouer sans doublon.
--   * Lecture : adultes de la famille, et l'enfant lui-même (transparence).
--   * Alerte : l'alerte « sos » existante est mise à jour (compteur dans detail),
--     jamais une nouvelle alerte par message.
--   * Conservation : celle du SOS (cascade sur sos_events, 365 j) ; effacement
--     RGPD en cascade (enfant, famille) ; export : app.sos_notes_export_child.
--
-- ADDITIF, IDEMPOTENT. Dépend de 0012 (sos_events) et 0040–0041 (alertes).
-- =============================================================================

create table if not exists public.sos_notes (
  id          uuid primary key,
  sos_id      uuid not null references public.sos_events (id) on delete cascade,
  family_id   uuid not null references public.families (id) on delete cascade,
  child_id    uuid not null references public.children (id) on delete cascade,
  device_id   uuid references public.devices (id) on delete set null,
  -- Message rapide (texte dans les catalogues : strings.xml, i18n, relais).
  quick_code  text check (quick_code is null or quick_code in ('lost', 'danger', 'call_me', 'battery_low')),
  body        text check (body is null or char_length(body) between 1 and 200),
  created_at  timestamptz not null default now(),
  constraint sos_notes_not_empty check (quick_code is not null or body is not null)
);
create index if not exists idx_sos_notes_sos    on public.sos_notes (sos_id, created_at);
create index if not exists idx_sos_notes_child  on public.sos_notes (child_id);
create index if not exists idx_sos_notes_family on public.sos_notes (family_id);
create index if not exists idx_sos_notes_device on public.sos_notes (device_id) where device_id is not null;
comment on table public.sos_notes is
  'LOT20 : messages de l''enfant joints à SON SOS (complément envoyé après le SOS). Écriture : RPC sos_add_note.';

alter table public.sos_notes enable row level security;
do $$ begin
  create policy sos_notes_select on public.sos_notes
    for select to authenticated
    using (app.is_parent_of(family_id) or coalesce(child_id = app.current_child_id(), false));
exception when duplicate_object then null; end $$;
-- Aucune policy d'écriture : RPC uniquement.
revoke all on public.sos_notes from anon, authenticated;
grant select on public.sos_notes to authenticated;

-- Realtime : la fiche du SOS se met à jour en direct dans la console.
do $$
begin
  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sos_notes') then
    alter publication supabase_realtime add table public.sos_notes;
  end if;
exception when undefined_object then
  raise notice 'publication supabase_realtime absente — Realtime non activé';
end $$;

-- --- Un complément est-il encore accepté pour ce SOS ? ---------------------------
-- SOS de l'enfant COURANT, ouvert, ou clos depuis moins de 30 min ; jamais plus de
-- 24 h après son début (une file hors ligne très ancienne ne réécrit pas l'histoire).
create or replace function app.sos_accepts_extras(p_sos uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.sos_events s
     where s.id = p_sos
       and s.child_id = app.current_child_id()
       and app.device_belongs_to_current_child(s.device_id)
       and s.started_at > now() - interval '24 hours'
       and (s.status::text <> 'resolved' or coalesce(s.ended_at, now()) > now() - interval '30 minutes'));
$$;
revoke execute on function app.sos_accepts_extras(uuid) from public, anon, authenticated;

-- --- Compteurs non sensibles sur l'alerte « sos » (jamais le texte) ---------------
create or replace function app.sos_alert_touch_extras(p_sos uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.parent_alerts a
     set detail = a.detail || jsonb_build_object(
           'notes', (select count(*) from public.sos_notes n where n.sos_id = p_sos))
   where a.source_table = 'sos_events' and a.source_id = p_sos and a.type = 'sos';
exception when others then
  perform app.alert_log_error('sos_alert_touch_extras', sqlstate, sqlerrm);
end;
$$;
revoke execute on function app.sos_alert_touch_extras(uuid) from public, anon, authenticated;

-- --- RPC de l'appareil : ajouter un message ---------------------------------------
-- Rend {"id", "created_at"} (aussi pour un rejeu du même identifiant), ou
-- {"error": "not_allowed" | "invalid" | "too_many"}.
create or replace function public.sos_add_note(p_id uuid, p_sos uuid, p_quick text default null, p_body text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s      public.sos_events%rowtype;
  v_body text := nullif(btrim(regexp_replace(coalesce(p_body, ''), '[[:cntrl:]]+', ' ', 'g')), '');
  n      public.sos_notes%rowtype;
begin
  if (select auth.uid()) is null or p_id is null or p_sos is null then
    return jsonb_build_object('error', 'not_allowed');
  end if;
  -- Rejeu (file hors ligne) : la ligne existe déjà pour CE SOS de CET enfant.
  select * into n from public.sos_notes x where x.id = p_id;
  if found then
    if n.sos_id = p_sos and n.child_id = app.current_child_id() then
      return jsonb_build_object('id', n.id, 'created_at', n.created_at);
    end if;
    return jsonb_build_object('error', 'not_allowed');
  end if;
  if not app.sos_accepts_extras(p_sos) then return jsonb_build_object('error', 'not_allowed'); end if;
  if (p_quick is null and v_body is null)
     or (p_quick is not null and p_quick not in ('lost', 'danger', 'call_me', 'battery_low'))
     or char_length(coalesce(v_body, '')) > 200 then
    return jsonb_build_object('error', 'invalid');
  end if;
  select * into s from public.sos_events where id = p_sos;
  -- Verrou du SOS : le plafond ne se contourne pas par des appels simultanés.
  perform pg_advisory_xact_lock(hashtextextended('cp.sos_extras:' || p_sos::text, 0));
  if (select count(*) from public.sos_notes x where x.sos_id = p_sos) >= 20 then
    return jsonb_build_object('error', 'too_many');
  end if;
  insert into public.sos_notes (id, sos_id, family_id, child_id, device_id, quick_code, body)
  values (p_id, p_sos, s.family_id, s.child_id, s.device_id, p_quick, v_body)
  on conflict (id) do nothing
  returning * into n;
  if n.id is null then return jsonb_build_object('error', 'not_allowed'); end if;
  perform app.sos_alert_touch_extras(p_sos);
  return jsonb_build_object('id', n.id, 'created_at', n.created_at);
end;
$$;
revoke execute on function public.sos_add_note(uuid, uuid, text, text) from public, anon;
grant execute on function public.sos_add_note(uuid, uuid, text, text) to authenticated;

-- --- Export RGPD (à brancher dans public.export_child_data, cf. 0044) -------------
create or replace function app.sos_notes_export_child(p_child uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'sos_id', n.sos_id, 'quick_code', n.quick_code, 'body', n.body, 'created_at', n.created_at)
         order by n.created_at), '[]'::jsonb)
    from public.sos_notes n
   where n.child_id = p_child;
$$;
revoke execute on function app.sos_notes_export_child(uuid) from public, anon, authenticated;

-- --- Compatibilité LOT 15 (fusionné avant ou après) : règle de double authentification
--     et garde de cohérence famille ↔ enfant ↔ appareil posées sur les nouvelles tables.
do $$
begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
