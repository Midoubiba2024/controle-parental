-- =============================================================================
-- Tests de 0106 — un SOS, un SMS par ligne Free. La fenêtre de relance des messages est
-- éprouvée par 24_sos_relance_test.sql. Famille DURAND, Léa, numéros et identifiants
-- fictifs. Lancé par run.sh.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;
\set P  '46000000-0000-0000-0000-000000000001'
\set P2 '46000000-0000-0000-0000-000000000002'
\set AL '46000000-0000-0000-0000-000000000003'
insert into auth.users (id, email, is_anonymous) values (:'P', 'parent-46@exemple.fr', false), (:'P2', 'coparent-46@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true);
select t.act(:'P', false); set role authenticated;
select (public.create_family('DURAND 46'))->>'id' as f \gset
insert into public.children (family_id, display_name) values (:'f', 'Léa') returning id as lea \gset
select public.child_attest(:'lea', jsonb_build_object('parental_authority', true, 'child_informed', true, 'version', app.legal_version())) \g /dev/null
select (public.pairing_start(:'f', :'lea', 'standard'))->>'code' as c \gset
reset role;
insert into public.memberships (family_id, user_id, role) values (:'f', :'P2', 'parent');
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'c', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as d \gset
reset role;
update app.relay_config set function_url = 'https://relais.exemple.fr/sos-relay', enabled = true, sms_ready = false, free_ready = true,
       whatsapp_ready = false, episode_cap = 10, daily_cap = 500, sos_reserve = 10, probed_at = now(), console_url = null;
insert into public.parent_phones (user_id, phone, label, carrier, verified_at, sms_enabled, created_at)
values (:'P', '+33639980046', 'Papa', 'free', now(), true, now() - interval '2 days') returning id as ph1 \gset
insert into public.parent_phones (user_id, phone, label, carrier, verified_at, sms_enabled, created_at)
values (:'P2', '+33639980047', 'Maman', 'free', now(), true, now() - interval '1 day') returning id as ph2 \gset
select app.phone_credentials_put(:'ph1', :'P', 'free', '{"user": "12345678", "pass": "CleFictive0001"}') \g /dev/null
select app.phone_credentials_put(:'ph2', :'P2', 'free', '{"user": "12345678", "pass": "CleFictive0001"}') \g /dev/null

create function pg_temp.sos(p_f uuid, p_c uuid, p_d uuid) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  update public.sos_events set status = 'resolved', ended_at = now() where device_id = p_d and status <> 'resolved';
  insert into public.sos_events (id, family_id, child_id, device_id, status) values (v, p_f, p_c, p_d, 'active');
  return v;
end $$;
select set_config('request.jwt.claims', '', false) \g /dev/null

select pg_temp.sos(:'f', :'lea', :'d') as s1 \gset
select t.ok((select array_agg(phone_id) from app.sos_relay_outbox where sos_id = :'s1' and kind = 'sos') = array[:'ph1'::uuid],
            '46 mêmes identifiants Free sur deux numéros : UN seul SMS, par le numéro le plus ancien');
select t.relay_answer_all('{"outcome":"sent","provider_status":200}');
update public.sos_events set status = 'resolved', ended_at = now() where id = :'s1';
select t.ok((select count(*) from app.sos_relay_outbox where sos_id = :'s1' and kind = 'ended') = 1, '46 … et un seul « Fin du SOS »');

select app.phone_credentials_put(:'ph2', :'P2', 'free', '{"user": "87654321", "pass": "CleFictive0002"}') \g /dev/null
select pg_temp.sos(:'f', :'lea', :'d') as s2 \gset
select t.ok((select count(distinct phone_id) from app.sos_relay_outbox where sos_id = :'s2' and kind = 'sos') = 2,
            '46 deux lignes Free différentes : chaque parent a son SMS');

-- Prestataire payant prêt, premier numéro refusé par Free : il ne passe plus par la ligne Free,
-- donc il n'en écarte plus l'autre numéro. (Sans prestataire, les deux échoueraient pareil.)
update app.relay_config set sms_ready = true;
select app.phone_credentials_put(:'ph2', :'P2', 'free', '{"user": "12345678", "pass": "CleFictive0001"}') \g /dev/null
update app.parent_phone_credentials set auth_failed_at = now() where phone_id = :'ph1' and provider = 'free';
select pg_temp.sos(:'f', :'lea', :'d') as s3 \gset
select t.ok((select count(distinct phone_id) from app.sos_relay_outbox where sos_id = :'s3' and kind = 'sos') = 2,
            '46 premier numéro refusé par Free : l''autre numéro est servi, le SOS n''est pas perdu');

-- Dans le doute, on envoie : identifiants illisibles, aucune comparaison possible.
select t.ok(app.relay_free_line(gen_random_uuid(), 'sos', :'lea') is null, '46 ligne inconnue : pas d''empreinte, donc jamais écartée');
select t.act(:'P', false); set role authenticated;
select t.err(format('select app.relay_free_line(%L, %L, %L)', :'ph1', 'sos', :'lea'), 'permission denied', '46 empreinte illisible par un client');
select t.err(format('select app.relay_repress_due(%L, now())', :'s1'), 'permission denied', '46 règle de relance réservée au serveur');
reset role;

select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id = :'f';
delete from auth.users where id in (:'P', :'P2', :'AL');
update app.relay_config set function_url = null, sms_ready = false, free_ready = false, probed_at = null, probe_request_id = null;
