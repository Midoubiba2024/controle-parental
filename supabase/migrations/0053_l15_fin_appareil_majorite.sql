-- =============================================================================
-- LOT 15 (9/9) — Fin d'appareil « majorité » (revue d'orchestration, W12).
--
-- CONTEXTE : à 18 ans, app.end_supervision (0047) révoque les appareils. Le LOT 13d
-- trace chaque fin d'appareil dans app.device_endings (0036), que le téléphone lit
-- par public.device_supervision_state avant de rendre le statut de propriétaire
-- (mode Renforcé). Sans ce fichier, la trace dirait « parent_removed » : faux, la
-- supervision s'arrête d'elle-même à 18 ans.
--
-- CE FICHIER :
--   1. la raison « majority » est admise dans app.device_endings ; app.end_supervision
--      l'écrit AVANT la révocation (0047). La trace dit la vérité.
--   2. COMPATIBILITÉ avec l'application Android déjà installée (LOT 13d) : elle ne
--      connaît que « parent_removed » et « erased » (DeviceCheck.REMOVAL_REASONS).
--      Une raison inconnue la fait passer par le repli LOT 12 (« révoqué ») qui ne
--      rend PAS le statut de propriétaire : le téléphone d'un jeune majeur resterait
--      en mode Renforcé, impossible à désinstaller sans réinitialisation d'usine.
--      public.device_supervision_state répond donc, pour une fin « majority » :
--        {"state":"removed","reason":"parent_removed","cause":"majority"}
--      — « reason » : valeur du contrat 13d (retrait confirmé, statut rendu) ;
--      — « cause » : la vraie raison, pour le lot Android qui affichera un message
--        propre aux 18 ans (docs/18 §2.5). Les autres réponses sont INCHANGÉES.
--
-- ADDITIF, IDEMPOTENT. Dépend de 0036 (LOT 13d, en production) et de 0047.
-- =============================================================================
do $$
begin
  if to_regclass('app.device_endings') is null then
    raise notice '0053 : app.device_endings (LOT 13d) absente — rien à faire';
    return;
  end if;
  alter table app.device_endings drop constraint if exists device_endings_reason_check;
  alter table app.device_endings add constraint device_endings_reason_check
    check (reason in ('parent_removed', 'erased', 'majority'));
end $$;

-- Corps de 0036 §3, à une ligne près (fin « majority » : raison du contrat + cause).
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
  if v_reason = 'majority' then
    -- LOT 15 : raison connue de l'application installée (statut rendu) + vraie cause.
    return jsonb_build_object('state', 'removed', 'reason', 'parent_removed', 'cause', 'majority');
  elsif v_reason is not null then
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
  'LOT13d (revue S2) + LOT15 (W12) : état faisant autorité de l''appareil appelant : {"state":"removed","reason":"parent_removed"|"erased"} ({"state":"removed","reason":"parent_removed","cause":"majority"} pour une fin à 18 ans, compatible avec l''application installée), {"state":"active"} ou {"state":"unknown"}. Seul « removed » autorise l''appareil à rendre le statut de propriétaire de l''appareil.';

comment on function app.end_supervision(uuid, text) is
  'LOT15 : arrêt de la supervision (18 ans). Écrit la fin d''appareil « majority » (app.device_endings, LOT 13d) avant de révoquer les appareils ; le téléphone la lit comme un retrait confirmé (device_supervision_state, cause « majority »).';
