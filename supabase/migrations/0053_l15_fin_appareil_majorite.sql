-- =============================================================================
-- LOT 15 (9/9) — Fin d'appareil « majorité » (revue d'orchestration, W12).
--
-- CONTEXTE : à 18 ans, app.end_supervision (0047) révoque les appareils. Le LOT 13d
-- trace chaque fin d'appareil dans app.device_endings (0036), que le téléphone lit
-- par public.device_supervision_state avant de rendre le statut de propriétaire
-- (mode Renforcé). Sa raison était « parent_removed » : le téléphone affichait
-- « retiré par ton parent… demande un nouveau code », faux puisque tout nouvel
-- appairage est refusé après 18 ans.
--
-- CE FICHIER : la raison « majority » est admise. app.end_supervision l'écrit
-- AVANT la révocation (0047) ; device_supervision_state la renvoie telle quelle
-- ({"state":"removed","reason":"majority"}). Côté Android, DeviceCheck.REMOVAL_REASONS
-- doit l'apprendre (lot Android) : d'ici là, une raison inconnue ne rend jamais le
-- statut de propriétaire (comportement sûr).
--
-- ADDITIF, IDEMPOTENT. Sans le LOT 13d (table absente) : rien n'est fait.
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

comment on function app.end_supervision(uuid, text) is
  'LOT15 : arrêt de la supervision (18 ans). Écrit la fin d''appareil « majority » (app.device_endings, LOT 13d) avant de révoquer les appareils.';
