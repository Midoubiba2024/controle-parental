-- =============================================================================
-- Lot B (1/4) — B4 (positions 90 j), B5 (alerte 60 min réseaux sociaux / vidéo),
-- B6 (messages 90 j, effacement automatique semaine par semaine si la base
-- dépasse 80 %, jauge étendue aux fichiers).
--
-- ADDITIF, IDEMPOTENT, compatible avec l'application enfant v471 :
--   - aucune clé de public.database_usage(uuid) n'est cassée (51_jauge_test.sql
--     reste intact) ; la jauge étendue passe par public.storage_usage(uuid) ;
--   - les nouveaux types d'alerte ('social_video_limit', 'storage_warning',
--     'storage_pruned') s'ajoutent aux contraintes sans toucher aux anciens.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. B4 — Conservation des positions : 90 jours par défaut
-- -----------------------------------------------------------------------------
alter table public.location_settings
  alter column retention_days set default 90;

comment on column public.location_settings.retention_days is
  'Lot B4 : durée de conservation des positions par enfant (défaut 90 jours).';

-- -----------------------------------------------------------------------------
-- 2. B5 — Seuil configurable d'alerte réseaux sociaux et vidéo (60 min, sans blocage)
-- -----------------------------------------------------------------------------
alter table public.access_policies
  add column if not exists social_video_alert_minutes integer default 60;

alter table public.access_policies
  drop constraint if exists access_policies_social_video_alert_check;
alter table public.access_policies
  add constraint access_policies_social_video_alert_check
  check (social_video_alert_minutes is null or social_video_alert_minutes between 15 and 480);

comment on column public.access_policies.social_video_alert_minutes is
  'Lot B5 : durée quotidienne (min) de réseaux sociaux et vidéo au-delà de laquelle le parent reçoit une alerte sans blocage (défaut 60 ; null = désactivé). Les messageries et SMS n''y comptent pas.';

-- -----------------------------------------------------------------------------
-- 3. Nouveaux types d'alerte (B5 + B6)
-- -----------------------------------------------------------------------------
alter table public.parent_alerts drop constraint if exists parent_alerts_type_check;
alter table public.parent_alerts add constraint parent_alerts_type_check
  check (type in (
    'sos', 'sos_ended', 'zone_enter', 'zone_exit', 'request', 'message', 'low_battery',
    'protection_off', 'wellbeing', 'new_app', 'device_silent', 'device_removed', 'not_arrived',
    'social_video_limit', 'storage_warning', 'storage_pruned'
  ));

alter table public.alert_preferences drop constraint if exists alert_preferences_alert_type_check;
alter table public.alert_preferences add constraint alert_preferences_alert_type_check
  check (alert_type in (
    'sos', 'sos_ended', 'zone_enter', 'zone_exit', 'request', 'message', 'low_battery',
    'protection_off', 'wellbeing', 'new_app', 'device_silent', 'device_removed', 'not_arrived',
    'social_video_limit', 'storage_warning', 'storage_pruned'
  ));

-- -----------------------------------------------------------------------------
-- 4. B5 — Classification pure messagerie vs réseaux sociaux / vidéo (alignée sur
--    knownServices.ts et AppMeta.kt) + déclencheur sur public.usage_daily
-- -----------------------------------------------------------------------------
create or replace function app.is_messaging_package(p_pkg text)
returns boolean
language sql immutable set search_path = ''
as $$
  select lower(coalesce(p_pkg, '')) in (
    'com.google.android.apps.messaging', 'com.samsung.android.messaging', 'com.android.mms',
    'com.android.messaging', 'com.miui.mms', 'com.oneplus.mms', 'com.sonyericsson.conversations',
    'com.motorola.messaging', 'com.huawei.message',
    'com.whatsapp', 'com.whatsapp.w4b',
    'org.telegram.messenger', 'org.telegram.messenger.web', 'org.telegram.plus', 'org.thunderdog.challegram',
    'org.thoughtcrime.securesms',
    'com.facebook.orca', 'com.facebook.mlite',
    'com.viber.voip',
    'com.skype.raider', 'com.skype.m2'
  );
$$;
revoke execute on function app.is_messaging_package(text) from public, anon, authenticated;

create or replace function app.is_social_video_usage(p_pkg text, p_cat text)
returns boolean
language sql immutable set search_path = ''
as $$
  select not app.is_messaging_package(p_pkg)
     and lower(coalesce(p_cat, '')) <> 'messaging'
     and (
       lower(coalesce(p_cat, '')) in ('social', 'video')
       or lower(coalesce(p_pkg, '')) in (
         'com.google.android.youtube', 'com.google.android.youtube.tv',
         'com.google.android.apps.youtube.kids', 'tv.twitch.android.app',
         'com.netflix.mediaclient', 'com.disney.disneyplus',
         'com.amazon.avod.thirdpartyclient', 'com.dailymotion.dailymotion',
         'com.vimeo.android.videoapp', 'fr.francetv.pluzz', 'tv.arte.plus7',
         'fr.tf1.mytf1', 'fr.m6.m6replay', 'com.canal.android.canal', 'tv.molotov.app',
         'com.zhiliaoapp.musically', 'com.zhiliaoapp.musically.go', 'com.ss.android.ugc.trill',
         'com.instagram.android', 'com.instagram.lite', 'com.instagram.barcelona',
         'com.facebook.katana', 'com.facebook.lite', 'com.snapchat.android',
         'com.twitter.android', 'com.twitter.android.lite', 'com.reddit.frontpage',
         'com.discord', 'com.pinterest', 'com.pinterest.twa', 'com.tumblr',
         'xyz.blueskyweb.app', 'org.joinmastodon.android', 'com.bereal.ft',
         'com.vkontakte.android', 'ru.ok.android', 'com.sina.weibo'
       )
     );
$$;
revoke execute on function app.is_social_video_usage(text, text) from public, anon, authenticated;

create or replace function app.trg_usage_social_video_alert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_today      date := (now() at time zone 'Europe/Paris')::date;
  v_threshold  integer := 60;
  v_has_policy boolean := false;
  v_total_ms   bigint := 0;
  v_dedup      text;
begin
  -- Seul le jour courant déclenche l'alerte (évite les alertes sur rattrapage ancien).
  if new.day <> v_today then return new; end if;
  if not app.is_social_video_usage(new.package_name, new.category) then return new; end if;

  -- Supervision arrêtée : aucune alerte.
  if not exists (
    select 1 from public.children c
     where c.id = new.child_id and c.supervision_ended_at is null
  ) then
    return new;
  end if;

  select true, p.social_video_alert_minutes
    into v_has_policy, v_threshold
    from public.access_policies p
   where p.child_id = new.child_id;

  -- Sans ligne access_policies : 60 min par défaut ; explicitement null : désactivé.
  if not found then
    v_threshold := 60;
  elsif v_threshold is null then
    return new;
  end if;

  select coalesce(sum(u.total_foreground_ms), 0)::bigint
    into v_total_ms
    from public.usage_daily u
   where u.child_id = new.child_id
     and u.day = new.day
     and app.is_social_video_usage(u.package_name, u.category);

  if v_total_ms < (v_threshold::bigint * 60000) then
    return new;
  end if;

  v_dedup := 'social_video_limit:' || new.child_id::text || ':' || new.day::text;
  -- Une alerte par enfant et par jour ; jamais de nom d'application.
  if exists (
    select 1 from public.parent_alerts a
     where a.family_id = new.family_id
       and a.type = 'social_video_limit'
       and a.dedup_key = v_dedup
  ) then
    return new;
  end if;

  begin
    perform app.alert_raise(
      new.family_id,
      new.child_id,
      new.device_id,
      'social_video_limit',
      'info',
      'usage_daily',
      null,
      jsonb_build_object(
        'day', new.day::text,
        'minutes', floor(v_total_ms / 60000.0)::integer,
        'threshold_minutes', v_threshold
      ),
      v_dedup,
      interval '24 hours',
      now()
    );
  exception when others then
    perform app.alert_log_error('trg_usage_social_video_alert', sqlstate, sqlerrm);
  end;

  return new;
end;
$$;
revoke execute on function app.trg_usage_social_video_alert() from public, anon, authenticated;

drop trigger if exists trg_usage_daily_social_video_alert on public.usage_daily;
create trigger trg_usage_daily_social_video_alert
  after insert or update of total_foreground_ms, category on public.usage_daily
  for each row execute function app.trg_usage_social_video_alert();

-- -----------------------------------------------------------------------------
-- 5. B6 — Estimation des données VIVANTES (sans se fier à pg_database_size qui
--    ne baisse pas après DELETE), nettoyage automatique semaine par semaine
--    au-dessus de 80 % jusqu'à repasser sous 70 %, et jauge étendue aux fichiers
-- -----------------------------------------------------------------------------
create or replace function app.family_attachments_limit_bytes()
returns bigint
language sql immutable set search_path = ''
as $$ select 734003200::bigint; $$; -- 700 Mo (700 * 1024 * 1024)
revoke execute on function app.family_attachments_limit_bytes() from public, anon, authenticated;

create or replace function app.database_live_bytes()
returns bigint
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_live bigint := 0;
begin
  -- Estimation proportionnelle aux lignes VIVANTES de chaque table utilisateur
  -- (n_live_tup / (n_live_tup + n_dead_tup)) × taille table+index.
  -- Si autovacuum n'a pas encore mis à jour les statistiques (n_live_tup + n_dead_tup = 0),
  -- on garde pg_total_relation_size pour ne jamais sous-estimer une table pleine.
  select coalesce(sum(
    case
      when (s.n_live_tup + s.n_dead_tup) > 0 then
        round(pg_catalog.pg_total_relation_size(s.relid)::numeric
              * s.n_live_tup / (s.n_live_tup + s.n_dead_tup))
      else
        pg_catalog.pg_total_relation_size(s.relid)
    end
  ), 0)::bigint
    into v_live
    from pg_catalog.pg_stat_user_tables s
   where s.schemaname in ('public', 'app');

  return v_live;
end;
$$;
revoke execute on function app.database_live_bytes() from public, anon, authenticated;

create or replace function app.run_storage_pressure_prune(
  p_now             timestamptz default now(),
  p_max_weeks       integer     default 4,
  p_force_live_bytes bigint     default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_limit        bigint := app.database_limit_bytes();
  v_live         bigint := coalesce(p_force_live_bytes, app.database_live_bytes());
  v_warn_bytes   bigint := floor(v_limit * 0.70);
  v_high_bytes   bigint := floor(v_limit * 0.80);
  v_keep_cutoff  timestamptz := p_now - interval '7 days';
  v_pass         integer := 0;
  v_actions      jsonb := '[]'::jsonb;
  v_week         timestamptz;
  v_week_end     timestamptz;
  v_deleted      bigint;
  v_by_fam       jsonb;
  v_est_freed    bigint;
  v_cat          text;
  v_fam          record;
  v_dedup        text;
begin
  -- Seuil 70 % : prévenir chaque famille au plus une fois par semaine.
  if v_live >= v_warn_bytes then
    for v_fam in select f.id from public.families f loop
      v_dedup := 'storage_warning:' || v_fam.id::text;
      if not exists (
        select 1 from public.parent_alerts a
         where a.family_id = v_fam.id
           and a.type = 'storage_warning'
           and a.created_at > p_now - interval '7 days'
      ) then
        begin
          perform app.alert_raise(
            v_fam.id, null, null,
            'storage_warning', 'warning', 'maintenance_state', null,
            jsonb_build_object(
              'percent', least(100, floor((v_live::numeric / nullif(v_limit, 0)) * 100))::integer,
              'live_bytes', v_live,
              'limit_bytes', v_limit
            ),
            v_dedup, interval '7 days', p_now
          );
        exception when others then
          perform app.alert_log_error('storage_warning', sqlstate, sqlerrm);
        end;
      end if;
    end loop;
  end if;

  if v_live < v_high_bytes then
    return jsonb_build_object(
      'live_bytes', v_live,
      'limit_bytes', v_limit,
      'pruned', false,
      'actions', v_actions
    );
  end if;

  -- Au-dessus de 80 % de la BASE (500 Mo) : effacer semaine par semaine (> 7 jours)
  -- jusqu'à < 70 %, plafonné à p_max_weeks passages par nuit.
  -- Point C : la pression BASE ne touche JAMAIS les pièces jointes (espace fichiers séparé
  -- à 700 Mo, géré par app.run_attachments_pressure_prune).
  -- Ordre base : positions -> sites -> messages -> appels -> zones.
  -- JAMAIS : SOS et photos, accords, journal d'audit, réglages, demandes, 7 derniers jours.
  while v_live >= v_warn_bytes and v_pass < greatest(1, least(p_max_weeks, 12)) loop
    v_pass := v_pass + 1;
    v_deleted := 0;
    v_by_fam := '{}'::jsonb;
    v_est_freed := 0;
    v_cat := null;
    v_week := null;

    -- 1. Positions (jamais celles d'un SOS non clôturé)
    if v_deleted = 0 then
      select date_trunc('week', min(lf.captured_at))
        into v_week
        from public.location_fixes lf
       where lf.captured_at < v_keep_cutoff
         and not (
           lf.source::text = 'sos'
           and exists (
             select 1 from public.sos_events s
              where s.child_id = lf.child_id
                and s.device_id = lf.device_id
                and s.status::text <> 'resolved'
           )
         );

      if v_week is not null then
        v_week_end := least(v_week + interval '7 days', v_keep_cutoff);
        v_cat := 'locations';
        with del as (
          delete from public.location_fixes lf
           where lf.captured_at >= v_week and lf.captured_at < v_week_end
             and not (
               lf.source::text = 'sos'
               and exists (
                 select 1 from public.sos_events s
                  where s.child_id = lf.child_id
                    and s.device_id = lf.device_id
                    and s.status::text <> 'resolved'
               )
             )
          returning lf.family_id
        ),
        by_fam as (
          select family_id, count(*)::bigint as cnt from del group by family_id
        )
        select coalesce(sum(cnt), 0), coalesce(jsonb_object_agg(family_id::text, cnt), '{}'::jsonb)
          into v_deleted, v_by_fam from by_fam;
        v_est_freed := v_deleted * 512;
      end if;
    end if;

    -- 3. Journal des sites
    if v_deleted = 0 then
      select date_trunc('week', min(de.occurred_at))
        into v_week
        from public.domain_events de
       where de.occurred_at < v_keep_cutoff;

      if v_week is not null then
        v_week_end := least(v_week + interval '7 days', v_keep_cutoff);
        v_cat := 'web';
        with del as (
          delete from public.domain_events de
           where de.occurred_at >= v_week and de.occurred_at < v_week_end
          returning de.family_id
        ),
        by_fam as (
          select family_id, count(*)::bigint as cnt from del group by family_id
        )
        select coalesce(sum(cnt), 0), coalesce(jsonb_object_agg(family_id::text, cnt), '{}'::jsonb)
          into v_deleted, v_by_fam from by_fam;
        v_est_freed := v_deleted * 512;
      end if;
    end if;

    -- 4. Messages
    if v_deleted = 0 then
      select date_trunc('week', min(m.created_at))
        into v_week
        from public.messages m
       where m.created_at < v_keep_cutoff;

      if v_week is not null then
        v_week_end := least(v_week + interval '7 days', v_keep_cutoff);
        v_cat := 'messages';
        with del as (
          delete from public.messages m
           where m.created_at >= v_week and m.created_at < v_week_end
          returning m.family_id
        ),
        by_fam as (
          select family_id, count(*)::bigint as cnt from del group by family_id
        )
        select coalesce(sum(cnt), 0), coalesce(jsonb_object_agg(family_id::text, cnt), '{}'::jsonb)
          into v_deleted, v_by_fam from by_fam;
        v_est_freed := v_deleted * 1024;
      end if;
    end if;

    -- 5. Appels
    if v_deleted = 0 then
      select date_trunc('week', min(ce.occurred_at))
        into v_week
        from public.comm_events ce
       where ce.occurred_at < v_keep_cutoff;

      if v_week is not null then
        v_week_end := least(v_week + interval '7 days', v_keep_cutoff);
        v_cat := 'calls';
        with del as (
          delete from public.comm_events ce
           where ce.occurred_at >= v_week and ce.occurred_at < v_week_end
          returning ce.family_id
        ),
        by_fam as (
          select family_id, count(*)::bigint as cnt from del group by family_id
        )
        select coalesce(sum(cnt), 0), coalesce(jsonb_object_agg(family_id::text, cnt), '{}'::jsonb)
          into v_deleted, v_by_fam from by_fam;
        v_est_freed := v_deleted * 384;
      end if;
    end if;

    -- 6. Entrées / sorties de zones
    if v_deleted = 0 then
      select date_trunc('week', min(ge.occurred_at))
        into v_week
        from public.geofence_events ge
       where ge.occurred_at < v_keep_cutoff;

      if v_week is not null then
        v_week_end := least(v_week + interval '7 days', v_keep_cutoff);
        v_cat := 'zones';
        with del as (
          delete from public.geofence_events ge
           where ge.occurred_at >= v_week and ge.occurred_at < v_week_end
          returning ge.family_id
        ),
        by_fam as (
          select family_id, count(*)::bigint as cnt from del group by family_id
        )
        select coalesce(sum(cnt), 0), coalesce(jsonb_object_agg(family_id::text, cnt), '{}'::jsonb)
          into v_deleted, v_by_fam from by_fam;
        v_est_freed := v_deleted * 384;
      end if;
    end if;

    -- Arrêt impératif si un passage ne libère rien.
    if v_deleted = 0 then
      exit;
    end if;

    -- Trace dans le journal d'audit + alerte parent UNIQUEMENT pour les familles réellement touchées,
    -- avec leur propre compteur (jamais le total global).
    for v_fam in
      select key::uuid as id, value::bigint as cnt
        from jsonb_each_text(v_by_fam)
       where value::bigint > 0
    loop
      insert into public.audit_log (family_id, actor_id, actor_role, action, target_table, detail)
      values (
        v_fam.id, null, null, 'storage.auto_pruned', v_cat,
        jsonb_build_object(
          'category', v_cat,
          'week_start', to_char(v_week at time zone 'Europe/Paris', 'YYYY-MM-DD'),
          'deleted', v_fam.cnt
        )
      );
      begin
        perform app.alert_raise(
          v_fam.id, null, null,
          'storage_pruned', 'info', 'maintenance_state', null,
          jsonb_build_object(
            'category', v_cat,
            'week_start', to_char(v_week at time zone 'Europe/Paris', 'YYYY-MM-DD'),
            'deleted', v_fam.cnt
          ),
          'storage_pruned:' || v_fam.id::text || ':' || v_cat || ':' || to_char(v_week, 'YYYY-MM-DD'),
          interval '24 hours', p_now
        );
      exception when others then
        perform app.alert_log_error('storage_pruned', sqlstate, sqlerrm);
      end;
    end loop;

    v_actions := v_actions || jsonb_build_array(jsonb_build_object(
      'category', v_cat,
      'week_start', to_char(v_week at time zone 'Europe/Paris', 'YYYY-MM-DD'),
      'deleted', v_deleted,
      'estimated_freed_bytes', v_est_freed
    ));

    v_live := greatest(0, v_live - greatest(v_est_freed, 1));
  end loop;

  return jsonb_build_object(
    'live_bytes', v_live,
    'limit_bytes', v_limit,
    'pruned', jsonb_array_length(v_actions) > 0,
    'actions', v_actions
  );
end;
$$;
revoke execute on function app.run_storage_pressure_prune(timestamptz, integer, bigint) from public, anon, authenticated;

-- Point C : pression de stockage FICHIERS (pièces jointes, plafond 700 Mo par famille),
-- totalement séparée de la pression de la base (500 Mo). Ne touche jamais les tables de la base.
create or replace function app.run_attachments_pressure_prune(
  p_now                     timestamptz default now(),
  p_max_weeks               integer     default 4,
  p_force_attachments_bytes bigint      default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_limit       bigint := app.family_attachments_limit_bytes();
  v_warn_bytes  bigint := floor(v_limit * 0.70);
  v_high_bytes  bigint := floor(v_limit * 0.80);
  v_keep_cutoff timestamptz := p_now - interval '7 days';
  v_actions     jsonb := '[]'::jsonb;
  v_fam         record;
  v_used        bigint;
  v_pass        integer;
  v_week        timestamptz;
  v_week_end    timestamptz;
  v_deleted     bigint;
  v_freed       bigint;
  v_dedup       text;
begin
  if to_regclass('public.message_attachments') is null then
    return jsonb_build_object('limit_bytes', v_limit, 'pruned', false, 'actions', v_actions);
  end if;

  for v_fam in select f.id from public.families f loop
    if p_force_attachments_bytes is not null then
      v_used := p_force_attachments_bytes;
    else
      execute $q$
        select coalesce(sum(size_bytes), 0)::bigint
          from public.message_attachments
         where family_id = $1 and purged_at is null and expires_at > $2
      $q$ into v_used using v_fam.id, p_now;
    end if;

    if v_used >= v_warn_bytes then
      v_dedup := 'attachments_warning:' || v_fam.id::text;
      if not exists (
        select 1 from public.parent_alerts a
         where a.family_id = v_fam.id
           and a.type = 'storage_warning'
           and a.dedup_key = v_dedup
           and a.created_at > p_now - interval '7 days'
      ) then
        begin
          perform app.alert_raise(
            v_fam.id, null, null,
            'storage_warning', 'warning', 'maintenance_state', null,
            jsonb_build_object(
              'space', 'attachments',
              'percent', least(100, floor((v_used::numeric / nullif(v_limit, 0)) * 100))::integer,
              'attachments_bytes', v_used,
              'limit_bytes', v_limit
            ),
            v_dedup, interval '7 days', p_now
          );
        exception when others then
          perform app.alert_log_error('attachments_warning', sqlstate, sqlerrm);
        end;
      end if;
    end if;

    if v_used < v_high_bytes then
      continue;
    end if;

    v_pass := 0;
    while v_used >= v_warn_bytes and v_pass < greatest(1, least(p_max_weeks, 12)) loop
      v_pass := v_pass + 1;
      v_week := null;
      v_deleted := 0;
      v_freed := 0;

      execute $q$
        select date_trunc('week', min(created_at))
          from public.message_attachments
         where family_id = $1
           and purged_at is null
           and expires_at > $2
           and created_at < $3
      $q$ into v_week using v_fam.id, p_now, v_keep_cutoff;

      if v_week is null then
        exit;
      end if;

      v_week_end := least(v_week + interval '7 days', v_keep_cutoff);
      execute $q$
        with target as (
          update public.message_attachments
             set expires_at = $2
           where family_id = $1
             and purged_at is null
             and expires_at > $2
             and created_at >= $3 and created_at < $4
          returning coalesce(size_bytes, 0) as sz
        )
        select count(*), coalesce(sum(sz), 0) from target
      $q$ into v_deleted, v_freed using v_fam.id, p_now, v_week, v_week_end;

      if v_deleted = 0 then
        exit;
      end if;

      insert into public.audit_log (family_id, actor_id, actor_role, action, target_table, detail)
      values (
        v_fam.id, null, null, 'storage.auto_pruned', 'attachments',
        jsonb_build_object(
          'space', 'attachments',
          'category', 'attachments',
          'week_start', to_char(v_week at time zone 'Europe/Paris', 'YYYY-MM-DD'),
          'deleted', v_deleted
        )
      );
      begin
        perform app.alert_raise(
          v_fam.id, null, null,
          'storage_pruned', 'info', 'maintenance_state', null,
          jsonb_build_object(
            'space', 'attachments',
            'category', 'attachments',
            'week_start', to_char(v_week at time zone 'Europe/Paris', 'YYYY-MM-DD'),
            'deleted', v_deleted
          ),
          'storage_pruned:' || v_fam.id::text || ':attachments:' || to_char(v_week, 'YYYY-MM-DD'),
          interval '24 hours', p_now
        );
      exception when others then
        perform app.alert_log_error('attachments_pruned', sqlstate, sqlerrm);
      end;

      v_actions := v_actions || jsonb_build_array(jsonb_build_object(
        'family_id', v_fam.id,
        'category', 'attachments',
        'week_start', to_char(v_week at time zone 'Europe/Paris', 'YYYY-MM-DD'),
        'deleted', v_deleted,
        'freed_bytes', v_freed
      ));
      v_used := greatest(0, v_used - greatest(v_freed, 1));
    end loop;
  end loop;

  return jsonb_build_object(
    'limit_bytes', v_limit,
    'pruned', jsonb_array_length(v_actions) > 0,
    'actions', v_actions
  );
end;
$$;
revoke execute on function app.run_attachments_pressure_prune(timestamptz, integer, bigint) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 6. Mise à jour de app.run_data_retention() :
--    - positions : défaut 90 j (B4)
--    - messages : 90 j au lieu de 365 j (B6)
--    - pression de stockage semaine par semaine (B6)
-- -----------------------------------------------------------------------------
create or replace function app.run_data_retention()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r    jsonb := '{}'::jsonb;
  n    bigint;
  rule record;
  ch   record;
begin
  -- location_fixes : rétention paramétrée PAR ENFANT (défaut 90 j, Lot B4).
  delete from public.location_fixes lf
   where lf.captured_at < now() - make_interval(days => coalesce(
           (select ls.retention_days from public.location_settings ls
             where ls.child_id = lf.child_id), 90));
  get diagnostics n = row_count; r := jsonb_set(r, '{location_fixes}', to_jsonb(n));

  -- domain_events : rétention paramétrée PAR ENFANT (défaut 30 j si non réglée).
  delete from public.domain_events de
   where de.occurred_at < now() - make_interval(days => coalesce(
           (select fp.retention_days from public.filter_policy fp
             where fp.child_id = de.child_id), 30));
  get diagnostics n = row_count; r := jsonb_set(r, '{domain_events}', to_jsonb(n));

  delete from public.device_status where captured_at < now() - interval '30 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{device_status}', to_jsonb(n));

  delete from public.comm_events where occurred_at < now() - interval '90 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{comm_events}', to_jsonb(n));

  delete from public.geofence_events where occurred_at < now() - interval '90 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{geofence_events}', to_jsonb(n));

  delete from public.safety_signals where occurred_at < now() - interval '90 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{safety_signals}', to_jsonb(n));

  delete from public.safety_alerts where created_at < now() - interval '90 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{safety_alerts}', to_jsonb(n));

  delete from public.usage_daily where day < (now() - interval '180 days')::date;
  get diagnostics n = row_count; r := jsonb_set(r, '{usage_daily}', to_jsonb(n));

  perform set_config('app.retention_purge', 'on', true);
  delete from public.time_grants where grant_date < (now() - interval '180 days')::date;
  get diagnostics n = row_count; r := jsonb_set(r, '{time_grants}', to_jsonb(n));
  perform set_config('app.retention_purge', '', true);

  delete from public.commands where created_at < now() - interval '30 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{commands}', to_jsonb(n));

  -- Lot B6 : messages gardés 90 jours (au lieu de 365).
  delete from public.messages where created_at < now() - interval '90 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{messages}', to_jsonb(n));

  delete from public.sos_events where started_at < now() - interval '365 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{sos_events}', to_jsonb(n));

  delete from public.privacy_pauses
   where ended_at is not null and ended_at < now() - interval '90 days';
  get diagnostics n = row_count; r := jsonb_set(r, '{privacy_pauses}', to_jsonb(n));

  delete from app.pairing_attempts where attempted_at < now() - interval '24 hours';
  get diagnostics n = row_count; r := jsonb_set(r, '{pairing_attempts}', to_jsonb(n));

  -- Métadonnées de pièces jointes déjà purgées du stockage depuis plus de 7 jours.
  if to_regclass('public.message_attachments') is not null then
    begin
      execute $q$
        delete from public.message_attachments
         where purged_at is not null and purged_at < now() - interval '7 days'
      $q$;
      get diagnostics n = row_count;
      r := jsonb_set(r, '{message_attachments_purged}', to_jsonb(n));
    exception when others then
      r := jsonb_set(r, '{message_attachments_purged_error}', to_jsonb(sqlerrm));
    end;
  end if;

  begin
    r := jsonb_set(r, '{age_maintenance}', app.run_age_maintenance());
  exception when others then
    r := jsonb_set(r, '{age_maintenance_error}', to_jsonb(sqlerrm));
    raise warning 'run_data_retention : passe d''âge : %', sqlerrm;
  end;

  if to_regprocedure('app.run_alert_retention()') is not null then
    begin
      r := jsonb_set(r, '{alerts}', app.run_alert_retention());
    exception when others then
      r := jsonb_set(r, '{alerts_error}', to_jsonb(sqlerrm));
      raise warning 'run_data_retention : alertes : %', sqlerrm;
    end;
  end if;

  for rule in select * from app.retention_rules order by name loop
    begin
      if to_regclass(rule.relation) is null then
        r := jsonb_set(r, array[rule.name], 'null'::jsonb);
      else
        execute format('delete from %s where (%s) < now() - $1%s',
                       to_regclass(rule.relation), rule.ts_expr,
                       case when rule.condition is not null then ' and (' || rule.condition || ')' else '' end)
          using rule.keep;
        get diagnostics n = row_count;
        r := jsonb_set(r, array[rule.name], to_jsonb(n));
      end if;
    exception when others then
      r := jsonb_set(r, array[rule.name || '_error'], to_jsonb(sqlerrm));
      raise warning 'run_data_retention : règle % : %', rule.name, sqlerrm;
    end;
  end loop;

  begin
    delete from app.mfa_recovery_codes c where not app.has_verified_mfa(c.user_id);
    get diagnostics n = row_count; r := jsonb_set(r, '{mfa_recovery_codes}', to_jsonb(n));
  exception when others then
    r := jsonb_set(r, '{mfa_recovery_codes_error}', to_jsonb(sqlerrm));
    raise warning 'run_data_retention : codes de secours : %', sqlerrm;
  end;

  n := 0;
  for ch in select c.id, c.family_id from public.children c
            where c.supervision_ended_at is not null
              and c.supervision_ended_at < now() - interval '90 days'
  loop
    begin
      insert into public.audit_log (family_id, actor_id, actor_role, action, target_table, detail)
      values (ch.family_id, null, null, 'child.purged_after_majority', 'children',
              jsonb_build_object('after_days', 90));
      delete from public.children where id = ch.id;
      n := n + 1;
    exception when others then
      r := jsonb_set(r, '{children_after_majority_error}', to_jsonb(sqlerrm));
      raise warning 'run_data_retention : effacement après majorité : %', sqlerrm;
    end;
  end loop;
  r := jsonb_set(r, '{children_after_majority}', to_jsonb(n));

  -- Lot B6 : nettoyage semaine par semaine si les données vivantes de la BASE dépassent 80 % (500 Mo).
  begin
    r := jsonb_set(r, '{storage_pressure}', app.run_storage_pressure_prune(now()));
  exception when others then
    r := jsonb_set(r, '{storage_pressure_error}', to_jsonb(sqlerrm));
    raise warning 'run_data_retention : pression base : %', sqlerrm;
  end;

  -- Point C : nettoyage séparé des PIÈCES JOINTES (stockage fichiers, plafond 700 Mo par famille).
  begin
    r := jsonb_set(r, '{attachments_pressure}', app.run_attachments_pressure_prune(now()));
  exception when others then
    r := jsonb_set(r, '{attachments_pressure_error}', to_jsonb(sqlerrm));
    raise warning 'run_data_retention : pression pièces jointes : %', sqlerrm;
  end;

  insert into app.maintenance_state as m (id, last_retention_at, last_result)
  values (1, now(), r)
  on conflict (id) do update set last_retention_at = excluded.last_retention_at, last_result = excluded.last_result;
  return r;
end;
$$;
revoke execute on function app.run_data_retention() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 7. B6 — Jauge étendue (base + données vivantes + fichiers pièces jointes)
--    public.database_usage(uuid) reste inchangée pour la compatibilité 0111.
-- -----------------------------------------------------------------------------
create or replace function public.storage_usage(p_family uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_base        jsonb;
  v_live        bigint;
  v_attachments bigint := 0;
begin
  -- Vérifie app.is_parent_of(p_family) et calcule la partie base.
  v_base := public.database_usage(p_family);
  v_live := app.database_live_bytes();

  if to_regclass('public.message_attachments') is not null then
    execute $q$
      select coalesce(sum(size_bytes), 0)::bigint
        from public.message_attachments
       where family_id = $1 and purged_at is null
    $q$ into v_attachments using p_family;
  end if;

  return v_base || jsonb_build_object(
    'live_bytes', v_live,
    'attachments_bytes', v_attachments,
    'attachments_limit_bytes', app.family_attachments_limit_bytes(),
    'family', (v_base -> 'family') || jsonb_build_object('attachments', v_attachments)
  );
end;
$$;
revoke execute on function public.storage_usage(uuid) from public, anon;
grant  execute on function public.storage_usage(uuid) to authenticated;
comment on function public.storage_usage(uuid) is
  'Lot B6 : jauge étendue (base de données, estimation vivante et pièces jointes de la famille). Adultes de la famille seulement ; lecture seule.';
