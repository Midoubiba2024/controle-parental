-- =============================================================================
-- Tests LOT 13a — demandes de l'enfant depuis l'écran de pause (table requests,
-- 0008) : l'appareil ne peut ni s'accorder une validation, ni s'offrir un bonus ;
-- il relit le statut de ses demandes, les validations et les bonus du jour.
-- Lancé par run.sh après 05. Crée ses propres acteurs.
--
-- Identifiants (convention du banc, cf. en-tête de run.sh) : UUID
-- 13a00000-0000-0000-0000-00000000006N (6 = ce fichier), famille
-- « DURAND 13a-06 », e-mail parent-13a06@exemple.fr (fictifs). Tout ce que ce
-- fichier crée est supprimé à la fin (effacement RGPD de la famille par le
-- parent, puis comptes auth), et vérifié.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

-- Outil de nettoyage (même définition que dans 04/05 : ce fichier reste autonome).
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

\set PM '13a00000-0000-0000-0000-000000000061'
\set AM '13a00000-0000-0000-0000-000000000062'
\set R1 '13a00000-0000-0000-0000-000000000063'
\set R2 '13a00000-0000-0000-0000-000000000064'

insert into auth.users (id, email, is_anonymous) values (:'PM', 'parent-13a06@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AM', true);

-- Famille DURAND : enfant Léa, un téléphone.
select t.act(:'PM', false); set role authenticated;
select (public.create_family('DURAND 13a-06'))->>'id' as fm \gset
insert into public.children (family_id, display_name) values (:'fm', 'Léa') returning id as cm \gset
select (public.pairing_start(:'fm', :'cm', 'standard'))->>'code' as code_m \gset
reset role;
select t.act(:'AM', true); set role authenticated;
select public.pairing_complete(:'code_m', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as dm \gset
reset role;

-- --- L'appareil enfant envoie une demande de validation (identifiant choisi) ----
select t.act(:'AM', true); set role authenticated;
insert into public.requests (id, family_id, child_id, device_id, kind, payload)
values (:'R1', :'fm', :'cm', :'dm', 'unblock_app', '{"package_name":"com.exemple.nouvelle","reason":"new_app"}');
select t.ok((select status = 'pending' from public.requests where id = :'R1'),
            'V13A l''appareil crée sa demande de validation (en attente) et relit son statut');

-- --- … mais ne peut ni la créer déjà acceptée, ni se l'accorder ------------------
select t.err(format('insert into public.requests (family_id, child_id, device_id, kind, payload, status) values (%L, %L, %L, %L, %L, %L)',
                    :'fm', :'cm', :'dm', 'unblock_app', '{"package_name":"com.exemple.triche","reason":"new_app"}', 'approved'),
             'row-level security', 'V13A l''appareil ne peut pas créer une demande déjà acceptée');
-- Refus par la RLS (0008) ou par le garde-fou des demandes (0032, K16).
select t.err(format('update public.requests set status = %L where id = %L', 'approved', :'R1'),
             'row-level security|interdit au compte enfant', 'V13A l''appareil ne peut pas accepter sa propre demande');
select t.err(format('insert into public.time_grants (family_id, child_id, bonus_minutes) values (%L, %L, 15)', :'fm', :'cm'),
             'row-level security', 'V13A l''appareil ne peut pas s''offrir un bonus');
reset role;

-- --- Le parent accepte : l'appareil lit la validation -----------------------------
select t.act(:'PM', false); set role authenticated;
update public.requests set status = 'approved', decided_by = :'PM', decided_at = now() where id = :'R1';
-- Validation directe par le parent (sans demande de l'enfant), depuis la console.
insert into public.requests (id, family_id, child_id, kind, payload, status, decided_by, decided_at)
values (:'R2', :'fm', :'cm', 'unblock_app', '{"package_name":"com.exemple.autre","reason":"new_app"}', 'approved', :'PM', now());
insert into public.time_grants (family_id, child_id, bonus_minutes, scope_package, grant_date)
values (:'fm', :'cm', 15, 'com.exemple.jeu', current_date);
reset role;

select t.act(:'AM', true); set role authenticated;
select t.ok((select count(*) from public.requests
             where child_id = :'cm' and kind = 'unblock_app' and status = 'approved' and payload->>'reason' = 'new_app') = 2,
            'V13A l''appareil lit les validations accordées par le parent (demande acceptée + validation directe)');
select t.ok((select count(*) from public.time_grants
             where child_id = :'cm' and created_at >= now() - interval '1 minute' and scope_package = 'com.exemple.jeu') = 1,
            'V13A l''appareil lit le bonus du jour par sa date de création');
-- Une demande déjà tranchée ne peut plus être réécrite par l'appareil.
select t.err(format('update public.requests set payload = %L where id = %L', '{"package_name":"com.exemple.triche","reason":"new_app"}', :'R2'),
             'row-level security|seule l''annulation', 'V13A l''appareil ne peut pas réécrire une validation accordée');
reset role;

-- --- Nettoyage : effacement RGPD par le parent, comptes auth, vérification -------
select t.act(:'PM', false); set role authenticated;
select public.rgpd_delete_family(:'fm') \g /dev/null
reset role;
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.requests,public.time_grants}'
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id in (:'PM', :'AM');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'PM', :'AM', :'R1', :'R2', :'fm', :'cm', :'dm']::uuid[]) \gset
select t.ok(:'restes' = '',
            'V13A nettoyage (06) : plus aucune ligne des tables écrites par le fichier ne référence ses acteurs'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
