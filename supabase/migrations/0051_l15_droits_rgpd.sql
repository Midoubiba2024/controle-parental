-- =============================================================================
-- LOT 15 (7/8) — Droits RGPD (fonction K10) : l'ENFANT peut demander une copie
-- ou l'effacement de ses données ; le parent traite la demande ; tout est tracé.
--
-- CONTEXTE : l'export et l'effacement existaient côté parent (0022). L'enfant,
-- lui, n'avait aucun moyen d'exercer ses droits depuis son appareil.
--
-- CE FICHIER :
--   1. public.data_requests : demandes de l'enfant (« access » = recevoir une
--      copie, « erasure » = faire effacer), visibles des deux côtés.
--   2. public.child_request_data / child_cancel_data_request : pour l'APPAREIL de
--      l'enfant (écran Android à venir ; contrat : docs/18).
--   3. public.data_request_handle : le parent marque la demande comme traitée ou
--      la refuse en donnant un motif (un refus sans explication n'est pas admis).
--      Traiter une demande d'effacement ne supprime rien automatiquement : le
--      parent utilise ensuite les boutons d'effacement de la console.
--   4. public.export_child_data (0022) : même fonction, complétée par les tables
--      du LOT 15 (notes d'âge, demandes de droits) et par les alertes envoyées
--      aux parents à son sujet (LOT 14 : app.alerts_export_child, appelée par
--      app.export_child_alerts qui vérifie l'autorité parentale). La console en
--      tire aussi une version LISIBLE (page imprimable), en plus du fichier brut.
--   5. Effacement d'un enfant ou de la famille : uniquement par les RPC de 0022,
--      désormais SECURITY DEFINER avec authentification récente (moins de
--      10 minutes) ; les règles DELETE directes sont retirées. Le journal de
--      l'enfant effacé est détaché et vidé de son détail, pas supprimé.
--
-- (La suppression du compte parent est dans 0046.)
-- ADDITIF, IDEMPOTENT. Dépend de 0045, 0047, 0050.
-- =============================================================================

create table if not exists public.data_requests (
  id             uuid primary key default gen_random_uuid(),
  family_id      uuid not null references public.families (id) on delete cascade,
  child_id       uuid not null references public.children (id) on delete cascade,
  device_id      uuid references public.devices (id) on delete set null,
  kind           text not null check (kind in ('access', 'erasure')),
  status         text not null default 'pending' check (status in ('pending', 'done', 'declined', 'cancelled')),
  child_note     text check (child_note is null or char_length(child_note) <= 500),
  response_note  text check (response_note is null or char_length(response_note) <= 500),
  created_by     uuid references auth.users (id) on delete set null,
  handled_by     uuid references auth.users (id) on delete set null,
  handled_at     timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists idx_data_requests_family on public.data_requests (family_id, created_at desc);
create index if not exists idx_data_requests_child  on public.data_requests (child_id, created_at desc);
create index if not exists idx_data_requests_device on public.data_requests (device_id);
create index if not exists idx_data_requests_created_by on public.data_requests (created_by);
create index if not exists idx_data_requests_handled_by on public.data_requests (handled_by);
-- Une seule demande en attente par enfant et par type.
create unique index if not exists uq_data_requests_pending
  on public.data_requests (child_id, kind) where status = 'pending';

comment on table public.data_requests is
  'LOT15/K10 : demandes de l''enfant sur ses données (copie ou effacement), traitées par un parent. Lecture : adultes de la famille et l''enfant concerné. Écriture : RPC uniquement.';

alter table public.data_requests enable row level security;
revoke insert, update, delete on table public.data_requests from anon, authenticated;
drop policy if exists data_requests_select on public.data_requests;
create policy data_requests_select on public.data_requests
  for select to authenticated
  using (app.is_parent_of(family_id) or child_id = app.current_child_id());
drop policy if exists mfa_required on public.data_requests;
create policy mfa_required on public.data_requests as restrictive for all to authenticated
  using ((select app.mfa_ok())) with check ((select app.mfa_ok()));

do $$ begin
  insert into app.retention_rules (name, relation, ts_expr, keep, condition, note)
  values ('data_requests_closed', 'public.data_requests', 'coalesce(handled_at, created_at)',
          interval '365 days', 'status <> ''pending''',
          'Demandes de droits traitées, refusées ou annulées : 1 an (preuve de la réponse).')
  on conflict (name) do update
    set relation = excluded.relation, ts_expr = excluded.ts_expr, keep = excluded.keep,
        condition = excluded.condition, note = excluded.note;
end $$;

-- -----------------------------------------------------------------------------
-- child_request_data — l'appareil de l'enfant dépose une demande.
--   p_kind : 'access' | 'erasure' ; p_note : mot de l'enfant (facultatif, 500 car.).
-- Erreurs : unauthenticated, device_required, invalid_kind, already_pending,
-- too_many_requests (5 demandes par enfant sur 30 jours). Renvoie la demande.
-- -----------------------------------------------------------------------------
create or replace function public.child_request_data(p_kind text, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_child  public.children;
  v_device uuid;
  v_note   text := nullif(btrim(left(coalesce(p_note, ''), 500)), '');
  v_row    public.data_requests;
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  select c.* into v_child from public.children c where c.id = app.current_child_id();
  select d.id into v_device from public.devices d where d.auth_user_id = v_uid and d.revoked_at is null;
  if v_child.id is null then
    raise exception 'device_required' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('access', 'erasure') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('public.child_request_data'), hashtext(v_child.id::text));
  if exists (select 1 from public.data_requests q
             where q.child_id = v_child.id and q.kind = p_kind and q.status = 'pending') then
    raise exception 'already_pending' using errcode = 'P0001';
  end if;
  if (select count(*) from public.data_requests q
       where q.child_id = v_child.id and q.created_at > now() - interval '30 days') >= 5 then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;

  insert into public.data_requests (family_id, child_id, device_id, kind, child_note, created_by)
  values (v_child.family_id, v_child.id, v_device, p_kind, v_note, v_uid)
  returning * into v_row;

  perform app.audit(v_child.family_id, 'rights.requested', v_child.id, 'data_requests', v_row.id,
                    jsonb_build_object('kind', p_kind));
  return to_jsonb(v_row);
end;
$$;
revoke execute on function public.child_request_data(text, text) from public, anon;
grant  execute on function public.child_request_data(text, text) to authenticated;

-- L'enfant retire SA demande tant qu'elle est en attente.
create or replace function public.child_cancel_data_request(p_request_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_child uuid := app.current_child_id();
  v_row   public.data_requests;
begin
  if (select auth.uid()) is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  select q.* into v_row from public.data_requests q where q.id = p_request_id for update;
  if v_child is null or v_row.id is null or v_row.child_id <> v_child then
    raise exception 'device_required' using errcode = '42501';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'already_handled' using errcode = 'P0001';
  end if;
  update public.data_requests set status = 'cancelled', handled_at = now() where id = v_row.id;
  perform app.audit(v_row.family_id, 'rights.cancelled', v_row.child_id, 'data_requests', v_row.id,
                    jsonb_build_object('kind', v_row.kind));
  return jsonb_build_object('cancelled', true);
end;
$$;
revoke execute on function public.child_cancel_data_request(uuid) from public, anon;
grant  execute on function public.child_cancel_data_request(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- data_request_handle — un parent répond. p_status : 'done' | 'declined'.
-- Un refus exige un motif (p_note), montré à l'enfant.
-- Erreurs : forbidden, invalid_status, note_required, already_handled.
-- -----------------------------------------------------------------------------
create or replace function public.data_request_handle(
  p_request_id uuid, p_status text, p_note text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid  uuid := app.assert_adult();
  v_row  public.data_requests;
  v_note text := nullif(btrim(left(coalesce(p_note, ''), 500)), '');
begin
  select q.* into v_row from public.data_requests q where q.id = p_request_id for update;
  if v_row.id is null or not app.is_parent_of(v_row.family_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('done', 'declined') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  if p_status = 'declined' and v_note is null then
    raise exception 'note_required' using errcode = '22023';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'already_handled' using errcode = 'P0001';
  end if;

  update public.data_requests
     set status = p_status, response_note = v_note, handled_by = v_uid, handled_at = now()
   where id = v_row.id
  returning * into v_row;

  perform app.audit(v_row.family_id, 'rights.handled', v_row.child_id, 'data_requests', v_row.id,
                    jsonb_build_object('kind', v_row.kind, 'status', p_status));
  return to_jsonb(v_row);
end;
$$;
revoke execute on function public.data_request_handle(uuid, text, text) from public, anon;
grant  execute on function public.data_request_handle(uuid, text, text) to authenticated;


-- =============================================================================
-- Alertes du LOT 14 concernant l'enfant, pour l'export. app.alerts_export_child
-- (0044, LOT 14) choisit les colonnes (sans identifiants techniques ni compteurs
-- d'envoi) mais n'est exécutable par aucun client : cette fonction la rend
-- accessible au SEUL parent de l'enfant (app.is_parent_of : adulte de la famille,
-- double authentification comprise). Schéma app : non exposé par l'API.
-- =============================================================================
create or replace function app.export_child_alerts(p_child uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_family uuid;
begin
  select c.family_id into v_family from public.children c where c.id = p_child;
  if v_family is null or not app.is_parent_of(v_family) then
    raise exception 'accès refusé : autorité parentale requise sur cette famille' using errcode = '42501';
  end if;
  if to_regprocedure('app.alerts_export_child(uuid)') is null then
    return '[]'::jsonb;   -- LOT 14 absent (banc partiel) : rien à exporter
  end if;
  return app.alerts_export_child(p_child);
end;
$$;
revoke execute on function app.export_child_alerts(uuid) from public, anon;
grant  execute on function app.export_child_alerts(uuid) to authenticated;

-- =============================================================================
-- Export (0022) complété : + child_notices, data_requests, parent_alerts. Le
-- reste du corps est celui de 0022 (SECURITY INVOKER : s'exécute sous la RLS de
-- l'appelant).
-- =============================================================================
create or replace function public.export_child_data(p_child_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_family uuid;
  v_out    jsonb;
begin
  select c.family_id into v_family from public.children c where c.id = p_child_id;
  if v_family is null then
    raise exception 'enfant introuvable';
  end if;
  if not app.is_parent_of(v_family) then
    raise exception 'accès refusé : autorité parentale requise sur cette famille';
  end if;

  v_out := jsonb_build_object(
    'export_metadata', jsonb_build_object(
      'exported_at', now(),
      'child_id',    p_child_id,
      'family_id',   v_family,
      'format',      'rgpd-access-v2',
      'scope',       'Toutes les données de l''enfant (métadonnées et agrégats ; aucun contenu de tiers — voir docs/02-CONFORMITE.md).'
    ),
    'child',             (select to_jsonb(t) from public.children t where t.id = p_child_id),
    'family',            (select to_jsonb(t) from public.families t where t.id = v_family),
    'devices',           (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.devices t where t.child_id = p_child_id),
    'consents',          (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.consents t where t.child_id = p_child_id),
    'usage_daily',       (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.usage_daily t where t.child_id = p_child_id),
    'app_inventory',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.app_inventory t where t.child_id = p_child_id),
    'device_status',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.device_status t where t.child_id = p_child_id),
    'comm_events',       (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.comm_events t where t.child_id = p_child_id),
    'access_policies',   (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.access_policies t where t.child_id = p_child_id),
    'screen_time_limits',(select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.screen_time_limits t where t.child_id = p_child_id),
    'app_rules',         (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.app_rules t where t.child_id = p_child_id),
    'child_schedules',   (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.child_schedules t where t.child_id = p_child_id),
    'commands',          (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.commands t where t.child_id = p_child_id),
    'requests',          (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.requests t where t.child_id = p_child_id),
    'time_grants',       (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.time_grants t where t.child_id = p_child_id),
    'messages',          (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.messages t where t.child_id = p_child_id),
    'location_settings', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.location_settings t where t.child_id = p_child_id),
    'location_fixes',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.location_fixes t where t.child_id = p_child_id),
    'geofences',         (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.geofences t where t.child_id = p_child_id),
    'geofence_events',   (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.geofence_events t where t.child_id = p_child_id),
    'sos_events',        (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.sos_events t where t.child_id = p_child_id),
    'safety_alerts',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.safety_alerts t where t.child_id = p_child_id),
    'filter_policy',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.filter_policy t where t.child_id = p_child_id),
    'filter_rules',      (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.filter_rules t where t.child_id = p_child_id),
    'domain_events',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.domain_events t where t.child_id = p_child_id),
    'filter_status',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.filter_status t where t.child_id = p_child_id),
    'safety_signals',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.safety_signals t where t.child_id = p_child_id),
    'safety_settings',   (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.safety_settings t where t.child_id = p_child_id),
    'safety_status',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.safety_status t where t.child_id = p_child_id),
    'privacy_pauses',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.privacy_pauses t where t.child_id = p_child_id),
    'audit_log',         (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.audit_log t where t.subject_child_id = p_child_id)
  ) || jsonb_build_object(
    'child_notices',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.child_notices t where t.child_id = p_child_id),
    -- Jetons de notification des appareils de l'enfant (identifiants techniques).
    'device_push_tokens',(select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.device_push_tokens t
                           where t.device_id in (select d.id from public.devices d where d.child_id = p_child_id)),
    -- Plannings horaires attribués à l'enfant (réutilisables, au niveau famille).
    'schedules',         (select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from public.schedules s
                           where s.id in (select cs.schedule_id from public.child_schedules cs where cs.child_id = p_child_id)),
    'schedule_windows',  (select coalesce(jsonb_agg(to_jsonb(w)), '[]'::jsonb) from public.schedule_windows w
                           where w.schedule_id in (select cs.schedule_id from public.child_schedules cs where cs.child_id = p_child_id)),
    'data_requests',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.data_requests t where t.child_id = p_child_id),
    -- Alertes envoyées aux parents au sujet de l'enfant (LOT 14).
    'parent_alerts',     app.export_child_alerts(p_child_id)
  );

  -- Journalise l'accès (transparence K3 — visible de l'enfant dans « mes données »).
  perform app.audit(v_family, 'rgpd.export', p_child_id, 'children', p_child_id,
                     jsonb_build_object('via', 'export_child_data'));

  return v_out;
end;
$$;

revoke execute on function public.export_child_data(uuid) from public, anon;
grant execute on function public.export_child_data(uuid) to authenticated;


-- =============================================================================
-- Effacement d'un enfant : son journal est DÉTACHÉ et VIDÉ, pas supprimé.
-- Deux exigences à concilier :
--   * effacement (revue de conformité) : avant, les entrées le concernant
--     restaient 2 ans avec leur détail (noms de zones, de sites, d'applications) ;
--   * redevabilité (revue de sécurité) : supprimer ces entrées permettait à un
--     adulte d'effacer, avec l'enfant, la trace de ses propres consultations.
-- À la suppression d'un enfant (effacement RGPD, effacement 90 jours après la
-- majorité, suppression de la famille) : chaque entrée dont il est le sujet perd
-- son lien vers lui, sa cible et son détail ({"erased": true}) ; restent l'adulte,
-- son rôle, l'action et la date, jusqu'à la fin de la conservation du journal
-- (2 ans). L'effacement lui-même est tracé, sans prénom ni lien.
-- La suppression d'un enfant ne passe plus que par rgpd_delete_child (la règle
-- DELETE directe de 0001 est retirée), qui exige une authentification récente.
-- =============================================================================
drop trigger if exists trg_children_forget_audit on public.children;
drop function if exists app.children_forget_audit();

-- Immuabilité du journal (0031) : une seule transition de plus est admise,
-- celle du détachement ci-dessous, et seulement pendant la suppression de
-- CET enfant (marqueur de transaction posé par le déclencheur).
create or replace function app.audit_log_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - 'subject_child_id' - 'actor_id') = (to_jsonb(old) - 'subject_child_id' - 'actor_id')
     and (new.subject_child_id is not distinct from old.subject_child_id
          or (old.subject_child_id is not null and new.subject_child_id is null))
     and (new.actor_id is not distinct from old.actor_id
          or (old.actor_id is not null and new.actor_id is null))
     and (new.subject_child_id is distinct from old.subject_child_id
          or new.actor_id is distinct from old.actor_id)
  then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and old.subject_child_id is not null and new.subject_child_id is null
     and current_setting('app.erasing_child', true) = old.subject_child_id::text
     and new.detail = '{"erased": true}'::jsonb and new.target_id is null
     and (to_jsonb(new) - 'subject_child_id' - 'detail' - 'target_id')
         = (to_jsonb(old) - 'subject_child_id' - 'detail' - 'target_id')
  then
    return new;
  end if;
  raise exception 'audit_log est append-only : % interdit', tg_op;
end;
$$;

create or replace function app.children_detach_audit()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform set_config('app.erasing_child', old.id::text, true);
  update public.audit_log a
     set subject_child_id = null, target_id = null, detail = '{"erased": true}'::jsonb
   where a.subject_child_id = old.id;
  perform set_config('app.erasing_child', '', true);
  return old;
end;
$$;
revoke execute on function app.children_detach_audit() from public, anon, authenticated;

drop trigger if exists trg_children_detach_audit on public.children;
create trigger trg_children_detach_audit
  before delete on public.children
  for each row execute function app.children_detach_audit();

drop policy if exists children_write_del on public.children;
drop policy if exists families_delete on public.families;

-- Corps de 0022, désormais SECURITY DEFINER (plus de règle DELETE directe),
-- avec authentification récente (moins de 10 minutes, comme delete_my_account)
-- et une entrée de journal sans sujet ni prénom.
-- Erreurs : reauthentication_needed, et celles de 0022.
create or replace function public.rgpd_delete_child(p_child_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_family uuid;
begin
  select c.family_id into v_family from public.children c where c.id = p_child_id;
  if v_family is null then
    raise exception 'enfant introuvable';
  end if;
  if not app.is_parent_of(v_family) then
    raise exception 'accès refusé : autorité parentale requise sur cette famille';
  end if;
  if not app.recent_auth(600) then
    raise exception 'reauthentication_needed' using errcode = '42501';
  end if;

  delete from public.children where id = p_child_id;

  -- Trace de l'effacement, sans lien vers l'enfant ni prénom (minimisation).
  perform app.audit(v_family, 'rgpd.delete_child', null::uuid, 'children', null::uuid,
                     jsonb_build_object('via', 'rgpd_delete_child'));

  return jsonb_build_object('deleted', 'child', 'child_id', p_child_id, 'family_id', v_family, 'at', now());
end;
$$;

revoke execute on function public.rgpd_delete_child(uuid) from public, anon;
grant execute on function public.rgpd_delete_child(uuid) to authenticated;

-- Suppression de la famille : propriétaire seulement (0022), authentification
-- récente. SECURITY DEFINER : la règle DELETE directe de 0001 est retirée.
create or replace function public.rgpd_delete_family(p_family_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_owner_of(p_family_id) then
    raise exception 'accès refusé : seul le propriétaire (owner) de la famille peut tout effacer';
  end if;
  if not app.recent_auth(600) then
    raise exception 'reauthentication_needed' using errcode = '42501';
  end if;

  delete from public.families where id = p_family_id;

  return jsonb_build_object('deleted', 'family', 'family_id', p_family_id, 'at', now());
end;
$$;
revoke execute on function public.rgpd_delete_family(uuid) from public, anon;
grant execute on function public.rgpd_delete_family(uuid) to authenticated;
