-- =============================================================================
-- LOT 13d (2/3) — Commandes : date limite APPLIQUÉE, résultat rapporté, relève.
--
-- Avant ce lot, rien n'appliquait commands.expires_at : une pause, un
-- verrouillage, une sonnerie ou une demande de position envoyés pendant que le
-- téléphone était éteint s'exécutaient des heures ou des jours plus tard.
--
--   1) app.commands_before_insert : durée de vie fixée PAR LE SERVEUR selon le
--      type (le client ne peut pas l'allonger) + validation de la charge utile.
--   2) app.commands_guard_child_update : l'appareil ne modifie que SES commandes,
--      uniquement vers reçu / exécuté / échec / expiré, et « expiré » seulement
--      si la date limite est réellement passée (horloge du serveur). Compte
--      rendu tardif (revue S9) : « expirée avant exécution » → exécuté / échec.
--      Errcodes : 55000 (état : close, pas encore échue), 42501 (interdit).
--   3) public.commands_pull(p_device) : relève des commandes par l'appareil.
--      Marque d'abord « expiré » ce qui est échu, puis « reçu » ce qui est en
--      attente, et renvoie le temps restant calculé par le serveur (l'appareil
--      ne dépend plus de sa propre horloge). Met aussi à jour le « dernier
--      signal » de l'appareil (devices.last_seen_at, au plus toutes les 5 min).
--   4) app.expire_stale_commands() : passe serveur (pg_cron) pour les commandes
--      d'un appareil qui ne se reconnecte jamais.
--
-- Cycle de vie : pending (envoyée) → delivered (reçue) → acked (exécutée)
--                                                      → failed (échec + raison)
--                pending | delivered → expired (date limite passée)
--                expired (expired_before_execution) → acked | failed
--                        (compte rendu tardif d'une commande réellement exécutée)
--                pending → cancelled (parent)
--
-- ADDITIF et IDEMPOTENT. Dépend de 0034 (valeur 'failed', colonne result_code).
-- Aucune Edge Function, aucune clé service_role.
-- =============================================================================


-- =============================================================================
-- 1) Insertion : durée de vie par type + charge utile valide.
--
--    resume   : 7 jours — une reprise tardive est sans danger et NÉCESSAIRE (sans
--               elle, une pause reçue avant une coupure réseau ne finirait jamais).
--    pause    : avec duration_minutes → la commande expire quand la pause aurait
--               fini (le temps restant renvoyé par commands_pull EST la durée de
--               pause restante) ; sans durée → 2 heures pour être reçue.
--    message  : 2 heures.
--    lock_now : 15 minutes (verrouiller « maintenant », pas ce soir).
--    ring, locate : 10 minutes.
-- =============================================================================
create or replace function app.commands_before_insert()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_minutes integer;
begin
  if new.payload is null or jsonb_typeof(new.payload) <> 'object' then
    raise exception 'commande : charge utile invalide' using errcode = '22023';
  end if;

  if new.payload ? 'duration_minutes' then
    if new.type::text <> 'pause'
       or jsonb_typeof(new.payload -> 'duration_minutes') <> 'number'
       or (new.payload ->> 'duration_minutes') !~ '^[0-9]{1,4}$'
       or (new.payload ->> 'duration_minutes')::integer not between 1 and 1440 then
      raise exception 'commande : durée de pause invalide (1 à 1440 minutes, type pause)'
        using errcode = '22023';
    end if;
    v_minutes := (new.payload ->> 'duration_minutes')::integer;
  end if;

  if new.payload ? 'message'
     and (jsonb_typeof(new.payload -> 'message') <> 'string'
          or char_length(new.payload ->> 'message') > 500) then
    raise exception 'commande : message invalide (500 caractères au plus)' using errcode = '22023';
  end if;

  new.expires_at := now() + case
    when new.type::text = 'resume' then interval '7 days'
    when new.type::text = 'pause' and v_minutes is not null then make_interval(mins => v_minutes)
    when new.type::text in ('pause', 'message') then interval '2 hours'
    when new.type::text = 'lock_now' then interval '15 minutes'
    else interval '10 minutes'
  end;
  -- Une commande naît toujours « envoyée », sans résultat.
  new.status := 'pending';
  new.result_code := null;
  new.delivered_at := null;
  new.acked_at := null;
  return new;
end;
$$;
revoke execute on function app.commands_before_insert() from public, anon;

create or replace trigger trg_commands_before_insert
  before insert on public.commands
  for each row execute function app.commands_before_insert();


-- =============================================================================
-- 2) Garde-fou des mises à jour (remplace le corps de 0008 / 0031 §12).
--
--    * Action référentielle « compte auteur supprimé » : inchangée (0031 §12).
--    * Contexte serveur sans JWT (pg_cron, SQL Editor, clé service_role) :
--      libre — c'est lui qui marque les commandes échues. INATTEIGNABLE par un
--      client PostgREST : PostgREST pose le paramètre « role » (anon ou
--      authenticated) à chaque requête, et une fonction SECURITY DEFINER change
--      current_user mais PAS ce paramètre (prouvé par 08_commands_test.sql, B1).
--    * Parent de la famille : libre (annulation…), comme avant.
--    * Appareil : uniquement SES commandes (app.device_belongs_to_current_child),
--      identité, charge utile et date limite immuables, jamais de retour en
--      arrière, et :
--        delivered / acked / failed : accusé, exécution, échec (+ result_code) ;
--        expired : seulement si expires_at est passé pour le serveur.
--      Une commande close (acked, failed, expired, cancelled) ne bouge plus,
--      SAUF le compte rendu tardif (revue S9) : une commande « expirée avant
--      exécution » (reçue, puis échue avant que le compte rendu n'arrive :
--      réseau coupé juste après l'exécution) peut passer à acked / failed avec
--      un result_code non nul qui ne commence pas par « expired ». Une commande
--      expirée AVANT réception (expired_before_delivery) n'a jamais été remise
--      à l'appareil : jamais convertible (ni expired_on_device, ni rien d'autre).
--
--    Codes d'erreur (SQLSTATE → HTTP PostgREST) :
--      55000 (→ HTTP 500, code "55000") : déjà clôturée, pas encore expirée —
--            état de la commande ; l'appareil abandonne ce compte rendu ;
--      42501 (→ HTTP 403, code "42501") : interdit — autre appareil, champ
--            immuable, statut interdit au compte enfant.
-- =============================================================================
create or replace function app.commands_guard_child_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Suppression du compte auteur (ON DELETE SET NULL) : seule created_by → NULL.
  if old.created_by is not null and new.created_by is null
     and not exists (select 1 from auth.users u where u.id = old.created_by)
     and (to_jsonb(new) - 'created_by') = (to_jsonb(old) - 'created_by') then
    return new;
  end if;

  -- Contexte serveur (aucun JWT, pas un rôle client).
  if (select auth.uid()) is null
     and coalesce(current_setting('role', true), 'none') not in ('authenticated', 'anon') then
    return new;
  end if;

  -- Parent de la famille : aucune restriction.
  if app.is_parent_of(new.family_id) then
    return new;
  end if;

  -- Sinon : appareil de l'enfant.
  if not app.device_belongs_to_current_child(old.device_id) then
    raise exception 'commande : cet appareil ne peut modifier que ses propres commandes'
      using errcode = '42501';
  end if;

  if new.type <> old.type
     or new.payload is distinct from old.payload
     or new.device_id <> old.device_id
     or new.child_id <> old.child_id
     or new.family_id <> old.family_id
     or new.expires_at <> old.expires_at
     or new.created_at <> old.created_at
     or new.created_by is distinct from old.created_by then
    raise exception 'commande : seuls le statut et le résultat sont modifiables par l''appareil'
      using errcode = '42501';
  end if;

  -- Compte rendu tardif d'une commande réellement exécutée (revue S9).
  if old.status::text = 'expired'
     and old.result_code = 'expired_before_execution'
     and new.status::text in ('acked', 'failed')
     and new.result_code is not null
     and new.result_code !~ '^expired' then
    return new;
  end if;

  if old.status::text in ('acked', 'failed', 'cancelled', 'expired') then
    raise exception 'commande : déjà clôturée (%)', old.status using errcode = '55000';
  end if;
  if new.status::text not in ('delivered', 'acked', 'failed', 'expired') then
    raise exception 'commande : statut % interdit au compte enfant', new.status
      using errcode = '42501';
  end if;
  if new.status::text = 'expired' and old.expires_at > now() then
    raise exception 'commande : pas encore expirée' using errcode = '55000';
  end if;

  return new;
end;
$$;
revoke execute on function app.commands_guard_child_update() from public, anon;


-- =============================================================================
-- 3) Relève des commandes par l'appareil.
--    SECURITY DEFINER : une seule requête marque « expiré », « reçu » et met à
--    jour le dernier signal, mais UNIQUEMENT pour l'appareil de l'appelant
--    (app.device_belongs_to_current_child : appareil non révoqué, lié au compte).
--    Le garde-fou §2 s'applique aussi à ces mises à jour (même compte).
-- =============================================================================
create or replace function public.commands_pull(p_device uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if p_device is null or not app.device_belongs_to_current_child(p_device) then
    raise exception 'commandes : appareil inconnu ou retiré' using errcode = '42501';
  end if;

  -- Dernier signal de l'appareil (« appareil silencieux » côté console).
  update public.devices d
     set last_seen_at = now()
   where d.id = p_device
     and (d.last_seen_at is null or d.last_seen_at < now() - interval '5 minutes');

  -- Échues : jamais remises à l'appareil.
  update public.commands c
     set status = 'expired',
         result_code = case when c.status::text = 'pending'
                            then 'expired_before_delivery' else 'expired_before_execution' end
   where c.device_id = p_device
     and c.status::text in ('pending', 'delivered')
     and c.expires_at <= now();

  -- En attente → reçues.
  update public.commands c
     set status = 'delivered', delivered_at = now()
   where c.device_id = p_device
     and c.status::text = 'pending';

  -- Tout ce qui est reçu et pas encore clos (y compris une relève précédente
  -- interrompue), dans l'ordre d'envoi, avec le temps restant vu du serveur.
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id,
           'type', c.type,
           'payload', c.payload,
           'remaining_ms', greatest(0, floor(extract(epoch from (c.expires_at - now())) * 1000))::bigint
         ) order by c.created_at, c.id), '[]'::jsonb)
    into v_out
    from public.commands c
   where c.device_id = p_device
     and c.status::text = 'delivered';
  return v_out;
end;
$$;
revoke execute on function public.commands_pull(uuid) from public, anon;
grant  execute on function public.commands_pull(uuid) to authenticated;

comment on function public.commands_pull(uuid) is
  'LOT13d : relève des commandes par l''appareil enfant (marque expiré / reçu, renvoie le temps restant, met à jour devices.last_seen_at).';


-- =============================================================================
-- 4) Passe serveur : commandes échues d'un appareil qui ne se reconnecte pas.
--    Sans elle, la console déduit déjà « expirée » de expires_at à l'affichage ;
--    cette passe rend l'état exact en base.
-- =============================================================================
create or replace function app.expire_stale_commands()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  n integer;
begin
  update public.commands c
     set status = 'expired',
         result_code = case when c.status::text = 'pending'
                            then 'expired_before_delivery' else 'expired_before_execution' end
   where c.status::text in ('pending', 'delivered')
     and c.expires_at <= now();
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function app.expire_stale_commands() from public, anon, authenticated;

-- Planification toutes les 5 minutes SI pg_cron est déjà activé (comme pour
-- app.run_data_retention, 0021 : l'activation de l'extension reste une action du
-- propriétaire). Sinon, à lancer une fois dans le SQL Editor :
--   select cron.schedule('expire-stale-commands', '*/5 * * * *',
--     $cron$ select app.expire_stale_commands(); $cron$);
-- cron.schedule remplace la tâche de même nom : rejouable sans doublon.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('expire-stale-commands', '*/5 * * * *',
      'select app.expire_stale_commands();');
  else
    raise notice 'LOT13d : pg_cron absent — planifier app.expire_stale_commands() à la main (voir docs/15-LOT13-FIABILITE.md).';
  end if;
exception when others then
  raise notice 'LOT13d : planification de app.expire_stale_commands() à faire à la main (%).', sqlerrm;
end $$;
