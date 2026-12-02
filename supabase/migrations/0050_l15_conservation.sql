-- =============================================================================
-- LOT 15 (6/8) — Conservation (fonction K9) : la purge quotidienne couvre enfin
-- tout ce que la politique annonce.
--
-- CONTEXTE : app.run_data_retention (0021, redéfinie en 0031) ne purgeait ni le
-- journal d'audit (annoncé : 2 ans), ni les applications désinstallées, ni les
-- demandes traitées, ni les anciens codes d'appairage.
--
-- CE FICHIER :
--   1. app.retention_rules : REGISTRE des règles simples « table + date + durée ».
--      Ajouter une règle = insérer une ligne (dans une migration), sans redéfinir
--      la fonction de purge. Les lots qui créent une table n'ont plus à recopier
--      app.run_data_retention ; ils peuvent écrire :
--        do $$ begin
--          if to_regclass('app.retention_rules') is not null then
--            insert into app.retention_rules (name, relation, ts_expr, keep)
--            values ('ma_table', 'public.ma_table', 'created_at', interval '90 days')
--            on conflict (name) do nothing;
--          end if;
--        end $$;
--      Aucun accès client (schéma app, RLS sans règle) : les expressions SQL du
--      registre ne viennent que des migrations.
--   2. app.run_data_retention : corps de 0031 conservé À L'IDENTIQUE, puis
--      passe d'âge (0047), registre, et deux purges particulières :
--        * codes de secours d'un compte qui n'a plus de double authentification ;
--        * profil d'un enfant devenu majeur, 90 jours après l'arrêt de la
--          supervision (toutes ses données partent avec lui).
--      Chaque étape ajoutée est isolée : une erreur sur l'une n'empêche pas les
--      autres (elle apparaît dans le compte rendu, clé « <nom>_error »).
--
-- Même signature, mêmes droits, même tâche planifiée (« data-retention-daily »,
-- docs/12 §3-D) : RIEN à replanifier.
-- ADDITIF, IDEMPOTENT. Dépend de 0047 (app.run_age_maintenance).
-- =============================================================================

create table if not exists app.retention_rules (
  name       text primary key check (name ~ '^[a-z0-9_]{1,60}$'),
  relation   text not null,          -- 'schema.table'
  ts_expr    text not null,          -- colonne ou expression de date
  keep       interval not null check (keep >= interval '1 hour'),
  condition  text,                   -- condition SQL supplémentaire (facultative)
  note       text
);
alter table app.retention_rules enable row level security;
revoke all on table app.retention_rules from public, anon, authenticated;
comment on table app.retention_rules is
  'LOT15/K9 : registre des durées de conservation appliquées par app.run_data_retention (une ligne = delete from relation where ts_expr < now() - keep [and condition]). Écrit par les migrations uniquement.';

insert into app.retention_rules (name, relation, ts_expr, keep, condition, note) values
  ('audit_log',            'public.audit_log',            'created_at', interval '730 days', null,
     'Journal : 2 ans.'),
  ('app_inventory_removed','public.app_inventory',        'removed_at', interval '90 days',  null,
     'Applications désinstallées : 90 jours après la désinstallation.'),
  ('requests_decided',     'public.requests',             'coalesce(decided_at, created_at)', interval '180 days',
     'status <> ''pending''', 'Demandes de l''enfant traitées ou annulées : 180 jours.'),
  ('pairing_codes',        'public.pairing_codes',        'coalesce(consumed_at, expires_at)', interval '30 days', null,
     'Codes d''appairage utilisés ou expirés : 30 jours.'),
  ('family_invitations',   'public.family_invitations',   'coalesce(consumed_at, revoked_at, expires_at)', interval '30 days', null,
     'Invitations utilisées, annulées ou expirées (adresse e-mail de l''invité) : 30 jours.'),
  ('invitation_attempts',  'app.invitation_attempts',     'attempted_at', interval '24 hours', null,
     'Essais de code d''invitation : 24 heures.'),
  ('mfa_recovery_attempts','app.mfa_recovery_attempts',   'attempted_at', interval '24 hours', null,
     'Essais de code de secours : 24 heures.'),
  ('child_notices_read',   'public.child_notices',        'dismissed_at', interval '90 days', null,
     'Notes lues : 90 jours après lecture.'),
  ('child_notices_old',    'public.child_notices',        'created_at', interval '365 days', null,
     'Notes non lues : 1 an.')
on conflict (name) do update
  set relation = excluded.relation, ts_expr = excluded.ts_expr, keep = excluded.keep,
      condition = excluded.condition, note = excluded.note;

-- Dernier passage de la purge (revue de conformité LOT 15) : sans la tâche
-- planifiée, ni purge, ni rappels, ni arrêt à 18 ans. La console l'affiche et
-- prévient le parent si elle ne s'est pas exécutée depuis plus de 2 jours.
create table if not exists app.maintenance_state (
  id                 smallint primary key default 1 check (id = 1),
  last_retention_at  timestamptz,
  last_result        jsonb
);
alter table app.maintenance_state enable row level security;
revoke all on table app.maintenance_state from public, anon, authenticated;
insert into app.maintenance_state (id) values (1) on conflict (id) do nothing;

create or replace function app.run_data_retention()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r    jsonb := '{}'::jsonb;
  n    bigint;
  rule record;
  ch   record;
begin
  -- ===== Corps de 0031 (inchangé) ============================================
  -- location_fixes : rétention paramétrée PAR ENFANT (défaut 30 j si non réglée).
  delete from public.location_fixes lf
   where lf.captured_at < now() - make_interval(days => coalesce(
           (select ls.retention_days from public.location_settings ls
             where ls.child_id = lf.child_id), 30));
  get diagnostics n = row_count; r := jsonb_set(r, '{location_fixes}', to_jsonb(n));

  -- domain_events : rétention paramétrée PAR ENFANT (défaut 30 j si non réglée).
  delete from public.domain_events de
   where de.occurred_at < now() - make_interval(days => coalesce(
           (select fp.retention_days from public.filter_policy fp
             where fp.child_id = de.child_id), 30));
  get diagnostics n = row_count; r := jsonb_set(r, '{domain_events}', to_jsonb(n));

  delete from public.device_status where captured_at < now() - interval '30 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{device_status}', to_jsonb(n));

  delete from public.comm_events where occurred_at < now() - interval '90 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{comm_events}', to_jsonb(n));

  delete from public.geofence_events where occurred_at < now() - interval '90 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{geofence_events}', to_jsonb(n));

  delete from public.safety_signals where occurred_at < now() - interval '90 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{safety_signals}', to_jsonb(n));

  delete from public.safety_alerts where created_at < now() - interval '90 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{safety_alerts}', to_jsonb(n));

  delete from public.usage_daily where day < (now() - interval '180 days')::date;
  get diagnostics n = row_count; r := jsonb_set(r, '{usage_daily}', to_jsonb(n));

  -- Bonus échus : le journal (0049, app.log_rule_change) n'écrit pas un « bonus
  -- retiré » par ligne purgée (marqueur local à la transaction, levé aussitôt).
  perform set_config('app.retention_purge', 'on', true);
  delete from public.time_grants where grant_date < (now() - interval '180 days')::date;
  get diagnostics n = row_count; r := jsonb_set(r, '{time_grants}', to_jsonb(n));
  perform set_config('app.retention_purge', '', true);

  delete from public.commands where created_at < now() - interval '30 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{commands}', to_jsonb(n));

  delete from public.messages where created_at < now() - interval '365 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{messages}', to_jsonb(n));

  delete from public.sos_events where started_at < now() - interval '365 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{sos_events}', to_jsonb(n));

  -- privacy_pauses : seules les pauses CLOSES anciennes sont purgées (on ne touche
  -- jamais une pause encore ouverte — K8, elle doit rester visible du parent).
  delete from public.privacy_pauses
   where ended_at is not null and ended_at < now() - interval '90 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{privacy_pauses}', to_jsonb(n));

  -- LOT12 : journal anti force brute de l'appairage — 24 h.
  delete from app.pairing_attempts where attempted_at < now() - interval '24 hours';
  get diagnostics n = row_count; r := jsonb_set(r, '{pairing_attempts}', to_jsonb(n));

  -- ===== LOT 15 ===============================================================
  -- Âge : anniversaires, rappels, fin de supervision à 18 ans (0047).
  begin
    r := jsonb_set(r, '{age_maintenance}', app.run_age_maintenance());
  exception when others then
    r := jsonb_set(r, '{age_maintenance_error}', to_jsonb(sqlerrm));
    raise warning 'run_data_retention : passe d''âge : %', sqlerrm;
  end;

  -- Alertes du LOT 14 (0044 : alertes 90 j, SOS 365 j, file d'envoi 7 j,
  -- abonnements expirés 30 j). Aussi planifiée seule (« alerts-retention ») ;
  -- lancée ICI pour que le passage surveillé par la console (app.maintenance_state)
  -- couvre aussi les alertes. Rejouer la purge est sans effet.
  if to_regprocedure('app.run_alert_retention()') is not null then
    begin
      r := jsonb_set(r, '{alerts}', app.run_alert_retention());
    exception when others then
      r := jsonb_set(r, '{alerts_error}', to_jsonb(sqlerrm));
      raise warning 'run_data_retention : alertes : %', sqlerrm;
    end;
  end if;

  -- Registre des règles simples.
  for rule in select * from app.retention_rules order by name loop
    begin
      if to_regclass(rule.relation) is null then
        r := jsonb_set(r, array[rule.name], 'null'::jsonb);
      else
        execute format('delete from %s where (%s) < now() - $1%s',
                       to_regclass(rule.relation), rule.ts_expr,
                       case when rule.condition is not null then ' and (' || rule.condition || ')' else '' end)
          using rule.keep;
        get diagnostics n = row_count;
        r := jsonb_set(r, array[rule.name], to_jsonb(n));
      end if;
    exception when others then
      r := jsonb_set(r, array[rule.name || '_error'], to_jsonb(sqlerrm));
      raise warning 'run_data_retention : règle % : %', rule.name, sqlerrm;
    end;
  end loop;

  -- Codes de secours d'un compte qui n'a plus de double authentification.
  begin
    delete from app.mfa_recovery_codes c where not app.has_verified_mfa(c.user_id);
    get diagnostics n = row_count; r := jsonb_set(r, '{mfa_recovery_codes}', to_jsonb(n));
  exception when others then
    r := jsonb_set(r, '{mfa_recovery_codes_error}', to_jsonb(sqlerrm));
    raise warning 'run_data_retention : codes de secours : %', sqlerrm;
  end;

  -- Enfant devenu majeur : profil et données effacés 90 jours après l'arrêt de la
  -- supervision (le temps, pour la famille, d'exporter ce qu'elle souhaite garder).
  n := 0;
  for ch in select c.id, c.family_id from public.children c
            where c.supervision_ended_at is not null
              and c.supervision_ended_at < now() - interval '90 days'
  loop
    begin
      insert into public.audit_log (family_id, actor_id, actor_role, action, target_table, detail)
      values (ch.family_id, null, null, 'child.purged_after_majority', 'children',
              jsonb_build_object('after_days', 90));
      delete from public.children where id = ch.id;
      n := n + 1;
    exception when others then
      r := jsonb_set(r, '{children_after_majority_error}', to_jsonb(sqlerrm));
      raise warning 'run_data_retention : effacement après majorité : %', sqlerrm;
    end;
  end loop;
  r := jsonb_set(r, '{children_after_majority}', to_jsonb(n));

  insert into app.maintenance_state as m (id, last_retention_at, last_result)
  values (1, now(), r)
  on conflict (id) do update set last_retention_at = excluded.last_retention_at, last_result = excluded.last_result;
  return r;
end;
$$;

revoke execute on function app.run_data_retention() from public, anon, authenticated;

-- Date du dernier passage, pour les adultes (aucune donnée personnelle).
create or replace function public.maintenance_status()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app.assert_adult();
  return jsonb_build_object('last_retention_at',
    (select m.last_retention_at from app.maintenance_state m where m.id = 1));
end;
$$;
revoke execute on function public.maintenance_status() from public, anon;
grant  execute on function public.maintenance_status() to authenticated;

-- Planification AUTOMATIQUE de la passe quotidienne si pg_cron est activé
-- (Dashboard → Database → Extensions). Même nom que docs/12 §3-D : remplace la
-- tâche existante sans la doubler. Sans pg_cron (ou sans droit), rien n'est fait :
-- SETUP.md indique l'action manuelle, et la console signale l'absence de passage.
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    execute $q$select cron.schedule('data-retention-daily', '15 3 * * *', 'select app.run_data_retention();')$q$;
  end if;
exception when others then
  raise notice 'pg_cron : planification non faite (%), à faire à la main (docs/12 §3-D)', sqlerrm;
end $$;
