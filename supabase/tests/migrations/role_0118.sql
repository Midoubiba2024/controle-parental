-- Essai jetable avant la première application de 0118. Donner au rôle les
-- objets de l’application qu’il remplace, sans lui confier les schémas.
-- run.sh poursuit dans la même connexion avec la migration, puis ROLLBACK.
begin;
create role migration_0118 nologin nosuperuser nocreatedb nocreaterole;
grant usage, create on schema app, public to migration_0118;
grant references on public.devices, public.families, public.children to migration_0118;
grant trigger on public.filter_status to migration_0118;
grant execute on function app.family_consistency_guard(), app.rgpd_export_base_keys() to migration_0118;
alter function app.alert_on_filter_status() owner to migration_0118;
alter table app.retention_rules owner to migration_0118;
alter table app.rgpd_export_parts owner to migration_0118;
set local role migration_0118;
do $$ begin
  if current_user <> 'migration_0118' or current_setting('is_superuser') <> 'off' then
    raise exception 'Le rôle de migration doit être sans privilège de superutilisateur';
  end if;
end $$;
