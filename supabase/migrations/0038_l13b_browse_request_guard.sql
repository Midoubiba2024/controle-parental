-- =============================================================================
-- LOT 13b — Demande d'accès à un site (C6) : garde CÔTÉ SERVEUR.
--
-- Avant : la RLS de public.requests (0008) laisse un compte enfant créer une
-- demande « browse » même si le parent a décoché « permettre à l'enfant de
-- demander l'accès » (filter_policy.ask_to_browse), et y mettre n'importe quel
-- contenu dans payload. L'interface promettait « rien de tout cela si la case est
-- décochée » : la promesse ne reposait que sur l'app.
--
-- Garde (trigger BEFORE INSERT OR UPDATE, pour une demande « browse » — avant OU
-- après la modification — et un compte qui n'est PAS parent de la famille) :
--   * création refusée si ask_to_browse n'est pas activé pour CET enfant (pas de
--     ligne filter_policy = valeur par défaut false) ;
--   * device_id : NULL ou un appareil NON retiré de l'enfant appelant
--     (app.device_belongs_to_current_child) — une demande n'est jamais attribuée
--     à un autre appareil, ni à un appareil retiré ;
--   * payload réduit à { "domain": <nom de site normalisé> } : un nom d'hôte nu,
--     jamais une adresse complète ni un texte libre (minimisation) ;
--   * au plus 20 demandes « browse » en attente par enfant (pas d'inondation de
--     la file du parent ; compte sérialisé par enfant). Constante DUPLIQUÉE côté
--     app (BrowseRequestPolicy.MAX_PENDING, FilterLogic.kt) : les deux restent égales ;
--   * une demande envoyée est FIGÉE pour l'enfant : seule l'annulation d'une
--     demande EN ATTENTE est permise (pending → cancelled, rien d'autre ne
--     change). Ni réécriture du site, ni changement de type (dans un sens ou dans
--     l'autre), ni réouverture d'une demande annulée (qui contournerait le
--     plafond), ni effacement d'une décision du parent ;
--   * exception : les actions référentielles ON DELETE SET NULL (appareil
--     supprimé, compte effacé — ex. effacement RGPD en cascade, où le parent n'est
--     déjà plus membre) restent possibles.
-- Codes d'erreur — l'app enfant les distingue par le statut HTTP de PostgREST :
--   * 42501 : refus (demandes désactivées, appareil retiré, demande figée) → 403 ;
--   * 22023 : nom de site invalide                                         → 400 ;
--   * PT429 : plafond de demandes en attente atteint                       → 429.
--     PostgREST traduit un SQLSTATE « PTxyz » en statut HTTP xyz ; l'ancien
--     54000 (program_limit_exceeded) sortait en HTTP 500, indiscernable d'une panne.
-- Un appareil RETIRÉ ne crée plus rien : la RLS de 0008 (requests_insert_child :
-- child_id = app.current_child_id()) le refuse déjà, current_child_id() étant
-- NULL pour lui depuis 0031. Le parent n'est pas concerné. Les autres types de
-- demandes non plus.
-- ADDITIF, ré-exécutable. La valeur d'enum 'browse' existe depuis 0016.
-- =============================================================================

create or replace function app.requests_browse_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_domain text;
begin
  if new.kind::text <> 'browse' and (tg_op = 'INSERT' or old.kind::text <> 'browse') then
    return new;
  end if;
  -- Parent de la famille, ou opération interne sans utilisateur (maintenance) : libre.
  if auth.uid() is null or app.is_parent_of(new.family_id) then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- Actions référentielles ON DELETE SET NULL : seules ces colonnes passent à
    -- NULL, et la ligne référencée n'existe plus.
    if (to_jsonb(new) - 'device_id' - 'created_by' - 'decided_by')
         = (to_jsonb(old) - 'device_id' - 'created_by' - 'decided_by')
       and (new.device_id is not distinct from old.device_id
            or (new.device_id is null
                and not exists (select 1 from public.devices d where d.id = old.device_id)))
       and (new.created_by is not distinct from old.created_by
            or (new.created_by is null
                and not exists (select 1 from auth.users u where u.id = old.created_by)))
       and (new.decided_by is not distinct from old.decided_by
            or (new.decided_by is null
                and not exists (select 1 from auth.users u where u.id = old.decided_by))) then
      return new;
    end if;
    -- Compte enfant : seule l'annulation d'une demande en attente.
    if (to_jsonb(new) - 'status') is distinct from (to_jsonb(old) - 'status')
       or not (old.status = 'pending' and new.status = 'cancelled') then
      raise exception 'demande d''accès : une demande envoyée ne peut pas être modifiée (seule l''annulation d''une demande en attente est permise)'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if not exists (select 1 from public.filter_policy p
                  where p.child_id = new.child_id and p.ask_to_browse) then
    raise exception 'demande d''accès : désactivée par le parent'
      using errcode = '42501';
  end if;

  if new.device_id is not null and not app.device_belongs_to_current_child(new.device_id) then
    raise exception 'demande d''accès : appareil inconnu ou retiré'
      using errcode = '42501';
  end if;

  v_domain := lower(btrim(coalesce(new.payload ->> 'domain', '')));
  if char_length(v_domain) not between 3 and 253
     or v_domain !~ '^[a-z0-9_-]{1,63}(\.[a-z0-9_-]{1,63})+$' then
    raise exception 'demande d''accès : nom de site invalide'
      using errcode = '22023';
  end if;

  -- Plafond exact : les créations d'un même enfant sont sérialisées.
  perform pg_advisory_xact_lock(hashtext('app.requests_browse_guard'), hashtext(new.child_id::text));
  -- 20 : constante DUPLIQUÉE côté app — BrowseRequestPolicy.MAX_PENDING dans
  -- apps/child-android/app/src/main/java/fr/controleparental/child/filter/FilterLogic.kt.
  -- Les deux valeurs DOIVENT rester égales (l'écran prévient l'enfant avant d'essayer).
  if (select count(*) from public.requests r
       where r.child_id = new.child_id and r.kind::text = 'browse' and r.status = 'pending') >= 20 then
    -- PT429 : PostgREST répond HTTP 429 (et non 500 comme pour 54000).
    raise exception 'demande d''accès : trop de demandes en attente'
      using errcode = 'PT429';
  end if;

  new.payload := jsonb_build_object('domain', v_domain);
  return new;
end;
$$;
revoke execute on function app.requests_browse_guard() from public, anon;

create or replace trigger trg_requests_browse_guard
  before insert or update on public.requests
  for each row execute function app.requests_browse_guard();
