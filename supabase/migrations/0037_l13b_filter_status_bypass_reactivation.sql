-- =============================================================================
-- LOT 13b — Filtre web fiable : état « contourné » et demande de réactivation.
--
-- filter_status (0015) ne savait dire que « actif » ou « coupé ». Deux manques :
--   1. le réglage Android « DNS privé » fait sortir les requêtes DNS du filtre
--      alors que le tunnel tourne : la console continuait d'afficher « actif » ;
--   2. après une coupure, le parent ne pouvait rien faire à distance.
--
-- Ajouts (ADDITIFS, ré-exécutables) :
--   * bypass_reason             : motif du contournement constaté par l'appareil
--                                 (aujourd'hui « private_dns »), NULL sinon ;
--   * reactivation_requested_at : le PARENT demande à l'enfant de réactiver le
--                                 filtrage (bouton de la console). Android exige
--                                 le geste de l'utilisateur pour un VPN : on ne
--                                 peut qu'afficher une notification « Réactiver » ;
--   * reactivation_notified_at  : l'APPAREIL accuse réception (notification affichée).
--
-- Garde (trigger) — chacun n'écrit que ce qui le concerne :
--   * le parent ne peut modifier QUE reactivation_requested_at (horodaté par le
--     serveur) ; son écriture ne rafraîchit pas updated_at, qui reste la date du
--     dernier signe de vie de l'APPAREIL (la console en déduit « silencieux ») ;
--   * l'appareil ne peut ni forger ni effacer la demande du parent.
-- Les policies RLS de 0015/0017 sont inchangées (lecture : parent + l'enfant
-- lui-même → transparence).
-- =============================================================================

alter table public.filter_status
  add column if not exists bypass_reason text
    check (bypass_reason is null or bypass_reason ~ '^[a-z][a-z0-9_]{0,39}$'),
  add column if not exists reactivation_requested_at timestamptz,
  add column if not exists reactivation_notified_at  timestamptz;

comment on column public.filter_status.bypass_reason is
  'Contournement constaté par l''appareil alors que le tunnel tourne (ex. private_dns). NULL = aucun.';
comment on column public.filter_status.reactivation_requested_at is
  'Dernière demande de réactivation envoyée par un parent (horloge du serveur).';
comment on column public.filter_status.reactivation_notified_at is
  'Date à laquelle l''appareil a affiché la notification « Réactiver » (horloge de l''appareil).';

create or replace function app.filter_status_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- Seul l'appareil insère sa ligne (RLS) : pas de demande de réactivation forgée.
    if not app.is_parent_of(new.family_id) then
      new.reactivation_requested_at := null;
    end if;
    return new;
  end if;

  if app.is_parent_of(old.family_id) then
    -- PARENT : uniquement la demande de réactivation.
    if new.family_id <> old.family_id
       or new.child_id <> old.child_id
       or new.device_id <> old.device_id
       or new.vpn_active <> old.vpn_active
       or new.bypass_reason is distinct from old.bypass_reason
       or new.last_active_at is distinct from old.last_active_at
       or new.last_revoked_at is distinct from old.last_revoked_at
       or new.reactivation_notified_at is distinct from old.reactivation_notified_at then
      raise exception 'filter_status : le parent ne peut que demander la réactivation'
        using errcode = '42501';
    end if;
    if new.reactivation_requested_at is distinct from old.reactivation_requested_at
       and new.reactivation_requested_at is not null then
      new.reactivation_requested_at := now();
    end if;
    -- updated_at reste la date du dernier signe de vie de l'APPAREIL.
    new.updated_at := old.updated_at;
  else
    -- APPAREIL (ou tâche interne) : la demande du parent n'est ni forgée ni effacée.
    new.reactivation_requested_at := old.reactivation_requested_at;
  end if;
  return new;
end;
$$;
revoke execute on function app.filter_status_guard() from public, anon;

-- Nom choisi pour passer APRÈS trg_filter_status_touch (ordre alphabétique des
-- triggers BEFORE) : la garde doit pouvoir rétablir updated_at.
create or replace trigger trg_filter_status_zz_guard
  before insert or update on public.filter_status
  for each row execute function app.filter_status_guard();
