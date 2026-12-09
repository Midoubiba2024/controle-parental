-- =============================================================================
-- LOT 21 — Conformité côté enfant : décalage de l'heure du téléphone (défaut S19.1).
--
-- Quand l'heure du téléphone change, Android re-date tout l'historique d'usage ;
-- l'application enfant (ClockRebase) exclut alors par prudence le temps d'écran qui
-- pourrait venir d'avant l'appairage ou d'une coupure. Le PARENT doit le savoir : le
-- relevé d'état porte le décalage NET de l'heure depuis l'appairage, en minutes, dès
-- qu'il est important (5 minutes ou plus). Aucune donnée de contenu.
--
-- Idempotente. Rétrocompatible : un téléphone plus ancien n'envoie pas la colonne ;
-- un téléphone récent face à un serveur sans elle la retire et renvoie la ligne.
-- =============================================================================

alter table public.device_status
  add column if not exists clock_shift_minutes integer;

do $$ begin
  alter table public.device_status
    add constraint device_status_clock_shift_bounded
    check (clock_shift_minutes is null or clock_shift_minutes between -5256000 and 5256000);
exception when duplicate_object then null; end $$;

comment on column public.device_status.clock_shift_minutes is
  'LOT21 : décalage NET de l''heure du téléphone depuis l''appairage (minutes, signé), envoyé seulement s''il atteint 5 minutes. Le temps d''écran de la période concernée est alors exclu par prudence (invariant : rien d''avant l''appairage ni d''une coupure). NULL = décalage faible ou ancien client.';
