-- =============================================================================
-- Tests LOT 13a — K16 : une demande EN ATTENTE ne peut pas être réécrite par
-- l'appareil (migration 0032, trigger app.requests_guard_child_update).
-- Sans 0032, les assertions « ne peut pas changer … » et « ne peut pas rouvrir »
-- ÉCHOUENT (la policy requests_update_child de 0008 les laissait passer).
-- Lancé par run.sh après 06. Crée ses propres acteurs.
--
-- Identifiants (convention du banc, cf. en-tête de run.sh) : UUID
-- 13a00000-0000-0000-0000-00000000007N (7 = ce fichier), famille
-- « DURAND 13a-07 », e-mails parent-13a07@exemple.fr et coparent-13a07@exemple.fr
-- (fictifs). Tout ce que ce fichier crée est supprimé à la fin (effacement RGPD de
-- la famille par le parent — avec des demandes en attente —, puis comptes auth),
-- et vérifié.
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

\set PM  '13a00000-0000-0000-0000-000000000071'
\set AM  '13a00000-0000-0000-0000-000000000072'
\set AM2 '13a00000-0000-0000-0000-000000000073'
\set PC  '13a00000-0000-0000-0000-000000000074'
\set R3  '13a00000-0000-0000-0000-000000000075'
\set R4  '13a00000-0000-0000-0000-000000000076'
\set R5  '13a00000-0000-0000-0000-000000000077'
\set R7  '13a00000-0000-0000-0000-000000000078'
\set R8  '13a00000-0000-0000-0000-000000000079'

insert into auth.users (id, email, is_anonymous) values (:'PM', 'parent-13a07@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AM', true), (:'AM2', true);

-- Famille DURAND : enfant Léa, un téléphone et une tablette (supprimée plus bas).
select t.act(:'PM', false); set role authenticated;
select (public.create_family('DURAND 13a-07'))->>'id' as fm \gset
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

-- --- L'appareil envoie deux demandes « +15 min » -----------------------------------
select t.act(:'AM', true); set role authenticated;
insert into public.requests (id, family_id, child_id, device_id, kind, payload, child_note)
values (:'R3', :'fm', :'cm', :'dm', 'extra_time', '{"minutes":15,"scope":"app","package_name":"com.exemple.jeu"}', 'Je finis ma partie'),
       (:'R4', :'fm', :'cm', :'dm', 'extra_time', '{"minutes":15,"scope":"global"}', null);

-- Renvoi identique (upsert du téléphone après une coupure réseau) : toujours permis.
insert into public.requests (id, family_id, child_id, device_id, kind, payload, child_note)
values (:'R3', :'fm', :'cm', :'dm', 'extra_time', '{"minutes":15,"scope":"app","package_name":"com.exemple.jeu"}', 'Je finis ma partie')
on conflict (id) do update set family_id = excluded.family_id, child_id = excluded.child_id,
  device_id = excluded.device_id, kind = excluded.kind, payload = excluded.payload, child_note = excluded.child_note;
select t.ok((select status = 'pending' and payload->>'minutes' = '15' from public.requests where id = :'R3'),
            'GARDE13A l''appareil peut renvoyer sa demande à l''identique (upsert, reste en attente)');

-- --- … mais ne peut plus la réécrire pendant qu'elle attend le parent -------------
-- (motif d'erreur large : selon le type, 0038 du LOT 13b peut refuser avant 0032)
select t.err(format('update public.requests set kind = %L, payload = %L where id = %L',
                    'unblock_app', '{"package_name":"com.exemple.jeu","reason":"new_app"}', :'R3'),
             'seule l''annulation|ne peut pas être modifiée', 'GARDE13A l''appareil ne peut pas changer le type d''une demande en attente');
select t.err(format('update public.requests set payload = %L where id = %L',
                    '{"minutes":240,"scope":"app","package_name":"com.exemple.jeu"}', :'R3'),
             'seule l''annulation', 'GARDE13A l''appareil ne peut pas changer les minutes d''une demande en attente');
select t.err(format('update public.requests set payload = %L where id = %L',
                    '{"minutes":15,"scope":"app","package_name":"com.exemple.autre"}', :'R3'),
             'seule l''annulation', 'GARDE13A l''appareil ne peut pas changer l''application visée');
select t.err(format('update public.requests set child_note = %L where id = %L', 'Autre chose', :'R3'),
             'seule l''annulation', 'GARDE13A l''appareil ne peut pas changer sa note une fois envoyée');
select t.err(format('update public.requests set status = %L where id = %L', 'approved', :'R3'),
             'interdit au compte enfant|row-level security', 'GARDE13A l''appareil ne peut pas accepter sa demande');

-- --- Il peut l'annuler, mais pas la rouvrir ---------------------------------------
update public.requests set status = 'cancelled' where id = :'R4';
select t.ok((select status = 'cancelled' from public.requests where id = :'R4'),
            'GARDE13A l''appareil peut annuler sa demande en attente');
select t.err(format('update public.requests set status = %L where id = %L', 'pending', :'R4'),
             'déjà tranchée ou annulée', 'GARDE13A l''appareil ne peut pas rouvrir une demande annulée');
reset role;

-- --- Le parent décide toujours (mise à jour GARDÉE, comme la console) -------------
select t.act(:'PM', false); set role authenticated;
with d as (
  update public.requests set status = 'approved', decided_by = :'PM', decided_at = now(), parent_note = 'D''accord'
   where id = :'R3' and status = 'pending' and kind = 'extra_time'
     and payload->>'minutes' = '15' and payload->>'scope' = 'app' and payload->>'package_name' = 'com.exemple.jeu'
     and payload->>'reason' is null and payload->>'domain' is null
  returning id)
select t.ok((select count(*) from d) = 1, 'GARDE13A le parent accepte la demande telle qu''affichée (1 ligne)');
insert into public.time_grants (family_id, child_id, bonus_minutes, scope_package, source, request_id)
values (:'fm', :'cm', 15, 'com.exemple.jeu', 'request', :'R3');
-- Demande annulée entre-temps : la mise à jour gardée ne porte sur rien.
with d as (
  update public.requests set status = 'approved', decided_by = :'PM', decided_at = now()
   where id = :'R4' and status = 'pending' and kind = 'extra_time'
  returning id)
select t.ok((select count(*) from d) = 0, 'GARDE13A la console ne décide pas une demande qui n''est plus en attente (0 ligne)');
reset role;

-- --- Une demande tranchée reste figée pour l'appareil -----------------------------
select t.act(:'AM', true); set role authenticated;
select t.err(format('update public.requests set status = %L, decided_by = null, decided_at = null where id = %L', 'cancelled', :'R3'),
             'seule l''annulation', 'GARDE13A l''appareil ne peut pas annuler une demande acceptée (même en effaçant le décideur)');
select t.err(format('update public.requests set status = %L where id = %L', 'cancelled', :'R3'),
             'déjà tranchée ou annulée|row-level security', 'GARDE13A l''appareil ne peut pas annuler une demande acceptée');
reset role;
select t.ok((select status = 'approved' and decided_by = :'PM'::uuid and payload->>'minutes' = '15'
             from public.requests where id = :'R3'),
            'GARDE13A la demande acceptée est intacte');

-- --- Tâches serveur et effacements : jamais bloqués -------------------------------
-- Suppression d'un appareil par le parent (device_id → NULL par la FK).
select t.act(:'AM2', true); set role authenticated;
insert into public.requests (id, family_id, child_id, device_id, kind, payload, created_by)
values (:'R5', :'fm', :'cm', :'dm2', 'extra_time', '{"minutes":15,"scope":"global"}', :'AM2');
reset role;
select t.act(:'PM', false); set role authenticated;
delete from public.devices where id = :'dm2';
reset role;
select t.ok((select device_id is null and status = 'pending' from public.requests where id = :'R5'),
            'GARDE13A suppression d''un appareil par le parent : la demande reste, device_id → NULL');
-- Compte de l'appareil supprimé SANS JWT (purge / tableau de bord) : created_by → NULL.
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id = :'AM2';
select t.ok((select created_by is null and status = 'pending' from public.requests where id = :'R5'),
            'GARDE13A suppression du compte auteur sans JWT : la demande reste, created_by → NULL');

-- Compte d'un co-parent qui a TRANCHÉ une demande supprimé alors que la session
-- porte encore ses claims (comme 03, revue L12 #12) : son appartenance part en
-- cascade, is_parent_of est faux, mais decided_by → NULL doit passer.
insert into auth.users (id, email, is_anonymous) values (:'PC', 'coparent-13a07@exemple.fr', false);
insert into public.memberships (family_id, user_id, role) values (:'fm', :'PC', 'parent');
select t.act(:'AM', true); set role authenticated;
insert into public.requests (id, family_id, child_id, device_id, kind, payload)
values (:'R7', :'fm', :'cm', :'dm', 'extra_time', '{"minutes":15,"scope":"global"}');
reset role;
select t.act(:'PC', false); set role authenticated;
update public.requests set status = 'denied', decided_by = :'PC', decided_at = now() where id = :'R7';
reset role;
delete from auth.users where id = :'PC';
select t.ok((select decided_by is null and status = 'denied' and decided_at is not null from public.requests where id = :'R7'),
            'GARDE13A suppression du compte d''un co-parent qui a tranché : la demande reste, decided_by → NULL');

-- --- Effacement RGPD de la famille avec une demande EN ATTENTE (= nettoyage) ------
select t.act(:'AM', true); set role authenticated;
insert into public.requests (id, family_id, child_id, device_id, kind, payload)
values (:'R8', :'fm', :'cm', :'dm', 'unblock_app', '{"package_name":"com.exemple.jeu","reason":"new_app"}');
reset role;
select t.act(:'PM', false); set role authenticated;
select public.rgpd_delete_family(:'fm') \g /dev/null
reset role;
select t.ok(not exists (select 1 from public.families where id = :'fm')
            and not exists (select 1 from public.requests where id = :'R8'),
            'GARDE13A effacement RGPD d''une famille avec une demande en attente : réussi');

\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.requests,public.time_grants}'
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id in (:'PM', :'AM');
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[],
                   array[:'PM', :'AM', :'AM2', :'PC', :'R3', :'R4', :'R5', :'R7', :'R8', :'fm', :'cm', :'dm', :'dm2']::uuid[]) \gset
select t.ok(:'restes' = '',
            'GARDE13A nettoyage (07) : plus aucune ligne des tables écrites par le fichier ne référence ses acteurs'
            || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
