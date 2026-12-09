-- =============================================================================
-- LOT 18 (2/2) — Mises à jour automatiques de l'app enfant : COMPTE RENDU et ALERTE.
--
-- Voir docs/18-MISES-A-JOUR-AUTO.md. Dépend de 0062 (table app_update_status).
--
--   public.app_update_report(...) : appelée par l'APPAREIL de l'enfant (session
--   anonyme appairée) à chaque changement d'état de sa mise à jour, et au moins
--   toutes les 15 minutes tant qu'elle n'est pas « à jour ». Elle :
--     * vérifie que l'appareil appartient à l'enfant connecté et n'est pas retiré ;
--     * enregistre la version installée, la version disponible lue par le
--       téléphone, l'état et sa raison (codes courts, jamais de texte libre) ;
--     * date elle-même (heure SERVEUR) le début du retard et la dernière
--       installation observée — le téléphone ne fournit aucune date qui compte ;
--     * lève l'alerte « protection désactivée : mises à jour automatiques »
--       (centre d'alertes du LOT 14, type protection_off, sans nouvelle valeur de
--       liste fermée) quand l'appareil est en retard depuis plus d'une heure, ou
--       porte une version signée par une autre clé (version DEBUG) depuis plus
--       d'une heure. Dédoublonnage : une alerte par appareil et par fenêtre de 6 h
--       (comme les autres protections).
--
--   Export RGPD : public.export_child_data redéfinie EN ENTIER (corps de 0051) avec
--   la clé « app_update_status ». Règles du LOT 15 (mfa_required, garde de famille)
--   posées sur la nouvelle table en fin de migration.
--
-- ADDITIF et IDEMPOTENT. Aucune Edge Function, aucune clé service_role.
-- =============================================================================

create or replace function public.app_update_report(
  p_device                  uuid,
  p_version_code            integer,
  p_version_name            text,
  p_state                   text,
  p_detail                  text default null,
  p_available_version_code  integer default null,
  p_available_version_name  text default null,
  p_installed_at            timestamptz default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_dev        public.devices%rowtype;
  v_prev       public.app_update_status%rowtype;
  v_found      boolean;
  v_behind     boolean;
  v_since      timestamptz;
  v_installed  timestamptz;
  v_prev_code  integer;
  v_alert      boolean := false;
  v_avail      integer;
begin
  if p_device is null or not app.device_belongs_to_current_child(p_device) then
    raise exception 'mise à jour : appareil inconnu' using errcode = '42501';
  end if;
  select * into v_dev from public.devices d where d.id = p_device;
  if v_dev.revoked_at is not null then
    raise exception 'mise à jour : appareil retiré' using errcode = '42501';
  end if;

  if p_version_code is null or p_version_code not between 1 and 2100000000
     or (p_available_version_code is not null and p_available_version_code not between 1 and 2100000000) then
    raise exception 'mise à jour : numéro de version invalide' using errcode = '22023';
  end if;
  if p_state is null or p_state not in ('unknown', 'up_to_date', 'update_available', 'downloading', 'installing',
                                         'needs_permission', 'pending_user_action', 'failed', 'incompatible', 'check_failed') then
    raise exception 'mise à jour : état inconnu' using errcode = '22023';
  end if;
  if p_detail is not null and p_detail !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'mise à jour : raison invalide (code court attendu)' using errcode = '22023';
  end if;

  -- Un appareil à la fois (rapports concurrents d'un même téléphone).
  select * into v_prev from public.app_update_status s where s.device_id = p_device for update;
  v_found := found;

  -- En retard : une version plus récente est publiée, ou l'app installée ne peut pas
  -- recevoir les mises à jour (signée par une autre clé). Début du retard daté par le
  -- serveur, conservé tant que la version installée ne change pas.
  -- Sans manifeste lu (téléphone hors ligne), la dernière version connue compte.
  v_avail := coalesce(p_available_version_code, case when v_found then v_prev.available_version_code end);
  v_behind := (v_avail is not null and v_avail > p_version_code) or p_state = 'incompatible';
  v_since := case
    when not v_behind then null
    when v_found and v_prev.available_since is not null and v_prev.version_code = p_version_code then v_prev.available_since
    else now()
  end;

  -- Installation observée : la version installée a changé depuis le compte rendu
  -- précédent (heure serveur). Premier compte rendu : date d'installation donnée
  -- par Android, jamais dans le futur.
  if v_found and v_prev.version_code <> p_version_code then
    v_installed := now();
    v_prev_code := v_prev.version_code;
  elsif v_found then
    v_installed := v_prev.installed_at;
    v_prev_code := v_prev.previous_version_code;
  else
    v_installed := least(p_installed_at, now());
    v_prev_code := null;
  end if;

  insert into public.app_update_status as s (
    device_id, family_id, child_id, version_code, version_name, available_version_code, available_version_name,
    available_since, state, detail, installed_at, previous_version_code, reported_at)
  values (
    p_device, v_dev.family_id, v_dev.child_id, p_version_code, left(p_version_name, 64), p_available_version_code,
    left(p_available_version_name, 64), v_since, p_state, p_detail, v_installed, v_prev_code, now())
  on conflict (device_id) do update set
    family_id = excluded.family_id,
    child_id = excluded.child_id,
    version_code = excluded.version_code,
    version_name = excluded.version_name,
    -- Un compte rendu sans manifeste lu (téléphone hors ligne) garde la dernière version connue.
    available_version_code = coalesce(excluded.available_version_code, s.available_version_code),
    available_version_name = case when excluded.available_version_code is null
                                  then s.available_version_name else excluded.available_version_name end,
    available_since = excluded.available_since,
    state = excluded.state,
    detail = excluded.detail,
    installed_at = excluded.installed_at,
    previous_version_code = excluded.previous_version_code,
    reported_at = excluded.reported_at;

  -- Alerte : en retard depuis plus d'une heure (jamais pour un appareil « à jour »).
  if v_behind and p_state <> 'up_to_date' and v_since <= now() - interval '1 hour' then
    begin
      perform app.alert_raise(v_dev.family_id, v_dev.child_id, p_device, 'protection_off', 'warning',
                              'app_update_status', p_device,
                              jsonb_build_object('protections', jsonb_build_array('app_update'),
                                                 'version_code', p_version_code,
                                                 'available_version_code', v_avail,
                                                 'state', p_state, 'reason', p_detail),
                              'prot:' || p_device::text || ':app_update', interval '6 hours', now());
      v_alert := true;
    exception when others then
      perform app.alert_log_error('app_update_report', sqlstate, sqlerrm);
    end;
  end if;

  return jsonb_build_object('ok', true, 'behind_since', v_since, 'alert', v_alert);
end;
$$;
revoke execute on function public.app_update_report(uuid, integer, text, text, text, integer, text, timestamptz) from public, anon;
grant  execute on function public.app_update_report(uuid, integer, text, text, text, integer, text, timestamptz) to authenticated;

comment on function public.app_update_report(uuid, integer, text, text, text, integer, text, timestamptz) is
  'LOT18 : compte rendu de mise à jour automatique par l''appareil enfant (version installée, version disponible, état) ; lève l''alerte protection_off / app_update après 1 h de retard.';

-- =============================================================================
-- Export RGPD : public.export_child_data REDÉFINIE EN ENTIER (corps de 0051, LOT 15,
-- tel qu'en production) + la clé « app_update_status » (état des mises à jour des
-- appareils de l'enfant). Un lot suivant qui redéfinit cette fonction reprend
-- toutes les clés (coordination de l'orchestrateur).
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
    -- LOT 18 : état des mises à jour automatiques des appareils de l'enfant.
    'app_update_status', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.app_update_status t where t.child_id = p_child_id),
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

-- LOT 15 (compte parent et conformité) présent : ses règles (double authentification,
-- garde de famille) s'appliquent aussi à la table ajoutée par ce lot. Sans lui : rien.
do $$ begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
