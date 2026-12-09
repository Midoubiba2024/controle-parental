-- =============================================================================
-- LOT 20 — SOS enrichi : EXPORT RGPD de l'enfant (registre des parties d'export).
--
-- Décision d'architecture (orchestrateur, 9 décembre 2026) : plusieurs lots
-- redéfinissaient public.export_child_data EN ENTIER, et la dernière appliquée
-- effaçait les clés des autres. Le LOT 17 (0061) pose le registre
-- app.rgpd_export_parts (key, fn, note) et la DERNIÈRE redéfinition de
-- export_child_data, qui ajoute une clé par ligne du registre.
--
-- Ce fichier NE redéfinit PAS export_child_data. Il crée une fonction par clé :
--   sos_notes     messages joints par l'enfant à ses SOS ;
--   sos_photos    photos jointes à ses SOS : métadonnées et image (base64), gardées
--                 en base (jamais d'URL), effacées à 30 jours ;
--   child_phones  numéro de son téléphone (bouton « Appeler <prénom> ») ;
--   sos_relay     SMS / WhatsApp envoyés aux parents pour ses SOS (type, canal,
--                 état, dates — jamais un numéro de parent) ;
-- puis les inscrit au registre s'il existe (sinon : message ; à rejouer après 0061).
--
-- L'effacement RGPD : cascades SQL (0070–0073), image des photos comprise (0073).
-- Textes légaux : nouvelle version (app.legal_version), voir la fin du fichier.
-- ADDITIF, IDEMPOTENT. Dépend de 0070–0073 (et de 0061 pour l'inscription).
-- =============================================================================

-- Anciennes versions locales de ce fichier (enveloppe) : plus utilisées.
drop function if exists app.sos_extras_export_child(uuid);
drop function if exists public.export_child_data_core(uuid);

-- --- Une fonction par clé (SECURITY INVOKER : règles d'accès de l'appelant) --------
create or replace function app.export_sos_notes(p_child uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at), '[]'::jsonb)
    from public.sos_notes t where t.child_id = p_child;
$$;

-- Photos : métadonnées + image (base64), gardée en base (0073). Image PRIVÉE : lue
-- par une fonction qui vérifie l'autorité parentale.
create or replace function app.sos_photos_export_full(p_child uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'sos_id', t.sos_id, 'created_at', t.created_at, 'bytes', t.bytes,
           'width', t.width, 'height', t.height, 'jpeg_base64', encode(b.jpeg, 'base64'))
         order by t.created_at), '[]'::jsonb)
    from public.sos_photos t
    join app.sos_photo_blobs b on b.photo_id = t.id
   where t.child_id = p_child and app.is_parent_of(t.family_id) and not app.jwt_is_anonymous();
$$;
revoke execute on function app.sos_photos_export_full(uuid) from public, anon;
grant execute on function app.sos_photos_export_full(uuid) to authenticated;

create or replace function app.export_sos_photos(p_child uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select app.sos_photos_export_full(p_child);
$$;

create or replace function app.export_child_phones(p_child uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
    from public.child_phones t where t.child_id = p_child;
$$;

-- File d'envoi PRIVÉE : lue par une fonction qui vérifie l'autorité parentale.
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

create or replace function app.export_sos_relay(p_child uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select app.sos_relay_export_child(p_child);
$$;

do $$
declare f text;
begin
  foreach f in array array['app.export_sos_notes(uuid)', 'app.export_sos_photos(uuid)',
                           'app.export_child_phones(uuid)', 'app.export_sos_relay(uuid)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- --- Inscription au registre du LOT 17 (0061, appliquée avant) ---------------------
-- Inconditionnelle : sans le registre, la migration échoue (ordre 0061 → 0074).
-- Le contrôle de 0061 vérifie chaque fonction à l'inscription (STABLE, SECURITY
-- INVOKER, (uuid) → jsonb, clé hors rubriques de base). app.relay_attempts n'est pas
-- exporté : aucune donnée de l'enfant (empreinte de numéro, compte parent, 24 h).
insert into app.rgpd_export_parts (key, fn, note) values
  ('sos_notes',    'app.export_sos_notes',    'LOT 20 : messages joints par l''enfant à ses SOS.'),
  ('sos_photos',   'app.export_sos_photos',   'LOT 20 : photos jointes à ses SOS (métadonnées et image en base64 ; effacées à 30 jours).'),
  ('child_phones', 'app.export_child_phones', 'LOT 20 : numéro du téléphone de l''enfant (bouton « Appeler »).'),
  ('sos_relay',    'app.export_sos_relay',    'LOT 20 : SMS / WhatsApp envoyés aux parents pour ses SOS (sans numéro de parent).')
on conflict (key) do update set fn = excluded.fn, note = excluded.note;

-- --- Textes légaux : nouvelle version (photos du SOS, SMS / WhatsApp, numéros) -----
-- Même date que LEGAL_VERSION (apps/parent-web/src/lib/legal.ts) : l'attestation du
-- parent et l'accord de l'enfant sont redemandés sur la nouvelle version.
create or replace function app.legal_version()
returns text
language sql immutable set search_path = ''
as $$ select '2026-12-09'::text; $$;
revoke execute on function app.legal_version() from public, anon;
grant  execute on function app.legal_version() to authenticated;

-- Attestation du parent : exigée sur les textes EN VIGUEUR (LOT 15, 0048, ne
-- regardait pas la version : une famille attestée sur une version antérieure
-- n'était jamais invitée à relire les nouveaux textes). Effets :
--   - nouveaux codes d'appairage refusés tant que le parent n'a pas ré-attesté
--     (déclencheur de 0048) ; les appareils DÉJÀ appairés continuent de fonctionner ;
--   - SMS / WhatsApp d'un SOS seulement pour un enfant attesté en version courante
--     (app.relay_enqueue) ; activation des canaux refusée sinon (terms_required) ;
--   - la console réaffiche l'encadré d'attestation (attestedChildIds filtre la version).
create or replace function app.has_parental_attestation(p_child uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.consents c
                 where c.child_id = p_child and c.purpose = 'parental_authority'
                   and c.basis = 'parental_authority' and c.granted
                   and c.version = app.legal_version())
     and exists (select 1 from public.consents c
                 where c.child_id = p_child and c.purpose = 'child_informed'
                   and c.basis = 'parental_authority' and c.granted
                   and c.version = app.legal_version());
$$;
revoke execute on function app.has_parental_attestation(uuid) from public, anon;
grant  execute on function app.has_parental_attestation(uuid) to authenticated;

-- --- Compatibilité LOT 15 : règles posées sur toutes les tables publiques ---------
do $$
begin
  if to_regprocedure('app.apply_mfa_policies()') is not null then perform app.apply_mfa_policies(); end if;
  if to_regprocedure('app.apply_family_guards()') is not null then perform app.apply_family_guards(); end if;
end $$;
