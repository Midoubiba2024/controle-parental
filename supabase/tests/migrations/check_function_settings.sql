-- Contrôler après chaque migration les clauses SET réellement installées,
-- y compris via ALTER FUNCTION, SQL dynamique ou une déclaration multiligne.
-- Un paramètre applicatif fixé sur la fonction exige des droits absents de
-- Supabase. Dans le corps, set_config(..., true) reste permis.
do $$
declare
  installed record;
begin
  select p.oid::regprocedure as signature, split_part(cfg, '=', 1) as parameter_name
    into installed
    from pg_catalog.pg_proc p cross join lateral unnest(p.proconfig) as cfg
    where cfg ilike 'app.%'
    limit 1;
  if found then
    raise exception 'Clause SET % interdite sur la fonction %', installed.parameter_name, installed.signature;
  end if;
end $$;
