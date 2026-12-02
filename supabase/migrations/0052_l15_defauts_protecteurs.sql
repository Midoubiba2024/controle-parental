-- =============================================================================
-- LOT 15 (8/8) — Réglages protecteurs par défaut (fonction K5).
--
-- CONTEXTE : sans ligne `location_settings`, l'appli enfant appliquait ses
-- propres valeurs — position « à la demande » ACTIVE et alertes de zones
-- ACTIVES — sans que le parent l'ait choisi. Et les valeurs par défaut de la
-- table allaient dans le même sens.
--
-- CE FICHIER :
--   1. Valeurs par défaut de la table : partage de position DÉSACTIVÉ, mode
--      « off », alertes de zones désactivées.
--   2. Tout NOUVEL enfant reçoit aussitôt une ligne explicite avec ces valeurs :
--      l'appli n'applique plus jamais ses propres valeurs par défaut. Le parent
--      choisit ensuite (assistant de création, page Localisation).
--   3. FAMILLES EXISTANTES — rien ne change pour elles : chaque enfant déjà créé
--      et SANS ligne reçoit une ligne qui reprend exactement ce que son appareil
--      appliquait jusqu'ici (à la demande, alertes de zones actives). Le réglage
--      implicite devient visible et modifiable ; il n'est ni élargi ni coupé.
--   4. Cohérence des deux colonnes : la console choisit un MODE (dont « off ») ;
--      `enabled` suit désormais le mode, pour qu'aucun écran ne laisse un mode
--      actif avec un interrupteur éteint (ou l'inverse).
--   5. La règle restrictive de double authentification (0045) est reposée sur
--      toutes les tables publiques, y compris celles créées depuis.
--
-- ADDITIF, IDEMPOTENT (rejouée, l'étape 3 ne trouve plus aucun enfant sans ligne).
-- =============================================================================

-- 4) d'abord : cohérence enabled / mode (utilisée par les insertions ci-dessous).
create or replace function app.location_settings_normalize()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.mode = 'off' then
    new.enabled := false;
  elsif tg_op = 'INSERT' or new.mode is distinct from old.mode then
    -- Un mode actif vient d'être choisi : l'interrupteur suit, sauf demande
    -- explicite contraire dans la même écriture (enabled passé de vrai à faux).
    if tg_op = 'INSERT' or not (old.enabled and not new.enabled) then
      new.enabled := true;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function app.location_settings_normalize() from public, anon;

drop trigger if exists trg_location_settings_normalize on public.location_settings;
create trigger trg_location_settings_normalize
  before insert or update on public.location_settings
  for each row execute function app.location_settings_normalize();

-- 3) Enfants existants sans ligne : on écrit ce que l'appareil appliquait déjà.
--    (Avant le changement des valeurs par défaut et avant le déclencheur du 2.)
--    Une note au parent (child_notices « location_review ») lui demande de vérifier
--    ce réglage, qu'il n'avait pas choisi (revue de conformité LOT 15).
--    UNE SEULE FOIS (marqueur app.lot15_markers) : rejouer la migration ne doit pas
--    réactiver la position d'un enfant dont la ligne aurait été supprimée depuis.
create table if not exists app.lot15_markers (
  name        text primary key,
  applied_at  timestamptz not null default now()
);
alter table app.lot15_markers enable row level security;
revoke all on table app.lot15_markers from public, anon, authenticated;

do $$
begin
  if exists (select 1 from app.lot15_markers where name = 'location_backfill') then
    return;
  end if;
  with created as (
    insert into public.location_settings (family_id, child_id, enabled, mode, geofence_alerts_enabled)
    select c.family_id, c.id, true, 'on_demand', true
    from public.children c
    where c.supervision_ended_at is null
      and not exists (select 1 from public.location_settings ls where ls.child_id = c.id)
    on conflict (child_id) do nothing
    returning family_id, child_id
  )
  insert into public.child_notices (family_id, child_id, kind, dedupe_key, payload)
  select family_id, child_id, 'location_review', '', jsonb_build_object('mode', 'on_demand', 'geofence_alerts', true)
  from created
  on conflict (child_id, kind, dedupe_key) do nothing;
  insert into app.lot15_markers (name) values ('location_backfill');
end $$;

-- 0 bis) Réglages sensibles activés AVANT le LOT 15 : mis en cohérence UNE fois.
--    Les gardes du LOT 15 refusent le journal complet des sites et l'analyse de
--    bien-être pour un jeune enfant, mais ne touchent pas aux réglages déjà
--    actifs : la promesse « jamais avant 11 ans » serait fausse, et la moindre
--    sauvegarde de la page Filtrage échouerait avec un message incompréhensible.
--      * jeune enfant ou supervision terminée : journal complet et analyse
--        coupés, tracé (audit système + retrait d'accord), note au parent ;
--      * toute fonction sensible active SANS accord inscrit → accord « legacy »
--        (granted, auteur et texte inconnus : version 'legacy') pour que le
--        registre dise vrai ; réglages inchangés hors des cas ci-dessus.
--    Tranche d'âge EFFECTIVE (d'après la date de naissance), 18 ans = terminé.
--    Rejouer la migration ne refait rien (marqueur app.lot15_markers).
create or replace function app.reconcile_sensitive_settings()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r        record;
  v_off    integer := 0;
  v_legacy integer := 0;
  v_fields text[];
  v_n      integer;
begin
  for r in
    select c.id, c.family_id,
           -- Tranche EFFECTIVE d'après la date de naissance : la tranche stockée
           -- n'est recalculée qu'à la première passe quotidienne.
           case when c.birth_date is null then c.age_profile::text
                else app.age_profile_for(c.birth_date)::text end as profile,
           c.supervision_ended_at is not null
             or (c.birth_date is not null and app.age_years(c.birth_date) >= 18) as ended,
           coalesce(fp.log_allowed, false) as log_on, coalesce(ss.analysis_enabled, false) as wb_on,
           coalesce(ls.enabled, false) and ls.mode::text = 'periodic' as periodic_on
    from public.children c
    left join public.filter_policy fp on fp.child_id = c.id
    left join public.safety_settings ss on ss.child_id = c.id
    left join public.location_settings ls on ls.child_id = c.id
  loop
    -- Registre : toute fonction sensible active SANS accord inscrit reçoit un
    -- accord « legacy » (réglage antérieur, auteur et texte inconnus), y compris
    -- celle qui va être coupée juste après (sinon un « retrait » sans accord).
    -- Le suivi régulier de la position est permis à tout âge.
    -- Daté juste AVANT la passe : il représente un réglage antérieur, et le retrait
    -- éventuel (même transaction, même now()) doit toujours venir après lui.
    insert into public.consents (family_id, child_id, purpose, basis, granted, granted_by, version, source, created_at)
    select r.family_id, r.id, p.purpose, 'parental_authority', true, null, 'legacy', 'legacy', now() - interval '1 millisecond'
    from (values ('full_web_history', r.log_on), ('wellbeing_analysis', r.wb_on),
                 ('location_tracking', r.periodic_on and not r.ended)) p(purpose, active)
    where p.active
      and not exists (select 1 from public.consents k where k.child_id = r.id and k.purpose = p.purpose);
    get diagnostics v_n = row_count;
    v_legacy := v_legacy + v_n;

    if r.profile = 'young_child' or r.ended then
      v_fields := array[]::text[];
      if r.log_on then
        update public.filter_policy set log_allowed = false where child_id = r.id;
        v_fields := array_append(v_fields, 'log_allowed');
      end if;
      if r.wb_on then
        update public.safety_settings set analysis_enabled = false where child_id = r.id;
        v_fields := array_append(v_fields, 'analysis_enabled');
      end if;
      if cardinality(v_fields) > 0 then
        v_off := v_off + 1;
        perform app.audit_system(r.family_id, 'child.sensitive_reconciled', r.id, 'children', r.id,
                                 jsonb_build_object('fields', to_jsonb(v_fields), 'reason', case when r.ended then 'ended' else 'young_child' end));
        insert into public.child_notices (family_id, child_id, kind, dedupe_key, payload)
        values (r.family_id, r.id, 'settings_reconciled', 'lot15', jsonb_build_object('fields', to_jsonb(v_fields)))
        on conflict (child_id, kind, dedupe_key) do nothing;
      end if;
    end if;
  end loop;
  return jsonb_build_object('children_reconciled', v_off, 'legacy_consents', v_legacy);
end;
$$;
revoke execute on function app.reconcile_sensitive_settings() from public, anon, authenticated;

create or replace function app.lot15_reconcile_once()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  if exists (select 1 from app.lot15_markers where name = 'sensitive_reconcile') then
    return jsonb_build_object('skipped', true);
  end if;
  v := app.reconcile_sensitive_settings();
  insert into app.lot15_markers (name) values ('sensitive_reconcile');
  return v;
end;
$$;
revoke execute on function app.lot15_reconcile_once() from public, anon, authenticated;

select app.lot15_reconcile_once();

-- 1) Valeurs par défaut protectrices.
alter table public.location_settings alter column enabled set default false;
alter table public.location_settings alter column mode set default 'off';
alter table public.location_settings alter column geofence_alerts_enabled set default false;

-- La ligne de réglages de position ne se SUPPRIME plus côté client (revue LOT 14 ×
-- LOT 15) : sans ligne, l'appareil (LocationRepository) et l'alerte de zones du
-- LOT 14 (0041, coalesce(…, true)) reviennent à des valeurs PERMISSIVES (position
-- à la demande, zones actives). La console ne la supprime jamais ; elle la met à
-- jour. Effacement d'un enfant ou d'une famille : cascade (inchangé).
drop policy if exists location_settings_delete on public.location_settings;

comment on column public.location_settings.enabled is
  'LOT15 : suit le mode (false quand mode = off). Défaut : false — la position n''est partagée que si un parent l''a choisi.';

-- 2) Ligne explicite pour tout nouvel enfant.
create or replace function app.children_default_settings()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.location_settings (family_id, child_id, enabled, mode, geofence_alerts_enabled)
  values (new.family_id, new.id, false, 'off', false)
  on conflict (child_id) do nothing;
  return new;
end;
$$;
revoke execute on function app.children_default_settings() from public, anon, authenticated;

drop trigger if exists trg_children_default_settings on public.children;
create trigger trg_children_default_settings
  after insert on public.children
  for each row execute function app.children_default_settings();

-- 4 bis) Cloisonnement entre enfants d'une même famille. Les règles de 0001
--    (« visibilité mutuelle », is_member_of) laissaient l'appareil d'un enfant lire
--    le profil de ses frères et sœurs (prénom, DATE DE NAISSANCE) et leurs
--    appareils, contrairement à la politique de confidentialité (« l'enfant voit
--    ses propres données »). L'application enfant ne lit que SA ligne (children
--    par id, devices par id). Adultes : inchangé. Appareil : seulement son enfant
--    et les appareils de cet enfant, et seulement tant qu'il est membre de la
--    famille (un appareil dont l'appartenance a été retirée ne voit plus rien).
alter policy children_select on public.children
  using (app.is_parent_of(family_id)
         or (id = app.current_child_id() and app.is_member_of(family_id)));
alter policy devices_select on public.devices
  using (app.is_parent_of(family_id)
         or (child_id = app.current_child_id() and app.is_member_of(family_id)));

-- 5) Double authentification : règle restrictive sur toutes les tables publiques.
--    Cohérence famille ↔ enfant ↔ appareil (0046, 4 bis) : même balayage.
--    Les deux sont À RELANCER après les migrations d'un autre lot qui crée des
--    tables (SETUP.md, mise en service du LOT 15).
select app.apply_mfa_policies();
select app.apply_family_guards();
