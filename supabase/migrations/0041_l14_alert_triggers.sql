-- =============================================================================
-- LOT 14 — Prévenir le parent (2/5) : création des alertes par DÉCLENCHEURS sur
-- les événements existants, dédoublonnage, limitation de fréquence, lu / non lu.
--
-- Chaque déclencheur :
--   * est SECURITY DEFINER, search_path = '' ;
--   * n'échoue JAMAIS vers l'appelant : toute erreur est interceptée et consignée
--     dans app.alert_errors (un SOS doit s'enregistrer même si l'alerte casse) ;
--   * passe par app.alert_raise(), point unique de dédoublonnage et de limitation.
--
-- Fenêtres (heure SERVEUR, jamais l'heure déclarée par l'appareil) :
--   zone            : même zone + même sens, 5 min (rebonds GPS)
--   batterie faible : même appareil, 60 min
--   protection      : même appareil + mêmes protections, 6 h
--   bien-être       : même enfant + même catégorie, 30 min
--   nouvelle appli  : même appareil, 10 min (les noms sont regroupés)
--   SOS, demande    : jamais dédoublonnés
-- Limitation : au-delà de 30 alertes du même type pour un enfant en 10 min, plus
-- aucune alerte de ce type n'est créée (l'événement d'origine reste en base) ;
-- au-delà de 5 en 10 min, l'alerte est créée SANS notification. Le SOS et sa fin
-- sont TOUJOURS créés et la notification d'un SOS n'est JAMAIS abandonnée : au plus
-- DIFFÉRÉE d'environ une minute après une rafale (voir alert_raise et
-- sos_release_deferred). Un événement remonté en retard est notifié comme les
-- autres : son « retard » ne se juge que sur l'heure du téléphone, qu'un enfant
-- pourrait reculer pour étouffer une alerte (revue du LOT 14) ; la limitation de
-- rafale évite le flot après une longue coupure.
--
-- ADDITIF, IDEMPOTENT. Dépend de 0040.
-- =============================================================================

-- --- Consignation d'une erreur de déclencheur (jamais de donnée personnelle) ---
create or replace function app.alert_log_error(p_source text, p_sqlstate text, p_message text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into app.alert_errors (source, sqlstate, message)
  values (left(p_source, 80), p_sqlstate, left(p_message, 500));
exception when others then
  null;   -- dernier filet : ne jamais propager
end;
$$;
revoke execute on function app.alert_log_error(text, text, text) from public, anon, authenticated;

-- --- Fusion du détail lors d'une répétition : les tableaux sont concaténés
--     (sans doublon, 10 éléments au plus), les autres clés sont remplacées. -----
create or replace function app.alert_merge_detail(p_old jsonb, p_new jsonb)
returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  r jsonb := coalesce(p_old, '{}'::jsonb);
  k text;
  v jsonb;
begin
  for k, v in select * from jsonb_each(coalesce(p_new, '{}'::jsonb)) loop
    if jsonb_typeof(v) = 'array' and jsonb_typeof(r -> k) = 'array' then
      r := jsonb_set(r, array[k], (
        select coalesce(jsonb_agg(x.e order by x.o), '[]'::jsonb)
        from (
          select e, min(o) as o
          from jsonb_array_elements((r -> k) || v) with ordinality as t(e, o)
          group by e order by min(o) limit 10
        ) x));
    else
      r := jsonb_set(r, array[k], v);
    end if;
  end loop;
  return r;
end;
$$;
revoke execute on function app.alert_merge_detail(jsonb, jsonb) from public, anon, authenticated;

-- =============================================================================
-- app.alert_fanout — inscrit dans la file une notification par abonnement de
-- chaque ADULTE de la famille (owner / parent / guardian, jamais un compte
-- d'appareil), selon ses préférences. Le message poussé est volontairement
-- pauvre : type, prénom de l'enfant, identifiants. Ni position, ni détail, ni
-- catégorie de bien-être (il s'affiche sur un écran verrouillé).
-- =============================================================================
create or replace function app.alert_fanout(p_alert uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  a        public.parent_alerts%rowtype;
  cfg      app.push_config%rowtype;
  v_name   text;
  v_payload jsonb;
  v_push   integer := 0;
  v_mail   integer := 0;
  v_mail_wanted integer := 0;
  v_sos    boolean;
begin
  select * into a from public.parent_alerts where id = p_alert;
  if not found then return 0; end if;
  select * into cfg from app.push_config where id;
  select c.display_name into v_name from public.children c where c.id = a.child_id;
  -- SOS et fin de SOS : priorité maximale, jamais coupés par une préférence.
  v_sos := a.type in ('sos', 'sos_ended');

  v_payload := jsonb_build_object(
    'v', 1, 'kind', 'alert', 'type', a.type, 'severity', a.severity,
    'alert_id', a.id, 'family_id', a.family_id, 'child_id', a.child_id,
    'child_name', v_name, 'ts', floor(extract(epoch from a.created_at))::bigint);
  -- Épisode SOS : la notification « SOS terminé » REMPLACE celle du SOS (même
  -- étiquette dans le service worker, même Topic chez le service de push).
  if v_sos and a.source_table = 'sos_events' and a.source_id is not null then
    v_payload := v_payload || jsonb_build_object('episode', a.source_id);
  end if;

  insert into app.push_outbox (kind, channel, alert_id, user_id, subscription_id, payload,
                               urgency, ttl_seconds, max_attempts, expires_at)
  select 'alert', 'push', a.id, s.user_id, s.id, v_payload,
         case when v_sos then 'high' else 'normal' end,
         case when v_sos then 3600 else 14400 end,
         case when v_sos then 12 else 5 end,
         now() + case when v_sos then interval '2 hours' else interval '12 hours' end
  from public.memberships m
  join auth.users u on u.id = m.user_id and u.is_anonymous is not true
  join app.push_subscriptions s on s.user_id = m.user_id and s.disabled_at is null
  left join public.alert_preferences p on p.user_id = m.user_id and p.alert_type = a.type
  where m.family_id = a.family_id
    and m.role in ('owner', 'parent', 'guardian')
    and (v_sos or coalesce(p.push_enabled, true));
  get diagnostics v_push = row_count;

  -- E-mail : SOS seulement (pas sa fin), et seulement si un fournisseur est
  -- configuré côté serveur (app.push_config.email_enabled) ET si le parent l'a demandé.
  if a.type = 'sos' and coalesce(cfg.email_enabled, false) then
    select count(*) into v_mail_wanted
      from public.memberships m
      join auth.users u on u.id = m.user_id and u.is_anonymous is not true and u.email is not null
      join public.alert_preferences p on p.user_id = m.user_id and p.alert_type = 'sos' and p.email_enabled
     where m.family_id = a.family_id and m.role in ('owner', 'parent', 'guardian');
    insert into app.push_outbox (kind, channel, alert_id, user_id, payload,
                                 urgency, ttl_seconds, max_attempts, expires_at)
    select 'alert', 'email', a.id, m.user_id, v_payload || jsonb_build_object('to', u.email),
           'high', 3600, 8, now() + interval '2 hours'
    from public.memberships m
    join auth.users u on u.id = m.user_id and u.is_anonymous is not true and u.email is not null
    join public.alert_preferences p on p.user_id = m.user_id and p.alert_type = 'sos' and p.email_enabled
    where m.family_id = a.family_id
      and m.role in ('owner', 'parent', 'guardian')
      -- Au plus 3 e-mails en 10 min par parent pour des SOS ENCORE OUVERTS d'un même
      -- enfant (seuls comptent ceux qui partent ou sont partis). Un SOS clos par erreur
      -- ne retient pas l'e-mail d'un vrai SOS ; le débit des SOS notifiés est lui-même
      -- borné par alert_raise.
      and (select count(*) from app.push_outbox o2
             join public.parent_alerts a2 on a2.id = o2.alert_id and a2.source_table = 'sos_events'
             join public.sos_events s2 on s2.id = a2.source_id
            where o2.channel = 'email' and o2.user_id = m.user_id and a2.child_id = a.child_id
              and s2.status::text <> 'resolved'
              and o2.status in ('pending', 'sending', 'sent')
              and o2.created_at > now() - interval '10 minutes') < 3;
    get diagnostics v_mail = row_count;
  end if;

  -- push_targets : appareils (le canal e-mail n'est pas un appareil).
  update public.parent_alerts
     set push_targets = v_push,
         push_state = case when v_push + v_mail > 0 then 'pending' else 'skipped' end,
         push_skip_reason = case when v_push + v_mail > 0 then null
                                 when v_mail_wanted > 0 then 'throttled'   -- e-mail seul canal, plafonné
                                 else 'no_subscriber' end
   where id = a.id;

  -- Première tentative tout de suite (la requête pg_net part à la validation de
  -- la transaction). En cas d'échec, la tâche planifiée reprend (0042 / 0044).
  -- Une panne de l'envoi immédiat (pg_net) ne doit PAS annuler la file : les
  -- lignes restent en attente et la tâche planifiée les reprend.
  if v_push + v_mail > 0 then
    begin
      perform app.push_dispatch(a.id, null, 50);
    exception when others then
      perform app.alert_log_error('push_dispatch_immediate', sqlstate, sqlerrm);
    end;
  end if;
  return v_push + v_mail;
end;
$$;
revoke execute on function app.alert_fanout(uuid) from public, anon, authenticated;

-- =============================================================================
-- SOS : report de notification (jamais d'abandon).
-- =============================================================================
-- Une notification de SOS de cet enfant est-elle partie il y a moins d'une minute ?
create or replace function app.sos_recently_notified(p_family uuid, p_child uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.parent_alerts a
      join app.push_outbox o on o.alert_id = a.id
     where a.family_id = p_family and a.type = 'sos' and a.child_id is not distinct from p_child
       and a.created_at > now() - interval '2 hours'
       and o.created_at > now() - interval '1 minute');
$$;
revoke execute on function app.sos_recently_notified(uuid, uuid) from public, anon, authenticated;

-- Envoie les SOS différés dès que l'espacement d'une minute est respecté : pour
-- chaque enfant, le plus récent SOS différé ENCORE OUVERT part ; les autres SOS
-- différés de l'enfant (plus anciens et couverts par lui, ou clos) ne partent pas.
-- Appelée par push_tick (toutes les 15 s) et par sos_delivery_state (p_alert : le
-- seul enfant de cette alerte).
create or replace function app.sos_release_deferred(p_alert uuid default null)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r      record;
  v_pick uuid;
  n      integer := 0;
begin
  for r in
    select distinct a.family_id, a.child_id
      from public.parent_alerts a
     where a.type = 'sos' and a.push_state = 'none' and a.push_skip_reason = 'deferred'
       and (p_alert is null
            or (a.family_id, a.child_id) = (select x.family_id, x.child_id from public.parent_alerts x where x.id = p_alert))
     order by a.family_id, a.child_id
  loop
    -- Même verrou que alert_raise pour un SOS de cet enfant.
    perform pg_advisory_xact_lock(
      hashtextextended('cp.alert:' || r.family_id::text || ':sos:' || coalesce(r.child_id::text, ''), 0));
    continue when app.sos_recently_notified(r.family_id, r.child_id);

    v_pick := null;
    select a.id into v_pick
      from public.parent_alerts a
      join public.sos_events s on s.id = a.source_id
     where a.family_id = r.family_id and a.child_id is not distinct from r.child_id and a.type = 'sos'
       and a.source_table = 'sos_events'
       and a.push_state = 'none' and a.push_skip_reason = 'deferred'
       and s.status::text <> 'resolved'
     order by a.created_at desc, a.id desc
     limit 1;

    update public.parent_alerts
       set push_state = 'skipped', push_skip_reason = 'throttled'
     where family_id = r.family_id and child_id is not distinct from r.child_id and type = 'sos'
       and push_state = 'none' and push_skip_reason = 'deferred'
       and id is distinct from v_pick;

    if v_pick is not null then
      -- Raison effacée AVANT l'envoi : si l'envoi échoue, la reprise des alertes
      -- orphelines (push_tick) le retente.
      update public.parent_alerts set push_skip_reason = null where id = v_pick;
      begin
        perform app.alert_fanout(v_pick);
        n := n + 1;
      exception when others then
        perform app.alert_log_error('sos_release_deferred', sqlstate, sqlerrm);
      end;
    end if;
  end loop;
  return n;
end;
$$;
revoke execute on function app.sos_release_deferred(uuid) from public, anon, authenticated;

-- =============================================================================
-- app.alert_raise — point UNIQUE de création d'une alerte.
-- =============================================================================
create or replace function app.alert_raise(
  p_family uuid, p_child uuid, p_device uuid, p_type text, p_severity text,
  p_source_table text, p_source_id uuid, p_detail jsonb default '{}'::jsonb,
  p_dedup_key text default null, p_dedup_window interval default null,
  p_occurred_at timestamptz default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id      uuid;
  v_recent  integer;
  v_routed  integer;
  v_when    timestamptz := least(coalesce(p_occurred_at, now()), now());
  v_skip    text;
begin
  if p_family is null or p_type is null then return null; end if;

  -- Sérialise les créations concurrentes d'une même alerte (double insertion).
  perform pg_advisory_xact_lock(
    hashtextextended('cp.alert:' || p_family::text || ':' || coalesce(p_dedup_key, p_type || ':' || coalesce(p_child::text, '')), 0));

  if p_dedup_key is not null and p_dedup_window is not null then
    select a.id into v_id
      from public.parent_alerts a
     where a.family_id = p_family and a.dedup_key = p_dedup_key
       and a.last_occurred_at > now() - p_dedup_window
     order by a.last_occurred_at desc
     limit 1
     for update;
    if found then
      update public.parent_alerts
         set repeat_count = repeat_count + 1,
             last_occurred_at = now(),
             detail = app.alert_merge_detail(detail, p_detail)
       where id = v_id;
      return v_id;
    end if;
  end if;

  select count(*) into v_recent
    from public.parent_alerts a
   where a.family_id = p_family and a.type = p_type
     and a.child_id is not distinct from p_child
     and a.created_at > now() - interval '10 minutes';
  -- Rafale : l'événement d'origine reste en base. Le SOS n'est JAMAIS plafonné
  -- (un enfant paniqué qui appuie plusieurs fois doit toujours être entendu).
  if v_recent >= 30 and p_type not in ('sos', 'sos_ended') then
    return null;
  end if;

  insert into public.parent_alerts (family_id, child_id, device_id, type, severity,
                                    source_table, source_id, detail, dedup_key,
                                    occurred_at, last_occurred_at)
  values (p_family, p_child, p_device, p_type, p_severity,
          p_source_table, p_source_id, coalesce(p_detail, '{}'::jsonb), p_dedup_key,
          v_when, now())
  returning id into v_id;

  -- Au-delà, l'alerte EXISTE mais sans notification.
  if p_type = 'sos' then
    -- SOS : jamais d'alerte perdue, jamais de notification abandonnée. Après 10 SOS
    -- de l'enfant réellement notifiés en 10 min (envoi en cours ou fait ; un SOS
    -- jamais parti ne compte pas), la notification est DIFFÉRÉE tant qu'une
    -- notification de SOS de cet enfant est partie il y a moins d'une minute : au
    -- plus une par minute ensuite (une session d'appareil compromise ne fait pas
    -- sonner les parents en continu), et un vrai SOS part au plus ~1 min plus tard.
    select count(*) into v_routed
      from public.parent_alerts a
     where a.family_id = p_family and a.type = 'sos'
       and a.child_id is not distinct from p_child and a.id <> v_id
       and a.created_at > now() - interval '10 minutes'
       and a.push_state in ('pending', 'sent');
    if v_routed >= 10 and app.sos_recently_notified(p_family, p_child) then
      v_skip := 'deferred';
    end if;
  elsif p_type = 'sos_ended' then
    -- « SOS terminé » remplace la notification du SOS : rien à remplacer si le SOS
    -- n'a pas été notifié (différé, aucun abonné, échec). Au-delà de 10 fins en
    -- 10 min (session compromise qui ouvre puis ferme en masse), plus de notification.
    if exists (select 1 from public.parent_alerts a
                where a.source_table = 'sos_events' and a.source_id = p_source_id
                  and a.type = 'sos' and a.push_state not in ('pending', 'sent')) then
      v_skip := 'sos_not_notified';
    elsif v_recent >= 10 then
      v_skip := 'throttled';
    end if;
  elsif v_recent >= 5 then
    v_skip := 'throttled';
  end if;

  if v_skip = 'deferred' then
    -- push_state reste « none » : app.sos_release_deferred l'enverra.
    update public.parent_alerts set push_skip_reason = 'deferred' where id = v_id;
  elsif v_skip is not null then
    update public.parent_alerts set push_state = 'skipped', push_skip_reason = v_skip where id = v_id;
  else
    -- L'envoi ne doit pas empêcher l'alerte d'exister.
    begin
      perform app.alert_fanout(v_id);
    exception when others then
      perform app.alert_log_error('alert_fanout', sqlstate, sqlerrm);
    end;
  end if;
  return v_id;
end;
$$;
revoke execute on function app.alert_raise(uuid, uuid, uuid, text, text, text, uuid, jsonb, text, interval, timestamptz)
  from public, anon, authenticated;

-- =============================================================================
-- DÉCLENCHEURS
-- =============================================================================

-- --- SOS créé par l'enfant : priorité maximale, jamais dédoublonné ------------
create or replace function app.alert_on_sos()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  begin
    perform app.alert_raise(new.family_id, new.child_id, new.device_id, 'sos', 'critical',
                            'sos_events', new.id, '{}'::jsonb, null, null, now());
  exception when others then
    perform app.alert_log_error('alert_on_sos', sqlstate, sqlerrm);
  end;
  return null;
end;
$$;
revoke execute on function app.alert_on_sos() from public, anon, authenticated;
create or replace trigger trg_alert_on_sos
  after insert on public.sos_events
  for each row execute function app.alert_on_sos();

-- --- Fin d'un SOS (clos par l'enfant ou par un parent) --------------------------
-- Les parents savent que l'épisode est terminé ; la notification remplace celle
-- du SOS (même épisode). Rien n'est envoyé pour un SOS qui n'a pas eu d'alerte.
create or replace function app.alert_on_sos_ended()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  begin
    if not exists (select 1 from public.parent_alerts a
                    where a.source_table = 'sos_events' and a.source_id = new.id and a.type = 'sos') then
      return null;
    end if;
    perform app.alert_raise(new.family_id, new.child_id, new.device_id, 'sos_ended', 'info',
                            'sos_events', new.id,
                            jsonb_build_object('by', case when app.is_parent_of(new.family_id) then 'parent' else 'child' end),
                            'sos_ended:' || new.id::text, interval '365 days', now());
  exception when others then
    perform app.alert_log_error('alert_on_sos_ended', sqlstate, sqlerrm);
  end;
  return null;
end;
$$;
revoke execute on function app.alert_on_sos_ended() from public, anon, authenticated;
create or replace trigger trg_alert_on_sos_ended
  after update of status on public.sos_events
  for each row when (old.status is distinct from new.status and new.status::text = 'resolved')
  execute function app.alert_on_sos_ended();

-- --- Message de l'enfant à ses parents (jamais le texte) ------------------------
create or replace function app.alert_on_child_message()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  begin
    if new.sender::text <> 'child' then return null; end if;
    perform app.alert_raise(new.family_id, new.child_id, null, 'message', 'info',
                            'messages', new.id, '{}'::jsonb,
                            'msg:' || new.child_id::text, interval '5 minutes', new.created_at);
  exception when others then
    perform app.alert_log_error('alert_on_child_message', sqlstate, sqlerrm);
  end;
  return null;
end;
$$;
revoke execute on function app.alert_on_child_message() from public, anon, authenticated;
create or replace trigger trg_alert_on_child_message
  after insert on public.messages
  for each row execute function app.alert_on_child_message();

-- --- Entrée / sortie de zone (« bien arrivé ») ---------------------------------
-- Respecte location_settings.geofence_alerts_enabled (0030) et les réglages de la
-- zone (notify_enter / notify_exit). 'dwell' ne crée pas d'alerte.
create or replace function app.alert_on_geofence_event()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_enabled boolean;
  v_enter   boolean;
  v_exit    boolean;
begin
  begin
    if new.transition::text not in ('enter', 'exit') then return null; end if;
    select ls.geofence_alerts_enabled into v_enabled
      from public.location_settings ls where ls.child_id = new.child_id;
    if coalesce(v_enabled, true) is not true then return null; end if;
    if new.geofence_id is not null then
      select g.notify_enter, g.notify_exit into v_enter, v_exit
        from public.geofences g where g.id = new.geofence_id;
      if new.transition::text = 'enter' and coalesce(v_enter, true) is not true then return null; end if;
      if new.transition::text = 'exit'  and coalesce(v_exit, true)  is not true then return null; end if;
    end if;
    perform app.alert_raise(
      new.family_id, new.child_id, new.device_id,
      case when new.transition::text = 'enter' then 'zone_enter' else 'zone_exit' end, 'info',
      'geofence_events', new.id,
      jsonb_build_object('zone', left(coalesce(new.geofence_name, ''), 80)),
      'zone:' || new.child_id::text || ':' || coalesce(new.geofence_id::text, md5(coalesce(new.geofence_name, ''))) || ':' || new.transition::text,
      interval '5 minutes', new.occurred_at);
  exception when others then
    perform app.alert_log_error('alert_on_geofence_event', sqlstate, sqlerrm);
  end;
  return null;
end;
$$;
revoke execute on function app.alert_on_geofence_event() from public, anon, authenticated;
create or replace trigger trg_alert_on_geofence_event
  after insert on public.geofence_events
  for each row execute function app.alert_on_geofence_event();

-- --- Demande de l'enfant (temps en plus, déblocage, site…) ---------------------
-- Une demande saisie par un PARENT (récompense) ne prévient personne.
create or replace function app.alert_on_request()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  begin
    if new.status::text <> 'pending' then return null; end if;
    if app.is_parent_of(new.family_id) then return null; end if;
    perform app.alert_raise(new.family_id, new.child_id, new.device_id, 'request', 'info',
                            'requests', new.id, jsonb_build_object('kind', new.kind::text),
                            null, null, new.created_at);
  exception when others then
    perform app.alert_log_error('alert_on_request', sqlstate, sqlerrm);
  end;
  return null;
end;
$$;
revoke execute on function app.alert_on_request() from public, anon, authenticated;
create or replace trigger trg_alert_on_request
  after insert on public.requests
  for each row execute function app.alert_on_request();

-- --- Batterie faible -------------------------------------------------------------
create or replace function app.alert_on_safety_alert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  begin
    if new.kind::text <> 'low_battery' then return null; end if;
    perform app.alert_raise(new.family_id, new.child_id, new.device_id, 'low_battery', 'warning',
                            'safety_alerts', new.id,
                            jsonb_build_object('battery_level', new.battery_level),
                            'battery:' || new.device_id::text, interval '60 minutes', new.created_at);
  exception when others then
    perform app.alert_log_error('alert_on_safety_alert', sqlstate, sqlerrm);
  end;
  return null;
end;
$$;
revoke execute on function app.alert_on_safety_alert() from public, anon, authenticated;
create or replace trigger trg_alert_on_safety_alert
  after insert on public.safety_alerts
  for each row execute function app.alert_on_safety_alert();

-- --- Protection coupée : autorisation retirée sur l'appareil ---------------------
-- device_status.perm_* reflète l'état courant ; on alerte sur la TRANSITION
-- (le relevé précédent n'était pas déjà « refusée »), et seulement pour une
-- protection ATTENDUE — mêmes règles que la bannière de la console (LOT 8b) :
--   accès à l'usage, notifications : toujours attendues ;
--   position : seulement si le partage est activé ;
--   superposition : seulement en mode standard.
create or replace function app.alert_on_device_status()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  prev      public.device_status%rowtype;
  dev       public.devices%rowtype;
  v_loc     boolean;
  v_perms   text[] := '{}';
begin
  begin
    if new.perm_usage_access is not false and new.perm_overlay is not false
       and new.perm_notifications is not false and new.perm_location is not false then
      return null;
    end if;
    select * into dev from public.devices d where d.id = new.device_id;
    if not found or dev.revoked_at is not null then return null; end if;

    select * into prev from public.device_status s
     where s.device_id = new.device_id and s.id <> new.id and s.captured_at <= new.captured_at
     order by s.captured_at desc limit 1;
    -- Premiers relevés après l'appairage : les autorisations sont en cours d'octroi.
    if not found and dev.enrolled_at > now() - interval '30 minutes' then return null; end if;

    if new.perm_usage_access is false and prev.perm_usage_access is distinct from false then
      v_perms := array_append(v_perms, 'perm_usage_access');
    end if;
    if new.perm_notifications is false and prev.perm_notifications is distinct from false then
      v_perms := array_append(v_perms, 'perm_notifications');
    end if;
    if new.perm_location is false and prev.perm_location is distinct from false then
      select (ls.enabled and ls.mode::text <> 'off') into v_loc
        from public.location_settings ls where ls.child_id = new.child_id;
      if coalesce(v_loc, false) then v_perms := array_append(v_perms, 'perm_location'); end if;
    end if;
    if new.perm_overlay is false and prev.perm_overlay is distinct from false
       and dev.mode::text = 'standard' then
      v_perms := array_append(v_perms, 'perm_overlay');
    end if;
    if cardinality(v_perms) = 0 then return null; end if;

    perform app.alert_raise(new.family_id, new.child_id, new.device_id, 'protection_off', 'warning',
                            'device_status', new.id, jsonb_build_object('protections', to_jsonb(v_perms)),
                            'prot:' || new.device_id::text || ':' || array_to_string(v_perms, ','),
                            interval '6 hours', now());   -- un état reçu est un état ACTUEL
  exception when others then
    perform app.alert_log_error('alert_on_device_status', sqlstate, sqlerrm);
  end;
  return null;
end;
$$;
revoke execute on function app.alert_on_device_status() from public, anon, authenticated;
create or replace trigger trg_alert_on_device_status
  after insert on public.device_status
  for each row execute function app.alert_on_device_status();

-- --- Protection coupée : filtre Internet arrêté (ou contourné) -------------------
-- filter_status.vpn_active passe de vrai à faux alors que le filtrage est demandé.
create or replace function app.alert_on_filter_status()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  begin
    -- Une écriture d'un PARENT ne fabrique pas d'alerte (seul l'appareil fait foi).
    if app.is_parent_of(new.family_id) then return null; end if;
    if not (old.vpn_active is true and new.vpn_active is false) then return null; end if;
    if not exists (select 1 from public.filter_policy fp where fp.child_id = new.child_id and fp.enabled) then
      return null;
    end if;
    if exists (select 1 from public.devices d where d.id = new.device_id and d.revoked_at is not null) then
      return null;
    end if;
    perform app.alert_raise(new.family_id, new.child_id, new.device_id, 'protection_off', 'warning',
                            'filter_status', new.id, jsonb_build_object('protections', jsonb_build_array('filter_vpn')),
                            'prot:' || new.device_id::text || ':filter_vpn', interval '6 hours', now());
  exception when others then
    perform app.alert_log_error('alert_on_filter_status', sqlstate, sqlerrm);
  end;
  return null;
end;
$$;
revoke execute on function app.alert_on_filter_status() from public, anon, authenticated;
create or replace trigger trg_alert_on_filter_status
  after update of vpn_active on public.filter_status
  for each row execute function app.alert_on_filter_status();

-- --- Protection coupée : analyse de bien-être arrêtée ----------------------------
-- Seulement préado / ado, seulement si le parent l'a activée, et JAMAIS pendant
-- une pause de confidentialité ouverte par l'ado (K8 : la pause est légitime et
-- déjà visible du parent).
create or replace function app.alert_on_safety_status()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  begin
    if app.is_parent_of(new.family_id) then return null; end if;
    if not (old.analysis_active is true and new.analysis_active is false) then return null; end if;
    if not exists (select 1 from public.safety_settings ss where ss.child_id = new.child_id and ss.analysis_enabled) then
      return null;
    end if;
    if exists (select 1 from public.children c where c.id = new.child_id and c.age_profile::text = 'young_child') then
      return null;
    end if;
    if exists (select 1 from public.privacy_pauses pp
                where pp.child_id = new.child_id and pp.ended_at is null
                  and pp.started_at <= now()
                  and (pp.expires_at is null or pp.expires_at > now())) then
      return null;
    end if;
    if exists (select 1 from public.devices d where d.id = new.device_id and d.revoked_at is not null) then
      return null;
    end if;
    perform app.alert_raise(new.family_id, new.child_id, new.device_id, 'protection_off', 'warning',
                            'safety_status', new.id, jsonb_build_object('protections', jsonb_build_array('wellbeing_analysis')),
                            'prot:' || new.device_id::text || ':wellbeing_analysis', interval '6 hours', now());
  exception when others then
    perform app.alert_log_error('alert_on_safety_status', sqlstate, sqlerrm);
  end;
  return null;
end;
$$;
revoke execute on function app.alert_on_safety_status() from public, anon, authenticated;
create or replace trigger trg_alert_on_safety_status
  after update of analysis_active on public.safety_status
  for each row execute function app.alert_on_safety_status();

-- --- Alerte de bien-être : CATÉGORIE et GRAVITÉ seulement ------------------------
-- Invariant (d) : profils préado / ado uniquement (défense en profondeur ; la
-- collecte elle-même est déjà limitée côté appareil et console).
create or replace function app.alert_on_safety_signal()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  begin
    if exists (select 1 from public.children c where c.id = new.child_id and c.age_profile::text = 'young_child') then
      return null;
    end if;
    -- Mêmes gardes que l'analyse elle-même : activée par le parent, hors pause de
    -- confidentialité ouverte par l'ado (K8), appareil non retiré.
    if not exists (select 1 from public.safety_settings ss where ss.child_id = new.child_id and ss.analysis_enabled) then
      return null;
    end if;
    -- Pause jugée à l'heure SERVEUR (jamais l'heure du téléphone) et seulement si
    -- elle est ouverte : ni une horloge reculée ni une pause « close dans le futur »
    -- ne peuvent étouffer une alerte (même règle que alert_on_safety_status).
    if exists (select 1 from public.privacy_pauses pp
                where pp.child_id = new.child_id and pp.ended_at is null
                  and pp.started_at <= now()
                  and (pp.expires_at is null or pp.expires_at > now())) then
      return null;
    end if;
    if exists (select 1 from public.devices d where d.id = new.device_id and d.revoked_at is not null) then
      return null;
    end if;
    perform app.alert_raise(new.family_id, new.child_id, new.device_id, 'wellbeing',
                            case new.severity::text when 'high' then 'critical' when 'medium' then 'warning' else 'info' end,
                            'safety_signals', new.id,
                            jsonb_build_object('category', new.category::text, 'severity', new.severity::text),
                            'wb:' || new.child_id::text || ':' || new.category::text || ':' || new.severity::text,
                            interval '30 minutes', new.occurred_at);
  exception when others then
    perform app.alert_log_error('alert_on_safety_signal', sqlstate, sqlerrm);
  end;
  return null;
end;
$$;
revoke execute on function app.alert_on_safety_signal() from public, anon, authenticated;
create or replace trigger trg_alert_on_safety_signal
  after insert on public.safety_signals
  for each row execute function app.alert_on_safety_signal();

-- --- Nouvelle application installée (après la liste de départ) -------------------
-- La liste de départ = ce que l'appareil remonte dans les 30 min qui suivent
-- l'appairage, ou tant qu'il n'a aucune ligne d'inventaire de plus de 15 min
-- (inventaire activé plus tard, envoi par lots). Les applications système sont
-- ignorées. Plusieurs installations rapprochées sont regroupées.
create or replace function app.alert_on_app_inventory()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  dev public.devices%rowtype;
begin
  begin
    if new.is_system or new.removed_at is not null then return null; end if;
    select * into dev from public.devices d where d.id = new.device_id;
    if not found or dev.revoked_at is not null then return null; end if;
    if dev.enrolled_at is null or dev.enrolled_at > now() - interval '30 minutes' then return null; end if;
    if not exists (select 1 from public.app_inventory ai
                    where ai.device_id = new.device_id and ai.id <> new.id
                      and ai.first_seen_at < now() - interval '15 minutes') then
      return null;
    end if;
    perform app.alert_raise(new.family_id, new.child_id, new.device_id, 'new_app', 'info',
                            'app_inventory', new.id,
                            jsonb_build_object('apps', jsonb_build_array(left(coalesce(nullif(new.app_label, ''), new.package_name), 80))),
                            'app:' || new.device_id::text, interval '10 minutes', now());
  exception when others then
    perform app.alert_log_error('alert_on_app_inventory', sqlstate, sqlerrm);
  end;
  return null;
end;
$$;
revoke execute on function app.alert_on_app_inventory() from public, anon, authenticated;
create or replace trigger trg_alert_on_app_inventory
  after insert on public.app_inventory
  for each row execute function app.alert_on_app_inventory();

-- --- Appareil retiré SANS action d'un parent -------------------------------------
-- (compte de l'appareil supprimé, retrait côté serveur…). Un retrait fait par un
-- parent depuis la console ne déclenche rien.
create or replace function app.alert_on_device_revoked()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  begin
    if not (old.revoked_at is null and new.revoked_at is not null) then return null; end if;
    if app.is_parent_of(new.family_id) then return null; end if;
    perform app.alert_raise(new.family_id, new.child_id, new.id, 'device_removed', 'warning',
                            'devices', new.id, '{}'::jsonb,
                            'removed:' || new.id::text, interval '30 days', now());
  exception when others then
    perform app.alert_log_error('alert_on_device_revoked', sqlstate, sqlerrm);
  end;
  return null;
end;
$$;
revoke execute on function app.alert_on_device_revoked() from public, anon, authenticated;
-- Pas de « update OF revoked_at » : la révocation posée par un déclencheur BEFORE
-- (compte auth supprimé, 0031 §5a) ne figure pas dans la liste SET de la commande.
create or replace trigger trg_alert_on_device_revoked
  after update on public.devices
  for each row when (old.revoked_at is null and new.revoked_at is not null)
  execute function app.alert_on_device_revoked();

-- =============================================================================
-- RPC parent : lu / non lu.
-- =============================================================================
create or replace function public.alerts_mark_read(p_ids uuid[])
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  n     integer;
begin
  if v_uid is null or app.jwt_is_anonymous() or p_ids is null then return 0; end if;
  insert into public.parent_alert_reads (alert_id, user_id)
  select a.id, v_uid
    from public.parent_alerts a
   where a.id = any (p_ids[1:500]) and app.is_parent_of(a.family_id)
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.alerts_mark_read(uuid[]) from public, anon;
grant execute on function public.alerts_mark_read(uuid[]) to authenticated;

create or replace function public.alerts_mark_all_read(p_family uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  n     integer;
begin
  if v_uid is null or app.jwt_is_anonymous() or not app.is_parent_of(p_family) then return 0; end if;
  insert into public.parent_alert_reads (alert_id, user_id)
  select a.id, v_uid from public.parent_alerts a where a.family_id = p_family
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.alerts_mark_all_read(uuid) from public, anon;
grant execute on function public.alerts_mark_all_read(uuid) to authenticated;

-- Compteur de la cloche : alertes non lues par le parent courant.
create or replace function public.alerts_unread_count(p_family uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select case when app.is_parent_of(p_family) and not app.jwt_is_anonymous() then (
    select count(*)::integer
      from public.parent_alerts a
     where a.family_id = p_family
       and not exists (select 1 from public.parent_alert_reads r
                        where r.alert_id = a.id and r.user_id = (select auth.uid()))
  ) else 0 end;
$$;
revoke execute on function public.alerts_unread_count(uuid) from public, anon;
grant execute on function public.alerts_unread_count(uuid) to authenticated;
