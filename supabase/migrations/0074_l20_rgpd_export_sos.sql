-- =============================================================================
-- LOT 20 — SOS enrichi : EXPORT RGPD de l'enfant complété.
--
-- public.export_child_data est REDÉFINIE EN ENTIER : corps de 0051 (LOT 15)
-- repris à l'identique, plus les sections du LOT 20 :
--   sos_notes, sos_photos (métadonnées), child_phones, sos_relay.
-- Lot fusionné en dernier (ordre 16 → 20) : l'orchestrateur fournit, avant la
-- fusion, les clés ajoutées par les LOTS 17–19 à reprendre ici.
-- L'effacement RGPD est couvert par les cascades (0070–0073) ; les fichiers photo
-- sont retirés du stockage (0073 : déclencheur + console).
-- ADDITIF, IDEMPOTENT. Dépend de 0051 et de 0070–0073.
-- =============================================================================

-- Envois SMS / WhatsApp des SOS de l'enfant : table privée, lue par une fonction
-- qui vérifie l'autorité parentale.
create or replace function app.sos_relay_export_child(p_child uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'sos_id', o.sos_id, 'kind', o.kind, 'channel', o.channel, 'status', o.status,
           'created_at', o.created_at, 'sent_at', o.sent_at) order by o.created_at), '[]'::jsonb)
    from app.sos_relay_outbox o
    join public.sos_events s on s.id = o.sos_id
   where s.child_id = p_child and app.is_parent_of(s.family_id);
$$;
revoke execute on function app.sos_relay_export_child(uuid) from public, anon;
grant execute on function app.sos_relay_export_child(uuid) to authenticated;

-- Essais locaux antérieurs (enveloppe) : plus utilisés.
drop function if exists app.sos_extras_export_child(uuid);
drop function if exists public.export_child_data_core(uuid);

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
  ) || jsonb_build_object(
    -- LOT 20 — SOS enrichi : messages et photos (métadonnées ; fichiers effacés à
    -- 30 jours) de ses SOS, numéro de son téléphone, SMS / WhatsApp envoyés aux
    -- parents pour ses SOS (type, canal, état, dates — jamais un numéro de parent).
    'sos_notes',         (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.sos_notes t where t.child_id = p_child_id),
    'sos_photos',        (select coalesce(jsonb_agg(to_jsonb(t) - 'path'), '[]'::jsonb) from public.sos_photos t where t.child_id = p_child_id),
    'child_phones',      (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.child_phones t where t.child_id = p_child_id),
    'sos_relay',         app.sos_relay_export_child(p_child_id)
  );

  -- Journalise l'accès (transparence K3 — visible de l'enfant dans « mes données »).
  perform app.audit(v_family, 'rgpd.export', p_child_id, 'children', p_child_id,
                     jsonb_build_object('via', 'export_child_data'));

  return v_out;
end;
$$;

revoke execute on function public.export_child_data(uuid) from public, anon;
grant execute on function public.export_child_data(uuid) to authenticated;

-- --- Compatibilité LOT 15 : règles posées sur toutes les tables publiques ---------
do $$
begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
