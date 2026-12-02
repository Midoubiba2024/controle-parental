-- =============================================================================
-- LOT 15 (10/10) — Alertes du LOT 14 et double authentification.
--
-- CONTEXTE : le LOT 15 promet qu'un compte qui a activé la double
-- authentification ne peut RIEN faire avec son seul mot de passe (0045 : règles
-- restrictives « mfa_required » sur les tables du schéma public, garde des RPC
-- SECURITY DEFINER). Le LOT 14 (0040-0044, en production) ajoute des RPC
-- SECURITY DEFINER qui vérifient « adulte » par app.is_adult_account(), sans le
-- niveau d'authentification, et une table app.push_subscriptions hors du schéma
-- public. Avec un mot de passe volé (jeton aal1), un tiers pouvait donc
-- enregistrer SON navigateur comme destinataire des notifications du parent
-- (public.push_subscribe) et recevoir ensuite toutes les alertes — SOS, arrivées
-- et départs de zones, demandes de l'enfant.
--
-- CE FICHIER :
--   1. app.is_adult_account() (0042) exige aussi app.mfa_ok() : push_subscribe,
--      push_send_test et push_subscriptions_list refusent un jeton insuffisant
--      ({"error":"forbidden"}, comme pour tout compte non adulte). Corps de 0042
--      à une ligne près.
--   2. Garde en profondeur sur app.push_subscriptions : aucune inscription,
--      aucun transfert, aucun changement de clés NI aucune suppression sans
--      app.mfa_ok() (toute RPC SECURITY DEFINER comprise : push_unsubscribe
--      aurait sinon permis de désabonner les appareils du parent, qui ne
--      recevrait plus les SOS). Les écritures du serveur (pg_cron, envoi,
--      cascades : aucun utilisateur) ne sont pas concernées.
--   Les autres RPC du LOT 14 passent déjà par app.is_parent_of (double
--   authentification comprise depuis 0045) ou ne lisent que les données de
--   l'appelant (push_test_status, sos_ack_shown).
--
-- ADDITIF, IDEMPOTENT. Dépend de 0042 (LOT 14) et de 0045.
-- =============================================================================

-- 1) Adulte = compte non anonyme, sans appareil, membre adulte d'une famille, ET
--    jeton suffisant (double authentification si elle est activée).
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
                  where m.user_id = (select auth.uid()) and m.role in ('owner', 'parent', 'guardian'))
     -- LOT 15 : double authentification exigée si le compte l'a activée.
     and app.mfa_ok();
$$;
revoke execute on function app.is_adult_account() from public, anon, authenticated;

-- 2) Garde des abonnements Web Push (défense en profondeur).
create or replace function app.push_subscriptions_guard_mfa()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if not app.mfa_ok() then
    raise exception 'mfa_required' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;
revoke execute on function app.push_subscriptions_guard_mfa() from public, anon;

do $$
begin
  if to_regclass('app.push_subscriptions') is null then
    raise notice '0054 : app.push_subscriptions (LOT 14) absente — garde non posée';
    return;
  end if;
  drop trigger if exists trg_push_subscriptions_guard_mfa on app.push_subscriptions;
  create trigger trg_push_subscriptions_guard_mfa
    before insert or update of user_id, endpoint, p256dh, auth or delete on app.push_subscriptions
    for each row execute function app.push_subscriptions_guard_mfa();
end $$;

comment on function app.is_adult_account() is
  'LOT14 + LOT15 (0054) : compte adulte d''une famille, jeton suffisant (app.mfa_ok). Utilisée par les RPC Web Push.';
