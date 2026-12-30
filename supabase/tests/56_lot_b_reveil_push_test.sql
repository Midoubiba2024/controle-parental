-- =============================================================================
-- Tests de 0116 — Lot B1 (réveil instantané Web Push, charge vide, 1/2 s max,
-- TTL 60 s, effacement au retrait) + Lot B7 (miroir message écran dans
-- public.messages avec source_command_id).
-- Données fictives : « DURAND 56 » (Léa).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = notice;

\set PA '56000000-0000-0000-0000-000000000001'
\set AL '56000000-0000-0000-0000-000000000002'

insert into auth.users (id, email, is_anonymous) values (:'PA', 'parent-56@exemple.fr', false);
insert into auth.users (id, is_anonymous) values (:'AL', true);

-- S'assurer que push_config est prêt sans jamais modifier hmac_secret (utilisé par le contrat 4d bis).
update app.push_config
   set function_url     = coalesce(function_url, 'https://exemple.supabase.co/functions/v1/push-send'),
       vapid_public_key = coalesce(vapid_public_key, 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U'),
       push_enabled     = true
 where id;

select t.act(:'PA', false); set role authenticated;
select (public.create_family('DURAND 56'))->>'id' as fd \gset
insert into public.children (family_id, display_name, age_profile) values (:'fd', 'Léa', 'preteen') returning id as lea \gset
select (public.pairing_start(:'fd', :'lea', 'standard'))->>'code' as code_l \gset
reset role;
select t.act(:'AL', true); set role authenticated;
select public.pairing_complete(:'code_l', '{"platform":"android","model":"Téléphone de Léa"}'::jsonb) ->> 'device_id' as dl \gset
reset role;

-- A — Enregistrement Web Push par l'appareil enfant appairé (rejet d'URL non autorisée, y compris ntfy.sh)
select t.ok(not app.push_endpoint_allowed('https://ntfy.sh/reveil-fictif-lot-b1'),
  '56 A aucun tiers supplémentaire : ntfy.sh est refusé');
select t.act(:'AL', true); set role authenticated;
select t.err($$select public.device_push_register('$$ || :'dl' || $$', 'https://evil.example/push', 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U', 'AAAAAAAAAAAAAAAAAAAAAA')$$,
  'invalid_push_endpoint', '56 A URL push hors liste blanche refusée');
select t.err($$select public.device_push_register('$$ || :'dl' || $$', 'https://ntfy.sh/reveil-fictif-lot-b1', 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U', 'AAAAAAAAAAAAAAAAAAAAAA')$$,
  'invalid_push_endpoint', '56 A ntfy.sh refusé par device_push_register');

select public.device_push_register(
  :'dl',
  'https://fcm.googleapis.com/fcm/send/exemple-lot-b1-device',
  'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
  'AAAAAAAAAAAAAAAAAAAAAA'
) as reg \gset
select public.device_push_vapid_key(:'dl') as vk \gset
reset role;
select t.ok((:'reg'::jsonb ->> 'ok')::boolean = true and (:'vk'::jsonb ->> 'ready')::boolean = true,
  '56 A abonnement Web Push enregistré et clé publique VAPID lisible par l''appareil');

-- B — Commande message (charge exacte de la console : {"message":..., "level":..., "sound":...}) :
--     réveil envoyé avec charge utile vide {"w":1}, TTL 60, sujet constant 'wake', et miroir dans messages
select coalesce(max(id), 0) as q0 from net.http_request_queue \gset
insert into public.commands (family_id, child_id, device_id, type, payload)
values (:'fd', :'lea', :'dl', 'message', '{"message":"À table dans 5 minutes !","level":"important","sound":true}'::jsonb)
returning id as cmd1 \gset

select t.ok((select count(*) from net.http_request_queue where id > :q0) = 1,
  '56 B une requête de réveil envoyée à push-send');
select t.ok((select (convert_from(body, 'UTF8')::jsonb ->> 'payload') = '{"w":1}'
                and (convert_from(body, 'UTF8')::jsonb ->> 'ttl')::int = 60
                and (convert_from(body, 'UTF8')::jsonb ->> 'topic') = 'wake'
                and convert_from(body, 'UTF8') not like '%table%'
               from net.http_request_queue where id > :q0 order by id desc limit 1),
  '56 B réveil sans donnée personnelle ({"w":1}, TTL 60 s, sujet constant wake)');
select t.ok(exists (select 1 from public.messages where source_command_id = :'cmd1' and body = 'À table dans 5 minutes !'),
  '56 B (Point A5) message à l''écran (payload.message de la console) reflété dans public.messages avec source_command_id');

-- C — Limitation 1 réveil / 2 secondes : une 2e commande immédiate ne déclenche pas de 2e push
insert into public.commands (family_id, child_id, device_id, type, payload)
values (:'fd', :'lea', :'dl', 'locate', '{}'::jsonb);
select t.ok((select count(*) from net.http_request_queue where id > :q0) = 1,
  '56 C limite 1 réveil / 2 s respectée');

-- C2 — Une règle modifiée réveille aussi le téléphone (ici le seuil réseaux sociaux / vidéo).
update public.device_push_tokens set last_wake_at = now() - interval '3 seconds' where device_id = :'dl';
select coalesce(max(id), 0) as q1 from net.http_request_queue \gset
insert into public.access_policies (family_id, child_id, social_video_alert_minutes)
values (:'fd', :'lea', 60)
on conflict (child_id) do update set social_video_alert_minutes = excluded.social_video_alert_minutes;
select t.ok((select count(*) from net.http_request_queue where id > :q1) = 1,
  '56 C2 une règle modifiée déclenche aussi un réveil');

-- D — Désinscription au retrait de l'appareil (RPC + déclencheur serveur sur revoked_at)
select t.act(:'AL', true); set role authenticated;
select public.device_push_unregister(:'dl') \g /dev/null
reset role;
select t.ok(not exists (select 1 from public.device_push_tokens where device_id = :'dl'),
  '56 D abonnement push supprimé par device_push_unregister');

-- C15 : ré-enregistrement puis révocation côté serveur (revoked_at) -> effacement immédiat par déclencheur
select t.act(:'AL', true); set role authenticated;
select public.device_push_register(
  :'dl',
  'https://fcm.googleapis.com/fcm/send/exemple-lot-b1-revoke',
  'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
  'AAAAAAAAAAAAAAAAAAAAAA'
) \g /dev/null
reset role;
select t.act(:'PA', false); set role authenticated;
update public.devices set revoked_at = now() where id = :'dl';
reset role;
select t.ok(not exists (select 1 from public.device_push_tokens where device_id = :'dl'),
  '56 D (Point C15) révoquer l''appareil efface aussitôt son abonnement de réveil');

-- Nettoyage des acteurs du test
select set_config('request.jwt.claims', '', false) \g /dev/null
delete from public.families where id = :'fd';
delete from auth.users where id in (:'PA', :'AL');
