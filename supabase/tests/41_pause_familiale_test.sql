-- =============================================================================
-- Tests de 0101 — « À table ! » (family_pause / family_resume) et coucher en vacances.
-- Famille DURAND, Léa (téléphone et tablette retirée) et Hugo (fictifs). Lancé par run.sh.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
\set P '41000000-0000-0000-0000-000000000001'
\set X '41000000-0000-0000-0000-000000000002'
\set A1 '41000000-0000-0000-0000-000000000003'
\set A2 '41000000-0000-0000-0000-000000000004'
\set A3 '41000000-0000-0000-0000-000000000005'
insert into auth.users (id, email, is_anonymous) values (:'P', 'parent-41@exemple.fr', false), (:'X', 'autre-41@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'A1', true), (:'A2', true), (:'A3', true);
select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 41'))->>'id' as f \gset
insert into public.children (family_id, display_name) values (:'f', 'Léa') returning id as lea \gset
insert into public.children (family_id, display_name) values (:'f', 'Hugo') returning id as hugo \gset
select t.ok(public.family_pause(:'f', 30, 'À table !') = 0, '41 aucun appareil : rien n''est envoyé, sans erreur');
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as c1 \gset
select (public.pairing_start(:'f', :'hugo', 'standard'))->>'code' as c3 \gset
reset role;
select t.act(:'A1', true); set role authenticated;
select public.pairing_complete(:'c1', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as d1 \gset
reset role;
select t.act(:'P', false); set role authenticated;
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as c2 \gset
reset role;
select t.act(:'A2', true); set role authenticated;
select public.pairing_complete(:'c2', '{"platform":"android","model":"Ancienne tablette"}'::jsonb) ->> 'device_id' as d2 \gset
reset role;
select t.act(:'A3', true); set role authenticated;
select public.pairing_complete(:'c3', '{"platform":"android","model":"Téléphone de Hugo"}'::jsonb) ->> 'device_id' as d3 \gset
reset role;
select t.act(:'P', false); set role authenticated;
update public.devices set revoked_at = now() where id = :'d2';

select public.family_pause(:'f', 30, '  À table !  ') as n \gset
select t.ok(:'n' = '2', '41 une pause par appareil actif (la tablette retirée est ignorée)');
select t.ok((select count(*) = 2 and bool_and(payload = '{"duration_minutes": 30}') and bool_and(expires_at between now() + interval '29 minutes' and now() + interval '31 minutes')
               from public.commands where family_id = :'f' and type = 'pause' and status = 'pending'), '41 pause de 30 minutes, à partir de l''appui');
select t.ok((select count(*) = 2 and bool_and(payload = '{"message": "À table !", "level": "important", "sound": true}')
               from public.commands where family_id = :'f' and type = 'message'), '41 le message part avec, en grand');
select t.ok((select bool_and(p.created_at < m.created_at) from public.commands p join public.commands m using (device_id)
              where p.family_id = :'f' and p.type = 'pause' and m.type = 'message'), '41 la pause est exécutée avant son message');

select public.family_pause(:'f', 60, 'À table !') as n \gset
select t.ok((select count(*) = 2 and bool_and((payload ->> 'duration_minutes') = '60') from public.commands where family_id = :'f' and type = 'pause' and status = 'pending'),
            '41 second appui avant réception : la nouvelle durée remplace l''ancienne');
select t.ok((select count(*) = 2 from public.commands where family_id = :'f' and type = 'message'), '41 le même message n''est pas envoyé deux fois');
select public.family_resume(:'f') as n \gset
select t.ok(:'n' = '2' and (select count(*) = 0 from public.commands where family_id = :'f' and type = 'pause' and status = 'pending')
            and (select count(*) = 2 from public.commands where family_id = :'f' and type = 'resume' and status = 'pending'), '41 « Reprendre » pour tous, pauses non reçues annulées');
select t.err(format('select public.family_pause(%L, 0)', :'f'), 'durée de pause invalide', '41 durée de 0 minute refusée');
select t.err(format('select public.family_pause(%L, null)', :'f'), 'durée de pause invalide', '41 pause sans durée refusée');
select t.ok((select count(*) = 2 from public.commands where family_id = :'f' and type = 'resume' and status = 'pending'), '41 un refus ne change rien (tout ou rien)');

insert into public.access_policies (family_id, child_id) values (:'f', :'lea');
select t.ok((select vacation_keep_bedtime from public.access_policies where child_id = :'lea'), '41 le coucher est gardé en vacances par défaut');
reset role;

-- --- Droits ----------------------------------------------------------------------------------
select t.act(:'X', false); set role authenticated;
select t.err(format('select public.family_pause(%L, 30)', :'f'), 'réservée aux parents', '41 un parent d''une autre famille : refus');
select t.err(format('select public.family_resume(%L)', :'f'), 'réservée aux parents', '41 … « Reprendre » aussi');
reset role;
select t.act(:'A1', true); set role authenticated;
select t.err(format('select public.family_resume(%L)', :'f'), 'réservée aux parents', '41 un appareil enfant ne lève pas la pause');
reset role;
select t.ok(not has_function_privilege('anon', 'public.family_pause(uuid,integer,text)', 'execute')
        and not has_function_privilege('anon', 'public.family_resume(uuid)', 'execute'), '41 rien d''ouvert à un visiteur anonyme');

-- --- Nettoyage ----------------------------------------------------------------------------------
select t.act(:'P', false); set role authenticated;
select public.rgpd_delete_family(:'f') \g /dev/null
reset role;
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from auth.users where id in (:'P', :'X', :'A1', :'A2', :'A3');
\set TABLES_ECRITES '{auth.users,app.pairing_attempts,public.families,public.memberships,public.children,public.devices,public.pairing_codes,public.audit_log,public.access_policies,public.commands}'
select coalesce(string_agg(format('%s.%s=%s', tbl, col, n), ', '), '') as restes
  from t.leftovers(:'TABLES_ECRITES'::text[], array[:'P', :'X', :'A1', :'A2', :'A3', :'f', :'lea', :'hugo', :'d1', :'d2', :'d3']::uuid[]) \gset
select t.ok(:'restes' = '', '41 nettoyage complet' || coalesce(' — restes : ' || nullif(:'restes', ''), ''));
