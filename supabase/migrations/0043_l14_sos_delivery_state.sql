-- =============================================================================
-- LOT 14 — Prévenir le parent (4/5) : état VRAI du SOS, affiché à l'enfant.
--
-- Avant : l'application affichait « Tes parents sont prévenus » dès l'insertion
-- du SOS, alors qu'aucune alerte ne partait. Désormais l'enfant lit un état que
-- seul le SERVEUR ou un PARENT peut faire avancer :
--     SOS enregistré            → la ligne sos_events existe
--     alerte envoyée            → notified_at (posé par app.push_collect quand un
--                                 service de push a accepté une notification)
--     tes parents ont vu        → seen_at (RPC sos_mark_seen, console du parent)
--     aide en route             → acked_at (bouton « Aide en route », existant)
--   et, en retour, le parent voit que l'application de l'enfant a bien affiché
--   « Aide en route » : ack_shown_at (RPC sos_ack_shown).
--
-- L'appareil de l'enfant ne peut falsifier AUCUNE de ces colonnes (garde
-- ci-dessous) ; il peut seulement signaler qu'il a AFFICHÉ l'accusé du parent.
--
-- ADDITIF, IDEMPOTENT. Dépend de 0040–0042.
-- =============================================================================

-- --- Garde UNIFIÉE des mises à jour d'un SOS (0012 → 0031 → LOT 13d 0036 → ici) ---
-- Version SECURITY DEFINER antérieure : elle refusait toute mise à jour d'un SOS
-- « acquitté » par un non-parent — y compris celles du SERVEUR (pose de
-- notified_at par la tâche planifiée, ou par une RPC appelée par l'enfant).
-- Elle devient SECURITY INVOKER (lit current_user) et ne s'applique qu'aux
-- requêtes CLIENT (rôles authenticated / anon), comme app.devices_guard (0031).
-- Les écritures du serveur passent : fonctions SECURITY DEFINER, tâches
-- planifiées, et actions référentielles (compte qui a acquitté supprimé :
-- acked_by → NULL), qui s'exécutent sous le propriétaire de la table.
-- Pour les clients, les règles du LOT 13d (0036) À L'IDENTIQUE, mêmes messages et
-- mêmes codes d'erreur — cette migration passe APRÈS 0036 et la remplace :
--   * tous : identité de l'épisode immuable (famille, enfant, appareil, début,
--     création) ; un épisode « resolved » garde son statut et sa date de fin ;
--   * parent : acquitter et clore restent permis ; « acked » ne redevient pas « active » ;
--   * enfant : clôture seulement (pas d'auto-acquittement, pas de retour à « active »).
-- Le corps est celui de 0036, ligne à ligne ; seuls changent SECURITY INVOKER
-- (indispensable : en DEFINER, current_user serait toujours le propriétaire) et
-- le contournement « écriture du serveur » en tête ; la lecture de auth.users de la
-- branche « compte qui a acquitté supprimé » passe par app.auth_user_exists (un
-- client ne peut pas lire auth.users en INVOKER) — même règle, même résultat.
-- Existence d'un compte (lecture de auth.users en SECURITY DEFINER) : la garde
-- ci-dessous est SECURITY INVOKER et un client ne peut pas lire auth.users ; ce seul
-- assistant lui garde la règle « compte qui a acquitté supprimé » de 0036 à l'identique.
-- Ne révèle qu'un booléen pour un identifiant déjà connu de l'appelant.
create or replace function app.auth_user_exists(p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from auth.users u where u.id = p_user);
$$;
revoke execute on function app.auth_user_exists(uuid) from public, anon;
grant execute on function app.auth_user_exists(uuid) to authenticated;

create or replace function app.sos_guard_child_update()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  -- LOT 14 — seul ajout à la version 0036 : les écritures du SERVEUR (fonctions
  -- SECURITY DEFINER comme push_collect ou sos_delivery_state, tâches planifiées,
  -- actions référentielles) ne sont pas des écritures de client.
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  -- Suppression du compte qui a acquitté (ON DELETE SET NULL) : seule acked_by → NULL.
  if old.acked_by is not null and new.acked_by is null
     and not app.auth_user_exists(old.acked_by)
     and (to_jsonb(new) - 'acked_by') = (to_jsonb(old) - 'acked_by') then
    return new;
  end if;

  -- Pour tous : l'identité de l'épisode ne change jamais.
  if new.family_id <> old.family_id
     or new.child_id <> old.child_id
     or new.device_id <> old.device_id
     or new.started_at <> old.started_at
     or new.created_at <> old.created_at then
    raise exception 'sos : l''épisode (enfant, appareil, début) n''est pas modifiable'
      using errcode = '42501';
  end if;

  -- Pour tous : un épisode clos reste clos.
  if old.status::text = 'resolved'
     and (new.status::text <> 'resolved' or new.ended_at is distinct from old.ended_at) then
    raise exception 'sos : un épisode clos ne peut pas être rouvert' using errcode = '42501';
  end if;

  if app.is_parent_of(new.family_id) then
    if old.status::text = 'acked' and new.status::text = 'active' then
      raise exception 'sos : un épisode acquitté ne redevient pas « actif »' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Compte enfant : pas d'accusé de réception auto.
  if new.acked_by is distinct from old.acked_by
     or new.acked_at is distinct from old.acked_at then
    raise exception 'sos : seule la clôture (resolved) est permise au compte enfant';
  end if;
  if new.status::text not in ('active', 'resolved') then
    raise exception 'sos : statut % interdit au compte enfant', new.status;
  end if;
  -- Un épisode acquitté par le parent ne repasse pas « actif » par l'enfant.
  if old.status::text = 'acked' and new.status::text = 'active' then
    raise exception 'sos : seule la clôture (resolved) est permise au compte enfant';
  end if;

  return new;
end;
$$;
revoke execute on function app.sos_guard_child_update() from public, anon;
-- Déclencheur inchangé : trg_sos_guard_child_update (0012), BEFORE UPDATE.

-- --- Garde des colonnes de livraison (SECURITY INVOKER : lit current_user) -------
--   * aucun CLIENT (enfant OU parent) ne pose ni ne modifie notified_at, seen_at,
--     seen_by, ack_shown_at en direct : seules les RPC et le serveur le font ;
--   * « Aide en route » vaut « vu » : seen_at est posé en même temps.
create or replace function app.sos_guard_delivery()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if new.notified_at is not null or new.seen_at is not null
         or new.seen_by is not null or new.ack_shown_at is not null then
        raise exception 'sos : état de livraison réservé au serveur' using errcode = '42501';
      end if;
    else
      if new.notified_at is distinct from old.notified_at
         or new.seen_at is distinct from old.seen_at
         or new.seen_by is distinct from old.seen_by
         or new.ack_shown_at is distinct from old.ack_shown_at then
        raise exception 'sos : état de livraison réservé au serveur' using errcode = '42501';
      end if;
    end if;
  end if;
  if tg_op = 'UPDATE' and new.acked_at is not null and old.acked_at is null and new.seen_at is null then
    -- « Vu » = heure SERVEUR et compte qui agit, jamais des valeurs fournies par le client.
    new.seen_at := now();
    new.seen_by := coalesce((select auth.uid()), new.acked_by);
  end if;
  return new;
end;
$$;
revoke execute on function app.sos_guard_delivery() from public, anon;
create or replace trigger trg_sos_guard_delivery
  before insert or update on public.sos_events
  for each row execute function app.sos_guard_delivery();

-- --- Un parent a le SOS sous les yeux (console visible) --------------------------
create or replace function public.sos_mark_seen(p_sos uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  s     public.sos_events%rowtype;
begin
  if v_uid is null or app.jwt_is_anonymous() then return jsonb_build_object('error', 'forbidden'); end if;
  select * into s from public.sos_events where id = p_sos;
  if not found or not app.is_parent_of(s.family_id) then return jsonb_build_object('error', 'not_found'); end if;
  update public.sos_events
     set seen_at = now(), seen_by = v_uid
   where id = p_sos and seen_at is null;
  insert into public.parent_alert_reads (alert_id, user_id)
  select a.id, v_uid from public.parent_alerts a
   where a.source_table = 'sos_events' and a.source_id = p_sos and a.type = 'sos'
  on conflict do nothing;
  return jsonb_build_object('seen_at', (select x.seen_at from public.sos_events x where x.id = p_sos));
end;
$$;
revoke execute on function public.sos_mark_seen(uuid) from public, anon;
grant execute on function public.sos_mark_seen(uuid) to authenticated;

-- --- L'application de l'enfant a AFFICHÉ « Aide en route » ------------------------
create or replace function public.sos_ack_shown(p_sos uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  if (select auth.uid()) is null then return false; end if;
  update public.sos_events
     set ack_shown_at = now()
   where id = p_sos
     and child_id = app.current_child_id()
     and acked_at is not null
     and ack_shown_at is null;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;
revoke execute on function public.sos_ack_shown(uuid) from public, anon;
grant execute on function public.sos_ack_shown(uuid) to authenticated;

-- --- État de prise en charge d'un SOS (enfant concerné, ou parent) ---------------
-- Avance au passage la livraison de CE SOS (lecture des réponses, reprise) : la
-- confirmation n'attend pas le prochain passage de la tâche planifiée.
--   can_notify : vrai si une notification push part (ou partira : SOS différé
--   d'au plus ~1 min après une rafale) vers au moins un appareil de parent ; faux
--   si aucun appareil ne peut la recevoir (aucun abonné, tous expirés ou refusés :
--   l'application conseille tout de suite d'appeler) ; null (inconnu) pour un SOS
--   couvert par un SOS plus récent de l'enfant : rien ne part pour CE SOS, l'enfant
--   ne lit ni « envoi en cours » ni « aucun appareil » ; l'application conseille
--   d'appeler après le délai habituel.
create or replace function public.sos_delivery_state(p_sos uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s        public.sos_events%rowtype;
  v_alert  uuid;
  v_targets integer;
  v_reason text;
  v_subs   boolean;
  v_can    boolean;
begin
  if (select auth.uid()) is null then return jsonb_build_object('error', 'forbidden'); end if;
  select * into s from public.sos_events where id = p_sos;
  if not found
     -- coalesce : current_child_id() est NULL pour un parent (NULL = … ne vaut jamais vrai).
     or not (coalesce(s.child_id = app.current_child_id(), false) or coalesce(app.is_parent_of(s.family_id), false)) then
    return jsonb_build_object('error', 'not_found');
  end if;

  select a.id, a.push_targets into v_alert, v_targets
    from public.parent_alerts a
   where a.source_table = 'sos_events' and a.source_id = p_sos and a.type = 'sos'
   order by a.created_at limit 1;
  if v_alert is not null and s.notified_at is null and s.status::text <> 'resolved' then
    begin
      perform app.sos_release_deferred(v_alert);
      perform app.push_collect(v_alert, null);
      perform app.push_dispatch(v_alert, null, 20);
    exception when others then
      perform app.alert_log_error('sos_delivery_state', sqlstate, sqlerrm);
    end;
    select * into s from public.sos_events where id = p_sos;
  end if;

  -- can_notify, APRÈS lecture des réponses : au moins une notification PUSH vers un
  -- appareil de parent encore en cours ou acceptée (un e-mail ne fait pas sonner un
  -- téléphone ; un abonnement expiré ou un refus définitif ne compte pas).
  v_targets := (select count(*) from app.push_outbox o
                 where o.alert_id = v_alert and o.channel = 'push'
                   and o.status in ('pending', 'sending', 'sent'));
  v_can := coalesce(v_targets, 0) > 0;
  select a.push_skip_reason into v_reason from public.parent_alerts a where a.id = v_alert;
  if not v_can and v_reason in ('deferred', 'throttled') then
    v_subs := exists (select 1 from app.push_subscriptions ps
                        join public.memberships m on m.user_id = ps.user_id
                       where m.family_id = s.family_id and m.role in ('owner', 'parent', 'guardian')
                         and ps.disabled_at is null);
    -- Différé : il partira (au plus ~1 min) ; couvert par un SOS plus récent : inconnu.
    v_can := case when not v_subs then false when v_reason = 'deferred' then true else null end;
  end if;

  return jsonb_build_object(
    'id', s.id, 'status', s.status::text,
    'started_at', s.started_at, 'notified_at', s.notified_at, 'seen_at', s.seen_at,
    'acked_at', s.acked_at, 'ack_shown_at', s.ack_shown_at, 'ended_at', s.ended_at,
    'can_notify', v_can,
    'server_time', now());
end;
$$;
revoke execute on function public.sos_delivery_state(uuid) from public, anon;
grant execute on function public.sos_delivery_state(uuid) to authenticated;
