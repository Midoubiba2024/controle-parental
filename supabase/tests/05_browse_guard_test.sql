-- =============================================================================
-- Tests LOT 13b — garde serveur des demandes d'accès à un site (migration 0038).
-- Lancé par run.sh après 04. Crée ses propres acteurs.
--
-- Identifiants (convention du banc, cf. en-tête de run.sh) : UUID
-- 13b00000-0000-0000-0000-00000000005N (5 = ce fichier), famille
-- « DURAND 13b-05 », e-mail parent-13b05@exemple.fr (fictifs). Tout ce que ce
-- fichier crée est supprimé à la fin (effacement RGPD de la famille par le
-- parent, puis comptes auth), et vérifié.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

-- Outil de nettoyage (même définition que dans 04 : ce fichier reste autonome).
-- Ne regarde QUE les tables p_tables (celles que le fichier écrit ou fait écrire) :
-- une table de rétention d'un autre lot n'est jamais comptée (convention de run.sh).
create or replace function t.leftovers(p_tables text[], p_ids uuid[])
returns table (tbl text, col text, n bigint) language plpgsql as $$
declare r record; v_tbl text;
begin
  foreach v_tbl in array p_tables loop
    if to_regclass(v_tbl) is null then
      raise exception 'ECHEC t.leftovers : table % introuvable (liste des tables écrites à mettre à jour)', v_tbl;
    end if;
  end loop;
  for r in
    select format('%I.%I', s.nspname, c.relname) as rel, a.attname
      from pg_attribute a
      join pg_class c     on c.oid = a.attrelid
      join pg_namespace s on s.oid = c.relnamespace
     where c.oid in (select to_regclass(x) from unnest(p_tables) x)
       and a.atttypid = 'uuid'::regtype and a.attnum > 0 and not a.attisdropped
     order by 1, 2
  loop
    execute format('select count(*) from %s where %I = any($1)', r.rel, r.attname) into n using p_ids;
    if n > 0 then
      tbl := r.rel; col := r.attname;
      return next;
    end if;
  end loop;
end $$;

\set PM  '13b00000-0000-0000-0000-000000000051'
\set AM  '13b00000-0000-0000-0000-000000000052'
\set AM2 '13b00000-0000-0000-0000-000000000053'

insert into auth.users (id, email, is_anonymous) values (:'PM', 'parent-13b05@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AM', true), (:'AM2', true);

-- Famille DURAND : enfant Léa, un téléphone et une tablette (retirée plus bas).
select t.act(:'PM', false); set role authenticated;
select (public.create_family('DURAND 13b-05'))->>'id' as fm \gset
insert into public.children (family_id, display_name) values (:'fm', 'Léa') returning id as cm \gset
select (public.pairing_start(:'fm', :'cm', 'standard'))->>'code' as code_m \gset
reset role;
select t.act(:'AM', true); set role authenticated;
select public.pairing_complete(:'code_m', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as dm \gset
reset role;
select t.act(:'PM', false); set role authenticated;
select (public.pairing_start(:'fm', :'cm', 'standard'))->>'code' as code_m2 \gset
reset role;
select t.act(:'AM2', true); set role authenticated;
select public.pairing_complete(:'code_m2', '{"platform":"android","model":"Tablette de Léa"}'::jsonb) ->> 'device_id' as dm2 \gset
reset role;

-- --- Sans réglage (ask_to_browse = false par défaut) : refusé --------------------
select t.act(:'AM', true); set role authenticated;
select t.errstate(format($$insert into public.requests (family_id, child_id, device_id, kind, payload)
                          values (%L, %L, %L, 'browse', '{"domain":"exemple.fr"}')$$, :'fm', :'cm', :'dm'), '42501',
                  'G13B sans réglage du parent : l''enfant ne peut pas demander l''accès à un site');
-- Les autres demandes ne sont pas concernées.
insert into public.requests (family_id, child_id, device_id, kind, payload)
values (:'fm', :'cm', :'dm', 'extra_time', '{"minutes":15}')
returning id as rx \gset
reset role;
select t.ok((select count(*) from public.requests where child_id = :'cm' and kind::text = 'extra_time') = 1,
            'G13B une demande d''un autre type (temps en plus) passe toujours');

-- Le parent coche la case ----------------------------------------------------------
select t.act(:'PM', false); set role authenticated;
insert into public.filter_policy (family_id, child_id, ask_to_browse) values (:'fm', :'cm', true);
reset role;

select t.act(:'AM', true); set role authenticated;
insert into public.requests (family_id, child_id, device_id, kind, payload)
values (:'fm', :'cm', :'dm', 'browse', '{"domain":"  Exemple.FR ","url":"https://exemple.fr/page-secrete","extra":1}')
returning id as rq \gset
reset role;
select t.ok((select payload = '{"domain":"exemple.fr"}'::jsonb from public.requests where id = :'rq'),
            'G13B case cochée : demande acceptée, réduite au seul nom de site normalisé (pas d''adresse complète)');

select t.act(:'AM', true); set role authenticated;
select t.errstate(format($$insert into public.requests (family_id, child_id, device_id, kind, payload)
                          values (%L, %L, %L, 'browse', '{"domain":"https://exemple.fr/page"}')$$, :'fm', :'cm', :'dm'), '22023',
                  'G13B une adresse complète n''est pas un nom de site');
select t.errstate(format($$insert into public.requests (family_id, child_id, device_id, kind, payload)
                          values (%L, %L, %L, 'browse', '{"note":"coucou"}')$$, :'fm', :'cm', :'dm'), '22023',
                  'G13B une demande sans nom de site est refusée');
select t.errstate(format($$update public.requests set payload = '{"domain":"autre.fr"}' where id = %L$$, :'rq'), '42501',
                  'G13B l''enfant ne peut pas réécrire une demande envoyée');
select t.errstate(format($$update public.requests set kind = 'extra_time', payload = '{"minutes":600}' where id = %L$$, :'rq'), '42501',
                  'G13B l''enfant ne peut pas transformer sa demande d''accès en demande d''un autre type');
select t.errstate(format($$update public.requests set kind = 'browse', payload = '{"domain":"exemple.fr"}' where id = %L$$, :'rx'), '42501',
                  'G13B l''enfant ne peut pas transformer une autre demande en demande d''accès (contournement de la garde)');
update public.requests set status = 'cancelled' where id = :'rq';
reset role;
select t.ok((select status::text = 'cancelled' and payload = '{"domain":"exemple.fr"}'::jsonb from public.requests where id = :'rq'),
            'G13B l''enfant peut toujours annuler sa demande');

select t.act(:'AM', true); set role authenticated;
select t.errstate(format($$update public.requests set status = 'pending' where id = %L$$, :'rq'), '42501',
                  'G13B l''enfant ne peut pas rouvrir une demande annulée (le plafond serait contourné)');
reset role;

-- --- Appareil RETIRÉ ----------------------------------------------------------------
-- Avant d'être retirée, la tablette envoie une demande puis l'annule (sert plus bas).
select t.act(:'AM2', true); set role authenticated;
insert into public.requests (family_id, child_id, device_id, kind, payload)
values (:'fm', :'cm', :'dm2', 'browse', '{"domain":"tablette.exemple.fr"}')
returning id as rq2 \gset
update public.requests set status = 'cancelled' where id = :'rq2';
reset role;
select t.act(:'PM', false); set role authenticated;
update public.devices set revoked_at = now() where id = :'dm2';
reset role;
select t.act(:'AM2', true); set role authenticated;
select t.err(format($$insert into public.requests (family_id, child_id, device_id, kind, payload)
                     values (%L, %L, %L, 'extra_time', '{"minutes":15}')$$, :'fm', :'cm', :'dm2'), 'row-level security',
             'G13B un appareil RETIRÉ ne crée plus aucune demande, quel qu''en soit le type (RLS existante : il n''est plus reconnu comme l''enfant)');
select t.errstate(format($$insert into public.requests (family_id, child_id, device_id, kind, payload)
                          values (%L, %L, %L, 'browse', '{"domain":"tablette.exemple.fr"}')$$, :'fm', :'cm', :'dm2'), '42501',
                  'G13B un appareil RETIRÉ ne peut plus demander l''accès à un site (refusé dès la garde, avant la RLS)');
reset role;
select t.act(:'AM', true); set role authenticated;
select t.errstate(format($$insert into public.requests (family_id, child_id, device_id, kind, payload)
                          values (%L, %L, %L, 'browse', '{"domain":"tablette.exemple.fr"}')$$, :'fm', :'cm', :'dm2'), '42501',
                  'G13B une demande ne peut pas être attribuée à un autre appareil (ici, l''appareil retiré)');
reset role;

-- --- Plafond de demandes en attente ---------------------------------------------------
select t.act(:'AM', true); set role authenticated;
insert into public.requests (family_id, child_id, device_id, kind, payload)
select :'fm', :'cm', :'dm', 'browse', jsonb_build_object('domain', 'site' || i || '.exemple.fr') from generate_series(1, 20) i;
select t.errstate(format($$insert into public.requests (family_id, child_id, device_id, kind, payload)
                          values (%L, %L, %L, 'browse', '{"domain":"site21.exemple.fr"}')$$, :'fm', :'cm', :'dm'), 'PT429',
                  'G13B au plus 20 demandes d''accès en attente par enfant ; refus PT429 = HTTP 429 via PostgREST (distinct d''une panne 500)');
reset role;

-- --- Le parent décide (approuve) : non bloqué par la garde ------------------------------
select t.act(:'PM', false); set role authenticated;
update public.requests set status = 'approved', decided_by = :'PM', decided_at = now()
 where child_id = :'cm' and kind::text = 'browse' and payload ->> 'domain' = 'site1.exemple.fr';
reset role;
select t.ok((select status::text = 'approved' from public.requests where child_id = :'cm' and payload ->> 'domain' = 'site1.exemple.fr'),
            'G13B le parent décide d''une demande sans être gêné par la garde');

select t.act(:'AM', true); set role authenticated;
select t.errstate(format($$update public.requests set status = 'cancelled', decided_by = null, decided_at = null
                          where child_id = %L and payload ->> 'domain' = 'site1.exemple.fr'$$, :'cm'), '42501',
                  'G13B l''enfant ne peut pas effacer la décision du parent (demande approuvée → annulée)');
reset role;

-- --- Le parent décoche : plus de nouvelle demande, les anciennes restent annulables ------
select t.act(:'PM', false); set role authenticated;
update public.filter_policy set ask_to_browse = false where child_id = :'cm';
reset role;
select t.act(:'AM', true); set role authenticated;
update public.requests set status = 'cancelled' where child_id = :'cm' and status = 'pending' and payload ->> 'domain' = 'site2.exemple.fr';
select t.errstate(format($$insert into public.requests (family_id, child_id, device_id, kind, payload)
                          values (%L, %L, %L, 'browse', '{"domain":"nouveau.fr"}')$$, :'fm', :'cm', :'dm'), '42501',
                  'G13B case décochée : plus aucune nouvelle demande d''accès');
update public.requests set status = 'cancelled' where id = :'rx';
reset role;
select t.ok((select status::text = 'cancelled' from public.requests where child_id = :'cm' and payload ->> 'domain' = 'site2.exemple.fr'),
            'G13B case décochée : une demande en attente reste annulable par l''enfant');
select t.ok((select status::text = 'cancelled' from public.requests where id = :'rx'),
            'G13B une demande d''un autre type reste annulable (garde sans effet)');

select t.ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc
              where oid = 'app.requests_browse_guard()'::regprocedure),
            'G13B app.requests_browse_guard : SECURITY DEFINER avec search_path vide');
select t.ok(not has_function_privilege('anon', 'app.requests_browse_guard()', 'execute'),
            'G13B app.requests_browse_guard : non exécutable par anon');

-- --- Actions référentielles ON DELETE SET NULL : jamais bloquées par la garde ----------
-- Compte puis ligne de la tablette retirée supprimés alors qu'un JWT NON parent reste
-- dans la session (comme la purge de 03, lancée après un t.act) : created_by puis
-- device_id de sa demande passent à NULL.
select t.act(:'AM', true) \g /dev/null
delete from auth.users where id = :'AM2';
delete from public.devices where id = :'dm2';
select set_config('request.jwt.claims', '', false) \g /dev/null
select t.ok((select created_by is null and device_id is null and status::text = 'cancelled'
                    and payload = '{"domain":"tablette.exemple.fr"}'::jsonb
               from public.requests where id = :'rq2'),
            'G13B compte puis appareil supprimés : demande conservée, auteur et appareil à NULL (SET NULL non bloqué par la garde)');

-- --- Effacement RGPD de la famille par le parent (= nettoyage du fichier) ----------------
-- Des demandes d'accès en attente, rattachées à des appareils supprimés dans la même
-- cascade : la garde ne doit pas faire échouer l'effacement.
select t.ok((select count(*) from public.requests
              where family_id = :'fm' and kind::text = 'browse' and status = 'pending' and device_id is not null) = 18,
            'G13B avant effacement : des demandes d''accès en attente rattachées à un appareil');
select t.act(:'PM', false); set role authenticated;
select public.rgpd_delete_family(:'fm') \g /dev/null
reset role;
select t.ok(not exists (select 1 from public.families where id = :'fm'),
            'G13B effacement RGPD de la famille par le parent : la garde ne bloque pas la cascade');

-- --- Nettoyage : comptes auth, puis vérification qu'il ne reste rien --------------------
-- Vérification limitée aux tables que CE fichier écrit ou fait écrire (écritures
-- directes, RPC create_family / pairing_start / pairing_complete / rgpd_delete_family,
-- triggers d'audit, cascades) — relevé tenu à jour avec le fichier, cf. run.sh.
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.filter_policy,public.requests}'
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id in (:'PM', :'AM', :'AM2');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'PM', :'AM', :'AM2', :'fm', :'cm', :'dm', :'dm2']::uuid[]) \gset
select t.ok(:'restes' = '',
            'G13B nettoyage : plus aucune ligne des tables écrites par le fichier ne référence sa famille, son enfant, ses appareils et comptes'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
