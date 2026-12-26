-- =============================================================================
-- LOT 38 — Textes légaux du 2026-12-26 : ils décrivent le détail des appels.
--
-- À APPLIQUER AVANT DE PUBLIER LA CONSOLE qui affiche ces textes
-- (LEGAL_VERSION, apps/parent-web/src/lib/legal.ts) : le serveur ne reconnaît pas
-- une attestation plus récente que sa propre version, et un enfant ajouté entre
-- les deux ne pourrait pas être appairé (« attestation_required »).
--
-- CE QUI CHANGE : la seule version EN VIGUEUR. Elle devient égale à
-- app.legal_calls_version() (0097) : la demande d'un parent et l'accord de l'enfant
-- pour ses appels deviennent possibles, une fois ces textes confirmés.
--
-- CE QUI NE CHANGE PAS : une attestation plus ancienne garde tout ce qu'elle ouvrait.
--   app.legal_base_version()      2026-12-09  appairage, SOS, notifications, SMS ;
--   app.legal_callmebot_version() 2026-12-11  alerte d'un SOS par CallMeBot ;
--   app.legal_telegram_version()  2026-12-12  alerte d'un SOS par Telegram.
-- Ne JAMAIS les monter ici : ces alertes s'arrêteraient jusqu'à ce qu'un parent
-- confirme les nouveaux textes.
--
-- IDEMPOTENT. Dépend de 0085, 0087 et 0097.
-- =============================================================================
create or replace function app.legal_version()
returns text
language sql immutable set search_path = ''
as $$ select '2026-12-26'::text; $$;
revoke execute on function app.legal_version() from public, anon;
grant  execute on function app.legal_version() to authenticated;
