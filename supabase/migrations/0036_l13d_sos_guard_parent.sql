-- =============================================================================
-- LOT 13d (3/3) — SOS : un épisode clos ne se rouvre pas, son début ne se
-- modifie pas — pour PERSONNE côté client (suivi de la PR #27).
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
-- ligne, seul un trigger peut comparer avant / après. IDEMPOTENT.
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
