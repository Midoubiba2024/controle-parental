-- =============================================================================
-- Jauge de la base (relecture des observations du 27/12/2026).
--
-- La base de l'offre gratuite de l'hébergeur est limitée en taille. Les positions gardées
-- 90 jours, les photos jointes à un SOS et le journal des sites la remplissent peu à peu ;
-- pleine, elle peut refuser d'enregistrer, y compris un SOS. Rien ne le montrait au parent.
--
-- public.database_usage(p_family) : LECTURE SEULE, réservée aux adultes de la famille.
--   - database_bytes : taille de TOUTES les bases du serveur, comptée comme l'hébergeur la
--     compte (somme de pg_database_size). C'est un total : il ne dit rien de personne ;
--   - limit_bytes    : la limite de l'offre (app.database_limit_bytes, une constante) ;
--   - family         : part de CETTE famille dans les quatre grosses tables (positions,
--     photos des SOS, journal des sites, messages), index compris. Rien d'une autre
--     famille : sans ligne à soi, la part est 0, quoi que les autres aient enregistré.
-- Rien de nouveau n'est relevé ni conservé : la fonction mesure ce qui existe déjà.
-- Pas de table : aucune politique RLS à ajouter. ADDITIF, ré-exécutable.
-- =============================================================================

-- La limite : 500 Mo (500 × 1024 × 1024 octets), taille de base comprise dans l'offre
-- gratuite de l'hébergeur, relevée le 27/12/2026. Une CONSTANTE, pas une promesse :
-- l'hébergeur peut la changer. Si l'offre change, une migration remplace cette fonction.
create or replace function app.database_limit_bytes()
returns bigint
language sql immutable set search_path = ''
as $$ select 524288000::bigint; $$;
revoke execute on function app.database_limit_bytes() from public, anon, authenticated;
comment on function app.database_limit_bytes() is
  'Limite de taille de la base (offre gratuite de l''hébergeur, relevée le 27/12/2026) : un repère, pas une garantie.';

create or replace function public.database_usage(p_family uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_total      bigint;
  v_locations  bigint;
  v_photos     bigint;
  v_web        bigint;
  v_messages   bigint;
begin
  if p_family is null or not app.is_parent_of(p_family) then
    raise exception 'place sur le serveur : réservée aux adultes de la famille' using errcode = '42501';
  end if;

  -- Comme l'hébergeur : toutes les bases. Une base illisible pour ce rôle est laissée de
  -- côté plutôt que de faire échouer la lecture.
  select coalesce(sum(pg_catalog.pg_database_size(d.oid)), 0)::bigint into v_total
    from pg_catalog.pg_database d
   where pg_catalog.has_database_privilege(d.oid, 'CONNECT')
      or pg_catalog.pg_has_role('pg_read_all_stats', 'MEMBER');

  -- Part de la famille = place de la table (données et index) × ses lignes / toutes les lignes.
  select coalesce(round(pg_catalog.pg_total_relation_size('public.location_fixes'::pg_catalog.regclass)::numeric
           * count(*) filter (where l.family_id = p_family) / nullif(count(*), 0)), 0)::bigint
    into v_locations from public.location_fixes l;
  select coalesce(round(pg_catalog.pg_total_relation_size('public.domain_events'::pg_catalog.regclass)::numeric
           * count(*) filter (where e.family_id = p_family) / nullif(count(*), 0)), 0)::bigint
    into v_web from public.domain_events e;
  select coalesce(round(pg_catalog.pg_total_relation_size('public.messages'::pg_catalog.regclass)::numeric
           * count(*) filter (where m.family_id = p_family) / nullif(count(*), 0)), 0)::bigint
    into v_messages from public.messages m;
  -- Photos : la fiche (public.sos_photos) et l'image (app.sos_photo_blobs), au prorata du poids des images.
  select coalesce(round((pg_catalog.pg_total_relation_size('public.sos_photos'::pg_catalog.regclass)
                       + pg_catalog.pg_total_relation_size('app.sos_photo_blobs'::pg_catalog.regclass))::numeric
           * coalesce(sum(p.bytes) filter (where p.family_id = p_family), 0) / nullif(sum(p.bytes), 0)), 0)::bigint
    into v_photos from public.sos_photos p;

  return jsonb_build_object(
    'database_bytes', v_total,
    'limit_bytes', app.database_limit_bytes(),
    'family', jsonb_build_object(
      'locations', v_locations, 'sos_photos', v_photos, 'web', v_web, 'messages', v_messages),
    'measured_at', now());
end;
$$;
revoke execute on function public.database_usage(uuid) from public, anon;
grant  execute on function public.database_usage(uuid) to authenticated;
comment on function public.database_usage(uuid) is
  'Place utilisée sur le serveur (toutes les bases, comme la compte l''hébergeur), limite de l''offre, et part de la famille dans les grosses tables. Adultes de la famille seulement ; lecture seule.';
