-- =============================================================================
-- LOT 13d (3/3)
--   1) SOS : un épisode clos ne se rouvre pas, son début ne se modifie pas —
--      pour PERSONNE côté client (suivi de la PR #27).
--   2) Fin d'un appareil : trace écrite par le serveur (app.device_endings) et
--      RPC public.device_supervision_state, SEUL signal autorisant l'appareil à
--      rendre le statut de propriétaire de l'appareil (revue S2).
--   3) app.purge_orphan_device_users : épargne 30 jours les comptes d'appareil
--      ayant une fin récente, puis efface les traces (revue S2).
-- IDEMPOTENT. Aucune Edge Function, aucune clé service_role.
-- =============================================================================


-- =============================================================================
-- 1) SOS.
--
-- Avant : la policy sos_events_update_parent laissait un parent tout modifier
-- (repasser un SOS « resolved » en « active », changer started_at, le rattacher
-- à un autre enfant ou appareil), et le garde-fou « compte enfant » acceptait
-- lui aussi resolved → active. L'appareil ne diffuse déjà plus pour une ligne
-- rouverte (LOT 12b, fenêtre mesurée localement) ; ceci ferme la porte côté
-- serveur (défense en profondeur, et historique fiable).
--
-- Règles ajoutées au trigger existant app.sos_guard_child_update (0012 / 0031) :
--   * TOUS les clients : identité immuable (famille, enfant, appareil,
--     started_at, created_at) ; un épisode « resolved » garde son statut et sa
--     date de fin.
--   * Parent : acquitter (active → acked) et clore (→ resolved) restent permis ;
--     revenir à « active » depuis « acked » ne l'est pas.
--   * Compte enfant : inchangé par ailleurs (clôture seulement, pas d'auto-
--     acquittement).
--   * Action référentielle « compte qui a acquitté supprimé » : inchangée.
--
-- La policy elle-même n'est pas modifiée : une policy ne voit pas l'ancienne
-- ligne, seul un trigger peut comparer avant / après.
-- =============================================================================
create or replace function app.sos_guard_child_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Suppression du compte qui a acquitté (ON DELETE SET NULL) : seule acked_by → NULL.
  if old.acked_by is not null and new.acked_by is null
     and not exists (select 1 from auth.users u where u.id = old.acked_by)
     and (to_jsonb(new) - 'acked_by') = (to_jsonb(old) - 'acked_by') then
    return new;
  end if;

  -- Pour tous : l'identité de l'épisode ne change jamais.
  if new.family_id <> old.family_id
     or new.child_id <> old.child_id
     or new.device_id <> old.device_id
     or new.started_at <> old.started_at
     or new.created_at <> old.created_at then
    raise exception 'sos : l''épisode (enfant, appareil, début) n''est pas modifiable'
      using errcode = '42501';
  end if;

  -- Pour tous : un épisode clos reste clos.
  if old.status::text = 'resolved'
     and (new.status::text <> 'resolved' or new.ended_at is distinct from old.ended_at) then
    raise exception 'sos : un épisode clos ne peut pas être rouvert' using errcode = '42501';
  end if;

  if app.is_parent_of(new.family_id) then
    if old.status::text = 'acked' and new.status::text = 'active' then
      raise exception 'sos : un épisode acquitté ne redevient pas « actif »' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Compte enfant : pas d'accusé de réception auto.
  if new.acked_by is distinct from old.acked_by
     or new.acked_at is distinct from old.acked_at then
    raise exception 'sos : seule la clôture (resolved) est permise au compte enfant';
  end if;
  if new.status::text not in ('active', 'resolved') then
    raise exception 'sos : statut % interdit au compte enfant', new.status;
  end if;
  -- Un épisode acquitté par le parent ne repasse pas « actif » par l'enfant.
  if old.status::text = 'acked' and new.status::text = 'active' then
    raise exception 'sos : seule la clôture (resolved) est permise au compte enfant';
  end if;

  return new;
end;
$$;
revoke execute on function app.sos_guard_child_update() from public, anon;


-- =============================================================================
-- 2) FIN D'UN APPAREIL — trace faisant autorité (revue S2).
--
--    En mode Renforcé, l'app rend le statut de propriétaire de l'appareil quand
--    le parent retire l'appareil : action IRRÉVERSIBLE (seule une
--    réinitialisation d'usine permet de le reposer). L'appareil la déduisait
--    d'une lecture de devices « réponse 2xx + tableau vide » : une RLS durcie,
--    une appartenance supprimée par erreur ou une base restaurée auraient fait
--    rendre le statut à TOUS les téléphones Renforcé. Désormais seule une trace
--    écrite par le serveur AU MOMENT de la fin fait foi :
--
--      'parent_removed' : révocation (revoked_at nul → non nul) d'un appareil
--                         appairé (auth_user_id non nul) ;
--      'erased'         : suppression de la ligne devices d'un appareil appairé
--                         (effacement RGPD en cascade depuis children /
--                         families, ou suppression directe par le parent).
--    Première fin seulement (on conflict do nothing) : un appareil révoqué puis
--    effacé reste 'parent_removed'.
--
--    Pas de trace quand le compte auth de l'appareil est supprimé : devices_guard
--    (0031 §5a) pose revoked_at ET auth_user_id → NULL dans la même mise à jour ;
--    plus personne ne pourrait lire la trace. Le trigger 0031 §5b
--    (app.devices_release_membership, retrait de l'appartenance) est inchangé ;
--    celui-ci, indépendant, ne fait qu'écrire la trace.
--
--    Table du schéma app : RLS activée SANS policy, aucun droit pour anon /
--    authenticated ; lue uniquement par public.device_supervision_state
--    (SECURITY DEFINER). Contenu minimal (deux identifiants techniques, une
--    raison, une date), effacé au bout de 30 jours (§4).
-- =============================================================================
create table if not exists app.device_endings (
  device_id    uuid primary key,
  auth_user_id uuid not null,
  reason       text not null check (reason in ('parent_removed', 'erased')),
  ended_at     timestamptz not null default now()
);
create index if not exists idx_device_endings_auth_user on app.device_endings (auth_user_id);
alter table app.device_endings enable row level security;
revoke all on table app.device_endings from public, anon, authenticated;

comment on table app.device_endings is
  'LOT13d (revue S2) : fin d''un appareil appairé, écrite par le serveur (parent_removed = révoqué, erased = ligne supprimée). Seul signal autorisant l''appareil à rendre le statut de propriétaire de l''appareil (via public.device_supervision_state). Aucun accès client. Effacée après 30 jours (app.purge_orphan_device_users).';

create or replace function app.devices_record_ending()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.auth_user_id is not null then
      insert into app.device_endings (device_id, auth_user_id, reason)
      values (old.id, old.auth_user_id, 'erased')
      on conflict (device_id) do nothing;
    end if;
    return old;
  end if;

  -- UPDATE : révocation d'un appareil appairé dont le compte existe encore.
  if old.revoked_at is null and new.revoked_at is not null and new.auth_user_id is not null then
    insert into app.device_endings (device_id, auth_user_id, reason)
    values (new.id, new.auth_user_id, 'parent_removed')
    on conflict (device_id) do nothing;
  end if;
  return new;
end;
$$;
revoke execute on function app.devices_record_ending() from public, anon, authenticated;

-- AFTER (la ligne est définitive, après devices_guard) ; toute mise à jour, pas
-- seulement « update of revoked_at », pour ne dépendre d'aucune liste de colonnes.
create or replace trigger trg_devices_record_ending
  after update or delete on public.devices
  for each row execute function app.devices_record_ending();


-- =============================================================================
-- 3) public.device_supervision_state(p_device) — état faisant autorité, pour
--    l'appareil appelant seulement (auth.uid()) :
--      {"state":"removed","reason":"parent_removed"|"erased"}
--          une fin est enregistrée pour (p_device, compte appelant) ;
--      {"state":"active"}
--          devices a la ligne p_device liée au compte appelant, non révoquée ;
--      {"state":"unknown"}
--          tout le reste : autre appareil, parent, appareil inconnu, compte
--          supprimé… L'appareil ne rend JAMAIS le statut sur « unknown ».
--    Ne dépend NI de la RLS NI des appartenances : une appartenance supprimée ou
--    une RLS durcie donne « active » (ligne présente) ou « unknown », jamais
--    « removed ». N'apprend rien sur un autre appareil (toujours « unknown »).
--    SECURITY DEFINER (lit app.device_endings) ; EXECUTE : authenticated seul.
-- =============================================================================
create or replace function public.device_supervision_state(p_device uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text;
begin
  if v_uid is null or p_device is null then
    return jsonb_build_object('state', 'unknown');
  end if;

  select e.reason into v_reason
    from app.device_endings e
   where e.device_id = p_device
     and e.auth_user_id = v_uid;
  if v_reason is not null then
    return jsonb_build_object('state', 'removed', 'reason', v_reason);
  end if;

  if exists (select 1 from public.devices d
              where d.id = p_device
                and d.auth_user_id = v_uid
                and d.revoked_at is null) then
    return jsonb_build_object('state', 'active');
  end if;

  return jsonb_build_object('state', 'unknown');
end;
$$;
revoke execute on function public.device_supervision_state(uuid) from public, anon, service_role;
grant  execute on function public.device_supervision_state(uuid) to authenticated;

comment on function public.device_supervision_state(uuid) is
  'LOT13d (revue S2) : état faisant autorité de l''appareil appelant : {"state":"removed","reason":"parent_removed"|"erased"}, {"state":"active"} ou {"state":"unknown"}. Seul « removed » autorise l''appareil à rendre le statut de propriétaire de l''appareil.';


-- =============================================================================
-- 4) RGPD — purge des comptes anonymes orphelins (0031 §9), avec 30 jours de
--    grâce après la fin d'un appareil (revue S2) : un téléphone éteint ou hors
--    réseau pendant le retrait doit encore pouvoir lire SA fin à sa reconnexion
--    (sinon : jeton refusé, « rien », statut de propriétaire gardé à jamais).
--    Les traces de plus de 30 jours sont effacées (minimisation), le compte
--    redevient alors purgeable. Corps identique à 0031 sinon.
-- =============================================================================
create or replace function app.purge_orphan_device_users(p_min_age interval default interval '7 days')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  delete from app.device_endings e
   where e.ended_at < now() - interval '30 days';

  delete from auth.users u
   where u.is_anonymous
     and u.created_at < now() - coalesce(p_min_age, interval '7 days')
     and not exists (select 1 from public.memberships m where m.user_id = u.id)
     and not exists (select 1 from public.children c where c.user_id = u.id)
     and not exists (select 1 from public.devices d
                     where d.auth_user_id = u.id and d.revoked_at is null)
     and not exists (select 1 from app.device_endings e
                     where e.auth_user_id = u.id
                       and e.ended_at >= now() - interval '30 days');
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function app.purge_orphan_device_users(interval) from public, anon, authenticated;
