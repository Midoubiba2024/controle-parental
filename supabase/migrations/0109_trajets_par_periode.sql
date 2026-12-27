-- =============================================================================
-- Trajets par période (observation n° 15 du parent, 27/12/2026) : deux fonctions de LECTURE.
--
-- L'application parent ne lisait que les 1 000 dernières positions : le reste était gardé
-- mais invisible, même dans la liste des jours à effacer. Ces deux fonctions lisent la
-- table public.location_fixes telle qu'elle est :
--   public.location_days(enfant, fuseau)  → les jours qui ont des positions (92 jours au plus) ;
--   public.location_track(enfant, de, à)  → les positions d'une période (92 jours au plus),
--       ALLÉGÉES selon sa longueur.
--
-- Ce que cette migration NE fait PAS : aucune table, aucun index, aucune colonne, aucune
-- donnée de plus sur l'enfant, aucun droit nouveau. Les deux fonctions tournent avec les
-- droits de l'APPELANT (SECURITY INVOKER) : la RLS existante de location_fixes et de devices
-- décide (parents de la famille ; l'enfant, ses propres positions ; personne d'autre). La
-- purge (0050) et l'effacement par le parent (history_erase, 0086) restent les seules
-- suppressions : un jour effacé n'apparaît plus ici, puisqu'il n'est plus dans la table.
--
-- VOLUME LU. La RLS appelle app.is_parent_of() pour CHAQUE ligne lue (environ 0,2 ms mesuré
-- sur le banc) : parcourir 90 jours à une position par minute (130 000 lignes) prendrait
-- plus de 20 secondes. Chaque lecture ci-dessous passe donc par un index, s'arrête dès
-- qu'elle a ce qu'il lui faut, et ne lit jamais plus de quelques milliers de lignes, quel
-- que soit le rythme du téléphone. (Un filtre sur `source` ne peut pas servir de condition
-- d'index sous RLS : la comparaison d'un type énuméré n'est pas « leakproof ». D'où la
-- lecture dans l'ordre de l'index, plus bas.)
-- ADDITIF, ré-exécutable.
-- =============================================================================

-- --- 1) Les jours qui ont des positions ----------------------------------------------
-- Réponse : [ { day, count, first_at, last_at }, … ] du jour le plus récent au plus ancien.
--   day      : jour du fuseau demandé (celui de l'application parent : mêmes jours que les
--              périodes envoyées à history_erase) ;
--   first_at, last_at : heure de la première et de la dernière position de ce jour ;
--   count    : nombre de positions du jour. Compté pour les jours les plus récents, tant que
--              3 000 positions n'ont pas été lues en tout ; ensuite null (jour listé, non compté).
-- 92 jours au plus, jours entiers. On saute de jour en jour par l'index (enfant, heure) :
-- un jour sans position ne coûte rien.
create or replace function public.location_days(p_child_id uuid, p_tz text default 'UTC')
returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_tz     constant text := coalesce(p_tz, 'UTC');
  -- Minuit (fuseau demandé), il y a 92 jours.
  v_floor  constant timestamptz := ((now() at time zone v_tz)::date - 92)::timestamp at time zone v_tz;
  v_before timestamptz := 'infinity';
  v_budget integer := 3000;
  v_day    date;
  v_start  timestamptz;
  v_end    timestamptz;
  v_first  timestamptz;
  v_last   timestamptz;
  v_n      integer;
  v_out    jsonb := '[]'::jsonb;
begin
  -- Au plus 93 jours dans la fenêtre ; la borne couvre aussi des dates à venir (horloge
  -- d'un téléphone en avance).
  for i in 1..200 loop
    select x.captured_at into v_last
      from public.location_fixes x
     where x.child_id = p_child_id and x.captured_at >= v_floor and x.captured_at < v_before
     order by x.captured_at desc
     limit 1;
    exit when not found;
    v_day   := (v_last at time zone v_tz)::date;
    v_start := greatest(v_day::timestamp at time zone v_tz, v_floor);
    v_end   := (v_day + 1)::timestamp at time zone v_tz;
    select x.captured_at into v_first
      from public.location_fixes x
     where x.child_id = p_child_id and x.captured_at >= v_start and x.captured_at < v_end
     order by x.captured_at
     limit 1;
    if v_budget > 0 then
      select count(*) into v_n
        from (select 1 from public.location_fixes x
               where x.child_id = p_child_id and x.captured_at >= v_start and x.captured_at < v_end
               limit v_budget + 1) s;
      if v_n > v_budget then
        v_n := null; v_budget := 0;
      else
        v_budget := v_budget - v_n;
      end if;
    else
      v_n := null;
    end if;
    v_out := v_out || jsonb_build_object('day', v_day, 'count', v_n, 'first_at', v_first, 'last_at', v_last);
    v_before := v_start;
  end loop;
  return v_out;
end;
$$;
revoke execute on function public.location_days(uuid, text) from public, anon;
grant  execute on function public.location_days(uuid, text) to authenticated;
comment on function public.location_days(uuid, text) is
  'Jours (du fuseau demandé) qui ont des positions, 92 jours au plus : première et dernière heure, nombre (null au-delà de 3 000 positions lues). Droits de l''appelant (RLS de location_fixes).';

-- --- 2) Les positions d'une période, allégées ------------------------------------------
-- Pas d'allègement (step_sec) selon la longueur demandée :
--   jusqu'à 26 h (un jour, même de 25 h)  → toutes les positions (0) ;
--   jusqu'à 8 jours (une semaine)         → une par 5 minutes et par appareil (300) ;
--   jusqu'à 32 jours (un mois)            → une par 15 minutes (900) ;
--   au-delà, 92 jours au plus             → une par 45 minutes (2700).
-- Les positions demandées par le parent (on_demand) et celles d'un SOS sont TOUJOURS gardées.
-- Garde-fou : 4 000 points au plus ; `truncated` le dit (jamais atteint en usage normal :
-- 3 072 tranches au plus, et un jour à une position par minute en compte 1 440).
-- Réponse : { step_sec, truncated, devices: [uuid…], points: [ { t, lat, lng, acc, src, dev } … ] }
--   t = heure du relevé ; acc = précision en mètres (ou null) ; src = periodic | on_demand | sos ;
--   dev = rang de l'appareil dans `devices` (deux appareils ne sont jamais mêlés en un trajet).
--   Points dans l'ordre du temps.
-- Erreurs (22023) : invalid_period (bornes absentes ou inversées), period_too_long (> 92 jours).
create or replace function public.location_track(p_child_id uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql stable security invoker set search_path = ''
-- La lecture des positions demandées et SOS doit suivre l'index (voir plus bas) : un tri
-- obligerait à lire d'abord toute la période. Les tris indispensables se font quand même ;
-- leur coût estimé, lui, déclencherait la compilation à la volée (un quart de seconde
-- perdu à chaque appel, mesuré sur le banc) : elle est donc coupée ici.
set enable_sort = off
set jit = off
as $$
declare
  v_max  constant integer := 4000;
  v_step integer;
  r      record;
  -- Positions demandées et positions SOS de la période (tableaux parallèles).
  s_dev  uuid[]             := '{}';
  s_at   timestamptz[]      := '{}';
  s_lat  double precision[] := '{}';
  s_lng  double precision[] := '{}';
  s_acc  real[]             := '{}';
  s_src  text[]             := '{}';
  v_trop boolean := false;
  v_out  jsonb;
  -- Première position de chaque tranche, par appareil (tableaux parallèles).
  b_dev  uuid[]             := '{}';
  b_at   timestamptz[]      := '{}';
  b_lat  double precision[] := '{}';
  b_lng  double precision[] := '{}';
  b_acc  real[]             := '{}';
  b_src  text[]             := '{}';
  v_dev  uuid;
  v_t    timestamptz;
begin
  if p_child_id is null or p_from is null or p_to is null or p_to <= p_from then
    raise exception 'invalid_period' using errcode = '22023';
  end if;
  if p_to - p_from > interval '92 days' then
    raise exception 'period_too_long' using errcode = '22023';
  end if;
  v_step := case when p_to - p_from <= interval '26 hours' then 0
                 when p_to - p_from <= interval '8 days'   then 300
                 when p_to - p_from <= interval '32 days'  then 900
                 else 2700 end;

  if v_step > 0 then
    -- L'index (enfant, source, heure) lu à rebours donne les positions SOS, puis les positions
    -- demandées, puis les régulières : on s'arrête à la première régulière, sans lire les autres.
    for r in
      select x.device_id, x.captured_at, x.latitude, x.longitude, x.accuracy_m, x.source
        from public.location_fixes x
       where x.child_id = p_child_id and x.captured_at >= p_from and x.captured_at < p_to
       order by x.source desc, x.captured_at
       limit v_max + 1
    loop
      exit when r.source = 'periodic';
      if cardinality(s_at) >= v_max then v_trop := true; exit; end if;
      s_dev := s_dev || r.device_id;  s_at  := s_at  || r.captured_at;
      s_lat := s_lat || r.latitude;   s_lng := s_lng || r.longitude;
      s_acc := s_acc || r.accuracy_m; s_src := s_src || r.source::text;
    end loop;
  end if;

  if v_step > 0 then
    -- Période plus longue qu'un jour : la première position de chaque tranche, pour chaque appareil.
    -- On saute de position en position : « la première position à partir de cet instant », lue par
    -- l'index (appareil, heure), puis on reprend au début de la tranche suivante. Une seule ligne
    -- lue par point gardé, et aucune pour une tranche vide. La borne de fin se vérifie ICI, pas dans
    -- la requête : écrite comme un calcul, elle n'est plus une condition d'index sous la règle
    -- d'accès, et une tranche vide ferait alors lire toutes les positions suivantes (constaté sur
    -- PostgreSQL 18 : 22 millions de lignes lues pour trois mois).
    for v_dev in select d.id from public.devices d where d.child_id = p_child_id order by d.id loop
      v_t := p_from;
      loop
        select x.device_id, x.captured_at, x.latitude, x.longitude, x.accuracy_m, x.source into r
          from public.location_fixes x
         where x.device_id = v_dev and x.child_id = p_child_id and x.captured_at >= v_t
         order by x.captured_at
         limit 1;
        exit when not found or r.captured_at >= p_to;
        b_dev := b_dev || r.device_id;  b_at  := b_at  || r.captured_at;
        b_lat := b_lat || r.latitude;   b_lng := b_lng || r.longitude;
        b_acc := b_acc || r.accuracy_m; b_src := b_src || r.source::text;
        -- Début de la tranche suivante (tranches comptées depuis p_from).
        v_t := p_from + make_interval(secs => v_step * (floor(extract(epoch from (r.captured_at - p_from)) / v_step) + 1));
        exit when v_t >= p_to;
      end loop;
    end loop;
  end if;

  with choisies as (
    -- Un jour : tout (les plus récentes d'abord, jusqu'au garde-fou).
    (select x.device_id, x.captured_at, x.latitude, x.longitude, x.accuracy_m, x.source::text as source
       from public.location_fixes x
      where v_step = 0 and x.child_id = p_child_id
        and x.captured_at >= p_from and x.captured_at < p_to
      order by x.captured_at desc
      limit v_max + 1)
    union
    -- Période plus longue : la première position de chaque tranche (relevée plus haut).
    select b.device_id, b.captured_at, b.latitude, b.longitude, b.accuracy_m, b.source
      from unnest(b_dev, b_at, b_lat, b_lng, b_acc, b_src)
           as b(device_id, captured_at, latitude, longitude, accuracy_m, source)
    union
    -- Toujours gardées : positions demandées par le parent, positions d'un SOS.
    select s.device_id, s.captured_at, s.latitude, s.longitude, s.accuracy_m, s.source
      from unnest(s_dev, s_at, s_lat, s_lng, s_acc, s_src)
           as s(device_id, captured_at, latitude, longitude, accuracy_m, source)
  ),
  recentes as (
    select c.*, row_number() over (order by c.captured_at desc, c.device_id) as rang
      from choisies c
  ),
  gardees as (
    select r2.*, dense_rank() over (order by r2.device_id) - 1 as dev
      from recentes r2
     where r2.rang <= v_max
  )
  select jsonb_build_object(
           'step_sec', v_step,
           'truncated', v_trop or (select count(*) > v_max from recentes),
           'devices', coalesce((select jsonb_agg(u.device_id order by u.dev)
                                  from (select distinct g.device_id, g.dev from gardees g) u), '[]'::jsonb),
           'points', coalesce((select jsonb_agg(jsonb_build_object(
                                  't', g.captured_at, 'lat', g.latitude, 'lng', g.longitude,
                                  'acc', g.accuracy_m, 'src', g.source, 'dev', g.dev)
                                order by g.captured_at, g.device_id)
                                 from gardees g), '[]'::jsonb))
    into v_out;
  return v_out;
end;
$$;
revoke execute on function public.location_track(uuid, timestamptz, timestamptz) from public, anon;
grant  execute on function public.location_track(uuid, timestamptz, timestamptz) to authenticated;
comment on function public.location_track(uuid, timestamptz, timestamptz) is
  'Positions d''une période (92 jours au plus), allégées selon sa longueur ; positions demandées et SOS toujours gardées. Droits de l''appelant (RLS de location_fixes).';
