-- =============================================================================
-- Idée 10 : bilan de la dernière semaine complète (lundi à dimanche), en trois phrases.
-- Le parent et l'enfant lisent les MÊMES chiffres, calculés ici une seule fois ; chaque
-- application n'écrit que les phrases. Droits de l'appelant (RLS de usage_daily) : l'enfant
-- ne lit que les siens. Rien de nouveau n'est relevé ni conservé. ADDITIF, ré-exécutable.
-- =============================================================================
create or replace function public.week_summary(p_child uuid, p_today date default (now() at time zone 'Europe/Paris')::date)
returns jsonb
language sql stable set search_path = ''
as $$
  with semaine as (select date_trunc('week', p_today)::date - 7 as debut),
  jours as (
    select u.day, sum(u.total_foreground_ms)::bigint as ms
      from public.usage_daily u, semaine s
     where u.child_id = p_child and u.day between s.debut - 7 and s.debut + 6
     group by u.day having sum(u.total_foreground_ms) > 0),
  cette as (select j.* from jours j, semaine s where j.day >= s.debut),
  avant as (select j.* from jours j, semaine s where j.day < s.debut),
  app as (
    select u.package_name, max(u.app_label) as label, sum(u.total_foreground_ms)::bigint as ms
      from public.usage_daily u, semaine s
     where u.child_id = p_child and u.day between s.debut and s.debut + 6
     group by u.package_name order by 3 desc, 1 limit 1)
  -- Moins de trois jours de relevés : pas de bilan (ni de comparaison) qui tromperait.
  select case when (select count(*) from cette) >= 3 then jsonb_build_object(
    'week_start', (select debut from semaine),
    'days', (select count(*) from cette),
    'avg_ms', (select round(avg(ms))::bigint from cette),
    'previous_avg_ms', (select case when count(*) >= 3 then round(avg(ms))::bigint end from avant),
    'top_app', (select jsonb_build_object('package', package_name, 'label', label, 'ms', ms) from app),
    'longest', (select jsonb_build_object('day', day, 'ms', ms) from cette order by ms desc, day limit 1),
    'shortest', (select jsonb_build_object('day', day, 'ms', ms) from cette order by ms, day limit 1)) end;
$$;
revoke execute on function public.week_summary(uuid, date) from public, anon;
grant  execute on function public.week_summary(uuid, date) to authenticated;
comment on function public.week_summary(uuid, date) is 'Bilan de la dernière semaine complète : mêmes chiffres pour le parent et pour l''enfant (null : pas assez de relevés).';
