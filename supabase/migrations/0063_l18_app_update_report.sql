-- =============================================================================
-- LOT 18 (2/2) — Mises à jour automatiques de l'app enfant : COMPTE RENDU et ALERTE.
--
-- Voir docs/22-MISES-A-JOUR-AUTO.md. Dépend de 0062 (table app_update_status).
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
--       liste fermée) quand l'appareil est en retard depuis plus de 24 heures, ou
--       porte une version signée par une autre clé (version DEBUG) depuis plus
--       de 24 heures. UNE alerte par franchissement du seuil (début de retard
--       mémorisé dans alerted_since), et au plus une par 24 h et par appareil ;
--     * ne garde aucune date d'avant l'appairage (invariant c : installed_at
--       antérieure à devices.enrolled_at → inconnue) ;
--     * invariant (b) : aucune raison de report n'est gardée (tout « deferred… »
--       → null) ; le téléphone, lui, n'en envoie jamais.
--
--   Export RGPD : partie app.export_app_update_status inscrite au registre
--   app.rgpd_export_parts (LOT 17). Règles du LOT 15 (mfa_required, garde de
--   famille) posées sur la nouvelle table en fin de migration.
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
  v_alert_id   uuid;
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
  -- Invariant (b) : aucune raison de report (« deferred… ») n'est gardée — les appels
  -- ne sont pas supervisés, rien qui en dérive n'est enregistré.
  if p_detail like 'deferred%' then
    p_detail := null;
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
  -- Invariant (c) : rien d'avant l'appairage de CET appareil (date alors inconnue).
  if v_installed is not null and (v_dev.enrolled_at is null or v_installed < v_dev.enrolled_at) then
    v_installed := null;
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

  -- Alerte : en retard depuis plus de 24 HEURES (jamais pour un appareil « à jour ») —
  -- seuil qu'un appel ordinaire ne franchit pas (un appel par Internet de plus de 24 h
  -- le pourrait), et moins bruyant (nuit, Wi-Fi coupé…) ;
  -- une seule fois pour ce retard (alerted_since) et au plus une fois par 24 h.
  if v_behind and p_state <> 'up_to_date' and v_since <= now() - interval '24 hours'
     and (not v_found or v_prev.alerted_since is distinct from v_since)
     and (not v_found or v_prev.alerted_at is null or v_prev.alerted_at <= now() - interval '24 hours') then
    begin
      v_alert_id := app.alert_raise(v_dev.family_id, v_dev.child_id, p_device, 'protection_off', 'warning',
                              'app_update_status', p_device,
                              jsonb_build_object('protections', jsonb_build_array('app_update'),
                                                 'version_code', p_version_code,
                                                 'available_version_code', v_avail,
                                                 'state', p_state, 'reason', p_detail),
                              'prot:' || p_device::text || ':app_update', interval '6 hours', now());
      -- Mémorisé SEULEMENT si l'alerte a vraiment été créée (alert_raise rend null en cas
      -- de rafale, ou échoue) : sinon elle sera relancée au compte rendu suivant.
      if v_alert_id is not null then
        update public.app_update_status s set alerted_since = v_since, alerted_at = now() where s.device_id = p_device;
        v_alert := true;
      end if;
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
  'LOT18 : compte rendu de mise à jour automatique par l''appareil enfant (version installée, version disponible, état) ; lève l''alerte protection_off / app_update après 24 h de retard (une fois par retard, au plus une par 24 h).';

-- =============================================================================
-- Export RGPD : PAS de redéfinition de public.export_child_data (plusieurs lots la
-- redéfiniraient ; la dernière appliquée effacerait les clés des autres). Ce lot
-- fournit sa partie et l'inscrit au REGISTRE app.rgpd_export_parts (posé par le
-- LOT 17, 0061, appliquée AVANT celle-ci) : export_child_data ajoute une clé par
-- ligne du registre. Inscription INCONDITIONNELLE : sans registre, la migration
-- échoue franchement (jamais un export incomplet en silence).
-- =============================================================================
create or replace function app.export_app_update_status(p_child uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.device_id), '[]'::jsonb)
    from public.app_update_status t
   where t.child_id = p_child;
$$;
revoke execute on function app.export_app_update_status(uuid) from public, anon;
grant  execute on function app.export_app_update_status(uuid) to authenticated;
comment on function app.export_app_update_status(uuid) is
  'LOT18 : partie « app_update_status » de l''export RGPD de l''enfant (SECURITY INVOKER : sous la RLS de l''appelant).';

insert into app.rgpd_export_parts (key, fn, note)
values ('app_update_status', 'app.export_app_update_status', 'LOT 18 : état de mise à jour de l''appli enfant')
on conflict (key) do update set fn = excluded.fn, note = excluded.note;

-- LOT 15 (compte parent et conformité) présent : ses règles (double authentification,
-- garde de famille) s'appliquent aussi à la table ajoutée par ce lot. Sans lui : rien.
do $$ begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
