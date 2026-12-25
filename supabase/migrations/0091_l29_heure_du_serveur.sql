-- =============================================================================
-- LOT 29 (2/2) — Heure du serveur pour la console du parent.
--
--   public.server_now() : renvoie now(), rien d'autre (aucune table lue ni écrite).
--   La console mesure ainsi l'écart entre l'horloge de l'appareil du parent et celle du
--   serveur, puis corrige ses calculs (« en attente depuis… », fin d'une pause minutée,
--   sonnerie en cours, dernier signal) : un ordinateur mal réglé ne fausse plus l'état
--   affiché. Tant que cette migration n'est pas appliquée, la console garde l'horloge
--   de l'appareil, comme avant.
--
-- Réservée aux comptes connectés. ADDITIF et IDEMPOTENT.
-- =============================================================================

create or replace function public.server_now()
returns timestamptz
language sql stable set search_path = ''
as $$ select now() $$;

revoke execute on function public.server_now() from public, anon;
grant execute on function public.server_now() to authenticated;

comment on function public.server_now() is
  'LOT 29 : heure du serveur, pour que la console corrige l''horloge de l''appareil du parent. Aucune écriture.';
