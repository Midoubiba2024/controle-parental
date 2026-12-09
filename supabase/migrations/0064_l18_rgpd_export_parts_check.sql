-- =============================================================================
-- LOT 18 (3/3) — Registre de l'export RGPD (app.rgpd_export_parts, LOT 17, 0061) :
-- contrôle DURCI de chaque partie inscrite (relecture du LOT 17, deux trous).
--
-- app.rgpd_export_parts_check() reprend le corps de 0061 et refuse EN PLUS :
--   * une fonction qui renvoie un ENSEMBLE (« setof jsonb ») : l'export n'en
--     garderait que la première ligne, sans erreur — un export incomplet en silence ;
--   * une fonction que le rôle `authenticated` ne peut pas exécuter : l'export
--     (SECURITY INVOKER, appelé par les parents et l'enfant) échouerait alors pour
--     TOUTES les familles.
-- Les parties déjà inscrites sont revérifiées ici (la migration échoue si l'une ne
-- respecte pas le contrat). Ordre indifférent avec les inscriptions des lots :
-- avant cette migration, le contrôle de 0061 s'applique, puis la revérification.
--
-- ADDITIF et IDEMPOTENT. Aucune donnée modifiée.
-- =============================================================================
create or replace function app.rgpd_export_parts_check()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_proc regprocedure;
  v_def  record;
begin
  if new.key = any (app.rgpd_export_base_keys()) then
    raise exception 'rgpd_export_parts : la clé % est une rubrique de base de l''export', new.key
      using errcode = '23514';
  end if;
  v_proc := to_regprocedure(new.fn || '(uuid)');
  if v_proc is null then
    raise exception 'rgpd_export_parts : fonction %(uuid) introuvable', new.fn using errcode = '42883';
  end if;
  select p.prosecdef, p.provolatile, p.prorettype, p.pronargs, p.proretset into v_def
    from pg_catalog.pg_proc p where p.oid = v_proc;
  if v_def.prosecdef or v_def.provolatile <> 's' or v_def.prorettype <> 'jsonb'::regtype or v_def.pronargs <> 1 then
    raise exception 'rgpd_export_parts : % doit être STABLE, SECURITY INVOKER, (uuid) → jsonb', new.fn
      using errcode = '23514';
  end if;
  -- LOT 18 : une seule valeur jsonb (jamais « setof » : l'export ne garderait que la 1re ligne).
  if v_def.proretset then
    raise exception 'rgpd_export_parts : % doit renvoyer UNE valeur jsonb (pas un ensemble)', new.fn
      using errcode = '23514';
  end if;
  -- LOT 18 : exécutable par les clients connectés (sinon l'export échoue pour toutes les familles).
  if not has_function_privilege('authenticated', v_proc, 'execute') then
    raise exception 'rgpd_export_parts : % doit être exécutable par authenticated (grant execute)', new.fn
      using errcode = '23514';
  end if;
  new.fn := v_proc::regproc::text;
  return new;
end;
$$;
revoke execute on function app.rgpd_export_parts_check() from public, anon, authenticated;

-- Revérification des parties déjà inscrites (le déclencheur BEFORE UPDATE s'applique).
update app.rgpd_export_parts set fn = fn;

-- LOT 15 présent : ses règles s'appliquent (aucune nouvelle table publique ici ; sans effet sinon).
do $$ begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
