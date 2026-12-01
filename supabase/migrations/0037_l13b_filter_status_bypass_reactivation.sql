-- =============================================================================
-- LOT 13b — Filtre web fiable : état « contourné », demande de réactivation.
--
-- filter_status (0015) ne savait dire que « actif » ou « coupé ». Deux manques :
--   1. le réglage Android « DNS privé » fait sortir les requêtes DNS du filtre
--      alors que le tunnel tourne : la console continuait d'afficher « actif » ;
--   2. après une coupure, le parent ne pouvait rien faire à distance.
--
-- Ajouts (ADDITIFS, ré-exécutables) — CONTRAT partagé avec l'app Android et la
-- console :
--   * bypass_reason             : écrit par l'appareil, NULL sinon. Codes :
--       'private_dns' + vpn_active = true  : filtre CONTOURNÉ (DNS privé) ;
--       'private_dns' + vpn_active = false : filtrage SUSPENDU par l'appareil
--                                            (DNS privé strict réglé) ;
--       'other_vpn'   + vpn_active = false : un autre VPN occupe la place ;
--   * reactivation_requested_at : le PARENT demande à l'enfant de réactiver le
--                                 filtrage (bouton de la console). Android exige
--                                 le geste de l'utilisateur pour un VPN : on ne
--                                 peut qu'afficher une notification « Réactiver » ;
--   * reactivation_notified_at  : l'APPAREIL accuse réception (notification affichée) ;
--   * notifications_blocked     : écrit par l'appareil ; true = l'appli ne peut pas
--                                 afficher ses alertes de filtrage (notifications
--                                 ou canal coupés par l'enfant).
--
-- Garde (trigger) — chacun n'écrit que ce qui le concerne, toutes les dates de la
-- demande et de l'accusé viennent de l'HORLOGE DU SERVEUR (la console compare
-- notified_at >= requested_at sans tolérance) :
--   * PARENT : ne peut modifier QUE reactivation_requested_at. Une NOUVELLE
--     demande (non nulle) est horodatée now() et remet reactivation_notified_at à
--     NULL (un ancien accusé n'est jamais attribué à la nouvelle demande) ; elle
--     est refusée (42501) pour un appareil RETIRÉ (devices.revoked_at). Son
--     écriture ne rafraîchit pas updated_at, qui reste la date du dernier signe de
--     vie de l'APPAREIL (la console en déduit « silencieux ») ;
--   * APPAREIL (ou tâche interne) :
--       - INSERT (y compris la 1re étape d'un upsert PostgREST) : ni demande ni
--         accusé forgés (NULL) ;
--       - la demande est CONSOMMÉE (→ NULL) par toute écriture où new.vpn_active
--         est vrai : pas seulement au passage false → true, aussi par un battement
--         « actif » d'une ligne déjà active (true → true) alors qu'une demande
--         traîne — ex. demande envoyée pendant un contournement par DNS privé. Tant
--         que new.vpn_active est faux, elle reste inchangée : l'appareil ne peut ni
--         la forger ni l'effacer ;
--       - accusé : toute nouvelle valeur non nulle est remplacée par now() ;
--         l'appareil ne peut pas l'effacer (seule une nouvelle demande le fait).
--         Un upsert ne peut donc pas accuser réception (sa valeur EXCLUDED a été
--         mise à NULL par l'étape INSERT) : l'accusé passe par un PATCH.
-- Les policies RLS de 0015/0017 sont inchangées (lecture : parent + l'enfant
-- lui-même → transparence).
-- =============================================================================

alter table public.filter_status
  add column if not exists bypass_reason text
    check (bypass_reason is null or bypass_reason ~ '^[a-z][a-z0-9_]{0,39}$'),
  add column if not exists reactivation_requested_at timestamptz,
  add column if not exists reactivation_notified_at  timestamptz,
  add column if not exists notifications_blocked     boolean;

comment on column public.filter_status.bypass_reason is
  'Écrit par l''appareil. private_dns : contourné (vpn_active = true) ou filtrage suspendu car DNS privé strict (vpn_active = false) ; other_vpn : un autre VPN occupe la place (vpn_active = false). NULL = aucun.';
comment on column public.filter_status.reactivation_requested_at is
  'Dernière demande de réactivation envoyée par un parent (horloge du serveur). Consommée (remise à NULL) par toute écriture de l''appareil où vpn_active est vrai, y compris un battement « actif » d''une ligne déjà active ; tant que vpn_active est faux, l''appareil ne peut ni la forger ni l''effacer.';
comment on column public.filter_status.reactivation_notified_at is
  'Date à laquelle l''appareil a affiché la notification « Réactiver » (horloge du serveur : la date envoyée par l''appareil est remplacée par now()). Remise à NULL par chaque nouvelle demande du parent.';
comment on column public.filter_status.notifications_blocked is
  'Écrit par l''appareil : true = l''appli ne peut pas afficher ses alertes de filtrage (notifications ou canal coupés par l''enfant) ; false = elle le peut ; NULL = inconnu. Non modifiable par le parent.';

create or replace function app.filter_status_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- Seul l'appareil insère sa ligne (RLS) : ni demande de réactivation ni accusé
    -- forgés. (Dans un upsert, EXCLUDED porte donc ces NULL.)
    if not app.is_parent_of(new.family_id) then
      new.reactivation_requested_at := null;
      new.reactivation_notified_at  := null;
    end if;
    return new;
  end if;

  if app.is_parent_of(old.family_id) then
    -- PARENT : uniquement la demande de réactivation. Toute autre colonne (état,
    -- accusé, notifications_blocked, identité de la ligne) appartient à l'appareil.
    if (to_jsonb(new) - 'reactivation_requested_at' - 'updated_at')
       is distinct from (to_jsonb(old) - 'reactivation_requested_at' - 'updated_at') then
      raise exception 'filter_status : le parent ne peut que demander la réactivation'
        using errcode = '42501';
    end if;
    if new.reactivation_requested_at is distinct from old.reactivation_requested_at
       and new.reactivation_requested_at is not null then
      if exists (select 1 from public.devices d
                  where d.id = old.device_id and d.revoked_at is not null) then
        raise exception 'filter_status : cet appareil a été retiré, il ne peut plus recevoir de demande de réactivation'
          using errcode = '42501';
      end if;
      new.reactivation_requested_at := now();
      -- Nouvelle demande : l'accusé précédent ne la concerne pas.
      new.reactivation_notified_at := null;
    end if;
    -- updated_at reste la date du dernier signe de vie de l'APPAREIL.
    new.updated_at := old.updated_at;
    return new;
  end if;

  -- APPAREIL (ou tâche interne).
  -- Demande : consommée dès que l'appareil se déclare actif (new.vpn_active vrai),
  -- même si la ligne l'était déjà (battement true → true alors qu'une demande
  -- traîne) ; sinon (vpn_active faux) ni forgée ni effacée.
  if new.vpn_active then
    new.reactivation_requested_at := null;
  else
    new.reactivation_requested_at := old.reactivation_requested_at;
  end if;
  -- Accusé : horloge du serveur ; jamais effacé par l'appareil.
  if new.reactivation_notified_at is distinct from old.reactivation_notified_at then
    if new.reactivation_notified_at is null then
      new.reactivation_notified_at := old.reactivation_notified_at;
    else
      new.reactivation_notified_at := now();
    end if;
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
