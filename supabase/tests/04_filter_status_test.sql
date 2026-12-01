-- =============================================================================
-- Tests LOT 13b — filter_status : état « contourné » et demande de réactivation
-- (migration 0037). Lancé par run.sh après 01-03. Crée ses propres acteurs
-- (famille DURAND, enfant Léa) : ne dépend d'aucune donnée des tests précédents.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PD  '55555555-5555-5555-5555-555555555555'
\set PX  '66666666-6666-6666-6666-666666666666'
\set AL  'bbbbbbbb-0000-0000-0000-000000000001'
\set AX  'bbbbbbbb-0000-0000-0000-000000000002'

insert into auth.users (id, email, is_anonymous) values
  (:'PD', 'parent@exemple.fr', false), (:'PX', 'autre-parent@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true), (:'AX', true);

-- Famille DURAND : enfant Léa, un téléphone appairé.
select t.act(:'PD', false); set role authenticated;
select (public.create_family('DURAND'))->>'id' as fd \gset
insert into public.children (family_id, display_name) values (:'fd', 'Léa') returning id as cl \gset
select (public.pairing_start(:'fd', :'cl', 'standard'))->>'code' as code_l \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as dl \gset
reset role;

-- Autre famille (isolation) : un enfant, un téléphone.
select t.act(:'PX', false); set role authenticated;
select (public.create_family('Autre famille'))->>'id' as fx \gset
insert into public.children (family_id, display_name) values (:'fx', 'Tom') returning id as cx \gset
select (public.pairing_start(:'fx', :'cx', 'standard'))->>'code' as code_x \gset
reset role;
select t.act(:'AX', true); set role authenticated;
select public.pairing_complete(:'code_x', '{"platform":"android","model":"Téléphone de Tom"}'::jsonb) ->> 'device_id' as dx \gset
reset role;

-- --- L'appareil reporte son état ------------------------------------------------
select t.act(:'AL', true); set role authenticated;
insert into public.filter_status (family_id, child_id, device_id, vpn_active, last_active_at, reactivation_requested_at)
values (:'fd', :'cl', :'dl', true, now(), now());
reset role;
select t.ok((select reactivation_requested_at is null and bypass_reason is null from public.filter_status where device_id = :'dl'),
            'F13B insertion par l''appareil : aucune demande de réactivation forgée, pas de contournement');

select t.act(:'AL', true); set role authenticated;
update public.filter_status set bypass_reason = 'private_dns' where device_id = :'dl';
reset role;
select t.ok((select vpn_active and bypass_reason = 'private_dns' from public.filter_status where device_id = :'dl'),
            'F13B l''appareil signale l''état « contourné » (DNS privé) alors que le tunnel tourne');

select t.act(:'AL', true); set role authenticated;
select t.errstate($$update public.filter_status set bypass_reason = 'DNS privé !'$$, '23514',
                  'F13B bypass_reason n''accepte qu''un code court (pas de texte libre)');
reset role;

-- Le parent LIT l'état (et l'enfant aussi : transparence).
select t.act(:'PD', false); set role authenticated;
select t.ok((select count(*) from public.filter_status where bypass_reason = 'private_dns') = 1,
            'F13B le parent voit l''état « contourné »');
reset role;

-- --- Demande de réactivation par le parent ---------------------------------------
select set_config('request.jwt.claims', '', false) \g /dev/null
update public.filter_status set updated_at = now() - interval '1 hour', vpn_active = false, bypass_reason = null,
       last_revoked_at = now() - interval '1 hour'
 where device_id = :'dl';   -- (superutilisateur : met en scène un filtre coupé depuis une heure)
select updated_at as before_upd from public.filter_status where device_id = :'dl' \gset

select t.act(:'PD', false); set role authenticated;
update public.filter_status set reactivation_requested_at = '2000-01-01T00:00:00Z' where device_id = :'dl';
reset role;
select t.ok((select reactivation_requested_at > now() - interval '1 minute' from public.filter_status where device_id = :'dl'),
            'F13B demande de réactivation : acceptée et horodatée par le SERVEUR (pas par le client)');
select t.ok((select updated_at = :'before_upd'::timestamptz from public.filter_status where device_id = :'dl'),
            'F13B la demande du parent ne rafraîchit pas updated_at (dernier signe de vie de l''appareil)');

select t.act(:'PD', false); set role authenticated;
select t.errstate(format($$update public.filter_status set vpn_active = true where device_id = %L$$, :'dl'), '42501',
                  'F13B le parent ne peut pas déclarer le filtre « actif » à la place de l''appareil');
select t.errstate(format($$update public.filter_status set bypass_reason = null, last_active_at = now() where device_id = %L$$, :'dl'), '42501',
                  'F13B le parent ne peut pas modifier l''état reporté par l''appareil');
select t.errstate(format($$update public.filter_status set reactivation_notified_at = now() where device_id = %L$$, :'dl'), '42501',
                  'F13B le parent ne peut pas accuser réception à la place de l''appareil');
reset role;

-- Un parent d'une AUTRE famille ne voit ni ne touche la ligne.
select t.act(:'PX', false); set role authenticated;
select t.ok((select count(*) from public.filter_status where device_id = :'dl') = 0,
            'F13B un parent d''une autre famille ne voit pas l''état du téléphone de Léa');
update public.filter_status set reactivation_requested_at = now() + interval '1 day' where device_id = :'dl';
reset role;
select t.ok((select reactivation_requested_at < now() + interval '1 hour' from public.filter_status where device_id = :'dl'),
            'F13B un parent d''une autre famille ne peut pas demander la réactivation');

-- --- L'appareil lit la demande, l'acquitte, ne peut pas l'effacer ------------------
select reactivation_requested_at as req from public.filter_status where device_id = :'dl' \gset
select t.act(:'AL', true); set role authenticated;
select t.ok((select reactivation_requested_at is not null from public.filter_status where device_id = :'dl'),
            'F13B l''appareil de Léa lit la demande de réactivation');
update public.filter_status set reactivation_notified_at = now(), reactivation_requested_at = null where device_id = :'dl';
reset role;
select t.ok((select reactivation_notified_at is not null and reactivation_requested_at = :'req'::timestamptz
               from public.filter_status where device_id = :'dl'),
            'F13B l''appareil accuse réception ; il ne peut ni effacer ni modifier la demande du parent');

-- Battement de l'appareil (upsert, comme l'app) : updated_at avance, la demande reste.
select t.act(:'AL', true); set role authenticated;
insert into public.filter_status (family_id, child_id, device_id, vpn_active, last_active_at, bypass_reason)
values (:'fd', :'cl', :'dl', true, now(), null)
on conflict (device_id) do update
  set vpn_active = excluded.vpn_active, last_active_at = excluded.last_active_at, bypass_reason = excluded.bypass_reason;
reset role;
select t.ok((select vpn_active and updated_at > :'before_upd'::timestamptz and reactivation_requested_at = :'req'::timestamptz
               from public.filter_status where device_id = :'dl'),
            'F13B battement de l''appareil : filtre de nouveau actif, updated_at avance, la demande est conservée');

-- L'appareil d'une autre famille ne voit ni ne modifie la ligne de Léa.
select t.act(:'AX', true); set role authenticated;
select t.ok((select count(*) from public.filter_status where device_id = :'dl') = 0,
            'F13B l''appareil d''un autre enfant ne voit pas l''état du téléphone de Léa');
update public.filter_status set vpn_active = false where device_id = :'dl';
reset role;
select t.ok((select vpn_active from public.filter_status where device_id = :'dl'),
            'F13B l''appareil d''un autre enfant ne peut pas modifier l''état du téléphone de Léa');

-- La fonction de garde suit les règles du dépôt.
select t.ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc
              where oid = 'app.filter_status_guard()'::regprocedure),
            'F13B app.filter_status_guard : SECURITY DEFINER avec search_path vide');
select t.ok(not has_function_privilege('anon', 'app.filter_status_guard()', 'execute'),
            'F13B app.filter_status_guard : non exécutable par anon');
