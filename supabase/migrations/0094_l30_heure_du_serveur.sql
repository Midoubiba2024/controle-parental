-- =============================================================================
-- LOT 30 (3/3) — Heure du serveur : commands.acked_at = RÉCEPTION du compte rendu.
--
-- Avant : le téléphone écrivait lui-même acked_at, à SON heure. Une horloge fausse
-- (réglée à la main, décalée de quelques minutes) faussait la durée d'une sonnerie,
-- « Lu à … » et tout délai mesuré par rapport à created_at, qui est à l'heure du
-- serveur. Le plancher des accusés (public.command_receipt, 0066) partait aussi de là.
--
-- Désormais, quand c'est l'APPAREIL qui rend compte :
--   * acked  : acked_at = now() du serveur, quoi qu'envoie le téléphone — aux DEUX
--              sorties de la garde (compte rendu normal, et compte rendu tardif d'une
--              commande marquée « expirée avant exécution ») ;
--   * delivered, expired, failed : acked_at ne change pas (jamais daté).
-- Les branches « serveur », « parent » et « compte auteur supprimé » sont inchangées.
-- Le téléphone continue d'envoyer acked_at : un serveur sans cette migration en a besoin.
--
-- À savoir : acked_at est l'heure à laquelle le SERVEUR a reçu le compte rendu, pas
-- l'instant du geste sur le téléphone (réseau coupé : compte rendu tardif).
--
-- Corps : 0035 (dernière version), plus l'heure. ADDITIF, IDEMPOTENT.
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

  -- LOT 30 : l'heure du compte rendu est celle du serveur (les deux sorties ci-dessous).
  new.acked_at := case when new.status::text = 'acked' then now() else old.acked_at end;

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

comment on column public.commands.acked_at is
  'Heure du SERVEUR à laquelle le compte rendu « exécutée » du téléphone a été reçu (LOT 30). Vide pour une commande reçue, expirée ou en échec.';
