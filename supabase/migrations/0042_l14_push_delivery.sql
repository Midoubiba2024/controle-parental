-- =============================================================================
-- LOT 14 — Prévenir le parent (3/5) : ENVOI des notifications, sans service_role.
--
-- ARCHITECTURE
--   base ──(pg_net, requête signée HMAC)──▶ Edge Function `push-send`
--        ◀──(réponse lue dans net._http_response)──
--   * La requête contient TOUT ce qu'il faut : l'abonnement destinataire et le
--     message. La fonction n'a AUCUN accès à la base et n'utilise aucune clé
--     Supabase : elle vérifie la signature, signe en VAPID, chiffre et pousse.
--   * Signature : HMAC-SHA256, secret partagé connu de la base
--     (app.push_config.hmac_secret) et de la fonction (PUSH_HMAC_SECRET).
--     Chaîne signée, champs séparés par un saut de ligne (indépendante de la
--     sérialisation JSON) :
--       v1 \n ts \n id \n channel \n endpoint \n p256dh \n auth \n ttl \n urgency \n topic \n payload
--     `ts` (secondes) borne le rejeu côté fonction (± 5 min).
--   * pg_net est ASYNCHRONE et ne garantit rien : la file app.push_outbox garde
--     chaque envoi jusqu'à confirmation. app.push_collect() lit les réponses ;
--     sans réponse, sur erreur ou sur refus temporaire, l'envoi est repris avec
--     un délai croissant par app.push_tick() (tâche planifiée, 0044).
--   * La fonction répond 200 + {"outcome": …} quand elle a traité la demande :
--       sent     → accepté par le service de push
--       gone     → abonnement expiré (404 / 410) : il est désactivé
--       retry    → refus temporaire (429, 5xx, réseau)
--       rejected → refus définitif (400, 401, 403, 413 : clés VAPID, message)
--     Tout autre statut HTTP (signature refusée, fonction absente…) = reprise.
--
-- ADDITIF, IDEMPOTENT. Dépend de 0040 et 0041.
-- =============================================================================

-- pg_net : extension Supabase (schéma `net`). Activée ici si le rôle le permet ;
-- sinon : Dashboard → Database → Extensions → pg_net (voir docs/17, mise en service).
do $$
begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net non activée par la migration (%). À activer depuis le tableau de bord.', sqlerrm;
end $$;

-- --- Services de push acceptés (liste fermée : pas d'appel vers une adresse
--     arbitraire fournie par un client) ------------------------------------------
create or replace function app.push_endpoint_allowed(p_endpoint text)
returns boolean
language sql immutable set search_path = ''
as $$
  select p_endpoint is not null
     and char_length(p_endpoint) between 20 and 2048
     and p_endpoint !~ '[\s@\\]'
     and (
          p_endpoint ~ '^https://fcm\.googleapis\.com/'
       -- Chromium hors canal stable (distributions Linux, Beta, Dev, Canary).
       or p_endpoint ~ '^https://jmt17\.google\.com/'
       or p_endpoint ~ '^https://([a-z0-9-]+\.)+push\.services\.mozilla\.com/'
       or p_endpoint ~ '^https://([a-z0-9-]+\.)+notify\.windows\.com/'
       or p_endpoint ~ '^https://([a-z0-9-]+\.)+push\.apple\.com/'
     );
$$;
revoke execute on function app.push_endpoint_allowed(text) from public, anon, authenticated;

-- --- Le serveur est-il prêt à envoyer ? ------------------------------------------
create or replace function app.push_ready()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select c.push_enabled and c.function_url is not null and c.vapid_public_key is not null
                     from app.push_config c where c.id), false)
     and to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null;
$$;
revoke execute on function app.push_ready() from public, anon, authenticated;

-- --- Agrégat de livraison d'une alerte (affiché dans la console) + SOS ----------
create or replace function app.alert_refresh_push_state(p_alert uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_sent    integer;          -- notifications PUSH acceptées
  v_any     integer;          -- envois acceptés, tous canaux (e-mail compris)
  v_open    integer;
  v_total   integer;
  v_first   timestamptz;
  v_round   integer;
begin
  if p_alert is null then return; end if;
  -- Une alerte répétée peut être notifiée plusieurs fois (0041) : l'état affiché
  -- (envoyée, en cours, échec ; « n appareils sur m ») est celui de la DERNIÈRE
  -- notification. Une réponse tardive d'une notification précédente ne le change pas.
  select a.push_round into v_round from public.parent_alerts a where a.id = p_alert;
  if not found then return; end if;
  -- « Notifié » = au moins une notification PUSH acceptée par un service de push
  -- (un e-mail accepté par le fournisseur ne fait pas sonner un téléphone).
  select count(*) filter (where o.status = 'sent' and o.channel = 'push'),
         count(*) filter (where o.status = 'sent'),
         count(*) filter (where o.status in ('pending', 'sending')),
         count(*)
    into v_sent, v_any, v_open, v_total
    from app.push_outbox o where o.alert_id = p_alert and o.alert_round = v_round;
  -- Première notification acceptée, toutes notifications confondues.
  select min(o.sent_at) into v_first
    from app.push_outbox o where o.alert_id = p_alert and o.status = 'sent' and o.channel = 'push';
  if v_total = 0 then
    -- Plus aucune ligne (désabonnement, compte supprimé) : rien ne partira plus.
    update public.parent_alerts set push_state = 'failed' where id = p_alert and push_state = 'pending';
    return;
  end if;

  update public.parent_alerts a
     set push_sent = v_sent,
         first_notified_at = coalesce(a.first_notified_at, v_first),
         push_state = case when v_any > 0 then 'sent' when v_open > 0 then 'pending' else 'failed' end
   where a.id = p_alert
     and (a.push_sent is distinct from v_sent
          or a.push_state is distinct from (case when v_any > 0 then 'sent' when v_open > 0 then 'pending' else 'failed' end)
          or (a.first_notified_at is null and v_first is not null));

  -- État VRAI affiché à l'enfant : « tes parents ont été prévenus » seulement si
  -- au moins une notification du SOS a été acceptée par un service de push.
  -- Une garde de sos_events (0043, ou un lot ultérieur) ne doit jamais casser la
  -- lecture des réponses : l'erreur est consignée, la file avance quand même.
  if v_first is not null then
    begin
      update public.sos_events s
         set notified_at = v_first
        from public.parent_alerts a
       where a.id = p_alert and a.type = 'sos' and a.source_table = 'sos_events'
         and s.id = a.source_id and s.notified_at is null;
    exception when others then
      perform app.alert_log_error('alert_refresh_push_state', sqlstate, sqlerrm);
    end;
  end if;
end;
$$;
revoke execute on function app.alert_refresh_push_state(uuid) from public, anon, authenticated;

-- --- Reprise d'un envoi : délai croissant ----------------------------------------
--     Urgent (SOS) : 10 s, 20 s, 40 s, 80 s puis toutes les 120 s JUSQU'À
--     PÉREMPTION (2 h) — une panne de la fonction ne doit pas faire abandonner un
--     SOS au bout de quelques minutes. Normal : 30 s, 2 min, 8 min, 30 min, puis
--     abandon après max_attempts.
--     Ligne d'une notification PRÉCÉDENTE de l'alerte (alert_round < push_round :
--     l'alerte a été notifiée de nouveau depuis, voir 0041) : jamais reprise
--     (« superseded ») — sinon elle repartirait et ferait sonner une seconde fois,
--     même pour une alerte déjà lue.
create or replace function app.push_mark_retry(p_id uuid, p_status integer, p_error text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  o app.push_outbox%rowtype;
  v_delay interval;
begin
  select * into o from app.push_outbox where id = p_id for update;
  if not found then return; end if;
  if o.alert_id is not null
     and exists (select 1 from public.parent_alerts a where a.id = o.alert_id and a.push_round > o.alert_round) then
    update app.push_outbox
       set status = 'expired', last_status = p_status, last_error = 'superseded'
     where id = p_id;
  -- Notification d'essai : urgente mais bornée à ses essais (pas une alerte réelle).
  elsif o.expires_at <= now() or ((o.urgency <> 'high' or o.kind = 'test') and o.attempts >= o.max_attempts) then
    update app.push_outbox
       set status = case when o.expires_at <= now() then 'expired' else 'failed' end,
           last_status = p_status, last_error = left(p_error, 200)
     where id = p_id;
  else
    v_delay := case when o.urgency = 'high'
                    then make_interval(secs => least(10 * power(2, greatest(o.attempts - 1, 0)), 120))
                    else make_interval(secs => least(30 * power(4, greatest(o.attempts - 1, 0)), 1800)) end;
    update app.push_outbox
       set status = 'pending', next_attempt_at = now() + v_delay,
           last_status = p_status, last_error = left(p_error, 200)
     where id = p_id;
  end if;
  if o.subscription_id is not null then
    update app.push_subscriptions
       set last_failure_at = now(), last_error = left(p_error, 200)
     where id = o.subscription_id;
  end if;
end;
$$;
revoke execute on function app.push_mark_retry(uuid, integer, text) from public, anon, authenticated;

-- =============================================================================
-- app.push_dispatch — envoie (pg_net) les lignes dues de la file.
--   p_alert / p_outbox : restreint à une alerte ou à une ligne (appel immédiat).
-- =============================================================================
create or replace function app.push_dispatch(p_alert uuid default null, p_outbox uuid default null, p_limit integer default 50)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  cfg     app.push_config%rowtype;
  r       record;
  v_ts    bigint;
  v_topic text;
  v_text  text;
  v_sig   text;
  v_req   bigint;
  n       integer := 0;
begin
  select * into cfg from app.push_config where id;
  if not found or not app.push_ready() then
    return 0;                                   -- lignes laissées en attente
  end if;

  for r in
    select o.id, o.kind, o.user_id, o.channel, o.alert_id, o.payload, o.urgency, o.ttl_seconds, o.expires_at,
           o.alert_round, o.subscription_id, s.endpoint, s.p256dh, s.auth, s.disabled_at, s.user_id as sub_user
      from app.push_outbox o
      left join app.push_subscriptions s on s.id = o.subscription_id
     where o.status = 'pending' and o.next_attempt_at <= now()
       and (p_alert is null or o.alert_id = p_alert)
       and (p_outbox is null or o.id = p_outbox)
     order by (o.urgency = 'high') desc, o.created_at
     limit greatest(1, least(coalesce(p_limit, 50), 200))
     for update of o skip locked
  loop
    if r.expires_at <= now() then
      update app.push_outbox set status = 'expired', last_error = 'expired' where id = r.id;
      perform app.alert_refresh_push_state(r.alert_id);
      continue;
    end if;
    -- Ligne d'une notification précédente de l'alerte (notifiée de nouveau depuis) :
    -- elle ne part plus (voir push_mark_retry).
    if r.alert_id is not null
       and exists (select 1 from public.parent_alerts a where a.id = r.alert_id and a.push_round > r.alert_round) then
      update app.push_outbox set status = 'expired', last_error = 'superseded' where id = r.id;
      continue;
    end if;
    -- SOS clos entre-temps : une reprise du « SOS » ne doit pas repasser après
    -- « SOS terminé » (même Topic chez le service de push : le dernier gagne).
    if r.payload ->> 'type' = 'sos' and r.payload ? 'episode'
       and exists (select 1 from public.sos_events se
                    where se.id = (r.payload ->> 'episode')::uuid and se.status::text = 'resolved') then
      update app.push_outbox set status = 'expired', last_error = 'sos_ended' where id = r.id;
      perform app.alert_refresh_push_state(r.alert_id);
      continue;
    end if;
    -- Destinataire revalidé à l'ENVOI : abonnement toujours à lui, toujours adulte
    -- de la famille (co-parent retiré, abonnement transféré entre-temps).
    if (r.channel = 'push' and r.endpoint is not null and r.sub_user is distinct from r.user_id)
       or (r.kind = 'alert' and not exists (
             select 1 from public.parent_alerts a
               join public.memberships m on m.family_id = a.family_id
              where a.id = r.alert_id and m.user_id = r.user_id
                and m.role in ('owner', 'parent', 'guardian'))) then
      update app.push_outbox set status = 'failed', last_error = 'recipient_changed' where id = r.id;
      perform app.alert_refresh_push_state(r.alert_id);
      continue;
    end if;
    if r.channel = 'push' and (r.endpoint is null or r.disabled_at is not null) then
      update app.push_outbox set status = 'gone', last_error = 'subscription_disabled' where id = r.id;
      perform app.alert_refresh_push_state(r.alert_id);
      continue;
    end if;
    if r.channel = 'email' and not cfg.email_enabled then
      update app.push_outbox set status = 'failed', last_error = 'email_not_configured' where id = r.id;
      perform app.alert_refresh_push_state(r.alert_id);
      continue;
    end if;

    v_ts    := floor(extract(epoch from clock_timestamp()))::bigint;
    -- Topic : remplace, côté service de push, une notification encore en attente
    -- pour la même alerte (reprise) ou le même épisode SOS (« SOS terminé »
    -- remplace « SOS ») — 32 caractères base64url au plus.
    v_topic := replace(coalesce(r.payload ->> 'episode', r.alert_id::text, r.id::text), '-', '');
    v_text  := r.payload::text;
    v_sig   := encode(extensions.hmac(
                 concat_ws(E'\n', 'v1', v_ts::text, r.id::text, r.channel,
                           coalesce(r.endpoint, ''), coalesce(r.p256dh, ''), coalesce(r.auth, ''),
                           r.ttl_seconds::text, r.urgency, v_topic, v_text),
                 cfg.hmac_secret, 'sha256'), 'hex');

    v_req := net.http_post(
      url := cfg.function_url,
      body := jsonb_build_object(
        'v', 1, 'ts', v_ts, 'id', r.id, 'channel', r.channel,
        'endpoint', coalesce(r.endpoint, ''), 'p256dh', coalesce(r.p256dh, ''), 'auth', coalesce(r.auth, ''),
        'ttl', r.ttl_seconds, 'urgency', r.urgency, 'topic', v_topic,
        'payload', v_text, 'sig', v_sig),
      params := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json'),
      timeout_milliseconds := 8000);

    update app.push_outbox
       set status = 'sending', attempts = attempts + 1, request_id = v_req, requested_at = clock_timestamp()
     where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function app.push_dispatch(uuid, uuid, integer) from public, anon, authenticated;

-- =============================================================================
-- app.push_collect — lit les réponses pg_net des envois en cours.
-- =============================================================================
create or replace function app.push_collect(p_alert uuid default null, p_outbox uuid default null)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r         record;
  v_has_net boolean := to_regclass('net._http_response') is not null;
  v_found   boolean;
  v_status  integer;
  v_content text;
  v_timeout boolean;
  v_error   text;
  v_outcome text;
  v_push    integer;
  x         record;
  n         integer := 0;
begin
  for r in
    select o.id, o.alert_id, o.subscription_id, o.request_id, o.requested_at
      from app.push_outbox o
     where o.status = 'sending'
       and (p_alert is null or o.alert_id = p_alert)
       and (p_outbox is null or o.id = p_outbox)
     order by o.requested_at
     limit 500
     for update of o skip locked
  loop
    v_found := false;
    if v_has_net and r.request_id is not null then
      -- Borne sur « created » (seul index de net._http_response) : pas de parcours de
      -- 6 h de réponses à chaque lecture ; et protège d'un identifiant réutilisé
      -- (séquence non journalisée de pg_net, remise à 1 après un arrêt brutal).
      execute 'select true, status_code, content, timed_out, error_msg from net._http_response
                where id = $1 and created >= $2 - interval ''1 minute'' limit 1'
         into v_found, v_status, v_content, v_timeout, v_error
        using r.request_id, r.requested_at;
      v_found := coalesce(v_found, false);
    end if;

    if not v_found then
      -- Pas (encore) de réponse. Au-delà de 45 s (délai pg_net : 8 s), la requête
      -- est considérée perdue : on reprend.
      if r.requested_at is null or r.requested_at < now() - interval '45 seconds' then
        perform app.push_mark_retry(r.id, null, 'no_response');
        perform app.alert_refresh_push_state(r.alert_id);
        n := n + 1;
      end if;
      continue;
    end if;

    n := n + 1;
    v_outcome := null; v_push := null;
    if coalesce(v_timeout, false) or v_error is not null or v_status is null then
      perform app.push_mark_retry(r.id, v_status, coalesce(v_error, 'timeout'));
    elsif v_status = 200 then
      begin
        v_outcome := (v_content::jsonb) ->> 'outcome';
        v_push    := nullif((v_content::jsonb) ->> 'push_status', '')::integer;
      exception when others then
        v_outcome := null;
      end;
      if v_outcome = 'sent' then
        update app.push_outbox
           set status = 'sent', sent_at = now(), last_status = v_push, last_error = null
         where id = r.id;
        update app.push_subscriptions
           set last_success_at = now(), last_error = null
         where id = r.subscription_id;
      elsif v_outcome = 'gone' then
        update app.push_outbox set status = 'gone', last_status = v_push, last_error = 'subscription_gone' where id = r.id;
        update app.push_subscriptions
           set disabled_at = coalesce(disabled_at, now()), disabled_reason = 'gone',
               last_failure_at = now(), last_error = 'subscription_gone'
         where id = r.subscription_id;
        -- Les autres envois en attente vers cet abonnement n'ont plus d'objet.
        for x in update app.push_outbox set status = 'gone', last_error = 'subscription_gone'
                  where subscription_id = r.subscription_id and status = 'pending' and id <> r.id
                  returning alert_id
        loop
          perform app.alert_refresh_push_state(x.alert_id);
        end loop;
      elsif v_outcome = 'rejected' then
        update app.push_outbox set status = 'failed', last_status = v_push, last_error = 'rejected' where id = r.id;
        update app.push_subscriptions
           set last_failure_at = now(), last_error = 'rejected'
         where id = r.subscription_id;
      else
        perform app.push_mark_retry(r.id, v_push, coalesce(v_outcome, 'bad_response'));
      end if;
    else
      perform app.push_mark_retry(r.id, v_status, 'function_http_' || v_status::text);
    end if;
    perform app.alert_refresh_push_state(r.alert_id);
  end loop;
  return n;
end;
$$;
revoke execute on function app.push_collect(uuid, uuid) from public, anon, authenticated;

-- =============================================================================
-- Reprise des alertes dont l'inscription en file a échoué (panne de la file,
-- erreur inattendue) : sans elles, une alerte resterait « none » pour toujours.
-- =============================================================================
create or replace function app.alert_refanout_orphans()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select a.id from public.parent_alerts a
     where a.push_state = 'none'
       and a.push_skip_reason is distinct from 'deferred'   -- SOS différé : sos_release_deferred
       and a.created_at < now() - interval '20 seconds'
       and a.created_at > now() - case when a.type in ('sos', 'sos_ended') then interval '2 hours' else interval '12 hours' end
       and not exists (select 1 from app.push_outbox o where o.alert_id = a.id)
     order by (a.type = 'sos') desc, a.created_at
     limit 50
     for update of a skip locked
  loop
    begin
      perform app.alert_fanout(r.id);
      n := n + 1;
    exception when others then
      perform app.alert_log_error('alert_refanout', sqlstate, sqlerrm);
    end;
  end loop;
  return n;
end;
$$;
revoke execute on function app.alert_refanout_orphans() from public, anon, authenticated;

-- Lignes de la file supprimées en cascade (désabonnement, compte supprimé) pendant
-- un envoi : l'état de livraison de l'alerte est recalculé (jamais « en cours »
-- pour toujours).
create or replace function app.push_outbox_after_delete()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare r record;
begin
  for r in select distinct o.alert_id from old_rows o
            where o.alert_id is not null and o.status in ('pending', 'sending')
  loop
    perform app.alert_refresh_push_state(r.alert_id);
  end loop;
  return null;
end;
$$;
revoke execute on function app.push_outbox_after_delete() from public, anon, authenticated;
create or replace trigger trg_push_outbox_after_delete
  after delete on app.push_outbox
  referencing old table as old_rows
  for each statement execute function app.push_outbox_after_delete();

-- =============================================================================
-- app.push_tick — un tour complet : réponses, péremption, envois dus. Appelé
-- chaque minute par pg_cron (0044) et, de façon ciblée, par les RPC qui
-- affichent un état de livraison (SOS, notification d'essai).
-- =============================================================================
create or replace function app.push_tick()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_collected  integer;
  v_expired    integer;
  v_dispatched integer;
  r            record;
begin
  v_collected := app.push_collect(null, null);
  perform app.alert_refanout_orphans();
  -- Une panne de la libération des SOS différés n'arrête pas le reste du passage
  -- (lecture des réponses, péremption, envois dus) : elle est consignée, et le
  -- passage suivant réessaie.
  begin
    perform app.sos_release_deferred(null);
  exception when others then
    perform app.alert_log_error('sos_release_deferred', sqlstate, sqlerrm);
  end;

  v_expired := 0;
  for r in
    update app.push_outbox set status = 'expired', last_error = 'expired'
     where status = 'pending' and expires_at <= now()
    returning alert_id
  loop
    v_expired := v_expired + 1;
    perform app.alert_refresh_push_state(r.alert_id);
  end loop;

  v_dispatched := app.push_dispatch(null, null, 100);
  return jsonb_build_object('collected', v_collected, 'expired', v_expired, 'dispatched', v_dispatched,
                            'ready', app.push_ready());
end;
$$;
revoke execute on function app.push_tick() from public, anon, authenticated;

-- =============================================================================
-- CONFIGURATION (actions du propriétaire, SQL Editor — voir docs/17)
-- =============================================================================
create or replace function app.push_configure(
  p_function_url text, p_vapid_public_key text,
  p_email_enabled boolean default false, p_push_enabled boolean default true
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if p_function_url is null or p_function_url !~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/[A-Za-z0-9._~/-]*$' then
    raise exception 'push_configure : adresse de la fonction invalide (https://… attendu)';
  end if;
  if p_vapid_public_key is null or p_vapid_public_key !~ '^[A-Za-z0-9_-]{86,88}$' then
    raise exception 'push_configure : clé PUBLIQUE VAPID invalide (65 octets en base64url attendus)';
  end if;
  update app.push_config
     set function_url = p_function_url, vapid_public_key = p_vapid_public_key,
         email_enabled = coalesce(p_email_enabled, false), push_enabled = coalesce(p_push_enabled, true),
         updated_at = now()
   where id;
  return jsonb_build_object('ready', app.push_ready());
end;
$$;
revoke execute on function app.push_configure(text, text, boolean, boolean) from public, anon, authenticated;

-- Rotation du secret partagé : renvoie le NOUVEAU secret, à poser aussitôt dans
-- le secret PUSH_HMAC_SECRET de la fonction (les envois échouent en 401 et sont
-- repris tant que les deux valeurs diffèrent).
create or replace function app.push_rotate_secret()
returns text
language plpgsql security definer set search_path = ''
as $$
declare v text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  update app.push_config set hmac_secret = v, updated_at = now() where id;
  return v;
end;
$$;
revoke execute on function app.push_rotate_secret() from public, anon, authenticated;

-- =============================================================================
-- RPC CONSOLE
-- =============================================================================

-- Ce que le serveur sait réellement faire (l'interface n'affiche rien de plus).
create or replace function public.alerts_capabilities()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare cfg app.push_config%rowtype;
begin
  if (select auth.uid()) is null or app.jwt_is_anonymous() then
    return jsonb_build_object('push_ready', false, 'vapid_public_key', null, 'email_available', false);
  end if;
  select * into cfg from app.push_config where id;
  return jsonb_build_object(
    'push_ready', app.push_ready(),
    'vapid_public_key', case when app.push_ready() then cfg.vapid_public_key end,
    'email_available', coalesce(cfg.email_enabled, false) and app.push_ready());
end;
$$;
revoke execute on function public.alerts_capabilities() from public, anon;
grant execute on function public.alerts_capabilities() to authenticated;

-- Compte PARENT (jamais une session d'appareil) ?
create or replace function app.is_adult_account()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select (select auth.uid()) is not null
     and not app.jwt_is_anonymous()
     and exists (select 1 from auth.users u where u.id = (select auth.uid()) and u.is_anonymous is not true)
     and not exists (select 1 from public.devices d where d.auth_user_id = (select auth.uid()))
     -- Adulte d'au moins une famille (pas un compte sans famille, pas un ancien compte enfant).
     and exists (select 1 from public.memberships m
                  where m.user_id = (select auth.uid()) and m.role in ('owner', 'parent', 'guardian'));
$$;
revoke execute on function app.is_adult_account() from public, anon, authenticated;

-- Abonner CE navigateur. Une adresse déjà connue n'est JAMAIS reprise par un
-- autre compte sur la seule foi de l'adresse (revue de sécurité du LOT 14) :
-- transfert seulement entre ADULTES d'une MÊME famille, avec les MÊMES clés
-- (preuve de détention du navigateur partagé). Historique remis à zéro.
-- p_refresh_only : rafraîchissement au démarrage de la console — met à jour une
-- ligne EXISTANTE de ce compte, n'en crée jamais (un appareil retiré depuis un
-- autre appareil ne se réabonne pas en silence) ; renvoie {"error":"not_found"}.
-- Adresse DÉSACTIVÉE (le service de push a répondu 404 / 410 : elle est morte pour
-- toujours) : jamais réactivée ni transférée ; renvoie {"error":"gone"} (aussi en
-- rafraîchissement, pour une ligne de ce compte). Le client se désabonne alors
-- dans le navigateur, se réabonne pour obtenir une NOUVELLE adresse et
-- l'enregistre ; l'ancienne ligne peut être retirée par push_unsubscribe
-- (p_endpoint), sinon la rétention l'efface après 30 jours.
create or replace function public.push_subscribe(
  p_endpoint text, p_p256dh text, p_auth text, p_label text default null, p_refresh_only boolean default false
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_label text := nullif(left(regexp_replace(coalesce(p_label, ''), '[[:cntrl:]]', '', 'g'), 80), '');
  s       app.push_subscriptions%rowtype;
  r       record;
  v_id    uuid;
begin
  if not app.is_adult_account() then return jsonb_build_object('error', 'forbidden'); end if;
  if not app.push_endpoint_allowed(p_endpoint) then return jsonb_build_object('error', 'endpoint_not_allowed'); end if;
  if p_p256dh is null or p_p256dh !~ '^[A-Za-z0-9_-]{80,100}$'
     or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{16,32}$' then
    return jsonb_build_object('error', 'invalid_keys');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('cp.push_sub:' || p_endpoint, 0));
  select * into s from app.push_subscriptions x where x.endpoint = p_endpoint for update;

  if p_refresh_only then
    if not found then return jsonb_build_object('error', 'not_found'); end if;
    -- Navigateur partagé : l'abonnement appartient à un autre parent — on n'y touche
    -- pas (le client ne doit PAS le détruire) ; « Recevoir les alertes » le transfère.
    if s.user_id <> v_uid then return jsonb_build_object('error', 'other_owner'); end if;
    if s.disabled_at is not null then return jsonb_build_object('error', 'gone'); end if;
    update app.push_subscriptions
       set p256dh = p_p256dh, auth = p_auth, refreshed_at = now()
     where id = s.id;
    return jsonb_build_object('id', s.id, 'disabled', false);
  end if;

  -- Adresse morte : ni réactivée, ni transférée à un autre compte.
  if found and s.disabled_at is not null then
    return jsonb_build_object('error', 'gone');
  end if;

  if (select count(*) from app.push_subscriptions x
       where x.user_id = v_uid and x.disabled_at is null and x.endpoint <> p_endpoint) >= 10 then
    return jsonb_build_object('error', 'too_many_devices');
  end if;

  if found and s.user_id <> v_uid then
    if s.p256dh <> p_p256dh or s.auth <> p_auth
       or not exists (select 1 from public.memberships a
                        join public.memberships b on b.family_id = a.family_id
                       where a.user_id = s.user_id and b.user_id = v_uid
                         and a.role in ('owner', 'parent', 'guardian')
                         and b.role in ('owner', 'parent', 'guardian')) then
      return jsonb_build_object('error', 'endpoint_in_use');
    end if;
    -- Ce qui restait dû à l'ancien titulaire ne part plus vers ce navigateur.
    for r in update app.push_outbox set status = 'gone', last_error = 'subscription_transferred'
              where subscription_id = s.id and status in ('pending', 'sending')
              returning alert_id
    loop
      perform app.alert_refresh_push_state(r.alert_id);
    end loop;
    update app.push_subscriptions
       set user_id = v_uid, label = v_label, created_at = now(), refreshed_at = now(),
           last_success_at = null, last_failure_at = null, last_error = null
     where id = s.id and disabled_at is null;
    return jsonb_build_object('id', s.id);
  end if;

  -- Une ligne désactivée n'est jamais réactivée (même par une course : condition
  -- répétée dans le « on conflict »).
  insert into app.push_subscriptions (user_id, endpoint, p256dh, auth, label)
  values (v_uid, p_endpoint, p_p256dh, p_auth, v_label)
  on conflict (endpoint) do update
     set p256dh = excluded.p256dh, auth = excluded.auth,
         label = coalesce(excluded.label, app.push_subscriptions.label),
         refreshed_at = now(), last_error = null
   where app.push_subscriptions.user_id = excluded.user_id
     and app.push_subscriptions.disabled_at is null
  returning id into v_id;
  if v_id is null then return jsonb_build_object('error', 'endpoint_in_use'); end if;
  return jsonb_build_object('id', v_id);
end;
$$;
-- Ancienne signature (4 paramètres) retirée : une seule fonction exposée.
drop function if exists public.push_subscribe(text, text, text, text);
revoke execute on function public.push_subscribe(text, text, text, text, boolean) from public, anon;
grant execute on function public.push_subscribe(text, text, text, text, boolean) to authenticated;

-- Retirer un abonnement (par identifiant, ou par adresse pour « cet appareil »).
create or replace function public.push_unsubscribe(p_id uuid default null, p_endpoint text default null)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  if (select auth.uid()) is null or (p_id is null and p_endpoint is null) then return false; end if;
  delete from app.push_subscriptions s
   where s.user_id = (select auth.uid())
     and ((p_id is not null and s.id = p_id) or (p_endpoint is not null and s.endpoint = p_endpoint));
  get diagnostics n = row_count;
  return n > 0;
end;
$$;
revoke execute on function public.push_unsubscribe(uuid, text) from public, anon;
grant execute on function public.push_unsubscribe(uuid, text) to authenticated;

-- Appareils abonnés du parent courant. Ni l'adresse ni les clés ne sortent :
-- endpoint_hash (SHA-256) permet seulement à la console de reconnaître
-- « cet appareil ».
create or replace function public.push_subscriptions_list()
returns table (id uuid, label text, created_at timestamptz, last_success_at timestamptz,
               last_failure_at timestamptz, last_error text, disabled_at timestamptz, endpoint_hash text)
language sql stable security definer set search_path = ''
as $$
  select s.id, s.label, s.created_at, s.last_success_at, s.last_failure_at, s.last_error, s.disabled_at,
         encode(extensions.digest(s.endpoint, 'sha256'), 'hex')
    from app.push_subscriptions s
   where s.user_id = (select auth.uid()) and app.is_adult_account()
   order by s.created_at;
$$;
revoke execute on function public.push_subscriptions_list() from public, anon;
grant execute on function public.push_subscriptions_list() to authenticated;

-- Notification d'essai vers UN de ses abonnements (5 par 10 min au plus).
create or replace function public.push_send_test(p_subscription uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_id  uuid;
begin
  if not app.is_adult_account() then return jsonb_build_object('error', 'forbidden'); end if;
  if not app.push_ready() then return jsonb_build_object('error', 'not_configured'); end if;
  if not exists (select 1 from app.push_subscriptions s
                  where s.id = p_subscription and s.user_id = v_uid and s.disabled_at is null) then
    return jsonb_build_object('error', 'subscription_not_found');
  end if;
  if (select count(*) from app.push_outbox o
       where o.user_id = v_uid and o.kind = 'test' and o.created_at > now() - interval '10 minutes') >= 5 then
    return jsonb_build_object('error', 'rate_limited');
  end if;
  insert into app.push_outbox (kind, channel, user_id, subscription_id, payload,
                               urgency, ttl_seconds, max_attempts, expires_at)
  values ('test', 'push', v_uid, p_subscription,
          jsonb_build_object('v', 1, 'kind', 'test', 'ts', floor(extract(epoch from now()))::bigint),
          'high', 300, 3, now() + interval '10 minutes')
  returning id into v_id;
  perform app.push_dispatch(null, v_id, 1);
  return jsonb_build_object('id', v_id);
end;
$$;
revoke execute on function public.push_send_test(uuid) from public, anon;
grant execute on function public.push_send_test(uuid) to authenticated;

-- État d'une notification d'essai (la console le relit pendant quelques secondes).
create or replace function public.push_test_status(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare o app.push_outbox%rowtype;
begin
  if (select auth.uid()) is null then return jsonb_build_object('error', 'forbidden'); end if;
  if not exists (select 1 from app.push_outbox x
                  where x.id = p_id and x.user_id = (select auth.uid()) and x.kind = 'test') then
    return jsonb_build_object('error', 'not_found');
  end if;
  perform app.push_collect(null, p_id);
  perform app.push_dispatch(null, p_id, 1);
  select * into o from app.push_outbox where id = p_id;
  return jsonb_build_object('status', o.status, 'error', o.last_error, 'attempts', o.attempts);
end;
$$;
revoke execute on function public.push_test_status(uuid) from public, anon;
grant execute on function public.push_test_status(uuid) to authenticated;
