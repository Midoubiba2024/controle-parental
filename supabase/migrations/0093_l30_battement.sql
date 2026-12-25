-- =============================================================================
-- LOT 30 (2/3) — Battement de la console, et appli enfant qui connaît le mode direct.
--
--   1. public.device_direct_ack(p_device) : l'appli enfant DÉCLARE qu'elle sait lire le
--      temps restant du mode direct (0092), une seule fois par appairage et par version
--      de l'appli — même principe que public.device_location_ack (0061). La console peut
--      ainsi dire « appli enfant trop ancienne pour le mode direct » sans le deviner : ni
--      d'après un numéro de version, ni parce qu'aucun relevé n'arrive (le téléphone peut
--      dormir, être éteint ou sans réseau). Une appli plus ancienne n'appelle rien : la
--      colonne device_report_state.direct_ack_at reste vide. Elle est lisible par les
--      parents de la famille et par le téléphone de l'enfant (0060), et déjà dans
--      l'export RGPD (0061, to_jsonb).
--   2. public.parent_watch_beat(p_child, p_fast) : battement envoyé par la console
--      toutes les 30 s tant que sa page est visible. La durée de validité (90 s) est
--      fixée par le SERVEUR, jamais par la console : page fermée, cachée ou plantée,
--      l'échéance passe toute seule. p_fast : page « Règles d'accès » ouverte (commandes
--      rapides). Réponse : durée de validité, heure du serveur, et pour chaque téléphone
--      actif de l'enfant : son dernier relevé réussi (la console relit ses données quand
--      il change), son dernier signal et sa déclaration (1), lus au même instant.
--
-- ADDITIF, IDEMPOTENT. Dépend de 0045 (app.assert_adult), 0060 et 0092.
-- =============================================================================

alter table public.device_report_state add column if not exists direct_ack_at timestamptz;
comment on column public.device_report_state.direct_ack_at is
  'LOT30 : dernière fois que l''appli enfant a déclaré connaître le mode direct (une fois par appairage et par version). Vide : appli plus ancienne.';

create or replace function public.device_direct_ack(p_device uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_dev public.devices;
begin
  if p_device is null or not app.device_belongs_to_current_child(p_device) then
    raise exception 'direct : appareil inconnu ou retiré' using errcode = '42501';
  end if;
  select * into v_dev from public.devices d where d.id = p_device;
  insert into public.device_report_state as s (device_id, family_id, child_id, direct_ack_at)
  values (p_device, v_dev.family_id, v_dev.child_id, now())
  on conflict (device_id) do update set
    direct_ack_at = excluded.direct_ack_at,
    updated_at = now();
  return jsonb_build_object('direct_ack_at', now());
end;
$$;
revoke execute on function public.device_direct_ack(uuid) from public, anon;
grant  execute on function public.device_direct_ack(uuid) to authenticated;

comment on function public.device_direct_ack(uuid) is
  'LOT30 : l''appli enfant déclare qu''elle sait lire le temps restant du mode direct (une fois par appairage et par version).';

-- --- Battement de la console ------------------------------------------------------
--   28000 / 42501 : appelant sans compte adulte, ou double authentification attendue ;
--   42501 : enfant inconnu ou d'une autre famille (même réponse : rien n'est révélé).
create or replace function public.parent_watch_beat(p_child uuid, p_fast boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_family uuid;
  v_until  timestamptz := now() + app.parent_watch_validity();
begin
  perform app.assert_adult();
  select c.family_id into v_family from public.children c where c.id = p_child;
  if v_family is null or not app.is_parent_of(v_family) then
    raise exception 'direct : enfant inconnu' using errcode = '42501';
  end if;

  -- Un battement sans mode rapide ne raccourcit pas celui d'un autre parent, ou d'un
  -- autre onglet, resté sur « Règles d'accès » : il s'arrête à sa propre échéance.
  insert into app.parent_watch as w (child_id, live_until, fast_until)
  values (p_child, v_until, case when p_fast then v_until end)
  on conflict (child_id) do update
    set live_until = excluded.live_until,
        fast_until = coalesce(excluded.fast_until, w.fast_until);

  return jsonb_build_object(
    'valid_ms',   floor(1000 * extract(epoch from app.parent_watch_validity()))::integer,
    'server_now', now(),
    'devices', (
      select coalesce(jsonb_agg(jsonb_build_object(
                                  'device_id', d.id,
                                  'last_report_at', s.last_report_at,
                                  'last_seen_at', d.last_seen_at,
                                  'direct_ack_at', s.direct_ack_at)
                                order by d.created_at, d.id), '[]'::jsonb)
        from public.devices d
        left join public.device_report_state s on s.device_id = d.id
       where d.child_id = p_child and d.revoked_at is null)
  );
end;
$$;
revoke execute on function public.parent_watch_beat(uuid, boolean) from public, anon;
grant  execute on function public.parent_watch_beat(uuid, boolean) to authenticated;

comment on function public.parent_watch_beat(uuid, boolean) is
  'LOT30 : la console d''un parent est ouverte sur cet enfant (battement toutes les 30 s, valable 90 s). p_fast : page « Règles d''accès », commandes rapides. Rend l''heure du serveur et, pour chaque téléphone actif, le dernier relevé réussi, le dernier signal et la déclaration de son appli (direct_ack_at).';
