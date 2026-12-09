-- =============================================================================
-- LOT 20 — SOS enrichi : EXPORT RGPD de l'enfant complété (messages et photos de
-- ses SOS, numéro de son téléphone, envois SMS / WhatsApp de ses SOS).
--
-- public.export_child_data appartient au lot « conformité » (0022, redéfinie par le
-- LOT 15 en 0051). Ce lot ne recopie PAS son corps (il écraserait une version plus
-- récente) : la fonction en place est RENOMMÉE public.export_child_data_core, et
-- public.export_child_data devient une enveloppe qui l'appelle (vérification de
-- l'autorité parentale et journalisation comprises) puis ajoute les sections
-- sos_notes, sos_photos, child_phones et sos_relay. Marche avec ou sans le LOT 15.
--
-- Ré-exécutable : si un lot ultérieur redéfinit public.export_child_data (l'enveloppe
-- disparaît), rejouer ce fichier ré-enveloppe la NOUVELLE version.
-- L'effacement RGPD est couvert par les cascades (0070–0073) : rien à ajouter.
-- ADDITIF, IDEMPOTENT. Dépend de 0070–0073.
-- =============================================================================

-- Envois SMS / WhatsApp des SOS de l'enfant (type, canal, état, dates ; jamais de
-- numéro). Table privée : lecture par une fonction qui vérifie l'autorité parentale.
create or replace function app.sos_relay_export_child(p_child uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'sos_id', o.sos_id, 'kind', o.kind, 'channel', o.channel, 'status', o.status,
           'created_at', o.created_at, 'sent_at', o.sent_at) order by o.created_at), '[]'::jsonb)
    from app.sos_relay_outbox o
    join public.sos_events s on s.id = o.sos_id
   where s.child_id = p_child and app.is_parent_of(s.family_id);
$$;
revoke execute on function app.sos_relay_export_child(uuid) from public, anon;
grant execute on function app.sos_relay_export_child(uuid) to authenticated;

-- Sections ajoutées à l'export (SECURITY INVOKER : les règles d'accès de l'appelant s'appliquent).
create or replace function app.sos_extras_export_child(p_child uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'sos_notes',    (select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at), '[]'::jsonb)
                       from public.sos_notes t where t.child_id = p_child),
    -- Métadonnées des photos (les fichiers se téléchargent depuis la fiche du SOS,
    -- liens signés ; effacés 30 jours après le SOS).
    'sos_photos',   (select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at), '[]'::jsonb)
                       from public.sos_photos t where t.child_id = p_child),
    'child_phones', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
                       from public.child_phones t where t.child_id = p_child),
    'sos_relay',    app.sos_relay_export_child(p_child));
$$;
revoke execute on function app.sos_extras_export_child(uuid) from public, anon;
grant execute on function app.sos_extras_export_child(uuid) to authenticated;

do $$
declare v_src text;
begin
  select p.prosrc into v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'export_child_data'
     and pg_get_function_identity_arguments(p.oid) = 'p_child_id uuid';
  if v_src is null then
    raise notice 'public.export_child_data absente : export non complété';
    return;
  end if;
  -- Déjà enveloppée : rien à faire.
  if v_src like '%export_child_data_core%' then return; end if;
  -- Version (re)définie depuis : elle devient le cœur, l'ancien cœur part.
  drop function if exists public.export_child_data_core(uuid);
  alter function public.export_child_data(uuid) rename to export_child_data_core;
end $$;

do $$
begin
  if to_regprocedure('public.export_child_data_core(uuid)') is null then return; end if;
  execute $f$
    create or replace function public.export_child_data(p_child_id uuid)
    returns jsonb
    language plpgsql security invoker set search_path = ''
    as $b$
    begin
      -- Sections de premier niveau (l'export lisible de la console les affiche).
      return public.export_child_data_core(p_child_id) || app.sos_extras_export_child(p_child_id);
    end;
    $b$;
  $f$;
  revoke execute on function public.export_child_data(uuid) from public, anon;
  grant execute on function public.export_child_data(uuid) to authenticated;
  revoke execute on function public.export_child_data_core(uuid) from public, anon;
  grant execute on function public.export_child_data_core(uuid) to authenticated;
end $$;
