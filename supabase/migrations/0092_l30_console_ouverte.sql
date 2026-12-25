-- =============================================================================
-- LOT 30 (1/3) — « Direct » : la console du parent est ouverte sur un enfant.
--
-- Demande du parent (25/12/2026) : relevé du téléphone chaque minute quand sa
-- console est ouverte ; sinon la fréquence qu'il a choisie.
--
-- CE FICHIER (ce que lit le téléphone) :
--   1. app.parent_watch : UNE ligne par enfant, deux échéances (relevé chaque
--      minute, commandes rapides). Ni auteur, ni historique : chaque battement la
--      réécrit. Table interne, écrite par le seul battement de la console (0093).
--   2. public.device_sync_hint (0058) rend EN PLUS le temps restant de chaque
--      échéance, en millisecondes : le téléphone n'a pas besoin de la même horloge que
--      le serveur. Les deux champs d'origine ne changent pas ; une appli enfant plus
--      ancienne ignore les nouveaux.
--
-- Aucune donnée nouvelle sur l'enfant : seul le RYTHME des relevés change. Le
-- téléphone n'envoie toujours rien si la notification de supervision n'est pas visible.
--
-- ADDITIF, IDEMPOTENT. Dépend de 0050 (conservation), 0057 et 0058. À appliquer AVANT
-- de publier la console et l'appli de ce lot (sans elle, l'une et l'autre gardent leur
-- comportement d'avant, sans erreur).
-- =============================================================================

create table if not exists app.parent_watch (
  child_id    uuid primary key references public.children (id) on delete cascade,
  live_until  timestamptz not null,
  fast_until  timestamptz
);
alter table app.parent_watch enable row level security;
revoke all on table app.parent_watch from public, anon, authenticated;
comment on table app.parent_watch is
  'LOT30 : jusqu''à quand la console d''un parent est ouverte sur cet enfant (live_until), et sur la page « Règles d''accès » (fast_until). Une ligne par enfant, réécrite à chaque battement ; ni auteur, ni historique. Effacée au bout d''un jour.';

-- La dernière échéance (donc l'heure de la dernière consultation) n'est pas gardée.
insert into app.retention_rules (name, relation, ts_expr, keep, condition, note) values
  ('parent_watch', 'app.parent_watch', 'live_until', interval '1 day', null,
   'Console du parent ouverte sur un enfant (LOT 30) : dernière échéance effacée au bout d''un jour.')
on conflict (name) do update
  set relation = excluded.relation, ts_expr = excluded.ts_expr, keep = excluded.keep,
      condition = excluded.condition, note = excluded.note;

-- Durée de validité d'un battement : trois battements de 30 s (un ou deux peuvent se perdre).
create or replace function app.parent_watch_validity()
returns interval
language sql immutable set search_path = ''
as $$ select interval '90 seconds'; $$;
revoke execute on function app.parent_watch_validity() from public, anon, authenticated;

-- Temps restant d'une échéance, en millisecondes : 0 si elle est absente ou passée,
-- jamais plus que la durée de validité (horloge du serveur reculée).
create or replace function app.parent_watch_left_ms(p_until timestamptz)
returns integer
language sql stable set search_path = ''
as $$
  select case when p_until is null then 0
    else greatest(0, floor(1000 * extract(epoch from
           least(p_until - now(), app.parent_watch_validity()))))::integer
  end;
$$;
revoke execute on function app.parent_watch_left_ms(timestamptz) from public, anon, authenticated;

-- --- Signal léger du téléphone : corps de 0058 + temps restant ----------------------
-- Réponse : { rules_version, report_interval_min, live_report_ms, fast_commands_ms }.
-- report_interval_min reste la fréquence CHOISIE par le parent.
create or replace function public.device_sync_hint(p_device uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_child   uuid;
  v_version bigint;
  v_minutes integer;
  v_live    timestamptz;
  v_fast    timestamptz;
begin
  if p_device is null or not app.device_belongs_to_current_child(p_device) then
    raise exception 'synchro : appareil inconnu ou retiré' using errcode = '42501';
  end if;
  select d.child_id into v_child from public.devices d where d.id = p_device;
  select s.rules_version into v_version from app.child_sync_state s where s.child_id = v_child;
  select r.interval_min into v_minutes from public.report_settings r where r.child_id = v_child;
  select w.live_until, w.fast_until into v_live, v_fast from app.parent_watch w where w.child_id = v_child;
  return jsonb_build_object(
    'rules_version', coalesce(v_version, 0),
    'report_interval_min', coalesce(v_minutes, 15),
    'live_report_ms', app.parent_watch_left_ms(v_live),
    'fast_commands_ms', app.parent_watch_left_ms(v_fast)
  );
end;
$$;
revoke execute on function public.device_sync_hint(uuid) from public, anon;
grant  execute on function public.device_sync_hint(uuid) to authenticated;

comment on function public.device_sync_hint(uuid) is
  'LOT17, LOT30 : signal léger relu par l''appareil à chaque relève des commandes (~15 s) : version des règles, fréquence des relevés choisie par le parent, et temps restant (ms) du relevé chaque minute et des commandes rapides quand la console est ouverte.';
