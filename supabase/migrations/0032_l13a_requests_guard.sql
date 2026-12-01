-- =============================================================================
-- LOT 13a — K16 : une demande EN ATTENTE ne peut plus être réécrite par l'appareil.
--
-- PROBLÈME : la policy requests_update_child (0008) laisse le compte enfant
-- modifier une demande tant que le résultat reste « pending »/« cancelled » sans
-- décideur. L'appareil pouvait donc changer kind / payload d'une demande en
-- attente : une demande « +15 min » devenait une « validation » ou visait une
-- autre application entre l'affichage et le clic du parent. Il pouvait aussi
-- rouvrir une demande annulée, ou « annuler » une demande déjà tranchée en
-- effaçant decided_by.
--
-- CORRECTIF (additif, sur le modèle de app.commands_guard_child_update, 0008/0031) :
-- trigger BEFORE UPDATE. Pour le compte ENFANT, le CONTENU de la demande est
-- immuable (kind, payload, child_id, family_id, device_id, created_by,
-- child_note, decided_by, decided_at, parent_note, created_at, id : toutes les
-- colonnes sauf status) et la seule transition permise est
-- pending → cancelled (ou pending → pending sans aucun autre changement : renvoi
-- identique d'une demande par l'appareil, upsert PostgREST).
--
-- Non concernés :
--   * le PARENT de la famille (app.is_parent_of) : il décide, sans restriction ;
--   * les tâches serveur SANS JWT (auth.uid() NULL) : rétention (0021/0031),
--     purge des comptes anonymes (0031), suppression d'un compte depuis le
--     tableau de bord. Aujourd'hui aucune ne fait d'UPDATE direct sur requests :
--     seules les actions ON DELETE SET NULL (device_id, created_by, decided_by)
--     en produisent ;
--   * ces actions ON DELETE SET NULL elles-mêmes, même sous un JWT (ex. effacement
--     RGPD d'une famille, 0022, où les appartenances peuvent déjà être parties
--     pendant la cascade) : colonne non NULL → NULL, AUCUNE autre colonne
--     modifiée, et la ligne référencée n'existe PLUS (même principe que 0031 §11-12 :
--     un appareil ne peut pas « désattribuer » une demande).
--
-- SECURITY DEFINER + search_path figé ; EXECUTE révoqué à public/anon.
-- Idempotente : create or replace + drop trigger if exists.
-- =============================================================================

create or replace function app.requests_guard_child_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Actions référentielles ON DELETE SET NULL : seules device_id / created_by /
  -- decided_by passent à NULL, et seulement si la ligne référencée n'existe plus.
  if (to_jsonb(new) - 'device_id' - 'created_by' - 'decided_by')
       = (to_jsonb(old) - 'device_id' - 'created_by' - 'decided_by')
     and (new.device_id is distinct from old.device_id
          or new.created_by is distinct from old.created_by
          or new.decided_by is distinct from old.decided_by)
     and (new.device_id is not distinct from old.device_id
          or (new.device_id is null
              and not exists (select 1 from public.devices d where d.id = old.device_id)))
     and (new.created_by is not distinct from old.created_by
          or (new.created_by is null
              and not exists (select 1 from auth.users u where u.id = old.created_by)))
     and (new.decided_by is not distinct from old.decided_by
          or (new.decided_by is null
              and not exists (select 1 from auth.users u where u.id = old.decided_by)))
  then
    return new;
  end if;

  -- Si l'acteur est un PARENT de la famille, aucune restriction (il décide).
  if app.is_parent_of(new.family_id) then
    return new;
  end if;

  -- Aucun JWT : tâche serveur (rétention, RGPD, pg_cron, tableau de bord).
  if (select auth.uid()) is null then
    return new;
  end if;

  -- Sinon (compte enfant) : contenu immuable, seule l'annulation d'une demande
  -- encore en attente est permise.
  if (to_jsonb(new) - 'status') is distinct from (to_jsonb(old) - 'status') then
    raise exception 'demande : seule l''annulation est permise au compte enfant (contenu non modifiable)';
  end if;
  if old.status <> 'pending' then
    raise exception 'demande : déjà tranchée ou annulée (%), plus modifiable par le compte enfant', old.status;
  end if;
  if new.status not in ('pending', 'cancelled') then
    raise exception 'demande : statut % interdit au compte enfant', new.status;
  end if;

  return new;
end;
$$;
revoke execute on function app.requests_guard_child_update() from public, anon;

drop trigger if exists trg_requests_guard_child_update on public.requests;
create trigger trg_requests_guard_child_update
  before update on public.requests
  for each row execute function app.requests_guard_child_update();
