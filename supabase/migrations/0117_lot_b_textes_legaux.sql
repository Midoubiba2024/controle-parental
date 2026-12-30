-- =============================================================================
-- Lot B (B0) — Textes légaux du 2026-12-29 : version unique couvrant tout le Lot B
-- (réveil silencieux Web Push, numéros entiers des appels avec nouvel accord de
-- l'enfant, pièces jointes dans la messagerie interne, adresse exacte IGN à la
-- demande et positions 90 j par défaut, alerte 60 min réseaux sociaux / vidéo,
-- messages 90 j et nettoyage automatique par semaine au-delà de 80 %).
--
-- ORDRE DE MISE EN SERVICE IMPÉRATIF (DECISIONS-PROCHAINE-VERSION.md §8) :
--   1. Appliquer d'abord 0113, 0114, 0115 et 0116 (additives, sans effet sur v471).
--   2. Publier et attendre l'installation de la nouvelle application enfant Lot B.
--   3. Appliquer CETTE migration (0117) et publier l'application parent le même jour.
--   4. Le parent confirme une seule fois les textes, puis l'enfant donne son accord.
--
-- CE QUI NE CHANGE PAS :
--   app.legal_base_version()      2026-12-09  appairage, SOS, notifications, SMS ;
--   app.legal_callmebot_version() 2026-12-11  alerte d'un SOS par CallMeBot ;
--   app.legal_telegram_version()  2026-12-12  alerte d'un SOS par Telegram.
--
-- IDEMPOTENT. Dépend de 0097, 0098, 0113, 0114, 0115 et 0116.
-- =============================================================================
create or replace function app.legal_version()
returns text
language sql immutable set search_path = ''
as $$ select '2026-12-29'::text; $$;
revoke execute on function app.legal_version() from public, anon;
grant  execute on function app.legal_version() to authenticated;

create or replace function app.legal_calls_version()
returns text
language sql immutable set search_path = ''
as $$ select '2026-12-29'::text; $$;
revoke execute on function app.legal_calls_version() from public, anon;
grant  execute on function app.legal_calls_version() to authenticated;
